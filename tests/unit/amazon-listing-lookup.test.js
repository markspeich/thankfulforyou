import { describe, expect, it, vi } from "vitest";
import { createAmazonAdsHandler } from "../../api/_lib/amazon-ads-handler.js";
import { createAmazonListingLookup } from "../../api/_lib/amazon-listing-lookup.js";
import { normalizeAmazonListing } from "../../api/_lib/listing-catalog.js";

const M = "ATVPDKIKX0DER";
const item = {
  sku: "4569116470",
  summaries: [{ marketplaceId: M, asin: "B0TEST", itemName: "Counselor Badge Reel", status: ["BUYABLE", "DISCOVERABLE"] }],
  attributes: {
    product_description: [{ value: "A long description.", marketplace_id: M }],
    bullet_point: [{ value: "First", marketplace_id: M }, { value: "Second", marketplace_id: M }],
    purchasable_offer: [{ marketplace_id: M, audience: "ALL", our_price: [{ schedule: [{ value_with_tax: 19.99 }] }], discounted_price: [{ schedule: [{ value_with_tax: 15.99, start_at: "2026-12-28", end_at: "2027-01-31" }] }] }],
  },
  fulfillmentAvailability: [{ fulfillmentChannelCode: "DEFAULT", quantity: 500 }],
  issues: [
    { code: "8541", severity: "WARNING", message: "Fix the material.", attributeNames: ["material"] },
    { code: "101265", severity: "WARNING", message: "See your sales forecast on FBA conversion." },
  ],
};
const facts = {
  sku: "4569116470", asin: "B0TEST", title: "Counselor Badge Reel", regularPriceCents: 1999, salePriceCents: 1599, saleStartsAt: "2026-12-28", saleEndsAt: "2027-01-31", saleState: "active",
  quantity: 500, fulfilledByAmazon: false, buyable: true, discoverable: true, isVariationParent: false,
  issues: [{ code: "8541", severity: "WARNING", message: "Fix the material.", attributes: ["material"] }],
};

function setup({ snapshots = { amazon: { items: [normalizeAmazonListing(item)], totalAvailable: 1, fetchedAt: "2026-12-28T18:25:00Z", error: null }, etsy: { items: [{ title: "Private" }] } }, configured = true } = {}) {
  const amazon = { read: vi.fn(async ({ sku }) => (sku === item.sku ? item : null)) };
  const lookup = createAmazonListingLookup({ store: { getSnapshots: vi.fn(async () => snapshots) }, createAmazon: () => amazon, configured: () => configured, clock: () => new Date("2026-12-29T12:00:00Z") });
  const post = async (body, agentId = "marketing") => {
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
    await createAmazonAdsHandler({ env: {}, resolveAuth: async () => ({ workspaceId: "w", userId: null, agentId }), createService: () => ({ changes: () => ({}) }), createLookup: () => lookup })({ method: "POST", headers: { host: "localhost" }, body: { action: "listings", ...body } }, res);
    return { code: res.code, body: res.body };
  };
  return { amazon, post };
}

describe("Amazon listing lookup for a Claude's key", () => {
  it("lists the hourly copy without asking Amazon or sharing other sources", async () => {
    const { amazon, post } = setup();
    expect(await post({})).toEqual({ code: 200, body: { listings: [facts], total: 1, fetchedAt: "2026-12-28T18:25:00Z", error: null } });
    expect(amazon.read).not.toHaveBeenCalled();
  });
  it("reads one SKU live with its description and bullet points", async () => {
    const { post } = setup();
    expect(await post({ sku: "4569116470" })).toEqual({ code: 200, body: { listing: { ...facts, description: "A long description.", bullets: ["First", "Second"] }, checkedAt: "2026-12-29T12:00:00.000Z" } });
  });
  it("explains an unknown SKU, a missing connection, and an empty copy", async () => {
    expect(await setup().post({ sku: "nope" })).toEqual({ code: 404, body: { error: "Amazon has no listing with that SKU." } });
    expect((await setup({ configured: false }).post({ sku: "4569116470" })).code).toBe(409);
    expect((await setup({ snapshots: {} }).post({})).body).toEqual({ listings: [], total: 0, fetchedAt: null, error: null });
  });
  it("keeps listing changes out of reach of a key", async () => {
    for (const action of ["prepareAmazonChange", "confirmAmazonChange", "refreshCatalog"]) expect((await setup().post({ action, sku: "4569116470" })).code).toBe(403);
  });
});
