import { describe, expect, it, vi } from "vitest";
import { createAmazonProductionClient } from "../../api/_lib/amazon-production-client.js";
import { createEtsyClient, EtsyApiError } from "../../api/_lib/etsy-client.js";
import { createListingCatalogService } from "../../api/_lib/listing-catalog-service.js";
import { createListingsHandler } from "../../api/_lib/listing-handler.js";
import { createShipStationV1Client, ShipStationV1Error } from "../../api/_lib/shipstation-v1-client.js";

const amazonItem = (sku) => ({ sku, summaries: [{ marketplaceId: "ATVPDKIKX0DER", itemName: sku, status: ["BUYABLE"] }] });

function setup({ snapshots = {}, etsyListings = [{ listing_id: 1, title: "One", skus: [] }], ...overrides } = {}) {
  const saved = structuredClone(snapshots);
  const matches = [];
  const store = {
    getSnapshots: vi.fn(async () => saved),
    saveSnapshot: vi.fn(async ({ source, items, totalAvailable }) => { saved[source] = { items, totalAvailable, fetchedAt: "2026-12-23T18:00:00Z", error: null }; }),
    saveFailure: vi.fn(async ({ source, message }) => { saved[source] = { items: [], ...saved[source], error: message }; }),
    listMatches: vi.fn(async () => matches),
    saveMatch: vi.fn(async ({ amazonSku, etsyListingId }) => { matches.push({ amazonSku, etsyListingId }); }),
    deleteMatch: vi.fn(async () => {}),
    listDrafts: vi.fn(async () => []),
    listOrderedEtsySkus: vi.fn(async () => new Map([["1", new Set(["FROM-ORDER"])]])),
    listEtsyUnitsSold: vi.fn(async () => new Map([["1", 4]])),
  };
  const alerts = { listCustomizationSettings: vi.fn(async () => new Map()), checkListings: vi.fn(async () => ({ raised: 0, cleared: 0 })) };
  const etsyClient = { listActiveListings: vi.fn(async () => ({ listings: etsyListings, total: etsyListings.length })), getListingsWithImages: vi.fn(async () => []), listEndedListings: vi.fn(async () => ({ listings: [], total: 0 })) };
  const markReconnect = vi.fn();
  const changes = { recordLive: vi.fn(async () => {}), countWaiting: vi.fn(async () => new Map([["A", 2]])), describe: vi.fn(async () => ({ canConfirm: true })) };
  const etsyChanges = { recordLive: vi.fn(async () => {}), countWaiting: vi.fn(async () => new Map([["1", 3]])) };
  const service = createListingCatalogService({
    store, alerts, changes, etsyChanges, markReconnect, amazonConfigured: () => true,
    getConnectionStatus: async () => ({ status: "connected", scopes: ["listings_r"] }),
    getConnection: async () => ({ status: "connected", scopes: ["listings_r"], etsyShopId: "9", accessToken: "t", accessTokenExpiresAt: "2099-01-01T00:00:00Z" }),
    createShipStation: () => ({ listProducts: async () => [{ productId: "1", sku: "P", name: "P" }] }),
    createEtsy: () => etsyClient,
    createAmazon: () => ({ searchAll: async () => ({ items: [amazonItem("A")], total: 1 }), read: async () => amazonItem("A") }),
    ...overrides,
  });
  return { service, store, alerts, changes, etsyChanges, etsyClient, markReconnect };
}

