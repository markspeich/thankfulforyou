// Pure helpers for the combined Listings page: they turn marketplace responses into
// small records and join products, Etsy listings, and Amazon SKUs into page rows.

import { normalizeImportedText } from "../../src/etsy-import.js";

const MARKETPLACE = "ATVPDKIKX0DER";
const PROBLEM_SEVERITIES = new Set(["ERROR", "WARNING"]);
// Etsy listings that only add to another order, so they never become Amazon listings:
// Rush Order and Custom Letter Color.
const ADD_ON_LISTING_IDS = new Set(["1782171036", "4407240760"]);

const text = (value, maximum = 2000) => (typeof value === "string" ? value.trim().slice(0, maximum) : "");
const list = (value) => (Array.isArray(value) ? value : []);
const forMarketplace = (value) => {
  const entries = list(value).filter((entry) => entry && typeof entry === "object");
  return entries.filter((entry) => !entry.marketplace_id || entry.marketplace_id === MARKETPLACE);
};
const cents = (value) => {
  const amount = Number(value);
  return value != null && value !== "" && Number.isFinite(amount) ? Math.round(amount * 100) : null;
};
const httpsUrl = (value) => (typeof value === "string" && value.startsWith("https://") ? value : null);

export const readSkus = (value) => [...new Set(list(value).map((sku) => text(sku, 100)).filter(Boolean))];

/** Newest known SKUs of a draft's Etsy listing: the last refresh or the draft's import. */
export function currentEtsySkus({ draft, items = [], fetchedAt = null }) {
  const imported = Array.isArray(draft.facts?.etsySkus) ? draft.facts.etsySkus : null;
  const listed = items.find((item) => item.listingId === draft.etsyListingId)?.etsySkus || null;
  if (listed && !(imported && Date.parse(draft.facts.retrievedAt) > Date.parse(fetchedAt))) return listed;
  if (imported) return imported;
  // The refresh covered every active listing, so this one has ended and has no known SKU.
  return items.some((item) => item.etsySkus) ? [] : null;
}

export function normalizeEtsyListing(listing, images = []) {
  const price = listing.price && Number(listing.price.divisor) > 0 ? Math.round((Number(listing.price.amount) / Number(listing.price.divisor)) * 100) : null;
  return {
    listingId: String(listing.listing_id),
    title: text(normalizeImportedText(listing.title), 500),
    url: `https://www.etsy.com/listing/${listing.listing_id}`,
    // `skus` may later gain SKUs from past orders; `etsySkus` is only what Etsy has now.
    skus: readSkus(listing.skus),
    etsySkus: readSkus(listing.skus),
    priceCents: Number.isFinite(price) ? price : null,
    quantity: Number.isInteger(listing.quantity) ? listing.quantity : null,
    imageUrl: httpsUrl(images[0]?.url_170x135) || httpsUrl(images[0]?.url_75x75),
    isPrivate: listing.is_private === true,
  };
}

function scheduleEntry(offer, key) {
  return list(offer?.[key]).flatMap((entry) => list(entry?.schedule)).find((entry) => entry && typeof entry === "object") || null;
}

function saleDate(value) {
  const source = typeof value === "string" ? value : value?.value;
  return typeof source === "string" && Number.isFinite(Date.parse(source)) ? source : null;
}

function readPricing(item) {
  const offers = forMarketplace(item.attributes?.purchasable_offer);
  const offer = offers.find((entry) => !entry.audience || entry.audience === "ALL") || null;
  const fallback = list(item.offers).find((entry) => entry?.marketplaceId === MARKETPLACE && entry.offerType !== "B2B");
  const regular = scheduleEntry(offer, "our_price");
  const sale = scheduleEntry(offer, "discounted_price");
  return {
    regularPriceCents: cents(regular?.value_with_tax) ?? cents(fallback?.price?.amount),
    listPriceCents: cents(forMarketplace(item.attributes?.list_price)[0]?.value),
    salePriceCents: cents(sale?.value_with_tax),
    saleStartsAt: saleDate(sale?.start_at),
    saleEndsAt: saleDate(sale?.end_at),
  };
}

function readFulfillment(item) {
  const entries = list(item.fulfillmentAvailability).length
    ? item.fulfillmentAvailability.map((entry) => ({ channel: entry?.fulfillmentChannelCode, quantity: entry?.quantity }))
    : list(item.attributes?.fulfillment_availability).map((entry) => ({ channel: entry?.fulfillment_channel_code, quantity: entry?.quantity }));
  const seller = entries.find((entry) => entry.channel === "DEFAULT") || entries[0];
  return {
    quantity: Number.isInteger(seller?.quantity) ? seller.quantity : null,
    fulfilledByAmazon: Boolean(seller?.channel && seller.channel !== "DEFAULT"),
  };
}

