import { describe, expect, it, vi } from "vitest";
import { createAmazonListingChangeService } from "../../api/_lib/amazon-listing-changes.js";
import { buildChanges, buildPatches, priceProblem, readEditableFields, toPreviewPatches } from "../../api/_lib/amazon-listing-fields.js";
import { createListingsHandler } from "../../api/_lib/listing-handler.js";

const US = "ATVPDKIKX0DER";
const words = (...values) => values.map((value) => ({ value, language_tag: "en_US", marketplace_id: US }));
const listing = (attributes = {}, values = {}) => ({
  sku: "A 1/2", summaries: [{ marketplaceId: US, itemName: "Reel", productType: "BADGE_HOLDER", status: ["BUYABLE"] }], issues: [],
  fulfillmentAvailability: [{ fulfillmentChannelCode: "DEFAULT", quantity: 25 }],
  attributes: {
    item_name: words("Teacher Reel"), bullet_point: words("One", "Two"), product_description: words("Plain"), material: words("Plastic"),
    condition_type: [{ value: "new_new", marketplace_id: US }],
    purchasable_offer: [{ marketplace_id: US, currency: "USD", audience: "ALL", our_price: [{ schedule: [{ value_with_tax: 19.99 }] }], discounted_price: [{ schedule: [{ value_with_tax: 17.99, start_at: "2026-12-01", end_at: "2026-12-31" }] }] }],
    ...attributes,
  },
  ...values,
});
const setAttribute = (item, name, value) => { item.attributes[name] = value; };

