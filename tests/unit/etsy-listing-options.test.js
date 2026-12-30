import { afterEach, describe, expect, it, vi } from "vitest";
import { createEtsyListingChangeService } from "../../api/_lib/etsy-listing-changes.js";
import { applyOptions, buildOptionsChange, optionWarnings, readOptions, sameOptions } from "../../api/_lib/etsy-listing-options.js";

const ID = "11111111-1111-4111-8111-111111111111";
const property = (id, name, value, valueId) => ({ property_id: id, property_name: name, scale_id: null, value_ids: [valueId], values: [value] });
const product = (properties, cents, sku = "S", quantity = 5, on = true) => ({ sku, property_values: properties, offerings: [{ quantity, is_enabled: on, price: { amount: cents, divisor: 100, currency_code: "USD" }, readiness_state_id: 88 }] });
const TYPES = [["Swivel", 21], ["Topper Only", 22]];
const COLORS = [["Red", 31], ["Blue", 32]];
// The type sets the price and SKU. Blue is off for the topper.
const inventory = () => ({
  products: COLORS.flatMap(([color, colorId]) => TYPES.map(([type, typeId]) => product([property(513, "Name Color", color, colorId), property(514, "Badge Reel Type", type, typeId)], type === "Swivel" ? 1720 : 999, `SKU-${type}`, 5, !(color === "Blue" && type === "Topper Only")))),
  price_on_property: [514], quantity_on_property: [], sku_on_property: [514], readiness_state_on_property: [],
});
const photos = [{ id: "1", url: "https://i.etsystatic.com/1.jpg", alt: "" }, { id: "2", url: "https://i.etsystatic.com/2.jpg", alt: "" }];
const links = [{ property_id: 513, value_id: 31, image_id: 1, value: "Red" }];
const form = (record = inventory(), current = links) => readOptions(record, current).map(({ propertyId, name, choices }) => ({ propertyId, name, choices: choices.map((choice) => ({ from: choice.name, name: choice.name, isOn: choice.isOn, photoId: choice.photoId })) }));
const edited = (change) => { const value = form(); change(value); return value; };
const build = (value, options = {}) => buildOptionsChange({ inventory: inventory(), links, photos, value, ...options });
const table = (update) => update.products.map((entry) => [entry.property_values.map((item) => item.values[0]).join("/"), entry.sku, entry.offerings[0].price, entry.offerings[0].is_enabled]);
const send = (value, record = inventory()) => { const change = buildOptionsChange({ inventory: record, links, photos, value }); return applyOptions(record, change.edit); };
afterEach(() => vi.restoreAllMocks());