describe("listing catalog refresh", () => {
  it("compares Amazon listings with the previous read before replacing it", async () => {
    const { service, store, alerts } = setup({ snapshots: { amazon: { items: [{ sku: "OLD" }], fetchedAt: "2026-12-22T00:00:00Z" } } });
    alerts.checkListings.mockImplementationOnce(async ({ previous, current, complete }) => {
      expect([previous.map((item) => item.sku), current.map((item) => item.sku), complete]).toEqual([["OLD"], ["A"], true]);
      expect(store.saveSnapshot.mock.calls.some(([call]) => call.source === "amazon")).toBe(false);
      return { raised: 1, cleared: 0 };
    });
    expect((await service.refresh({ workspaceId: "w" })).listingAlerts).toEqual({ raised: 1, cleared: 0 });
  });
  it("keeps the previous Amazon read when alerts cannot be saved, so no change is lost", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { service, store, alerts } = setup();
    alerts.checkListings.mockRejectedValueOnce(new Error("database"));
    const result = await service.refresh({ workspaceId: "w" });
    expect(store.saveSnapshot.mock.calls.map(([call]) => call.source)).not.toContain("amazon");
    expect(result.sources.find((source) => source.source === "amazon").error).toContain("alerts");
  });
  it("counts waiting Etsy changes and settles sent ones, and keeps refreshing when the change log can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { service, etsyChanges } = setup();
    const { rows } = await service.refresh({ workspaceId: "w" });
    expect(rows.find((row) => row.etsy?.listingId === "1").etsyChangesToConfirm).toBe(3);
    expect(etsyChanges.recordLive).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "w", listings: [expect.objectContaining({ listing_id: 1 })] }));
    etsyChanges.recordLive.mockRejectedValue(new Error("database"));
    etsyChanges.countWaiting.mockRejectedValue(new Error("database"));
    const later = await service.refresh({ workspaceId: "w" });
    expect(later.sources.find((source) => source.source === "etsy").error).toBeNull();
    expect(later.rows.find((row) => row.etsy?.listingId === "1").etsyChangesToConfirm).toBe(0);
  });
  it("gives each Amazon product its customization type", async () => {
    const { service, alerts } = setup();
    alerts.listCustomizationSettings.mockResolvedValue(new Map([["sku:A", "none"]]));
    const { rows } = await service.refresh({ workspaceId: "w" });
    expect(rows.find((row) => row.key === "amazon:A").customizationType).toBe("none");
    expect((await service.getAmazonListing({ workspaceId: "w", sku: "A" })).customizationType).toBe("none");
  });
  it("checks sent changes on each refresh and counts the ones waiting for a Confirm", async () => {
    const { service, changes } = setup();
    const { rows } = await service.refresh({ workspaceId: "w" });
    expect(changes.recordLive.mock.calls[0][0].items[0].sku).toBe("A");
    expect(rows.find((row) => row.key === "amazon:A").changesToConfirm).toBe(2);
  });
  it("keeps the page working when the change log can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { service, changes } = setup();
    for (const method of Object.values(changes)) method.mockRejectedValue(new Error("database"));
    expect((await service.refresh({ workspaceId: "w" })).sources.every((source) => !source.error)).toBe(true);
    expect(await service.getAmazonListing({ workspaceId: "w", sku: "A" })).toMatchObject({ sku: "A", editing: null });
  });
  it("reads all three services and fills missing Etsy SKUs from past orders", async () => {
    const { service, store } = setup();
    const result = await service.refresh({ workspaceId: "w" });
    expect(store.saveSnapshot).toHaveBeenCalledTimes(3);
    expect(result.rows.find((row) => row.key === "etsy:1").sku).toBe("FROM-ORDER");
    expect(result.rows).toHaveLength(3);
  });
  it("counts Etsy units sold in the last 90 days, and works without the count", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { service, store } = setup({ clock: () => new Date("2026-12-23T00:00:00Z") });
    const sold = async () => (await service.refresh({ workspaceId: "w" })).rows.find((row) => row.key === "etsy:1").etsyUnitsSold;
    expect(await sold()).toBe(4);
    expect(store.listEtsyUnitsSold).toHaveBeenCalledWith({ workspaceId: "w", since: "2026-09-24T00:00:00.000Z" });
    store.listEtsyUnitsSold.mockRejectedValueOnce(new Error("database"));
    expect(await sold()).toBeNull();
  });
  it("keeps the last results and names the service when one fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { service, store } = setup({
      snapshots: { shipstation: { items: [{ productId: "1", sku: "KEPT", name: "Kept" }], fetchedAt: "2026-12-22T00:00:00Z" } },
      createShipStation: () => ({ listProducts: async () => { throw new ShipStationV1Error("rate_limited"); } }),
    });
    const result = await service.refresh({ workspaceId: "w" });
    expect(store.saveSnapshot).toHaveBeenCalledTimes(2);
    expect(result.sources.find((source) => source.source === "shipstation")).toMatchObject({ error: expect.stringContaining("limiting"), fetchedAt: "2026-12-22T00:00:00Z" });
    expect(result.rows.some((row) => row.sku === "KEPT")).toBe(true);
  });
  it("marks Etsy for reconnection only when Etsy rejects the authorization", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { service, etsyClient, markReconnect } = setup();
    etsyClient.listActiveListings.mockRejectedValueOnce(new EtsyApiError("temporary"));
    await service.refresh({ workspaceId: "w" });
    expect(markReconnect).not.toHaveBeenCalled();
    etsyClient.listActiveListings.mockRejectedValueOnce(new EtsyApiError("reauthorize"));
    const result = await service.refresh({ workspaceId: "w" });
    expect(markReconnect).toHaveBeenCalledWith({ workspaceId: "w" });
    expect(result.sources[1].error).toContain("reconnected");
  });
  it("asks for a reconnect until the connection may read listings", async () => {
    const { service, etsyClient } = setup();
    expect((await service.refresh({ workspaceId: "w" })).etsyReconnect).toBeNull();
    expect(etsyClient.listActiveListings.mock.lastCall[0].ownerAccess).toBe(true);
    const connection = { status: "connected", scopes: ["transactions_r", "shops_r"], etsyShopId: "9", accessToken: "t", accessTokenExpiresAt: "2099-01-01T00:00:00Z" };
    const limited = setup({ getConnection: async () => connection, getConnectionStatus: async () => connection });
    expect((await limited.service.refresh({ workspaceId: "w" })).etsyReconnect).toContain("first 100");
    expect(limited.etsyClient.listActiveListings.mock.lastCall[0].ownerAccess).toBe(false);
    const { service: expired } = setup({ getConnectionStatus: async () => ({ ...connection, status: "reconnect_required" }) });
    expect((await expired.describe({ workspaceId: "w" })).etsyReconnect).toContain("reconnected");
    const { service: missing } = setup({ getConnectionStatus: async () => null });
    expect((await missing.describe({ workspaceId: "w" })).etsyReconnect).toContain("not connected");
  });
  it("hides private listings and ones Etsy no longer has, but keeps ended listings", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const products = ["44444444", "55555555", "66666666", "88888888", "SKU"].map((sku) => ({ productId: sku, sku, name: sku }));
    const { service, etsyClient } = setup({
      etsyListings: [{ listing_id: 44444444, title: "Private", skus: [], is_private: true }, { listing_id: 1, title: "One", skus: [] }],
      createShipStation: () => ({ listProducts: async () => products }),
    });
    const ended = [{ listing_id: 55555555, title: "Sold private", is_private: true }, { listing_id: 66666666, title: "Ended", is_private: false }];
    etsyClient.listEndedListings.mockImplementation(async ({ state }) => (state === "sold_out" ? { listings: [ended[0], { listing_id: 77777777, title: "Never ordered", is_private: true }], total: 2 } : { listings: state === "expired" ? [ended[1]] : [], total: state === "expired" ? 1 : 0 }));
    const visible = ["amazon:A", "etsy:1", "product:66666666", "product:SKU"];
    const first = await service.refresh({ workspaceId: "w" });
    expect(etsyClient.listEndedListings.mock.calls.map(([options]) => options.state)).toEqual(["sold_out", "inactive", "expired"]);
    expect(first.endedListings).toMatchObject({ complete: true, unknown: 3, found: 2, hidden: 2 });
    expect(first.rows.map((row) => row.key).sort()).toEqual(visible);
    expect(first.etsyListings.map((listing) => listing.listingId)).toEqual(["1"]);
    expect(first.warnings).toEqual([]);
    etsyClient.listEndedListings.mockRejectedValue(new EtsyApiError("temporary"));
    expect((await service.refresh({ workspaceId: "w" })).rows.map((row) => row.key).sort()).toEqual(visible);
  });
  it("hides nothing as missing when Etsy could not be fully checked, and keeps Amazon products", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { service, etsyClient } = setup({
      createShipStation: () => ({ listProducts: async () => ["88888888", "99999999"].map((sku) => ({ productId: sku, sku, name: sku })) }),
      createAmazon: () => ({ searchAll: async () => ({ items: [amazonItem("99999999")], total: 1 }) }),
    });
    etsyClient.listEndedListings.mockRejectedValueOnce(new EtsyApiError("temporary"));
    expect((await service.refresh({ workspaceId: "w" })).rows.map((row) => row.key).sort()).toEqual(["amazon:99999999", "etsy:1", "product:88888888"]);
    expect((await service.refresh({ workspaceId: "w" })).rows.map((row) => row.key).sort()).toEqual(["amazon:99999999", "etsy:1"]);
  });
  it("still lists Etsy products when photos cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { service, etsyClient } = setup();
    etsyClient.getListingsWithImages.mockRejectedValue(new EtsyApiError("temporary"));
    expect((await service.refresh({ workspaceId: "w" })).sources[1].error).toBeNull();
  });
  it("warns when Amazon has more SKUs than it shares", async () => {
    const { service } = setup({ createAmazon: () => ({ searchAll: async () => ({ items: [amazonItem("A")], total: 1400 }) }) });
    expect((await service.refresh({ workspaceId: "w" })).warnings[0]).toContain("1,400");
  });
});

