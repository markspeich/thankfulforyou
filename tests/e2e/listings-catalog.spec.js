import { expect, test } from "playwright/test";

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT1sAAAAASUVORK5CYII=";
const base = { otherSkus: [], imageUrl: null, etsy: null, amazon: null, draft: null, matchState: null, problems: [], suggestions: [], needsAttention: false, etsyUnitsSold: null, isAddOn: false };
const etsy = (listingId, forSale = true) => ({ listingId, forSale, url: `https://www.etsy.com/listing/${listingId}` });
const amazon = (sku, values = {}) => ({ sku, asin: "B0TEST", buyable: true, priceCents: 1999, regularPriceCents: null, quantity: 25, fulfilledByAmazon: false, ...values });
function catalog() {
  return {
    rows: [
      { ...base, key: "amazon:NURSE", title: "Nurse Badge Reel", sku: "NURSE", etsy: etsy("1"), amazon: amazon("NURSE", { priceCents: 1699, regularPriceCents: 1999 }), matchState: "automatic", problems: ["Add a color."], needsAttention: true },
      { ...base, key: "amazon:LVN 1/2", title: "LVN Badge Reel", sku: "LVN 1/2", etsy: etsy("2"), amazon: amazon("LVN 1/2", { buyable: false, quantity: 0 }), matchState: "saved", needsAttention: true },
      { ...base, key: "amazon:TEACH", title: "Teacher Reel", sku: "TEACH", amazon: amazon("TEACH"), matchState: "needed" },
      { ...base, key: "etsy:3", title: "Medical Assistant Reel", sku: "MA", etsy: etsy("3") },
      { ...base, key: "etsy:4", title: "Doctor Reel", sku: "DR", etsy: etsy("4"), draft: { id: "draft-4", submitted: false } },
      { ...base, key: "product:9", title: "Old Name Tag", sku: "TAG", isInactive: true },
    ],
    etsyListings: [{ listingId: "3", title: "Medical Assistant Reel", url: "https://www.etsy.com/listing/3", skus: ["MA"], priceCents: 1899, imageUrl: null }, { listingId: "8", title: "Teacher Badge Reel", url: "https://www.etsy.com/listing/8", skus: [], priceCents: 2099, imageUrl: null }],
    sources: ["shipstation", "etsy", "amazon"].map((source) => ({ source, fetchedAt: "2026-12-23T18:00:00Z", error: null })),
    warnings: [],
  };
}
const draft = (id) => ({ id, revision: 1, etsyListingId: "4", title: "Draft title", description: "", bullets: ["", "", "", "", ""], basePriceCents: 1999, images: [], warnings: [], facts: {} });
const live = { sku: "LVN 1/2", asin: "B0TEST", title: "LVN live title", productType: "BADGE_HOLDER", buyable: false, regularPriceCents: 1999, salePriceCents: 1699, saleStartsAt: "2026-12-01", saleEndsAt: "2026-12-31", saleState: "active", quantity: 0, fulfilledByAmazon: false, bullets: ["Clips on"], description: "Live description", images: [PIXEL], attributes: [{ name: "brand", value: "Generic" }], issues: [{ code: "1", severity: "ERROR", message: "Main image is missing.", attributes: ["main_image"] }], checkedAt: "2026-12-23T18:00:00Z", etsy: etsy("2"), draftId: "draft-9" };

async function openApp(page, path, respond = {}) {
  const posts = [];
  await page.addInitScript(() => { window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token"; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/batch-session", (route) => route.fulfill({ json: { workspace: { id: "w" }, batch: { id: "b", workspaceId: "w" } } }));
  await page.route("**/api/production-batch**", (route) => route.fulfill({ json: { batch: { id: "b", workspaceId: "w" }, orderItems: [] } }));
  await page.route("**/api/listings**", async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      posts.push(body);
      return respond[body.action] ? respond[body.action](route, body) : route.fulfill({ json: catalog() });
    }
    if (url.searchParams.get("view") === "catalog") return respond.catalog ? respond.catalog(route) : route.fulfill({ json: catalog() });
    if (url.searchParams.has("amazonSku")) return respond.live ? respond.live(route) : route.fulfill({ json: { listing: { ...live, sku: url.searchParams.get("amazonSku") } } });
    return route.fulfill({ json: { draft: draft(url.searchParams.get("id") || "draft-4"), drafts: [], capabilities: {} } });
  });
  await page.goto(path);
  return posts;
}
const row = (page, name) => page.getByRole("row").filter({ hasText: name });

