import { describe, expect, it, vi } from "vitest";
import { colorProblems, hasTooManyPhotos, photosFor, suggestSku } from "../../src/amazon-colors.js";
import { readyLines, variationTitleWarning } from "../../src/amazon-ready-checklist.js";
import { createListingAmazonProductionService } from "../../api/_lib/listing-amazon-production.js";
import { applyListingChanges, createListingStore, normalizeListingChanges } from "../../api/_lib/listing-store.js";
import { createListingImportService, readListingOptions } from "../../api/_lib/listing-import-service.js";
import { createListingsHandler } from "../../api/_lib/listing-handler.js";
import { buildCatalogRows } from "../../api/_lib/listing-catalog.js";
import { definitionsFor, nameTagSchema } from "../helpers/amazon-schema.js";

const REEL = { packageLengthInches: 2, packageWidthInches: 3, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "Thankful For You", partNumber: "TFY-010", specialFeature: "Retractable", closureType: "Clip", quantity: 500 };
const photo = (id, values = {}) => ({ id, url: `https://images.example.com/${id}.jpg`, selected: true, main: false, approved: true, ...values });
const color = (name, imageId, values = {}) => ({ name, sku: `1-${name.toUpperCase()}`, imageId, priceCents: null, quantity: null, ...values });
const colors = (values = {}) => ({ parentSku: "1-PARENT", items: [color("Silver", "s"), color("Gold", "g")], ...values });
const draft = (values = {}, group = colors()) => ({ id: "d", etsyListingId: "1", revision: 4, title: "Cow reel", description: "Description", bullets: ["a", "b", "c", "d", "e"], copyApproved: true, basePriceCents: 1999, colorChecks: {}, customizationCheck: null, images: [photo("s", { main: true }), photo("g"), photo("chart"), photo("unused", { selected: false, approved: false })], amazonProductionDetails: { ...REEL, colors: group }, ...values });

const attribute = (properties) => ({ type: "array", items: { type: "object", properties } });
const marketplace_id = { type: "string" };
function reelDefinitions({ themes = ["COLOR", "SIZE"], without = [] } = {}) {
  const names = ["item_name", "product_description", "bullet_point", "brand", "supplier_declared_has_product_identifier_exemption", "main_product_image_locator", "other_product_image_locator_1", "country_of_origin", "batteries_required", "supplier_declared_dg_hz_regulation", "item_package_dimensions", "item_package_weight", "manufacturer", "part_number", "special_feature", "closure", "color"];
  const properties = { ...Object.fromEntries(names.map((name) => [name, attribute({ marketplace_id })])), parentage_level: attribute({ value: {}, marketplace_id }), child_parent_sku_relationship: attribute({ parent_sku: {}, marketplace_id }), variation_theme: attribute({ name: { enum: themes } }) };
  for (const name of without) delete properties[name];
  return definitionsFor({ $defs: {}, type: "object", required: [], properties }, "BADGE_HOLDER");
}
/** An attempt log that behaves like the database, without its rules. */
function setup(client = {}, definitions = reelDefinitions()) {
  const log = []; let clock = Date.parse("2026-12-26T12:00:00Z");
  const isSent = (row) => row.action === "submit" && ["accepted", "unknown"].includes(row.status);
  const attempts = {
    log,
    submittedSku: vi.fn(async () => log.filter(isSent).at(-1)?.sku || null),
    sent: vi.fn(async () => log.filter(isSent).map(({ sku, role }) => ({ sku, role }))),
    list: vi.fn(async () => [...log].reverse()),
    claim: vi.fn(async ({ action, sku, role = null, revision, hash }) => { log.push({ id: log.length, action, sku, role, revision, hash, status: "running", issues: [], createdAt: new Date(clock += 60_000).toISOString() }); return { id: log.length - 1 }; }),
    finish: vi.fn(async ({ id, status, issues }) => { Object.assign(log[id], { status, issues }); }),
  };
  const amazon = { definitions: vi.fn(async () => definitions), get: vi.fn(async () => null), preview: vi.fn(async () => ({ status: "VALID", issues: [] })), submit: vi.fn(async () => ({ status: "ACCEPTED", issues: [] })), ...client };
  const imageDelivery = { configured: () => true, prepare: vi.fn(async ({ draft: staged }) => staged) };
  const service = createListingAmazonProductionService({ attempts, client: amazon, configured: () => true, sellerId: () => "seller", imageDelivery, getEtsySkus: async () => [] });
  const run = (action, sku, current = draft()) => service.run({ workspaceId: "w", draft: current, action, sku, confirmed: true });
  return { service, attempts, amazon, run, later: (minutes) => { clock += minutes * 60_000; } };
}

