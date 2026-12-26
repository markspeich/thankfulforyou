import { describe, expect, it, vi } from "vitest";
import { compareAmazonListings, createAmazonAlertService, createCustomizationLookup, missingFromOrder } from "../../api/_lib/amazon-alerts.js";

const listing = (sku, values = {}) => ({ sku, asin: `ASIN-${sku}`, title: `${sku} reel`, buyable: true, discoverable: true, quantity: 5, isVariationParent: false, issues: [], ...values });
const issue = (code, values = {}) => ({ code, severity: "ERROR", message: `Problem ${code}`, attributes: [], ...values });
const compare = (before, after, complete) => compareAmazonListings({ previous: [before].flat().filter(Boolean), current: [after].flat().filter(Boolean), complete });
const keys = (result) => result.raised.map((alert) => alert.key);
const messages = (result) => result.raised.map((alert) => alert.message);

describe("Amazon listing changes", () => {
  it("raises an alert only for what got worse since the last read", () => {
    const before = listing("A", { issues: [issue("1")] });
    const after = listing("A", { buyable: false, discoverable: false, quantity: 0, issues: [issue("1"), issue("2", { attributes: ["color"] })] });
    expect(messages(compare(before, after))).toEqual(["Shoppers can no longer buy it.", "It no longer appears in Amazon search.", "Problem 2", "Amazon quantity is 0."]);
    expect(keys(compare(before, after)).slice(0, 2)).toEqual(["listing:A:buyable", "listing:A:search"]);
    expect(keys(compare(after, after))).toEqual([]);
    expect(keys(compare(after, before))).toEqual([]);
  });
  it("ignores reworded problems, suggestions, notes, and problems of new listings", () => {
    expect(keys(compare(listing("A", { issues: [issue("1")] }), listing("A", { issues: [issue("1", { message: "Reworded" })] })))).toEqual([]);
    expect(keys(compare(listing("A"), listing("A", { issues: [issue("9", { severity: "INFO" }), issue("101265", { severity: "WARNING", message: "300 USD sales forecast on FBA conversion." })] })))).toEqual([]);
    expect(keys(compare(null, listing("NEW", { buyable: false, issues: [issue("1")] })))).toEqual([]);
  });
  it("ignores the entry that groups variations, and search status the last read did not record", () => {
    expect(keys(compare(listing("P", { isVariationParent: true }), listing("P", { isVariationParent: true, buyable: false, discoverable: false, quantity: 0 })))).toEqual([]);
    expect(keys(compare(listing("A", { discoverable: undefined }), listing("A", { discoverable: false })))).toEqual([]);
  });
  it("reports a removed listing only after a complete read", () => {
    expect(keys(compare(listing("A"), null))).toEqual(["listing:A:removed"]);
    expect(keys(compare(listing("A"), null, false))).toEqual([]);
  });
  it("clears an alert when its problem ends, and keeps it when nothing is known", () => {
    const alert = (suffix) => ({ key: `listing:A:${suffix}`, subject: "A" });
    const stillDown = compare(listing("A"), listing("A", { buyable: false }));
    expect([stillDown.cleared(alert("buyable")), stillDown.cleared(alert("problem:1")), stillDown.cleared(alert("removed"))]).toEqual([false, true, true]);
    const gone = compare(null, null);
    expect([gone.cleared(alert("removed")), gone.cleared(alert("buyable"))]).toEqual([false, true]);
    expect(compare(null, null, false).cleared(alert("buyable"))).toBe(false);
  });
});

describe("customization type", () => {
  const snapshots = { amazon: { items: [listing("GOLD"), listing("SILVER"), listing("ALONE")] }, etsy: { items: [{ listingId: "555555555", skus: [] }] } };
  const matches = [{ amazonSku: "GOLD", etsyListingId: "555555555" }, { amazonSku: "SILVER", etsyListingId: "555555555" }];
  it("shares one answer between a draft and every Amazon SKU of the same design", () => {
    const lookup = createCustomizationLookup({ settings: new Map([["etsy:555555555", "choices"]]), snapshots, matches });
    expect([lookup.forSku("GOLD"), lookup.forSku("SILVER"), lookup.forSku("ASIN-GOLD"), lookup.forEtsyListing("555555555")]).toEqual(["choices", "choices", "choices", "choices"]);
    expect(lookup.forSku("ALONE")).toBeNull();
  });
  it("keeps the answer for a SKU that is an Etsy listing ID after the listing ends", () => {
    const lookup = createCustomizationLookup({ settings: new Map([["etsy:4503237485", "none"]]) });
    expect(lookup.forSku("4503237485")).toBe("none");
  });
});

