import { expect, test } from "playwright/test";

const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const picture = (color) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="${color}"/></svg>`)}`;
const photo = (n, kind, color, flags = {}) => ({ id: id(n), kind, url: picture(color), selected: false, main: false, approved: false, ...flags });
const details = { packageLengthInches: 3, packageWidthInches: 2, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "T", partNumber: "P", specialFeature: "S", closureType: "Clip" };
const PHOTOS = [photo(1, "original", "teal", { selected: true, main: true, approved: true }), photo(2, "prepared", "plum"), photo(3, "original", "gold"), photo(4, "uploaded", "tomato", { selected: true, approved: true })];
function draftWith({ images = PHOTOS, removed = [], revision = 1, attempts = [], ...values } = {}) {
  const etsyPhotos = PHOTOS.filter((image) => image.kind === "original").map(({ id: photoId, url }) => ({ id: photoId, url, removed: removed.includes(photoId) }));
  return { id: "draft-1", revision, sourceTitle: "Badge", title: "Badge", description: "Description", bullets: ["1", "2", "3", "4", "5"], copyApproved: true, images, etsyPhotos, amazonProductionDetails: details, amazonProduction: { sku: "SKU-1", attempts, localIssues: [] }, ...values };
}
async function mount(page, first, respond, capabilities = {}) {
  const state = { draft: first, posts: [] };
  await page.route("**/api/listings**", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: route.request().url().includes("?id=") ? { draft: state.draft } : route.request().url().includes("?view") ? {} : { drafts: [state.draft], capabilities: { amazonProduction: true, amazonConfirm: true, ...capabilities } } });
    const body = route.request().postDataJSON(); state.posts.push(body);
    return respond(route, body, state);
  });
  await page.goto("/index.html");
  await page.evaluate(async () => {
    const { createListingsWorkspace } = await import("/src/listings-workspace.js");
    document.body.innerHTML = "<div><main></main></div>";
    window.workspace = createListingsWorkspace({ root: document.querySelector("main"), getAccessToken: () => "test-token" });
    await window.workspace.open();
  });
  return state;
}
const card = (page, n) => page.locator(`.listings-image:has([data-delete-image="${id(n)}"])`);

test("an uploaded photo that was never sent is deleted from the draft after one Confirm", async ({ page }, testInfo) => {
  const state = await mount(page, draftWith(), (route, body, current) => {
    if (body.action === "checkPhotoRemoval") return route.fulfill({ json: { listings: [] } });
    current.draft = draftWith({ images: PHOTOS.filter((image) => image.id !== body.imageId), revision: 2 });
    return route.fulfill({ json: { draft: current.draft } });
  });
  await page.locator(".listings-gallery").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("gallery.png"), fullPage: true });
  const button = page.getByRole("button", { name: "Delete photo 4" });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Delete this photo?" });
  await expect(dialog).toContainText("It can't be brought back.");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  expect(state.posts.map((body) => body.action)).toEqual(["checkPhotoRemoval"]);
  await button.click();
  await dialog.getByRole("button", { name: "Delete photo", exact: true }).click();
  await expect(card(page, 4)).toHaveCount(0);
  await expect(page.locator(".listings-image")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Delete photo 3" })).toBeFocused();
  expect(state.posts.at(-1)).toMatchObject({ action: "deleteImage", imageId: id(4), confirmDelete: true, revision: 1 });
});

