import { describe, expect, it, vi } from "vitest";
import { createListingStore } from "../../api/_lib/listing-store.js";
import { buildProductionPayload } from "../../api/_lib/listing-amazon-production.js";
import { readyChecklistMarkup, readyLines, titleWarning } from "../../src/amazon-ready-checklist.js";

const photo = { selected: true, main: true, approved: true };
const draft = (values = {}) => ({ title: "Title", description: "Text", bullets: ["1", "2", "3", "4", "5"], copyApproved: true, images: [photo], customizationCheck: null, ...values });
const offer = (values = {}) => ({ offer: { sku: "S", found: true, checkedAt: "2026-12-24T18:00:00Z", buyable: true, missing: [], problems: [], photos: { count: 1, mainShown: true }, step: null, quantity: 500, needsCustomization: true, change: null, ...values } });
const lines = (values = {}) => { const { before, after } = readyLines({ draft: draft(), details: { issues: [], unknown: "" }, ...values }); return Object.fromEntries([...before, ...after].map((line) => [line.id, line])); };

describe("the go-live checklist", () => {
  it("warns about a title over 75 characters without failing the line", () => {
    expect(titleWarning(`${"a".repeat(74)} `)).toBe("");
    expect(titleWarning("a ".repeat(37) + "b")).toBe("");
    const { copy } = lines({ draft: draft({ title: "a ".repeat(40) + "b" }) });
    expect(copy.status).toBe("done");
    expect(copy.warning).toContain("81 characters, counting spaces");
    expect(copy.warning).toContain("Amazon's limit is 75");
  });
  it("names what is missing before the listing is created", () => {
    const { copy, approved, photos } = lines({ draft: draft({ title: " ", bullets: ["1", "", "3", "4", " "], copyApproved: false, images: [photo, { selected: true, main: false, approved: false }] }) });
    expect(copy).toMatchObject({ status: "missing", reason: "Add a title, 2 more bullets." });
    expect(approved.status).toBe("missing");
    expect(photos).toMatchObject({ status: "missing", reason: "1 selected photo not approved yet." });
    expect(lines({ draft: draft({ images: [] }) }).photos.status).toBe("missing");
  });
  it("counts only a passed validation of the saved draft", () => {
    const passed = { status: "checked", createdAt: "2026-12-24T18:00:00Z" };
    expect(lines().validated.status).toBe("unchecked");
    expect(lines({ validation: passed }).validated.status).toBe("done");
    expect(lines({ validation: passed, dirty: true }).validated.status).toBe("unchecked");
    expect(lines({ validation: { ...passed, status: "invalid" } }).validated.status).toBe("missing");
    expect(lines({ submitted: true }).validated.status).toBe("done");
  });
  it("does not guess about details or Amazon while they are not read", () => {
    expect(lines({ details: { issues: [], unknown: "Not loaded." } }).details).toMatchObject({ status: "unchecked", reason: "Not loaded." });
    const live = ["offer", "live-photos", "stock", "problems", "buyable"];
    for (const state of [{}, { submitted: true }, { submitted: true, offer: { loading: true } }, { submitted: true, offer: { error: "x" } }, { submitted: true, offer: { offer: { found: false } } }]) {
      expect(live.map((id) => lines(state)[id].status)).toEqual(live.map(() => "unchecked"));
    }
  });
  it("shows what Amazon says once the listing exists", () => {
    const state = lines({ submitted: true, draft: draft({ images: [photo, { selected: true, approved: true }] }), offer: offer({ buyable: false, missing: ["price", "quantity"], problems: ["<b>Rejected</b>"] }) });
    expect(state.offer.reason).toBe("Amazon has no price or quantity yet.");
    expect(state["live-photos"].reason).toContain("1 of the 2 photos");
    expect(state.buyable.status).toBe("missing");
    expect(lines({ submitted: true, offer: offer({ photos: { count: 1, mainShown: false } }) })["live-photos"].status).toBe("missing");
    const html = readyChecklistMarkup({ draft: draft(), submitted: true, details: { issues: [] }, offer: offer({ problems: ["<b>Rejected</b>"] }) });
    expect(html).toContain("&lt;b&gt;Rejected");
  });
  it("puts the first unit before the customization, and the full quantity after it", () => {
    const state = (values, current) => lines({ submitted: true, offer: offer(values), draft: draft(current) });
    const fresh = state({ missing: ["price", "quantity"], step: "first", sendQuantity: 1, quantity: null });
    expect(fresh.customization).toMatchObject({ status: "unchecked", canTick: false, reason: expect.stringContaining("Offer 1 unit for sale first.") });
    expect(fresh.stock).toMatchObject({ status: "missing", reason: "Offer 1 unit for sale first." });
    const single = { step: "raise", sendQuantity: 500, quantity: 1 };
    expect(state(single)).toMatchObject({ offer: { status: "done" }, customization: { status: "missing", canTick: true }, stock: { status: "missing", reason: expect.stringContaining("only the first unit") } });
    expect(state(single, { customizationCheck: { by: "", at: "2026-12-24T18:00:00Z" } }).stock).toMatchObject({ status: "missing", reason: "Raise the quantity to 500." });
    expect(state({ quantity: 1, change: { status: "accepted" } }).stock.reason).toContain("does not show it yet");
    expect(state({}).stock).toMatchObject({ status: "done", reason: "Amazon has 500 units." });
    expect(state({ quantity: 0 }).stock.status).toBe("missing");
  });
  it("shows the sale without counting it", () => {
    const sale = (values, more) => lines({ submitted: true, offer: offer({ priceCents: 1999, sale: values && { state: "active", priceCents: 1599, startsAt: "2026-12-27", endsAt: "2027-01-31", ...values }, ...more }) }).sale;
    expect(sale({})).toMatchObject({ status: "done", reason: "$15.99 until January 31, 2027. Regular price $19.99." });
    expect(sale({ endsAt: null })).toMatchObject({ status: "done", reason: "$15.99, with no end date. Regular price $19.99." });
    expect(sale(null)).toMatchObject({ status: "missing", reason: "Amazon has no sale price.", route: "S", fix: "Open the Amazon listing" });
    expect(sale({ state: "scheduled", startsAt: "2027-01-05T08:00:00.000Z" })).toMatchObject({ status: "missing", reason: "The sale at $15.99 starts on January 5, 2027." });
    expect(sale({ state: "ended", endsAt: "2026-12-20" })).toMatchObject({ status: "missing", reason: "The sale at $15.99 ended on December 20, 2026." });
    for (const state of [{}, { submitted: true, offer: { error: "x" } }, { submitted: true, offer: { offer: { found: false } } }]) expect(lines(state).sale.status).toBe("unchecked");
    const order = readyLines({ draft: draft(), details: { issues: [] } }).after.map((line) => line.id);
    expect(order[order.indexOf("stock") + 1]).toBe("sale");
    const html = readyChecklistMarkup({ draft: draft({ customizationCheck: { by: "", at: "2026-12-24T18:00:00Z" } }), submitted: true, details: { issues: [] }, offer: offer({ sale: null }) });
    expect(html).toContain("11 of 11 done");
    expect(html).toContain("On sale on Amazon");
  });
  describe("the ad campaign", () => {
    const row = (values = {}) => ({ productId: "B0A", campaignId: "1", campaignName: "Counselor", pausedBy: null, ...values });
    const live = offer({ asin: "B0A" });
    const ads = (advertised, values = {}) => lines({ submitted: true, offer: live, ads: { advertised }, ...values }).ads;
    it("names the campaigns and what is paused", () => {
      expect(ads([row(), row({ productId: "B0OTHER", campaignName: "Other" })])).toMatchObject({ status: "done", reason: "Counselor: Running.", problems: [] });
      expect(ads([row({ pausedBy: "campaign" })])).toMatchObject({ status: "done", reason: "Counselor: Paused." });
      expect(ads([row({ pausedBy: "adGroup" })]).reason).toContain("Paused (its ad group");
      expect(ads([row({ pausedBy: "product" })]).reason).toContain("Paused (this product");
      expect(ads([row(), row({ campaignId: "2", campaignName: "Gifts", pausedBy: "campaign" })])).toMatchObject({ status: "done", reason: "", problems: ["Counselor: Running", "Gifts: Paused"] });
    });
    it("says not yet only when everything was read", () => {
      expect(ads([]).status).toBe("missing");
      expect(ads([row({ productId: null })]).status).toBe("unchecked");
      for (const state of [undefined, { loading: true }, { error: "Connect Amazon Ads first." }]) expect(lines({ submitted: true, offer: live, ads: state }).ads.status).toBe("unchecked");
      expect(lines({ submitted: true, offer: live, ads: { error: "Connect Amazon Ads first." } }).ads.reason).toContain("Connect Amazon Ads first.");
      for (const state of [{ submitted: false, offer: null }, { offer: { loading: true } }, { offer: { error: "x" } }, { offer: { offer: { found: false } } }, { offer: offer({ asin: null }) }]) expect(ads([], state).status).toBe("unchecked");
      expect(ads([], { submitted: false, offer: null }).reason).toBe("Create the listing first.");
    });
    it("needs one advertised variation and names the others", () => {
      const color = (name, values = {}) => ({ name, submitted: true, offer: offer({ sku: name, asin: `B0${name}` }), draft: draft(), ...values });
      const colors = [color("Pink"), color("Blue"), color("Red", { offer: { error: "x" } }), color("Gold", { submitted: false, offer: undefined })];
      expect(ads([row({ productId: "B0Pink" })], { colors })).toMatchObject({ status: "done", problems: ["Counselor: Running. Includes Pink.", "Not advertised: Blue, Gold.", "Not checked yet: Red."] });
      expect(ads([row({ productId: "B0Pink" }), row({ productId: "B0Blue", pausedBy: "product" })], { colors: colors.slice(0, 2) }).problems).toEqual(["Counselor: Running. Includes Pink.", "Counselor: Paused (this product is paused in the campaign). Includes Blue."]);
      expect(ads([], { colors }).status).toBe("unchecked");
      expect(ads([], { colors: [colors[0], colors[1], colors[3]] }).status).toBe("missing");
      expect(ads([], { colors: [colors[3]] })).toMatchObject({ status: "unchecked", reason: "Create the listing first." });
    });
    it("comes after the sale, is not counted, and always links to Amazon Ads", () => {
      const state = { draft: draft({ customizationCheck: { by: "", at: "2026-12-24T18:00:00Z" } }), submitted: true, details: { issues: [] }, offer: live };
      const order = readyLines(state).after.map((line) => line.id);
      expect(order[order.indexOf("sale") + 1]).toBe("ads");
      for (const advertised of [[], [row({ campaignName: "<b>x</b>" })]]) {
        const html = readyChecklistMarkup({ ...state, ads: { advertised } });
        expect(html).toContain("11 of 11 done");
        expect(html).toContain('href="/amazon-ads"');
        expect(html).not.toContain("<b>x");
      }
    });
  });
  it("needs the customization tick unless the product has no customization", () => {
    expect(lines().customization).toMatchObject({ status: "unchecked", canTick: false });
    for (const customizationType of [undefined, null, "choices", "color_text"]) expect(lines({ submitted: true, customizationType }).customization).toMatchObject({ status: "missing", canTick: true });
    expect(lines({ submitted: true, customizationType: "none" }).customization).toMatchObject({ status: "done" });
    const ticked = lines({ submitted: true, draft: draft({ customizationCheck: { by: "paula@example.com", at: "2026-12-24T18:00:00Z" } }) }).customization;
    expect(ticked.status).toBe("done");
    expect(ticked.reason).toMatch(/Marked done by paula@example.com on December 24/);
  });
});

