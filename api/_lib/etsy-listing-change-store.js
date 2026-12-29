import { createListingChangeStore } from "./listing-change-store.js";

export function createEtsyListingChangeStore(options = {}) {
  return createListingChangeStore({ changesTable: "etsy_listing_changes", confirmersTable: "etsy_change_confirmers", key: "listingId", keyColumn: "etsy_listing_id", ...options });
}
