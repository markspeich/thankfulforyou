import { expect, test } from "playwright/test";

const REEL = { packageLengthInches: 2, packageWidthInches: 3, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "Thankful For You", partNumber: "TFY-010", specialFeature: "Personalized", closureType: "Clip", quantity: 500 };
const TINTS = { silver: "#b9bec6", gold: "#d5a942", pink: "#e58fb0", chart: "#7fb7b4" };
const photo = (id, values = {}) => ({ id, url: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${TINTS[id]}"/></svg>`)}`, selected: true, main: false, approved: true, ...values });
const color = (name, imageId, values = {}) => ({ name, sku: `4648-${name.toUpperCase()}`, imageId, priceCents: null, quantity: null, ...values });
const GROUP = { parentSku: "4648-PARENT", items: [color("Silver", "silver"), color("Gold", "gold", { priceCents: 2199, quantity: 40 })] };
const draft = (values = {}) => ({ id: "d1", etsyListingId: "4648", revision: 1, title: "Cow badge reel", sourceTitle: "Cow badge reel", description: "Description", bullets: ["1", "2", "3", "4", "5"], basePriceCents: 1999, copyApproved: true, images: [photo("silver", { main: true }), photo("gold"), photo("pink"), photo("chart")], amazonProductionDetails: { ...REEL, colors: GROUP }, ...values });
const single = () => draft({ amazonProductionDetails: REEL });
const error = (message) => ({ code: "1", severity: "ERROR", message, attributeNames: [] });

/** A server that remembers what was saved, checked, and sent, with an Amazon that answers per SKU. */
async function mount(page, current, { sent = [], onAmazon = [], answers = {}, listings = {}, options = [], gate = null } = {}) {
  const state = { draft: current, sent: new Set(sent), onAmazon: new Set(onAmazon), log: new Map(), posts: [], checks: {}, answers, listings, options, gate };
  const describe = () => {
    const { colors } = state.draft.amazonProductionDetails;
    const entries = colors ? [{ role: "parent", index: null, sku: colors.parentSku, name: "Main entry" }, ...colors.items.map(({ sku, name }, index) => ({ role: "color", index, sku, name }))] : [];
    const group = colors ? { entries: entries.map((entry) => { const answer = state.log.get(entry.sku) || null; const isSent = state.sent.has(entry.sku); return { ...entry, sent: isSent, canSend: !isSent, onAmazon: state.onAmazon.has(entry.sku), checked: !isSent && answer?.status === "checked" && answer.revision === state.draft.revision, answer }; }) } : undefined;
    return { ...state.draft, colorChecks: state.checks, amazonProduction: { sku: "4648", attempts: [], localIssues: [], group } };
  };
  const offerFor = (sku, values = {}) => ({ sku, found: true, checkedAt: "2026-12-24T18:30:00Z", buyable: false, priceCents: null, quantity: null, missing: ["price", "quantity"], step: "first", sendQuantity: 1, needsCustomization: true, problems: [], photos: { count: 2, mainShown: true }, canConfirm: true, change: null, ...state.listings[sku], ...values });
  await page.route("**/api/listings?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("view") === "amazonOffer") return route.fulfill({ json: { offer: offerFor(params.get("sku")), customizationCheck: null } });
    return route.fulfill({ json: params.get("view") === "amazonProductTypes" ? { types: [] } : { requirements: { productType: "BADGE_HOLDER", fields: [], details: {}, unsupported: [] } } });
  });
  await page.route("**/api/amazon-ads", (route) => route.fulfill({ json: { advertised: [] } }));
  await page.route("**/api/listings", async (route) => {
    const method = route.request().method();
    if (method === "GET") return route.fulfill({ json: { drafts: [describe()], capabilities: { amazonProduction: true } } });
    const body = route.request().postDataJSON(); state.posts.push(body);
    if (method === "PATCH") { state.draft = { ...state.draft, ...body.changes, revision: state.draft.revision + 1 }; return route.fulfill({ json: { draft: describe() } }); }
    if (state.gate) await state.gate;
    const { action, sku } = body;
    if (action === "readEtsyOptions") return route.fulfill({ json: { options: state.options } });
    if (action === "saveCustomizationCheck") { state.checks = { ...state.checks, [sku]: body.checked ? { userId: "u", by: "paula@example.com", at: "2026-12-24T19:00:00Z" } : undefined }; return route.fulfill({ json: { customizationCheck: state.checks[sku] || null } }); }
    if (action === "prepareAmazonOffer") {
      const isRaise = offerFor(sku).step === "raise";
      return route.fulfill({ json: { offer: offerFor(sku, { change: { id: `change-${sku}`, revision: 1, status: "ready", issues: [], isFirstUnit: !isRaise, changes: isRaise ? [{ field: "quantity", label: "Quantity", kind: "integer", before: 1, after: 500 }] : [{ field: "price", label: "Price", kind: "money", before: null, after: 1999 }, { field: "quantity", label: "Quantity", kind: "integer", before: null, after: 1 }] } }), customizationCheck: null } });
    }
    if (action === "confirmAmazonChange") { state.listings[sku] = { missing: [], step: state.listings[sku]?.step === "raise" ? null : "raise", sendQuantity: 500, priceCents: 1999, quantity: state.listings[sku]?.step === "raise" ? 500 : 1, buyable: true }; return route.fulfill({ json: { changeId: body.id, status: "accepted", customizationCheck: null } }); }
    const kind = { validateAmazonProduction: "validate", submitAmazonProduction: "submit", reconcileAmazonProduction: "reconcile" }[action];
    const failure = state.answers[`${kind}:${sku}`];
    if (kind === "submit" && !failure) state.sent.add(sku);
    if (kind === "reconcile") state.onAmazon.add(sku);
    state.log.set(sku, { id: `${kind}-${sku}`, sku, action: kind, revision: state.draft.revision, status: failure ? "invalid" : { validate: "checked", submit: "accepted", reconcile: "inactive" }[kind], issues: failure ? [error(failure)] : [], createdAt: "2026-12-24T18:00:00Z" });
    return route.fulfill({ json: { draft: describe() } });
  });
  await page.goto("/index.html");
  await page.evaluate(async () => {
    const { createListingsWorkspace } = await import("/src/listings-workspace.js");
    document.body.innerHTML = "<main></main>";
    window.workspace = createListingsWorkspace({ root: document.querySelector("main"), getAccessToken: () => "test-token" });
    await window.workspace.open();
  });
  return state;
}
const colorsCard = (page) => page.getByRole("region", { name: "Variations" });
const statusOf = (page, name) => page.locator("[class~=amazon-production-card] .color-statuses").first().locator("li").filter({ has: page.getByText(name, { exact: true }) });
const ok = async (page) => { await page.getByRole("button", { name: "OK", exact: true }).click(); await expect(page.getByRole("dialog")).toHaveCount(0); };
const sentTo = (state, action) => state.posts.filter((post) => post.action === action).map((post) => post.sku);
const pickerOf = (card) => card.getByRole("button", { name: /^(Choose|Change) the main photo/ });
const choosePhoto = async (page, card, number) => { await pickerOf(card).click(); await card.getByRole("button", { name: new RegExp(`^Photo ${number}\\b`) }).click(); };
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("a draft becomes a color group with the options from Etsy", async ({ page }, testInfo) => {
  const state = await mount(page, single(), { options: [{ name: "Reel Type", values: [{ name: "Clip", sku: "" }] }, { name: "Color", values: [{ name: "Mirror Silver", sku: "" }, { name: "Mirror Gold", sku: "COW-GOLD" }] }] });
  const toggle = page.getByRole("checkbox", { name: "This product has variations" });
  await expect(page.getByLabel("Main entry SKU")).toHaveCount(0);
  await toggle.check();
  await expect(page.getByRole("checkbox", { name: "This product has variations" })).toBeFocused();
  await expect(page.getByLabel("Main entry SKU")).toHaveValue("4648-PARENT");
  await page.getByRole("button", { name: "Load variations from Etsy" }).click();
  const silver = page.getByRole("group", { name: "Mirror Silver" }); const gold = page.getByRole("group", { name: "Mirror Gold" });
  await expect(silver.getByLabel("SKU")).toHaveValue("4648-MIRROR-SILVER");
  await expect(gold.getByLabel("SKU")).toHaveValue("COW-GOLD");
  await choosePhoto(page, silver, 1); await choosePhoto(page, gold, 2);
  await expect(gold.getByRole("button", { name: "View main photo of Mirror Gold full screen" })).toBeVisible();
  await gold.getByLabel("Price (USD)").fill("21.5"); await gold.getByLabel("Quantity").fill("40");
  await page.getByRole("button", { name: "Add a variation" }).click();
  await page.keyboard.type("Pink");
  const pink = colorsCard(page).getByRole("listitem").nth(2);
  await expect(pink.getByLabel("SKU")).toHaveValue("4648-PINK");
  await pink.getByLabel("SKU").fill("COW-PINK"); await pink.getByLabel("Variation", { exact: true }).fill("Rose");
  await expect(pink.getByLabel("SKU")).toHaveValue("COW-PINK");
  await pink.getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Saved draft", { exact: true })).toBeVisible();
  expect(state.posts.at(-1).changes.amazonProductionDetails.colors).toEqual({ parentSku: "4648-PARENT", items: [
    { name: "Mirror Silver", sku: "4648-MIRROR-SILVER", imageId: "silver", priceCents: null, quantity: null }, { name: "Mirror Gold", sku: "COW-GOLD", imageId: "gold", priceCents: 2150, quantity: 40 }] });
  await expect(statusOf(page, "Mirror Gold")).toContainText("Not checked yet");
  await page.screenshot({ path: testInfo.outputPath("editor.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await fits(page)).toBe(true);
  await colorsCard(page).screenshot({ path: testInfo.outputPath("editor-phone.png") });
});

test("another Etsy option can be chosen when none is called color", async ({ page }) => {
  await mount(page, single(), { options: [{ name: "Finish", values: [{ name: "Matte", sku: "" }] }, { name: "Size", values: [{ name: "L", sku: "" }] }] });
  await page.getByRole("checkbox", { name: "This product has variations" }).check();
  await page.getByRole("button", { name: "Load variations from Etsy" }).click();
  await expect(colorsCard(page)).toContainText("Which Etsy option has the variations?");
  await page.getByRole("button", { name: "Finish (1)" }).click();
  await expect(page.getByRole("group", { name: "Matte" })).toBeVisible();
});

test("validation points at an unfinished color before it asks Amazon", async ({ page }, testInfo) => {
  const state = await mount(page, draft({ amazonProductionDetails: { ...REEL, colors: { parentSku: "4648-PARENT", items: [color("Silver", "silver"), color("Gold", null, { priceCents: 0 })] } } }));
  await page.getByRole("button", { name: "Validate with Amazon" }).click();
  await expect(page.getByRole("dialog")).toContainText("Gold: choose its main photo.");
  await ok(page);
  const gold = page.getByRole("group", { name: "Gold" });
  const picker = gold.getByRole("button", { name: "Choose the main photo of Gold" });
  await expect(picker).toBeFocused();
  await expect(picker).toHaveAttribute("aria-invalid", "true");
  await expect(gold).toContainText("valid price");
  expect(state.posts).toEqual([]);
  await colorsCard(page).screenshot({ path: testInfo.outputPath("problems.png") });
});

test("one check covers every color, and one Confirm creates them in order", async ({ page }, testInfo) => {
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const state = await mount(page, draft(), { gate, answers: { "validate:4648-GOLD": "The main photo is too small." } });
  await expect(page.getByRole("button", { name: "Review and create on Amazon" })).toBeDisabled();
  await page.getByRole("button", { name: "Validate with Amazon" }).click();
  await expect(page.getByRole("dialog")).toContainText("Checking Main entry (1 of 3)");
  release();
  await expect(page.getByRole("dialog")).toContainText("Gold: The main photo is too small.");
  await ok(page);
  expect(sentTo(state, "validateAmazonProduction")).toEqual(["4648-PARENT", "4648-SILVER", "4648-GOLD"]);
  await expect(statusOf(page, "Silver")).toContainText("Check passed");
  await expect(statusOf(page, "Gold")).toContainText("Has a problem");
  await expect(page.getByRole("button", { name: "Review and create on Amazon" })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("validated.png"), fullPage: true });
  state.answers = {};
  await page.getByRole("button", { name: "Validate with Amazon" }).click();
  await expect(page.getByRole("dialog")).toContainText("Nothing was created"); await ok(page);
  await page.getByRole("button", { name: "Review and create on Amazon" }).click();
  const review = page.getByRole("dialog", { name: "Create 3 Amazon listings?" });
  await expect(review).toContainText("4648-PARENT"); await expect(review).toContainText("$21.99, 40 units later"); await expect(review).toContainText("3 photos");
  await page.screenshot({ path: testInfo.outputPath("review.png") });
  await review.getByRole("button", { name: "Not now" }).click();
  expect(sentTo(state, "submitAmazonProduction")).toEqual([]);
  await expect(page.getByRole("button", { name: "Review and create on Amazon" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Confirm and create" }).click();
  await expect(page.getByRole("dialog")).toContainText("Amazon accepted the main entry and every variation"); await ok(page);
  expect(sentTo(state, "submitAmazonProduction")).toEqual(["4648-PARENT", "4648-SILVER", "4648-GOLD"]);
  await expect(page.getByRole("checkbox", { name: "This product has variations" })).toBeDisabled();
  await expect(page.getByLabel("Main entry SKU")).toBeDisabled();
});

test("a refused color stops the rest, and only the missing ones are sent later", async ({ page }, testInfo) => {
  const state = await mount(page, draft(), { answers: { "submit:4648-SILVER": "Amazon refused this color." } });
  const run = async (name) => { await page.getByRole("button", { name }).click(); };
  await run("Validate with Amazon"); await ok(page);
  await run("Review and create on Amazon"); await run("Confirm and create");
  await expect(page.getByRole("dialog")).toContainText("Silver: Amazon refused this color.");
  await ok(page);
  expect(sentTo(state, "submitAmazonProduction")).toEqual(["4648-PARENT", "4648-SILVER"]);
  await expect(statusOf(page, "Main entry")).toContainText("Sent"); await expect(statusOf(page, "Silver")).toContainText("Not created"); await expect(statusOf(page, "Gold")).toContainText("Check passed");
  await page.screenshot({ path: testInfo.outputPath("partial.png"), fullPage: true });
  state.answers = {}; state.posts.length = 0;
  await run("Validate with Amazon"); await ok(page);
  expect(sentTo(state, "validateAmazonProduction")).toEqual(["4648-SILVER", "4648-GOLD"]);
  await run("Send the rest");
  await expect(page.getByRole("dialog", { name: "Create 2 Amazon listings?" })).not.toContainText("4648-PARENT");
  await run("Confirm and create"); await ok(page);
  expect(sentTo(state, "submitAmazonProduction")).toEqual(["4648-SILVER", "4648-GOLD"]);
  await run("Check Amazon status"); await expect(page.getByRole("dialog")).toContainText("Amazon has everything"); await ok(page);
  await expect(statusOf(page, "Gold")).toContainText("On Amazon");
});

test("colors are offered with one unit, ticked one by one, and raised together", async ({ page }, testInfo) => {
  const skus = ["4648-PARENT", "4648-SILVER", "4648-GOLD"];
  const state = await mount(page, draft(), { sent: skus, onAmazon: skus });
  await page.getByRole("button", { name: "Offer 2 variations for sale" }).click();
  const review = page.getByRole("dialog", { name: "Offer these variations for sale?" });
  await expect(review.getByRole("heading", { level: 3 })).toHaveText(["Silver", "Gold"]);
  await page.screenshot({ path: testInfo.outputPath("offer-review.png") });
  expect(sentTo(state, "confirmAmazonChange")).toEqual([]);
  await review.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByRole("dialog")).toContainText("Amazon accepted the prices and quantities"); await ok(page);
  expect(sentTo(state, "confirmAmazonChange")).toEqual(["4648-SILVER", "4648-GOLD"]);
  await expect(page.getByRole("button", { name: /^Raise the quantity/ })).toHaveCount(0);
  await page.getByRole("checkbox", { name: /Customization of Silver done/ }).click();
  await expect(page.getByRole("checkbox", { name: /Customization of Silver done/ })).toBeChecked();
  await expect(page.locator('[data-ready-line="customization"]')).toContainText("Gold");
  await expect(page.getByRole("button", { name: "Raise the quantity of 1 variation" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("selling.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await fits(page)).toBe(true);
  await page.locator(".amazon-production-card").screenshot({ path: testInfo.outputPath("selling-phone.png") });
  await page.getByRole("button", { name: "Raise the quantity of 1 variation" }).click();
  await page.getByRole("dialog", { name: "Raise the quantity of these variations?" }).getByRole("button", { name: "Confirm and send" }).click(); await ok(page);
  expect(sentTo(state, "confirmAmazonChange")).toEqual(["4648-SILVER", "4648-GOLD", "4648-SILVER"]);
});

test("a color can join a group that is already on Amazon", async ({ page }) => {
  const skus = ["4648-PARENT", "4648-SILVER", "4648-GOLD"];
  const state = await mount(page, draft(), { sent: skus, onAmazon: skus });
  await expect(page.getByRole("group", { name: "Silver" }).getByLabel("SKU")).toBeDisabled();
  await page.getByRole("button", { name: "Add a variation" }).click(); await page.keyboard.type("Pink");
  await choosePhoto(page, colorsCard(page).getByRole("listitem").nth(2), 3);
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.getByRole("button", { name: "Validate with Amazon" }).click(); await ok(page);
  await page.getByRole("button", { name: "Send the rest" }).click();
  await page.getByRole("dialog", { name: "Create 1 Amazon listing?" }).getByRole("button", { name: "Confirm and create" }).click(); await ok(page);
  expect(sentTo(state, "submitAmazonProduction")).toEqual(["4648-PINK"]);
});

test("the main photo is chosen from the photos themselves", async ({ page }, testInfo) => {
  const state = await mount(page, draft({ images: [photo("silver", { main: true }), photo("gold"), photo("pink", { selected: false, approved: false }), photo("chart")] }));
  const gold = page.getByRole("group", { name: "Gold", exact: true }); const options = page.getByRole("group", { name: "Photos for Gold" });
  await expect(options).toBeHidden();
  await pickerOf(gold).click();
  await expect(options.getByRole("button")).toHaveCount(4);
  await expect(options.getByRole("button", { name: "Photo 1, the draft's main photo, used by Silver" })).toBeVisible();
  await expect(options.getByRole("button", { name: "Photo 2" })).toBeFocused();
  await expect(options.getByRole("button", { name: "Photo 2" })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: testInfo.outputPath("picker.png") });
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden(); await expect(pickerOf(gold)).toBeFocused();
  await page.keyboard.press("Enter"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("Enter");
  await expect(options).toBeHidden(); await expect(pickerOf(gold)).toBeFocused();
  await expect(page.locator('[data-image-select="pink"]')).toBeChecked();
  await pickerOf(gold).click(); await pickerOf(page.getByRole("group", { name: "Silver", exact: true })).click();
  await expect(options).toBeHidden(); await expect(page.getByRole("group", { name: "Photos for Silver" })).toBeVisible();
  await page.getByRole("heading", { name: "Variations", exact: true }).click();
  await expect(page.getByRole("group", { name: "Photos for Silver" })).toBeHidden();
  expect(state.posts).toEqual([]);
  await page.setViewportSize({ width: 390, height: 780 });
  await pickerOf(gold).click();
  expect(await fits(page)).toBe(true);
  const box = await options.boundingBox(); expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath("picker-phone.png") });
});

test("each variation can have its own title", async ({ page }, testInfo) => {
  const cow = (name) => `Cow Skeleton Badge Reel, Mirror ${name} ID Holder, Vet Tech or X-Ray Tech`;
  const names = [["Silver", "silver"], ["Rose Gold", "chart"], ["Gold", "gold"], ["Pink", "pink"]];
  const group = { parentSku: "4648-PARENT", items: names.map(([name, imageId]) => color(name, imageId, { sku: `4648-${name.replace(" ", "-").toUpperCase()}` })) };
  const state = await mount(page, draft({ amazonProductionDetails: { ...REEL, colors: group } }));
  const titleOf = (name) => page.getByRole("group", { name, exact: true }).getByLabel("Title", { exact: true });
  const card = (name) => page.getByRole("group", { name, exact: true });
  const shared = page.locator('[data-field="title"]');
  await expect(titleOf("Silver")).toHaveValue(""); await expect(titleOf("Silver")).toHaveAttribute("placeholder", "Cow badge reel");
  await shared.fill("Cow Skeleton Badge Reel");
  await expect(titleOf("Silver")).toHaveAttribute("placeholder", "Cow Skeleton Badge Reel");
  await expect(card("Silver")).toContainText("Uses the draft's title: 23 of 75 characters.");
  await page.getByRole("button", { name: "Save draft" }).click();
  const approve = page.getByRole("checkbox", { name: /Copy approved/ }); await approve.check();
  await titleOf("Gold").fill(`${cow("Gold")} and more`);
  await expect(approve).not.toBeChecked();
  await expect(card("Gold")).toContainText("Amazon's limit is 75");
  const line = page.locator('[data-ready-line="colors"]');
  await expect(line).toContainText("Title too long: Gold (79)");
  await line.getByRole("button", { name: "Go to the variations" }).click();
  await expect(titleOf("Gold")).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("too-long.png"), fullPage: true });
  for (const [name] of names) await titleOf(name).fill(cow(name));
  await expect(line).not.toContainText("too long");
  await expect(card("Rose Gold")).toContainText("75 of 75 characters.");
  await approve.check();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(titleOf("Pink")).toHaveValue(cow("Pink"));
  expect(state.draft.amazonProductionDetails.colors.items.map((item) => item.title)).toEqual(names.map(([name]) => cow(name)));
  await page.getByRole("button", { name: "Validate with Amazon" }).click(); await ok(page);
  await page.getByRole("button", { name: "Review and create on Amazon" }).click();
  const review = page.getByRole("dialog", { name: "Create 5 Amazon listings?" });
  await expect(review.locator(".color-review-title")).toHaveText(["Cow Skeleton Badge Reel", ...names.map(([name]) => cow(name))]);
  await page.screenshot({ path: testInfo.outputPath("titles-review.png") });
  await review.getByRole("button", { name: "Confirm and create" }).click(); await ok(page);
  await expect(titleOf("Gold")).toBeDisabled(); await expect(card("Gold")).toContainText("name, SKU, and title stay");
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await fits(page)).toBe(true);
  await colorsCard(page).screenshot({ path: testInfo.outputPath("titles-phone.png") });
});
