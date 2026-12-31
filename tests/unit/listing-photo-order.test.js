import { describe, expect, it } from "vitest";
import { applyListingChanges, createListingStore, normalizeListingChanges } from "../../api/_lib/listing-store.js";
import { selectAmazonPhotos } from "../../api/_lib/listing-amazon-production.js";
import { movePhoto, orderedPhotos } from "../../src/amazon-colors.js";
import { dropPlace } from "../../src/listing-photo-drag.js";
import { applyDraftChanges, mergeUploadedDraft, normalizeListingDraft } from "../../src/listings-workspace.js";

const photo = (id, flags = {}) => ({ id, url: `https://cdn.example.com/${id}.jpg`, kind: "original", selected: true, main: false, approved: true, ...flags });
const ids = (images) => images.map((image) => image.id);
const DETAILS = { packageLengthInches: 3, packageWidthInches: 2, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "T", partNumber: "P", specialFeature: "S", closureType: "Clip" };

describe("photo order in a draft", () => {
  const images = [photo("a"), photo("off", { selected: false }), photo("b", { main: true }), photo("c")];

  it("moves an included photo and keeps the main image first and approvals as they were", () => {
    expect(ids(orderedPhotos({ images }))).toEqual(["b", "a", "c"]);
    const moved = applyDraftChanges({ images }, { imageId: "c", place: 1 }).images;
    expect(ids(moved)).toEqual(["b", "c", "a", "off"]);
    expect(moved.filter((image) => image.selected).every((image) => image.approved)).toBe(true);
    expect(ids(selectAmazonPhotos({ images: moved }).photos)).toEqual(["b", "c", "a"]);
  });
  it("works out the place of a drop next to another photo", () => {
    const place = (from, target, isAfter) => dropPlace({ from, target, isAfter, first: 1 });
    expect([place(3, 1, false), place(3, 1, true), place(1, 3, false), place(1, 3, true), place(2, 2, true), place(3, 0, true), place(3, 0, false)]).toEqual([1, 2, 2, 3, 2, 1, 1]);
  });
  it("refuses to move the main image, a photo that is not included, or past either end", () => {
    for (const [id, place] of [["b", 2], ["off", 1], ["a", 0], ["a", 3], ["a", NaN]]) expect(movePhoto({ images }, id, place)).toBe(images);
  });
  it("leaves the own photos of variations out of the shared order", () => {
    const draft = { images, amazonProductionDetails: { colors: { parentSku: "P", items: [{ imageId: "a" }] } } };
    expect(ids(orderedPhotos(draft))).toEqual(["b", "c"]);
  });
  it("takes the order from a whole list, not from a partial one", () => {
    const change = (list) => ids(applyListingChanges({ images }, normalizeListingChanges({ images: list.map((id) => ({ id })) }, images)).images);
    expect(change(["c", "b", "a", "off"])).toEqual(["c", "b", "a", "off"]);
    expect(change(["c", "a"])).toEqual(["a", "off", "b", "c"]);
  });
  it("keeps an unsaved order when a photo is uploaded, with the new photo last", () => {
    const saved = normalizeListingDraft({ id: "d", images });
    const local = applyDraftChanges({ ...saved, _saved: saved }, { imageId: "c", place: 1 });
    expect(ids(mergeUploadedDraft(local, { id: "d", images: [photo("new"), ...images] }).images)).toEqual(["b", "c", "a", "off", "new"]);
    expect(ids(mergeUploadedDraft({ ...saved, _saved: saved }, { id: "d", images: [photo("new"), ...images] }).images)).toEqual(["new", "a", "off", "b", "c"]);
  });
  it("saves the order with the draft, and keeps it through other edits", async () => {
    const row = { id: "d", revision: 1, title: "T", description: "D", base_price_cents: 1999, amazon_production_details: { ...DETAILS } };
    const assets = images.map((image, index) => ({ ...image, source_rank: index, storage_bucket: "x", storage_path: image.id }));
    const query = (data) => { const chain = { select: () => chain, eq: () => chain, order: async () => ({ data, error: null }), maybeSingle: async () => ({ data, error: null }) }; return chain; };
    const supabase = {
      from: (table) => query(table === "listing_assets" ? assets : row),
      storage: { from: () => ({ createSignedUrl: async (path) => ({ data: { signedUrl: `https://cdn.example.com/${path}` } }) }) },
      rpc: async (_name, values) => { row.revision += 1; row.title = values.p_title; row.amazon_production_details = values.p_amazon_production_details; return { data: true, error: null }; },
    };
    const store = createListingStore({ supabase });
    const save = (changes) => store.updateDraft({ workspaceId: "w", id: "d", revision: row.revision, changes });
    await save({ images: images.map(({ id }) => ({ id })) });
    expect(row.amazon_production_details).not.toHaveProperty("photoOrder");
    expect(ids((await save({ images: ["b", "c", "a", "off"].map((id) => ({ id })) })).images)).toEqual(["b", "c", "a", "off"]);
    assets.unshift({ ...photo("new"), source_rank: 0, storage_bucket: "x", storage_path: "new" });
    const draft = await save({ title: "Other", amazonProductionDetails: DETAILS });
    expect(ids(draft.images)).toEqual(["b", "c", "a", "off", "new"]);
    expect(ids(draft.etsyPhotos)).toEqual(["new", "a", "off", "b", "c"]);
    expect(draft.amazonProductionDetails).not.toHaveProperty("photoOrder");
  });
});
