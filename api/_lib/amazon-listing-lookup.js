// Read-only facts about Amazon listings, for a Claude that checks them before advertising (To-Do item 49).
// It only reads: nothing here can change a listing or anything the app has saved.
import { createAmazonProductionClient, hasAmazonProductionConfig } from "./amazon-production-client.js";
import { isPromotion, normalizeAmazonDetail, saleState } from "./listing-catalog.js";
import { createListingCatalogStore } from "./listing-catalog-store.js";
import { listingError } from "./listing-store.js";

const toFacts = (listing, now) => ({
  sku: listing.sku,
  asin: listing.asin,
  title: listing.title,
  regularPriceCents: listing.regularPriceCents,
  salePriceCents: listing.salePriceCents,
  saleStartsAt: listing.saleStartsAt,
  saleEndsAt: listing.saleEndsAt,
  saleState: saleState(listing, now),
  quantity: listing.quantity,
  // Amazon counts the stock of these itself, so their quantity can be empty.
  fulfilledByAmazon: listing.fulfilledByAmazon,
  buyable: listing.buyable,
  discoverable: listing.discoverable,
  isVariationParent: Boolean(listing.isVariationParent),
  issues: listing.issues.filter((issue) => !isPromotion(issue)),
});

export function createAmazonListingLookup({
  store = createListingCatalogStore(),
  createAmazon = () => createAmazonProductionClient({ env: process.env }),
  configured = () => hasAmazonProductionConfig(process.env),
  clock = () => new Date(),
} = {}) {
  return {
    /** Every listing in the copy the hourly refresh saved, without descriptions and bullet points. */
    async list({ workspaceId }) {
      const { amazon } = await store.getSnapshots({ workspaceId });
      const listings = (amazon?.items || []).map((listing) => toFacts(listing, clock()));
      return { listings, total: amazon?.totalAvailable ?? listings.length, fetchedAt: amazon?.fetchedAt || null, error: amazon?.error || null };
    },
    /** One listing as Amazon has it now, with its description and bullet points. */
    async read({ sku }) {
      if (!configured()) throw listingError(409, "Amazon is not connected.");
      const item = await createAmazon().read({ sku });
      if (!item) throw listingError(404, "Amazon has no listing with that SKU.");
      const detail = normalizeAmazonDetail({ ...item, sku });
      return { listing: { ...toFacts(detail, clock()), description: detail.description, bullets: detail.bullets }, checkedAt: clock().toISOString() };
    },
  };
}