describe("a draft's colors", () => {
  it("suggests a SKU Amazon accepts from the color", () => {
    expect(suggestSku("4648908624", "Mirror Rose Gold")).toBe("4648908624-MIRROR-ROSE-GOLD");
    expect(suggestSku("4648908624", "")).toBe("");
    expect(suggestSku("A B/C", "Café & Crème, extra long name that never seems to end")).toMatch(/^[A-Za-z0-9._-]{1,40}$/);
  });
  it("gives each listing its own main photo and the shared ones, never another color's", () => {
    expect(photosFor(draft(), "g").map((image) => image.id)).toEqual(["g", "chart"]);
    const shared = Array.from({ length: 8 }, (_, index) => photo(`x${index}`));
    expect(hasTooManyPhotos(draft({ images: [photo("s", { main: true }), photo("g"), ...shared] }))).toBe(false);
    expect(hasTooManyPhotos(draft({ images: [photo("s", { main: true }), photo("g"), photo("x"), ...shared] }))).toBe(true);
  });
  it("names what is missing or repeated", () => {
    expect(colorProblems(draft())).toEqual([]);
    const messages = (items) => colorProblems(draft({}, colors({ items }))).map((problem) => problem.message).join(" ");
    expect(messages([color("Silver", "s")])).toMatch(/at least two/);
    expect(messages([color("Silver", "s"), color("silver", "s", { sku: "1-silver" })])).toMatch(/listed twice.*same SKU.*same main photo/);
    expect(messages([color("Silver", null), color("Gold", "unused", { sku: "has space", priceCents: "abc", quantity: 0 })])).toMatch(/Silver: choose its main photo.*Gold: enter a SKU.*include and approve.*valid price.*whole number/);
    expect(messages([color("Silver", "s", { sku: "1-PARENT" }), color("Gold", "g")])).toMatch(/same SKU/);
  });
});

