import { afterEach, describe, expect, it, vi } from "vitest";
import { createEtsyClient, EtsyWriteError } from "../../api/_lib/etsy-client.js";
import { createEtsyListingChangeService } from "../../api/_lib/etsy-listing-changes.js";
import { buildChanges, readEditableFields } from "../../api/_lib/etsy-listing-fields.js";
import { cleanPrice, readPriceFields, toInventoryUpdate, unexpectedDifferences } from "../../api/_lib/etsy-listing-prices.js";

const ID = "11111111-1111-4111-8111-111111111111";
const listing = { listing_id: 42, shop_id: 9, state: "active", title: "Badge Reel", description: "Text", tags: ["reel"], price: { amount: 1000, divisor: 100 }, quantity: 5, skus: [] };
const property = (id, name, value, extra = {}) => ({ property_id: id, property_name: name, scale_id: null, scale_name: null, value_ids: [id * 10 + value.length], values: [value], ...extra });
const product = (properties, cents, extra = {}) => ({ product_id: 1, sku: "SKU-1", is_deleted: false, property_values: properties, offerings: [{ offering_id: 7, quantity: 5, is_enabled: true, is_deleted: false, price: { amount: cents, divisor: 100, currency_code: "USD" }, readiness_state_id: 88 }], ...extra });
// Size sets the price, color does not. One color has an encoded name.
const optioned = () => ({
  products: ["Small", "Large"].flatMap((size) => ["Red", "Mom&#39;s Blue"].map((color) => product([property(1, "Size", size), property(2, "Color", color)], size === "Small" ? 1000 : 1550))),
  price_on_property: [1], quantity_on_property: [], sku_on_property: [2], readiness_state_on_property: [],
});
const plain = (cents = 1000) => ({ products: [product([], cents)], price_on_property: [], quantity_on_property: [], sku_on_property: [], readiness_state_on_property: [] });
afterEach(() => vi.restoreAllMocks());

describe("Etsy listing prices", () => {
  it("offers one price, or one for each option that sets it", () => {
    expect(readPriceFields(plain()).fields).toMatchObject([{ id: "price", label: "Price", value: 1000 }]);
    expect(readPriceFields(optioned()).fields.map(({ id, label, value }) => [id, label, value])).toEqual([["price:1=Small", "Price: Small", 1000], ["price:1=Large", "Price: Large", 1550]]);
    const both = { ...optioned(), price_on_property: [1, 2] };
    expect(readPriceFields(both).fields.map((field) => field.label)).toContain("Price: Small, Mom's Blue");
    expect(readEditableFields(listing).some((field) => field.group === "price")).toBe(false);
  });
  it("says why prices can't be changed", () => {
    expect(readPriceFields(null).note).toContain("did not share");
    expect(readPriceFields({ products: [] }).note).toContain("no prices");
    expect(readPriceFields({ ...optioned(), price_on_property: [] })).toMatchObject({ fields: [], note: expect.stringContaining("several prices") });
    const euros = plain(); euros.products[0].offerings[0].price.currency_code = "EUR";
    expect(readPriceFields(euros).note).toContain("US dollars");
  });
  it.each([["24.99", 2499], ["$1,250.5", 125050], [" 7 ", 700], [1999, 1999]])("reads %s", (value, cents) => { expect(cleanPrice("Price", value)).toBe(cents); });
  it.each(["", "free", "12.345", "-5", "1,2", "0.19", "50000.01", null, 19.99])("refuses %s", (value) => { expect(() => cleanPrice("Price", value)).toThrow("Price: "); });
  it("keeps only real differences", () => {
    expect(buildChanges(listing, { "price:1=Small": "10.00", "price:1=Large": "16" }, optioned())).toEqual([{ field: "price:1=Large", label: "Price: Large", kind: "money", before: 1550, after: 1600 }]);
    expect(() => buildChanges(listing, { "price:1=Medium": "10" }, optioned())).toThrow("not on this listing any more");
  });
  it("sends everything back as it was, except the changed price", () => {
    const inventory = optioned();
    inventory.products.push({ ...product([], 1), is_deleted: true });
    inventory.products[0].offerings[0].is_enabled = false;
    inventory.products[1].property_values[0].scale_id = 19;
    const sent = toInventoryUpdate(inventory, [{ field: "price:1=Small", after: 1200 }]);
    expect(sent.products.map((entry) => entry.offerings[0].price)).toEqual([12, 12, 15.5, 15.5]);
    expect(sent.products[0]).toEqual({ sku: "SKU-1", property_values: [{ property_id: 1, property_name: "Size", value_ids: [15], values: ["Small"] }, { property_id: 2, property_name: "Color", value_ids: [23], values: ["Red"] }], offerings: [{ price: 12, quantity: 5, is_enabled: false, readiness_state_id: 88 }] });
    expect(sent.products[1].property_values).toMatchObject([{ scale_id: 19 }, { values: ["Mom's Blue"] }]);
    expect(sent).toMatchObject({ price_on_property: [1], quantity_on_property: [], sku_on_property: [2], readiness_state_on_property: [] });
  });
  it("names what Etsy changed on its own", () => {
    const sent = toInventoryUpdate(optioned(), []);
    expect(unexpectedDifferences(sent, optioned())).toEqual([]);
    const other = optioned();
    other.products.pop();
    other.products[0].sku = "";
    other.products[1].offerings[0].price.amount = 900;
    expect(unexpectedDifferences(sent, other)).toEqual(["Color: Red, Size: Small has SKU none instead of SKU-1", "Color: Mom's Blue, Size: Small has price 9 instead of 10", "Color: Mom's Blue, Size: Large is missing"]);
    expect(unexpectedDifferences(sent, { ...other, products: [...other.products, other.products[0]] }, { ignorePrices: true })).toHaveLength(2);
  });
});

