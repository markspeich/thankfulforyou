import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { comparePhoto, fetchAmazonPhoto, readPhotoPrint } from "../../api/_lib/listing-photo-match.js";
import { createListingPhotoRemoval } from "../../api/_lib/listing-photo-removal.js";

const HOUR = 3_600_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const picture = (background, shapes) => sharp({ create: { width: 600, height: 600, channels: 3, background } }).composite([{ input: Buffer.from(`<svg width="600" height="600">${shapes}</svg>`) }]).png().toBuffer();
// What Amazon might make of a photo: smaller, and saved again.
const onAmazon = (bytes) => sharp(bytes).resize(450, 450).jpeg({ quality: 70 }).toBuffer();
const files = {}; const live = {}; const prints = {};
beforeAll(async () => {
  files.a = await picture("#ffffff", '<circle cx="300" cy="300" r="180" fill="#b03060"/>');
  files.b = await picture("#d0e8f0", '<rect x="80" y="150" width="440" height="260" fill="#205040"/>');
  // An edit of b that differs in one small spot.
  files.b2 = await picture("#d0e8f0", '<rect x="80" y="150" width="440" height="260" fill="#205040"/><rect x="250" y="250" width="50" height="50" fill="#e0c040"/>');
  files.c = await picture("#f0d090", '<path d="M50 550 L300 60 L550 550 Z" fill="#4040a0"/>');
  for (const [id, bytes] of Object.entries(files)) { live[id] = await onAmazon(bytes); prints[id] = await readPhotoPrint(bytes); }
});

describe("recognizing a photo on Amazon", () => {
  const photos = (...ids) => ids.map((id) => ({ id, print: prints[id], wasSent: true }));
  const compare = async (shown, id, list, sentId) => comparePhoto({ shown: await readPhotoPrint(live[shown]), id, photos: list, sentId });
  it("finds a saved-again copy and tells close edits of one photo apart", async () => {
    // Break caught: deleting a rejected edit takes the good photo off the live listing.
    expect(await compare("a", "a", photos("a", "b", "c"))).toBe("yes");
    expect(await compare("a", "b", photos("a", "b", "c"))).toBe("no");
    expect(await compare("b", "b2", photos("b", "b2"))).toBe("no");
    expect(await compare("b", "b", photos("b", "b2"))).toBe("yes");
    expect(await compare("b2", "b2", photos("b", "b2"))).toBe("yes");
    expect(await compare("c", "a", photos("a", "b"))).toBe("no");
  });
  it("decides between equal photos by what was sent, and otherwise does not guess", async () => {
    const twins = [{ id: "a", print: prints.a, wasSent: true }, { id: "twin", print: prints.a, wasSent: true }];
    expect(await compare("a", "a", twins)).toBe("unclear");
    expect(await compare("a", "a", twins, "a")).toBe("yes");
    expect(await compare("a", "a", twins, "twin")).toBe("no");
    expect(await compare("a", "twin", [twins[0], { ...twins[1], wasSent: false }])).toBe("no");
    expect(comparePhoto({ shown: null, id: "a", photos: twins })).toBe("unclear");
  });
  it("knows a detailed WebP photo again after it became a JPEG", async () => {
    // Break caught: a color chart was "unclear" because WebP and JPEG were made smaller in different ways.
    const cells = Array.from({ length: 108 }, (_, n) => { const x = 100 + (n % 12) * 150; const y = 100 + Math.floor(n / 12) * 150; return `<rect x="${x}" y="${y}" width="135" height="70" fill="hsl(${n * 47},80%,45%)" stroke="#000" stroke-width="2"/><path d="M${x} ${y + 85}h120M${x} ${y + 92}h120M${x} ${y + 99}h120" stroke="#000" stroke-width="3"/>`; }).join("");
    const webp = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1500"><rect width="2000" height="1500" fill="#fff"/>${cells}</svg>`)).webp({ quality: 80 }).toBuffer();
    const shown = await readPhotoPrint(await sharp(webp).jpeg({ quality: 85, progressive: true }).toBuffer());
    expect(comparePhoto({ shown, id: "chart", photos: [{ id: "chart", print: await readPhotoPrint(webp), wasSent: true }] })).toBe("yes");
  });
  it("downloads only from Amazon's image hosts", async () => {
    const fetchImpl = vi.fn(async () => new Response(live.a));
    for (const url of ["https://example.com/a.jpg", "http://m.media-amazon.com/a.jpg", "https://media-amazon.com.evil.net/a.jpg", "https://169.254.169.254/", "nonsense"]) await expect(fetchAmazonPhoto(url, { fetchImpl })).rejects.toThrow("link");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await fetchAmazonPhoto("https://m.media-amazon.com/images/I/a.jpg", { fetchImpl })).length).toBe(live.a.length);
    await expect(fetchAmazonPhoto("https://m.media-amazon.com/images/I/a.jpg", { fetchImpl: async () => new Response("no", { status: 403 }) })).rejects.toThrow("HTTP 403");
  });
});