describe("creating a color group", () => {
  it("sends the main entry without price, stock, or package, and each color linked to it", async () => {
    const { run, amazon } = setup();
    for (const sku of ["1-PARENT", "1-GOLD"]) await run("validate", sku);
    const [parent, gold] = amazon.preview.mock.calls.map(([call]) => call);
    expect(parent.sku).toBe("1-PARENT");
    expect(parent.payload.attributes).toMatchObject({ parentage_level: [{ value: "parent", marketplace_id: "ATVPDKIKX0DER" }], variation_theme: [{ name: "COLOR" }], child_parent_sku_relationship: [{ child_relationship_type: "variation", marketplace_id: "ATVPDKIKX0DER" }] });
    for (const name of ["color", "item_package_dimensions", "item_package_weight", "batteries_required"]) expect(parent.payload.attributes).not.toHaveProperty(name);
    expect(gold).toMatchObject({ sku: "1-GOLD", payload: { requirements: "LISTING_PRODUCT_ONLY", attributes: { parentage_level: [{ value: "child" }], color: [{ value: "Gold" }], child_parent_sku_relationship: [{ child_relationship_type: "variation", parent_sku: "1-PARENT" }] } } });
    expect(gold.payload.attributes.variation_theme).toEqual([{ name: "COLOR" }]);
    expect(gold.payload.attributes.main_product_image_locator[0].media_location).toContain("/g.jpg");
    expect(gold.payload.attributes.other_product_image_locator_1[0].media_location).toContain("/chart.jpg");
    expect(JSON.stringify([parent, gold])).not.toMatch(/purchasable_offer|fulfillment/);
  });
  it("uses the product type's own name for the color theme, and refuses types without one", async () => {
    const own = setup({}, reelDefinitions({ themes: ["SIZE", "COLOR_NAME"] })); await own.run("validate", "1-GOLD");
    expect(own.amazon.preview.mock.calls[0][0].payload.attributes.variation_theme).toEqual([{ name: "COLOR_NAME" }]);
    for (const definitions of [reelDefinitions({ themes: ["SIZE"] }), reelDefinitions({ without: ["variation_theme"] })]) {
      const none = setup({}, definitions); await none.run("validate", "1-GOLD");
      expect(none.amazon.preview).not.toHaveBeenCalled();
      expect(none.attempts.log[0]).toMatchObject({ status: "failed", issues: [{ message: expect.stringMatching(/does not offer color variations/) }] });
    }
  });
  it("shows each entry's own result, and only for the saved revision", async () => {
    const { run, service } = setup({ preview: vi.fn(async ({ sku }) => (sku === "1-GOLD" ? { status: "INVALID", issues: [{ code: "1", severity: "ERROR", message: "Bad photo", attributeNames: ["main_product_image_locator"] }] } : { status: "VALID", issues: [] })) });
    await run("validate", "1-SILVER"); const { group } = await run("validate", "1-GOLD");
    expect(group.entries.map(({ name, checked, canSend, sent }) => [name, checked, canSend, sent])).toEqual([["Main entry", false, true, false], ["Silver", true, true, false], ["Gold", false, true, false]]);
    expect(group.entries[2].answer).toMatchObject({ status: "invalid", issues: [{ message: "Bad photo" }] });
    expect((await service.describe({ workspaceId: "w", draft: draft({ revision: 5 }) })).group.entries[1].checked).toBe(false);
  });
  it("puts off the link check while the main entry does not exist, but no other problem", async () => {
    const link = { code: "2", severity: "ERROR", message: "Parent not found.", attributeNames: ["child_parent_sku_relationship"] };
    const other = { code: "3", severity: "ERROR", message: "Color missing.", attributeNames: ["color"] };
    const answer = vi.fn(async () => ({ status: "INVALID", issues: [link] }));
    const { run, attempts } = setup({ preview: answer });
    expect((await run("validate", "1-GOLD")).group.entries[2].checked).toBe(true);
    expect(attempts.log[0].issues[0]).toMatchObject({ severity: "WARNING", message: expect.stringContaining("checks this again") });
    answer.mockResolvedValue({ status: "INVALID", issues: [link, other] });
    expect((await run("validate", "1-GOLD")).group.entries[2].checked).toBe(false);
    await run("submit", "1-PARENT"); answer.mockResolvedValue({ status: "INVALID", issues: [link] });
    expect((await run("validate", "1-GOLD")).group.entries[2].checked).toBe(false);
  });
  it("never sends a SKU Amazon already has", async () => {
    const { run, amazon, attempts } = setup({ get: vi.fn(async () => ({ summaries: [] })) });
    for (const action of ["validate", "submit"]) await run(action, "1-GOLD");
    expect(amazon.preview).not.toHaveBeenCalled(); expect(amazon.submit).not.toHaveBeenCalled();
    expect(attempts.log.map((row) => row.issues[0].message).join(" ")).toMatch(/already exists on Amazon.*Choose another SKU/);
  });
  it("tells sent from on Amazon, and lets a lost color be sent again after a while", async () => {
    const { run, later, attempts, amazon } = setup();
    await run("submit", "1-PARENT"); await run("submit", "1-GOLD");
    expect(attempts.claim.mock.calls.map(([claim]) => claim.role)).toEqual(["parent", "color"]);
    let gold = (await run("reconcile", "1-GOLD")).group.entries[2];
    expect(gold).toMatchObject({ sent: true, onAmazon: false, canSend: false });
    later(40); gold = (await run("reconcile", "1-GOLD")).group.entries[2];
    expect(gold).toMatchObject({ sent: true, onAmazon: false, canSend: true });
    amazon.get.mockResolvedValue({ summaries: [{ marketplaceId: "ATVPDKIKX0DER", status: [] }] });
    gold = (await run("reconcile", "1-GOLD")).group.entries[2];
    expect(gold).toMatchObject({ onAmazon: true, canSend: false });
    await expect(run("reconcile", "1-SILVER")).rejects.toThrow(/has not been sent/);
  });
  it("refuses a color that is not on the draft, or not finished, without contacting Amazon", async () => {
    const { run, amazon, attempts } = setup();
    await expect(run("validate", "OTHER")).rejects.toThrow(/not on this draft/);
    await expect(run("validate", "1-GOLD", draft({}, colors({ items: [color("Silver", "s"), color("Gold", null)] })))).rejects.toThrow(/Gold: choose its main photo/);
    expect(attempts.claim).not.toHaveBeenCalled(); expect(amazon.definitions).not.toHaveBeenCalled();
  });
  it("replaces the photos of one color", async () => {
    const live = { sku: "1-GOLD", summaries: [{ marketplaceId: "ATVPDKIKX0DER", productType: "BADGE_HOLDER", status: [] }], attributes: {}, issues: [] };
    const { service, run, amazon } = setup({ read: vi.fn(async () => live), previewImages: vi.fn(async () => ({ status: "VALID", issues: [] })) });
    await expect(service.runImages({ workspaceId: "w", draft: draft(), action: "validate_images", sku: "1-GOLD" })).rejects.toThrow(/not been sent/);
    await run("submit", "1-GOLD");
    await service.runImages({ workspaceId: "w", draft: draft(), action: "validate_images", sku: "1-GOLD" });
    expect(amazon.previewImages.mock.calls[0][0]).toMatchObject({ sku: "1-GOLD", images: [expect.stringContaining("/g.jpg"), expect.stringContaining("/chart.jpg")] });
  });
  it("does not ask for the color again among a type's required fields", async () => {
    const { service } = setup({}, definitionsFor(nameTagSchema({ required: ["color"] })));
    const attributes = async (current) => (await service.describeProductType({ workspaceId: "w", draft: current, productType: "NAME_TAG" })).fields.map((field) => field.attribute);
    expect(await attributes(draft({ amazonProductionDetails: REEL }))).toContain("color");
    expect(await attributes(draft())).not.toContain("color");
    expect(await attributes(draft())).toContain("material");
  });
});