describe("Etsy options", () => {
  it("reads names, choices, photos, and what is on", () => {
    expect(readOptions(inventory(), links, photos)).toEqual([
      { propertyId: 513, name: "Name Color", isCustom: true, setsPrice: false, choices: [{ name: "Red", isOn: true, photoId: "1", photoUrl: photos[0].url }, { name: "Blue", isOn: null, photoId: null, photoUrl: null }] },
      { propertyId: 514, name: "Badge Reel Type", isCustom: true, setsPrice: true, choices: [{ name: "Swivel", isOn: true, photoId: null, photoUrl: null }, { name: "Topper Only", isOn: null, photoId: null, photoUrl: null }] },
    ]);
    expect(build(form())).toBeNull();
    expect(sameOptions(readOptions(inventory(), links), readOptions(inventory()))).toBe(true);
  });
  it("renames a choice and keeps its price, SKU, and combinations that are off", () => {
    const update = send(edited((value) => { value[0].choices[1].name = "Navy"; }));
    expect(table(update)).toEqual([["Red/Swivel", "SKU-Swivel", 17.2, true], ["Red/Topper Only", "SKU-Topper Only", 9.99, true], ["Navy/Swivel", "SKU-Swivel", 17.2, true], ["Navy/Topper Only", "SKU-Topper Only", 9.99, false]]);
    expect(update.products[2].property_values[0]).toEqual({ property_id: 513, property_name: "Name Color", value_ids: [], values: ["Navy"] });
    expect(update.products[0].property_values[0].value_ids).toEqual([31]);
    expect(update).toMatchObject({ price_on_property: [514], sku_on_property: [514] });
  });
  it("adds a choice that sets the price, without copying another one's SKU", () => {
    const change = build(edited((value) => value[1].choices.push({ name: "Lanyard", isOn: true, price: "21.50" })));
    const update = applyOptions(inventory(), change.edit);
    expect(table(update).filter(([name]) => name.includes("Lanyard"))).toEqual([["Red/Lanyard", "", 21.5, true], ["Blue/Lanyard", "", 21.5, true]]);
    expect(update.products).toHaveLength(6);
    expect(change.after[1].choices.map((choice) => choice.priceCents)).toEqual([undefined, undefined, 2150]);
    expect(build(edited((value) => value[1].choices.push({ name: "Lanyard" }))).after[1].choices[2].priceCents).toBe(1720);
    expect(optionWarnings(change).map((issue) => issue.code)).toEqual(["IMPORT_REEL", "NO_SKU"]);
  });
  it("adds a choice that does not set the price like the first one", () => {
    expect(table(send(edited((value) => value[0].choices.push({ name: "Green", isOn: true })))).slice(-2)).toEqual([["Green/Swivel", "SKU-Swivel", 17.2, true], ["Green/Topper Only", "SKU-Topper Only", 9.99, true]]);
  });
  it("removes a choice and turns one off or on", () => {
    expect(table(send(edited((value) => value[0].choices.pop()))).map(([name]) => name)).toEqual(["Red/Swivel", "Red/Topper Only"]);
    expect(table(send(edited((value) => { value[0].choices[0].isOn = false; }))).map((row) => row[3])).toEqual([false, false, true, false]);
    expect(table(send(edited((value) => { value[0].choices[1].isOn = true; }))).map((row) => row[3])).toEqual([true, true, true, true]);
    expect(() => send(edited((value) => { for (const choice of value[0].choices) choice.isOn = false; }))).toThrow("at least one combination");
  });
  it("adds and removes a whole option", () => {
    const added = send(edited((value) => value.push({ propertyId: null, name: "Font", choices: [{ name: "Script", isOn: true }, { name: "Block", isOn: true }] })));
    expect([added.products.length, added.products[0].property_values[2]]).toEqual([8, { property_id: 516, property_name: "Font", value_ids: [], values: ["Script"] }]);
    expect(table(added)[6]).toEqual(["Blue/Topper Only/Script", "SKU-Topper Only", 9.99, true]);
    const removed = edited((value) => value.shift());
    expect(table(send(removed))).toEqual([["Swivel", "SKU-Swivel", 17.2, true], ["Topper Only", "SKU-Topper Only", 9.99, true]]);
    expect(() => send(edited((value) => value.pop()))).toThrow("different prices");
    const single = { products: [product([], 1000)], price_on_property: [], quantity_on_property: [], sku_on_property: [] };
    expect(applyOptions(single, buildOptionsChange({ inventory: single, links: [], photos, value: [{ propertyId: null, name: "Color", choices: [{ name: "Red", isOn: true }] }] }).edit).products[0]).toMatchObject({ sku: "S", property_values: [{ property_id: 513, values: ["Red"] }], offerings: [{ price: 10 }] });
  });
  it("lets all three options set the price when both of two did", () => {
    const record = { ...inventory(), price_on_property: [513, 514] };
    expect(send(edited((value) => value.push({ propertyId: null, name: "Size", choices: [{ name: "S", isOn: true }] })), record).price_on_property).toEqual([513, 514, 516]);
  });
  it.each([
    [(value) => { value[0].name = " "; }, "needs a name"], [(value) => { value[0].choices[0].name = "Red (dark)"; }, "does not allow ( or )"], [(value) => { value[0].choices[0].name = "blue"; }, "is there twice"],
    [(value) => { value[1].name = "name color"; }, "is there twice"], [(value) => { value[0].choices = []; }, "at least one choice"], [(value) => { value[0].choices[0].from = "Pink"; }, "changed on Etsy"], [(value) => { value[0].propertyId = 200; }, "changed on Etsy"],
    [(value) => { value[0].choices[0].photoId = "9"; }, "not on this listing"], [(value) => { value[1].choices[0].photoId = "2"; }, "only one option"], [(value) => value.push({ name: "A", choices: [{ name: "a" }] }, { name: "B", choices: [{ name: "b" }] }), "allows 3 options"],
    [(value) => value[1].choices.push({ name: "X", isOn: true, price: "abc" }), "enter a price"], [(value) => { value[0].choices = Array.from({ length: 71 }, (_, index) => ({ name: `c${index}`, isOn: true })); }, "too many"],
  ])("refuses %#", (change, message) => { expect(() => build(edited(change))).toThrow(message); });
  it("keeps the name of Etsy's own options", () => {
    const own = JSON.parse(JSON.stringify(inventory()).replaceAll("513", "200"));
    const value = form(own, []); value[0].name = "Shade"; value[0].choices[0].name = "Crimson";
    expect(buildOptionsChange({ inventory: own, links: [], photos, value }).after[0]).toMatchObject({ propertyId: 200, name: "Name Color", isCustom: false });
  });
  it("warns when order import would lose an option", () => {
    const codes = (change) => optionWarnings(build(edited(change))).map((issue) => issue.message);
    expect(codes((value) => { value[0].name = "Shade"; })).toEqual(['Order import reads the text color from "Name Color". It does not recognize "Shade" as the text color.']);
    expect(codes((value) => { value[0].name = "Text Color"; })).toEqual([]);
    expect(codes((value) => value.shift())[0]).toContain("New orders will not have it");
  });
});

