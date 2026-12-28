import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createAmazonAdsHistory } from "../../api/_lib/amazon-ads-history.js";
import { createAmazonAdsHistoryStore } from "../../api/_lib/amazon-ads-history-store.js";
import { createSalesByListing } from "../../api/_lib/amazon-sales-by-listing.js";
import { createSalesByListingStore } from "../../api/_lib/amazon-sales-by-listing-store.js";
import { createListingCatalogStore } from "../../api/_lib/listing-catalog-store.js";
import { normalizeShipStationOrderForSales } from "../../api/_lib/sales-normalizer.js";
import { upsertSalesOrders } from "../../api/_lib/sales-metrics-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

let supabase;
const workspaceId = randomUUID();
const must = (result) => { expect(result.error).toBeNull(); return result.data; };

beforeAll(async () => {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL || "")) throw new Error("Sales by listing DB tests require local Supabase.");
  supabase = createSupabaseAdminClient();
  must(await supabase.from("workspaces").insert({ id: workspaceId, name: "Sales by listing" }));
});
afterAll(async () => { if (supabase) await supabase.from("workspaces").delete().eq("id", workspaceId); });

it("reads saved orders, listings, and ad results together, past one page of orders", async () => {
  const order = (id, orderDate, values = {}) => normalizeShipStationOrderForSales({ orderNumber: `A-${id}`, orderDate, orderStatus: "shipped", items: [{ orderItemId: id, sku: "RN", name: "Nurse", quantity: 1, unitPrice: 10 }], ...values });
  const many = Array.from({ length: 1005 }, (_, index) => order(index + 1, "2026-12-22T10:00:00.0000000"));
  await upsertSalesOrders({ workspaceId, supabase, orders: [...many, order("first", "2026-12-21T00:00:00.0000000"), order("last", "2026-12-27T23:59:59.0000000"), order("after", "2026-12-28T00:00:00.0000000"), order("gone", "2026-12-22T10:00:00.0000000", { orderStatus: "cancelled" })] });
  await createListingCatalogStore({ supabase }).saveSnapshot({ workspaceId, source: "amazon", items: [{ sku: "RN", asin: "B1", title: "Nurse reel" }] });
  const store = createAmazonAdsHistoryStore({ supabase });
  await store.saveDays({ workspaceId, accountId: "a1", kind: "products", startDate: "2026-11-28", endDate: "2026-12-27", rows: [{ day: "2026-12-22", itemId: "B1", item: "B1", campaignId: "1", campaign: "C", adGroupId: "2", adGroup: "G", impressions: 5, clicks: 2, spendCents: 150, salesCents: 1000, orders: 1 }] });
  await store.saveJob({ workspaceId, accountId: "a1", kind: "products", job: { ...await store.getJob({ workspaceId, accountId: "a1", kind: "products" }), recentAt: "2026-12-28T12:00:00Z", reachesBackTo: "2026-11-28" } });
  const history = createAmazonAdsHistory({ readAccount: null, client: null, store });
  const service = createSalesByListing({ store: createSalesByListingStore({ supabase }), readAds: (period) => history.readAll({ ...period, kind: "products", accountId: "a1" }) });
  const total = await service.read({ workspaceId, from: "2026-12-21", to: "2026-12-27" });
  expect(total.rows).toHaveLength(1);
  expect(total.rows[0]).toMatchObject({ key: "B1", orders: 1007, totalSalesCents: 1007000, adSpendCents: 150, adSalesCents: 1000, withoutAdsCents: 1006000 });
  const days = await service.read({ workspaceId, from: "2026-12-21", to: "2026-12-27", by: "day", listing: "B1" });
  expect(days.rows.map(({ orders, adSpendCents }) => [orders, adSpendCents])).toEqual([[1, null], [1005, 150], [0, 0], [0, 0], [0, 0], [0, 0], [1, 0]]);
});