test("lists products with marketplace status, filters, and search", async ({ page }, testInfo) => {
  await openApp(page, "/listings");
  await expect(page.getByRole("heading", { name: "Listings", level: 1 })).toBeVisible();
  await expect(row(page, "Nurse Badge Reel")).toContainText("$16.99");
  await expect(row(page, "Nurse Badge Reel").locator("s")).toContainText("$19.99");
  await expect(row(page, "Doctor Reel").getByRole("link", { name: "Draft, not sent" })).toBeVisible();
  await expect(row(page, "Old Name Tag")).toHaveCount(0);
  await page.getByRole("button", { name: "Not for sale 1" }).click();
  await expect(row(page, "Old Name Tag")).toContainText("Needs an Etsy listing first");
  await page.getByRole("button", { name: "All 5" }).click();
  await page.screenshot({ path: testInfo.outputPath("listings.png"), fullPage: true });
  await page.getByRole("button", { name: "Needs matching 1" }).click();
  await expect(page.getByText("Showing 1 of 6 products")).toBeVisible();
  await page.getByRole("button", { name: "On Amazon 3", exact: true }).click();
  await expect(page.getByText("Showing 3 of 6 products")).toBeVisible();
  await expect(row(page, "LVN Badge Reel")).toContainText("Not buyable");
  await expect(row(page, "Doctor Reel")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("on-amazon.png") });
  await page.getByRole("button", { name: "All 5" }).click();
  const search = page.getByRole("searchbox", { name: "Search product or SKU" });
  await search.pressSequentially("reel teach");
  await expect(search).toBeFocused();
  await expect(page.getByText("Showing 1 of 6 products")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^listings-\d{4}-\d{2}-\d{2}\.csv$/);
});

const variations = (route) => {
  const next = catalog();
  next.rows = [
    { ...base, key: "amazon:MAIN", title: "Disco Ball Reel", sku: "MAIN", etsy: etsy("5"), amazon: amazon("MAIN", { buyable: false, quantity: 0, priceCents: null, isVariationParent: true }), matchState: "saved", etsyUnitsSold: 9 },
    { ...base, key: "amazon:GOLD", title: "Disco Ball Reel", sku: "GOLD", etsy: etsy("5"), amazon: amazon("GOLD", { color: "Mirror Gold" }), matchState: "saved", suggestions: ["2238.0 USD sales forecast on FBA conversion."], etsyUnitsSold: 9 },
    { ...base, key: "etsy:6", title: "Nurse Reel", sku: "6", etsy: etsy("6"), etsyUnitsSold: 41 },
    { ...base, key: "etsy:1782171036", title: "Rush Order", sku: "1782171036", etsy: etsy("1782171036"), etsyUnitsSold: 3, isAddOn: true },
  ];
  return route.fulfill({ json: next });
};

