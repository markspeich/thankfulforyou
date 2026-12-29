import { afterEach, describe, expect, it, vi } from "vitest";
import { createEtsyClient, EtsyWriteError } from "../../api/_lib/etsy-client.js";
import { createEtsyListingChangeService } from "../../api/_lib/etsy-listing-changes.js";
import { cleanPhotos, photoWarnings, readPhotos } from "../../api/_lib/etsy-listing-photos.js";
import { createEtsyPhotoFiles, etsyPhotoFolder } from "../../api/_lib/etsy-photo-files.js";

const ID = "11111111-1111-4111-8111-111111111111";
const FOLDER = etsyPhotoFolder({ workspaceId: "w", listingId: "42" });
const UPLOAD = `${FOLDER}/${ID}.jpg`;
const url = (id) => `https://i.etsystatic.com/${id}.jpg`;
const image = (id, rank, alt = null) => ({ listing_image_id: id, rank, url_fullxfull: url(id), alt_text: alt });
const photo = (id, alt = "") => ({ id: String(id), url: url(id), alt });
afterEach(() => vi.restoreAllMocks());

describe("Etsy photos", () => {
  it("lists photos in Etsy's order with readable alt text", () => {
    expect(readPhotos([image(2, 2, "Mom&#39;s  reel"), image(1, 1)])).toEqual([photo(1), photo(2, "Mom's reel")]);
  });
  const known = new Map([1, 2].map((id) => [String(id), photo(id)]));
  it("accepts known photos and its own uploads", () => {
    expect(cleanPhotos([{ id: "2", alt: " A  b ", url: "https://evil.example/x" }, { upload: UPLOAD }], known, FOLDER)).toEqual([photo(2, "A b"), { upload: UPLOAD, alt: "" }]);
  });
  it.each([
    [[], "at least one"], [[{ id: "3" }], "not available"], [[{ upload: `workspaces/other/etsy-photos/42/${ID}.jpg` }], "not available"], [[{ upload: `${FOLDER}/../${ID}.jpg` }], "not available"],
    [[{ id: "1" }, { id: "1" }], "only once"], [[{ id: "1", alt: "a".repeat(501) }], "too long"], [Array.from({ length: 21 }, () => ({ id: "1" })), "allows 20"], ["x", "must be a list"],
    [Array.from({ length: 11 }, (_, index) => ({ upload: `${FOLDER}/${ID.slice(0, -2)}${10 + index}.jpg` })), "at most 10 new"],
  ])("refuses %#", (value, message) => { expect(() => cleanPhotos(value, known, FOLDER)).toThrow(message); });
  it("warns when an option loses its photo", () => {
    expect(photoWarnings([{ image_id: 1, value: "Blue" }, { image_id: 2, value: "Red" }], [photo(1), photo(2)], [photo(2)])[0].message).toContain('"Blue"');
    expect(photoWarnings([{ image_id: 1, value: "Blue" }], [photo(1)], [photo(1)])).toEqual([]);
  });
  it("gives an upload link only for JPEG and PNG up to 10 MB", async () => {
    const supabase = { storage: { from: () => ({ createSignedUploadUrl: vi.fn(async () => ({ data: { token: "a&b" } })) }) } };
    const files = createEtsyPhotoFiles({ supabase });
    const { path, upload } = await files.start({ workspaceId: "w", listingId: "42", type: "image/png", size: 5 });
    expect(path).toMatch(new RegExp(`^${FOLDER}/[0-9a-f-]{36}\\.png$`));
    expect(upload).toBe(`/object/upload/sign/listing-draft-assets/${path}?token=a%26b`);
    await expect(files.start({ workspaceId: "w", listingId: "42", type: "image/webp", size: 5 })).rejects.toThrow("JPEG or PNG");
    await expect(files.start({ workspaceId: "w", listingId: "42", type: "image/png", size: 11 * 1024 * 1024 })).rejects.toThrow("10 MB");
  });
});

it("sends a file as a form, and photo IDs as one value", async () => {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ listing_image_id: 5, listing_id: 42, title: "x" })));
  const client = createEtsyClient({ fetchImpl, getAccessToken: async () => "t", env: { ETSY_API_KEY_KEYSTRING: "k", ETSY_API_SHARED_SECRET: "s" } });
  await client.uploadListingImage({ shopId: "9", listingId: "42", rank: 3, alt: "Reel", file: { bytes: Buffer.from("abc"), mimeType: "image/jpeg", extension: "jpg" } });
  const [address, request] = fetchImpl.mock.calls[0];
  expect([address, request.method, request.headers["Content-Type"]]).toEqual(["https://openapi.etsy.com/v3/application/shops/9/listings/42/images", "POST", undefined]);
  expect([request.body.get("rank"), request.body.get("alt_text"), request.body.get("image").name, await request.body.get("image").text(), request.body.has("listing_image_id")]).toEqual(["3", "Reel", "photo.jpg", "abc", false]);
  await client.uploadListingImage({ shopId: "9", listingId: "42", rank: 1, imageId: "7" });
  expect(fetchImpl.mock.calls[1][1].body.get("listing_image_id")).toBe("7");
  await client.updateListing({ shopId: "9", listingId: "42", values: { image_ids: ["2", "1"] } });
  expect(fetchImpl.mock.calls[2][1].body).toBe("image_ids=2%2C1");
});