describe("saving the customization tick", () => {
  const details = { quantity: 5, manufacturer: "T4U" };
  function setup(row = {}, updateResult = { data: { id: "d" } }) {
    const updates = []; const filters = [];
    const current = { id: "d", revision: 3, amazon_production_details: details, ...row };
    const query = (result) => { const chain = { eq: (...args) => { filters.push(args); return chain; }, select: () => chain, order: async () => ({ data: [] }), maybeSingle: async () => result }; return chain; };
    const supabase = {
      from: () => ({ select: () => query({ data: current }), update: (value) => { updates.push(value); return query(updateResult); } }),
      auth: { admin: { getUserById: vi.fn(async () => ({ data: { user: { email: "paula@example.com" } } })) } },
      rpc: vi.fn(async () => ({ data: true })),
    };
    return { store: createListingStore({ supabase, now: () => "2026-12-24T18:00:00.000Z" }), updates, filters, supabase };
  }
  const check = { userId: "u", by: "paula@example.com", at: "2026-12-24T18:00:00.000Z" };
  const save = (store, checked) => store.setCustomizationCheck({ workspaceId: "w", id: "d", userId: "u", checked });

  it("records who and when, beside the other details and without a new revision", async () => {
    const { store, updates, filters } = setup();
    expect(await save(store, true)).toEqual(check);
    expect(updates).toEqual([{ amazon_production_details: { ...details, customizationCheck: check } }]);
    expect(filters).toContainEqual(["workspace_id", "w"]);
    expect(filters).toContainEqual(["revision", 3]);
  });
  it("keeps the first tick, and clears it on request", async () => {
    const { store, updates } = setup({ amazon_production_details: { ...details, customizationCheck: check } });
    expect(await save(store, true)).toEqual(check);
    expect(updates).toEqual([]);
    expect(await save(store, false)).toBeNull();
    expect(updates).toEqual([{ amazon_production_details: details }]);
  });
  it("explains a draft that changed or is busy", async () => {
    await expect(save(setup({}, { data: null }).store, true)).rejects.toMatchObject({ statusCode: 409 });
    await expect(save(setup({}, { data: null, error: { code: "P0001" } }).store, true)).rejects.toMatchObject({ statusCode: 409, expose: true });
    await expect(save(setup().store, "yes")).rejects.toMatchObject({ statusCode: 400 });
  });
  it("survives saving the draft and never reaches Amazon or the validation hash", async () => {
    const { store, supabase } = setup({ amazon_production_details: { ...details, customizationCheck: check } });
    const loaded = await store.getDraft({ workspaceId: "w", id: "d" });
    expect(loaded.customizationCheck).toEqual(check);
    expect(loaded.amazonProductionDetails).toEqual(details);
    await store.updateDraft({ workspaceId: "w", id: "d", revision: 3, changes: { title: "New" } });
    expect(supabase.rpc.mock.calls[0][1].p_amazon_production_details).toEqual({ ...details, customizationCheck: check });
    expect(buildProductionPayload(loaded).hash).toBe(buildProductionPayload({ ...loaded, customizationCheck: null }).hash);
  });
});
