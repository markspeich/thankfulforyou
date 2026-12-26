import { expect, test } from "playwright/test";
import sharp from "sharp";

const HOST = "https://photos.example.com";
const live = { sku: "TEACH", asin: "B0TEST", title: "Teacher Badge Reel", productType: "BADGE_HOLDER", buyable: true, regularPriceCents: 1999, salePriceCents: null, saleState: null, quantity: 25, fulfilledByAmazon: false, bullets: [], description: "", attributes: [], issues: [], suggestions: [], checkedAt: "2026-12-24T18:00:00Z", etsy: null, draftId: null };
const row = { key: "amazon:TEACH", title: "Teacher Badge Reel", sku: "TEACH", otherSkus: [], imageUrl: null, etsy: null, amazon: { sku: "TEACH", asin: "B0TEST", buyable: true, priceCents: 1999, regularPriceCents: null, quantity: 25, fulfilledByAmazon: false }, draft: null, matchState: "saved", problems: [], suggestions: [], needsAttention: false, etsyUnitsSold: null, isAddOn: false };

async function openListing(page, files, draft = null) {
  await page.addInitScript(() => { window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token"; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/batch-session", (route) => route.fulfill({ json: { workspace: { id: "w" }, batch: { id: "b", workspaceId: "w" } } }));
  await page.route("**/api/production-batch**", (route) => route.fulfill({ json: { batch: { id: "b", workspaceId: "w" }, orderItems: [] } }));
  await page.route("**/api/listings**", (route) => (new URL(route.request().url()).searchParams.get("view") === "catalog"
    ? route.fulfill({ json: { rows: [row], etsyListings: [], sources: ["shipstation", "etsy", "amazon"].map((source) => ({ source, fetchedAt: "2026-12-24T18:00:00Z", error: null })), warnings: [] } })
    : draft ? route.fulfill({ json: { draft, drafts: [draft], capabilities: { amazonProduction: true } } })
    : route.fulfill({ json: { listing: { ...live, images: Object.keys(files).map((name) => `${HOST}/${name}`) } } })));
  await page.route(`${HOST}/**`, async (route) => {
    const size = files[new URL(route.request().url()).pathname.slice(1)];
    if (!size) return route.abort();
    const [width, height, background] = size;
    return route.fulfill({ contentType: "image/png", body: await sharp({ create: { width, height, channels: 3, background } }).png().toBuffer() });
  });
  await page.goto(draft ? `/listings/${draft.id}` : "/listings");
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  if (!draft) await page.getByRole("link", { name: "For sale" }).click();
}

test("thumbnails show each photo's real size and open full screen", async ({ page }, testInfo) => {
  await openListing(page, { "main.png": [2400, 1800, "#4a90a4"], "small.png": [300, 200, "#c98b3f"], "tall.png": [900, 3000, "#7a5aa6"] });
  const photos = page.locator(".photo-gallery li");
  await expect(photos).toHaveText(["2400 × 1800 px", "300 × 200 px", "900 × 3000 px"]);
  await page.screenshot({ path: testInfo.outputPath("thumbnails.png") });

  await page.getByRole("button", { name: "View main photo full screen" }).click();
  const viewer = page.getByRole("dialog", { name: "Listing photo" });
  const status = viewer.getByRole("status");
  await expect(status).toHaveText("Main photo · 1 of 3 · 2400 × 1800 px");
  await expect(viewer.getByRole("button", { name: "Close" })).toBeFocused();
  expect(await viewer.boundingBox()).toEqual({ x: 0, y: 0, width: 1500, height: 1200 });
  const main = await viewer.getByRole("img", { name: "Main photo" }).boundingBox();
  expect(main.width / main.height).toBeCloseTo(4 / 3, 1);
  expect(main.width).toBeGreaterThan(1300);
  await page.screenshot({ path: testInfo.outputPath("viewer.png") });

  await page.keyboard.press("ArrowRight");
  await expect(status).toHaveText("Photo 2 · 2 of 3 · 300 × 200 px");
  expect((await viewer.getByRole("img").boundingBox()).width).toBe(300);
  await viewer.getByRole("button", { name: "Next photo" }).click();
  await expect(status).toHaveText("Photo 3 · 3 of 3 · 900 × 3000 px");
  const tall = await viewer.getByRole("img").boundingBox();
  expect(tall.y + tall.height).toBeLessThanOrEqual(1200);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(status).toContainText("3 of 3");

  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View photo 3 full screen" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.mouse.click(300, 600);
  await expect(viewer).toHaveCount(0);
});

test("a photo that does not load says so, and leaving the page closes the viewer", async ({ page }) => {
  await openListing(page, { "missing.png": null });
  await expect(page.locator(".photo-gallery li")).toHaveText("Photo did not load");
  await page.getByRole("button", { name: "View main photo full screen" }).click();
  const viewer = page.getByRole("dialog", { name: "Listing photo" });
  await expect(viewer.getByRole("alert")).toContainText("This photo did not load");
  await expect(viewer.getByRole("button", { name: "Next photo" })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Listings", level: 1 })).toBeVisible();
  await expect(viewer).toHaveCount(0);
});

test("the viewer fits a phone screen", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openListing(page, { "main.png": [2400, 1800, "#4a90a4"], "small.png": [300, 200, "#c98b3f"] });
  await page.getByRole("button", { name: "View main photo full screen" }).click();
  const viewer = page.getByRole("dialog", { name: "Listing photo" });
  await expect(viewer.getByRole("status")).toContainText("2400 × 1800 px");
  const image = await viewer.getByRole("img").boundingBox();
  expect(image.x).toBeGreaterThanOrEqual(0);
  expect(image.x + image.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath("phone.png") });
});