test("Delete draft is offered only while nothing was sent", async ({ page }) => {
  const state = await mount(page, draftWith());
  const button = page.getByRole("button", { name: "Delete draft" });
  await expect(button).toBeVisible();
  const reopen = async (draft) => { state.draft = draft; await page.evaluate(async () => { window.workspace.reset(); await window.workspace.open(); }); };
  const sent = (status) => draftWith({ attempts: [{ id: "a", revision: 1, sku: "SKU-1", action: "submit", status, issues: [], createdAt: "2026-12-27T00:00:00Z" }] });
  for (const status of ["accepted", "unknown", "running"]) { await reopen(sent(status)); await expect(page.getByRole("heading", { name: "Amazon listing details" })).toBeVisible(); await expect(button).toHaveCount(0); }
  await reopen(sent("invalid"));
  await expect(button).toBeVisible();
  // The history the page gets is cut off, so the server says whether anything was sent.
  await reopen(draftWith({ amazonProduction: { sku: "SKU-1", attempts: [], localIssues: [], isSent: true } }));
  await expect(page.getByRole("heading", { name: "Amazon listing details" })).toBeVisible();
  await expect(button).toHaveCount(0);
});

test("a deleted Etsy photo stays in the Etsy details and can be put back, not included", async ({ page }, testInfo) => {
  await mount(page, draftWith(), (route, body, current) => {
    if (body.action === "checkPhotoRemoval") return route.fulfill({ json: { listings: [] } });
    current.draft = body.action === "deleteImage" ? draftWith({ images: PHOTOS.filter((image) => image.id !== id(3)), removed: [id(3)], revision: 2 }) : draftWith({ revision: 3 });
    return route.fulfill({ json: { draft: current.draft } });
  });
  await page.getByRole("button", { name: "Delete photo 3" }).click();
  await expect(page.getByRole("dialog")).toContainText("Your Etsy listing does not change.");
  await page.getByRole("button", { name: "Delete photo", exact: true }).click();
  await expect(card(page, 3)).toHaveCount(0);
  const etsy = page.locator(".listings-source-gallery");
  await expect(etsy).toContainText("Not in the Amazon photos");
  await page.screenshot({ path: testInfo.outputPath("etsy.png"), fullPage: true });
  await etsy.getByRole("button", { name: "Add Etsy photo 2 to Amazon photos" }).click();
  await expect(card(page, 3).getByRole("checkbox", { name: "Include" })).not.toBeChecked();
  await expect(etsy.getByRole("button", { name: /Add Etsy photo/ })).toHaveCount(0);
});

test("the main image, a variation's main photo, and unsaved drafts are stopped before any request", async ({ page }) => {
  const colors = { parentSku: "P", items: [{ name: "Gold", sku: "G", imageId: id(4) }, { name: "Pink", sku: "K", imageId: null }] };
  const state = await mount(page, draftWith({ amazonProductionDetails: { ...details, colors } }), (route) => route.abort());
  const ok = page.getByRole("button", { name: "OK", exact: true });
  await page.getByRole("button", { name: "Delete photo 1" }).click();
  await expect(page.getByRole("dialog", { name: "This photo can't be deleted yet" })).toContainText("Choose another main image");
  await ok.click();
  await expect(page.getByRole("button", { name: "Delete photo 1" })).toBeFocused();
  await page.getByRole("button", { name: "Delete photo 4" }).click();
  await expect(page.getByRole("dialog")).toContainText("main photo of Gold");
  await ok.click();
  await page.locator('[data-field="title"]').fill("Changed");
  await page.getByRole("button", { name: "Delete photo 2" }).click();
  await expect(page.getByRole("dialog")).toContainText("Save the draft before deleting a photo.");
  await ok.click();
  await expect(page.locator('[data-field="title"]')).toHaveValue("Changed");
  expect(state.posts).toEqual([]);
});

const LISTINGS = [{ sku: "G", name: "Gold", state: "check" }, { sku: "K", name: "Pink", state: "check" }, { sku: "P", name: "Main entry", state: "check" }];
const answer = (sku) => ({ sku, name: LISTINGS.find((entry) => entry.sku === sku).name, onAmazon: sku !== "P", replacesMain: false, current: [picture("teal"), picture("tomato"), picture("gold")], next: [picture("teal"), picture("gold")] });