// A small copy of Etsy: photos in order, and links from options to photos that come loose when a photo is set again.
function setup({ ids = [1, 2, 3], after, change = {}, links = [], fail = {}, loseLinks = false, state: listingState = "active", ...options } = {}) {
  const state = { photos: ids.map((id) => ({ id, alt: "" })), links, next: 100, most: ids.length };
  const listing = { listing_id: 42, shop_id: 9, state: listingState, title: "Badge Reel", description: "Text", tags: ["reel"], skus: [] };
  const saved = { id: ID, listingId: "42", title: "x", revision: 1, status: "ready", issues: [], createdBy: "u", confirmedBy: null, changes: [{ field: "photos", label: "Photos", kind: "photos", before: ids.map((id) => photo(id)), after }], ...change };
  const store = {
    getChange: vi.fn(async () => saved), addChange: vi.fn(async () => saved), listChanges: vi.fn(async () => (after ? [saved] : [])), listMembers: vi.fn(async () => []), listByStatus: vi.fn(async ({ statuses }) => (statuses.includes(saved.status) ? [saved] : [])),
    expireSending: vi.fn(async () => {}), recordCheck: vi.fn(async () => {}), isConfirmer: vi.fn(async () => true), claimChange: vi.fn(async () => true), reviseChange: vi.fn(async () => true), discardChange: vi.fn(async () => true), finishChange: vi.fn(async () => {}),
  };
  const client = {
    getListing: vi.fn(async () => listing), getInventoryRecord: vi.fn(async () => { throw new Error("none"); }),
    getListingImages: vi.fn(async () => state.photos.map((entry, index) => image(entry.id, index + 1, entry.alt))),
    getVariationImages: vi.fn(async () => state.links), updateVariationImages: vi.fn(async (values) => { state.links = values.links; }),
    uploadListingImage: vi.fn(async ({ rank, alt, imageId }) => {
      if (fail.upload) throw fail.upload;
      const id = Number(imageId) || (state.next += 1);
      state.photos = state.photos.filter((entry) => entry.id !== id);
      state.photos.splice(rank - 1, 0, { id, alt });
      state.most = Math.max(state.most, state.photos.length);
      return image(id, rank, alt);
    }),
    updateListing: vi.fn(async ({ values }) => {
      if (fail.order) throw fail.order;
      if (values.image_ids) state.photos = values.image_ids.map((id) => state.photos.find((entry) => entry.id === Number(id)));
      if (loseLinks) state.links = [];
    }),
  };
  const photoFiles = { read: vi.fn(async () => { if (fail.read) throw fail.read; return { bytes: Buffer.from("x"), mimeType: "image/jpeg", extension: "jpg" }; }), remove: vi.fn(async () => {}), link: vi.fn(async (path) => `https://files/${path}`), start: vi.fn(async () => ({ path: UPLOAD, upload: "/x" })) };
  const service = createEtsyListingChangeService({ photosOnDraftsOnly: false, ...options, store, photoFiles, markReconnect: vi.fn(), createClient: () => client, getConnection: async () => ({ status: "connected", etsyShopId: "9", accessToken: "t", accessTokenExpiresAt: "2099-01-01T00:00:00Z", scopes: ["listings_r", "listings_w"] }) });
  return { service, store, client, state, photoFiles, confirm: () => service.confirm({ workspaceId: "w", userId: "u", id: ID, revision: 1, confirmed: true }) };
}
const refuse = new EtsyWriteError("refused", { reason: "Bad photo" });