test("draft photos show their size and open full screen without losing edits", async ({ page }, testInfo) => {
  const image = (id, main) => ({ id, url: `${HOST}/${id}.png`, kind: "original", selected: true, main, approved: true });
  const draft = { id: "draft-1", revision: 1, sourceTitle: "Teacher Reel", title: "Teacher Reel", description: "", bullets: ["Personalized", "", "", "", ""], basePriceCents: 1999, images: [image("first", false), image("second", true)], warnings: [], facts: {} };
  await openListing(page, { "first.png": [2400, 1800, "#4a90a4"], "second.png": [300, 200, "#c98b3f"] }, draft);
  const sizes = page.locator(".listings-image [data-photo-size]");
  await expect(sizes).toHaveText(["2400 × 1800 px", "300 × 200 px"]);
  await page.locator("[data-field=title]").fill("Edited title");
  await page.locator("[data-image-main=first]").check();
  await expect(sizes).toHaveText(["2400 × 1800 px", "300 × 200 px"]);
  await page.locator("[data-image-main=second]").check();

  const thumbnail = page.getByRole("button", { name: "View photo 2 (main) full screen" });
  await thumbnail.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("draft.png") });
  await thumbnail.click();
  const viewer = page.getByRole("dialog", { name: "Listing photo" });
  await expect(viewer.getByRole("status")).toHaveText("Photo 2 (main) · 2 of 2 · 300 × 200 px");
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("status")).toHaveText("Photo 1 · 1 of 2 · 2400 × 1800 px");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View photo 1 full screen" })).toBeFocused();
  await expect(page.locator("[data-field=title]")).toHaveValue("Edited title");
  await expect(page.locator("[data-image-main=second]")).toBeChecked();
});

