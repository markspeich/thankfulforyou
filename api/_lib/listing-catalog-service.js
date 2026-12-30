import { createAmazonAlertService, createCustomizationLookup } from "./amazon-alerts.js";
import { createAmazonListingChangeService, withoutChangeFailure } from "./amazon-listing-changes.js";
import { createAmazonProductionClient, hasAmazonProductionConfig } from "./amazon-production-client.js";
import { databaseErrorLogArgs } from "./database-error-log.js";
import { createEtsyListingChangeService } from "./etsy-listing-changes.js";
import { createEtsyClient } from "./etsy-client.js";
import { getEtsyConnection, getEtsyConnectionCredentials, markEtsyConnectionReconnectRequired } from "./etsy-connection-store.js";
import { refreshEtsyAuthorization } from "./etsy-oauth.js";
import { buildCatalogRows, normalizeAmazonDetail, normalizeAmazonListing, normalizeEtsyListing, saleState } from "./listing-catalog.js";
import { DETAIL_FILES, buildAmazonListings, buildEtsyListings, buildEtsyOptions } from "./listing-details.js";
import { createListingCatalogStore } from "./listing-catalog-store.js";
import { listingError } from "./listing-store.js";
import { createShipStationV1Client, readShipStationV1Config } from "./shipstation-v1-client.js";

export const CATALOG_SOURCES = Object.freeze(["shipstation", "etsy", "amazon"]);
const AMAZON_SEARCH_LIMIT = 1000;
const ETSY_LISTINGS_SCOPE = "listings_r";
const ENDED_STATES = ["sold_out", "inactive", "expired"];
const LISTING_BATCH_SIZE = 100;
// A listing with many options has hundreds of combinations, so fewer are read at once.
const INVENTORY_BATCH_SIZE = 20;
const UNITS_SOLD_DAYS = 90;
const REFRESH_TIMEOUT_MS = 150_000;

const SHIPSTATION_ERRORS = {
  configuration: "ShipStation is not connected. Its V1 API key is missing.",
  request_failed: "ShipStation refused the request. Check the V1 API key.",
  rate_limited: "ShipStation is limiting requests. Wait a minute and refresh again.",
};
const ETSY_ERRORS = {
  reauthorize: "Etsy needs to be reconnected.",
  rate_limited: "Etsy is limiting requests. Wait a minute and refresh again.",
  invalid_response: "Etsy answered, but the app could not read its listings. Refresh once more. If this message returns, the app needs a fix.",
};

function sourceErrorMessage(source, error) {
  if (error?.expose) return error.message;
  if (source === "shipstation") return SHIPSTATION_ERRORS[error?.code] || "ShipStation did not respond. Try again in a few minutes.";
  if (source === "etsy") return ETSY_ERRORS[error?.code] || "Etsy did not respond. Try again in a few minutes.";
  return "Amazon did not respond. Try again in a few minutes.";
}

const hasListingsScope = (connection) => Boolean(connection?.scopes?.includes(ETSY_LISTINGS_SCOPE));

// Null when Etsy is ready; otherwise why the operator has to connect it again.
function etsyReconnectReason(connection) {
  if (!connection) return "Etsy is not connected.";
  if (connection.status !== "connected") return "Etsy needs to be reconnected.";
  if (!hasListingsScope(connection)) return "Etsy shares only your first 100 listings, without their SKUs, until you let this app read your listings. Reconnect Etsy and approve it there.";
  return null;
}

