import { describe, expect, it, vi } from "vitest";
import { createEtsyClient } from "../../api/_lib/etsy-client.js";
import { createListingCatalogService } from "../../api/_lib/listing-catalog-service.js";
import { createListingsHandler } from "../../api/_lib/listing-handler.js";
import { buildAmazonListings, buildEtsyListings, buildEtsyOptions } from "../../api/_lib/listing-details.js";
import { toCsv } from "../../src/listings-page.js";

const usd = (cents) => ({ amount: cents, divisor: 100, currency_code: "USD" });
const product = (reel, color, cents, isOn = true) => ({ property_values: [{ property_id: 513, property_name: "Badge Reel", values: [reel] }, { property_id: 200, property_name: "Color", values: [color] }], offerings: [{ price: usd(cents), quantity: 5, is_enabled: isOn }] });
const inventory = { products: [product("Swivel Alligator", "Red", 1899), product("Swivel Alligator", "Blue", 2099, false), product("MRI Safe", "Red", 2299, false), product("MRI Safe", "Blue", 2299, false), { ...product("Gone", "Red", 100), is_deleted: true }] };
const listing = (id, values = {}) => ({ listing_id: id, title: `Reel ${id}`, price: usd(1899), quantity: 5, tags: ["nurse", "gift"], ...values });
const asRecords = ({ header, rows }) => rows.map((row) => Object.fromEntries(header.map((name, index) => [name, row[index]])));

describe("listing detail files", () => {
  it("gives each choice a row, with whether buyers can get it and what it costs", () => {
    const records = asRecords(buildEtsyOptions({ listings: [listing(1), listing(2)], inventories: new Map([["1", inventory], ["2", { products: [{ property_values: [], offerings: [] }] }]]) }));
    expect(records.map((row) => [row.Option, row.Choice, row.On, row["Lowest price"], row["Highest price"], row["Combinations on"], row["Combinations in total"]])).toEqual([
      ["Badge Reel", "Swivel Alligator", "Yes", "18.99", "18.99", 1, 2],
      ["Badge Reel", "MRI Safe", "No", "22.99", "22.99", 0, 2],
      ["Color", "Red", "Yes", "18.99", "18.99", 1, 2],
      ["Color", "Blue", "No", "20.99", "22.99", 0, 2],
    ]);
  });
  it("describes an Etsy listing in one row", () => {
    const details = new Map([["1", { images: [{}, {}], personalization: { personalization_questions: [{ question_text: "Name", instructions: "As printed", required: true, max_allowed_characters: 20 }, { question_text: "Font", options: [{ label: "Script" }, { label: "Block" }] }] } }]]);
    const [row] = asRecords(buildEtsyListings({ listings: [listing(1, { title: "Nurse &amp; Co", has_variations: true, views: 40, num_favorers: 3, original_creation_timestamp: 1766970000 })], details, unitsSold: new Map([["1", 4]]) }));
    expect(row).toMatchObject({ Title: "Nurse & Co", Price: "18.99", "Has options": "Yes", Tags: "nurse, gift", Photos: 2, Views: 40, Favorites: 3, "Units sold in 90 days": 4, Created: "2025-12-28" });
    expect(row["Personalization questions"]).toBe("Name - As printed (required; up to 20 characters)\nFont (optional; choices: Script, Block)");
  });
  it("describes an Amazon SKU with its Etsy listing", () => {
    const item = { sku: "A", summaries: [{ marketplaceId: "ATVPDKIKX0DER", asin: "B0", itemName: "Reel", status: ["BUYABLE"] }], attributes: { bullet_point: [{ value: "One" }, { value: "Two" }], main_product_image_locator: [{ media_location: "https://a/1.jpg" }] }, fulfillmentAvailability: [{ fulfillmentChannelCode: "DEFAULT", quantity: 0 }] };
    const [row] = asRecords(buildAmazonListings({ items: [item], catalogRows: [{ amazon: { sku: "A" }, etsy: { listingId: "1", url: "https://www.etsy.com/listing/1" } }] }));
    expect(row).toMatchObject({ "Amazon SKU": "A", ASIN: "B0", Status: "For sale", "Etsy listing ID": "1", Quantity: 0, "Bullet points": "One\nTwo", Photos: 1, Problems: "Amazon quantity is 0.", "Sale price": "" });
  });
  it("quotes line breaks and never writes a formula", () => {
    expect(toCsv([["a\nb", "=1+1", 0, null]])).toBe("\"a\nb\",'=1+1,0,");
  });
});

