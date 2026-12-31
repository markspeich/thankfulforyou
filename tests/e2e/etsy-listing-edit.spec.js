import { expect, test } from "playwright/test";

const TITLE = "Nurse Badge Reel, Personalized Acrylic Name";
const DESCRIPTION = "A personalized badge reel for nurses.\n\nMade from two layers of laser-cut acrylic.";
const TAGS = ["badge reel", "nurse gift", "rn badge holder"];
const change = (values = {}) => ({
  id: "c1", listingId: "42", revision: 1, status: "ready", issues: [], preparedBy: "assistant@example.com", confirmedBy: null, createdAt: "2026-12-29T16:00:00Z", confirmedAt: null, appliedAt: null,
  changes: [{ field: "title", label: "Title", kind: "text", before: TITLE, after: "RN Badge Reel" }, { field: "tags", label: "Tags", kind: "list", before: TAGS, after: ["badge reel", "nurse gift", "rn gift"] }], ...values,
});

async function open(page, path, editing = {}, respond = {}) {
  const posts = [];
  const state = { canConfirm: true, reconnect: null, changes: [], fields: [
    { id: "title", label: "Title", kind: "text", maxLength: 140, maxItems: null, value: TITLE }, { id: "description", label: "Description", kind: "longText", maxLength: 50000, maxItems: null, value: DESCRIPTION },
    { id: "tags", label: "Tags", kind: "list", maxLength: null, maxItems: 13, maxItemLength: 20, value: TAGS },
  ], ...editing };
  await page.addInitScript(() => { window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token"; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/batch-session", (route) => route.fulfill({ json: { workspace: { id: "w" }, batch: { id: "b", workspaceId: "w" } } }));
  await page.route("**/api/production-batch**", (route) => route.fulfill({ json: { batch: { id: "b", workspaceId: "w" }, orderItems: [] } }));
  await page.route("**/api/listings**", (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "POST") { const body = route.request().postDataJSON(); posts.push(body); return respond[body.action](route, state, body); }
    if (url.searchParams.get("view") === "catalog") {
      const row = { key: "etsy:42", title: TITLE, sku: "42", otherSkus: [], imageUrl: null, etsy: { listingId: "42", url: "https://www.etsy.com/listing/42", forSale: true }, etsyChangesToConfirm: 1, amazon: null, draft: null, problems: [], suggestions: [], matchState: null, etsyUnitsSold: 4 };
      return route.fulfill({ json: { rows: [row], etsyListings: [], sources: [{ source: "etsy", fetchedAt: "2026-12-29T16:00:00Z", error: null }], warnings: [] } });
    }
    return route.fulfill({ json: { listing: { listingId: "42", url: "https://www.etsy.com/listing/42", title: TITLE, description: DESCRIPTION, tags: TAGS, state: "active", priceCents: 1999, quantity: 25, skus: [], hasVariations: true, images: [], checkedAt: "2026-12-29T18:00:00Z", editing: state } } });
  });
  await page.goto(path);
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  return { posts, state };
}
const shot = async (page, testInfo, name) => { await page.waitForTimeout(250); await page.screenshot({ path: testInfo.outputPath(`${name}.png`) }); };

