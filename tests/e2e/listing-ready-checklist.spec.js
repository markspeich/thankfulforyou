import { expect, test } from "playwright/test";

const REEL = { packageLengthInches: 2, packageWidthInches: 3, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "Thankful For You", partNumber: "TFY-010", specialFeature: "Personalized", closureType: "Clip", quantity: 500 };
const attempt = (status, action = "validate", values = {}) => ({ id: `${action}-${status}`, sku: "sku", action, status, revision: 1, createdAt: "2026-12-24T18:00:00Z", issues: [], ...values });
const draft = (values = {}) => ({ id: "d1", etsyListingId: "4357670739", revision: 1, title: "Nurse badge reel", description: "Description", bullets: ["1", "2", "3", "4", "5"], copyApproved: true, customizationCheck: null, images: [{ id: "i1", url: "https://example.com/image.jpg", selected: true, main: true, approved: true }], amazonProductionDetails: REEL, amazonProduction: { sku: "sku", attempts: [], localIssues: [] }, ...values });
const submitted = (values = {}) => draft({ amazonProduction: { sku: "sku", attempts: [attempt("accepted", "submit")], localIssues: [] }, ...values });
const offer = (values = {}) => ({ sku: "sku", found: true, checkedAt: "2026-12-24T18:30:00Z", buyable: false, priceCents: null, quantity: null, missing: ["price", "quantity"], step: "first", sendQuantity: 1, needsCustomization: true, problems: [], photos: { count: 1, mainShown: true }, canConfirm: true, change: null, ...values });
const raise = (values = {}) => offer({ missing: [], step: "raise", sendQuantity: 500, priceCents: 1999, quantity: 1, buyable: true, ...values });
const CHECK = { userId: "u", by: "paula@example.com", at: "2026-12-24T19:00:00Z" };

async function mount(page, current, { live = offer(), respond = (route) => route.abort(), customizationType = null, ads = { advertised: [] } } = {}) {
  const state = { offer: live, check: current.customizationCheck, posts: [] };
  await page.route("**/api/listings?**", (route) => {
    const view = new URL(route.request().url()).searchParams.get("view");
    if (view === "amazonOffer") return state.offer.error ? route.fulfill({ status: 502, json: state.offer }) : route.fulfill({ json: { offer: state.offer, customizationCheck: state.check } });
    return route.fulfill({ json: view === "amazonProductTypes" ? { types: [] } : { requirements: { productType: "BADGE_HOLDER", fields: [], details: {}, unsupported: [] } } });
  });
  await page.route("**/api/amazon-ads", (route) => route.fulfill(ads.error ? { status: 502, json: ads } : { json: ads }));
  await page.route("**/api/listings", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { drafts: [current], capabilities: { amazonProduction: true } } });
    const body = route.request().postDataJSON(); state.posts.push(body);
    return respond(route, body, state);
  });
  await page.goto("/index.html");
  await page.evaluate(async ([customizationType]) => {
    const { createListingsWorkspace } = await import("/src/listings-workspace.js");
    document.body.innerHTML = "<main></main>";
    window.workspace = createListingsWorkspace({ root: document.querySelector("main"), getAccessToken: () => "test-token" });
    await window.workspace.open();
    window.workspace.setCustomizationType("d1", customizationType);
  }, [customizationType]);
  return state;
}
const card = (page) => page.getByRole("region", { name: "Ready to sell?" });
const line = (page, id) => page.locator(`[data-ready-line="${id}"]`);
const tick = (page) => card(page).getByRole("checkbox", { name: "Customization done in Seller Central" });

test("the list follows the draft and leads to what is missing", async ({ page }, testInfo) => {
  await mount(page, draft({ copyApproved: false, bullets: ["1", "2", "", "4", "5"], amazonProductionDetails: { ...REEL, closureType: "" } }));
  await expect(card(page)).toContainText("1 of 11 done");
  await expect(line(page, "copy")).toContainText("Add 1 more bullet.");
  await line(page, "copy").getByRole("button").click();
  await expect(page.getByLabel("Bullet 3")).toBeFocused();
  await page.getByLabel("Bullet 3").fill("3");
  await expect(line(page, "copy")).toContainText("Done");
  await line(page, "approved").getByRole("button").click();
  await expect(page.locator("[data-copy-approved]")).toBeFocused();
  await page.locator("[data-copy-approved]").check();
  await expect(line(page, "approved")).toContainText("Done");
  await line(page, "details").getByRole("button").click();
  await expect(page.locator('[data-production-detail="closureType"]')).toBeFocused();
  await expect(line(page, "validated")).toContainText("Save the draft, then validate it.");
  await expect(line(page, "buyable")).toContainText("Not checked yet");
  await expect(tick(page)).toBeDisabled();
  const title = `${"Personalized ".repeat(6)}reel`;
  await page.locator('[data-field="title"]').fill(title);
  await expect(line(page, "copy")).toContainText("82 characters, counting spaces");
  await expect(line(page, "copy")).toContainText("Done");
  await page.screenshot({ path: testInfo.outputPath("before.png"), fullPage: true });
});