describe("a variation's own title", () => {
  const COW = ["Silver", "Rose Gold", "Gold", "Pink"].map((name) => [name, `Cow Skeleton Badge Reel, Mirror ${name} ID Holder, Vet Tech or X-Ray Tech`]);
  const cow = () => draft({ title: "Cow Skeleton Badge Reel", images: COW.map(([name], index) => photo(name, { main: !index })) }, { parentSku: "1-PARENT", items: COW.map(([name, title]) => color(name, name, { sku: `1-${name.replace(" ", "-").toUpperCase()}`, title })) });
  const titleOf = ([{ payload }]) => payload.attributes.item_name[0].value;
  it("is what Amazon checks and what is created, while the main entry keeps the draft's", async () => {
    const { run, amazon } = setup(); const current = cow();
    const skus = ["1-PARENT", ...current.amazonProductionDetails.colors.items.map((item) => item.sku)];
    for (const sku of skus) await run("validate", sku, current);
    for (const sku of skus) await run("submit", sku, current);
    const expected = ["Cow Skeleton Badge Reel", ...COW.map(([, title]) => title)];
    expect(amazon.preview.mock.calls.map(titleOf)).toEqual(expected);
    expect(amazon.submit.mock.calls.map(titleOf)).toEqual(expected);
  });
  it("changes nothing that is sent when it is empty", async () => {
    const sent = async (items) => { const { run, amazon, attempts } = setup(); for (const sku of ["1-PARENT", "1-SILVER", "1-GOLD"]) await run("submit", sku, draft({}, colors({ items }))); return { calls: amazon.submit.mock.calls, hashes: attempts.log.map((row) => row.hash) }; };
    const without = await sent(colors().items);
    expect(without.calls.map(titleOf)).toEqual(["Cow reel", "Cow reel", "Cow reel"]);
    expect(await sent(colors().items.map((item) => ({ ...item, title: "" })))).toEqual(without);
    const [silver, gold] = colors().items; const mixed = await sent([silver, { ...gold, title: "Gold cow reel" }]);
    expect(mixed.calls.map(titleOf)).toEqual(["Cow reel", "Cow reel", "Gold cow reel"]);
    expect(mixed.calls.slice(0, 2)).toEqual(without.calls.slice(0, 2));
  });
  it("is warned about above 75 characters, by name, unless it was already sent", () => {
    expect(Math.max(...COW.map(([, title]) => title.length))).toBe(75);
    expect(variationTitleWarning(cow().amazonProductionDetails.colors)).toBe("");
    const long = colors({ items: [color("Silver", "s", { title: "x".repeat(76) }), color("Gold", "g", { title: "y".repeat(80) })] });
    expect(variationTitleWarning(long)).toMatch(/Silver \(76\), Gold \(80\).*75 characters/);
    expect(variationTitleWarning(long, new Set(["1-SILVER"]))).not.toMatch(/Silver/);
    const line = readyLines({ draft: draft({}, long), details: { issues: [] }, colors: [{ name: "Silver" }, { name: "Gold" }].map((entry) => ({ ...entry, draft: draft() })), colorWarning: variationTitleWarning(long) }).before.find((entry) => entry.id === "colors");
    expect(line).toMatchObject({ status: "done", warning: expect.stringContaining("Gold (80)") });
  });
  it("needs the copy approved again when it changes, but not when other things do", () => {
    const titled = colors({ items: [color("Silver", "s", { title: "A" }), color("Gold", "g", { title: "B" })] });
    const approved = (items, before = titled) => applyListingChanges(draft({}, before), { copyApproved: true, amazonProductionDetails: { ...REEL, colors: { ...titled, items } } }).copyApproved;
    const [silver, gold] = titled.items;
    for (const items of [[silver, { ...gold, title: "C" }], [silver, color("Gold", "g")], [silver, gold, color("Pink", "p", { title: "D" })]]) expect(approved(items)).toBe(false);
    for (const items of [[gold], [gold, silver], [{ ...silver, sku: "NEW", priceCents: 5 }, gold], [silver, gold, color("Pink", "p")]]) expect(approved(items)).toBe(true);
    expect(approved(colors().items.map((item) => ({ ...item, title: "" })), colors())).toBe(true);
    const unnamed = [color("A", "a", { sku: "", title: "A" }), color("B", "b", { sku: "", title: "B" })];
    expect(approved([unnamed[0], { ...unnamed[1], title: "A" }], colors({ items: unnamed }))).toBe(false);
  });
});