// Amazon sends its "move to FBA" sales forecast as a warning. Nothing is wrong with the listing.
export const isPromotion = (issue) => issue.code === "101265" && /sales forecast on FBA conversion/i.test(issue.message);

export function normalizeAmazonListing(item) {
  const summary = list(item.summaries).find((entry) => entry?.marketplaceId === MARKETPLACE) || {};
  const statuses = list(summary.status);
  return {
    sku: item.sku,
    asin: text(summary.asin, 40) || null,
    title: text(summary.itemName, 500) || text(forMarketplace(item.attributes?.item_name)[0]?.value, 500),
    productType: text(summary.productType, 100) || null,
    buyable: statuses.includes("BUYABLE"),
    // Amazon's word for "shoppers can find it in search".
    discoverable: statuses.includes("DISCOVERABLE"),
    color: text(forMarketplace(item.attributes?.color)[0]?.value, 100) || null,
    // The entry that groups color or size variations. Shoppers buy the variations, never this one.
    isVariationParent: forMarketplace(item.attributes?.parentage_level)[0]?.value === "parent",
    imageUrl: httpsUrl(summary.mainImage?.link),
    ...readPricing(item),
    ...readFulfillment(item),
    issues: list(item.issues).filter((issue) => issue && typeof issue === "object").slice(0, 100).map((issue) => ({
      code: text(issue.code, 100), severity: text(issue.severity, 40).toUpperCase(), message: text(issue.message),
      attributes: list(issue.attributeNames).map((name) => text(name, 128)).filter(Boolean),
    })),
  };
}

// Offer, stock, and image values have their own places in the live view.
const HIDDEN_ATTRIBUTES = /^(item_name|bullet_point|product_description|purchasable_offer|list_price|fulfillment_availability|.*image_locator.*)$/;

function attributeText(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return [...new Set(value.map(attributeText).filter(Boolean))].join("; ");
  if (typeof value !== "object") return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
  const fields = Object.entries(value).filter(([key]) => !["marketplace_id", "language_tag", "audience"].includes(key));
  if (fields.some(([key]) => key === "value")) {
    return [attributeText(value.value), typeof value.unit === "string" ? value.unit : ""].filter(Boolean).join(" ");
  }
  return fields.map(([key, entry]) => { const shown = attributeText(entry); return shown ? `${key.replace(/_/g, " ")}: ${shown}` : ""; }).filter(Boolean).join(", ");
}

/** Each photo with its place on Amazon: 0 is the main photo. Places can be empty in between. A link the app can't use is null. */
export function amazonPhotoPositions(item) {
  return Object.entries(item?.attributes || {}).flatMap(([key, value]) => {
    const position = key === "main_product_image_locator" ? 0 : Number(/^other_product_image_locator_(\d+)$/.exec(key)?.[1] ?? NaN);
    const location = forMarketplace(value)[0]?.media_location;
    return Number.isInteger(position) && location ? [{ position, url: httpsUrl(location) }] : [];
  }).sort((a, b) => a.position - b.position);
}

