import { describe, expect, it, vi } from "vitest";
import { createEtsyClient, EtsyWriteError } from "../../api/_lib/etsy-client.js";
import { createEtsyListingChangeService } from "../../api/_lib/etsy-listing-changes.js";
import { buildChanges, isApplied, readEditableFields } from "../../api/_lib/etsy-listing-fields.js";
import { createListingsHandler } from "../../api/_lib/listing-handler.js";

const ID = "11111111-1111-4111-8111-111111111111";
const listing = (values = {}) => ({ listing_id: 42, shop_id: 9, state: "active", title: "Nurse&#39;s Badge Reel", description: "Line one\r\nLine two  \n", tags: ["badge reel", "nurse gift"], price: { amount: 1999, divisor: 100 }, quantity: 5, skus: [], ...values });

describe("Etsy listing fields", () => {
  it("shows text as people wrote it and keeps only real differences", () => {
    expect(readEditableFields(listing()).map((field) => field.value)).toEqual(["Nurse's Badge Reel", "Line one\nLine two", ["badge reel", "nurse gift"]]);
    expect(buildChanges(listing(), { title: " Nurse's  Badge Reel ", description: "Line one\nLine two", tags: ["Nurse Gift", "badge reel"] })).toEqual([]);
    expect(buildChanges(listing(), { title: "RN Badge Reel", tags: ["badge reel", "Badge Reel", " rn  gift "] })).toMatchObject([
      { field: "title", before: "Nurse's Badge Reel", after: "RN Badge Reel" }, { field: "tags", before: ["badge reel", "nurse gift"], after: ["badge reel", "rn gift"] },
    ]);
  });
  it.each([
    [{ title: "" }, "can't be empty"], [{ title: "a".repeat(141) }, "141 characters"], [{ title: "Reel & Clip & Pin" }, "allows & only once"], [{ title: "Reel 🎁" }, "does not allow 🎁"], [{ title: "Cost $5" }, "does not allow $"],
    [{ description: "  " }, "can't be empty"], [{ tags: [] }, "at least one tag"], [{ tags: ["a, b"] }, "does not allow ,"], [{ tags: ["a tag that is far too long"] }, "at most 20"],
    [{ tags: Array.from({ length: 14 }, (_, index) => `tag ${index}`) }, "This has 14"], [{ price: "5" }, "can't be changed here"],
  ])("refuses %j", (fields, message) => { expect(() => buildChanges(listing(), fields)).toThrow(message); });
  it("recognizes a value Etsy sends back encoded", () => {
    expect(isApplied(listing({ title: "Doctor&#39;s &amp; Nurse&#39;s Reel" }), { field: "title", after: "Doctor's & Nurse's Reel" })).toBe(true);
  });
});

