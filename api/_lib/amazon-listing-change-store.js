import { createListingChangeStore } from "./listing-change-store.js";

export function createAmazonListingChangeStore(options = {}) {
  return createListingChangeStore({
    changesTable: "amazon_listing_changes", confirmersTable: "amazon_change_confirmers", key: "sku", keyColumn: "amazon_sku",
    extra: { productType: "product_type", submissionId: "submission_id" }, ...options,
  });
}