test("shows color, suggestions, add-ons, and Etsy sales, sorted on request", async ({ page }, testInfo) => {
  await openApp(page, "/listings", { catalog: variations });
  await expect(row(page, "Mirror Gold")).toContainText("Amazon suggestion");
  await expect(page.getByRole("link", { name: "Amazon: Not sold by itself. View the live listing" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Needs attention 0" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not on Amazon 1" })).toBeVisible();
  await expect(row(page, "Rush Order")).toContainText("Add-on, not for Amazon");
  await expect(page.getByRole("button", { name: "Create Amazon Listing" })).toHaveCount(1);
  await expect(page.locator(".catalog-title").first()).toHaveText("Disco Ball Reel");
  await page.getByLabel("Sort by").selectOption({ label: "Most sold on Etsy" });
  await expect(page.locator(".catalog-title")).toHaveText(["Nurse Reel", "Disco Ball Reel", "Disco Ball Reel", "Rush Order"]);
  await page.screenshot({ path: testInfo.outputPath("variations.png") });
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(page.getByLabel("Sort by")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.locator(".catalog-toolbar").evaluate((node) => node.scrollIntoView());
  await page.screenshot({ path: testInfo.outputPath("variations-phone.png") });
});

test("a live listing says when its sale has ended", async ({ page }, testInfo) => {
  await openApp(page, "/listings/amazon%3ANURSE", { live: (route) => route.fulfill({ json: { listing: { ...live, buyable: true, salePriceCents: 1799, saleStartsAt: "2026-11-03T08:00:00.000Z", saleEndsAt: "2026-11-30T08:00:00.000Z", saleState: "ended", issues: [], suggestions: ["2238.0 USD sales forecast on FBA conversion."] } } }) });
  const view = page.getByRole("region", { name: "Live Amazon listing" });
  for (const text of ["$17.99 (sale ended)", "Sale ended", "November 30, 2026", "Amazon reports no problems.", "Amazon suggestions"]) await expect(view).toContainText(text);
  await page.screenshot({ path: testInfo.outputPath("ended.png") });
});

test("opens the live Amazon listing at its own address", async ({ page }, testInfo) => {
  await openApp(page, "/listings");
  await row(page, "LVN Badge Reel").getByRole("link", { name: /Amazon: Not buyable/ }).click();
  await expect(page).toHaveURL(/\/listings\/amazon%3ALVN%201%2F2$/);
  await expect(page.getByRole("heading", { name: "LVN live title" })).toBeVisible();
  const view = page.getByRole("region", { name: "Live Amazon listing" });
  for (const text of ["Main image is missing.", "December 31, 2026", "Clips on", "Live description", "Seller Central"]) await expect(view).toContainText(text);
  // Until Edit is pressed, the only control is the app's own setting.
  await expect(view.locator("input, textarea, select")).toHaveCount(1);
  await expect(view.getByLabel("Customization type")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("amazon.png"), fullPage: true });
  await page.reload();
  await expect(page.getByRole("heading", { name: "LVN live title" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Listings", level: 1 })).toBeVisible();
});

test("a live listing failure offers a retry", async ({ page }) => {
  let fail = true;
  await openApp(page, "/listings/amazon%3ANURSE", { live: (route) => fail ? route.fulfill({ status: 502, json: { error: "Unable to reach Amazon." } }) : route.fulfill({ json: { listing: live } }) });
  await expect(page.getByRole("alert")).toContainText("Unable to reach Amazon.");
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "LVN live title" })).toBeVisible();
});