describe("Etsy client updates", () => {
  const client = (fetchImpl) => createEtsyClient({ fetchImpl, getAccessToken: async () => "t", env: { ETSY_API_KEY_KEYSTRING: "k", ETSY_API_SHARED_SECRET: "s" } });
  const send = (fetchImpl) => client(fetchImpl).updateListing({ shopId: "9", listingId: "42", values: { title: "A & B", tags: ["x", "y z"] } });
  const answer = (status, body) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
  it("sends only the given values, once", async () => {
    const fetchImpl = answer(200, listing());
    await send(fetchImpl);
    const [url, request] = fetchImpl.mock.calls[0];
    expect([url, request.method]).toEqual(["https://openapi.etsy.com/v3/application/shops/9/listings/42", "PATCH"]);
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({ title: "A & B", tags: "x,y z" });
  });
  it.each([[400, "refused", false], [403, "reauthorize", false], [429, "rate_limited", false], [500, "temporary", true]])("never repeats a send that ended with %i", async (status, code, uncertain) => {
    const fetchImpl = answer(status, { error: "Bad title" });
    await expect(send(fetchImpl)).rejects.toMatchObject({ code, uncertain, reason: "Bad title" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it("calls a lost answer uncertain", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("socket"); });
    await expect(send(fetchImpl)).rejects.toMatchObject({ uncertain: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

function setup({ change = {}, live = listing(), scopes = ["listings_r", "listings_w"], isConfirmer = true, update } = {}) {
  const saved = { id: ID, listingId: "42", title: "x", revision: 1, status: "ready", changes: [{ field: "title", label: "Title", kind: "text", before: "Nurse's Badge Reel", after: "RN Reel" }], issues: [], createdBy: "u", confirmedBy: null, ...change };
  const state = { live };
  const store = {
    getChange: vi.fn(async () => saved), addChange: vi.fn(async () => saved), listChanges: vi.fn(async () => [saved]), listMembers: vi.fn(async () => [{ userId: "u", email: "mark@example.com", canConfirm: true }]),
    listByStatus: vi.fn(async ({ statuses }) => (statuses.includes(saved.status) ? [saved] : [])), expireSending: vi.fn(async () => {}), recordCheck: vi.fn(async () => {}), isConfirmer: vi.fn(async () => isConfirmer),
    claimChange: vi.fn(async () => true), reviseChange: vi.fn(async () => true), discardChange: vi.fn(async () => true), finishChange: vi.fn(async () => {}), setConfirmer: vi.fn(async () => {}),
  };
  const client = { getListing: vi.fn(async () => state.live), getInventoryRecord: vi.fn(async () => { throw new Error("none"); }), getVariationImages: vi.fn(async () => []), getListingImages: vi.fn(async () => [{ url_fullxfull: "https://i.etsystatic.com/a.jpg" }]), updateListing: vi.fn(update || (async ({ values }) => { state.live = { ...state.live, ...values }; })) };
  const service = createEtsyListingChangeService({ store, markReconnect: vi.fn(), createClient: () => client, getConnection: async () => ({ status: "connected", etsyShopId: "9", accessToken: "t", accessTokenExpiresAt: "2099-01-01T00:00:00Z", scopes }) });
  const confirm = (values = {}) => service.confirm({ workspaceId: "w", userId: "u", id: ID, revision: 1, confirmed: true, ...values });
  return { service, store, client, confirm };
}

describe("Etsy listing changes", () => {
  it("prepares without sending anything", async () => {
    const { service, store, client } = setup({ scopes: ["listings_r"] });
    await service.prepare({ workspaceId: "w", userId: "u", listingId: "42", fields: { title: "RN Reel" } });
    expect(store.addChange).toHaveBeenCalledWith(expect.objectContaining({ listingId: "42", title: "Nurse's Badge Reel", changes: [expect.objectContaining({ after: "RN Reel" })] }));
    expect(client.updateListing).not.toHaveBeenCalled();
  });
  it("sends the confirmed fields and reads the listing back", async () => {
    const { confirm, store, client } = setup();
    expect(await confirm()).toEqual({ changeId: ID, status: "applied" });
    expect(client.updateListing).toHaveBeenCalledWith({ shopId: "9", listingId: "42", values: { title: "RN Reel" } });
    expect(store.finishChange).toHaveBeenCalledWith(expect.objectContaining({ status: "applied", issues: [] }));
  });
  it("says a change is not showing yet when Etsy still has the old value", async () => {
    expect((await setup({ update: async () => {} }).confirm()).status).toBe("accepted");
  });
  it.each([
    ["without a confirmation", {}, { confirmed: false }, "Confirm this change"], ["for someone who can't confirm", { isConfirmer: false }, {}, "can prepare Etsy changes but not send"],
    ["without Etsy's permission", { scopes: ["listings_r"] }, {}, "Reconnect Etsy once"], ["for an older review", {}, { revision: 2 }, "no longer waiting"],
    ["when Etsy changed since", { live: listing({ title: "Newer" }) }, {}, "changed on Etsy"], ["when Etsy already has it", { live: listing({ title: "RN Reel" }) }, {}, "already has these values"],
    ["for another shop", { live: listing({ shop_id: 8 }) }, {}, "does not belong"],
  ])("sends nothing %s", async (_name, options, values, message) => {
    const { confirm, client } = setup(options);
    await expect(confirm(values)).rejects.toThrow(message);
    expect(client.updateListing).not.toHaveBeenCalled();
  });
  it("tells a refusal from an unclear answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failWith = async (error) => { const { confirm, store } = setup({ update: async () => { throw error; } }); const { status } = await confirm(); return [status, store.finishChange.mock.lastCall[0].issues[0].message]; };
    expect(await failWith(new EtsyWriteError("refused", { reason: "Title is bad" }))).toEqual(["failed", "Etsy said: Title is bad"]);
    expect((await failWith(new EtsyWriteError("temporary", { uncertain: true })))[0]).toBe("unknown");
    expect((await failWith(new TypeError("bug")))[0]).toBe("unknown");
  });
  it("settles a sent change once the listing shows it, and says when permission is missing", async () => {
    const { service, store } = setup({ change: { status: "accepted" }, live: listing({ title: "RN Reel" }), scopes: ["listings_r"] });
    const result = await service.getListing({ workspaceId: "w", userId: "u", listingId: "42" });
    expect(store.recordCheck).toHaveBeenCalledWith(expect.objectContaining({ id: ID, status: "applied" }));
    expect(result).toMatchObject({ title: "RN Reel", priceCents: 1999, images: ["https://i.etsystatic.com/a.jpg"], editing: { canConfirm: true, reconnect: expect.stringContaining("Reconnect Etsy once"), changes: [{ preparedBy: "mark@example.com" }] } });
  });
  it("keeps the page working when the change log can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { service, store } = setup();
    store.listChanges.mockRejectedValue(new Error("no table"));
    expect(await service.getListing({ workspaceId: "w", userId: "u", listingId: "42" })).toMatchObject({ title: "Nurse's Badge Reel", editing: null });
  });
  it("reaches the service through the listings API", async () => {
    const etsyChangeService = { getListing: vi.fn(async () => ({ listingId: "42" })), confirm: vi.fn(async () => ({ status: "applied" })) };
    const handler = createListingsHandler({ resolveAuth: async () => ({ workspaceId: "w", userId: "u" }), store: {}, importer: {}, etsyChangeService });
    const call = async (req) => { const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; } }; await handler(req, res); return [res.code, res.body]; };
    expect(await call({ method: "GET", query: { etsyListing: "42" } })).toEqual([200, { listing: { listingId: "42" } }]);
    expect(await call({ method: "POST", query: {}, body: { action: "confirmEtsyChange", id: ID, revision: 1, confirmEtsyChange: true, workspaceId: "other" } })).toEqual([200, { status: "applied" }]);
    expect(etsyChangeService.confirm).toHaveBeenCalledWith({ workspaceId: "w", userId: "u", id: ID, revision: 1, confirmed: true });
  });
});