export function createListingCatalogService({
  store = createListingCatalogStore(),
  alerts = createAmazonAlertService({ catalogStore: store }),
  changes = createAmazonListingChangeService(),
  etsyChanges = createEtsyListingChangeService(),
  env = process.env,
  createShipStation = () => createShipStationV1Client(readShipStationV1Config(env)),
  createEtsy = createEtsyClient,
  createAmazon = () => createAmazonProductionClient({ env }),
  amazonConfigured = () => hasAmazonProductionConfig(env),
  getConnection = getEtsyConnectionCredentials,
  getConnectionStatus = getEtsyConnection,
  refreshAccess = refreshEtsyAuthorization,
  markReconnect = markEtsyConnectionReconnectRequired,
  clock = () => new Date(),
} = {}) {
  async function readShipStation({ signal }) {
    const items = await createShipStation().listProducts({ signal });
    return { items, totalAvailable: items.length };
  }

  // ShipStation keeps a product for every Etsy listing that ever sold. Look for the listing IDs
  // that are no longer active among the ended ones. Etsy stops returning deleted listings and
  // most private ones, so an ID it does not know at all is saved as missing. Both get hidden.
  async function readHiddenListings({ workspaceId, client, shopId, activeIds, signal }) {
    const snapshots = await store.getSnapshots({ workspaceId });
    const wanted = new Set((snapshots.shipstation?.items || []).map((product) => product.sku).filter((sku) => /^\d{8,11}$/.test(sku) && !activeIds.has(sku)));
    const found = new Map();
    let complete = true;
    for (const state of ENDED_STATES) {
      if (found.size >= wanted.size) break;
      try {
        const { listings, total } = await client.listEndedListings({ shopId, state, signal });
        if (total > listings.length) complete = false;
        for (const listing of listings) if (wanted.has(String(listing.listing_id))) found.set(String(listing.listing_id), { ...normalizeEtsyListing(listing), isEnded: true });
      } catch (error) {
        complete = false;
        console.warn("Etsy ended listings unavailable", state, error?.code || error?.name || "Error", error?.detail || "");
      }
    }
    // Keep what the last refresh knew about the listings Etsy did not answer for this time.
    if (!complete) for (const listing of snapshots.etsy?.items || []) if (listing.isEnded && wanted.has(listing.listingId) && !found.has(listing.listingId)) found.set(listing.listingId, listing);
    const known = [...found.values()];
    const missing = complete ? [...wanted].filter((listingId) => !found.has(listingId)).map((listingId) => ({ listingId, skus: [], isEnded: true, isMissing: true })) : [];
    const items = [...known.filter((listing) => listing.isPrivate || listing.isMissing), ...missing];
    return { items, check: { complete, unknown: wanted.size, found: known.filter((listing) => !listing.isMissing).length, hidden: items.length } };
  }

  /** Runs `read` with a working Etsy client, and remembers when Etsy wants to be connected again. */
  async function withEtsy({ workspaceId }, read) {
    const connection = await getConnection({ workspaceId });
    if (!connection || connection.status !== "connected" || !connection.etsyShopId || !connection.accessToken) throw listingError(409, "Etsy is not connected.");
    try {
      let token = connection.accessToken;
      if (Date.parse(connection.accessTokenExpiresAt) <= clock().getTime() + 300_000) {
        if (!connection.refreshToken) throw Object.assign(new Error("Etsy authorization expired."), { code: "reauthorize" });
        token = (await refreshAccess({ workspaceId, refreshToken: connection.refreshToken, now: clock() })).accessToken;
      }
      return await read({ client: createEtsy({ getAccessToken: async () => token }), connection });
    } catch (error) {
      if (error?.code === "reauthorize") await markReconnect({ workspaceId });
      throw error;
    }
  }

  const readUnitsSold = ({ workspaceId }) => store.listEtsyUnitsSold({ workspaceId, since: new Date(clock().getTime() - UNITS_SOLD_DAYS * 86_400_000).toISOString() });

  function readEtsy({ workspaceId, signal, shipStationRead }) {
    return withEtsy({ workspaceId }, async ({ client, connection }) => {
      const { listings, total } = await client.listActiveListings({ shopId: connection.etsyShopId, ownerAccess: hasListingsScope(connection), signal });
      await withoutChangeFailure(() => etsyChanges.recordLive({ workspaceId, listings, client }), undefined, "Etsy");
      const images = new Map();
      for (let start = 0; start < listings.length; start += LISTING_BATCH_SIZE) {
        const listingIds = listings.slice(start, start + LISTING_BATCH_SIZE).map((listing) => String(listing.listing_id));
        try {
          for (const listing of await client.getListingsWithImages({ listingIds, signal })) images.set(String(listing.listing_id), listing.images || []);
        } catch (error) {
          // Photos are optional: the page shows a placeholder without them.
          console.warn("Etsy listing photos unavailable", error?.code || error?.name || "Error", error?.detail || "");
        }
      }
      const items = listings.map((listing) => normalizeEtsyListing(listing, images.get(String(listing.listing_id))));
      if (items.some((item) => !item.skus.length)) {
        const ordered = await store.listOrderedEtsySkus({ workspaceId });
        for (const item of items) if (!item.skus.length) item.skus = [...(ordered.get(item.listingId) || [])];
      }
      try {
        const sold = await readUnitsSold({ workspaceId });
        for (const item of items) item.unitsSold = sold.get(item.listingId) || 0;
      } catch (error) {
        // Sales counts are optional: the page leaves the column blank without them.
        console.warn("Etsy units sold unavailable", ...databaseErrorLogArgs(error));
      }
      await shipStationRead;
      const ended = await readHiddenListings({ workspaceId, client, shopId: connection.etsyShopId, activeIds: new Set(items.map((item) => item.listingId)), signal });
      console.info("Etsy ended listings checked", JSON.stringify(ended.check));
      return { items: [...items, ...ended.items], totalAvailable: total, endedCheck: ended.check };
    });
  }

  /** Reads every active listing now, then what `file` needs in batches. A batch that fails stops the download, so no file is silently short. */
  function readEtsyDetails({ workspaceId, file, signal }) {
    return withEtsy({ workspaceId }, async ({ client, connection }) => {
      if (!hasListingsScope(connection)) throw listingError(409, "Etsy has not let this app read all your listings yet. Reconnect Etsy on the Listings page and approve it there.");
      const { listings: active, total } = await client.listActiveListings({ shopId: connection.etsyShopId, ownerAccess: true, signal });
      // Private listings are hidden on the Listings page too.
      const listings = active.filter((listing) => listing.is_private !== true).sort((a, b) => String(a.title ?? "").localeCompare(String(b.title ?? ""), "en", { sensitivity: "base" }));
      const missing = Math.max(0, total - active.length);
      const readBatches = async (size, read) => {
        const byId = new Map();
        for (let start = 0; start < listings.length; start += size) {
          for (const listing of await read({ listingIds: listings.slice(start, start + size).map((entry) => String(entry.listing_id)), signal })) byId.set(String(listing.listing_id), listing);
        }
        return byId;
      };
      if (file === "etsyListings") {
        const details = await readBatches(LISTING_BATCH_SIZE, client.getListingDetails);
        return { ...buildEtsyListings({ listings, details, unitsSold: await readUnitsSold({ workspaceId }) }), missing: missing + listings.filter((listing) => !details.has(String(listing.listing_id))).length };
      }
      const answers = await readBatches(INVENTORY_BATCH_SIZE, client.getListingInventories);
      const inventories = new Map([...answers].filter(([, listing]) => Array.isArray(listing.inventory?.products)).map(([id, listing]) => [id, listing.inventory]));
      return { ...buildEtsyOptions({ listings, inventories }), missing: missing + listings.filter((listing) => !inventories.has(String(listing.listing_id))).length };
    });
  }

  async function readAmazon({ workspaceId }) {
    if (!amazonConfigured()) throw listingError(409, "Amazon is not connected.");
    const { items, total } = await createAmazon().searchAll();
    await withoutChangeFailure(() => changes.recordLive({ workspaceId, items }));
    return { items: items.map(normalizeAmazonListing), totalAvailable: total };
  }

  const readers = { shipstation: readShipStation, etsy: readEtsy, amazon: readAmazon };

  async function describe({ workspaceId }) {
    const [snapshots, matches, drafts, connection, settings, waiting, etsyWaiting] = await Promise.all([store.getSnapshots({ workspaceId }), store.listMatches({ workspaceId }), store.listDrafts({ workspaceId }), getConnectionStatus({ workspaceId }), alerts.listCustomizationSettings({ workspaceId }), withoutChangeFailure(() => changes.countWaiting({ workspaceId }), new Map()), withoutChangeFailure(() => etsyChanges.countWaiting({ workspaceId }), new Map(), "Etsy")]);
    const customization = createCustomizationLookup({ settings, snapshots, drafts, matches });
    const items = (source) => snapshots[source]?.items || [];
    const activeEtsy = items("etsy").filter((listing) => !listing.isEnded);
    const amazonTotal = snapshots.amazon?.totalAvailable || 0;
    const etsyTotal = snapshots.etsy?.totalAvailable || 0;
    return {
      rows: buildCatalogRows({ products: items("shipstation"), etsyListings: items("etsy"), amazonListings: items("amazon"), drafts, matches, etsyComplete: Boolean(snapshots.etsy?.fetchedAt) && activeEtsy.length >= etsyTotal, now: clock() })
        .map((row) => (row.etsy ? { ...row, etsyChangesToConfirm: etsyWaiting.get(row.etsy.listingId) || 0 } : row))
        .map((row) => (row.amazon ? { ...row, customizationType: customization.forSku(row.amazon.sku), changesToConfirm: waiting.get(row.amazon.sku) || 0 } : row)),
      etsyListings: activeEtsy.filter((listing) => !listing.isPrivate).map(({ listingId, title, url, skus, priceCents, imageUrl }) => ({ listingId, title, url, skus, priceCents, imageUrl })),
      sources: CATALOG_SOURCES.map((source) => ({ source, fetchedAt: snapshots[source]?.fetchedAt || null, error: snapshots[source]?.error || null })),
      etsyReconnect: etsyReconnectReason(connection),
      warnings: [
        ...(etsyTotal > activeEtsy.length ? [`Etsy reports ${etsyTotal.toLocaleString("en-US")} active listings but shared ${activeEtsy.length.toLocaleString("en-US")}. Some listings are missing.`] : []),
        ...(amazonTotal > Math.max(AMAZON_SEARCH_LIMIT, items("amazon").length)
        ? [`Amazon has ${amazonTotal.toLocaleString("en-US")} SKUs but only shares the first ${items("amazon").length.toLocaleString("en-US")} with this page. Some listings are missing.`] : []),
      ],
    };
  }

  return {
    describe,
    /** One file of `Download all details`, read from Etsy or Amazon at this moment. Nothing is saved. */
    async readDetails({ workspaceId, file }) {
      if (!DETAIL_FILES.includes(file)) throw listingError(400, "Choose a file to download.");
      const source = file === "amazonListings" ? "amazon" : "etsy";
      try {
        if (source === "etsy") return await readEtsyDetails({ workspaceId, file, signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) });
        if (!amazonConfigured()) throw listingError(409, "Amazon is not connected.");
        const [{ items, total }, { rows }] = await Promise.all([createAmazon().searchAll(), describe({ workspaceId })]);
        return { ...buildAmazonListings({ items, catalogRows: rows }), missing: Math.max(0, total - items.length) };
      } catch (error) {
        console.error("Listing details download failed", file, error?.code || error?.name || "Error", error?.detail || "", ...databaseErrorLogArgs(error));
        throw error?.expose ? error : listingError(502, sourceErrorMessage(source, error));
      }
    },
    async refresh({ workspaceId }) {
      const signal = AbortSignal.timeout(REFRESH_TIMEOUT_MS);
      let endedListings = null;
      let listingAlerts = null;
      const refreshSource = async (source, context = {}) => {
        let result;
        try {
          result = await readers[source]({ workspaceId, signal, ...context });
        } catch (error) {
          console.error("Listing catalog refresh failed", source, error?.code || error?.name || "Error", error?.detail || "", ...databaseErrorLogArgs(error));
          await store.saveFailure({ workspaceId, source, message: sourceErrorMessage(source, error) });
          return;
        }
        const { endedCheck, ...snapshot } = result;
        if (endedCheck) endedListings = endedCheck;
        if (source === "amazon") {
          try {
            const previous = (await store.getSnapshots({ workspaceId })).amazon?.items || [];
            listingAlerts = await alerts.checkListings({ workspaceId, previous, current: snapshot.items, complete: snapshot.items.length >= (snapshot.totalAvailable || 0) });
          } catch (error) {
            // Keep the previous read, so the next refresh still sees what changed.
            console.error("Amazon listing alerts failed", ...databaseErrorLogArgs(error));
            await store.saveFailure({ workspaceId, source, message: "The app could not save its alerts about listing changes. Refresh again." });
            return;
          }
        }
        await store.saveSnapshot({ workspaceId, source, ...snapshot });
      };
      const shipStationRead = refreshSource("shipstation");
      await Promise.all([shipStationRead, refreshSource("etsy", { shipStationRead }), refreshSource("amazon")]);
      return { ...await describe({ workspaceId }), endedListings, listingAlerts };
    },
    async getAmazonListing({ workspaceId, userId = null, sku }) {
      if (!amazonConfigured()) throw listingError(409, "Amazon is not connected.");
      const [item, { rows }] = await Promise.all([createAmazon().read({ sku }), describe({ workspaceId })]);
      if (!item) throw listingError(404, "Amazon has no listing with that SKU.");
      const detail = normalizeAmazonDetail({ ...item, sku });
      const row = rows.find((entry) => entry.amazon?.sku === sku) || null;
      const editing = await withoutChangeFailure(() => changes.describe({ workspaceId, userId, sku, item }), null);
      return { ...detail, editing, saleState: saleState(detail, clock()), checkedAt: clock().toISOString(), etsy: row?.etsy || null, draftId: row?.draft?.id || null, customizationType: row?.customizationType ?? null };
    },
    async saveMatch({ workspaceId, userId, amazonSku, choice, etsyListingId }) {
      if (typeof amazonSku !== "string" || !amazonSku.trim() || amazonSku.length > 100) throw listingError(400, "Choose an Amazon listing to match.");
      const snapshots = await store.getSnapshots({ workspaceId });
      if (!(snapshots.amazon?.items || []).some((listing) => listing.sku === amazonSku)) throw listingError(404, "That Amazon listing is no longer on this page. Refresh and try again.");
      if (choice === "automatic") {
        await store.deleteMatch({ workspaceId, amazonSku });
      } else if (choice === "notOnEtsy") {
        await store.saveMatch({ workspaceId, userId, amazonSku, etsyListingId: null });
      } else if (choice === "listing") {
        if (!(snapshots.etsy?.items || []).some((listing) => listing.listingId === String(etsyListingId))) throw listingError(400, "Choose one of your Etsy listings.");
        await store.saveMatch({ workspaceId, userId, amazonSku, etsyListingId: String(etsyListingId) });
      } else throw listingError(400, "Choose an Etsy listing.");
      return describe({ workspaceId });
    },
  };
}