// A small copy of Etsy: names without a number get a new one, and links to numbers that are gone are dropped.
function setup({ value, state: listingState = "draft", drop = false, ...options } = {}) {
  const state = { inventory: inventory(), links: [...links], next: 900 };
  const listing = { listing_id: 42, shop_id: 9, state: listingState, title: "Reel", description: "Text", tags: ["reel"], skus: [] };
  const log = [];
  const store = {
    getChange: vi.fn(async ({ id }) => log.find((change) => change.id === id)), listChanges: vi.fn(async () => log), listMembers: vi.fn(async () => []), listByStatus: vi.fn(async ({ statuses }) => log.filter((change) => statuses.includes(change.status))),
    addChange: vi.fn(async (values) => { const change = { ...values, id: ID.replace(/.$/, String(log.length)), revision: 1, status: "ready" }; log.unshift(change); return change; }),
    expireSending: vi.fn(async () => {}), recordCheck: vi.fn(async () => {}), isConfirmer: vi.fn(async () => true), claimChange: vi.fn(async () => true), reviseChange: vi.fn(async () => true), discardChange: vi.fn(async () => true),
    finishChange: vi.fn(async ({ id, status, issues }) => { Object.assign(log.find((change) => change.id === id), { status, issues }); }),
  };
  const client = {
    getListing: vi.fn(async () => listing), getListingImages: vi.fn(async () => photos.map((photo, index) => ({ listing_image_id: Number(photo.id), rank: index + 1, url_fullxfull: photo.url }))), getInventoryRecord: vi.fn(async () => state.inventory), getVariationImages: vi.fn(async () => state.links),
    updateInventory: vi.fn(async ({ inventory: sent }) => {
      const numbers = new Map();
      state.inventory = { ...sent, products: sent.products.map((entry) => ({ ...entry, property_values: entry.property_values.map((item) => { const key = `${item.property_id}=${item.values[0]}`; if (!numbers.has(key)) numbers.set(key, item.value_ids[0] ?? (state.next += 1)); return { ...item, value_ids: [numbers.get(key)] }; }), offerings: entry.offerings.map((offering) => ({ ...offering, price: { amount: Math.round(offering.price * 100), divisor: 100 } })) })) };
      if (drop) state.inventory.products.pop();
      const alive = new Set(state.inventory.products.flatMap((entry) => entry.property_values.map((item) => `${item.property_id}:${item.value_ids[0]}`)));
      state.links = state.links.filter((link) => alive.has(`${link.property_id}:${link.value_id}`));
    }),
    updateVariationImages: vi.fn(async (values) => { state.links = values.links; }),
  };
  const service = createEtsyListingChangeService({ ...options, store, photoFiles: { link: async () => "" }, markReconnect: vi.fn(), createClient: () => client, getConnection: async () => ({ status: "connected", etsyShopId: "9", accessToken: "t", accessTokenExpiresAt: "2099-01-01T00:00:00Z", scopes: ["listings_r", "listings_w"] }) });
  const prepare = (fields = { options: value }) => service.prepare({ workspaceId: "w", userId: "u", listingId: "42", fields });
  const confirm = (id) => service.confirm({ workspaceId: "w", userId: "u", id, revision: 1, confirmed: true });
  return { service, store, client, state, log, prepare, confirm, run: async (fields) => { const { changeId } = await prepare(fields); return { id: changeId, ...(await confirm(changeId)) }; } };
}