test("matching keeps the choice after a failed save and closes after success", async ({ page }, testInfo) => {
  let fail = true;
  const posts = await openApp(page, "/listings", { saveMatch: (route) => {
    if (fail) return route.fulfill({ status: 500, json: { error: "Could not save." } });
    const next = catalog();
    Object.assign(next.rows[2], { etsy: etsy("8"), matchState: "saved" });
    return route.fulfill({ json: next });
  } });
  await page.getByRole("button", { name: "Match to Etsy" }).click();
  const dialog = page.getByRole("dialog", { name: "Match to Etsy" });
  await expect(dialog.getByRole("button", { name: "Save match" })).toBeDisabled();
  await expect(dialog.getByRole("radio")).toHaveCount(3);
  await expect(dialog.getByRole("radio").nth(1)).toHaveAccessibleName(/Teacher Badge Reel/);
  await expect(dialog.locator(".catalog-match-row").first()).toContainText("Etsy 8, $20.99");
  await expect(dialog.getByRole("link", { name: "View Etsy listing 8 in a new tab" })).toHaveAttribute("href", "https://www.etsy.com/listing/8");
  await dialog.getByLabel(/Teacher Badge Reel/).check();
  await page.screenshot({ path: testInfo.outputPath("match.png") });
  await dialog.getByRole("button", { name: "Save match" }).click();
  await expect(page.getByText("Could not save.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.getByLabel(/Teacher Badge Reel/)).toBeChecked();
  await expect(dialog.getByRole("button", { name: "Save match" })).toBeFocused();
  fail = false;
  await dialog.getByRole("button", { name: "Save match" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row(page, "Teacher Reel").getByRole("button", { name: "Change match" })).toBeFocused();
  expect(posts.at(-1)).toEqual({ action: "saveMatch", amazonSku: "TEACH", choice: "listing", etsyListingId: "8" });
});

test("Not on Etsy can be chosen", async ({ page }) => {
  const posts = await openApp(page, "/listings");
  await page.getByRole("button", { name: "Match to Etsy" }).click();
  await page.getByRole("dialog").getByLabel("Not on Etsy").check();
  await page.getByRole("button", { name: "Save match" }).click();
  await expect.poll(() => posts).toEqual([{ action: "saveMatch", amazonSku: "TEACH", choice: "notOnEtsy" }]);
});

test("Create Amazon Listing imports the Etsy listing once and opens its draft", async ({ page }) => {
  let release;
  const posts = await openApp(page, "/listings", { import: async (route) => { await new Promise((resolve) => { release = resolve; }); return route.fulfill({ json: { draft: draft("draft-3") } }); } });
  await page.getByRole("button", { name: "Create Amazon Listing" }).click();
  await expect(page.getByRole("dialog")).toContainText("Nothing is sent to Amazon.");
  release();
  await expect(page).toHaveURL(/\/listings\/draft-3$/);
  await expect(page.locator("[data-field=title]")).toHaveValue("Draft title");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(posts).toEqual([{ action: "import", source: "3" }]);
  await page.getByRole("link", { name: "Back to Listings" }).click();
  await expect(page).toHaveURL(/\/listings$/);
  await expect(page.getByRole("heading", { name: "Listings", level: 1 }).first()).toBeVisible();
});

test("refresh shows progress, and one failed service keeps the rest", async ({ page }) => {
  let release;
  await openApp(page, "/listings", { refreshCatalog: async (route) => {
    await new Promise((resolve) => { release = resolve; });
    const next = catalog();
    next.sources[1].error = "Etsy needs to be reconnected.";
    return route.fulfill({ json: next });
  } });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Checking all three services...");
  release();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("Etsy could not be checked. Etsy needs to be reconnected");
  await expect(row(page, "Nurse Badge Reel")).toBeVisible();
});

test("reconnecting Etsy returns to Listings and refreshes once", async ({ page }, testInfo) => {
  let approved = false;
  const reason = "Etsy shares only your first 100 listings.";
  const starts = [];
  const posts = await openApp(page, "/listings", { catalog: (route) => route.fulfill({ json: { ...catalog(), etsyReconnect: approved ? null : reason } }) });
  await page.route("**/api/etsy-connection", (route) => {
    if (route.request().method() === "POST") starts.push(route.request().postDataJSON());
    return route.fulfill({ json: { authorizeUrl: "https://www.etsy.com/oauth/connect?state=x" } });
  });
  await page.route("https://www.etsy.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Etsy approval</h1>" }));
  await expect(page.getByRole("alert")).toContainText(reason);
  await page.screenshot({ path: testInfo.outputPath("reconnect.png") });
  await page.getByRole("button", { name: "Reconnect Etsy" }).click();
  await expect(page.getByRole("heading", { name: "Etsy approval" })).toBeVisible();
  expect(starts).toEqual([{ action: "beginAuthorization", returnTo: "listings" }]);
  await page.goto("/listings?etsy=connection-error");
  await expect(page.getByRole("alert")).toContainText("Etsy did not finish connecting. Try again.");
  expect(posts).toEqual([]);
  await page.getByRole("button", { name: "Reconnect Etsy" }).click();
  await expect(page.getByRole("heading", { name: "Etsy approval" })).toBeVisible();
  approved = true;
  await page.goto("/listings?etsy=connected");
  await expect.poll(() => posts).toEqual([{ action: "refreshCatalog" }]);
  await expect(page.getByRole("button", { name: "Reconnect Etsy" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/listings$/);
});

const reload = (page) => page.getByRole("button", { name: "Reload from the database" });
const longCatalog = () => { const next = catalog(); next.rows = Array.from({ length: 60 }, (_, index) => ({ ...next.rows[3], key: `etsy:${index}`, title: `Reel ${index}`, etsyUnitsSold: index })); return next; };

for (const [name, viewport] of [["computer", { width: 1300, height: 800 }], ["phone", { width: 390, height: 780 }]]) {
  test(`the round arrow reloads from the database and keeps the operator's place on a ${name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    let held = null;
    let title = "Reel";
    let reads = 0;
    const posts = await openApp(page, "/listings", { catalog: async (route) => {
      reads += 1;
      await held;
      const next = longCatalog();
      next.rows.forEach((entry) => { entry.title = entry.title.replace("Reel", title); });
      return route.fulfill({ json: next });
    } });
    await expect(page.getByText("Showing 60 of 60 products")).toBeAttached();
    await expect(reload(page)).toHaveAttribute("title", "Reload from the database");
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toHaveAttribute("title", "Check ShipStation, Etsy and Amazon again");
    await page.screenshot({ path: testInfo.outputPath("arrow.png") });
    await page.getByRole("button", { name: "Not on Amazon 60" }).click();
    await page.getByLabel("Sort by").selectOption({ label: "Most sold on Etsy" });
    const search = page.getByLabel("Search product or SKU");
    await search.fill("reel");
    let release;
    held = new Promise((resolve) => { release = resolve; });
    title = "New reel";
    const before = reads;
    await reload(page).click();
    await expect(reload(page)).toBeDisabled();
    await expect(reload(page)).toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await search.focus();
    await search.evaluate((node) => node.setSelectionRange(2, 2));
    await page.locator(".catalog-title").nth(30).scrollIntoViewIfNeeded();
    const top = () => page.locator(".catalog-title").nth(30).evaluate((node) => Math.round(node.getBoundingClientRect().top));
    const place = await top();
    release();
    await expect(reload(page)).toBeEnabled();
    await expect(page.locator(".catalog-title").first()).toHaveText("New reel 59");
    expect(Math.abs(await top() - place)).toBeLessThanOrEqual(1);
    await expect(search).toHaveValue("reel");
    await expect(search).toBeFocused();
    expect(await search.evaluate((node) => node.selectionStart)).toBe(2);
    await expect(page.getByRole("button", { name: "Not on Amazon 60" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Sort by")).toHaveValue("etsySold");
    expect(reads).toBe(before + 1);
    expect(posts).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  });
}

test("a failed reload says so, keeps the list, and works the next time", async ({ page }, testInfo) => {
  let fail = false;
  const posts = await openApp(page, "/listings", { catalog: (route) => (fail ? route.fulfill({ status: 500, json: { error: "Unable to manage listing drafts." } }) : route.fulfill({ json: catalog() })) });
  await expect(row(page, "Nurse Badge Reel")).toBeVisible();
  fail = true;
  await reload(page).click();
  await expect(page.getByRole("alert")).toContainText("Unable to manage listing drafts. What you see below may be out of date.");
  await expect(row(page, "Nurse Badge Reel")).toBeVisible();
  await expect(reload(page)).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("reload-failed.png") });
  fail = false;
  await reload(page).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(posts).toEqual([]);
});

test("a match saved during a reload is not replaced by the older list", async ({ page }) => {
  let held = null;
  let release;
  await openApp(page, "/listings", {
    catalog: async (route) => { await held; return route.fulfill({ json: catalog() }); },
    saveMatch: (route) => { const next = catalog(); Object.assign(next.rows[2], { etsy: etsy("8"), matchState: "saved" }); return route.fulfill({ json: next }); },
  });
  await expect(row(page, "Teacher Reel")).toBeVisible();
  held = new Promise((resolve) => { release = resolve; });
  await reload(page).click();
  await page.getByRole("button", { name: "Match to Etsy" }).click();
  await page.getByRole("dialog").getByLabel(/Teacher Badge Reel/).check();
  await page.getByRole("button", { name: "Save match" }).click();
  await expect(row(page, "Teacher Reel").getByRole("button", { name: "Change match" })).toBeVisible();
  release();
  await expect(reload(page)).toBeEnabled();
  await expect(row(page, "Teacher Reel").getByRole("button", { name: "Change match" })).toBeVisible();
});

test("a failed refresh shows a dismissible error and returns focus", async ({ page }) => {
  await openApp(page, "/listings", { refreshCatalog: (route) => route.fulfill({ status: 500, json: { error: "Unable to manage listing drafts." } }) });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Unable to manage listing drafts.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeFocused();
});

test("the first visit reads the marketplaces automatically", async ({ page }) => {
  const posts = await openApp(page, "/listings", { catalog: (route) => route.fulfill({ json: { rows: [], etsyListings: [], warnings: [], sources: catalog().sources.map((source) => ({ ...source, fetchedAt: null })) } }) });
  await expect(row(page, "Nurse Badge Reel")).toBeVisible();
  expect(posts).toEqual([{ action: "refreshCatalog" }]);
});

test("product text from a marketplace is shown as text", async ({ page }) => {
  await openApp(page, "/listings", { catalog: (route) => { const next = catalog(); next.rows[0].title = '<img src=x onerror="window.injected=1">'; return route.fulfill({ json: next }); } });
  await expect(page.getByText("<img src=x")).toBeVisible();
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
});

test("phones show each product as a card without sideways scrolling", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await openApp(page, "/listings");
  const card = row(page, "Nurse Badge Reel");
  await expect(card).toBeVisible();
  for (const text of ["$16.99", "For sale", "25"]) await expect(card).toContainText(text);
  expect(await page.evaluate(() => [window.innerWidth, document.documentElement.scrollWidth])).toEqual([390, 390]);
  expect(await page.locator(".catalog-table-wrap").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const [price, quantity] = await card.locator("td.is-num").evaluateAll((cells) => cells.map((cell) => getComputedStyle(cell).textAlign));
  expect([price, quantity]).toEqual(["left", "left"]);
  await page.locator(".catalog-toolbar").evaluate((node) => node.scrollIntoView());
  await page.screenshot({ path: testInfo.outputPath("phone.png") });
  await page.getByRole("button", { name: "Match to Etsy" }).click();
  const box = await page.getByRole("dialog", { name: "Match to Etsy" }).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

for (const [name, viewport] of [["desktop", { width: 1300, height: 800 }], ["phone", { width: 390, height: 700 }]]) {
  test(`long lists and drafts scroll to the end on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const next = catalog();
    next.rows = Array.from({ length: 40 }, (_, index) => ({ ...next.rows[3], key: `etsy:${index}`, title: `Reel ${index}` }));
    await openApp(page, "/listings", { catalog: (route) => route.fulfill({ json: next }) });
    await expect(page.getByText("Showing 40 of 40 products")).toBeAttached();
    await page.locator(".catalog-title").first().hover();
    await page.mouse.wheel(0, 20_000);
    await expect(page.getByText("Showing 40 of 40 products")).toBeInViewport();
    await expect(page.locator(".catalog-title").last()).toBeInViewport();
    if (name === "desktop") {
      for (const target of [page.getByRole("heading", { name: "Listings" }), page.getByLabel("Sort by"), page.getByRole("columnheader", { name: "Amazon price" })]) await expect(target).toBeInViewport({ ratio: 1 });
      const scrolled = () => page.locator("[data-table-scroll]").evaluate((node) => node.scrollTop);
      expect(await scrolled()).toBeGreaterThan(500);
      await page.screenshot({ path: test.info().outputPath("scrolled.png") });
      await page.getByLabel("Search product or SKU").fill("Reel");
      expect(await scrolled()).toBe(0);
    }
    await page.goto("/listings/draft-4");
    const editor = page.locator("[data-editor] .listings-editor");
    await expect(editor).toBeVisible();
    await editor.getByRole("heading", { name: "Etsy listing details" }).hover();
    await page.mouse.wheel(0, 20_000);
    await expect.poll(() => editor.evaluate((node) => node.getBoundingClientRect().bottom <= window.innerHeight + 1)).toBe(true);
  });
}

test("a draft page shows only its draft, without Etsy import controls", async ({ page }, testInfo) => {
  await openApp(page, "/listings/draft-4");
  await expect(page.getByRole("region", { name: "Etsy listing details" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Amazon draft", level: 1 })).toHaveCount(1);
  await expect(page.getByLabel("Etsy listing URL or ID")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /import etsy/i })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("draft-page.png") });
  await page.getByRole("link", { name: "Back to Listings" }).click();
  await expect(row(page, "Doctor Reel").getByRole("link", { name: "Draft, not sent" })).toBeVisible();
  await expect(page.getByRole("button", { name: /import etsy/i })).toHaveCount(0);
});

const withoutDraft = () => { const next = catalog(); next.rows[4].draft = null; return next; };

test("Delete draft asks first, then opens Listings where the product can start again", async ({ page }, testInfo) => {
  let deleted = false;
  const posts = await openApp(page, "/listings", {
    catalog: (route) => route.fulfill({ json: deleted ? withoutDraft() : catalog() }),
    deleteDraft: (route) => { deleted = true; return route.fulfill({ json: { deleted: true } }); },
  });
  await expect(page.getByRole("button", { name: "Drafts 1" })).toBeVisible();
  await row(page, "Doctor Reel").getByRole("link", { name: "Draft, not sent" }).click();
  const button = page.getByRole("button", { name: "Delete draft" });
  await page.screenshot({ path: testInfo.outputPath("delete-draft-page.png") });
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Delete this Amazon draft?" });
  await expect(dialog).toContainText('The draft for "Draft title" is deleted for good');
  await expect(dialog).toContainText("can't be undone");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("delete-draft-confirm.png") });
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  expect(posts).toEqual([]);
  await button.click();
  await dialog.getByRole("button", { name: "Delete draft" }).click();
  await expect(page).toHaveURL(/\/listings$/);
  await expect(page.getByRole("button", { name: "Drafts 0" })).toBeVisible();
  await expect(row(page, "Doctor Reel").getByRole("button", { name: "Create Amazon Listing" })).toBeFocused();
  expect(posts).toEqual([{ action: "deleteDraft", id: "draft-4", revision: 1, confirmDelete: true }]);
  await page.screenshot({ path: testInfo.outputPath("after-delete.png") });
});