export function normalizeAmazonDetail(item) {
  const attributes = item.attributes && typeof item.attributes === "object" ? item.attributes : {};
  const images = amazonPhotoPositions({ attributes }).map(({ url }) => url).filter(Boolean);
  const listing = normalizeAmazonListing(item);
  return {
    ...listing,
    issues: listing.issues.filter((issue) => !isPromotion(issue)),
    suggestions: listing.issues.filter(isPromotion).map((issue) => issue.message),
    title: text(forMarketplace(attributes.item_name)[0]?.value, 500) || listing.title,
    description: text(forMarketplace(attributes.product_description)[0]?.value, 10_000),
    bullets: forMarketplace(attributes.bullet_point).map((entry) => text(entry.value)).filter(Boolean),
    images: images.length ? images : [listing.imageUrl].filter(Boolean),
    attributes: Object.entries(attributes).filter(([key]) => !HIDDEN_ATTRIBUTES.test(key))
      .map(([key, value]) => ({ name: key.replace(/_/g, " "), value: attributeText(forMarketplace(value)).slice(0, 2000) }))
      .filter((entry) => entry.value).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** "scheduled", "active", or "ended"; null when the listing has no sale price. */
export function saleState({ salePriceCents, saleStartsAt, saleEndsAt }, now = new Date()) {
  if (salePriceCents == null) return null;
  if (saleEndsAt) {
    // A date without a time means the sale runs through that whole day.
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(saleEndsAt);
    if (Date.parse(saleEndsAt) + (dateOnly ? 86_400_000 : 0) <= now.getTime()) return "ended";
  }
  return saleStartsAt && Date.parse(saleStartsAt) > now.getTime() ? "scheduled" : "active";
}
export const isSaleActive = (listing, now) => saleState(listing, now) === "active";

/** Problems with a key that stays the same when Amazon rewords the message. */
export function amazonProblemEntries(listing) {
  const entries = listing.issues.filter((issue) => PROBLEM_SEVERITIES.has(issue.severity) && !isPromotion(issue))
    .map((issue) => ({ key: [issue.code || issue.message, ...[...issue.attributes].sort()].join("|"), message: issue.message || issue.code }));
  if (listing.quantity === 0 && !listing.isVariationParent) entries.push({ key: "quantity", message: "Amazon quantity is 0." });
  return entries;
}
export const amazonProblems = (listing) => amazonProblemEntries(listing).map((entry) => entry.message);

function createGroups() {
  const parents = new Map();
  const find = (key) => {
    if (!parents.has(key)) parents.set(key, key);
    let root = key;
    while (parents.get(root) !== root) root = parents.get(root);
    parents.set(key, root);
    return root;
  };
  return { find, join: (a, b) => { parents.set(find(a), find(b)); } };
}

const draftsByAmazonSku = (drafts) => new Map(drafts.flatMap((draft) => draft.amazonSkus.map((sku) => [sku, draft])));

/** Finds the Etsy listing behind a SKU. The order of the checks is described at buildCatalogRows. */
export function createEtsyLinker({ etsyListings = [], drafts = [], matches = [] }) {
  const etsyIds = new Set(etsyListings.map((listing) => listing.listingId));
  const matchBySku = new Map(matches.map((match) => [match.amazonSku, match]));
  const draftBySku = draftsByAmazonSku(drafts);
  const listingIdsBySku = new Map();
  for (const listing of etsyListings) for (const sku of listing.skus) listingIdsBySku.set(sku, [...(listingIdsBySku.get(sku) || []), listing.listingId]);
  return (sku) => {
    if (matchBySku.has(sku)) return { listingId: matchBySku.get(sku).etsyListingId, matched: true };
    if (draftBySku.has(sku)) return { listingId: draftBySku.get(sku).etsyListingId };
    if (etsyIds.has(sku)) return { listingId: sku };
    const candidates = listingIdsBySku.get(sku) || [];
    return candidates.length === 1 ? { listingId: candidates[0] } : { listingId: null, sharedBy: candidates.length };
  };
}

/**
 * Builds one row per Amazon SKU, and one row for each remaining product or Etsy
 * listing. Links, strongest first: a saved match, the app draft that created the
 * Amazon SKU, a SKU that is an Etsy listing ID (ShipStation uses the ID when the
 * listing has no SKU), then an identical SKU. A SKU used by several Etsy listings
 * cannot identify one design, so it links nothing and is reported as a problem.
 * Private Etsy listings, made for one buyer, and listings Etsy no longer has are
 * left out along with their ShipStation products unless they have an Amazon listing or a draft.
 */
export function buildCatalogRows({ products = [], etsyListings = [], amazonListings = [], drafts = [], matches = [], etsyComplete = true, now = new Date() }) {
  const etsyById = new Map(etsyListings.map((listing) => [listing.listingId, listing]));
  const matchBySku = new Map(matches.map((match) => [match.amazonSku, match]));
  const draftBySku = draftsByAmazonSku(drafts);
  const draftByListing = new Map(drafts.map((draft) => [draft.etsyListingId, draft]));

  const groups = createGroups();
  const etsyLinkForSku = createEtsyLinker({ etsyListings, drafts, matches });
  const skus = new Set([...products.map((product) => product.sku).filter(Boolean), ...amazonListings.map((listing) => listing.sku)]);
  for (const sku of skus) {
    const { listingId } = etsyLinkForSku(sku);
    groups.find(`sku:${sku}`);
    if (listingId) groups.join(`sku:${sku}`, `etsy:${listingId}`);
  }

  const members = new Map();
  const member = (key) => {
    const root = groups.find(key);
    if (!members.has(root)) members.set(root, { products: [], amazon: [], etsyId: null });
    return members.get(root);
  };
  for (const listing of etsyListings) member(`etsy:${listing.listingId}`).etsyId = listing.listingId;
  for (const product of products) member(product.sku ? `sku:${product.sku}` : `product:${product.productId}`).products.push(product);
  for (const listing of amazonListings) member(`sku:${listing.sku}`).amazon.push(listing);

  const rows = [];
  const shownDrafts = new Set();
  for (const group of members.values()) {
    for (const amazon of group.amazon.length ? group.amazon : [null]) {
      const own = amazon ? group.products.filter((product) => product.sku === amazon.sku) : [];
      const otherAmazonSkus = new Set(group.amazon.filter((listing) => listing !== amazon).map((listing) => listing.sku));
      const related = group.products.filter((product) => !otherAmazonSkus.has(product.sku));
      const link = etsyLinkForSku(amazon?.sku || related[0]?.sku || "");
      const etsyId = group.etsyId || link.listingId || null;
      const etsy = etsyById.get(etsyId) || null;
      const draft = (amazon && draftBySku.get(amazon.sku)) || (etsyId && draftByListing.get(etsyId)) || null;
      if ((etsy?.isPrivate || etsy?.isMissing) && !amazon && !draft) continue;
      if (draft) shownDrafts.add(draft.id);
      const allSkus = [...new Set([amazon?.sku, ...related.map((product) => product.sku), ...(etsy?.skus || [])].filter(Boolean))];
      // The Etsy listings that share this SKU already have their own rows.
      if (!amazon && !etsyId && link.sharedBy > 1) continue;
      const problems = amazon ? amazonProblems(amazon) : [];
      if (link.sharedBy > 1) problems.push(`SKU ${amazon.sku} is on ${link.sharedBy} Etsy listings, so it can't be matched automatically.`);
      const onSale = amazon ? isSaleActive(amazon, now) : false;
      const matchState = !amazon ? null : matchBySku.has(amazon.sku) ? (link.listingId ? "saved" : "not_on_etsy") : etsyId ? "automatic" : "needed";
      const key = amazon ? `amazon:${amazon.sku}` : etsyId ? `etsy:${etsyId}` : `product:${related[0].productId}`;
      rows.push({
        key,
        title: etsy?.title || amazon?.title || own[0]?.name || related[0]?.name || draft?.title || "Untitled product",
        sku: allSkus[0] || null,
        otherSkus: allSkus.slice(1),
        imageUrl: etsy?.imageUrl || amazon?.imageUrl || null,
        etsy: etsyId ? { listingId: etsyId, url: `https://www.etsy.com/listing/${etsyId}`, forSale: Boolean(etsy && !etsy.isEnded) } : null,
        amazon: amazon ? {
          sku: amazon.sku, asin: amazon.asin, buyable: amazon.buyable,
          priceCents: onSale ? amazon.salePriceCents : amazon.regularPriceCents, regularPriceCents: onSale ? amazon.regularPriceCents : null,
          quantity: amazon.quantity, fulfilledByAmazon: amazon.fulfilledByAmazon,
          color: amazon.color || null, isVariationParent: Boolean(amazon.isVariationParent),
        } : null,
        draft: draft ? { id: draft.id, submitted: draft.submitted } : null,
        matchState,
        problems,
        suggestions: amazon ? amazon.issues.filter(isPromotion).map((issue) => issue.message) : [],
        needsAttention: problems.length > 0 || Boolean(amazon && !amazon.buyable && !amazon.isVariationParent),
        etsyUnitsSold: etsy?.unitsSold ?? null,
        isAddOn: ADD_ON_LISTING_IDS.has(etsyId),
        // Without every active Etsy listing, a missing one says nothing about the product.
        isInactive: etsyComplete && !amazon && !draft && (!etsy || Boolean(etsy.isEnded)),
      });
    }
  }
  // A draft stays reachable after its Etsy listing ends.
  for (const draft of drafts) {
    if (shownDrafts.has(draft.id)) continue;
    rows.push({
      key: `draft:${draft.id}`, title: draft.title || "Untitled draft", sku: null, otherSkus: [], imageUrl: null,
      etsy: { listingId: draft.etsyListingId, url: `https://www.etsy.com/listing/${draft.etsyListingId}`, forSale: false },
      amazon: null, draft: { id: draft.id, submitted: draft.submitted }, matchState: null, problems: [], suggestions: [], needsAttention: false, etsyUnitsSold: null, isAddOn: false, isInactive: false,
    });
  }
  return rows.sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }) || a.key.localeCompare(b.key));
}