describe("saved matches", () => {
  const snapshots = { amazon: { items: [{ sku: "A", title: "A", issues: [] }] }, etsy: { items: [{ listingId: "1", title: "One", skus: [] }] } };
  it("saves a listing, Not on Etsy, and a return to automatic matching", async () => {
    const { service, store } = setup({ snapshots });
    await service.saveMatch({ workspaceId: "w", userId: "u", amazonSku: "A", choice: "listing", etsyListingId: "1" });
    expect(store.saveMatch).toHaveBeenLastCalledWith({ workspaceId: "w", userId: "u", amazonSku: "A", etsyListingId: "1" });
    await service.saveMatch({ workspaceId: "w", userId: "u", amazonSku: "A", choice: "notOnEtsy" });
    expect(store.saveMatch.mock.lastCall[0].etsyListingId).toBeNull();
    await service.saveMatch({ workspaceId: "w", userId: "u", amazonSku: "A", choice: "automatic" });
    expect(store.deleteMatch).toHaveBeenCalledWith({ workspaceId: "w", amazonSku: "A" });
  });
  it.each([
    [{ amazonSku: "GONE", choice: "notOnEtsy" }, 404], [{ amazonSku: "A", choice: "listing", etsyListingId: "77" }, 400], [{ amazonSku: "A", choice: "other" }, 400], [{ amazonSku: "" }, 400],
  ])("rejects %o without saving", async (input, statusCode) => {
    const { service, store } = setup({ snapshots });
    await expect(service.saveMatch({ workspaceId: "w", ...input })).rejects.toMatchObject({ statusCode });
    expect(store.saveMatch).not.toHaveBeenCalled();
  });
});