test("a new draft without copy shows the list and the product type right away", async ({ page }, testInfo) => {
  await mount(page, draft({ bullets: ["", "", "", "", ""], copyApproved: false, images: [{ id: "i1", url: "https://example.com/image.jpg", selected: true, main: true, approved: false }] }));
  await expect(line(page, "copy")).toContainText("Add 5 more bullets.");
  await expect(page.getByLabel(/^Product type/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Validate with Amazon" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("new-draft.png"), fullPage: true });
});

test("a long title does not stop creation", async ({ page }) => {
  await mount(page, draft({ title: "a".repeat(90), amazonProduction: { sku: "sku", localIssues: [], attempts: [attempt("checked")] } }));
  await expect(line(page, "copy")).toContainText("90 characters");
  await expect(line(page, "validated")).toContainText("Passed on December 24");
  await expect(page.getByRole("button", { name: "Create inactive Amazon listing", exact: true })).toBeEnabled();
});

test("the customization tick is saved, keeps unsaved text, and raising the quantity does not ask again", async ({ page }, testInfo) => {
  const change = { id: "c1", revision: 1, status: "ready", issues: [], needsCustomizationCheck: true, changes: [{ field: "quantity", label: "Quantity", kind: "integer", before: 1, after: 500 }] };
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const state = await mount(page, submitted(), { live: raise(), respond: async (route, body, current) => {
    if (body.action === "saveCustomizationCheck") { await gate; current.check = body.checked ? CHECK : null; return route.fulfill({ json: { customizationCheck: current.check } }); }
    if (body.action === "prepareAmazonOffer") return route.fulfill({ json: { offer: raise({ change }), customizationCheck: current.check } });
    current.offer = offer({ missing: [], step: null, priceCents: 1999, quantity: 500, buyable: true });
    return route.fulfill({ json: { changeId: "c1", status: "accepted", customizationCheck: current.check } });
  } });
  await expect(line(page, "offer")).toContainText("Done");
  await expect(line(page, "stock")).toContainText("Amazon has only the first unit.");
  await expect(card(page)).toContainText("Last checked with Amazon on December 24");
  await page.locator('[data-field="title"]').fill("Unsaved title");
  await tick(page).click();
  await expect(page.getByRole("dialog")).toContainText("Saving the customization tick...");
  release();
  await expect(line(page, "customization")).toContainText("Marked done by paula@example.com on December 24");
  await expect(tick(page)).toBeFocused();
  await expect(page.locator('[data-field="title"]')).toHaveValue("Unsaved title");
  expect(state.posts).toEqual([{ action: "saveCustomizationCheck", id: "d1", checked: true }]);
  await page.locator('[data-field="title"]').fill("Nurse badge reel");
  await page.locator("[data-copy-approved]").check();
  await page.screenshot({ path: testInfo.outputPath("after.png"), fullPage: true });
  await line(page, "stock").getByRole("button").click();
  await expect(page.locator('[data-action="offer-prepare"]')).toBeFocused();
  await page.keyboard.press("Enter");
  const review = page.getByRole("dialog", { name: "Raise the quantity?" });
  await expect(review).toContainText("Marked done by paula@example.com");
  await expect(review.getByRole("checkbox")).toHaveCount(0);
  await review.getByRole("button", { name: "Confirm and send" }).click();
  await page.getByRole("button", { name: "OK", exact: true }).click();
  expect(state.posts.at(-1)).toMatchObject({ action: "confirmAmazonChange", draftId: "d1", customizationReady: false });
  await expect(card(page)).toContainText("11 of 11 done");
});

test("the sale shows its price and end date, and leads to the Amazon listing without one", async ({ page }, testInfo) => {
  const live = offer({ missing: [], step: null, priceCents: 1999, quantity: 500, buyable: true, sale: null });
  const state = await mount(page, submitted({ customizationCheck: CHECK }), { live });
  await expect(line(page, "sale")).toContainText("Not yet");
  await expect(line(page, "sale").getByRole("link", { name: "Open the Amazon listing" })).toHaveAttribute("href", "/listings/amazon%3Asku");
  await expect(card(page)).toContainText("11 of 11 done");
  await card(page).screenshot({ path: testInfo.outputPath("no-sale.png") });
  state.offer = { ...live, sale: { state: "active", priceCents: 1599, startsAt: "2026-12-27", endsAt: "2027-01-31" } };
  await card(page).getByRole("button", { name: "Check Amazon again" }).click();
  await expect(line(page, "sale")).toContainText("Done");
  await expect(line(page, "sale")).toContainText("$15.99 until January 31, 2027. Regular price $19.99.");
  await expect(line(page, "sale").getByRole("link")).toHaveCount(0);
  await card(page).screenshot({ path: testInfo.outputPath("on-sale.png") });
});

test("a tick in the quantity review shows on the list", async ({ page }) => {
  const change = { id: "c1", revision: 1, status: "ready", issues: [], needsCustomizationCheck: true, changes: [{ field: "quantity", label: "Quantity", kind: "integer", before: 1, after: 500 }] };
  await mount(page, submitted(), { live: raise(), respond: (route, body, current) => {
    if (body.action === "prepareAmazonOffer") return route.fulfill({ json: { offer: raise({ change }), customizationCheck: null } });
    current.check = CHECK;
    return route.fulfill({ json: { changeId: "c1", status: "accepted", customizationCheck: CHECK } });
  } });
  await page.getByRole("button", { name: "Raise the quantity to 500" }).click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: "Confirm and send" }).click();
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(tick(page)).toBeChecked();
});