describe("saving colors", () => {
  const change = (group) => normalizeListingChanges({ amazonProductionDetails: { ...REEL, colors: group } }).amazonProductionDetails.colors;
  it("keeps unfinished colors and refuses broken values", () => {
    expect(change(colors({ parentSku: "", items: [color("", null, { sku: "" })] }))).toEqual({ parentSku: "", items: [{ name: "", sku: "", imageId: null, priceCents: null, quantity: null }] });
    for (const items of [[color("A", "a", { priceCents: "abc" })], [color("A", "a", { quantity: -1 })], Array.from({ length: 21 }, () => color("A", "a"))]) expect(() => change(colors({ items }))).toThrow();
    expect(change(colors({ items: [color("A", "a", { title: "  Own title " }), color("B", "b", { title: " " })] })).items.map((item) => item.title)).toEqual(["Own title", undefined]);
    expect(() => change(colors({ items: [color("A", "a", { title: "x".repeat(201) })] }))).toThrow(/title/);
    expect(applyListingChanges(draft(), { amazonProductionDetails: REEL }).copyApproved).toBe(true);
  });
  it("keeps what was sent: no renaming, retitling, removing, or switching the mode", async () => {
    const row = { id: "d", workspace_id: "w", revision: 4, title: "T", bullets_json: ["", "", "", "", ""], amazon_production_details: { ...REEL, colors: colors(), colorChecks: { "1-GOLD": { by: "p", at: "t" } } } };
    const rpc = vi.fn(async () => ({ data: true }));
    const query = (data) => { const chain = { select: () => chain, eq: () => chain, order: async () => ({ data: [] }), maybeSingle: async () => ({ data }) }; return chain; };
    const store = createListingStore({ supabase: { from: () => query(row), rpc } });
    const save = (group, sent) => store.updateDraft({ workspaceId: "w", id: "d", revision: 4, changes: { amazonProductionDetails: { ...REEL, ...(group ? { colors: group } : {}) } }, sentEntries: async () => sent });
    const sent = [{ sku: "1-PARENT", role: "parent" }, { sku: "1-GOLD", role: "color" }];
    for (const group of [null, colors({ parentSku: "NEW" }), colors({ items: [color("Silver", "s")] }), colors({ items: [color("Silver", "s"), color("Golden", "g", { sku: "1-GOLD" })] }), colors({ items: [color("Silver", "s"), color("Gold", "g", { title: "New" })] })]) await expect(save(group, sent)).rejects.toMatchObject({ statusCode: 409 });
    await expect(save(colors({ items: [] }), [{ sku: "1", role: null }])).rejects.toThrow(/by itself/);
    expect(rpc).not.toHaveBeenCalled();
    await save(colors({ items: [color("Gold", "s", { priceCents: 2500 }), color("Pink", "g")] }), sent);
    expect(rpc.mock.calls[0][1].p_amazon_production_details.colorChecks).toEqual({ "1-GOLD": { by: "p", at: "t" } });
  });
});

