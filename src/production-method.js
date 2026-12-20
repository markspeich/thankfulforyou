// How an order item is produced: laser-cut acrylic or 3D printed.
// Shared by the API and the page, so it has no dependencies.

export const PRODUCTION_TAGS = Object.freeze({
  acrylic: "Laser Cut Acrylic",
  printed: "3d Printed",
});

export const PRODUCTION_METHOD_LABELS = Object.freeze({
  acrylic: "Laser cut acrylic",
  printed: "3D printed",
});

/** The production method a ShipStation tag name stands for, or null. */
export function productionMethodForTag(tagName) {
  const name = String(tagName ?? "").trim().toLowerCase();
  if (name === PRODUCTION_TAGS.acrylic.toLowerCase()) return "acrylic";
  if (name === PRODUCTION_TAGS.printed.toLowerCase()) return "printed";
  return null;
}

/**
 * Listing key for production-method mapping: the Amazon SKU when present,
 * otherwise the listing id. Matches public.order_item_listing_key in SQL.
 */
export function listingKeyFor({ sku, listingId } = {}) {
  const cleanSku = String(sku ?? "").trim();
  if (cleanSku) return `sku:${cleanSku}`;
  const cleanListing = String(listingId ?? "").trim();
  return cleanListing ? `listing:${cleanListing}` : null;
}

/**
 * Resolves an item's production method.
 * - The ShipStation tag wins when it names exactly one method.
 * - Otherwise the saved listing mapping is used.
 * - Otherwise the operator has to choose.
 *
 * productionTags: tag names from ShipStation, or null when not checked yet.
 * listingMethod: "acrylic" | "printed" | null from the listing mapping.
 */
export function resolveProductionMethod({ productionTags = null, listingMethod = null } = {}) {
  const methods = new Set((productionTags || []).map(productionMethodForTag).filter(Boolean));
  const tagState = productionTags == null
    ? "unchecked"
    : methods.size === 0 ? "untagged" : methods.size === 1 ? "tagged" : "conflict";
  if (methods.size === 1) {
    return { method: [...methods][0], source: "tag", tagState, needsChoice: false };
  }
  if (listingMethod === "acrylic" || listingMethod === "printed") {
    return { method: listingMethod, source: "listing", tagState, needsChoice: false };
  }
  return { method: null, source: null, tagState, needsChoice: true };
}

/**
 * Whether an item should be flagged as needing a production tag: only when it
 * has none (or its tags have not been read from ShipStation yet). An item
 * tagged both ways is a mixed order, since ShipStation tags are per order,
 * so it is not flagged.
 */
export function itemNeedsProductionTag(tagState) {
  return tagState === "untagged" || tagState === "unchecked";
}
