import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createListingCatalogStore } from "../../api/_lib/listing-catalog-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

let admin, store;
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const must = (result) => { expect(result.error).toBeNull(); return result.data; };

beforeAll(async () => {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL || "")) throw new Error("Listing catalog DB tests require local Supabase.");
  admin = createSupabaseAdminClient();
  store = createListingCatalogStore({ supabase: admin });
  must(await admin.from("workspaces").insert([{ id: workspaceId, name: "Catalog test" }, { id: otherWorkspaceId, name: "Other catalog test" }]));
});
afterAll(async () => { if (admin) await admin.from("workspaces").delete().in("id", [workspaceId, otherWorkspaceId]); });

describe("listing catalog persistence", () => {
  it("keeps the last good items when a later read fails", async () => {
    await store.saveSnapshot({ workspaceId, source: "amazon", items: [{ sku: "A" }], totalAvailable: 1 });
    await store.saveFailure({ workspaceId, source: "amazon", message: "Amazon did not respond." });
    await store.saveFailure({ workspaceId, source: "etsy", message: "Etsy is not connected." });
    const snapshots = await store.getSnapshots({ workspaceId });
    expect(snapshots.amazon).toMatchObject({ items: [{ sku: "A" }], totalAvailable: 1, error: "Amazon did not respond." });
    expect(snapshots.amazon.fetchedAt).not.toBeNull();
    expect(snapshots.etsy).toMatchObject({ items: [], fetchedAt: null });
    expect(await store.getSnapshots({ workspaceId: otherWorkspaceId })).toEqual({});
  });
  it("replaces and removes a match, and stores Not on Etsy", async () => {
    await store.saveMatch({ workspaceId, amazonSku: "A B/1", etsyListingId: "123" });
    await store.saveMatch({ workspaceId, amazonSku: "A B/1", etsyListingId: null });
    expect(await store.listMatches({ workspaceId })).toEqual([{ amazonSku: "A B/1", etsyListingId: null }]);
    expect(await store.listMatches({ workspaceId: otherWorkspaceId })).toEqual([]);
    await store.deleteMatch({ workspaceId, amazonSku: "A B/1" });
    expect(await store.listMatches({ workspaceId })).toEqual([]);
  });
  it("reads drafts and past Etsy SKUs without crossing workspaces", async () => {
    const orderId = randomUUID();
    must(await admin.from("sales_orders").insert({ id: orderId, workspace_id: workspaceId, marketplace: "etsy", external_order_id: "1", order_number: "1", order_date: new Date().toISOString(), status: "paid" }));
    must(await admin.from("sales_order_items").insert({ sales_order_id: orderId, workspace_id: workspaceId, marketplace: "etsy", external_line_id: "1", listing_id: "55", sku: " S-1 " }));
    expect([...(await store.listOrderedEtsySkus({ workspaceId })).get("55")]).toEqual(["S-1"]);
    expect((await store.listOrderedEtsySkus({ workspaceId: otherWorkspaceId })).size).toBe(0);
    expect(await store.listDrafts({ workspaceId })).toEqual([]);
  });
  it("is unreachable with the browser key", async () => {
    const browser = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
    for (const table of ["listing_catalog_snapshots", "listing_marketplace_matches"]) expect((await browser.from(table).select("*")).error).not.toBeNull();
  });
});
