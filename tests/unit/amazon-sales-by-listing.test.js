import { describe, expect, it, vi } from "vitest";
import { createAmazonAdsHandler } from "../../api/_lib/amazon-ads-handler.js";
import { createSalesByListing } from "../../api/_lib/amazon-sales-by-listing.js";
import { amazonOrderDay, normalizeShipStationOrderForSales } from "../../api/_lib/sales-normalizer.js";
import { costShare, salesChange } from "../../src/amazon-ads-sales.js";

const line = (sku, cents, quantity = 1) => ({ sku, title: `Title ${sku}`, quantity, lineTotalCents: cents });
const order = (day, subtotalCents, ...items) => ({ day, subtotalCents, unitCount: 1, items });
const ad = (itemId, spendCents, salesCents, day) => ({ itemId, spendCents, salesCents, orders: 1, ...(day ? { day } : {}) });
const LISTINGS = [
  { sku: "RN", asin: "B1", title: "Nurse reel" }, { sku: "RN-2", asin: "B1", title: "Nurse reel", imageUrl: "https://m.example/rn.jpg" },
  { sku: "COW", asin: "B2", title: "Cow reel", fulfilledByAmazon: true }, { sku: "P", asin: "B9", title: "Group", isVariationParent: true },
];
function setup({ orders = [], ads = [], history = {} } = {}) {
  const store = { listOrders: vi.fn(async ({ from, to }) => orders.filter(({ day }) => day >= from && day <= to)), getListings: async () => ({ amazonListings: LISTINGS, listingsReadAt: "t" }), getSyncTime: async () => "s" };
  const readAds = vi.fn(async () => ({ rows: ads, firstDay: "2026-12-01", lastDay: "2026-12-27", reachesBackTo: "2026-11-01", updatedAt: "u", problem: null, ...history }));
  const service = createSalesByListing({ store, readAds });
  return { store, readAds, read: (values) => service.read({ workspaceId: "w", from: "2026-12-21", to: "2026-12-27", ...values }) };
}
const pick = (rows, ...names) => rows.map((row) => names.map((name) => row[name]));