describe("Amazon listing fields", () => {
  it("keeps only real differences and sends only those attributes", () => {
    const item = listing();
    const changes = buildChanges(item, { title: " Teacher  Reel ", material: ["Acrylic"], bullets: ["One", "New", ""] });
    expect(changes.map(({ field, before, after }) => ({ field, before, after }))).toEqual([{ field: "material", before: ["Plastic"], after: ["Acrylic"] }, { field: "bullets", before: ["One", "Two"], after: ["One", "New"] }]);
    expect(buildPatches(item, changes)).toEqual([{ op: "replace", path: "/attributes/material", value: words("Acrylic") }, { op: "replace", path: "/attributes/bullet_point", value: words("One", "New") }]);
  });
  it("merges price and quantity, so the sale price and handling time are not touched", () => {
    const item = listing();
    expect(buildPatches(item, buildChanges(item, { price: "21.5", quantity: "40" }))).toEqual([
      { op: "merge", path: "/attributes/purchasable_offer", value: [{ marketplace_id: US, currency: "USD", audience: "ALL", our_price: [{ schedule: [{ value_with_tax: 21.5 }] }] }] },
      { op: "merge", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity: 40 }] },
    ]);
  });
  it("checks a merge as the whole attribute it will become, keeping what the merge would keep", () => {
    const item = listing({ fulfillment_availability: [{ fulfillment_channel_code: "DEFAULT", quantity: 25, lead_time_to_ship_max_days: 3 }] });
    const [offer] = item.attributes.purchasable_offer;
    const { discounted_price: _sale, ...withoutSale } = offer;
    const business = { ...withoutSale, audience: "B2B" };
    item.attributes.purchasable_offer.push(business);
    const check = (fields) => toPreviewPatches(item, buildPatches(item, buildChanges(item, fields)));
    expect(check({ price: "21.5", quantity: "40" })).toEqual([
      { op: "replace", path: "/attributes/purchasable_offer", value: [{ ...offer, our_price: [{ schedule: [{ value_with_tax: 21.5 }] }] }, business] },
      { op: "replace", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity: 40, lead_time_to_ship_max_days: 3 }] },
    ]);
    expect(check({ salePrice: "" })[0].value).toEqual([withoutSale, business]);
    const none = listing({ purchasable_offer: undefined });
    expect(toPreviewPatches(none, buildPatches(none, buildChanges(none, { price: "20" })))[0]).toMatchObject({ op: "replace", value: [{ marketplace_id: US, currency: "USD", audience: "ALL" }] });
  });
  it("sends the regular price and the sale as one update, and leaves an unchanged date as Amazon had it", () => {
    const item = listing();
    item.attributes.purchasable_offer[0].discounted_price[0].schedule[0].start_at = "2026-12-01T08:00:00Z";
    const offer = (values) => [{ op: "merge", path: "/attributes/purchasable_offer", value: [{ marketplace_id: US, currency: "USD", audience: "ALL", ...values }] }];
    expect(buildPatches(item, buildChanges(item, { price: "25", salePrice: "15", saleStart: "2026-12-01", saleEnd: "2027-01-05" }))).toEqual(offer({ our_price: [{ schedule: [{ value_with_tax: 25 }] }], discounted_price: [{ schedule: [{ start_at: "2026-12-01T08:00:00Z", end_at: "2027-01-05", value_with_tax: 15 }] }] }));
    const removal = buildChanges(item, { salePrice: "" });
    expect(removal.map(({ field, after }) => [field, after])).toEqual([["salePrice", null], ["saleStart", null], ["saleEnd", null]]);
    expect(buildPatches(item, removal)).toEqual(offer({ discounted_price: null }));
  });
  it("sets, changes, and removes the list price without touching the offer", () => {
    const listPrice = (value) => ({ list_price: [{ currency: "USD", value, marketplace_id: US }] });
    const patches = (item, value) => buildPatches(item, buildChanges(item, { listPrice: value }));
    const path = "/attributes/list_price";
    expect(patches(listing(), "19.99")).toEqual([{ op: "replace", path, value: [{ marketplace_id: US, currency: "USD", value: 19.99 }] }]);
    expect(buildChanges(listing(listPrice(19.99)), { listPrice: "$19.99" })).toEqual([]);
    expect(buildChanges(listing(listPrice(19.99)), { listPrice: "24.99" })).toMatchObject([{ field: "listPrice", before: 1999, after: 2499 }]);
    expect(patches(listing(listPrice(19.99)), "")).toEqual([{ op: "delete", path, value: [{ marketplace_id: US, currency: "USD" }] }]);
    expect(() => buildChanges(listing(), { listPrice: "0" })).toThrow("List price: enter dollars");
  });
  it("offers a list price on a variation, but not on the entry that groups them", () => {
    const ids = (level) => readEditableFields(listing({ parentage_level: [{ value: level, marketplace_id: US }] })).map((field) => field.id);
    expect(ids("child")).toContain("listPrice");
    expect(ids("parent")).not.toContain("listPrice");
  });
  it("refuses a list price below the regular price, also when both change", () => {
    const item = listing({ list_price: [{ currency: "USD", value: 19.99, marketplace_id: US }] });
    const problem = (fields) => priceProblem(item, buildChanges(item, fields), new Date("2026-12-24T18:00:00Z"));
    expect(problem({ listPrice: "19.98" })).toBe("The list price can't be lower than the regular price, $19.99.");
    expect(problem({ listPrice: "22", price: "25" })).toContain("$25.00");
    for (const fields of [{ listPrice: "25" }, { listPrice: "15", price: "15", salePrice: "" }, { listPrice: "" }, { price: "25" }]) expect(problem(fields)).toBeNull();
  });
  it("keeps other languages, and clears a detail when it is emptied", () => {
    const spanish = { value: "Carrete", language_tag: "es_US", marketplace_id: US };
    const item = listing({ item_name: [...words("Teacher Reel"), spanish] });
    expect(buildPatches(item, buildChanges(item, { title: "New", material: [] }))).toEqual([
      { op: "replace", path: "/attributes/item_name", value: [spanish, ...words("New")] },
      { op: "delete", path: "/attributes/material", value: [{ language_tag: "en_US", marketplace_id: US }] },
    ]);
  });
  it("changes recommended uses and the subject character", () => {
    const item = listing({ recommended_uses_for_product: words("Teacher ID Badge Holder"), subject_character: words("Nurse Rn") });
    const changes = buildChanges(item, { recommended_uses_for_product: ["Dental ID Badge Holder"], subject_character: [] });
    expect(changes.map(({ label, before, after }) => [label, before, after])).toEqual([["Recommended uses", ["Teacher ID Badge Holder"], ["Dental ID Badge Holder"]], ["Subject character", ["Nurse Rn"], []]]);
    expect(buildPatches(item, changes)).toEqual([{ op: "replace", path: "/attributes/recommended_uses_for_product", value: words("Dental ID Badge Holder") }, { op: "delete", path: "/attributes/subject_character", value: [{ language_tag: "en_US", marketplace_id: US }] }]);
  });
  it("adds the condition Amazon needs with a first price, and shows it", () => {
    const item = listing({ condition_type: undefined, purchasable_offer: undefined });
    expect(buildChanges(item, { price: "20" }).map(({ label, after }) => [label, after])).toEqual([["Regular price", 2000], ["Condition", "New"]]);
  });
  it("does not offer what would break variations, FBA stock, or structured details", () => {
    const ids = (item) => readEditableFields(item).map((field) => field.id);
    const child = listing({ parentage_level: [{ value: "child", marketplace_id: US }], variation_theme: [{ name: "MATERIAL" }], color: words("Gold") });
    for (const id of ["color", "style", "material"]) expect(ids(child)).not.toContain(id);
    const parent = ids(listing({ parentage_level: [{ value: "parent", marketplace_id: US }] }));
    for (const id of ["price", "salePrice", "saleStart", "quantity"]) expect(parent).not.toContain(id);
    expect(ids(listing({}, { fulfillmentAvailability: [{ fulfillmentChannelCode: "AMAZON_NA", quantity: 3 }] }))).not.toContain("quantity");
    expect(ids(listing({ theme: [{ value: "School", unit: "x" }] }))).not.toContain("theme");
  });
  it.each([{ saleStart: "2027-02-30" }, { saleEnd: "1/5/2027" }, { salePrice: "0" }, { price: "" }, { price: "abc" }, { price: "0" }, { price: "19.999" }, { price: 20 }, { quantity: "-1" }, { quantity: "1.5" }, { quantity: "" }, { title: "" }, { title: "x".repeat(201) }, { bullets: [] }, { description: " " }, { sku: "B" }, { __proto__: null, constructor: "x" }, []])("rejects %j", (submitted) => {
    expect(() => { if (!buildChanges(listing(), submitted).length) throw Object.assign(new Error("none"), { statusCode: 422 }); }).toThrow();
  });
});