describe("Etsy options", () => {
  const product = (values, sku) => ({ sku, property_values: Object.entries(values).map(([property_name, value]) => ({ property_name, values: [value] })) });
  it("lists each option once and keeps only SKUs that belong to one value", () => {
    expect(readListingOptions([product({ Color: "Silver", Reel: "Clip" }, "S"), product({ Color: "Silver", Reel: "Topper" }, "S"), product({ Color: "Gold", Reel: "Clip" }, "")])).toEqual([
      { name: "Color", values: [{ name: "Silver", sku: "S" }, { name: "Gold", sku: "" }] }, { name: "Reel", values: [{ name: "Clip", sku: "" }, { name: "Topper", sku: "S" }] }]);
    expect(readListingOptions([product({ Color: "A" }, "X"), product({ Color: "B" }, "X")])[0].values.map((value) => value.sku)).toEqual(["", ""]);
    expect(readListingOptions([{ sku: "X" }])).toEqual([]);
  });
  it("does not mark the Etsy connection as broken when Etsy refuses", async () => {
    const markReconnect = vi.fn(); const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const service = createListingImportService({ getConnection: async () => ({ status: "connected", accessToken: "t", accessTokenExpiresAt: "2099-01-01" }), createClient: () => ({ getListingInventory: async () => { throw Object.assign(new Error("secret"), { code: "reauthorize" }); } }), markReconnect });
    await expect(service.readOptions({ workspaceId: "w", etsyListingId: "1" })).rejects.toThrow(/type the variations/);
    expect(markReconnect).not.toHaveBeenCalled(); log.mockRestore();
  });
});

