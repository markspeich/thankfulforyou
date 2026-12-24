import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAmazonAlertStore } from "../../api/_lib/amazon-alert-store.js";
import { compareAmazonListings, createAmazonAlertService } from "../../api/_lib/amazon-alerts.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

let admin, store;
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const must = (result) => { expect(result.error).toBeNull(); return result.data; };
const alert = (key, values = {}) => ({ key, kind: "listing_problem", subject: "A", title: "Reel", message: "Broken", details: { sku: "A" }, ...values });

beforeAll(async () => {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL || "")) throw new Error("Amazon alert DB tests require local Supabase.");
  admin = createSupabaseAdminClient();
  store = createAmazonAlertStore({ supabase: admin });
  must(await admin.from("workspaces").insert([{ id: workspaceId, name: "Alert test" }, { id: otherWorkspaceId, name: "Other alert test" }]));
});
afterAll(async () => { if (admin) await admin.from("workspaces").delete().in("id", [workspaceId, otherWorkspaceId]); });

describe("Amazon alert persistence", () => {
  it("keeps an open alert dismissed when it is raised again, and forgets it once removed", async () => {
    const sku = 'A "B", (1)/2';
    const problem = { sku, title: "Reel", buyable: true, quantity: 1, issues: [{ code: "", severity: "ERROR", message: 'Say "hi", (now)', attributes: ["color"] }] };
    const [{ key }] = compareAmazonListings({ previous: [{ ...problem, issues: [] }], current: [problem] }).raised;
    await store.addAlerts({ workspaceId, alerts: [alert(key)] });
    await store.dismissAlerts({ workspaceId, userId: null, keys: [key] });
    await store.addAlerts({ workspaceId, alerts: [alert(key, { message: "Again" }), alert("listing:A:buyable")] });
    const alerts = await store.listAlerts({ workspaceId });
    expect(alerts).toHaveLength(2);
    expect(alerts.find((entry) => entry.key === key)).toMatchObject({ message: "Broken", dismissedAt: expect.any(String), details: { sku: "A" } });
    expect(await store.listAlerts({ workspaceId: otherWorkspaceId })).toEqual([]);
    await store.removeAlerts({ workspaceId: otherWorkspaceId, keys: [key] });
    await store.removeAlerts({ workspaceId, keys: [key] });
    expect((await store.listAlerts({ workspaceId })).map((entry) => entry.key)).toEqual(["listing:A:buyable"]);
  });
  it("saves, replaces, and clears a product's personalization setting", async () => {
    await store.saveSetting({ workspaceId, userId: null, key: "sku:A B/1", needsCustomization: true });
    await store.saveSetting({ workspaceId, userId: null, key: "sku:A B/1", needsCustomization: false });
    expect([...await store.listSettings({ workspaceId })]).toEqual([["sku:A B/1", false]]);
    await store.deleteSettings({ workspaceId, keys: ["etsy:1", "sku:A B/1"] });
    expect((await store.listSettings({ workspaceId })).size).toBe(0);
  });
  it("flags only open Amazon orders with nothing to put on the product", async () => {
    const id = (name) => `${name}-${workspaceId}`;
    const item = (name, values = {}) => ({ id: id(name), workspace_id: workspaceId, status: "open", order_number: `111-${name}`, listing_id: "B0TEST", quantity: 1, source_json: { marketplace: "amazon", sku: "NURSE", listingTitle: "Nurse Reel" }, ...values });
    const items = [item("blank"), item("spaces"), item("text"), item("keychain", { keychain_name: "Ada" }), item("done", { status: "complete" }), item("etsy", { source_json: { marketplace: "etsy" } })];
    for (const row of items) must(await admin.from("order_items").insert(row));
    must(await admin.from("designs").insert(items.map((row) => ({ workspace_id: workspaceId, order_item_id: row.id, design_text: { [id("text")]: "Ada", [id("spaces")]: " \n" }[row.id] || "" }))));
    expect(await store.listAmazonItemsWithoutText({ workspaceId })).toEqual(["blank", "spaces"].map((name) => ({ id: id(name), orderNumber: `111-${name}`, listingId: "B0TEST", sku: "NURSE", title: "Nurse Reel" })));

    const service = createAmazonAlertService({ store, catalogStore: { getSnapshots: async () => ({}), listMatches: async () => [], listDrafts: async () => [] } });
    expect(await service.checkOrders({ workspaceId })).toEqual({ raised: 2, cleared: 0 });
    must(await admin.from("designs").update({ design_text: "Grace" }).eq("order_item_id", id("blank")));
    expect(await service.checkOrders({ workspaceId })).toEqual({ raised: 0, cleared: 1 });
    expect((await service.saveCustomization({ workspaceId, amazonSku: "NURSE", needsCustomization: false })).alerts.filter((entry) => entry.kind === "order_personalization")).toEqual([]);
  });
  it("is unreachable with the browser key", async () => {
    const browser = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
    for (const table of ["workspace_alerts", "product_customization_settings"]) expect((await browser.from(table).select("*")).error).not.toBeNull();
  });
});