function setup({ item = listing(), confirmer = true, customizationType = null } = {}) {
  const rows = [];
  const find = (id) => rows.find((row) => row.id === id);
  const store = {
    listChanges: async ({ sku }) => structuredClone(rows.filter((row) => row.sku === sku).reverse()),
    listByStatus: async ({ statuses }) => structuredClone(rows.filter((row) => statuses.includes(row.status))),
    getChange: async ({ id }) => structuredClone(find(id)),
    addChange: async ({ userId, ...values }) => { const row = { id: `00000000-0000-4000-8000-00000000000${rows.length}`, revision: 1, status: "ready", createdBy: userId, ...structuredClone(values) }; rows.push(row); return row; },
    reviseChange: async ({ id, revision, changes }) => { Object.assign(find(id), { changes, revision: revision + 1 }); return true; },
    discardChange: async ({ id, issues = [] }) => { if (find(id).status !== "ready") return false; Object.assign(find(id), { status: "discarded", issues }); return true; },
    claimChange: async ({ id, revision, userId }) => { const row = find(id); if (row.status !== "ready" || row.revision !== revision) return false; Object.assign(row, { status: "sending", confirmedBy: userId }); return true; },
    finishChange: async ({ id, ...values }) => { Object.assign(find(id), values); },
    recordCheck: async ({ id, status, issues }) => { Object.assign(find(id), { status, issues }); },
    expireSending: async () => {},
    isConfirmer: async ({ userId }) => userId === "mark" && confirmer,
    listMembers: async () => [{ userId: "mark", email: "m@example.com", canConfirm: true }, { userId: "assistant", email: "a@example.com", canConfirm: false }],
    setConfirmer: vi.fn(async () => {}),
  };
  const client = {
    read: vi.fn(async () => structuredClone(item)),
    previewPatches: vi.fn(async () => ({ status: "VALID", issues: [] })),
    submitPatches: vi.fn(async () => ({ status: "ACCEPTED", submissionId: "s-1", issues: [] })),
  };
  const service = createAmazonListingChangeService({ store, createAmazon: () => client, configured: () => true, getCustomizationType: async () => customizationType, clock: () => new Date("2026-12-24T18:00:00Z") });
  const context = { workspaceId: "w", sku: "A 1/2" };
  return {
    item, rows, store, client, service,
    prepare: (fields, userId = "assistant") => service.prepare({ ...context, userId, fields }),
    confirm: (id, values = {}) => service.confirm({ workspaceId: "w", userId: "mark", id, revision: 1, confirmed: true, ...values }),
    describe: () => service.describe({ ...context, userId: "mark", item }),
  };
}