test("a refused draft delete says why and keeps the draft open", async ({ page }) => {
  await openApp(page, "/listings/draft-4", { deleteDraft: (route) => route.fulfill({ status: 409, json: { error: "This draft changed. Reload it and try again." } }) });
  await page.getByLabel("Title", { exact: true }).fill("Unsaved title");
  await page.getByRole("button", { name: "Delete draft" }).click();
  await page.getByRole("dialog", { name: "Delete this Amazon draft?" }).getByRole("button", { name: "Delete draft" }).click();
  const failure = page.getByRole("dialog", { name: "Listing request failed" });
  await expect(failure).toContainText("This draft changed. Reload it and try again.");
  await failure.getByRole("button").first().click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Unsaved title");
  await expect(page).toHaveURL(/draft-4$/);
});

test("the retired import address opens Listings", async ({ page }) => {
  await openApp(page, "/listings/drafts");
  await expect(row(page, "Medical Assistant Reel").getByRole("button", { name: "Create Amazon Listing" })).toBeVisible();
});

test("a draft that cannot be loaded says why", async ({ page }) => {
  await openApp(page, "/listings");
  await page.route("**/api/listings?id=**", (route) => route.fulfill({ status: 404, json: { error: "Listing draft not found." } }));
  await row(page, "Doctor Reel").getByRole("link", { name: "Draft, not sent" }).click();
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No draft open" })).toBeVisible();
  await expect(page.locator(".listings-empty").getByRole("alert")).toHaveText("Listing draft not found.");
});

