// Alerts about Amazon listings and orders. An alert is raised once, stays while its
// problem lasts (dismissed or not), and is deleted when the problem is gone.
import { createHash } from "node:crypto";
import { amazonProblemEntries, createEtsyLinker } from "./listing-catalog.js";
import { createAmazonAlertStore } from "./amazon-alert-store.js";
import { createListingCatalogStore } from "./listing-catalog-store.js";
import { listingError } from "./listing-store.js";
import { isCustomizationType } from "../../src/customization-types.js";

const ORDER_KIND = "order_personalization";
const LISTING_PREFIX = "listing:";
const ORDER_PREFIX = "order:";
// Keys are used in database filters, which break on quotes, so free text is encoded or hashed.
const listingKey = (sku, suffix) => `${LISTING_PREFIX}${encodeURIComponent(sku)}:${suffix}`;
const skuKey = (sku) => `sku:${encodeURIComponent(sku)}`;
const shortHash = (value) => createHash("sha256").update(value).digest("hex").slice(0, 16);

/** Everything wrong with a listing right now, one entry per possible alert. */
function listingConditions(listing) {
  const conditions = [];
  // Shoppers never buy the entry that groups variations, so its status says nothing.
  if (!listing.isVariationParent) {
    if (!listing.buyable) conditions.push({ suffix: "buyable", kind: "listing_not_buyable", message: "Shoppers can no longer buy it." });
    if (listing.discoverable === false) conditions.push({ suffix: "search", kind: "listing_not_in_search", message: "It no longer appears in Amazon search." });
  }
  for (const { key, message } of amazonProblemEntries(listing)) conditions.push({ suffix: `problem:${shortHash(key)}`, kind: "listing_problem", message });
  return conditions;
}

/**
 * Compares two reads of the Amazon listings. `raised` holds only what got worse since
 * the previous read; `cleared` tells whether an open listing alert is over.
 */
export function compareAmazonListings({ previous = [], current = [], complete = true }) {
  const currentBySku = new Map(current.map((listing) => [listing.sku, listing]));
  const activeKeys = new Set();
  for (const listing of current) for (const { suffix } of listingConditions(listing)) activeKeys.add(listingKey(listing.sku, suffix));
  const raised = [];
  const raise = (listing, { suffix, kind, message }) => {
    const key = listingKey(listing.sku, suffix);
    if (raised.some((alert) => alert.key === key)) return;
    raised.push({ key, kind, subject: listing.sku, title: listing.title || listing.sku, message, details: { sku: listing.sku } });
  };
  for (const before of previous) {
    const after = currentBySku.get(before.sku);
    if (!after) {
      // A partial read says nothing about the listings it left out.
      if (complete) raise(before, { suffix: "removed", kind: "listing_removed", message: "It is no longer in your Amazon listings." });
      continue;
    }
    const known = new Set(listingConditions(before).map((condition) => condition.suffix));
    // Reads saved before the app recorded search status cannot show a change in it.
    if (before.discoverable === undefined) known.add("search");
    for (const condition of listingConditions(after)) if (!known.has(condition.suffix)) raise(after, condition);
  }
  const cleared = ({ key, subject }) => {
    if (currentBySku.has(subject)) return !activeKeys.has(key);
    // Once a listing is gone, only the alert that says so still matters.
    return complete && key !== listingKey(subject, "removed");
  };
  return { raised, cleared };
}

/** What an order lacks for its product's type. A product nobody has marked counts as color and text. */
export function missingFromOrder({ hasText, hasColor, hasChoice }, { type, skuColor }) {
  if (type === "none") return [];
  // This type means the buyer picks something, so a color fixed by the SKU does not stand in for it.
  if (type === "choices") return hasChoice ? [] : ["choice"];
  // When each color is its own Amazon SKU, the order carries no color of its own.
  return [...(hasText ? [] : ["text"]), ...(hasColor || skuColor ? [] : ["color"])];
}
const MISSING_MESSAGES = { text: "The personalization text is missing.", color: "The color is missing.", choice: "The color or other choice is missing." };

/** Resolves each product's customization type, or null when nobody has said. */
export function createCustomizationLookup({ settings = new Map(), snapshots = {}, drafts = [], matches = [] }) {
  const amazonListings = snapshots.amazon?.items || [];
  const amazonSkus = new Set(amazonListings.map((listing) => listing.sku));
  const skuByAsin = new Map(amazonListings.filter((listing) => listing.asin).map((listing) => [listing.asin, listing.sku]));
  const colorBySku = new Map(amazonListings.map((listing) => [listing.sku, listing.color || null]));
  const linkForSku = createEtsyLinker({ etsyListings: snapshots.etsy?.items || [], drafts, matches });
  const toSku = (id) => (amazonSkus.has(id) ? id : skuByAsin.get(id) || id);
  // Strongest first. A SKU that is an Etsy listing ID keeps its answer after that listing ends.
  const keysForSku = (id) => {
    const sku = toSku(id);
    const { listingId } = linkForSku(sku);
    return [...new Set([listingId && `etsy:${listingId}`, /^\d{8,11}$/.test(sku) && `etsy:${sku}`, skuKey(sku)].filter(Boolean))];
  };
  const read = (keys) => { const key = keys.find((entry) => settings.has(entry)); return key ? settings.get(key) : null; };
  return { keysForSku, forSku: (sku) => read(keysForSku(sku)), colorForSku: (sku) => colorBySku.get(toSku(sku)) || null, forEtsyListing: (listingId) => read([`etsy:${listingId}`]) };
}