describe("total Amazon sales by listing", () => {
  it("adds up total sales and sets them beside the ads", async () => {
    const { read } = setup({
      orders: [order("2026-12-21", 1800, line("RN", 1000), line("RN-2", 1000)), order("2026-12-27", 1000, line("COW", 1000, 2)), order("2026-12-20", 500, line("RN", 500)), order("2026-12-14", 700, line("OLD", 700)), order("2026-12-13", 9999, line("RN", 9999))],
      ads: [ad("B1", 300, 600), ad("COW", 200, 2500)],
    });
    const result = await read();
    expect(pick(result.rows, "key", "orders", "units", "totalSalesCents", "previousSalesCents", "adSpendCents", "adSalesCents", "withoutAdsCents")).toEqual([
      ["B1", 1, 2, 1800, 500, 300, 600, 1200],
      ["B2", 1, 2, 1000, 0, 200, 2500, null],
      ["OLD", 0, 0, 0, 700, 0, 0, 0],
    ]);
    expect(result.rows[0].skus).toEqual(["RN", "RN-2"]);
    expect(result.rows[0].imageUrl).toBe("https://m.example/rn.jpg");
    expect(result.rows[1].fulfilledByAmazon).toBe(true);
    expect(result.rows[2]).toMatchObject({ isListed: false, title: "Title OLD" });
    expect(result.all).toMatchObject({ orders: 2, units: 4, totalSalesCents: 2800, previousSalesCents: 1200, adSalesCents: 3100, withoutAdsCents: null });
    expect(result.previous).toEqual({ from: "2026-12-14", to: "2026-12-20" });
  });
  it("shares a discount to the cent, and keeps orders without items or a SKU", async () => {
    const { read } = setup({ orders: [order("2026-12-22", 1000, line("RN", 333), line("COW", 333), line("OLD", 333)), order("2026-12-22", 400), order("2026-12-22", 50, line("RN", 0), line("COW", 0))] });
    const { rows, all } = await read();
    expect(rows.reduce((sum, row) => sum + row.totalSalesCents, 0)).toBe(1450);
    expect(all.totalSalesCents).toBe(1450);
    expect(rows.find(({ key }) => key === "no-sku")).toMatchObject({ totalSalesCents: 400, orders: 1 });
  });
  it("leaves ad results empty when they are missing, never zero", async () => {
    for (const history of [{ firstDay: null, reachesBackTo: null, problem: "Refused" }, { reachesBackTo: "2026-12-25", firstDay: "2026-12-25" }]) {
      const result = await setup({ orders: [order("2026-12-21", 900, line("RN", 900))], history }).read();
      expect(result.rows[0]).toMatchObject({ totalSalesCents: 900, adSpendCents: null, adSalesCents: null, adOrders: null, withoutAdsCents: null });
      expect(result.all.adSalesCents).toBeNull();
    }
  });
  it("gives one listing by whole weeks, counted back from the last day", async () => {
    const { read } = setup({ orders: [order("2026-12-02", 111, line("RN", 111)), order("2026-12-07", 700, line("RN", 700)), order("2026-12-27", 900, line("RN", 900))], ads: [ad("B1", 100, 200, "2026-12-15"), ad("B2", 5, 5, "2026-12-15")], history: { firstDay: "2026-12-14" } });
    const result = await read({ from: "2026-12-02", by: "week", listing: "B1" });
    expect(pick(result.rows, "from", "to", "totalSalesCents", "adSpendCents")).toEqual([
      ["2026-12-07", "2026-12-13", 700, null], ["2026-12-14", "2026-12-20", 0, 100], ["2026-12-21", "2026-12-27", 900, 0],
    ]);
    expect(result).toMatchObject({ from: "2026-12-07", previous: null });
    expect(result.all.map(({ adSpendCents }) => adSpendCents)).toEqual([null, 105, 0]);
  });
  it("gives every listing by day, newest first", async () => {
    const { read, readAds } = setup({ orders: [order("2026-12-21", 1, line("RN", 1)), order("2026-12-22", 2, line("COW", 2))], ads: [ad("B0NEW", 9, 0, "2026-12-22")] });
    const result = await read({ by: "day" });
    expect(pick(result.rows, "from", "key", "totalSalesCents", "adSpendCents")).toEqual([["2026-12-22", "B2", 2, 0], ["2026-12-22", "B0NEW", 0, 9], ["2026-12-21", "B1", 1, 0]]);
    expect(readAds).toHaveBeenCalledWith({ workspaceId: "w", from: "2026-12-21", to: "2026-12-27", totals: false });
    expect(await read({ by: "day", offset: 2 })).toMatchObject({ count: 3, nextOffset: null, rows: [{ key: "B1" }] });
  });
  it("has nothing to compare with before the ledger starts, and refuses unclear questions", async () => {
    const { read, store } = setup();
    expect(await read({ from: "2026-01-03", to: "2026-01-09" })).toMatchObject({ previous: null, all: { previousSalesCents: null } });
    expect(store.listOrders).toHaveBeenLastCalledWith({ workspaceId: "w", from: "2026-01-03", to: "2026-01-09" });
    for (const values of [{ from: "2025-12-31" }, { from: "2026-12-28" }, { to: "soon" }, { from: "2026-02-30" }, { by: "month" }, { to: "2028-12-27" }, { listing: 5 }, { listing: "nope" }, { offset: -1 }]) await expect(read(values)).rejects.toMatchObject({ statusCode: 400 });
  });
  it("counts an Amazon order on its Pacific day", () => {
    const { orderDate } = normalizeShipStationOrderForSales({ orderNumber: "1", orderDate: "2026-12-27T23:30:00.0000000", items: [] });
    expect(amazonOrderDay(orderDate)).toBe("2026-12-27");
  });
  it("answers a Claude's key, in its own workspace", async () => {
    const service = { readSalesByListing: vi.fn(async () => "sales") };
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await createAmazonAdsHandler({ env: {}, resolveAuth: async () => ({ workspaceId: "w", userId: null, agentId: "m" }), createService: () => service })({ method: "POST", headers: { host: "app.example" }, body: { action: "salesByListing", from: "a", to: "b", workspaceId: "other" } }, res);
    expect([res.code, res.body, service.readSalesByListing.mock.calls[0][0].workspaceId]).toEqual([200, { salesByListing: "sales" }, "w"]);
  });
  it("words the share and the change", () => {
    expect([costShare({ adSpendCents: 100, totalSalesCents: 1000 }), costShare({ adSpendCents: 5, totalSalesCents: 0 }), costShare({ adSpendCents: null, totalSalesCents: 9 }), costShare({ adSpendCents: 0, totalSalesCents: 0 })]).toEqual(["10.0%", "No sales", "", ""]);
    expect(salesChange({ totalSalesCents: 1500, previousSalesCents: 1000 })).toBe("Up 50% from $10.00");
    expect(salesChange({ totalSalesCents: 500, previousSalesCents: 1000 })).toBe("Down 50% from $10.00");
    expect(salesChange({ totalSalesCents: 500, previousSalesCents: 0 })).toBe("None in the period before");
    expect(salesChange({ totalSalesCents: 500, previousSalesCents: null })).toBe("");
  });
});