describe("Amazon listing changes", () => {
  it("prepares without sending, then sends exactly what was confirmed and records it", async () => {
    const { rows, client, item, prepare, confirm, describe: read } = setup();
    const { changeId } = await prepare({ material: ["Acrylic"] });
    expect(client.submitPatches).not.toHaveBeenCalled();
    expect(await confirm(changeId)).toEqual({ changeId, status: "accepted" });
    expect(client.submitPatches).toHaveBeenCalledExactlyOnceWith({ sku: "A 1/2", productType: "BADGE_HOLDER", patches: client.previewPatches.mock.calls[0][0].patches });
    expect(rows[0]).toMatchObject({ createdBy: "assistant", confirmedBy: "mark", submissionId: "s-1" });
    expect((await read()).changes[0]).toMatchObject({ status: "accepted", preparedBy: "a@example.com", confirmedBy: "m@example.com" });
    setAttribute(item, "material", words("Acrylic"));
    expect((await read()).changes[0].status).toBe("applied");
  });
  it("lets only a confirmer send, and only with an explicit Confirm of the reviewed version", async () => {
    const { client, prepare, confirm } = setup();
    const { changeId } = await prepare({ title: "New" });
    await expect(confirm(changeId, { userId: "assistant" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(confirm(changeId, { confirmed: undefined })).rejects.toMatchObject({ statusCode: 400 });
    await expect(confirm(changeId, { revision: 2 })).rejects.toMatchObject({ statusCode: 409 });
    expect(client.submitPatches).not.toHaveBeenCalled();
    await confirm(changeId);
    await expect(confirm(changeId)).rejects.toMatchObject({ statusCode: 409 });
    expect(client.submitPatches).toHaveBeenCalledTimes(1);
  });
  it("asks for a new review when the listing changed on Amazon after the change was prepared", async () => {
    const { item, rows, client, prepare, confirm } = setup();
    const { changeId } = await prepare({ quantity: "40" });
    item.fulfillmentAvailability[0].quantity = 24;
    await expect(confirm(changeId)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("Review it again") });
    expect(rows[0]).toMatchObject({ status: "ready", revision: 2, changes: [{ before: 24, after: 40 }] });
    expect(client.submitPatches).not.toHaveBeenCalled();
    expect(await confirm(changeId, { revision: 2 })).toMatchObject({ status: "accepted" });
  });
  it("drops a change Amazon already has", async () => {
    const { item, rows, prepare, confirm } = setup();
    const { changeId } = await prepare({ title: "New" });
    setAttribute(item, "item_name", words("New"));
    await expect(confirm(changeId)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("already") });
    expect(rows[0].status).toBe("discarded");
  });
  it("checks prices and sales against each other, both when prepared and when confirmed", async () => {
    const { item, client, prepare, confirm } = setup();
    await expect(prepare({ price: "17.99" })).rejects.toThrow("must be lower than the regular price");
    await expect(prepare({ salePrice: "19.99" })).rejects.toThrow("must be lower than the regular price");
    await expect(prepare({ saleEnd: "2026-11-30" })).rejects.toThrow("can't end before it starts");
    await expect(prepare({ saleEnd: "2026-12-23" })).rejects.toThrow("has passed");
    await expect(prepare({ saleEnd: "" })).rejects.toThrow("the day it ends");
    await expect(prepare({ salePrice: "", saleEnd: "2027-01-05" })).rejects.toThrow("clear the sale dates too");
    const { changeId } = await prepare({ price: "2.99", salePrice: "1.99" });
    expect(await confirm(changeId)).toMatchObject({ status: "accepted" });
    const { changeId: next } = await prepare({ saleEnd: "2026-12-24" });
    item.attributes.purchasable_offer[0].our_price[0].schedule[0].value_with_tax = 10;
    await expect(confirm(next)).rejects.toThrow("must be lower than the regular price");
    expect(client.submitPatches).toHaveBeenCalledTimes(1);
    const none = setup({ item: listing({ purchasable_offer: [{ marketplace_id: US, currency: "USD", audience: "ALL", our_price: [{ schedule: [{ value_with_tax: 19.99 }] }] }] }) });
    await expect(none.prepare({ saleEnd: "2027-01-05" })).rejects.toThrow("Enter a sale price");
  });
  it("marks a new sale and a removed sale as applied once Amazon shows them", async () => {
    const { item, prepare, confirm, describe: read } = setup();
    const offer = item.attributes.purchasable_offer[0];
    await confirm((await prepare({ salePrice: "15", saleStart: "2026-12-26", saleEnd: "2027-01-02" })).changeId);
    expect((await read()).changes[0].status).toBe("accepted");
    offer.discounted_price = [{ schedule: [{ value_with_tax: 15, start_at: "2026-12-26T00:00:00Z", end_at: "2027-01-02T00:00:00Z" }] }];
    expect((await read()).changes[0].status).toBe("applied");
    await confirm((await prepare({ salePrice: "" })).changeId);
    delete offer.discounted_price;
    expect((await read()).changes[0].status).toBe("applied");
  });
  it("needs a customization check before a price or quantity offers a listing for sale", async () => {
    const inactive = () => listing({}, { summaries: [{ marketplaceId: US, productType: "BADGE_HOLDER", status: [] }], fulfillmentAvailability: [] });
    const { prepare, confirm, describe: read } = setup({ item: inactive() });
    const { changeId } = await prepare({ quantity: "10" });
    expect((await read()).changes[0].needsCustomizationCheck).toBe(true);
    await expect(confirm(changeId)).rejects.toMatchObject({ statusCode: 422 });
    expect(await confirm(changeId, { customizationReady: true })).toMatchObject({ status: "accepted" });
    const single = setup({ item: inactive() });
    const one = await single.prepare({ quantity: "1" });
    expect((await single.describe()).changes[0]).toMatchObject({ needsCustomizationCheck: false, isFirstUnit: true });
    expect(await single.confirm(one.changeId)).toMatchObject({ status: "accepted" });
    const plain = setup({ item: inactive(), customizationType: "none" });
    expect(await plain.confirm((await plain.prepare({ quantity: "10" })).changeId)).toMatchObject({ status: "accepted" });
  });
  it.each([[1, "2", true], [0, "25", true], [25, "40", false], [25, "0", false], [5, "1", false]])("with %i for sale, a quantity of %s needs the check: %s", async (now, next, expected) => {
    const { prepare, describe: read } = setup({ item: listing({}, { fulfillmentAvailability: [{ fulfillmentChannelCode: "DEFAULT", quantity: now }] }) });
    await prepare({ quantity: next });
    expect((await read()).changes[0]).toMatchObject({ needsCustomizationCheck: expected, isFirstUnit: false });
  });
  it("saves nothing when Amazon refuses the new values, but ignores errors elsewhere on the listing", async () => {
    const { rows, client, prepare } = setup();
    const issue = (name) => ({ code: "1", severity: "ERROR", message: `Bad ${name}.`, attributeNames: [name] });
    client.previewPatches.mockResolvedValueOnce({ status: "INVALID", issues: [issue("material")] });
    await expect(prepare({ material: ["Acrylic"] })).rejects.toMatchObject({ statusCode: 422, message: expect.stringContaining("Bad material.") });
    expect(rows).toHaveLength(0);
    client.previewPatches.mockResolvedValueOnce({ status: "VALID", issues: [issue("main_product_image_locator")] });
    await prepare({ material: ["Acrylic"] });
    expect(rows).toMatchObject([{ status: "ready", issues: [] }]);
  });
  it.each([[Object.assign(new Error("late"), { expose: true, uncertain: true }), "unknown"], [new Error("socket"), "unknown"], [Object.assign(new Error("no"), { expose: true, uncertain: false }), "failed"]])("records a send that fails (%s) as %s", async (error, status) => {
    const { rows, client, prepare, confirm } = setup();
    client.submitPatches.mockRejectedValueOnce(error);
    expect(await confirm((await prepare({ title: "New" })).changeId)).toMatchObject({ status });
    expect(rows[0]).toMatchObject({ status, issues: [{ severity: "ERROR" }] });
    expect(rows[0].issues[0].message).not.toContain("socket");
  });
  it("settles an older change that a later one replaced", async () => {
    const { item, prepare, confirm, describe: read } = setup();
    await confirm((await prepare({ title: "First" })).changeId);
    await confirm((await prepare({ title: "Second" })).changeId);
    setAttribute(item, "item_name", words("Second"));
    expect((await read()).changes.map((change) => change.status)).toEqual(["applied", "applied"]);
  });
  it("lets only a confirmer change permissions, and never remove themselves", async () => {
    const { service, store } = setup();
    await expect(service.setConfirmer({ workspaceId: "w", userId: "assistant", memberId: "assistant", allowed: true })).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.setConfirmer({ workspaceId: "w", userId: "mark", memberId: "mark", allowed: false })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.setConfirmer({ workspaceId: "w", userId: "mark", memberId: "stranger", allowed: true })).rejects.toMatchObject({ statusCode: 400 });
    await service.setConfirmer({ workspaceId: "w", userId: "mark", memberId: "assistant", allowed: true });
    expect(store.setConfirmer).toHaveBeenCalledExactlyOnceWith({ workspaceId: "w", userId: "mark", memberId: "assistant", allowed: true });
  });
});