export function createAmazonAlertService({ store = createAmazonAlertStore(), catalogStore = createListingCatalogStore() } = {}) {
  async function loadLookup({ workspaceId }) {
    const [settings, snapshots, drafts, matches] = await Promise.all([store.listSettings({ workspaceId }), catalogStore.getSnapshots({ workspaceId }), catalogStore.listDrafts({ workspaceId }), catalogStore.listMatches({ workspaceId })]);
    return { drafts, lookup: createCustomizationLookup({ settings, snapshots, drafts, matches }) };
  }

  async function apply({ workspaceId, open, raised, isCleared }) {
    const known = new Set(open.map((alert) => alert.key));
    const added = raised.filter((alert) => !known.has(alert.key));
    const cleared = open.filter(isCleared).map((alert) => alert.key);
    if (added.length) await store.addAlerts({ workspaceId, alerts: added });
    if (cleared.length) await store.removeAlerts({ workspaceId, keys: cleared });
    return { raised: added.length, cleared: cleared.length };
  }

  /** Call before the new read replaces the previous one, or the change is lost. */
  async function checkListings({ workspaceId, previous, current, complete }) {
    const open = (await store.listAlerts({ workspaceId })).filter((alert) => alert.key.startsWith(LISTING_PREFIX));
    const { raised, cleared } = compareAmazonListings({ previous, current, complete });
    return apply({ workspaceId, open, raised, isCleared: cleared });
  }

  /** Flags open Amazon orders that lack what their product's type asks for, one alert per gap. */
  async function checkOrders({ workspaceId }) {
    const [alerts, items, { lookup }] = await Promise.all([store.listAlerts({ workspaceId }), store.listIncompleteAmazonItems({ workspaceId }), loadLookup({ workspaceId })]);
    const missing = items.flatMap((item) => {
      const sku = item.sku || item.listingId || "";
      const type = lookup.forSku(sku);
      return missingFromOrder(item, { type, skuColor: lookup.colorForSku(sku) }).map((gap) => ({
        // Text keeps the key it had before there were other gaps, so dismissed alerts stay dismissed.
        key: `${ORDER_PREFIX}${item.id}${gap === "text" ? "" : `:${gap}`}`, kind: ORDER_KIND, subject: item.id, title: item.title || item.sku || "Amazon product",
        message: MISSING_MESSAGES[gap],
        details: { orderNumber: item.orderNumber, sku: item.sku || item.listingId || null, missing: gap },
      }));
    });
    const missingKeys = new Set(missing.map((alert) => alert.key));
    return apply({ workspaceId, open: alerts.filter((alert) => alert.kind === ORDER_KIND), raised: missing, isCleared: (alert) => !missingKeys.has(alert.key) });
  }

  async function listAlerts({ workspaceId }) { return { alerts: await store.listAlerts({ workspaceId }) }; }

  async function resolveKeys({ workspaceId, draftId, amazonSku }) {
    const { drafts, lookup } = await loadLookup({ workspaceId });
    if (typeof draftId === "string" && draftId) {
      const draft = drafts.find((entry) => entry.id === draftId);
      if (!draft) throw listingError(404, "Listing draft not found.");
      return { keys: [`etsy:${draft.etsyListingId}`], customizationType: lookup.forEtsyListing(draft.etsyListingId) };
    }
    if (typeof amazonSku !== "string" || !amazonSku.trim() || amazonSku.length > 100) throw listingError(400, "Choose a product.");
    return { keys: lookup.keysForSku(amazonSku), customizationType: lookup.forSku(amazonSku) };
  }

  return {
    checkListings,
    checkOrders,
    listAlerts,
    async dismiss({ workspaceId, userId = null, keys }) {
      if (!Array.isArray(keys) || !keys.length || keys.length > 100 || keys.some((key) => typeof key !== "string" || !key)) throw listingError(400, "Choose an alert to dismiss.");
      await store.dismissAlerts({ workspaceId, userId, keys });
      return listAlerts({ workspaceId });
    },
    async getCustomization({ workspaceId, draftId, amazonSku }) {
      return { customizationType: (await resolveKeys({ workspaceId, draftId, amazonSku })).customizationType };
    },
    async saveCustomization({ workspaceId, userId = null, draftId, amazonSku, customizationType }) {
      if (customizationType !== null && !isCustomizationType(customizationType)) throw listingError(400, "Choose a customization type.");
      const { keys } = await resolveKeys({ workspaceId, draftId, amazonSku });
      if (customizationType === null) await store.deleteSettings({ workspaceId, keys });
      else await store.saveSetting({ workspaceId, userId, key: keys[0], customizationType });
      await checkOrders({ workspaceId });
      return { customizationType, ...await listAlerts({ workspaceId }) };
    },
    listCustomizationSettings: ({ workspaceId }) => store.listSettings({ workspaceId }),
  };
}