const url = (id) => `https://m.media-amazon.com/images/I/${id}.jpg`;
const listing = (sku, ids) => ({ sku, summaries: [{ marketplaceId: "ATVPDKIKX0DER", productType: "BADGE_HOLDER", itemName: "T", status: [] }], attributes: Object.fromEntries(Object.entries(ids).map(([position, id]) => [Number(position) ? `other_product_image_locator_${position}` : "main_product_image_locator", [{ media_location: url(id), marketplace_id: "ATVPDKIKX0DER" }]])) });
const image = (id, flags = {}) => ({ id, url: `https://x.co/${id}`, selected: true, main: false, approved: true, ...flags });

function setup({ shown = { S: { 0: "a", 1: "b", 2: "c" } }, draft = {}, log = [], sent = [{ sku: "S", role: null }], responses = {} } = {}) {
  const entries = [...log].reverse(); let count = 0;
  const attempts = {
    sent: async () => sent,
    list: async () => [...entries].reverse(),
    claim: vi.fn(async ({ action, sku, revision }) => { count += 1; const entry = { id: `n${count}`, action, sku, revision, status: "running", issues: [], result: {}, createdAt: new Date(Date.now() + count).toISOString() }; entries.push(entry); return { id: entry.id }; }),
    finish: vi.fn(async ({ id, status, issues, result }) => Object.assign(entries.find((entry) => entry.id === id), { status, issues, result })),
  };
  const client = {
    read: vi.fn(async ({ sku }) => (shown[sku] ? listing(sku, shown[sku]) : null)),
    previewPhotoRemoval: vi.fn(async () => responses.preview || { status: "VALID", issues: [] }),
    submitPhotoRemoval: vi.fn(async () => { if (responses.submit instanceof Error) throw responses.submit; return responses.submit || { status: "ACCEPTED", issues: [] }; }),
  };
  const imageDelivery = { configured: () => true, prepare: vi.fn(async ({ draft: staged }) => ({ ...staged, images: staged.images.map((entry) => ({ ...entry, url: `https://cloud.co/${entry.id}` })) })), read: vi.fn(async () => live.b) };
  const service = createListingPhotoRemoval({ attempts, api: () => client, sellerId: () => "seller", imageDelivery, fetchPhoto: async (value) => live[/\/(\w+)\.jpg$/.exec(value)[1]] || null });
  const current = { id: "d", revision: 4, images: [image("a", { main: true }), image("b"), image("c")], amazonProductionDetails: {}, ...draft };
  const readPhotos = async ({ read }) => Promise.all(current.images.map(({ id }) => read({ id, createdAt: ago(90 * 24 * HOUR), bytes: files[id] })));
  const run = (imageId, values = {}) => service.run({ workspaceId: "w", draft: current, imageId, sku: "S", readPhotos, ...values });
  return { service, client, attempts, entries, imageDelivery, draft: current, run, send: (imageId, values = {}) => run(imageId, { isSending: true, confirmed: true, ...values }), off: (imageId) => service.assertOffAmazon({ workspaceId: "w", draft: current, imageId }) };
}
const oldSend = (values = {}) => ({ id: "old", action: "submit", sku: "S", status: "accepted", revision: 1, issues: [], result: {}, createdAt: ago(48 * HOUR), ...values });