test("an Etsy listing opens from the table, and only edited fields are reviewed and sent", async ({ page }, testInfo) => {
  const { posts } = await open(page, "/listings", {}, {
    prepareEtsyChange: (route, state) => { state.changes = [change()]; return route.fulfill({ json: { changeId: "c1" } }); },
    confirmEtsyChange: (route, state) => { state.changes = [change({ status: "applied", confirmedBy: "mark@example.com", confirmedAt: "2026-12-29T18:00:00Z", appliedAt: "2026-12-29T18:00:01Z" })]; return route.fulfill({ json: { changeId: "c1", status: "applied" } }); },
  });
  await expect(page.getByRole("button", { name: "Changes to confirm 1" })).toBeVisible();
  await shot(page, testInfo, "table");
  await page.getByRole("link", { name: `Edit Etsy listing: ${TITLE}` }).click();
  await expect(page).toHaveURL(/\/listings\/etsy(:|%3A)42$/);
  await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
  await shot(page, testInfo, "listing");
  await page.getByRole("button", { name: "Edit listing" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Review changes" }).click();
  await expect(page.getByRole("alert")).toHaveText("Nothing has changed yet.");
  await page.getByLabel("Title", { exact: true }).fill("RN Badge Reel");
  await expect(page.getByText("13 of 140 characters.")).toBeVisible();
  await page.getByLabel("Tags", { exact: true }).fill("badge reel\nnurse gift\nrn gift");
  await shot(page, testInfo, "form");
  await page.getByRole("button", { name: "Review changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Send this change to Etsy?" });
  await expect(dialog.getByRole("button", { name: "Not now" })).toBeFocused();
  expect(posts).toEqual([{ action: "prepareEtsyChange", etsyListingId: "42", fields: { title: "RN Badge Reel", tags: ["badge reel", "nurse gift", "rn gift"] } }]);
  await shot(page, testInfo, "review");
  await dialog.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByText("The change is on Etsy.")).toBeVisible();
  expect(posts.at(-1)).toEqual({ action: "confirmEtsyChange", id: "c1", revision: 1, confirmEtsyChange: true });
  await shot(page, testInfo, "sent");
  await page.getByRole("button", { name: "Change back" }).click();
  await expect(page.getByRole("dialog", { name: "Send this change to Etsy?" }).or(page.getByRole("dialog"))).toBeVisible();
  expect(posts.at(-1)).toEqual({ action: "prepareEtsyChange", etsyListingId: "42", fields: { title: TITLE, tags: TAGS } });
});

test("a refused change shows Etsy's reason, and a refused edit keeps the form", async ({ page }) => {
  await open(page, "/listings/etsy%3A42", { changes: [change()] }, {
    confirmEtsyChange: (route, state) => { state.changes = [change({ status: "failed", issues: [{ message: "Etsy said: Title is bad" }] })]; return route.fulfill({ json: { changeId: "c1", status: "failed" } }); },
    prepareEtsyChange: (route) => route.fulfill({ status: 422, json: { error: "Title: Etsy allows & only once." } }),
  });
  await page.getByRole("button", { name: "Review and confirm" }).click();
  await page.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByRole("dialog")).toContainText("Etsy did not accept the change. Etsy said: Title is bad");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
  await page.getByRole("button", { name: "Edit listing" }).click();
  await page.getByLabel("Title", { exact: true }).fill("A & B & C");
  await page.getByRole("button", { name: "Review changes" }).click();
  await expect(page.getByRole("dialog")).toContainText("Etsy allows & only once.");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("A & B & C");
  await expect(page.locator("[data-etsy-error]")).toHaveText("Title: Etsy allows & only once.");
});