function setup({ listings = [listing(1), listing(2, { is_private: true }), listing(3)], total = listings.length, scopes = ["listings_r"], client = {} } = {}) {
  const etsyClient = {
    listActiveListings: vi.fn(async () => ({ listings, total })),
    getListingDetails: vi.fn(async ({ listingIds }) => listingIds.map((id) => ({ listing_id: Number(id), images: [{}] }))),
    getListingInventories: vi.fn(async ({ listingIds }) => listingIds.map((id) => ({ listing_id: Number(id), inventory }))),
    ...client,
  };
  const markReconnect = vi.fn();
  const service = createListingCatalogService({
    store: { listEtsyUnitsSold: async () => new Map(), getSnapshots: async () => ({}), listMatches: async () => [], listDrafts: async () => [] },
    alerts: { listCustomizationSettings: async () => new Map() }, changes: { countWaiting: async () => new Map() }, etsyChanges: { countWaiting: async () => new Map() },
    markReconnect, amazonConfigured: () => true, getConnectionStatus: async () => null,
    getConnection: async () => ({ status: "connected", scopes, etsyShopId: "9", accessToken: "t", accessTokenExpiresAt: "2099-01-01T00:00:00Z" }),
    createEtsy: () => etsyClient,
    createAmazon: () => ({ searchAll: async () => ({ items: [{ sku: "A" }], total: 3 }) }),
  });
  return { service, etsyClient, markReconnect };
}

describe("reading the detail files", () => {
  it("reads options in batches, leaves out private listings, and counts what Etsy did not share", async () => {
    const listings = Array.from({ length: 45 }, (_, index) => listing(index + 1, { is_private: index === 44 }));
    const { service, etsyClient } = setup({ listings, total: 46 });
    etsyClient.getListingInventories.mockImplementation(async ({ listingIds }) => listingIds.map((id) => ({ listing_id: Number(id), inventory: id === "7" ? null : inventory })));
    const file = await service.readDetails({ workspaceId: "w", file: "etsyOptions" });
    expect(etsyClient.getListingInventories.mock.calls.map(([call]) => call.listingIds.length)).toEqual([20, 20, 4]);
    expect(file.rows).toHaveLength(43 * 4);
    expect(file.missing).toBe(2);
  });
  it("reads the other two files", async () => {
    const { service } = setup();
    expect((await service.readDetails({ workspaceId: "w", file: "etsyListings" })).rows.map((row) => row[2])).toEqual(["1", "3"]);
    expect(await service.readDetails({ workspaceId: "w", file: "amazonListings" })).toMatchObject({ missing: 2, rows: [expect.arrayContaining(["A"])] });
  });
  it("stops with the reason when a batch fails, and refuses unknown files", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { service, markReconnect } = setup({ client: { getListingInventories: vi.fn(async () => { throw Object.assign(new Error("x"), { code: "reauthorize" }); }) } });
    await expect(service.readDetails({ workspaceId: "w", file: "etsyOptions" })).rejects.toMatchObject({ statusCode: 502, expose: true, message: "Etsy needs to be reconnected." });
    expect(markReconnect).toHaveBeenCalled();
    await expect(service.readDetails({ workspaceId: "w", file: "orders" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(setup({ scopes: [] }).service.readDetails({ workspaceId: "w", file: "etsyListings" })).rejects.toMatchObject({ statusCode: 409 });
  });
  it("asks Etsy for many listings at once", async () => {
    const urls = [];
    const client = createEtsyClient({ getAccessToken: async () => "t", env: { ETSY_API_KEY_KEYSTRING: "k", ETSY_API_SHARED_SECRET: "s" }, fetchImpl: async (url) => { urls.push(new URL(url)); return new Response(JSON.stringify({ count: 1, results: [listing(1)] })); } });
    await client.getListingDetails({ listingIds: ["1", "2"] });
    await client.getListingInventories({ listingIds: ["1", "2"] });
    expect(urls.map((url) => [url.pathname.split("/application")[1], Object.fromEntries(url.searchParams)])).toEqual([
      ["/listings/batch", { listing_ids: "1,2", includes: "Images,Personalization" }], ["/listings/batch/inventory", { listing_ids: "1,2" }],
    ]);
  });
  it("is served to a signed-in user", async () => {
    const readDetails = vi.fn(async () => ({ header: [], rows: [], missing: 0 }));
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await createListingsHandler({ resolveAuth: async () => ({ workspaceId: "w", userId: "u" }), store: {}, importer: {}, catalogService: { readDetails } })({ method: "GET", query: { view: "details", file: "etsyOptions" } }, res);
    expect([res.code, readDetails.mock.calls[0][0]]).toEqual([200, { workspaceId: "w", file: "etsyOptions" }]);
  });
});