describe("offering a new listing for sale", () => {
  const created = (values = {}) => { const item = listing({}, { summaries: [{ marketplaceId: US, productType: "BADGE_HOLDER", status: [] }], fulfillmentAvailability: [], ...values }); delete item.attributes.purchasable_offer; delete item.attributes.condition_type; return item; };
  const offer = (context, values = {}) => context.service.prepareOffer({ workspaceId: "w", userId: "assistant", sku: "A 1/2", priceCents: 1999, quantity: 500, ...values });
  const after = (row) => Object.fromEntries(row.changes.map((change) => [change.field, change.after]));

  it("offers 1 unit with a condition, without the tick, and only after Confirm", async () => {
    const context = setup({ item: created() });
    expect(await context.service.getOffer({ workspaceId: "w", userId: "mark", sku: "A 1/2", quantity: 500 })).toMatchObject({ found: true, buyable: false, missing: ["price", "quantity"], step: "first", sendQuantity: 1, needsCustomization: true, change: null, canConfirm: true });
    const prepared = await offer(context);
    expect(context.client.previewPatches.mock.calls[0][0].patches.map((patch) => patch.op)).toEqual(["replace", "replace", "replace", "replace"]);
    expect(after(context.rows[0])).toEqual({ price: 1999, listPrice: 1999, quantity: 1, condition: "New" });
    expect(prepared).toMatchObject({ canConfirm: false, change: { status: "ready", needsCustomizationCheck: false, isFirstUnit: true } });
    expect(context.client.submitPatches).not.toHaveBeenCalled();
    expect(await context.confirm(prepared.change.id)).toMatchObject({ status: "accepted" });
    expect(context.client.submitPatches.mock.calls[0][0].patches.map((patch) => patch.path)).toEqual(expect.arrayContaining(["/attributes/purchasable_offer", "/attributes/list_price", "/attributes/fulfillment_availability", "/attributes/condition_type"]));
    expect(context.client.submitPatches.mock.calls[0][0].patches.map((patch) => patch.op).sort()).toEqual(["merge", "merge", "replace", "replace"]);
    await expect(offer(context)).rejects.toMatchObject({ statusCode: 409 });
  });
  it("leaves a list price Amazon already has alone", async () => {
    const item = created();
    item.attributes.list_price = [{ currency: "USD", value: 15, marketplace_id: US }];
    const context = setup({ item });
    expect(await context.service.getOffer({ workspaceId: "w", userId: "mark", sku: "A 1/2", quantity: 500 })).toMatchObject({ sendsListPrice: false });
    await offer(context);
    expect(after(context.rows[0])).toEqual({ price: 1999, quantity: 1, condition: "New" });
  });
  it("goes on to the full quantity when Amazon never shows the list price", async () => {
    const context = setup({ item: created() });
    const state = () => context.service.getOffer({ workspaceId: "w", userId: "mark", sku: "A 1/2", quantity: 500 });
    expect(await state()).toMatchObject({ sendsListPrice: true });
    await context.confirm((await offer(context)).change.id);
    expect(await state()).toMatchObject({ change: { status: "accepted" } });
    Object.assign(context.item.attributes, listing().attributes);
    context.item.fulfillmentAvailability = [{ fulfillmentChannelCode: "DEFAULT", quantity: 1 }];
    expect(await state()).toMatchObject({ step: "raise", change: { status: "applied" } });
    expect(context.rows[0].status).toBe("accepted");
    expect(await offer(context)).toMatchObject({ step: "raise", change: { status: "ready" } });
  });
  it("reads the sale with the rest of the offer", async () => {
    const read = (item) => setup({ item }).service.getOffer({ workspaceId: "w", userId: "mark", sku: "A 1/2", quantity: 500 });
    expect(await read(listing())).toMatchObject({ priceCents: 1999, sale: { state: "active", priceCents: 1799, startsAt: "2026-12-01", endsAt: "2026-12-31" } });
    expect((await read(created())).sale).toBeNull();
  });
  it("raises the quantity only after the tick, and only while the first unit is all there was", async () => {
    const context = setup({ item: created() });
    const state = (quantity = 500) => context.service.getOffer({ workspaceId: "w", userId: "mark", sku: "A 1/2", quantity });
    const stock = (quantity) => { context.item.fulfillmentAvailability = [{ fulfillmentChannelCode: "DEFAULT", quantity }]; };
    await context.confirm((await offer(context)).change.id);
    Object.assign(context.item.attributes, listing().attributes);
    stock(1);
    expect(await state()).toMatchObject({ step: "raise", sendQuantity: 500, change: { status: "applied" } });
    expect(await state(1)).toMatchObject({ step: null });
    // The unit sold: nothing is refilled, but the raise is still there.
    stock(0);
    expect(await state()).toMatchObject({ step: "raise" });
    const raise = await offer(context);
    expect(after(context.rows[1])).toEqual({ quantity: 500 });
    expect(raise).toMatchObject({ step: "raise", change: { needsCustomizationCheck: true } });
    await expect(context.confirm(raise.change.id)).rejects.toMatchObject({ statusCode: 422 });
    expect(await context.confirm(raise.change.id, { checkedSku: "A 1/2" })).toMatchObject({ status: "accepted" });
    expect(await state()).toMatchObject({ step: null });
    stock(500);
    expect(await state()).toMatchObject({ step: null, change: { status: "applied" } });
    stock(1);
    expect(await state()).toMatchObject({ step: null });
  });
  it("sends the full quantity at once for a product without customization", async () => {
    const context = setup({ item: created(), customizationType: "none" });
    await offer(context);
    expect(after(context.rows[0])).toMatchObject({ quantity: 500 });
  });
  it("leaves a price or quantity Amazon already has alone, including stock set to 0 to stop sales", async () => {
    const priced = setup({ item: listing({}, { fulfillmentAvailability: [] }) });
    await offer(priced);
    expect(after(priced.rows[0])).toEqual({ quantity: 1 });
    const stopped = setup({ item: listing({}, { fulfillmentAvailability: [{ fulfillmentChannelCode: "DEFAULT", quantity: 0 }] }) });
    await expect(offer(stopped)).rejects.toMatchObject({ statusCode: 409 });
    expect(stopped.client.previewPatches).not.toHaveBeenCalled();
  });
  it("treats stock of 0 on a listing that never had a price as not set", async () => {
    const context = setup({ item: created({ fulfillmentAvailability: [{ fulfillmentChannelCode: "DEFAULT", quantity: 0 }] }) });
    await offer(context);
    expect(after(context.rows[0])).toMatchObject({ price: 1999, quantity: 1 });
  });
  it("keeps one waiting change: the same values are reused and other values replace it", async () => {
    const context = setup({ item: created() });
    const first = await offer(context);
    expect((await offer(context)).change.id).toBe(first.change.id);
    const second = await offer(context, { priceCents: 2499 });
    expect(second.change.id).not.toBe(first.change.id);
    expect(context.rows.map((row) => row.status)).toEqual(["discarded", "ready"]);
  });
  it("keeps the waiting change when Amazon refuses the new values", async () => {
    const context = setup({ item: created() });
    await offer(context);
    context.client.previewPatches.mockResolvedValueOnce({ status: "INVALID", issues: [] });
    await expect(offer(context, { priceCents: 1 })).rejects.toMatchObject({ statusCode: 422 });
    expect(context.rows.map((row) => row.status)).toEqual(["ready"]);
  });
  it("says so when Amazon has not made the listing yet", async () => {
    const context = setup();
    context.client.read.mockResolvedValue(null);
    expect(await context.service.getOffer({ workspaceId: "w", userId: "mark", sku: "A 1/2" })).toEqual({ sku: "A 1/2", found: false, checkedAt: "2026-12-24T18:00:00.000Z" });
  });
});