test("a photo on Amazon is taken off every variation first, and a refused one can be tried again", async ({ page }, testInfo) => {
  let refuse = true; const taken = new Set();
  const state = await mount(page, draftWith(), (route, body, current) => {
    if (body.action === "checkPhotoRemoval") return route.fulfill({ json: body.sku ? { removal: answer(body.sku) } : { listings: LISTINGS.map((entry) => (taken.has(entry.sku) ? { ...entry, state: "removed" } : entry)) } });
    if (body.action === "sendPhotoRemoval") {
      if (body.sku === "K" && refuse) return route.fulfill({ status: 422, json: { error: "Amazon says no." } });
      taken.add(body.sku); return route.fulfill({ json: { removal: answer(body.sku) } });
    }
    current.draft = draftWith({ images: PHOTOS.slice(0, 3), revision: 2 });
    return route.fulfill({ json: { draft: current.draft } });
  });
  const button = page.getByRole("button", { name: "Delete photo 4" });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Delete this photo from the draft and from Amazon?" });
  await expect(dialog).toContainText("2 live Amazon listings: Gold, Pink");
  await expect(dialog.getByRole("heading", { name: "Gold: on Amazon now" })).toBeVisible();
  await expect(dialog).not.toContainText("Main entry");
  await page.waitForTimeout(300);
  await page.screenshot({ path: testInfo.outputPath("amazon.png") });
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(dialog.getByRole("button", { name: "Delete photo", exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.querySelector(".photo-delete-dialog").scrollWidth <= document.querySelector(".photo-delete-dialog").clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("amazon-phone.png") });
  expect(state.posts.some((body) => body.action === "sendPhotoRemoval")).toBe(false);
  await dialog.getByRole("button", { name: "Delete photo", exact: true }).click();
  const failed = page.locator("[data-listings-error-dialog]");
  await expect(failed).toContainText("Taken off: Gold. Not taken off: Pink: Amazon says no.");
  expect(state.posts.some((body) => body.action === "deleteImage")).toBe(false);
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(button).toBeFocused();
  refuse = false;
  await button.click();
  await expect(page.getByRole("dialog")).toContainText("Already taken off: Gold.");
  await page.getByRole("button", { name: "Delete photo", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Photo deleted" })).toContainText("It can take an hour or more to show.");
  expect(state.posts.slice(-2).map((body) => [body.action, body.sku])).toEqual([["sendPhotoRemoval", "K"], ["deleteImage", undefined]]);
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await page.locator(".listings-gallery").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("gallery-phone.png") });
});

test("a failed check changes nothing, and someone who can't confirm can't delete from Amazon", async ({ page }) => {
  let fail = true;
  const state = await mount(page, draftWith(), (route, body) => {
    if (!body.sku) return route.fulfill({ json: { listings: [LISTINGS[0]] } });
    return fail ? route.fulfill({ status: 409, json: { error: "The app can't tell for sure." } }) : route.fulfill({ json: { removal: answer("G") } });
  }, { amazonConfirm: false });
  const button = page.getByRole("button", { name: "Delete photo 4" });
  await button.click();
  await expect(page.locator("[data-listings-error-dialog]")).toContainText("The app can't tell for sure.");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(button).toBeEnabled();
  fail = false;
  await button.click();
  await expect(page.getByRole("dialog")).toContainText("your sign-in can't change Amazon listings");
  expect(state.posts.every((body) => body.action === "checkPhotoRemoval")).toBe(true);
});

test("the position of an included photo can be changed and is saved with the draft", async ({ page }, testInfo) => {
  const images = PHOTOS.map((image) => (image.id === id(3) ? { ...image, selected: true, approved: true } : image));
  const state = await mount(page, draftWith({ images }), (route, body, current) => {
    current.draft = draftWith({ images: body.changes.images, revision: 2 });
    return route.fulfill({ json: { draft: current.draft } });
  });
  await expect(card(page, 1)).toContainText("Position 1 (main)");
  await expect(card(page, 2)).not.toContainText("Position");
  await expect(card(page, 4).getByLabel("Position of photo 4")).toHaveValue("2");
  await card(page, 4).getByLabel("Position of photo 4").selectOption("2");
  const moved = card(page, 4).locator("[data-image-place]");
  await expect(moved).toHaveValue("1");
  await expect(moved).toBeFocused();
  await expect(card(page, 4).getByRole("checkbox", { name: "Approved" })).toBeChecked();
  await page.locator(".listings-images-card").screenshot({ path: testInfo.outputPath("photo-order.png") });
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Saved draft", { exact: true })).toBeVisible();
  expect((state.posts.at(-1).changes || {}).images.map((image) => image.id)).toEqual([id(1), id(4), id(3), id(2)]);
  await expect(moved).toHaveValue("1");
});

test("included photos are dragged into order with a mouse, and Escape cancels", async ({ page }, testInfo) => {
  const images = [...PHOTOS.map((image) => (image.id === id(3) ? { ...image, selected: true, approved: true } : image)), photo(5, "uploaded", "navy", { selected: true, approved: true })];
  await mount(page, draftWith({ images }), (route) => route.fulfill({ json: {} }));
  await page.evaluate(async () => { (await import("/src/photo-viewer.js")).createPhotoViewer({ root: document.querySelector("main") }); });
  const places = () => page.locator("[data-image-place]").evaluateAll((lists) => lists.map((list) => list.dataset.imagePlace));
  await page.locator(".listings-gallery").scrollIntoViewIfNeeded();
  const drag = async (from, to, side) => {
    const start = await card(page, from).locator(".photo-thumbnail").boundingBox(); const end = await card(page, to).boundingBox();
    await page.mouse.move(start.x + 40, start.y + 40);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width * side, end.y + 60, { steps: 5 });
  };
  await drag(5, 3, 0.2);
  await expect(card(page, 3)).toHaveClass(/is-drop-before/);
  await page.locator(".listings-images-card").screenshot({ path: testInfo.outputPath("dragging.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await places()).toEqual([id(3), id(4), id(5)]);
  await drag(5, 3, 0.2);
  await page.mouse.up();
  expect(await places()).toEqual([id(5), id(3), id(4)]);
  // The main image keeps the first place, and letting go never opens a photo.
  await drag(4, 1, 0.1);
  await page.mouse.up();
  expect(await places()).toEqual([id(4), id(5), id(3)]);
  await expect(page.locator(".listings-drag-ghost, dialog")).toHaveCount(0);
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await card(page, 4).locator(".photo-thumbnail").click();
  await expect(page.locator("dialog.photo-viewer")).toBeVisible();
});

test("a finger drags a photo by its handle on a phone", async ({ browser, baseURL }, testInfo) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const images = PHOTOS.map((image) => (image.id === id(3) ? { ...image, selected: true, approved: true } : image));
  await mount(page, draftWith({ images }), (route) => route.fulfill({ json: {} }));
  const handle = card(page, 4).locator("[data-photo-drag]");
  await card(page, 3).scrollIntoViewIfNeeded();
  await handle.scrollIntoViewIfNeeded();
  const start = await handle.boundingBox(); const end = await card(page, 3).boundingBox();
  const client = await context.newCDPSession(page);
  const touch = (type, x, y) => client.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const from = [start.x + 30, start.y + 10]; const to = [end.x + 10, end.y + 60];
  await touch("touchStart", ...from);
  for (let step = 1; step <= 6; step += 1) await touch("touchMove", from[0] + ((to[0] - from[0]) * step) / 6, from[1] + ((to[1] - from[1]) * step) / 6);
  await page.screenshot({ path: testInfo.outputPath("phone.png") });
  await touch("touchEnd");
  await expect(card(page, 4).locator("[data-image-place]")).toHaveValue("1");
  await context.close();
});