function service({ items = [], settings = new Map(), alerts = [], amazonListings = [] } = {}) {
  const store = {
    listAlerts: vi.fn(async () => alerts), listSettings: vi.fn(async () => settings), listIncompleteAmazonItems: vi.fn(async () => items),
    addAlerts: vi.fn(async ({ alerts: added }) => { alerts.push(...added); }),
    removeAlerts: vi.fn(async ({ keys: removed }) => { alerts.splice(0, alerts.length, ...alerts.filter((alert) => !removed.includes(alert.key))); }),
    dismissAlerts: vi.fn(async () => {}),
    saveSetting: vi.fn(async ({ key, customizationType }) => { settings.set(key, customizationType); }),
    deleteSettings: vi.fn(async ({ keys: removed }) => { for (const key of removed) settings.delete(key); }),
  };
  const catalogStore = { getSnapshots: async () => ({ amazon: { items: amazonListings } }), listMatches: async () => [], listDrafts: async () => [{ id: "draft-1", etsyListingId: "777777777", amazonSkus: ["DISCO"] }] };
  return { service: createAmazonAlertService({ store, catalogStore }), store, alerts, settings };
}
const order = (id, sku, values = {}) => ({ id, sku, hasText: false, hasColor: true, hasChoice: true, ...values, orderNumber: `111-${id}`, title: `${sku} reel`, listingId: null });

describe("what an order lacks", () => {
  const nothing = { hasText: false, hasColor: false, hasChoice: false };
  it.each([
    ["none", nothing, []],
    ["choices", nothing, ["choice"]],
    ["choices", { ...nothing, hasChoice: true }, []],
    ["color_text", nothing, ["text", "color"]],
    ["color_text", { ...nothing, hasText: true, hasChoice: true }, ["color"]],
    ["color_text", { ...nothing, hasColor: true, hasChoice: true }, ["text"]],
    [null, nothing, ["text", "color"]],
  ])("%s, %o", (type, order, missing) => { expect(missingFromOrder(order, { type, skuColor: null })).toEqual(missing); });
  it("takes the color from the SKU, but not the buyer's other choices", () => {
    expect(missingFromOrder(nothing, { type: "choices", skuColor: "Mirror Gold" })).toEqual(["choice"]);
    expect(missingFromOrder(nothing, { type: "color_text", skuColor: "Mirror Gold" })).toEqual(["text"]);
  });
});

describe("orders with missing customization", () => {
  it("alerts once per order item, including for products nobody has marked", async () => {
    const { service: alerts, store } = service({ items: [order("1", "NURSE"), order("2", "DISCO")] });
    expect(await alerts.checkOrders({ workspaceId: "w" })).toEqual({ raised: 2, cleared: 0 });
    expect(await alerts.checkOrders({ workspaceId: "w" })).toEqual({ raised: 0, cleared: 0 });
    expect(store.addAlerts).toHaveBeenCalledTimes(1);
    expect(store.addAlerts.mock.calls[0][0].alerts[0]).toMatchObject({ key: "order:1", details: { orderNumber: "111-1", sku: "NURSE" } });
  });
  it("clears a product's alerts when it is marked as having no customization, and brings them back", async () => {
    const { service: alerts, settings } = service({ items: [order("1", "NURSE"), order("2", "DISCO")] });
    await alerts.checkOrders({ workspaceId: "w" });
    const saved = await alerts.saveCustomization({ workspaceId: "w", amazonSku: "DISCO", customizationType: "none" });
    expect(saved.alerts.map((alert) => alert.key)).toEqual(["order:1"]);
    expect([...settings]).toEqual([["etsy:777777777", "none"]]);
    expect(await alerts.getCustomization({ workspaceId: "w", draftId: "draft-1" })).toEqual({ customizationType: "none" });
    expect((await alerts.saveCustomization({ workspaceId: "w", draftId: "draft-1", customizationType: null })).alerts).toHaveLength(2);
    expect(settings.size).toBe(0);
  });
  it("raises one alert per gap, and never needs a color the SKU already gives", async () => {
    const { service: alerts, alerts: open } = service({
      items: [order("1", "NURSE", { hasColor: false, hasChoice: false }), order("2", "GOLD", { hasColor: false, hasChoice: false })],
      settings: new Map([["sku:NURSE", "color_text"]]), amazonListings: [listing("GOLD", { color: "Mirror Gold" })],
    });
    await alerts.checkOrders({ workspaceId: "w" });
    expect(open.map((alert) => [alert.key, alert.details.missing])).toEqual([["order:1", "text"], ["order:1:color", "color"], ["order:2", "text"]]);
    await alerts.saveCustomization({ workspaceId: "w", amazonSku: "NURSE", customizationType: "choices" });
    expect(open.map((alert) => alert.key)).toEqual(["order:2", "order:1:choice"]);
  });
  it("clears the alert once the order has text or is finished, and leaves listing alerts alone", async () => {
    const { service: alerts, alerts: open } = service({ alerts: [{ key: "order:1", kind: "order_personalization", subject: "1" }, { key: "listing:A:buyable", kind: "listing_not_buyable", subject: "A" }] });
    expect(await alerts.checkOrders({ workspaceId: "w" })).toEqual({ raised: 0, cleared: 1 });
    expect(open.map((alert) => alert.key)).toEqual(["listing:A:buyable"]);
  });
  it.each([[{ draftId: "missing", customizationType: "choices" }, 404], [{ customizationType: "choices" }, 400], [{ amazonSku: "A", customizationType: true }, 400]])("rejects %o", async (input, statusCode) => {
    const { service: alerts, store } = service();
    await expect(alerts.saveCustomization({ workspaceId: "w", ...input })).rejects.toMatchObject({ statusCode });
    expect(store.saveSetting).not.toHaveBeenCalled();
  });
});