describe("taking a photo off Amazon", () => {
  it("checks first without changing anything, then empties only that photo's position", async () => {
    const t = setup({ log: [oldSend()] });
    expect(await t.run("b")).toMatchObject({ onAmazon: true, replacesMain: false, current: [url("a"), url("b"), url("c")], next: [url("a"), url("c")] });
    expect(t.client.submitPhotoRemoval).not.toHaveBeenCalled();
    await expect(t.off("b")).rejects.toThrow("stays in the draft");
    await expect(t.run("b", { isSending: true })).rejects.toThrow("Confirm");
    await t.send("b");
    expect(t.client.submitPhotoRemoval).toHaveBeenCalledWith({ sku: "S", productType: "BADGE_HOLDER", mainUrl: null, clearedPositions: [1] });
    await expect(t.off("b")).resolves.toBeUndefined();
    expect((await t.service.describe({ workspaceId: "w", draft: t.draft, imageId: "b" }))[0].state).toBe("removed");
  });
  it("puts the new main image in place of a deleted one, without showing it twice", async () => {
    const t = setup({ log: [oldSend()], draft: { images: [image("a"), image("b"), image("c", { main: true })] } });
    expect(await t.run("a")).toMatchObject({ replacesMain: true, next: ["https://cloud.co/c", url("b")] });
    await t.send("a");
    expect(t.client.submitPhotoRemoval).toHaveBeenCalledWith(expect.objectContaining({ mainUrl: "https://cloud.co/c", clearedPositions: [2] }));
    expect(t.imageDelivery.prepare.mock.calls[0][0].draft.images.map(({ id }) => id)).toEqual(["c"]);
    const unapproved = setup({ log: [oldSend()], draft: { images: [image("a"), image("c", { main: true, approved: false })] } });
    await expect(unapproved.run("a")).rejects.toThrow("approve the main image");
  });
  it("lets the draft go on when Amazon does not show the photo, until photos are sent again", async () => {
    const t = setup({ log: [oldSend()], shown: { S: { 0: "a", 1: "c" } } });
    expect(await t.run("b")).toEqual({ sku: "S", name: "", onAmazon: false });
    expect(t.client.previewPhotoRemoval).not.toHaveBeenCalled();
    await expect(t.off("b")).resolves.toBeUndefined();
    t.entries.push(oldSend({ id: "again", action: "submit_images", createdAt: new Date(Date.now() + 1000).toISOString(), result: { imageIds: ["a", "b"] } }));
    await expect(t.off("b")).rejects.toThrow();
    await expect(setup({ log: [oldSend()], shown: {} }).run("b")).resolves.toMatchObject({ onAmazon: false });
  });
  it("changes nothing and says why when it can't load a photo Amazon shows", async () => {
    const t = setup({ log: [oldSend()], shown: { S: { 0: "a", 1: "unreadable" } } });
    await expect(t.run("b")).rejects.toThrow(/could not load photo 2 of SKU S .*Nothing was changed/);
    expect(t.client.previewPhotoRemoval).not.toHaveBeenCalled();
    expect(t.attempts.finish.mock.calls[0][0].status).toBe("failed");
  });
  it("waits while Amazon still works on photos sent a moment ago", async () => {
    // Break caught: position 1 still shows b, but c was just sent there, so emptying it would take c off.
    const recent = (imageIds) => [oldSend({ id: "new", action: "submit_images", createdAt: ago(HOUR), result: { imageIds } }), oldSend()];
    await expect(setup({ log: recent(["a", "c"]) }).run("b")).rejects.toThrow("still working");
    await expect(setup({ log: recent(["a", "b"]), shown: { S: { 0: "a" } } }).run("b")).rejects.toThrow("still working");
    await expect(setup({ log: recent(undefined) }).run("b")).rejects.toThrow("still working");
    await expect(setup({ log: recent(["a", "b", "c"]) }).run("b")).resolves.toMatchObject({ onAmazon: true });
  });
  it("leaves out photos Amazon already agreed to take off", async () => {
    const t = setup({ log: [oldSend()] });
    await t.run("b"); await t.send("b");
    expect(await t.run("c")).toMatchObject({ current: [url("a"), url("c")], next: [url("a")] });
  });
  it("sends nothing when the photos changed after the check", async () => {
    const shown = { S: { 0: "a", 1: "b", 2: "c" } }; const t = setup({ log: [oldSend()], shown });
    await t.run("b"); shown.S = { 0: "a", 1: "c", 2: "b" };
    await expect(t.send("b")).rejects.toThrow("changed since you looked");
    expect(t.client.submitPhotoRemoval).not.toHaveBeenCalled();
  });
  it("keeps the photo in the draft when Amazon refuses or gives no clear answer", async () => {
    const refused = { status: "INVALID", issues: [{ code: "1", severity: "ERROR", message: "Main image missing.", attributeNames: ["other_product_image_locator_1"] }] };
    await expect(setup({ log: [oldSend()], responses: { preview: refused } }).run("b")).rejects.toThrow("Main image missing.");
    const elsewhere = { status: "VALID", issues: [{ ...refused.issues[0], attributeNames: ["other_product_image_locator_5"] }] };
    await expect(setup({ log: [oldSend()], responses: { preview: elsewhere } }).run("b")).resolves.toMatchObject({ onAmazon: true });
    const t = setup({ log: [oldSend()], responses: { submit: Object.assign(new Error("Outcome is uncertain."), { expose: true, statusCode: 502, uncertain: true }) } });
    await t.run("b");
    await expect(t.send("b")).rejects.toThrow("uncertain");
    expect(t.attempts.finish.mock.calls.at(-1)[0].status).toBe("unknown");
    await expect(t.off("b")).rejects.toThrow("stays in the draft");
    await expect(t.run("b")).resolves.toMatchObject({ onAmazon: true });
  });
  it("covers every variation that was sent, each with its own main photo", async () => {
    const colors = { parentSku: "P", items: [{ name: "Gold", sku: "G", imageId: "c" }, { name: "Pink", sku: "K", imageId: "b2" }] };
    const draft = { images: [image("a", { main: true }), image("b"), image("c"), image("b2")], amazonProductionDetails: { colors } };
    const t = setup({ draft, sent: [{ sku: "P", role: "parent" }, { sku: "G", role: "color" }], shown: { P: { 0: "a", 1: "b" }, G: { 0: "c", 1: "a", 2: "b" } }, log: [oldSend({ sku: "P" }), oldSend({ sku: "G" })] });
    expect(await t.service.describe({ workspaceId: "w", draft: t.draft, imageId: "b" })).toEqual([{ sku: "P", name: "Main entry", state: "check" }, { sku: "G", name: "Gold", state: "check" }]);
    await t.run("b", { sku: "P" }); await t.send("b", { sku: "P" });
    await expect(t.off("b")).rejects.toThrow();
    await t.run("b", { sku: "G" }); await t.send("b", { sku: "G" });
    expect(t.client.submitPhotoRemoval).toHaveBeenLastCalledWith(expect.objectContaining({ sku: "G", clearedPositions: [2] }));
    await expect(t.off("b")).resolves.toBeUndefined();
    await expect(t.run("c", { sku: "G" })).rejects.toThrow("main photo of Gold");
    await expect(t.run("b", { sku: "K" })).rejects.toThrow("was not sent");
  });
});