describe("Amazon change requests", () => {
  const call = async (body, changeService, extra = {}) => {
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; } };
    await createListingsHandler({ resolveAuth: async () => ({ workspaceId: "w", userId: "u" }), store: { getDraft: async () => ({ id: "d", revision: 1 }) }, sandboxService: { configured: () => false }, changeService, ...extra })({ method: "POST", body }, res);
    return res;
  };
  it("takes the workspace and person from the sign-in, not the request", async () => {
    const confirm = vi.fn(async () => ({ status: "accepted" }));
    await call({ action: "confirmAmazonChange", id: "c", revision: 1, confirmAmazonChange: true, workspaceId: "other", userId: "other" }, { confirm });
    expect(confirm).toHaveBeenCalledWith({ workspaceId: "w", userId: "u", id: "c", revision: 1, confirmed: true, customizationReady: undefined });
  });
  it("offers for sale only a draft that is on Amazon, with the saved price and quantity", async () => {
    const prepareOffer = vi.fn(async () => ({ sku: "S" }));
    const submittedSku = vi.fn(async () => null);
    const extra = { store: { getDraft: async () => ({ id: "d", revision: 2, basePriceCents: 2100, amazonProductionDetails: {} }) }, productionService: { configured: () => true, submittedSku } };
    const body = { action: "prepareAmazonOffer", id: "d", revision: 2, priceCents: 1, quantity: 1, sku: "OTHER" };
    expect((await call(body, { prepareOffer }, extra)).statusCode).toBe(409);
    submittedSku.mockResolvedValue("S");
    expect((await call({ ...body, revision: 1 }, { prepareOffer }, extra)).statusCode).toBe(409);
    expect(prepareOffer).not.toHaveBeenCalled();
    expect((await call(body, { prepareOffer }, extra)).body).toEqual({ offer: { sku: "S" }, customizationCheck: null });
    expect(prepareOffer).toHaveBeenCalledExactlyOnceWith({ workspaceId: "w", userId: "u", sku: "S", priceCents: 2100, quantity: 500 });
  });
  it("shares one customization tick between Offer for sale and the draft's checklist", async () => {
    const check = { userId: "u", by: "paula@example.com", at: "2026-12-24T18:00:00.000Z" };
    const saved = { customizationCheck: null };
    const store = { getDraft: async () => ({ id: "d", revision: 2, ...saved }), setCustomizationCheck: vi.fn(async ({ checked }) => (checked ? check : null)) };
    const extra = { store, productionService: { configured: () => true, submittedSku: async () => "S" } };
    const service = { requireConfirmer: vi.fn(async () => {}), confirm: vi.fn(async () => ({ status: "accepted" })) };
    const body = { action: "confirmAmazonChange", id: "c", revision: 1, confirmAmazonChange: true, draftId: "d" };
    // Without any tick nothing vouches for the listing.
    await call(body, service, extra);
    expect(service.confirm.mock.lastCall[0]).toMatchObject({ customizationReady: false, checkedSku: null });
    expect(store.setCustomizationCheck).not.toHaveBeenCalled();
    // A tick in the review is saved on the draft, for the signed-in person.
    expect((await call({ ...body, customizationReady: true }, service, extra)).body).toEqual({ status: "accepted", customizationCheck: check });
    expect(store.setCustomizationCheck).toHaveBeenCalledExactlyOnceWith({ workspaceId: "w", id: "d", userId: "u", checked: true, sku: null });
    // A saved tick is enough, and keeps its own date.
    saved.customizationCheck = check;
    await call(body, service, extra);
    expect(service.confirm.mock.lastCall[0]).toMatchObject({ checkedSku: "S" });
    expect(store.setCustomizationCheck).toHaveBeenCalledTimes(1);
    // Someone who can't confirm saves nothing.
    saved.customizationCheck = null;
    service.requireConfirmer.mockRejectedValueOnce(Object.assign(new Error("no"), { statusCode: 403, expose: true }));
    expect((await call({ ...body, customizationReady: true }, service, extra)).statusCode).toBe(403);
    expect(store.setCustomizationCheck).toHaveBeenCalledTimes(1);
  });
  it("saves the checklist tick only for a draft that is on Amazon", async () => {
    const store = { getDraft: async () => ({ id: "d", revision: 2 }), setCustomizationCheck: vi.fn(async () => null) };
    const submittedSku = vi.fn(async () => null);
    const extra = { store, productionService: { configured: () => true, submittedSku } };
    const body = { action: "saveCustomizationCheck", id: "d", checked: false, userId: "other" };
    expect((await call(body, {}, extra)).statusCode).toBe(409);
    submittedSku.mockResolvedValue("S");
    expect((await call(body, {}, extra)).body).toEqual({ customizationCheck: null });
    expect(store.setCustomizationCheck).toHaveBeenCalledExactlyOnceWith({ workspaceId: "w", id: "d", userId: "u", checked: false, sku: null });
  });
  it.each(["submitAmazonProduction", "sendAmazonImages"])("needs the same permission for %s", async (action) => {
    const requireConfirmer = vi.fn(async () => { throw Object.assign(new Error("no"), { statusCode: 403, expose: true }); });
    const productionService = { configured: () => true, run: vi.fn(), runImages: vi.fn() };
    expect((await call({ action, id: "d", revision: 1, confirmProduction: true, confirmImages: true }, { requireConfirmer }, { productionService })).statusCode).toBe(403);
    expect(productionService.run).not.toHaveBeenCalled();
    expect(productionService.runImages).not.toHaveBeenCalled();
  });
});