describe("catalog API", () => {
  const call = async (req, catalogService) => {
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
    await createListingsHandler({ resolveAuth: async () => ({ workspaceId: "w", userId: "u" }), store: {}, importer: {}, catalogService })(req, res);
    return res;
  };
  it("routes reads, refresh, and matches to the signed-in workspace", async () => {
    const service = { describe: vi.fn(async () => ({ rows: [] })), getAmazonListing: vi.fn(async () => ({ sku: "A/1" })), refresh: vi.fn(async () => ({ rows: [] })), saveMatch: vi.fn(async () => ({ rows: [] })) };
    expect((await call({ method: "GET", query: { view: "catalog" } }, service)).statusCode).toBe(200);
    await call({ method: "GET", query: { amazonSku: "A/1" } }, service);
    expect(service.getAmazonListing).toHaveBeenCalledWith({ workspaceId: "w", userId: "u", sku: "A/1" });
    await call({ method: "POST", body: { action: "refreshCatalog", workspaceId: "other" } }, service);
    expect(service.refresh).toHaveBeenCalledWith({ workspaceId: "w" });
    await call({ method: "POST", body: { action: "saveMatch", workspaceId: "other", amazonSku: "A", choice: "notOnEtsy" } }, service);
    expect(service.saveMatch).toHaveBeenCalledWith({ workspaceId: "w", userId: "u", amazonSku: "A", choice: "notOnEtsy", etsyListingId: undefined });
  });
});