test("white buttons stay readable under the mouse", async ({ page }) => {
  await openApp(page, "/listings");
  await expect(row(page, "Nurse Badge Reel")).toBeVisible();
  const buttons = page.locator(".catalog-button:not(.is-primary):enabled, .catalog-filters button:not([aria-pressed='true'])");
  expect(await buttons.count()).toBeGreaterThan(3);
  for (const button of await buttons.all()) {
    await button.hover();
    await expect(button).toHaveCSS("background-color", "rgb(245, 250, 250)");
  }
});

test("downloads the full details of all listings as CSV files", async ({ page }, testInfo) => {
  let answer = { json: { header: ["Title", "Choice"], rows: [["Nurse, RN", "MRI Safe"]], missing: 1 } };
  await openApp(page, "/listings");
  await page.route("**/api/listings?view=details**", async (route) => { await new Promise((resolve) => setTimeout(resolve, 300)); return route.fulfill(answer); });
  const menu = page.getByText("Download all details");
  await menu.click();
  await page.screenshot({ path: testInfo.outputPath("download-menu.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Etsy options" })).toBeHidden();
  await menu.click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Etsy options" }).click();
  await expect(page.getByRole("dialog")).toContainText("Reading from Etsy");
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^etsy-options-\d{4}-\d{2}-\d{2}\.csv$/);
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks).toString("utf8")).toBe('\uFEFFTitle,Choice\r\n"Nurse, RN",MRI Safe');
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("alert")).toContainText("Etsy did not share everything about 1 listing");
  answer = { status: 502, json: { error: "Amazon did not respond. Try again in a few minutes." } };
  await menu.click();
  await page.getByRole("button", { name: "Amazon listings" }).click();
  await expect(page.getByRole("dialog")).toContainText("Amazon did not respond.");
});