it("puts the whole inventory as JSON, once, and allows a third variation", async () => {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify(plain())));
  const client = createEtsyClient({ fetchImpl, getAccessToken: async () => "t", env: { ETSY_API_KEY_KEYSTRING: "k", ETSY_API_SHARED_SECRET: "s" } });
  await client.updateInventory({ listingId: "42", inventory: { products: [] }, variations: 3 });
  await client.updateInventory({ listingId: "42", inventory: { products: [] }, variations: 2 });
  const [[url, request], [second]] = fetchImpl.mock.calls;
  expect([url, request.method, request.headers["Content-Type"], request.body]).toEqual(["https://openapi.etsy.com/v3/application/listings/42/inventory?max_variations_supported=3", "PUT", "application/json", '{"products":[]}']);
  expect(second).toBe("https://openapi.etsy.com/v3/application/listings/42/inventory");
  fetchImpl.mockImplementation(async () => { throw new Error("socket"); });
  await expect(client.updateInventory({ listingId: "42", inventory: {} })).rejects.toMatchObject({ uncertain: true });
  expect(fetchImpl).toHaveBeenCalledTimes(3);
});

function setup({ inventory = optioned(), changes = [{ field: "price:1=Large", label: "Price: Large", kind: "money", before: 1550, after: 1600 }], status = "ready", put, patch, state: listingState = "active", ...options } = {}) {
  const saved = { id: ID, listingId: "42", title: "x", revision: 1, status, changes, issues: [], createdBy: "u", confirmedBy: null };
  const state = { live: { ...listing, state: listingState }, inventory };
  const store = {
    getChange: vi.fn(async () => saved), addChange: vi.fn(async () => saved), listChanges: vi.fn(async () => [saved]), listMembers: vi.fn(async () => []), listByStatus: vi.fn(async ({ statuses }) => (statuses.includes(status) ? [saved] : [])),
    expireSending: vi.fn(async () => {}), recordCheck: vi.fn(async () => {}), isConfirmer: vi.fn(async () => true), claimChange: vi.fn(async () => true), reviseChange: vi.fn(async () => true), discardChange: vi.fn(async () => true), finishChange: vi.fn(async () => {}),
  };
  const save = ({ inventory: sent }) => { state.inventory = { ...sent, products: sent.products.map((entry) => ({ ...entry, offerings: entry.offerings.map((offering) => ({ ...offering, price: { amount: Math.round(offering.price * 100), divisor: 100, currency_code: "USD" } })) })) }; };
  const client = {
    getListing: vi.fn(async () => state.live), getListingImages: vi.fn(async () => []), getInventoryRecord: vi.fn(async () => { if (!state.inventory) throw new Error("none"); return state.inventory; }),
    updateInventory: vi.fn(async (values) => { save(values); await put?.(state); }), updateListing: vi.fn(async ({ values }) => { await patch?.(); state.live = { ...state.live, ...values }; }),
  };
  const service = createEtsyListingChangeService({ pricesOnDraftsOnly: false, ...options, store, markReconnect: vi.fn(), createClient: () => client, getConnection: async () => ({ status: "connected", etsyShopId: "9", accessToken: "t", accessTokenExpiresAt: "2099-01-01T00:00:00Z", scopes: ["listings_r", "listings_w"] }) });
  return { service, store, client, state, confirm: () => service.confirm({ workspaceId: "w", userId: "u", id: ID, revision: 1, confirmed: true }) };
}
const both = [{ field: "price:1=Large", label: "Price: Large", kind: "money", before: 1550, after: 1600 }, { field: "title", label: "Title", kind: "text", before: "Badge Reel", after: "RN Reel" }];