describe("sending Etsy photos", () => {
  it("adds, removes, reorders, and describes photos in one change", async () => {
    const { confirm, state, store, photoFiles } = setup({ after: [photo(3), { upload: UPLOAD, alt: "New" }, photo(1, "Front")] });
    expect((await confirm()).status).toBe("applied");
    expect(state.photos).toEqual([{ id: 3, alt: "" }, { id: 101, alt: "New" }, { id: 1, alt: "Front" }]);
    expect(store.finishChange.mock.lastCall[0].changes[0].after).toEqual([photo(3), photo(101, "New"), photo(1, "Front")]);
    expect(photoFiles.remove).toHaveBeenCalledWith([UPLOAD]);
  });
  it("never goes over 20 photos on a full listing", async () => {
    const ids = Array.from({ length: 20 }, (_, index) => index + 1);
    const { confirm, state } = setup({ ids, after: [{ upload: UPLOAD, alt: "" }, ...ids.slice(1).map((id) => photo(id))] });
    expect((await confirm()).status).toBe("applied");
    expect([state.most, state.photos.length, state.photos[0].id]).toEqual([20, 20, 101]);
  });
  it("puts a removed photo back from the change log", async () => {
    const { service, store, confirm, state } = setup({ ids: [1], after: [photo(1), photo(9, "Old")] });
    await service.prepare({ workspaceId: "w", userId: "u", listingId: "42", fields: { photos: [{ id: "9", alt: "Old" }, { id: "1" }] } });
    expect(store.addChange.mock.lastCall[0].changes[0].after).toEqual([photo(9, "Old"), photo(1)]);
    expect((await confirm()).status).toBe("applied");
    expect(state.photos.map((entry) => entry.id)).toEqual([1, 9]);
  });
  it("puts links between options and kept photos back", async () => {
    const links = [{ property_id: 1, value_id: 11, image_id: 1, value: "Blue" }, { property_id: 1, value_id: 12, image_id: 2, value: "Red" }];
    const lost = setup({ after: [photo(3), photo(1)], links, loseLinks: true });
    expect((await lost.confirm()).status).toBe("applied");
    expect(lost.client.updateVariationImages).toHaveBeenCalledWith({ shopId: "9", listingId: "42", links: [{ property_id: 1, value_id: 11, image_id: 1 }] });
    const kept = setup({ after: [photo(3), photo(1), photo(2)], links });
    await kept.confirm();
    expect(kept.client.updateVariationImages).not.toHaveBeenCalled();
  });
  it("tells a change that never started from one that stopped partway", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const after = [photo(1), { upload: UPLOAD, alt: "" }];
    const result = async (fail) => { const made = setup({ after, fail }); const { status } = await made.confirm(); return [status, made.store.finishChange.mock.lastCall[0].issues[0].message, made]; };
    expect((await result({ upload: refuse })).slice(0, 2)).toEqual(["failed", "Etsy said: Bad photo"]);
    const missing = await result({ read: Object.assign(new Error("Add the photo again."), { statusCode: 409, expose: true }) });
    expect(missing.slice(0, 2)).toEqual(["failed", "Add the photo again."]);
    expect(missing[2].client.uploadListingImage).not.toHaveBeenCalled();
    const [status, message, made] = await result({ order: refuse });
    expect([status, message]).toEqual(["incomplete", "Only part of this change is on Etsy: photos were changed, at least partly. Check the listing. Etsy said: Bad photo"]);
    expect(made.photoFiles.remove).not.toHaveBeenCalled();
    expect((await result({ order: new EtsyWriteError("temporary", { uncertain: true }) }))[0]).toBe("unknown");
  });
  it("settles a sent change from the hourly refresh, and shows waiting uploads", async () => {
    const sent = setup({ after: [photo(1), photo(2), photo(3)], change: { status: "accepted" } });
    await sent.service.recordLive({ workspaceId: "w", listings: [{ listing_id: 42 }], client: sent.client });
    expect(sent.store.recordCheck).toHaveBeenCalledWith(expect.objectContaining({ status: "applied" }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { editing } = await setup({ after: [{ upload: UPLOAD, alt: "" }] }).service.getListing({ workspaceId: "w", userId: "u", listingId: "42" });
    expect(editing).toMatchObject({ photoNote: null, changes: [{ changes: [{ after: [{ upload: UPLOAD, url: `https://files/${UPLOAD}` }] }] }] });
    expect(editing.fields.find((field) => field.id === "photos").value).toHaveLength(3);
  });
  it("leaves listings customers can see alone while photos are being tested", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const active = setup({ after: [photo(1)], photosOnDraftsOnly: true });
    await expect(active.confirm()).rejects.toThrow("only on draft listings");
    await expect(active.service.prepare({ workspaceId: "w", userId: "u", listingId: "42", fields: { photos: [{ id: "1" }] } })).rejects.toThrow("only on draft listings");
    const { editing, images } = await active.service.getListing({ workspaceId: "w", userId: "u", listingId: "42" });
    expect([editing.photoNote.includes("only on draft"), editing.fields.some((field) => field.id === "photos"), images.length]).toEqual([true, false, 3]);
    expect(active.client.updateListing).not.toHaveBeenCalled();
    expect((await setup({ after: [photo(1)], photosOnDraftsOnly: true, state: "draft" }).confirm()).status).toBe("applied");
  });
});