test("without Etsy's permission or the confirm permission nothing can be sent", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/listings/etsy%3A42", { changes: [change()], reconnect: "Etsy has not given this app permission to edit listings yet. Reconnect Etsy once and approve it there." });
  await expect(page.getByRole("button", { name: "Reconnect Etsy" })).toBeVisible();
  await page.getByRole("button", { name: "Review and confirm" }).click();
  await expect(page.getByRole("button", { name: "Confirm and send" })).toBeDisabled();
  await page.getByRole("button", { name: "Not now" }).click();
  await shot(page, testInfo, "phone");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await open(page, "/listings/etsy%3A42", { changes: [change()], canConfirm: false });
  await expect(page.getByRole("button", { name: "Discard" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review and confirm" })).toHaveCount(0);
});

test("each option's price is edited, reviewed and sent", async ({ page }, testInfo) => {
  const price = (name, value) => ({ id: `price:1=${name}`, label: `Price: ${name}`, kind: "money", group: "price", maxLength: null, maxItems: null, value });
  const prices = [price("Reel only", 1299), price('Reel "and" lanyard', 1899)];
  const fields = [{ id: "title", label: "Title", kind: "text", maxLength: 140, maxItems: null, value: TITLE }, { id: "description", label: "Description", kind: "longText", maxLength: 50000, maxItems: null, value: DESCRIPTION }, { id: "tags", label: "Tags", kind: "list", maxLength: null, maxItems: 13, maxItemLength: 20, value: TAGS }, ...prices];
  const sent = change({ changes: [{ field: prices[1].id, label: prices[1].label, kind: "money", before: 1899, after: 1999 }] });
  const { posts } = await open(page, "/listings/etsy%3A42", { fields, priceNote: null }, {
    prepareEtsyChange: (route, state) => { state.changes = [sent]; return route.fulfill({ json: { changeId: "c1" } }); },
    confirmEtsyChange: (route, state) => { state.changes = [{ ...sent, status: "incomplete", issues: [{ message: "More than the price changed on Etsy." }] }]; return route.fulfill({ json: { changeId: "c1", status: "incomplete" } }); },
  });
  await expect(page.getByText("$12.99")).toBeVisible();
  await page.getByRole("button", { name: "Edit listing" }).click();
  await page.getByLabel('Price: Reel "and" lanyard (USD)').fill("19.99");
  await shot(page, testInfo, "prices");
  await page.getByRole("button", { name: "Review changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Send this change to Etsy?" });
  await expect(dialog).toContainText("$18.99");
  await expect(dialog).toContainText("$19.99");
  await shot(page, testInfo, "price-review");
  expect(posts).toEqual([{ action: "prepareEtsyChange", etsyListingId: "42", fields: { [prices[1].id]: "19.99" } }]);
  await dialog.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByRole("dialog")).toContainText("More than the price changed on Etsy.");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
  await expect(page.getByText("Not complete")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change back" })).toBeVisible();
});

test("a listing whose prices can't be changed says why", async ({ page }) => {
  await open(page, "/listings/etsy%3A42", { priceNote: "Etsy did not share this listing's prices." });
  await page.getByRole("button", { name: "Edit listing" }).click();
  await expect(page.getByText("Etsy did not share this listing's prices.")).toBeVisible();
});

test("photos are added, replaced, moved, described and removed before a review", async ({ page }, testInfo) => {
  const svg = (color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${color}"/></svg>`)}`;
  const photo = (id, color) => ({ id, url: svg(color), alt: "" });
  const field = { id: "photos", label: "Photos", kind: "photos", group: "photos", maxLength: null, maxItems: null, value: [photo("1", "teal"), photo("2", "orange"), photo("3", "purple")] };
  const { posts, state } = await open(page, "/listings/etsy%3A42", {}, {
    startEtsyPhoto: (route) => route.fulfill({ json: { path: `up/${posts.length}.png`, upload: "/object/upload/sign/x" } }),
    prepareEtsyChange: (route, current, body) => { current.changes = [change({ changes: [{ field: "photos", label: "Photos", kind: "photos", before: field.value, after: body.fields.photos.map((entry) => ({ ...entry, url: svg("gray") })) }], issues: [{ message: 'A photo you remove is the one shown for "Blue".' }] })]; return route.fulfill({ json: { changeId: "c1" } }); },
  });
  state.fields.push(field);
  await page.route("**/storage/v1/**", (route) => route.fulfill({ json: {} }));
  await page.reload();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Edit listing" }).click();
  const file = (name, mimeType = "image/png") => ({ name, mimeType, buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await page.getByLabel("Alt text of photo 1").fill("Teal reel");
  await page.getByLabel("Position of photo 1").selectOption("1");
  await expect(page.getByLabel("Position of photo 2")).toBeFocused();
  await expect(page.getByLabel("Alt text of photo 2")).toHaveValue("Teal reel");
  await page.getByRole("button", { name: "Remove photo 3" }).click();
  await page.getByLabel("Replace photo 1").setInputFiles(file("new.png"));
  await expect(page.getByAltText("Photo 1", { exact: true })).toHaveAttribute("src", /^blob:/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel("Add photos").setInputFiles([file("a.png"), file("b.png")]);
  await expect(page.getByText("4 of 20 photos.")).toBeVisible();
  await page.getByLabel("Add photos").setInputFiles(file("c.webp", "image/webp"));
  await expect(page.locator("[data-etsy-error]")).toHaveText("Add JPEG or PNG photos.");
  await shot(page, testInfo, "photos");
  await page.getByRole("button", { name: "Review changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Send this change to Etsy?" });
  await expect(dialog).toContainText('shown for "Blue"');
  await shot(page, testInfo, "photo-review");
  expect(posts.at(-1).fields).toEqual({ photos: [{ upload: "up/1.png", alt: "" }, { id: "1", alt: "Teal reel" }, { upload: "up/2.png", alt: "" }, { upload: "up/3.png", alt: "" }] });
  await dialog.getByRole("button", { name: "Not now" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Edit listing" }).click();
  await page.locator("[data-etsy-photos]").scrollIntoViewIfNeeded();
  await shot(page, testInfo, "photos-phone");
});

test("photos are dragged into order, and the first one becomes the main photo", async ({ page }, testInfo) => {
  const svg = (color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${color}"/></svg>`)}`;
  const value = [["1", "teal"], ["2", "orange"], ["3", "purple"]].map(([id, color]) => ({ id, url: svg(color), alt: `Alt ${id}` }));
  const text = [{ id: "title", label: "Title", kind: "text", maxLength: 140, maxItems: null, value: TITLE }, { id: "description", label: "Description", kind: "longText", maxLength: 50000, maxItems: null, value: DESCRIPTION }, { id: "tags", label: "Tags", kind: "list", maxLength: null, maxItems: 13, maxItemLength: 20, value: TAGS }];
  await open(page, "/listings/etsy%3A42", { fields: [...text, { id: "photos", label: "Photos", kind: "photos", group: "photos", maxLength: null, maxItems: null, value }] });
  await page.getByRole("button", { name: "Edit listing" }).click();
  const alts = () => page.locator("[data-photo-alt]").evaluateAll((nodes) => nodes.map((node) => node.value));
  await page.getByAltText("Photo 3", { exact: true }).scrollIntoViewIfNeeded();
  const drag = async (grip, to, share) => {
    const start = await grip.boundingBox(); const end = await page.locator(".etsy-photos > li").nth(to).boundingBox();
    await page.mouse.move(start.x + 20, start.y + 10);
    await page.mouse.down();
    await page.mouse.move(end.x + 60, end.y + end.height * share, { steps: 5 });
  };
  await drag(page.getByAltText("Photo 3", { exact: true }), 0, 0.2);
  await expect(page.locator(".etsy-photos > li").first()).toHaveClass(/is-drop-before/);
  await shot(page, testInfo, "photos-drag");
  await page.mouse.up();
  expect(await alts()).toEqual(["Alt 3", "Alt 1", "Alt 2"]);
  await expect(page.getByLabel("Position of photo 1")).toBeFocused();
  await drag(page.locator("[data-photo-drag]").first(), 1, 0.8);
  await page.mouse.up();
  expect(await alts()).toEqual(["Alt 1", "Alt 3", "Alt 2"]);
  await expect(page.locator(".listings-drag-ghost")).toHaveCount(0);
});

test("options and choices are edited, with a photo for a choice", async ({ page }, testInfo) => {
  const svg = (color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${color}"/></svg>`)}`;
  const choice = (name, values = {}) => ({ name, isOn: true, photoId: null, photoUrl: null, ...values });
  const before = [
    { propertyId: 513, name: "Name Color", isCustom: true, setsPrice: false, choices: [choice("Red", { photoId: "1", photoUrl: svg("red") }), choice("Blue", { isOn: null })] },
    { propertyId: 200, name: "Primary color", isCustom: false, setsPrice: true, choices: [choice("Reel"), choice("Topper only")] },
  ];
  const photos = { id: "photos", label: "Photos", kind: "photos", group: "photos", maxLength: null, maxItems: null, value: [{ id: "1", url: svg("red"), alt: "" }, { id: "2", url: svg("navy"), alt: "" }] };
  const field = { id: "options", label: "Options", kind: "options", group: "options", maxLength: null, maxItems: null, value: before };
  const text = [{ id: "title", label: "Title", kind: "text", maxLength: 140, maxItems: null, value: TITLE }, { id: "description", label: "Description", kind: "longText", maxLength: 50000, maxItems: null, value: DESCRIPTION }, { id: "tags", label: "Tags", kind: "list", maxLength: null, maxItems: 13, maxItemLength: 20, value: TAGS }];
  const after = [{ ...before[0], name: "Text Color", choices: [before[0].choices[0], choice("Navy", { photoId: "2", photoUrl: svg("navy"), isOn: false })] }, { ...before[1], choices: [...before[1].choices, choice("Lanyard", { priceCents: 2150 })] }];
  const edit = [{ propertyId: 513, isNew: false, name: "Text Color", choices: [{ from: "Red", name: "Red", isOn: true, photoId: "1" }, { from: "Blue", name: "Navy", isOn: false, photoId: "2" }] }, { propertyId: 200, isNew: false, name: "Primary color", choices: [{ from: "Reel", name: "Reel", isOn: true, photoId: null }, { from: "Topper only", name: "Topper only", isOn: true, photoId: null }, { from: null, name: "Lanyard", isOn: true, photoId: null, priceCents: 2150 }] }];
  const waiting = change({ changes: [{ field: "options", label: "Options", kind: "options", before, after, edit }], issues: [{ message: '"Lanyard" will have no SKU.' }] });
  const { posts } = await open(page, "/listings/etsy%3A42", { fields: [...text, photos, field] }, {
    prepareEtsyChange: (route, state) => { state.changes = [waiting]; return route.fulfill({ json: { changeId: "c1" } }); },
    confirmEtsyChange: (route, state) => { state.changes = [{ ...waiting, status: "applied", appliedAt: "2026-12-29T18:00:01Z" }]; return route.fulfill({ json: { changeId: "c1", status: "applied" } }); },
    discardEtsyChange: (route, state) => { state.changes = []; return route.fulfill({ json: { changeId: "c1", status: "discarded" } }); },
  });
  await page.getByRole("button", { name: "Edit listing" }).click();
  await expect(page.getByLabel("Name of the option").nth(1)).toBeDisabled();
  await page.getByRole("button", { name: "Review changes" }).click();
  await expect(page.locator("[data-etsy-error]")).toHaveText("Nothing has changed yet.");
  await page.getByLabel("Name of the option").first().fill("Text Color");
  await page.getByLabel("Name of choice 2 of Name Color").fill("Navy");
  await page.getByLabel("Offered: Blue").selectOption("off");
  await expect(page.getByLabel("Offered: Navy")).toBeFocused();
  await page.getByLabel("Photo for Navy").selectOption("2");
  await page.getByRole("button", { name: "Add choice" }).nth(1).click();
  await expect(page.getByLabel("Name of choice 3 of Primary color")).toBeFocused();
  await page.keyboard.type("Lanyard");
  await page.getByPlaceholder("Price").fill("21.50");
  await page.getByRole("button", { name: "Add option" }).click();
  await expect(page.getByLabel("Name of the option").nth(2)).toBeFocused();
  await expect(page.getByRole("button", { name: "Add option" })).toBeDisabled();
  await page.getByRole("button", { name: "Remove option New option" }).click();
  await page.locator("[data-etsy-options]").evaluate((node) => node.scrollIntoView());
  await shot(page, testInfo, "options");
  await page.getByRole("button", { name: "Review changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Send this change to Etsy?" });
  await expect(dialog).toContainText("will have no SKU");
  await expect(dialog).toContainText("Lanyard, $21.50");
  await expect(page.locator("[data-etsy-error]")).toHaveCount(0);
  await shot(page, testInfo, "options-review");
  const sent = { options: [{ propertyId: 513, name: "Text Color", choices: [{ from: "Red", name: "Red", isOn: true, photoId: "1" }, { from: "Blue", name: "Navy", isOn: false, photoId: "2" }] }, { propertyId: 200, name: "Primary color", choices: [{ from: "Reel", name: "Reel", isOn: true, photoId: null }, { from: "Topper only", name: "Topper only", isOn: true, photoId: null }, { from: null, name: "Lanyard", isOn: true, photoId: null, price: "21.50" }] }] };
  expect(posts.at(-1).fields).toEqual(sent);
  // Editing the waiting change brings the same values back into the form.
  await dialog.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByPlaceholder("Price")).toHaveValue("21.50");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("[data-etsy-options]").evaluate((node) => node.scrollIntoView());
  await shot(page, testInfo, "options-phone");
  await page.getByRole("button", { name: "Review changes" }).click();
  expect(posts.at(-1).fields).toEqual(sent);
  await page.getByRole("button", { name: "Confirm and send" }).click();
  await page.getByRole("button", { name: "Change back" }).click();
  await expect.poll(() => posts.at(-1).fields).toEqual({ options: { undo: "c1" } });
});

test("the review marks only the choices that were changed, also when changing back", async ({ page }) => {
  const option = (propertyId, name, choices) => ({ propertyId, name, isCustom: true, setsPrice: false, choices: choices.map(([choice, isOn]) => ({ name: choice, isOn, photoId: null, photoUrl: null })) });
  const edit = (options, asked) => options.map((entry) => ({ propertyId: entry.propertyId, name: entry.name, choices: entry.choices.map(({ name, isOn }) => ({ from: name, name, isOn: asked[name] === undefined ? isOn : asked[name], photoId: null })) }));
  const allOn = [option(513, "Reel", [["Belt Clip", true], ["Lanyard", true]]), option(514, "Color", [["White", true], ["Mint", true]])];
  const clipOff = [option(513, "Reel", [["Belt Clip", false], ["Lanyard", true]]), option(514, "Color", [["White", null], ["Mint", null]])];
  const mintAsked = [allOn[0], option(514, "Color", [["White", true], ["Mint", null]])];
  const show = async (values, live = {}) => {
    const waiting = change({ changes: [{ field: "options", label: "Options", kind: "options", ...values }], issues: [] });
    await open(page, "/listings/etsy%3A42", { changes: [waiting], ...live }, {});
    const table = page.locator(".amazon-comparison").first();
    await expect(table).toBeVisible();
    return { marked: await table.locator("li.is-changed").allTextContents(), all: await table.locator("li").allTextContents() };
  };
  const off = await show({ before: allOn, after: clipOff, edit: edit(allOn, { "Belt Clip": false }) });
  expect(off.marked).toEqual(["Belt Clip", "Belt Clip (off)"]);
  expect(off.all).not.toContain("White (partly off)");
  expect((await show({ before: clipOff, after: allOn, edit: edit(allOn, {}), isUndo: true })).marked).toEqual(["Belt Clip (off)", "Belt Clip"]);
  // Asked for by itself, so it is a change.
  expect((await show({ before: mintAsked, after: allOn, edit: edit(allOn, {}) })).marked).toEqual(["Mint (partly off)", "Mint"]);
});