describe("sending Etsy prices", () => {
  it("sends the price with everything else as Etsy has it now", async () => {
    const { confirm, client, store } = setup();
    expect((await confirm()).status).toBe("applied");
    expect(client.updateInventory.mock.calls[0][0]).toMatchObject({ listingId: "42", variations: 2, inventory: { products: [{ offerings: [{ price: 10 }] }, {}, { offerings: [{ price: 16 }] }, {}] } });
    expect(client.updateListing).not.toHaveBeenCalled();
    expect(store.finishChange).toHaveBeenCalledWith(expect.objectContaining({ status: "applied", issues: [] }));
  });
  it("leaves listings customers can see alone while prices are being tested", async () => {
    const active = setup({ pricesOnDraftsOnly: true });
    await expect(active.confirm()).rejects.toThrow("only on draft listings");
    await expect(active.service.prepare({ workspaceId: "w", userId: "u", listingId: "42", fields: { "price:1=Small": "11" } })).rejects.toThrow("only on draft listings");
    expect((await active.service.getListing({ workspaceId: "w", userId: "u", listingId: "42" })).editing.priceNote).toContain("only on draft listings");
    expect(active.client.updateInventory).not.toHaveBeenCalled();
    expect((await setup({ pricesOnDraftsOnly: true, state: "draft" }).confirm()).status).toBe("applied");
  });
  it("sends nothing when the price moved, the option is gone, or prices can't be read", async () => {
    const moved = optioned(); for (const entry of moved.products.slice(2)) entry.offerings[0].price.amount = 1700;
    for (const [inventory, message] of [[moved, "changed on Etsy after"], [plain(), "options of this listing changed"], [null, "did not share"]]) {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { confirm, client } = setup({ inventory });
      await expect(confirm()).rejects.toThrow(message);
      expect(client.updateInventory).not.toHaveBeenCalled();
    }
  });
  it("reports when Etsy changed more than the price, and keeps the old inventory", async () => {
    const { confirm, store } = setup({ put: (state) => { state.inventory.products.pop(); } });
    expect((await confirm()).status).toBe("incomplete");
    expect(store.finishChange.mock.lastCall[0].issues[0]).toMatchObject({ message: expect.stringContaining("Size: Large is missing"), before: { products: { length: 4 } } });
  });
  it("sends prices before text, and says when only the prices went through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const refuse = () => { throw new EtsyWriteError("refused", { reason: "Bad" }); };
    const late = setup({ changes: both, patch: refuse });
    expect((await late.confirm()).status).toBe("incomplete");
    expect(late.store.finishChange.mock.lastCall[0].issues[0].message).toBe("The prices were changed, but the rest was not. Etsy said: Bad");
    const early = setup({ changes: both, put: refuse });
    expect((await early.confirm()).status).toBe("failed");
    expect(early.client.updateListing).not.toHaveBeenCalled();
    expect((await setup({ changes: both }).confirm()).status).toBe("applied");
  });
  it("prepares a price, and settles a sent one from the hourly refresh", async () => {
    const { service, store } = setup();
    await service.prepare({ workspaceId: "w", userId: "u", listingId: "42", fields: { "price:1=Small": "11" } });
    expect(store.addChange.mock.calls[0][0].changes).toEqual([{ field: "price:1=Small", label: "Price: Small", kind: "money", before: 1000, after: 1100 }]);
    const done = optioned(); for (const entry of done.products.slice(2)) entry.offerings[0].price.amount = 1600;
    const sent = setup({ status: "accepted", inventory: done });
    await sent.service.recordLive({ workspaceId: "w", listings: [listing], client: sent.client });
    expect(sent.store.recordCheck).toHaveBeenCalledWith(expect.objectContaining({ status: "applied" }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const unread = setup({ status: "accepted", inventory: null });
    await unread.service.recordLive({ workspaceId: "w", listings: [listing], client: unread.client });
    expect(unread.store.recordCheck).toHaveBeenCalledWith(expect.objectContaining({ status: "accepted" }));
  });
  it("shows prices for editing, and the page still works without them", async () => {
    const read = ({ service }) => service.getListing({ workspaceId: "w", userId: "u", listingId: "42" });
    expect((await read(setup())).editing).toMatchObject({ priceNote: null, fields: expect.arrayContaining([expect.objectContaining({ id: "price:1=Small", value: 1000 })]) });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await read(setup({ inventory: null }))).editing.priceNote).toContain("did not share");
  });
});