describe("selling the colors", () => {
  function call(body, { current = draft({ colorChecks: { "1-GOLD": { by: "p", at: "t" } } }, colors({ items: [color("Silver", "s"), color("Gold", "g", { priceCents: 2500, quantity: 20 })] })), sent = [{ sku: "1-GOLD", role: "color" }] } = {}) {
    const changes = { prepareOffer: vi.fn(async () => ({})), confirm: vi.fn(async () => ({ status: "accepted" })), requireConfirmer: vi.fn() };
    const store = { getDraft: async () => current, setCustomizationCheck: vi.fn(async () => ({ by: "u" })) };
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; } };
    const handler = createListingsHandler({ resolveAuth: async () => ({ workspaceId: "w", userId: "u" }), store, changeService: changes, getCapabilities: () => ({}), importer: {}, productionService: { configured: () => true, sentEntries: async () => sent, submittedSku: async () => "1-PARENT", describe: vi.fn() } });
    return handler({ method: "POST", body }, res).then(() => ({ res, changes, store }));
  }
  it("offers a color at its own price and quantity, or the draft's", async () => {
    let { changes } = await call({ action: "prepareAmazonOffer", id: "d", revision: 4, sku: "1-GOLD" });
    expect(changes.prepareOffer).toHaveBeenCalledWith(expect.objectContaining({ sku: "1-GOLD", priceCents: 2500, quantity: 20 }));
    ({ changes } = await call({ action: "prepareAmazonOffer", id: "d", revision: 4, sku: "1-SILVER" }, { sent: [{ sku: "1-SILVER", role: "color" }] }));
    expect(changes.prepareOffer).toHaveBeenCalledWith(expect.objectContaining({ priceCents: 1999, quantity: 500 }));
  });
  it("never offers the main entry or a color that was not sent", async () => {
    for (const sku of ["1-PARENT", "1-SILVER", undefined]) expect((await call({ action: "prepareAmazonOffer", id: "d", revision: 4, sku })).res.statusCode).toBe(409);
  });
  it("keeps one customization tick per color", async () => {
    const { store } = await call({ action: "saveCustomizationCheck", id: "d", sku: "1-GOLD", checked: true });
    expect(store.setCustomizationCheck).toHaveBeenCalledWith(expect.objectContaining({ sku: "1-GOLD", checked: true }));
    const { changes } = await call({ action: "confirmAmazonChange", id: "c", revision: 1, confirmAmazonChange: true, draftId: "d", sku: "1-GOLD" });
    expect(changes.confirm).toHaveBeenCalledWith(expect.objectContaining({ checkedSku: "1-GOLD" }));
  });
  it("links the main entry and every color to the draft's Etsy listing", () => {
    const amazonListings = ["1-PARENT", "1-GOLD"].map((sku) => ({ sku, title: sku, issues: [], buyable: false }));
    const rows = buildCatalogRows({ etsyListings: [{ listingId: "1", title: "Cow", skus: [], etsySkus: [] }], amazonListings, drafts: [{ id: "d", etsyListingId: "1", title: "Cow", amazonSkus: ["1-PARENT", "1-GOLD"], submitted: true }] });
    expect(rows.map((row) => [row.amazon.sku, row.etsy.listingId, row.draft.id])).toEqual([["1-GOLD", "1", "d"], ["1-PARENT", "1", "d"]]);
  });
  it("calls a step done only when every color is", () => {
    const offer = (values) => ({ offer: { found: true, missing: [], step: null, problems: [], buyable: true, quantity: 500, photos: { count: 2, mainShown: true }, ...values } });
    const entry = (name, state, submitted = true) => ({ name, submitted, offer: state, draft: { ...draft(), images: photosFor(draft(), "g"), customizationCheck: { by: "", at: "2026-12-26T12:00:00Z" } } });
    const lines = (list) => Object.fromEntries(readyLines({ draft: draft(), submitted: true, details: { issues: [] }, colors: list }).after.map((line) => [line.id, line]));
    expect(Object.values(lines([entry("Silver", offer()), entry("Gold", offer())])).map((line) => line.status)).toEqual(["done", "done", "done", "done", "missing", "unchecked", "done", "done"]);
    const mixed = lines([entry("Silver", offer()), entry("Gold", offer({ buyable: false, problems: ["Photo rejected."] }))]);
    expect(mixed.problems).toMatchObject({ status: "missing", problems: ["Gold: Photo rejected."] });
    expect(mixed.offer.status).toBe("done");
    const sale = (priceCents) => offer({ sku: `S-${priceCents}`, priceCents: 1999, sale: priceCents && { state: "active", priceCents, startsAt: null, endsAt: "2027-01-31" } });
    expect(lines([entry("Silver", sale(1599)), entry("Gold", sale(1599))]).sale).toMatchObject({ status: "done", reason: "Every variation: $15.99 until January 31, 2027. Regular price $19.99.", problems: [], fix: "" });
    expect(lines([entry("Silver", sale(1599)), entry("Gold", sale(1499))]).sale).toMatchObject({ status: "done", problems: [expect.stringContaining("Silver: $15.99"), expect.stringContaining("Gold: $14.99")] });
    expect(lines([entry("Silver", sale(1599)), entry("Gold", sale(null))]).sale).toMatchObject({ status: "missing", problems: ["Gold: Amazon has no sale price."], route: "S-null", fix: "Open the Amazon listing of Gold" });
    expect(lines([entry("Silver", sale(1599)), entry("Gold", undefined, false)]).sale).toMatchObject({ status: "unchecked", problems: ["Gold: Create the listing first."] });
    expect(lines([entry("Silver", offer()), entry("Gold", undefined, false)]).offer).toMatchObject({ status: "unchecked", problems: ["Gold: Create the listing first."] });
  });
});