test("the customization can only be ticked after the listing is offered for sale", async ({ page }) => {
  await mount(page, submitted());
  await expect(line(page, "offer")).toContainText("Amazon has no price or quantity yet.");
  await expect(line(page, "customization")).toContainText("Offer 1 unit for sale first.");
  await expect(tick(page)).toBeDisabled();
});

test("a failed tick is explained and undone, and Amazon can be asked again", async ({ page }, testInfo) => {
  const state = await mount(page, submitted(), { live: { error: "Amazon is busy." }, respond: (route) => route.fulfill({ status: 409, json: { error: "This draft changed. Reload it and try again." } }) });
  await expect(line(page, "problems")).toContainText("Not checked yet");
  await tick(page).click();
  await expect(page.getByRole("dialog")).toContainText("This draft changed. Reload it");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(tick(page)).not.toBeChecked();
  await expect(tick(page)).toBeFocused();
  state.offer = offer({ missing: [], step: null, problems: ["The main photo was rejected."], photos: { count: 0, mainShown: false } });
  await card(page).getByRole("button", { name: "Check Amazon again" }).click();
  await expect(line(page, "problems")).toContainText("The main photo was rejected.");
  await expect(line(page, "live-photos")).toContainText("Missing");
  await expect(card(page).getByRole("button", { name: "Check Amazon again" })).toBeFocused();
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await card(page).screenshot({ path: testInfo.outputPath("phone.png") });
});

test("a product without customization needs no tick", async ({ page }) => {
  await mount(page, submitted(), { customizationType: "none" });
  await expect(line(page, "customization")).toContainText("Not needed");
  await expect(tick(page)).toHaveCount(0);
});

test("links in the list stay readable under the mouse and while Amazon is read", async ({ page }) => {
  await mount(page, submitted({ copyApproved: false, bullets: ["1", "", "3", "4", "5"] }));
  await expect(card(page)).toContainText("Last checked with Amazon");
  const look = (node) => { const { color, backgroundColor } = getComputedStyle(node); return { color, backgroundColor }; };
  const readable = { color: "rgb(0, 103, 100)", backgroundColor: "rgba(0, 0, 0, 0)" };
  const links = card(page).locator(".catalog-link-button");
  expect(await links.count()).toBeGreaterThan(3);
  for (const link of await links.all()) {
    await link.hover();
    expect(await link.evaluate(look)).toEqual(readable);
  }
  await page.route("**/api/listings?view=amazonOffer**", () => {});
  await page.route("**/api/amazon-ads", () => {});
  const again = card(page).getByRole("button", { name: "Check Amazon again" });
  await again.click();
  await expect(again).toBeDisabled();
  expect((await again.evaluate(look)).backgroundColor).toBe("rgba(0, 0, 0, 0)");
});

test("the ad campaign shows on its own and is read again with Check Amazon again", async ({ page }, testInfo) => {
  const answer = { error: "Amazon Ads is limiting requests right now. Try again in a few minutes." };
  await mount(page, submitted(), { live: raise({ asin: "B0A" }), ads: answer });
  const ads = line(page, "ads");
  await expect(ads).toContainText("Not checked yet");
  await expect(ads).toContainText("limiting requests");
  await expect(line(page, "buyable")).toContainText("Done");
  const again = card(page).getByRole("button", { name: "Check Amazon again" });
  delete answer.error; answer.advertised = [];
  await again.click();
  await expect(ads).toContainText("Not yet");
  answer.advertised = [{ productId: "B0A", campaignId: "1", campaignName: "Counselor Badge Reel", pausedBy: null }, { productId: "B0A", campaignId: "2", campaignName: "Gifts", pausedBy: "campaign" }];
  await again.click();
  await expect(ads).toContainText("Counselor Badge Reel: Running");
  await expect(ads).toContainText("Gifts: Paused");
  await expect(ads.getByRole("link", { name: "Open Amazon Ads" })).toHaveAttribute("href", "/amazon-ads");
  await card(page).screenshot({ path: testInfo.outputPath("ads.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await ads.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("ads-phone.png") });
});