describe("read-only clients", () => {
  const env = Object.fromEntries(["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN", "SELLER_ID"].map((key) => [`AMAZON_PRODUCTION_${key}`, `test-${key}`]));
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const amazonClient = (...responses) => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(json({ access_token: "token", expires_in: 3600 }));
    responses.forEach((entry) => fetchImpl.mockResolvedValueOnce(entry));
    const sleep = vi.fn(async () => {});
    return { fetchImpl, sleep, client: createAmazonProductionClient({ env, fetchImpl, sleep }) };
  };
  it("follows every Amazon page with GET requests and waits out rate limits", async () => {
    const { client, fetchImpl, sleep } = amazonClient(json({ numberOfResults: 2, items: [{ sku: "A" }], pagination: { nextToken: "next" } }), json({}, 429), json({ numberOfResults: 2, items: [{ sku: "B" }] }));
    expect(await client.searchAll()).toEqual({ items: [{ sku: "A" }, { sku: "B" }], total: 2 });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(new URL(fetchImpl.mock.lastCall[0]).searchParams.get("pageToken")).toBe("next");
    expect(fetchImpl.mock.calls.slice(1).every(([, options]) => options.method === "GET")).toBe(true);
  });
  it("stops instead of looping when Amazon repeats a page token", async () => {
    const page = () => json({ items: [{ sku: "A" }], pagination: { nextToken: "same" } });
    const { client } = amazonClient(page(), page());
    await expect(client.searchAll()).rejects.toThrow(/repeated/);
  });
  it("reads SKUs with spaces and slashes, and refuses path segments", async () => {
    const { client, fetchImpl } = amazonClient(json({ sku: "A B/1" }), json({}, 404));
    await client.read({ sku: "A B/1" });
    expect(new URL(fetchImpl.mock.lastCall[0]).pathname).toBe("/listings/2021-08-01/items/test-SELLER_ID/A%20B%2F1");
    expect(await client.read({ sku: "missing" })).toBeNull();
    expect(() => client.read({ sku: ".." })).toThrow(/not valid/);
  });
  it("reads every ShipStation product page and skips inactive products", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json({ products: [{ productId: 1, sku: " A ", name: "One", active: true }], pages: 2 }))
      .mockResolvedValueOnce(json({ products: [{ productId: 2, sku: null, name: "Two", active: true }, { productId: 3, sku: "C", active: false }], pages: 2 }));
    const products = await createShipStationV1Client({ apiKey: "k", apiSecret: "s", fetchImpl }).listProducts();
    expect(products).toEqual([{ productId: "1", sku: "A", name: "One" }, { productId: "2", sku: "", name: "Two" }]);
    expect(fetchImpl.mock.calls[1][0]).toContain("page=2");
  });
  it("reads every active Etsy listing page", async () => {
    const page = (start, size) => json({ count: 101, results: Array.from({ length: size }, (_, index) => ({ listing_id: start + index, title: "T" })) });
    const fetchImpl = vi.fn().mockResolvedValueOnce(page(1, 100)).mockResolvedValueOnce(page(101, 1));
    const client = createEtsyClient({ fetchImpl, getAccessToken: async () => "t", env: { ETSY_API_KEY_KEYSTRING: "k", ETSY_API_SHARED_SECRET: "s" } });
    const result = await client.listActiveListings({ shopId: "9", ownerAccess: true });
    expect(result.listings).toHaveLength(101);
    expect(result.total).toBe(101);
    expect(fetchImpl.mock.calls[1][0]).toContain("/shops/9/listings?state=active&limit=100&offset=100");
  });
  it("reads ended Etsy listings by state from the owner endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(json({ count: 1, results: [{ listing_id: 1, title: "T", is_private: true }] }));
    const client = createEtsyClient({ fetchImpl, getAccessToken: async () => "t", env: { ETSY_API_KEY_KEYSTRING: "k", ETSY_API_SHARED_SECRET: "s" } });
    expect((await client.listEndedListings({ shopId: "9", state: "sold_out" })).listings).toHaveLength(1);
    expect(fetchImpl.mock.calls[0][0]).toContain("/shops/9/listings?state=sold_out&limit=100&offset=0");
  });
  const etsyClientFor = (...responses) => {
    const fetchImpl = vi.fn();
    responses.forEach((entry) => fetchImpl.mockResolvedValueOnce(entry));
    return createEtsyClient({ fetchImpl, getAccessToken: async () => "t", env: { ETSY_API_KEY_KEYSTRING: "k", ETSY_API_SHARED_SECRET: "s" } });
  };
  it("keeps the shop's other listings when Etsy sends one without a title or ID", async () => {
    const client = etsyClientFor(json({ count: 3, results: [{ listing_id: 1, title: "Good" }, { listing_id: 2, title: null }, { title: "No ID" }] }));
    expect((await client.listActiveListings({ shopId: "9" })).listings.map((listing) => listing.listing_id)).toEqual([1, 2]);
  });
  it("keeps earlier pages when Etsy refuses a later one, and reports the full count", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const results = Array.from({ length: 100 }, (_, index) => ({ listing_id: index + 1, title: "T" }));
    const client = etsyClientFor(json({ count: 150, results }), json({ error: "Bad offset" }, 400));
    expect(await client.listActiveListings({ shopId: "9" })).toMatchObject({ total: 150, listings: { length: 100 } });
    expect(warn.mock.lastCall[1]).toBe("active listings at offset 100, HTTP 400: Bad offset");
  });
  it("reports what Etsy said when the first page is refused", async () => {
    await expect(etsyClientFor(json({ error: "Invalid shop" }, 400)).listActiveListings({ shopId: "9" })).rejects.toMatchObject({ code: "invalid_response", detail: "active listings at offset 0, HTTP 400: Invalid shop" });
  });
  it("warns when Etsy shares fewer listings than it reports", async () => {
    const { service, etsyClient } = setup();
    etsyClient.listActiveListings.mockResolvedValue({ listings: [{ listing_id: 1, title: "One" }], total: 150 });
    const result = await service.refresh({ workspaceId: "w" });
    expect(result.warnings[0]).toContain("Etsy reports 150");
    expect(result.rows.some((row) => row.isInactive)).toBe(false);
  });
});