test("small pictures on the list open the full-size file, or the small one when that is missing", async ({ page }, testInfo) => {
  const etsy = "https://i.etsystatic.com/1/r/il/a/2"; const sku = row.sku;
  const rows = [{ ...row, imageUrl: `${etsy}/il_170x135.2_x.jpg` }, { ...row, key: "amazon:OTHER", title: "Other Reel", sku: "OTHER", imageUrl: `${etsy}/il_170x135.3_x.jpg`, amazon: { ...row.amazon, sku: "OTHER" } }];
  await openListing(page, {}, { id: "draft-1", images: [] });
  await page.route("**/api/listings**", (route) => route.fulfill({ json: { rows, etsyListings: [{ listingId: "9", title: "Teacher Etsy", url: "https://www.etsy.com/listing/9", skus: [sku], priceCents: 1999, imageUrl: `${etsy}/il_170x135.2_x.jpg` }], sources: [], warnings: [] } }));
  await page.route("https://i.etsystatic.com/**", async (route) => {
    const large = route.request().url().includes("fullxfull");
    if (large && route.request().url().includes(".3_x")) return route.abort();
    return route.fulfill({ contentType: "image/png", body: await sharp({ create: { width: large ? 2000 : 170, height: large ? 1600 : 135, channels: 3, background: "#4a90a4" } }).png().toBuffer() });
  });
  await page.goto("/listings");
  const thumbnail = page.getByRole("button", { name: "View photo of Teacher Badge Reel full screen" });
  await thumbnail.click();
  const viewer = page.getByRole("dialog", { name: "Listing photo" });
  await expect(viewer.getByRole("status")).toHaveText("Photo of Teacher Badge Reel · 2000 × 1600 px");
  await expect(viewer.getByRole("button", { name: "Next photo" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(thumbnail).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("list.png") });
  await page.getByRole("button", { name: "View photo of Other Reel full screen" }).click();
  await expect(viewer.getByRole("status")).toHaveText("Photo of Other Reel · 170 × 135 px");
});

test("photos of the variations and in their review open full screen", async ({ page }, testInfo) => {
  const image = (id, main) => ({ id, url: `${HOST}/${id}.png`, kind: "original", selected: true, main, approved: true });
  const item = (name, imageId) => ({ name, sku: `T-${name}`, imageId, priceCents: null, quantity: null });
  const entry = (role, index, name) => ({ role, index, name, sku: index === null ? "T-PARENT" : `T-${name}`, sent: false, canSend: true, checked: true, onAmazon: false, answer: { id: name, sku: name, action: "validate", status: "checked", revision: 1, issues: [], createdAt: "2026-12-24T18:00:00Z" } });
  const draft = { id: "draft-1", etsyListingId: "9", revision: 1, sourceTitle: "Reel", title: "Reel", description: "Text", bullets: ["1", "2", "3", "4", "5"], copyApproved: true, basePriceCents: 1999, images: [image("first", true), image("second", false)], warnings: [], facts: {},
    amazonProductionDetails: { packageLengthInches: 2, packageWidthInches: 3, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "T", partNumber: "T", specialFeature: "P", closureType: "Clip", quantity: 5, colors: { parentSku: "T-PARENT", items: [item("Silver", "first"), item("Gold", "second")] } },
    amazonProduction: { sku: "T", attempts: [], localIssues: [], group: { entries: [entry("parent", null, "Main entry"), entry("color", 0, "Silver"), entry("color", 1, "Gold")] } } };
  await openListing(page, { "first.png": [2400, 1800, "#4a90a4"], "second.png": [300, 200, "#c98b3f"] }, draft);
  const viewer = page.getByRole("dialog", { name: "Listing photo" });
  await page.getByRole("button", { name: "View etsy photo 2 full screen" }).click();
  await expect(viewer.getByRole("status")).toHaveText("Etsy photo 2 · 2 of 2 · 300 × 200 px");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "View main photo of Gold full screen" }).click();
  await expect(viewer.getByRole("status")).toHaveText("Main photo of Gold · 300 × 200 px");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Review and create on Amazon" }).click();
  const review = page.getByRole("dialog", { name: "Create 3 Amazon listings?" });
  await review.getByRole("button", { name: "View main photo of Silver full screen" }).click();
  await expect(viewer.getByRole("status")).toHaveText("Main photo of Silver · 2400 × 1800 px");
  await page.screenshot({ path: testInfo.outputPath("over-review.png") });
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0); await expect(review).toBeVisible();
  await expect(review.getByRole("button", { name: "View main photo of Silver full screen" })).toBeFocused();
});