describe("sending Etsy options", () => {
  it("links photos to the new numbers of renamed choices, and goes back completely", async () => {
    const etsy = setup({ value: edited((value) => { value[0].name = "Text Color"; value[0].choices[0].name = "Crimson"; value[0].choices.pop(); value[0].choices.push({ name: "Green", isOn: true, photoId: "2" }); }) });
    const done = await etsy.run();
    expect(done.status).toBe("applied");
    expect(etsy.state.links).toEqual([{ property_id: 513, value_id: 901, image_id: 1 }, { property_id: 513, value_id: 902, image_id: 2 }]);
    expect((await etsy.run({ options: { undo: done.id } })).status).toBe("applied");
    expect(table({ products: etsy.state.inventory.products.map((entry) => ({ ...entry, offerings: entry.offerings.map((offering) => ({ ...offering, price: offering.price.amount / 100 })) })) }).sort()).toEqual([["Blue/Swivel", "SKU-Swivel", 17.2, true], ["Blue/Topper Only", "SKU-Topper Only", 9.99, false], ["Red/Swivel", "SKU-Swivel", 17.2, true], ["Red/Topper Only", "SKU-Topper Only", 9.99, true]]);
    expect(etsy.state.links.map((link) => link.image_id)).toEqual([1]);
    expect(etsy.state.inventory.products[0].property_values[0].property_name).toBe("Name Color");
  });
  it("brings back a removed choice that had its own price and SKU, and a removed option", async () => {
    const choice = setup({ value: edited((value) => value[1].choices.pop()) });
    const removed = await choice.run();
    await choice.run({ options: { undo: removed.id } });
    expect(choice.state.inventory.products.find((entry) => entry.property_values[1].values[0] === "Topper Only")).toMatchObject({ sku: "SKU-Topper Only", offerings: [{ price: { amount: 999 } }] });
    const option = setup({ value: edited((value) => value.shift()) });
    const gone = await option.run();
    expect(option.state.links).toEqual([]);
    expect((await option.run({ options: { undo: gone.id } })).status).toBe("applied");
    expect(option.state.inventory.products).toHaveLength(4);
    expect(option.state.links).toHaveLength(1);
  });
  it("changes only photo links when that is all that differs", async () => {
    const etsy = setup({ value: edited((value) => { value[0].choices[1].photoId = "2"; }) });
    expect((await etsy.run()).status).toBe("applied");
    expect(etsy.state.links.map((link) => [link.value_id, link.image_id])).toEqual([[31, 1], [32, 2]]);
  });
  it("sends nothing when the options changed on Etsy after the review", async () => {
    const etsy = setup({ value: edited((value) => { value[0].choices[0].name = "Crimson"; }) });
    const { changeId } = await etsy.prepare();
    for (const entry of etsy.state.inventory.products) if (entry.property_values[0].values[0] === "Blue") entry.property_values[0].values = ["Teal"];
    await expect(etsy.confirm(changeId)).rejects.toThrow("prepare a new one");
    expect(etsy.client.updateInventory).not.toHaveBeenCalled();
  });
  it("reports a combination that Etsy left out", async () => {
    const etsy = setup({ drop: true, value: edited((value) => { value[0].choices[0].name = "Crimson"; }) });
    expect((await etsy.run()).status).toBe("incomplete");
    expect(etsy.log[0].issues[0].message).toContain("Name Color: Blue, Badge Reel Type: Topper Only is missing");
  });
  it("refuses prices or photos in the same change, and keeps the old inventory off the page", async () => {
    const etsy = setup({ value: edited((value) => { value[0].choices[0].name = "Crimson"; }) });
    await expect(etsy.prepare({ options: form(), "price:514=Swivel": "5" })).rejects.toThrow("apart from price and photo");
    await etsy.prepare();
    const { editing } = await etsy.service.getListing({ workspaceId: "w", userId: "u", listingId: "42" });
    expect(editing.changes[0].changes[0]).not.toHaveProperty("inventory");
    expect(editing.fields.find((field) => field.id === "options").value).toHaveLength(2);
  });
  it("changes the options of a listing customers can see", async () => {
    const etsy = setup({ state: "active", value: edited((value) => { value[0].choices[0].name = "Crimson"; }) });
    expect((await etsy.run()).status).toBe("applied");
    const { editing } = await etsy.service.getListing({ workspaceId: "w", userId: "u", listingId: "42" });
    expect([editing.optionNote, editing.fields.some((field) => field.id === "options")]).toEqual([null, true]);
  });
  it("does not call a change done when Etsy doesn't show the photo links afterward", async () => {
    const etsy = setup({ value: edited((value) => { value[0].choices[0].name = "Crimson"; }) });
    const read = etsy.client.getVariationImages.getMockImplementation();
    let sent = false;
    etsy.client.updateVariationImages.mockImplementation(async (values) => { etsy.state.links = values.links; sent = true; });
    etsy.client.getVariationImages.mockImplementation(async (...args) => { if (sent) throw new Error("down"); return read(...args); });
    expect((await etsy.run()).status).toBe("accepted");
  });
});
