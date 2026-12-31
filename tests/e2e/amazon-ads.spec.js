import { expect, test } from "playwright/test";
import { dashboardPeriod, summarizeDashboard } from "../../api/_lib/amazon-ads-dashboard.js";

const metrics = (spendCents, salesCents, orders, clicks, impressions) => ({ spendCents, salesCents, orders, clicks, impressions });
const period = (days, startDate) => ({
  days, startDate, endDate: "2026-12-22", totals: metrics(6420, 23988, 12, 107, 14210), searchTermCount: 3,
  campaigns: [{ id: "1", name: "Nurse badge reels", adType: "SPONSORED_PRODUCTS", ...metrics(4210, 17991, 9, 68, 9120) }, { id: "2", name: "Teacher badge reels", adType: "SPONSORED_PRODUCTS", ...metrics(2210, 5997, 3, 39, 5090) }],
  targets: [{ id: "k1", ...metrics(1240, 0, 0, 22, 2950) }, { id: "k2", ...metrics(970, 5997, 3, 17, 2140) }],
  searchTerms: [
    { term: "personalized nurse badge reel", campaignId: "1", campaign: "Nurse badge reels", adGroup: "Main", ...metrics(2630, 13993, 7, 41, 3800) },
    { term: "badge holder", campaignId: "2", campaign: "Teacher badge reels", adGroup: "Main", ...metrics(1240, 0, 0, 22, 2950) },
    { term: "teacher badge reel <custom>", campaignId: "2", campaign: "Teacher badge reels", adGroup: "Main", ...metrics(970, 5997, 3, 17, 2140) },
  ],
});
const connected = (values = {}) => ({ state: "connected", accounts: [{ id: "a1", name: "Thankful For You" }], account: { id: "a1", name: "Thankful For You" }, pending: false, error: null, fetchedAt: "2026-12-23T18:00:00Z", periods: [period(7, "2026-12-16"), period(14, "2026-12-09"), period(30, "2026-11-23")], ...values });
const setup = { state: "not_configured", returnUrl: "https://app.example/api/amazon-ads-callback" };

const bids = {
  adGroups: [{ id: "g1", campaignId: "1", name: "Main", state: "ENABLED", bidCents: 60 }, { id: "g2", campaignId: "2", name: "Main", state: "ENABLED", bidCents: 50 }],
  targets: [
    { id: "k0", adGroupId: "g1", name: "nurse badge reel", kind: "Broad match", state: "ENABLED", bidCents: 75, suggestionTarget: {} },
    { id: "k2", adGroupId: "g2", name: "teacher <gift>", kind: "Broad match", state: "ENABLED", bidCents: null, suggestionTarget: {} },
    { id: "k1", adGroupId: "g2", name: "badge holder", kind: "Phrase match", state: "ENABLED", bidCents: 70, delivery: "Delivering", suggestionTarget: {} },
    { id: "k3", adGroupId: "g2", name: "Close match", kind: "Automatic targeting", state: "PAUSED", bidCents: 40 },
  ],
};
const suggestions = { k1: { lowCents: 111, cents: 148, highCents: 185 }, k2: { lowCents: 40, cents: 50, highCents: 62 } };
const controls = (values = {}) => ({
  bids,
  totalCents: 2000, limitCents: 3000, canConfirm: true, changes: [],
  campaigns: [
    { id: "1", name: "Nurse badge reels", state: "ENABLED", budgetCents: 1000, ruleBudgetCents: null, ended: false, bidStrategy: "SALES_DOWN_ONLY", placementAdjustments: [] },
    { id: "2", name: "Teacher badge reels", state: "ENABLED", budgetCents: 1000, ruleBudgetCents: null, ended: false, bidStrategy: "SALES_DOWN_ONLY", placementAdjustments: [] },
    { id: "3", name: "Dental <old>", state: "PAUSED", budgetCents: 500, ruleBudgetCents: null, ended: false, bidStrategy: "SALES_DOWN_ONLY", placementAdjustments: [] },
  ], ...values,
});
const adDay = (day, days) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const PICTURE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#cfe8e4"/><circle cx="300" cy="300" r="170" fill="#c96a00"/></svg>')}`;
const listingSales = (key, title, values = {}) => ({ key, asin: key, skus: [`SKU-${key}`], title, isListed: true, fulfilledByAmazon: false, orders: 0, units: 0, totalSalesCents: 0, previousSalesCents: 0, adSpendCents: 0, adSalesCents: 0, adOrders: 0, withoutAdsCents: 0, ...values });
/** Sample answer: totals per listing, or the weeks of one. Ads start in the 40th week. */
function salesByListing({ from, to, by }) {
  const base = { from, to, sales: { firstDay: "2026-01-01" }, ads: { firstDay: "2026-10-06", problem: null } };
  if (by === "week") {
    const starts = Array.from({ length: 50 }, (_, index) => adDay(to, -7 * (50 - index) + 1));
    return { ...base, rows: starts.map((start, index) => {
      const total = 9000 + ((index * 3700) % 8000) + (index > 39 ? 6000 : 0);
      const hasAds = index > 38;
      return { from: start, to: adDay(start, 6), orders: 6, units: 6, totalSalesCents: total, adSpendCents: hasAds ? 1500 : null, adSalesCents: hasAds ? 5000 : null, withoutAdsCents: hasAds ? total - 5000 : null };
    }) };
  }
  const rows = [
    listingSales("B1", "Nurse badge reel <custom>", { orders: 21, units: 23, totalSalesCents: 41979, previousSalesCents: 30000, imageUrl: PICTURE, adSpendCents: 4210, adSalesCents: 17991, adOrders: 9, withoutAdsCents: 23988 }),
    listingSales("B2", "Teacher badge reel", { orders: 2, units: 2, totalSalesCents: 3998, previousSalesCents: 5000, adSpendCents: 2210, adSalesCents: 5997, adOrders: 3, withoutAdsCents: null }),
    listingSales("OLD", "Old reel", { skus: ["OLD"], isListed: false, orders: 1, units: 1, totalSalesCents: 1999, previousSalesCents: 0, withoutAdsCents: 1999 }),
    ...Array.from({ length: 10 }, (_, index) => listingSales(`Z${index}`, `Quiet reel ${index}`)),
  ];
  return { ...base, rows, all: { orders: 24, units: 26, totalSalesCents: 47976, previousSalesCents: 35000, adSpendCents: 6420, adSalesCents: 23988, withoutAdsCents: 23988 } };
}
const change = (values) => ({ id: "c1", campaignId: "2", campaign: "Teacher badge reels", field: "state", before: "ENABLED", after: "PAUSED", status: "ready", message: null, createdAt: "2026-12-27T18:00:00Z", confirmedAt: null, preparedBy: "mark@example.com", confirmedBy: null, moved: false, totalBefore: 2000, totalAfter: 1000, isLarge: false, ...values });
/** The rows of one fact table, as "label: value". */
const facts = async (scope, name) => {
  await scope.getByRole("table", { name }).waitFor();
  return scope.getByRole("table", { name }).getByRole("row").evaluateAll((rows) => rows.map((row) => [...row.cells].map((cell) => cell.textContent).join(": ")));
};
/** Fifteen weeks of sample results for two campaigns, ending on a Wednesday. */
function dashboardData(values = {}, choice = {}) {
  const period = dashboardPeriod({ ...choice, now: new Date("2027-01-07T18:00:00Z") });
  const [firstDay, lastDay] = ["2026-09-24", "2027-01-06"];
  const rows = [];
  const orders = [];
  for (let day = firstDay; day <= lastDay; day = adDay(day, 1)) {
    rows.push({ day, campaignId: "1", campaign: "Nurse <reels>", spendCents: 100, salesCents: 250, orders: 1, clicks: 2 }, { day, campaignId: "2", campaign: "Dental", spendCents: 50, salesCents: 0, orders: 0, clicks: 1 });
    orders.push({ day, subtotalCents: 1000 });
  }
  const change = (finishedAt, field, before, after, item = "") => ({ campaign: "Dental <old>", campaignId: "2", itemId: item ? "k1" : null, item, field, before, after, finishedAt });
  const changes = [change("2026-12-28T16:00:00Z", "bid", 88, 80, "badge holder, Phrase match"), change("2027-01-05T18:00:00Z", "budget", 500, 200)];
  return { ...summarizeDashboard({ rows, firstDay, lastDay, orders, changes, period }), target: { percent: null, canSet: true }, updatedAt: "2027-01-07T14:45:00Z", problem: null, salesReadUntil: null, ...values };
}
/** Opens another page of the section from the menu. */
const go = (page, name) => page.getByRole("group", { name: "Amazon Ads", exact: true }).getByRole("button", { name }).click();
const dismiss = (page) => page.getByRole("button", { name: "Done" }).click();

async function openApp(page, path, view, respond = {}) {
  const posts = [];
  await page.addInitScript(() => { window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token"; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/batch-session", (route) => route.fulfill({ json: { workspace: { id: "w" }, batch: { id: "b", workspaceId: "w" } } }));
  await page.route("**/api/production-batch**", (route) => route.fulfill({ json: { batch: { id: "b", workspaceId: "w" }, orderItems: [] } }));
  await page.route("**/api/amazon-ads", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: view });
    const body = route.request().postDataJSON();
    if (body.action === "controls" && !respond.controls) return route.fulfill({ json: { controls: controls() } });
    if (body.action === "countToApprove" && !respond.countToApprove) return route.fulfill({ json: { toApprove: 0 } });
    if (body.action === "suggestBids" && !respond.suggestBids) return route.fulfill({ json: { suggestions } });
    if (body.action === "salesByListing" && !respond.salesByListing) return route.fulfill({ json: { salesByListing: salesByListing(body) } });
    if (body.action !== "controls") posts.push(body);
    return respond[body.action](route, body);
  });
  await page.goto(path);
  return posts;
}

test("opens from its own menu section and lists the setup steps before Amazon approves the app", async ({ page }, testInfo) => {
  await openApp(page, "/listings", setup);
  await expect(page.getByRole("group", { name: "Tools" })).toHaveCount(0);
  await go(page, "Campaigns");
  await expect(page).toHaveURL(/\/amazon-ads$/);
  await expect(page.getByRole("heading", { name: "Campaigns", level: 1 })).toBeVisible();
  await expect(page.getByText(setup.returnUrl)).toBeVisible();
  await expect(page.getByRole("link", { name: "Request API access" })).toHaveAttribute("href", "https://advertising.amazon.com/partner-network/register-api");
  await page.getByRole("button", { name: "Done" }).click();
  await page.screenshot({ path: testInfo.outputPath("setup.png") });
});

test("shows spend, sales, and search terms", async ({ page }, testInfo) => {
  await openApp(page, "/amazon-ads", connected());
  await expect(page.locator(".ads-all-row")).toContainText("$64.20");
  await expect(page.locator(".ads-all-row")).toContainText("26.8%");
  await page.getByRole("button", { name: "Done" }).click();
  await page.screenshot({ path: testInfo.outputPath("results.png") });
  await go(page, "Search terms");
  await expect(page).toHaveURL(/\/amazon-ads\/search-terms$/);
  const terms = page.getByRole("table", { name: "Search terms" });
  await expect(terms).toContainText("teacher badge reel <custom>");
  await page.getByRole("button", { name: "Spend but no orders" }).click();
  await expect(terms.getByRole("row")).toHaveCount(2);
  await expect(terms).toContainText("badge holder");
  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(page.getByText("Dec 16 to Dec 22")).toBeVisible();
  await expect(page.getByRole("button", { name: "Last 7 days" })).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#workspaceNav")).not.toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("picked campaigns filter the search terms, on both pages", async ({ page }, testInfo) => {
  const posts = await openApp(page, "/amazon-ads", connected());
  await dismiss(page);
  const terms = page.getByRole("table", { name: "Search terms" }).getByRole("row");
  const pick = (name) => page.getByRole("button", { name, exact: true });
  await expect(page.getByRole("button", { name: "Pause Nurse badge reels" })).toBeVisible();
  await expect(terms).toHaveCount(0);
  await pick("Teacher badge reels").click();
  await expect(pick("Teacher badge reels")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Only from Teacher badge reels.")).toBeVisible();
  // Changing a budget must not pick the campaign, and anywhere else on the row does.
  await page.getByRole("button", { name: "Change daily budget of Nurse badge reels, now $10.00" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Only from Teacher badge reels.")).toBeVisible();
  await page.getByRole("table", { name: "Campaigns" }).getByRole("cell", { name: "$42.10" }).click();
  await expect(page.getByText("Only from Nurse badge reels, Teacher badge reels.")).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(pick("Teacher badge reels")).toHaveAttribute("aria-pressed", "false");
  await pick("Teacher badge reels").click();
  await page.screenshot({ path: testInfo.outputPath("picked.png") });
  await page.getByRole("link", { name: "See its search terms" }).click();
  await expect(page).toHaveURL(/\/amazon-ads\/search-terms$/);
  await expect(page.getByRole("heading", { name: "Search terms", level: 1 })).toBeFocused();
  await expect(terms).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath("filtered.png") });
  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(terms).toHaveCount(3);
  const menu = page.locator("[data-campaign-menu]");
  const box = (name) => menu.getByRole("checkbox", { name });
  await expect(menu.locator("summary")).toHaveText("Teacher badge reels");
  await expect(box("Nurse badge reels")).toBeHidden();
  await menu.locator("summary").click();
  await expect(box("Teacher badge reels")).toBeChecked();
  await box("Nurse badge reels").check();
  await expect(menu.locator("summary")).toHaveText("2 campaigns");
  await expect(terms).toHaveCount(4);
  await box("Teacher badge reels").uncheck();
  await expect(terms).toHaveCount(2);
  await box("All campaigns").check();
  await expect(terms).toHaveCount(4);
  await expect(box("Nurse badge reels")).not.toBeChecked();
  // With nothing else ticked, all campaigns stays ticked.
  await box("All campaigns").click();
  await expect(box("All campaigns")).toBeChecked();
  await box("Nurse badge reels").check();
  await page.keyboard.press("Escape");
  await expect(box("Nurse badge reels")).toBeHidden();
  await expect(menu.locator("summary")).toBeFocused();
  await menu.locator("summary").click();
  await page.getByRole("heading", { name: "Search terms", level: 1 }).click();
  await expect(box("Nurse badge reels")).toBeHidden();
  // Back in the browser keeps the choice, and the period.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Campaigns", level: 1 })).toBeVisible();
  await expect(pick("Nurse badge reels")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Last 7 days" })).toHaveAttribute("aria-pressed", "true");
  await page.goForward();
  await expect(terms).toHaveCount(2);
  expect(posts).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#workspaceNav")).not.toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("filtered-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("paused campaigns are hidden until the checkbox is ticked", async ({ page }, testInfo) => {
  let now = controls();
  await openApp(page, "/amazon-ads", connected(), { controls: (route) => route.fulfill({ json: { controls: now } }) });
  await dismiss(page);
  const table = page.getByRole("table", { name: "Campaigns" });
  const box = page.getByRole("checkbox", { name: /^Show paused campaigns/ });
  const dental = table.getByRole("button", { name: "Dental <old>", exact: true });
  const note = page.getByText("The All campaigns row also counts the paused campaigns that are hidden.");
  await expect(box).not.toBeChecked();
  await expect(page.getByText("Show paused campaigns (1)")).toBeVisible();
  await expect(table.getByRole("rowheader")).toHaveCount(3);
  await expect(dental).toHaveCount(0);
  await expect(note).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("paused-hidden.png") });
  await box.check();
  await expect(box).toBeFocused();
  await expect(dental).toBeVisible();
  await expect(note).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("paused-shown.png") });
  // The choice stays on the other pages, and unticking also lets go of a picked one.
  await dental.click();
  await go(page, "Search terms");
  await go(page, "Campaigns");
  await expect(box).toBeChecked();
  await expect(dental).toHaveAttribute("aria-pressed", "true");
  await box.uncheck();
  await expect(dental).toHaveCount(0);
  await expect(page.getByText("Only from Dental <old>.")).toHaveCount(0);
  // One picked on Search terms is in the table, so it can be removed there.
  await go(page, "Search terms");
  await page.locator("[data-campaign-menu] summary").click();
  await page.locator("[data-campaign-menu]").getByRole("checkbox", { name: /^Dental/ }).check();
  await go(page, "Campaigns");
  await expect(box).not.toBeChecked();
  await expect(dental).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#workspaceNav")).not.toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("paused-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  now = controls({ campaigns: controls().campaigns.map((campaign) => ({ ...campaign, state: "PAUSED" })) });
  await page.reload();
  await expect(page.getByText("Every campaign is paused.")).toBeVisible();
  await expect(table.getByRole("rowheader")).toHaveCount(1);
  // With nothing paused there is nothing to choose. An ended campaign is not a paused one.
  now = controls({ campaigns: controls().campaigns.map((campaign) => ({ ...campaign, ended: campaign.id === "3" })) });
  await page.reload();
  await expect(dental).toBeVisible();
  await expect(box).toHaveCount(0);
});

test("every campaign is a filter, also without search terms", async ({ page }, testInfo) => {
  const view = connected();
  // Gone from Amazon's list: one still has search terms, the other has none.
  view.periods = view.periods.map((entry) => ({
    ...entry,
    campaigns: [...entry.campaigns, { id: "8", name: "Archived with terms", adType: "SPONSORED_PRODUCTS", ...metrics(100, 0, 0, 1, 10) }, { id: "9", name: "Archived without", adType: "SPONSORED_PRODUCTS", ...metrics(0, 0, 0, 0, 5) }],
    searchTerms: [...entry.searchTerms.filter(({ campaignId }) => entry.days === 30 || campaignId !== "1"), { term: "old words", campaignId: "8", campaign: "Archived with terms", adGroup: "Main", ...metrics(100, 0, 0, 1, 10) }],
  }));
  view.periods = view.periods.map((entry) => ({ ...entry, searchTermCount: entry.searchTerms.length }));
  let reads = 0;
  await openApp(page, "/amazon-ads/search-terms", view, { controls: (route) => { reads += 1; return route.fulfill({ json: { controls: controls() } }); } });
  await dismiss(page);
  const menu = page.locator("[data-campaign-menu]");
  const filters = menu.locator("label");
  await menu.locator("summary").click();
  await expect(filters).toHaveText(["All campaigns", "Nurse badge reels", "Teacher badge reels", "Archived with terms", "Dental <old>No search terms yet"]);
  const [field, button] = [await page.locator("[data-search]").boundingBox(), await menu.locator("summary").boundingBox()];
  expect(button.x).toBeGreaterThan(field.x + field.width);
  expect(Math.abs(button.y - field.y)).toBeLessThan(5);
  await page.screenshot({ path: testInfo.outputPath("all-filters.png") });
  await filters.nth(4).click();
  await expect(page.getByText("Dental <old> has no search terms for these days. It is paused, so its ads don't show.")).toBeVisible();
  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(filters.nth(1)).toHaveText("Nurse badge reelsNone in these days");
  // New numbers leave the menu open, with the keyboard where it was.
  await expect(menu).not.toHaveAttribute("open");
  await menu.locator("summary").click();
  await filters.nth(1).getByRole("checkbox").focus();
  await page.evaluate(() => { const box = document.activeElement; document.querySelector('[data-action="reload"]').click(); document.querySelector("[data-campaign-menu]").open = true; document.querySelector(`[data-term-campaign="${box.dataset.termCampaign}"]`).focus(); });
  await expect.poll(() => reads).toBe(2);
  await expect(filters.nth(1).getByRole("checkbox")).toBeFocused();
  await expect(menu).toHaveAttribute("open");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#workspaceNav")).not.toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("all-filters-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the menu opens each page, and other pages say what waits", async ({ page }, testInfo) => {
  let reads = 0;
  const sales = [];
  await openApp(page, "/listings", connected(), {
    countToApprove: (route) => route.fulfill({ json: { toApprove: 2 } }),
    controls: (route) => { reads += 1; return route.fulfill({ json: { controls: controls({ changes: [change(), change({ id: "c2", campaignId: "1", campaign: "Nurse badge reels" })] }) } }); },
    salesByListing: (route, body) => { sales.push(body); return route.fulfill({ json: { salesByListing: salesByListing(body) } }); },
  });
  await dismiss(page);
  const menu = page.locator("#workspaceNav");
  expect((await menu.locator(".workspace-nav-label").allTextContents()).map((text) => text.trim()).filter((text) => text).slice(0, 4)).toEqual(["Dashboard", "Orders", "Listings", "Alerts"]);
  // The number is there before any Amazon Ads page was opened.
  await expect(menu.getByRole("button", { name: "Ad changes, 2 to approve" })).toContainText("2");
  await page.screenshot({ path: testInfo.outputPath("menu-number.png") });
  await go(page, "Campaigns");
  const heading = (name) => page.getByRole("heading", { name, level: 1 });
  await expect(heading("Campaigns")).toBeVisible();
  await expect(menu.getByRole("button", { name: "Ad changes, 2 to approve" })).toBeVisible();
  // Campaigns itself says nothing about them, on the page or in the menu.
  await expect(menu.getByRole("button", { name: "Campaigns", exact: true })).toBeVisible();
  await expect(page.locator("[data-ads-notice]")).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Changes waiting" })).toHaveCount(0);
  expect([reads, sales.length]).toEqual([1, 0]);
  await page.screenshot({ path: testInfo.outputPath("campaigns.png") });
  await go(page, "Sales by listing");
  await expect(page).toHaveURL(/\/amazon-ads\/sales$/);
  await expect(page.getByRole("table", { name: "Sales by listing" })).toBeVisible();
  await expect(page.getByText("2 ad changes are waiting.")).toBeVisible();
  await expect(menu.getByRole("button", { name: "Sales by listing" })).toHaveAttribute("aria-pressed", "true");
  await expect(menu.getByRole("button", { name: "Campaigns" })).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: testInfo.outputPath("sales-page.png") });
  await go(page, "Search terms");
  await expect(page.getByRole("table", { name: "Search terms" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("search-terms.png") });
  expect(reads).toBe(1);
  await page.getByRole("link", { name: "Review them" }).click();
  await expect(page).toHaveURL(/\/amazon-ads\/changes$/);
  await expect(page.getByRole("heading", { name: "2 changes waiting" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop all changes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Change log" })).toBeVisible();
  // Something may have been prepared since the section was opened.
  await expect.poll(() => reads).toBe(2);
  await expect(heading("Ad changes")).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("changes.png") });
  await page.reload();
  await expect(heading("Ad changes")).toBeVisible();
  await expect(page.getByRole("heading", { name: "2 changes waiting" })).toBeVisible();
  await dismiss(page);
  await menu.getByRole("button", { name: "Listings" }).click();
  await expect(menu.getByRole("button", { name: "Ad changes, 2 to approve" })).toBeVisible();
  // An address that is not known opens the first page.
  await page.goto("/amazon-ads/nothing");
  await expect(heading("Campaigns")).toBeVisible();
  await expect(page).toHaveURL(/\/amazon-ads$/);
});

test("a slow reading does not bring back a change that was sent", async ({ page }) => {
  let release;
  let reads = 0;
  await openApp(page, "/amazon-ads", connected(), {
    controls: async (route) => { reads += 1; if (reads > 1) await new Promise((resolve) => { release = resolve; }); return route.fulfill({ json: { controls: controls({ changes: [change()] }) } }); },
    confirmChange: (route) => route.fulfill({ json: { changeId: "c1", status: "accepted", message: null, controls: controls({ changes: [change({ status: "applied", confirmedAt: "2026-12-27T18:01:00Z" })] }) } }),
  });
  await dismiss(page);
  await go(page, "Ad changes");
  await page.getByRole("button", { name: /^Review and confirm: / }).click();
  await expect.poll(() => Boolean(release)).toBe(true);
  await page.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByRole("heading", { name: "No changes waiting" })).toBeVisible();
  const answered = page.waitForResponse("**/api/amazon-ads");
  release();
  await answered;
  await page.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 100); }));
  await expect(page.getByRole("heading", { name: "No changes waiting" })).toBeVisible();
});

test("lists a picked campaign's bids and changes one after a review", async ({ page }, testInfo) => {
  const ready = change({ field: "bid", itemId: "k2", item: "teacher <gift>, Broad match", before: null, after: 120, defaultCents: 50, isLarge: true, totalBefore: undefined, totalAfter: undefined });
  const after = controls({ changes: [{ ...ready, status: "applied", confirmedAt: "2026-12-27T18:01:00Z" }], bids: { ...bids, targets: bids.targets.map((target) => (target.id === "k2" ? { ...target, bidCents: 120 } : target)) } });
  let now = controls();
  const posts = await openApp(page, "/amazon-ads", connected(), {
    controls: (route) => route.fulfill({ json: { controls: now } }),
    prepareChange: (route) => { now = controls({ changes: [ready] }); return route.fulfill({ json: { changeId: "c1", controls: now } }); },
    confirmChange: (route) => { now = after; return route.fulfill({ json: { changeId: "c1", status: "accepted", message: null, controls: now } }); },
  });
  await dismiss(page);
  await expect(page.getByText("Click a campaign above to see its keywords and change bids.")).toBeVisible();
  await page.getByRole("button", { name: "Teacher badge reels", exact: true }).click();
  const list = page.getByRole("table", { name: "Keywords and bids" });
  await expect(list.getByRole("rowheader")).toHaveText([/Default bid.*Used by 1 of 3/, /badge holder.*Phrase match/, /teacher <gift>.*Broad match/, /Close match.*Paused/]);
  await expect(list.getByText("$1.11 to $1.85")).toBeVisible();
  await list.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("bids.png") });
  await page.getByRole("button", { name: "Change bid on teacher <gift>, Broad match, now $0.50" }).click();
  await expect(page.getByText("It uses the ad group's default bid now.")).toBeVisible();
  const amount = page.getByLabel("Highest price for one click, in dollars");
  await amount.fill("0.01");
  await page.getByRole("button", { name: "Review change" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "at least $0.02" })).toBeVisible();
  await amount.fill("1.20");
  await amount.press("Enter");
  const review = page.getByRole("dialog", { name: "Send this change to Amazon?" });
  expect(await facts(review, "Change")).toEqual(["Campaign: Teacher badge reels", "Ad group: Main", "Keyword: teacher <gift>", "Keyword type: Broad match", "Current bid: $0.50 (default bid)", "New bid: $1.20"]);
  expect(await facts(review, "Last 30 days")).toEqual(["Spend: $9.70", "Ad sales: $59.97", "Orders: 3", "ACOS: 16.2%", "ROAS: 6.18", "Clicks: 17", "Cost per click: $0.57", "Click-through rate: 0.79%", "Views: 2,140"]);
  await page.screenshot({ path: testInfo.outputPath("bid-review.png") });
  await review.getByLabel("This is more than double the bid.").check();
  await review.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByText("Amazon now shows teacher <gift>, Broad match with the new value.")).toBeVisible();
  await go(page, "Ad changes");
  await expect(page.getByRole("table", { name: "Change log" }).getByRole("row").nth(1)).toContainText(/Teacher badge reelsMain\s*teacher <gift>Broad match\s*Bid\s*Default bid\s*\$1\.20\s*On Amazon/);
  await page.screenshot({ path: testInfo.outputPath("bid-after.png"), fullPage: true });
  await page.getByRole("button", { name: "Change back" }).click();
  expect(posts).toEqual([
    { action: "prepareChange", campaignId: "2", itemId: "k2", field: "bid", value: 120 },
    { action: "confirmChange", id: "c1", confirmed: true, largeChange: true },
    { action: "prepareChange", campaignId: "2", itemId: "k2", field: "bid", value: null },
  ]);
});

test("keywords show Amazon's suggested bid and what their clicks cost", async ({ page }, testInfo) => {
  let refuse = false;
  const asked = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, "/amazon-ads", connected(), { suggestBids: (route, { itemIds }) => { asked.push(itemIds); return refuse ? route.fulfill({ status: 502, json: { error: "Amazon Ads is busy." } }) : route.fulfill({ json: { suggestions } }); } });
  await dismiss(page);
  const pick = (name) => page.getByRole("button", { name, exact: true });
  await pick("Teacher badge reels").click();
  const list = page.getByRole("table", { name: "Keywords and bids" });
  const row = (text) => list.getByRole("row").filter({ hasText: text });
  await expect(row("teacher <gift>").getByRole("cell")).toHaveText(["$0.50$0.40 to $0.62", "$0.50Default bid", "$0.57", "$9.70", "$59.97", "6.1816.2% ACOS", "3", "17", "0.79%", "2,140", "Pause"]);
  await expect(row("badge holder")).toContainText("Phrase match · Delivering");
  await expect(row("badge holder")).toContainText("No sales");
  // The amount already bid is not offered again.
  await expect(row("teacher <gift>").getByRole("button")).toHaveCount(2);
  await list.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("suggested.png") });
  await page.getByRole("button", { name: "Use the suggested bid of $1.48 on badge holder, Phrase match" }).click();
  await expect(page.getByLabel("Highest price for one click, in dollars")).toHaveValue("1.48");
  await expect(page.getByText("The bid is $0.70 now. Amazon suggests $1.48, from $1.11 to $1.85.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Use the suggested bid of $1.48 on badge holder, Phrase match" })).toBeFocused();
  refuse = true;
  await pick("Nurse badge reels").click();
  await expect(page.getByText("Some suggested bids are missing. The app asks Amazon for them again every hour. Amazon Ads is busy.")).toBeVisible();
  await expect(row("badge holder")).toContainText("Teacher badge reels, Main");
  await expect(page.getByRole("button", { name: "Change bid on nurse badge reel, Broad match, now $0.75" })).toBeVisible();
  expect(asked).toEqual([["k1", "k2"], ["k0"]]);
  // Picking the campaign again asks again.
  refuse = false;
  await pick("Nurse badge reels").click();
  await pick("Nurse badge reels").click();
  await expect(page.getByText("Some suggested bids are missing.")).toHaveCount(0);
  await expect.poll(() => asked).toEqual([["k1", "k2"], ["k0"], ["k0"]]);
  await page.setViewportSize({ width: 390, height: 844 });
  await list.scrollIntoViewIfNeeded();
  await expect(page.locator("#workspaceNav")).not.toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("suggested-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("pauses a keyword after a review, and offers to change it back", async ({ page }, testInfo) => {
  const ready = change({ field: "target_state", itemId: "k1", item: "badge holder, Phrase match", totalBefore: undefined, totalAfter: undefined });
  const after = controls({ changes: [{ ...ready, status: "applied", confirmedAt: "2026-12-27T18:01:00Z" }], bids: { ...bids, targets: bids.targets.map((target) => (target.id === "k1" ? { ...target, state: "PAUSED" } : target)) } });
  await page.setViewportSize({ width: 1064, height: 1136 });
  let now = controls();
  const posts = await openApp(page, "/amazon-ads", connected(), {
    controls: (route) => route.fulfill({ json: { controls: now } }),
    prepareChange: (route) => { now = controls({ changes: [ready] }); return route.fulfill({ json: { changeId: "c1", controls: now } }); },
    confirmChange: (route) => { now = after; return route.fulfill({ json: { changeId: "c1", status: "accepted", message: null, controls: now } }); },
  });
  await dismiss(page);
  await page.getByRole("button", { name: "Teacher badge reels", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restart Close match, Automatic targeting" })).toBeVisible();
  await page.getByRole("button", { name: "Pause badge holder, Phrase match" }).click();
  const review = page.getByRole("dialog", { name: "Send this change to Amazon?" });
  expect(await facts(review, "Change")).toEqual(["Campaign: Teacher badge reels", "Ad group: Main", "Keyword: badge holder", "Keyword type: Phrase match", "Current status: Running", "New status: Paused"]);
  expect(await facts(review, "Last 30 days")).toEqual(expect.arrayContaining(["Spend: $12.40", "Orders: 0", "ACOS: No sales", "ROAS: 0.00"]));
  await expect(review).toContainText("The bid and results stay");
  await page.screenshot({ path: testInfo.outputPath("pause-review.png") });
  await review.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByText("Amazon now shows badge holder, Phrase match with the new status.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Restart badge holder, Phrase match" })).toBeVisible();
  await page.getByRole("table", { name: "Keywords and bids" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("pause-after.png") });
  await go(page, "Ad changes");
  await expect(page.getByRole("table", { name: "Change log" }).getByRole("row").nth(1)).toContainText(/badge holderPhrase match\s*Status\s*Running\s*Paused\s*On Amazon/);
  await page.getByRole("button", { name: "Change back" }).click();
  expect(posts).toEqual([
    { action: "prepareChange", campaignId: "2", itemId: "k1", field: "target_state", value: "PAUSED" },
    { action: "confirmChange", id: "c1", confirmed: true, largeChange: false },
    { action: "prepareChange", campaignId: "2", itemId: "k1", field: "target_state", value: "ENABLED" },
  ]);
});

test("a long keyword list starts short", async ({ page }, testInfo) => {
  const asked = [];
  const many = { ...bids, suggestions: { m29: { lowCents: 40, cents: 55, highCents: 70 } }, targets: Array.from({ length: 30 }, (_, index) => ({ id: `m${index}`, adGroupId: "g2", name: `keyword ${index}`, kind: "Exact match", state: "ENABLED", bidCents: 70, suggestionTarget: {} })) };
  await openApp(page, "/amazon-ads", connected(), { controls: (route) => route.fulfill({ json: { controls: controls({ bids: many }) } }), suggestBids: (route, { itemIds }) => { asked.push(itemIds.length); return route.fulfill({ json: { suggestions: {} } }); } });
  await dismiss(page);
  await page.getByRole("button", { name: "Teacher badge reels", exact: true }).click();
  const rows = page.getByRole("table", { name: "Keywords and bids" }).getByRole("rowheader");
  await expect(rows).toHaveCount(10);
  await expect(page.getByText("Showing 10 of 31, most spend first.")).toBeVisible();
  await page.getByRole("button", { name: "Show all", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("bids-short.png") });
  await page.getByRole("button", { name: "Show all", exact: true }).click();
  await expect(rows).toHaveCount(31);
  // The rows on screen first, then the rest in small requests.
  await expect.poll(() => asked).toEqual([9, 20]);
  await expect(page.getByText("$0.40 to $0.70")).toBeVisible();
  await page.getByRole("button", { name: "Show fewer" }).click();
  await expect(rows).toHaveCount(10);
  await expect(page.getByRole("button", { name: "Show all", exact: true })).toBeInViewport();
});

test("a default bid shows who uses it, and missing results or bids say so", async ({ page }, testInfo) => {
  const ready = change({ field: "default_bid", itemId: "g2", item: "Default bid of Main", before: 50, after: 45, usedBy: 1, defaultCents: 50 });
  const view = connected({ targetError: "Amazon did not accept the report request." });
  view.periods = view.periods.map((entry) => ({ ...entry, targets: null }));
  let problem = false;
  const posts = await openApp(page, "/amazon-ads", view, {
    controls: (route) => route.fulfill({ json: { controls: controls(problem ? { bids: { problem: "Amazon Ads did not respond." } } : {}) } }),
    prepareChange: (route) => route.fulfill({ json: { changeId: "c1", controls: controls({ changes: [ready] }) } }),
  });
  await dismiss(page);
  await page.getByRole("button", { name: "Teacher badge reels", exact: true }).click();
  await expect(page.getByText("Results per keyword are missing. Amazon did not accept the report request.")).toBeVisible();
  await page.getByRole("button", { name: "Change default bid of Main, now $0.50" }).click();
  await page.getByLabel("Highest price for one click, in dollars").fill("0.45");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Send this change to Amazon?" })).toContainText("Keywords using it");
  expect(await facts(page.getByRole("dialog"), "Change")).toEqual(["Campaign: Teacher badge reels", "Ad group: Main", "Keywords using it: 1", "Current default bid: $0.50", "New default bid: $0.45"]);
  await expect(page.getByRole("table", { name: "Last 30 days" })).toHaveCount(0);
  expect(posts).toEqual([{ action: "prepareChange", campaignId: "2", itemId: "g2", field: "default_bid", value: 45 }]);
  problem = true;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await dismiss(page);
  await page.getByRole("button", { name: "Teacher badge reels", exact: true }).click();
  await expect(page.getByText("Bids could not be read from Amazon. Amazon Ads did not respond.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause Teacher badge reels" })).toBeVisible();
  problem = false;
  await page.reload();
  await dismiss(page);
  await page.getByRole("button", { name: "Teacher badge reels", exact: true }).click();
  await expect(page.getByText("$1.11 to $1.85")).toBeVisible();
  await page.getByRole("table", { name: "Keywords and bids" }).scrollIntoViewIfNeeded();
  await expect(page.locator("#workspaceNav")).not.toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("bids-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("refresh shows a working dialog, then waits for Amazon", async ({ page }) => {
  let release;
  const posts = await openApp(page, "/amazon-ads", connected(), { refresh: async (route) => { await new Promise((resolve) => { release = resolve; }); return route.fulfill({ json: connected({ pending: true }) }); } });
  await page.getByRole("button", { name: "Refresh", exact: true }).last().click();
  await expect(page.getByRole("dialog")).toContainText("Refreshing Amazon Ads");
  release();
  await expect(page.getByText("Amazon is preparing your report.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".ads-all-row")).toContainText("$64.20");
  expect(posts).toEqual([{ action: "refresh" }]);
});

test("the round arrow reads the page again and keeps the picked campaign", async ({ page }, testInfo) => {
  let isLater = false;
  let release;
  const posts = await openApp(page, "/amazon-ads", connected(), { controls: async (route) => {
    if (isLater) await new Promise((resolve) => { release = resolve; });
    return route.fulfill({ json: { controls: controls(!isLater ? {} : { changes: [change({ reason: "New since the page opened.", preparedBy: "Marketing" })] }) } });
  } });
  await dismiss(page);
  await page.locator('[data-campaign-row="2"] [data-pick]').click();
  const button = page.getByRole("button", { name: "Refresh the page" });
  await expect(page.getByRole("button", { name: "Pause Teacher badge reels" })).toBeVisible();
  isLater = true;
  await button.click();
  await expect(button).toBeDisabled();
  await expect(page.locator(".ads-all-row")).toContainText("$64.20");
  await page.screenshot({ path: testInfo.outputPath("reload.png") });
  await expect.poll(() => Boolean(release)).toBe(true);
  release();
  await expect(page.getByRole("button", { name: "Ad changes, 1 to approve" })).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(button).toBeFocused();
  await expect(page.locator('[data-campaign-row="2"] [data-pick]')).toHaveAttribute("aria-pressed", "true");
  expect(posts).toEqual([]);
});

test("a failed refresh explains why and keeps the results", async ({ page }) => {
  await openApp(page, "/amazon-ads", connected(), { refresh: (route) => route.fulfill({ status: 502, json: { error: "Amazon Ads did not respond. Try again in a few minutes." } }) });
  await page.getByRole("button", { name: "Refresh", exact: true }).last().click();
  await expect(page.getByRole("dialog")).toContainText("Amazon Ads did not respond.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".ads-all-row")).toContainText("$64.20");
});

test("connects through Amazon, reports a failed return, and lets the operator choose an account", async ({ page }) => {
  await page.route("https://www.amazon.com/**", (route) => route.fulfill({ body: "Amazon sign-in" }));
  await openApp(page, "/amazon-ads?connection=failed", { state: "not_connected" }, { connect: (route) => route.fulfill({ json: { authorizeUrl: "https://www.amazon.com/ap/oa?state=x" } }) });
  await expect(page.getByRole("alert").filter({ hasText: "Amazon Ads was not connected." })).toBeVisible();
  await expect(page).toHaveURL(/\/amazon-ads$/);
  await page.getByRole("button", { name: "Connect Amazon Ads" }).click();
  await expect(page).toHaveURL(/www\.amazon\.com/);

  const second = await page.context().newPage();
  const posts = await openApp(second, "/amazon-ads", connected({ state: "choose_account", account: null, accounts: [{ id: "a1", name: "Shop" }, { id: "a2", name: "Other" }], periods: null }), { selectAccount: (route) => route.fulfill({ json: connected() }) });
  await second.getByRole("button", { name: "Other" }).click();
  await expect(second.locator(".ads-all-row")).toBeVisible();
  expect(posts).toEqual([{ action: "selectAccount", accountId: "a2" }]);
});

test("a short window scrolls the menu instead of stretching the page", async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 640 });
  await openApp(page, "/amazon-ads", connected());
  await expect(page.locator(".ads-all-row")).toBeVisible();
  expect(await page.locator("#amazonAdsWorkspace").evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(640);
  await page.locator("#productionBatchLogoutButton").scrollIntoViewIfNeeded();
  await expect(page.locator("#productionBatchLogoutButton")).toBeInViewport();
});

test("pauses a campaign after a review, and offers to change it back", async ({ page }, testInfo) => {
  const applied = change({ status: "applied", confirmedAt: "2026-12-27T18:01:00Z", confirmedBy: "mark@example.com" });
  const after = controls({ totalCents: 1000, changes: [applied], campaigns: controls().campaigns.map((campaign) => (campaign.id === "2" ? { ...campaign, state: "PAUSED" } : campaign)) });
  let now = controls();
  const posts = await openApp(page, "/amazon-ads", connected(), {
    controls: (route) => route.fulfill({ json: { controls: now } }),
    prepareChange: (route) => { now = controls({ changes: [change()] }); return route.fulfill({ json: { changeId: "c1", controls: now } }); },
    confirmChange: (route) => { now = after; return route.fulfill({ json: { changeId: "c1", status: "accepted", message: null, controls: now } }); },
  });
  await dismiss(page);
  const campaigns = page.getByRole("table", { name: "Campaigns" });
  await expect(campaigns).toContainText("Nurse badge reels");
  await expect(page.getByText("Running campaigns can use $20.00 a day. Your limit is $30.00.")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("controls.png") });
  await page.getByRole("button", { name: "Pause Teacher badge reels" }).click();
  const review = page.getByRole("dialog", { name: "Send this change to Amazon?" });
  await expect(review).toContainText("Paused");
  expect(await facts(review, "Change")).toEqual(["Campaign: Teacher badge reels", "Current status: Running", "New status: Paused", "All budgets now: $20.00 a day", "All budgets after: $10.00 a day", "Your limit: $30.00 a day"]);
  expect(await facts(review, "Last 30 days")).toEqual(expect.arrayContaining(["Spend: $22.10", "Orders: 3"]));
  await page.screenshot({ path: testInfo.outputPath("review.png") });
  await page.keyboard.press("Escape");
  expect(posts).toEqual([{ action: "prepareChange", campaignId: "2", field: "state", value: "PAUSED" }]);
  await expect(page.getByRole("button", { name: "Pause Teacher badge reels" })).toBeFocused();
  await go(page, "Ad changes");
  await expect(page.getByRole("heading", { name: "1 change waiting" })).toBeVisible();
  await page.getByRole("button", { name: "Review and confirm" }).click();
  await review.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByText("Amazon now shows Teacher badge reels with the new status.")).toBeVisible();
  expect(posts.at(-1)).toEqual({ action: "confirmChange", id: "c1", confirmed: true, largeChange: false });
  await go(page, "Campaigns");
  await expect(page.getByText("Amazon now shows")).toHaveCount(0);
  await expect(campaigns).not.toContainText("Teacher badge reels");
  await page.getByRole("checkbox", { name: "Show paused campaigns (2)" }).check();
  await expect(page.getByRole("button", { name: "Restart Teacher badge reels" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("after.png"), fullPage: true });
  await go(page, "Ad changes");
  // Opening the page reads the changes again, which can replace the log while it scrolls.
  await expect(() => page.locator("[data-ads-log]").scrollIntoViewIfNeeded({ timeout: 1000 })).toPass();
  await page.screenshot({ path: testInfo.outputPath("log.png") });
  await page.getByRole("button", { name: "Change back" }).click();
  expect(posts.at(-1)).toEqual({ action: "prepareChange", campaignId: "2", field: "state", value: "ENABLED" });
});

test("changes a campaign's name and dates in one review", async ({ page }, testInfo) => {
  const campaigns = controls().campaigns.map((campaign, index) => ({ ...campaign, ...[{ startDate: "2026-12-01", endDate: null }, { startDate: "2090-01-10", endDate: "2090-02-10" }, { startDate: "2025-01-01", endDate: "2026-01-01", ended: true }][index] }));
  const setting = (id, field, before, after) => change({ id, field, itemId: field, item: field === "name" ? "Name" : "Dates", before, after, totalBefore: undefined, totalAfter: undefined });
  const waiting = [setting("n1", "name", "Teacher badge reels", "Teacher <gifts>"), setting("d1", "dates", "2090-01-10/2090-02-10", "2090-01-12/")];
  let list = [];
  const now = () => controls({ campaigns: campaigns.map((campaign) => (campaign.id === "2" && list[0]?.status === "applied" ? { ...campaign, name: "Teacher <gifts>", startDate: "2090-01-12", endDate: null } : campaign)), changes: list });
  const posts = await openApp(page, "/amazon-ads", connected(), {
    controls: (route) => route.fulfill({ json: { controls: now() } }),
    prepareChanges: (route) => { list = waiting; return route.fulfill({ json: { saved: 2, refused: 0, results: [{ index: 0, id: "n1" }, { index: 1, id: "d1" }], controls: now() } }); },
    prepareChange: (route) => { list = [setting("e1", "dates", "2025-01-01/2026-01-01", "2025-01-01/2090-01-01")]; list[0] = { ...list[0], campaignId: "3", campaign: "Dental <old>", totalBefore: 2000, totalAfter: 2500 }; return route.fulfill({ json: { changeId: "e1", controls: now() } }); },
    confirmChanges: (route, { ids }) => { list = waiting.map((entry) => ({ ...entry, status: "applied", confirmedAt: "2026-12-27T18:01:00Z", confirmedBy: "mark@example.com" })); return route.fulfill({ json: { results: ids.map((id) => ({ id, status: "accepted", message: null })), stopped: false, controls: now() } }); },
  });
  await dismiss(page);
  const table = page.getByRole("table", { name: "Campaigns" });
  await expect(table).toContainText("Starts Jan 10, 2090 · Ends Feb 10, 2090");
  await expect(table.getByRole("columnheader").nth(1)).toHaveText("Date Started");
  await expect(table.locator(".ads-start")).toHaveText(["Dec 1, 2026", "Jan 10, 2090Not started yet", "Jan 1, 2025"]);
  await page.screenshot({ path: testInfo.outputPath("edit-buttons.png") });
  await page.getByRole("button", { name: "Change name and dates of Nurse badge reels" }).click();
  await expect(page.getByLabel("Start date")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Change name and dates of Nurse badge reels" })).toBeFocused();
  await page.getByRole("button", { name: "Change name and dates of Teacher badge reels" }).click();
  const dialog = page.getByRole("dialog", { name: "Change name and dates" });
  const review = dialog.getByRole("button", { name: "Review change" });
  await review.click();
  await expect(dialog.getByRole("alert")).toHaveText("Nothing is different yet.");
  await dialog.getByLabel("Campaign name").fill("Teacher <gifts>");
  await dialog.getByLabel("End date").fill("2090-01-01");
  await review.click();
  await expect(dialog.getByRole("alert")).toHaveText("The end date is before the start date.");
  await page.screenshot({ path: testInfo.outputPath("edit-dialog.png") });
  await dialog.getByLabel("Start date").fill("2090-01-12");
  await dialog.getByLabel("End date").fill("");
  await review.click();
  expect(posts).toEqual([{ action: "prepareChanges", changes: [{ campaignId: "2", field: "name", value: "Teacher <gifts>" }, { campaignId: "2", field: "dates", value: { startDate: "2090-01-12", endDate: null } }] }]);
  const both = page.getByRole("dialog", { name: "Send 2 changes to Amazon?" });
  expect(await facts(both, "Changes")).toEqual(["Campaigns renamed: 1", "Campaign dates changed: 1"]);
  expect((await facts(both, "Names and dates")).sort()).toEqual(["Teacher badge reels: Jan 10, 2090 to Feb 10, 2090 → Jan 12, 2090, no end date", "Teacher badge reels: Teacher badge reels → Teacher <gifts>"]);
  await page.screenshot({ path: testInfo.outputPath("edit-review.png") });
  await both.getByRole("button", { name: "Confirm and send all 2" }).click();
  await expect(page.getByRole("button", { name: "Pause Teacher <gifts>" })).toBeVisible();
  await go(page, "Search terms");
  await expect(page.getByRole("table", { name: "Search terms" })).toContainText("Teacher <gifts>");
  await go(page, "Ad changes");
  const log = page.getByRole("table", { name: "Change log" });
  await expect(log).toContainText("Jan 12, 2090, no end date");
  await expect(log.getByRole("button", { name: "Change back" })).toHaveCount(2);
  await log.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("edit-log.png") });

  await go(page, "Campaigns");
  // One that has ended can only get a later end, which counts toward the daily limit again.
  await page.getByRole("button", { name: "Change name and dates of Dental <old>" }).click();
  await expect(dialog.getByLabel("Campaign name")).toBeDisabled();
  await dialog.getByLabel("End date").fill("2090-01-01");
  await review.click();
  expect(posts.at(-1)).toEqual({ action: "prepareChange", campaignId: "3", field: "dates", value: { endDate: "2090-01-01" } });
  const one = page.getByRole("dialog", { name: "Send this change to Amazon?" });
  expect(await facts(one, "Change")).toEqual(["Campaign: Dental <old>", "Current dates: Jan 1, 2025 to Jan 1, 2026", "New dates: Jan 1, 2025 to Jan 1, 2090", "All budgets now: $20.00 a day", "All budgets after: $25.00 a day", "Your limit: $30.00 a day"]);
  await expect(one).toContainText("can spend money again right away");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Change name and dates of Nurse badge reels" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("edit-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("a budget change checks the amount and asks twice about a large one", async ({ page }) => {
  const large = change({ field: "budget", before: 1000, after: 2500, totalAfter: 3500, isLarge: true });
  const posts = await openApp(page, "/amazon-ads", connected(), {
    prepareChange: (route) => route.fulfill({ json: { changeId: "c1", controls: controls({ changes: [large] }) } }),
    confirmChange: (route) => route.fulfill({ status: 422, json: { error: "This would take your daily budgets to $35.00, above your limit of $30.00." } }),
  });
  await dismiss(page);
  await page.getByRole("button", { name: "Change daily budget of Teacher badge reels, now $10.00" }).click();
  const amount = page.getByLabel("Daily budget in dollars");
  await amount.fill("0.50");
  await page.getByRole("button", { name: "Review change" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "at least $1.00" })).toBeVisible();
  expect(posts).toEqual([]);
  await amount.fill("25");
  await amount.press("Enter");
  const send = page.getByRole("button", { name: "Confirm and send" });
  await expect(send).toBeDisabled();
  expect(posts.at(-1)).toEqual({ action: "prepareChange", campaignId: "2", field: "budget", value: 2500 });
  await page.getByLabel(/more than double/).check();
  await send.click();
  await expect(page.getByRole("dialog")).toContainText("above your limit of $30.00");
  expect(posts.at(-1)).toMatchObject({ action: "confirmChange", largeChange: true });
});

test("someone without permission can prepare but not send, and limits and the stop switch are saved", async ({ page }, testInfo) => {
  await openApp(page, "/amazon-ads/changes", connected(), { controls: (route) => route.fulfill({ json: { controls: controls({ canConfirm: false, changes: [change()] }) } }) });
  await dismiss(page);
  await expect(page.getByText("Your sign-in can't confirm ad changes")).toBeVisible();
  await expect(page.getByRole("button", { name: "Review and confirm" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change limit" })).toHaveCount(0);

  const second = await page.context().newPage();
  const limits = { limitCents: 3000, maxBidCents: null, maxBudgetCents: null, maxIncreasePercent: 50, isStopped: false };
  let shown = limits;
  const answer = (route) => route.fulfill({ json: { controls: controls({ limitCents: shown.limitCents, limits: shown, changes: [change()] }) } });
  const posts = await openApp(second, "/amazon-ads/changes", connected(), {
    controls: answer, setLimits: (route, { values }) => { shown = { ...values, isStopped: false }; return answer(route); }, setSending: (route, { isStopped }) => { shown = { ...shown, isStopped }; return answer(route); },
  });
  await dismiss(second);
  await second.getByRole("button", { name: "Change limits" }).click();
  const dialog = second.getByRole("dialog", { name: "Change your limits" });
  await dialog.getByLabel("All running campaigns together").fill("40");
  await dialog.getByLabel("Highest bid").fill("0");
  await dialog.getByRole("button", { name: "Save limits" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Highest bid: enter an amount of at least $0.02, or leave it empty for no limit.");
  await dialog.getByLabel("Highest bid").fill("1.50");
  await dialog.getByLabel("Largest increase").fill("");
  await second.screenshot({ path: testInfo.outputPath("limits-dialog.png") });
  await dialog.getByRole("button", { name: "Save limits" }).click();
  await expect(second.locator(".ads-limit")).toContainText("Your limit is $40.00. Highest bid: $1.50.");
  const { isStopped, ...current } = limits;
  expect(posts).toEqual([{ action: "setLimits", values: { limitCents: 4000, maxBidCents: 150, maxBudgetCents: null, maxIncreasePercent: null }, current }]);

  await second.getByRole("button", { name: "Stop all changes" }).click();
  await second.getByRole("dialog").getByRole("button", { name: "Stop all changes" }).click();
  await expect(second.getByText("Sending ad changes is stopped.")).toBeVisible();
  await expect(second.getByRole("button", { name: /^Review and confirm/ })).toHaveCount(0);
  await expect(second.getByRole("button", { name: "Allow changes again" })).toBeFocused();
  await second.screenshot({ path: testInfo.outputPath("stopped.png"), fullPage: true });
  await second.getByRole("button", { name: "Allow changes again" }).click();
  await second.getByRole("button", { name: "Allow changes", exact: true }).click();
  await expect(second.getByRole("button", { name: /^Review and confirm/ })).toHaveCount(1);
  expect(posts.slice(1)).toEqual([{ action: "setSending", isStopped: true }, { action: "setSending", isStopped: false }]);
});

test("results stay when budgets cannot be read, and phones fit", async ({ page }, testInfo) => {
  let works = false;
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, "/amazon-ads", connected(), { controls: (route) => (works ? route.fulfill({ json: { controls: controls({ changes: [change()] }) } }) : route.fulfill({ status: 502, json: { error: "Amazon Ads did not respond." } })) });
  await dismiss(page);
  await expect(page.getByText("ads can't be changed right now")).toBeVisible();
  await expect(page.locator(".ads-all-row")).toContainText("$64.20");
  await expect(page.getByRole("button", { name: /^Pause/ })).toHaveCount(0);
  works = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Pause Nurse badge reels" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("phone-top.png") });
  await page.getByRole("button", { name: "Pause Nurse badge reels" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("phone-campaigns.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("shows who prepared a change and why, before it is confirmed", async ({ page }, testInfo) => {
  const waiting = change({ field: "bid", itemId: "k1", item: "badge holder, Phrase match", before: 70, after: 55, defaultCents: 50, preparedBy: "Marketing", reason: "22 clicks and $12.40 spent in 30 days, <no> orders." });
  await page.setViewportSize({ width: 1064, height: 1136 });
  await openApp(page, "/amazon-ads/changes", connected(), { controls: (route) => route.fulfill({ json: { controls: controls({ changes: [waiting, change({ id: "c2" })] }) } }) });
  await dismiss(page);
  const section = page.locator(".amazon-waiting");
  const cells = (row) => row.evaluate((node) => [...node.cells].map((cell) => cell.innerText.trim().replace(/\s+/g, " ")));
  const table = section.getByRole("table", { name: "Changes waiting" });
  expect(await cells(table.getByRole("row").nth(0))).toEqual(["Campaign", "Ad group", "Keyword", "Change", "Now", "New", "Spend", "Sales", "Orders", "ACOS", "ROAS", "Clicks", "CPC", "CTR", "Views", "Confirm or discard"]);
  expect(await cells(table.getByRole("row").nth(1))).toEqual(["Teacher badge reels", "Main", "badge holder Phrase match", "Bid", "$0.70", "$0.55", "$12.40", "$0.00", "0", "–", "0.00", "22", "$0.56", "0.75%", "2,950", "Confirm Discard"]);
  expect((await cells(table.getByRole("row").nth(3))).slice(0, 7)).toEqual(["Teacher badge reels", "", "", "Status", "Running", "Paused", "$22.10"]);
  await page.screenshot({ path: testInfo.outputPath("waiting.png") });
  await expect(section.locator(".ads-note-row").first()).toHaveText(/^Marketing Dec 27, .* 22 clicks and \$12.40 spent in 30 days, <no> orders\.$/);
  await section.getByRole("button", { name: /^Review and confirm: / }).first().click();
  await expect(page.getByRole("dialog", { name: "Send this change to Amazon?" })).toContainText("Marketing: 22 clicks");
  await page.screenshot({ path: testInfo.outputPath("agent-change.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("agent-change-phone.png") });
  await expect(page.getByRole("button", { name: "Confirm and send" })).toBeVisible();
  await page.keyboard.press("Escape");
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("waiting-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("confirms or discards the whole waiting list at once", async ({ page }, testInfo) => {
  const row = (index, values = {}) => change({ id: `c${index}`, field: "bid", itemId: "k1", item: "badge holder, Phrase match", before: 70, after: 55, defaultCents: 50, preparedBy: "Marketing", reason: `Reason ${index}.`, ...values });
  const waiting = [
    ...Array.from({ length: 11 }, (_, index) => row(index)),
    row(11, { after: 160, isLarge: true }), row(12, { moved: true }),
    change({ id: "up", field: "budget", before: 1000, after: 1200, totalBefore: 2000, totalAfter: 2200 }), change({ id: "down", campaignId: "1", campaign: "Nurse badge reels", field: "budget", before: 1000, after: 800, totalBefore: 2000, totalAfter: 1800 }),
  ];
  const sent = new Set();
  const now = () => controls({ changes: waiting.map((entry) => (sent.has(entry.id) ? { ...entry, status: "applied", confirmedAt: "2026-12-27T18:01:00Z", confirmedBy: "mark@example.com" } : entry)) });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const posts = await openApp(page, "/amazon-ads/changes", connected(), {
    controls: (route) => route.fulfill({ json: { controls: now() } }),
    confirmChanges: (route, { ids }) => { for (const id of ids) sent.add(id); return route.fulfill({ json: { results: ids.map((id) => ({ id, status: "accepted", message: null })), stopped: false, controls: now() } }); },
    discardChanges: (route) => route.fulfill({ json: { controls: controls() } }),
  });
  await dismiss(page);
  await expect(page.getByRole("heading", { name: "15 changes waiting" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("many.png") });
  await page.getByRole("button", { name: "Review and confirm all" }).click();
  const review = page.getByRole("dialog", { name: "Send 14 changes to Amazon?" });
  expect(await facts(review, "Changes")).toEqual(["Bids raised: 1", "Bids lowered: 11", "Budgets raised: 1", "Budgets lowered: 1", "All budgets now: $20.00 a day", "All budgets after: $20.00 a day", "Your limit: $30.00 a day"]);
  expect(await facts(review, "More than double")).toEqual(["Teacher badge reels, badge holder, Phrase match: $0.70 to $1.60"]);
  await expect(review).toContainText("1 change is left out");
  const confirm = review.getByRole("button", { name: "Confirm and send all 14" });
  await expect(confirm).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("confirm-all.png") });
  expect(posts).toEqual([]);
  await review.getByRole("checkbox").check();
  await confirm.click();
  await expect(page.getByText("14 of 14 changes sent.")).toBeVisible();
  expect(posts.map(({ ids }) => ids.length)).toEqual([10, 4]);
  expect(posts[0].ids[0]).toBe("down");
  expect(posts[1].ids.at(-1)).toBe("up");
  expect(posts[0]).toMatchObject({ action: "confirmChanges", confirmed: true, largeIds: ["c11"], batchId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  expect(posts[1]).toMatchObject({ largeIds: [], batchId: posts[0].batchId });
  await expect(page.getByRole("heading", { name: "1 change waiting" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ad changes, 1 to approve" })).toBeVisible();

  sent.clear();
  await page.getByRole("button", { name: "Refresh the page" }).click();
  await page.getByRole("button", { name: "Discard all" }).click();
  expect(posts).toHaveLength(2);
  await page.getByRole("button", { name: "Discard all 15" }).click();
  await expect(page.locator(".amazon-waiting")).toHaveCount(0);
  expect(posts[2].ids).toHaveLength(15);
  await expect(page.getByRole("button", { name: "Ad changes", exact: true })).toBeVisible();
});

test("a negative keyword shows what its searches did", async ({ page }, testInfo) => {
  const add = change({ field: "negative", itemId: "2|PHRASE|badge reel", item: "badge reel, Negative phrase", before: "REMOVED", after: "ADDED", totalAfter: undefined, preparedBy: "Marketing", reason: "Not sold on Amazon yet." });
  const remove = change({ id: "c2", field: "negative", itemId: "g2|EXACT|badge holders", item: "badge holders, Negative exact", before: "ADDED", after: "REMOVED", totalAfter: undefined });
  const done = { ...add, id: "c3", status: "applied", confirmedAt: "2026-12-27T18:01:00Z", confirmedBy: "mark@example.com" };
  const negatives = [{ id: "2|PHRASE|badge reel", campaignId: "2", adGroupId: null, keyword: "badge reel", matchType: "PHRASE" }];
  await page.setViewportSize({ width: 1440, height: 1000 });
  const posts = await openApp(page, "/amazon-ads/changes", connected(), {
    controls: (route) => route.fulfill({ json: { controls: controls({ negatives, changes: [add, remove, done] }) } }),
    prepareChange: (route) => route.fulfill({ status: 409, json: { error: "Enough for this test." } }),
  });
  await dismiss(page);
  const rows = page.getByRole("table", { name: "Changes waiting" }).getByRole("row");
  await expect(rows.nth(1)).toContainText(/Teacher badge reels\s*Whole campaign\s*badge reel\s*Negative phrase\s*Negative keyword\s*Not blocked\s*Blocked\s*\$9\.70\s*\$59\.97/);
  await expect(rows.nth(3)).toContainText(/Main\s*badge holders\s*Negative exact\s*Negative keyword\s*Blocked\s*Not blocked\s*\$12\.40/);
  await page.screenshot({ path: testInfo.outputPath("negatives.png") });
  await page.getByRole("button", { name: /^Review and confirm: / }).first().click();
  const review = page.getByRole("dialog");
  expect(await facts(review, "Change")).toEqual(["Campaign: Teacher badge reels", "Ad group: Whole campaign", "Keyword: badge reel", "Keyword type: Negative phrase", "Current status: Not blocked", "New status: Blocked"]);
  expect((await facts(review, "Searches with these words, last 30 days")).slice(0, 3)).toEqual(["Spend: $9.70", "Ad sales: $59.97", "Orders: 3"]);
  await page.screenshot({ path: testInfo.outputPath("negative-review.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Change back" }).click();
  expect(posts).toEqual([{ action: "prepareChange", campaignId: "2", itemId: "2|PHRASE|badge reel", field: "negative", value: "REMOVED" }]);
});

test("says which changes were not made when Amazon stops answering", async ({ page }) => {
  const waiting = ["a", "b", "c"].map((id) => change({ id, field: "bid", itemId: "k1", item: "badge holder, Phrase match", before: 70, after: 55 }));
  const after = controls({ changes: [{ ...waiting[0], status: "applied" }, { ...waiting[1], status: "unknown", message: "Amazon Ads did not respond." }, waiting[2]] });
  await openApp(page, "/amazon-ads/changes", connected(), {
    controls: (route) => route.fulfill({ json: { controls: controls({ changes: waiting }) } }),
    confirmChanges: (route) => route.fulfill({ json: { results: [{ id: "a", status: "applied" }, { id: "b", status: "unknown", message: "Amazon Ads did not respond." }], stopped: true, controls: after } }),
  });
  await dismiss(page);
  await page.getByRole("button", { name: "Review and confirm all" }).click();
  await page.getByRole("button", { name: "Confirm and send all 3" }).click();
  await expect(page.getByRole("dialog")).toContainText("1 of 3 changes were sent. Teacher badge reels, badge holder, Bid: it is not clear whether Amazon made it. Amazon Ads did not respond. 1 more was not sent");
  await page.keyboard.press("Escape");
  await expect(page.getByText("1 of 3 changes sent.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "1 change waiting" })).toBeVisible();
});

test("lists finished changes in a table with their full reasons", async ({ page }, testInfo) => {
  const reason = "33 clicks and $29.04 spent from Nov 27 to Dec 26 without one order, while the exact match of the same words still gets a sale each week. A lower bid keeps it visible but cheaper.";
  const done = (values) => change({ status: "applied", confirmedAt: "2026-12-27T18:01:00Z", confirmedBy: "mark@example.com", ...values });
  const changes = [
    done({ id: "c1", field: "bid", itemId: "k1", item: "badge holder, Phrase match", before: 88, after: 70, preparedBy: "Marketing", reason }),
    done({ id: "c2", field: "target_state", itemId: "gone", item: "old words, Exact match", status: "failed", message: "Amazon still does not show this change." }),
    done({ id: "c3", field: "budget", before: 500, after: 1000 }),
    done({ id: "c4", field: "limit", campaignId: null, campaign: "", before: 2000, after: 3000 }),
  ];
  await page.setViewportSize({ width: 1064, height: 1136 });
  await openApp(page, "/amazon-ads/changes", connected(), { controls: (route) => route.fulfill({ json: { controls: controls({ changes }) } }) });
  await dismiss(page);
  const log = page.getByRole("table", { name: "Change log" });
  await expect(log.getByRole("row")).toContainText(["When", "Phrase match", `Marketing: ${reason}`, "old words, Exact match", "Amazon still does not show this change.", "Daily budget", "All campaigns"]);
  await expect(log.getByRole("button", { name: "Change back" })).toHaveCount(2);
  await log.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("log-table.png") });
  expect(await log.evaluate((node) => node.scrollWidth <= node.parentElement.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await log.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("log-table-phone.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("reviews a new campaign in full and finishes one that is not complete", async ({ page }, testInfo) => {
  const plan = {
    name: "Counselor Badge Reels", budgetCents: 500, bidStrategy: "SALES_DOWN_ONLY", placementAdjustments: [{ placement: "TOP_OF_SEARCH", percent: 20 }],
    adGroups: [{ name: "Main", defaultBidCents: 50, products: [{ sku: "COUNSELOR-REEL-01", asin: "B0ONE", title: "Personalized School Counselor Badge Reel <retractable>, Custom Name ID Holder Gift" }], keywords: [{ keyword: "counselor badge reel", matchType: "EXACT", bidCents: 80 }, { keyword: "school counselor gifts", matchType: "PHRASE", bidCents: null }], negatives: [{ keyword: "badge buddy", matchType: "PHRASE" }] }],
  };
  const base = { id: "c1", field: "new_campaign", campaignId: "new:counselor badge reels", campaign: plan.name, itemId: null, before: "NONE", after: "CREATED", plan, preparedBy: "Marketing", reason: "New listing, now for sale.", totalBefore: undefined, totalAfter: undefined };
  const waiting = change(base);
  const others = ["b1", "b2"].map((id) => change({ id, field: "bid", itemId: "k1", item: "badge holder, Phrase match", before: 70, after: 55 }));
  const failed = change({ ...base, status: "failed", campaignId: "77", confirmedAt: "2026-12-28T20:00:00Z", message: "The campaign is on Amazon, paused, but not complete. Product COUNSELOR-REEL-01: Not eligible." });
  await page.setViewportSize({ width: 1064, height: 1136 });
  let step = "waiting";
  const posts = await openApp(page, "/amazon-ads/changes", connected(), {
    controls: (route) => route.fulfill({ json: { controls: controls({ changes: step === "done" ? [{ ...failed, status: "applied", message: null }] : [waiting, ...others] }) } }),
    confirmChange: (route) => route.fulfill({ json: { changeId: "c1", status: "failed", message: failed.message, controls: controls({ changes: [failed] }) } }),
    finishCampaign: (route) => { step = "done"; return route.fulfill({ json: { changeId: "c1", status: "applied", message: null, controls: controls({ changes: [{ ...failed, status: "applied", message: null }] }) } }); },
  });
  await dismiss(page);
  const table = page.getByRole("table", { name: "Changes waiting" });
  await expect(table).toContainText("1 ad group, 1 product, 2 keywords, 1 negative keyword");
  await expect(table).toContainText("New listing, now for sale.");
  await page.screenshot({ path: testInfo.outputPath("new-campaign-waiting.png") });
  await page.getByRole("button", { name: "Review and confirm all" }).click();
  await expect(page.getByRole("dialog")).toContainText("The new campaign needs a separate review.");
  await expect(page.getByRole("button", { name: "Confirm and send all 2" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Review and confirm: Counselor Badge Reels" }).click();
  const review = page.getByRole("dialog");
  expect(await facts(review, "New campaign")).toEqual(["Campaign: Counselor Badge Reels", "Daily budget: $5.00", "Starts: Paused", "Bidding: Dynamic bids, down only", "Bids for top of search: Up to 20% higher"]);
  expect(await facts(review, "2 keywords")).toEqual(["Keyword: Type: Bid", "counselor badge reel: Exact match: $0.80", "school counselor gifts: Phrase match: $0.50 (default bid)"]);
  await expect(review).toContainText("<retractable>");
  await page.screenshot({ path: testInfo.outputPath("new-campaign-review.png") });
  await page.getByRole("button", { name: "Confirm and create" }).click();
  await expect(page.getByRole("dialog")).toContainText("Not eligible.");
  await page.keyboard.press("Escape");
  const log = page.getByRole("table", { name: "Change log" });
  await expect(log).toContainText("Not complete");
  await page.getByRole("button", { name: "Finish: Counselor Badge Reels" }).click();
  await expect(page.getByRole("dialog")).toContainText("sends only what Amazon does not have yet");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("new-campaign-phone.png") });
  await page.getByRole("button", { name: "Confirm and finish" }).click();
  await expect(page.getByText("Counselor Badge Reels is on Amazon, paused.")).toBeVisible();
  await expect(log).toContainText("Created, paused");
  await expect(page.getByRole("button", { name: "Change back" })).toHaveCount(0);
  expect(posts).toEqual([{ action: "confirmChange", id: "c1", confirmed: true }, { action: "finishCampaign", id: "c1", confirmed: true }]);
});

test("reviews an automatic campaign with its four groups", async ({ page }, testInfo) => {
  const plan = {
    name: "Search Term Finder", budgetCents: 100, isAutomatic: true, bidStrategy: "SALES_DOWN_ONLY", placementAdjustments: [],
    adGroups: [{
      name: "Main", defaultBidCents: 25, products: [{ sku: "4569116470", asin: "B0ONE", title: "School Counselor Badge Reel" }], keywords: [], negatives: [{ keyword: "badge buddy", matchType: "PHRASE" }],
      automaticGroups: [{ group: "CLOSE_MATCH", state: "ENABLED", bidCents: 30 }, { group: "LOOSE_MATCH", state: "ENABLED", bidCents: null }, { group: "SUBSTITUTES", state: "ENABLED", bidCents: 20 }, { group: "COMPLEMENTS", state: "PAUSED", bidCents: null }],
    }],
  };
  await openApp(page, "/amazon-ads/changes", connected(), { controls: (route) => route.fulfill({ json: { controls: controls({ changes: [change({ id: "a1", field: "new_campaign", campaignId: "new:search term finder", campaign: plan.name, itemId: null, before: "NONE", after: "CREATED", plan, preparedBy: "Marketing", reason: "Finds new search terms.", totalBefore: undefined, totalAfter: undefined })] }) } }) });
  await dismiss(page);
  await expect(page.getByRole("table", { name: "Changes waiting" })).toContainText("1 ad group, 1 product, automatic targeting, 1 negative keyword");
  await page.getByRole("button", { name: "Review and confirm: Search Term Finder" }).click();
  const review = page.getByRole("dialog");
  expect(await facts(review, "New campaign")).toEqual(["Campaign: Search Term Finder", "Daily budget: $1.00", "Starts: Paused", "Targeting: Automatic. Amazon picks the searches and products.", "Bidding: Dynamic bids, down only"]);
  expect(await facts(review, "Automatic targeting")).toEqual(["Group: Shows the ad for: Bid", "Close match: Searches close to the product: $0.30", "Loose match: Searches loosely related to it: $0.25 (default bid)", "Substitutes: Pages of similar products: $0.20", "Complements: Pages of products that go with it: Off"]);
  await expect(review).not.toContainText("0 keywords");
  await page.screenshot({ path: testInfo.outputPath("automatic-review.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("automatic-phone.png") });
});

test("shows the newer kinds of changes, and changes a confirmed list back", async ({ page }, testInfo) => {
  const products = [{ id: "p1", campaignId: "2", adGroupId: "g2", asin: "B012345678", state: "PAUSED" }];
  const item = (id, values) => change({ id, preparedBy: "Marketing", reason: `Reason for ${id}.`, totalBefore: undefined, totalAfter: undefined, ...values });
  const kinds = [
    item("keyword", { field: "new_target", itemId: "g2|PHRASE|teacher gift", item: "teacher gift, Phrase match", before: "NONE", after: null, defaultCents: 50 }),
    item("product", { field: "product_state", itemId: "p1", item: "Teacher Badge Reel, B012345678", before: "ENABLED", after: "PAUSED" }),
    item("group", { field: "group_state", itemId: "g2", item: "Main", before: "ENABLED", after: "PAUSED" }),
    item("placement", { field: "placement", itemId: "TOP_OF_SEARCH", item: "Top of search", before: 0, after: 150, isLarge: true }),
    item("strategy", { field: "bid_strategy", itemId: "strategy", item: "Bidding strategy", before: "SALES_DOWN_ONLY", after: "MANUAL" }),
    item("block", { field: "negative", itemId: "g2|PRODUCT|b0aaaaaaaa", item: "B0AAAAAAAA, Negative product", before: "REMOVED", after: "ADDED" }),
  ];
  let changes = kinds;
  const now = () => controls({ changes, products, bids: { ...bids, targets: [...bids.targets, { id: "new", adGroupId: "g2", name: "teacher gift", kind: "Phrase match", state: "ENABLED", bidCents: null }] } });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const posts = await openApp(page, "/amazon-ads/changes", connected(), {
    controls: (route) => route.fulfill({ json: { controls: now() } }),
    undoBatch: (route) => { changes = [item("back", { field: "product_state", itemId: "p1", item: "Teacher Badge Reel, B012345678", before: "PAUSED", after: "ENABLED" }), ...changes]; return route.fulfill({ json: { saved: 1, refused: 1, results: [{ index: 0, id: "back" }, { index: 1, problem: "That is above your highest bid." }], controls: now() } }); },
  });
  await dismiss(page);
  const table = page.getByRole("table", { name: "Changes waiting" });
  // Large ones come first.
  await expect(table.getByRole("row").nth(1)).toContainText("Top of search");
  await expect(table).toContainText("Not there");
  await expect(table).toContainText("Fixed bids");
  await expect(table.getByRole("row").filter({ hasText: "B0AAAAAAAA" })).toContainText("Negative product");
  await page.screenshot({ path: testInfo.outputPath("kinds.png"), fullPage: true });
  await table.getByRole("button", { name: "Review and confirm: Teacher badge reels, teacher gift" }).click();
  expect(await facts(page.getByRole("dialog"), "Change")).toEqual(["Campaign: Teacher badge reels", "Ad group: Main", "Keyword: teacher gift", "Keyword type: Phrase match", "Current bid: Not there", "New bid: $0.50 (default bid)"]);
  await page.getByRole("button", { name: "Not now" }).click();
  await table.getByRole("button", { name: "Review and confirm: Teacher badge reels, Top of search" }).click();
  expect(await facts(page.getByRole("dialog"), "Change")).toEqual(["Campaign: Teacher badge reels", "Placement: Top of search", "Current bids: No change", "New bids: 150% higher"]);
  await expect(page.getByRole("dialog")).toContainText("more than double the bids there now");
  await page.getByRole("button", { name: "Not now" }).click();
  await page.getByRole("button", { name: "Review and confirm all" }).click();
  expect(await facts(page.getByRole("dialog"), "Changes")).toEqual(["Negative keywords added: 1", "Keywords and products added: 1", "Ad groups paused: 1", "Products paused: 1", "Placement bids changed: 1", "Bidding strategies changed: 1"]);
  await page.screenshot({ path: testInfo.outputPath("kinds-review.png") });
  await page.getByRole("button", { name: "Not now" }).click();

  changes = kinds.map((entry) => ({ ...entry, status: "applied", batchId: "00000000-0000-4000-8000-000000000001", confirmedAt: "2026-12-27T18:01:00Z", confirmedBy: "mark@example.com" }));
  await page.getByRole("button", { name: "Refresh the page" }).click();
  const log = page.getByRole("table", { name: "Change log" });
  await expect(log.getByRole("button", { name: "Pause", exact: true })).toHaveCount(1);
  await expect(log.getByRole("button", { name: "Change back" })).toHaveCount(1);
  await log.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("kinds-log.png") });
  await log.getByRole("button", { name: "Change all back" }).click();
  await expect(page.getByText("1 change can't be changed back. That is above your highest bid.")).toBeVisible();
  await dismiss(page);
  await expect(page.getByText("1 old value waiting for your review.")).toBeVisible();
  expect(posts).toEqual([{ action: "undoBatch", batchId: "00000000-0000-4000-8000-000000000001" }]);
});

test("says why one change was refused, and asks for a reload after an update", async ({ page }) => {
  const waiting = [change({ id: "a", field: "bid", itemId: "k1", item: "badge holder, Phrase match", before: 70, after: 55 }), change({ id: "b" })];
  let appVersion = "one";
  await openApp(page, "/amazon-ads/changes", connected(), {
    controls: (route) => route.fulfill({ json: { controls: controls({ changes: waiting }), appVersion } }),
    confirmChanges: (route) => route.fulfill({ json: { results: [{ id: "a", status: "applied" }, { id: "b", status: "failed", message: "Another ad change is being sent." }], stopped: false, appVersion, controls: controls({ changes: [{ ...waiting[0], status: "applied" }, waiting[1]] }) } }),
  });
  await dismiss(page);
  await expect(page.getByText("2 changes waiting")).toBeVisible();
  await expect(page.getByText("The app was updated")).toHaveCount(0);
  await page.getByRole("button", { name: "Review and confirm all" }).click();
  await page.getByRole("button", { name: "Confirm and send all 2" }).click();
  await expect(page.getByRole("dialog")).toContainText("1 of 2 changes were sent. Teacher badge reels, Status: not sent, and still waiting. Another ad change is being sent.");
  await dismiss(page);
  appVersion = "two";
  await page.getByRole("button", { name: "Refresh the page" }).click();
  await expect(page.getByText("The app was updated after you opened this page.")).toBeVisible();
  await page.getByRole("button", { name: "Reload the page" }).click();
  await dismiss(page);
  await expect(page.getByText("2 changes waiting")).toBeVisible();
  await expect(page.getByText("The app was updated")).toHaveCount(0);
});

test("shows total sales by listing beside the ads, and week by week", async ({ page }, testInfo) => {
  await openApp(page, "/amazon-ads/sales", connected());
  await dismiss(page);
  const sales = page.getByRole("table", { name: "Sales by listing" });
  await expect(sales.getByRole("row", { name: /All listings/ })).toContainText("$479.76");
  const nurse = sales.getByRole("row", { name: /Nurse badge reel <custom>/ });
  for (const text of ["$419.79", "Up 40% from $300.00", "$239.88", "10.0%"]) await expect(nurse).toContainText(text);
  await expect(sales.getByRole("row", { name: /Teacher badge reel/ })).toContainText("Can't tell");
  await expect(sales.getByRole("row", { name: /Old reel/ })).toContainText("Not on Amazon now");
  await expect(sales.getByText("Quiet reel 9")).toHaveCount(0);
  await page.getByRole("button", { name: "Show all listings" }).click();
  await expect(sales.getByText("Quiet reel 9")).toBeVisible();
  await page.getByRole("button", { name: "Show fewer listings" }).click();
  await nurse.locator("[data-sales-open]").click();
  await expect(nurse.locator("[data-sales-open]")).toBeFocused();
  await expect(page.getByText("Saved ad results start Oct 6, 2026")).toBeVisible();
  await page.locator("[data-sales-chart]").hover();
  await expect(page.locator("[data-tip]")).toContainText("Total sales");
  await page.locator(".ads-weeks").screenshot({ path: testInfo.outputPath("sales.png") });
  await page.getByText("Show the numbers by week").click();
  await expect(page.getByRole("table", { name: /Weeks of Nurse/ }).getByRole("row")).toHaveCount(51);
  await nurse.locator("[data-sales-open]").click();
  await expect(page.locator("[data-sales-chart]")).toHaveCount(0);
});

test("says when ad results per listing are missing, and tries again after an error", async ({ page }) => {
  let isBroken = true;
  await openApp(page, "/amazon-ads/sales", connected(), { salesByListing: (route, body) => {
    if (isBroken) return route.fulfill({ status: 500, json: { error: "Not <now>." } });
    const answer = salesByListing(body);
    const none = { adSpendCents: null, adSalesCents: null, withoutAdsCents: null };
    return route.fulfill({ json: { salesByListing: { ...answer, ads: { firstDay: null, problem: null }, all: { ...answer.all, ...none }, rows: answer.rows.map((row) => ({ ...row, ...none })) } } });
  } });
  await dismiss(page);
  const section = page.locator("[data-sales]");
  await expect(section.getByRole("alert")).toContainText("Not <now>.");
  isBroken = false;
  await section.getByRole("button", { name: "Try again" }).click();
  await expect(section).toContainText("not ready for these days");
  await expect(section.getByRole("row", { name: /Nurse/ })).toContainText("$419.79");
  await expect(section.getByRole("table")).not.toContainText("$0.00$0.00");
});

test("fits sales by listing on a phone", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, "/amazon-ads/sales", connected());
  await dismiss(page);
  await page.getByRole("button", { name: /^Nurse/ }).click();
  await expect(page.locator("[data-sales-chart]")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator(".ads-weeks").screenshot({ path: testInfo.outputPath("sales-phone.png") });
});

test("the dashboard shows the figures, the charts, and the changes behind a marker", async ({ page }, testInfo) => {
  await openApp(page, "/amazon-ads", connected({ periods: null }), { dashboard: (route, body) => route.fulfill({ json: { dashboard: dashboardData({}, body) } }) });
  await dismiss(page);
  await go(page, "Ads dashboard");
  await expect(page).toHaveURL(/\/amazon-ads\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Ads dashboard", level: 1 })).toBeVisible();
  const tiles = page.locator(".ads-dash-tiles > div");
  await expect(tiles).toHaveText([/ACOS60\.0%Same as before/, /Ad spend\$43\.50Same as before, \$43\.5087 clicks, \$0\.50 each/, /Ad sales\$72\.50.*29 orders, was 29/, /Total Amazon sales\$290\.00.*15\.0% of the sales on Dec 9 to Jan 6/]);
  await expect(page.getByText("The ad figures cover Dec 9 to Jan 6.")).toBeVisible();
  await expect(page.getByText("Dec 31 to Jan 6 are still being counted")).toBeVisible();
  const table = page.getByRole("table", { name: "Results by campaign" });
  await expect(table.getByRole("row", { name: /Dental/ })).toContainText("No sales");
  await expect(table.getByRole("row", { name: /Nurse <reels>/ })).toContainText("40.0%");
  const chart = page.locator('[data-plot="acos"]');
  await expect(chart.locator("[data-series]")).toHaveCount(3);
  await page.getByRole("button", { name: /^Dental/ }).click();
  await expect(chart.locator("[data-series]")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^Dental/ })).toBeFocused();
  await page.getByRole("button", { name: "1 ad change, Dec 28" }).click();
  await expect(page.locator("[data-changes]")).toContainText("Dental <old>. Bid, badge holder, Phrase match: $0.88 to $0.80");
  await chart.locator("svg").hover();
  await expect(chart.locator("[data-tip]")).toContainText("28 days ending");
  await page.screenshot({ path: testInfo.outputPath("dashboard.png") });
  await page.getByRole("button", { name: "Before Claude's changes" }).click();
  await expect(page.getByText("19 days are in both periods.")).toBeVisible();
  await expect(page.getByText("amounts are compared per day")).toBeVisible();
  await page.getByText("Show the numbers behind the charts").click();
  await expect(page.getByRole("table", { name: "Weeks" }).getByRole("row")).toHaveCount(13);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("dashboard-phone.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the dashboard has the date filter of the main Dashboard", async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date("2027-01-07T18:00:00Z"));
  let isFailing = false;
  const posts = await openApp(page, "/amazon-ads/dashboard", connected(), {
    dashboard: (route, body) => (isFailing ? route.fulfill({ status: 500, json: { error: "Unable to load Amazon Ads. Try again." } }) : route.fulfill({ json: { dashboard: dashboardData({}, body) } })),
  });
  await dismiss(page);
  const filter = page.locator("[data-dashboard]").getByRole("group", { name: "Date range" });
  const tiles = page.locator(".ads-dash-tiles > div");
  await expect(filter.getByRole("button")).toHaveText(["Today", "Yesterday", "7D", "30D", "This Month", "YTD", "Custom"]);
  await expect(filter.getByRole("button", { name: "30D" })).toHaveAttribute("aria-pressed", "true");
  await filter.getByRole("button", { name: "Today" }).click();
  await expect(tiles).toHaveText([/ACOSNot in yet/, /Ad spendNot in yet/, /Ad salesNot in yet/, /Total Amazon sales\$0\.00So far today/]);
  await expect(page.getByText("The ad figures for this day are not in yet.")).toBeVisible();
  await expect(page.getByText("Amazon has not sent ad results for these days yet.")).toBeVisible();
  await expect(page.locator('[data-plot="acos"] [data-series]')).toHaveCount(3);
  await expect(filter.getByRole("button", { name: "Today" })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("today.png") });
  await filter.getByRole("button", { name: "Yesterday" }).click();
  await expect(tiles.nth(1)).toContainText("$1.50");
  await expect(page.getByText("so Jan 6 is still being counted")).toBeVisible();

  await filter.getByRole("button", { name: "Custom" }).click();
  const calendar = page.getByRole("dialog", { name: "Custom date range" });
  await calendar.getByLabel("Start date").fill("2026-12-20");
  await calendar.getByLabel("End date").fill("2026-12-10");
  await expect(calendar.getByRole("alert")).toContainText("Start date must be on or before end date.");
  await calendar.getByLabel("Start date").fill("2026-09-01");
  await calendar.getByLabel("End date").fill("2026-10-10");
  await page.screenshot({ path: testInfo.outputPath("calendar.png") });
  await calendar.getByRole("button", { name: "Apply Range" }).click();
  await expect(calendar).toHaveCount(0);
  const custom = page.locator("#adsDashboardCustomRangeButton");
  await expect(custom).toBeFocused();
  await expect(custom).toContainText("Sep 1 – Oct 10, 2026");
  await expect(page.getByText("Ad results are saved from Sep 24, 2026. The ad figures cover Sep 24 to Oct 10.")).toBeVisible();
  expect(posts.filter(({ action }) => action === "dashboard").at(-1)).toMatchObject({ range: "custom", startDate: "2026-09-01", endDate: "2026-10-10" });

  // Numbers of other days never stand under the chosen ones.
  isFailing = true;
  await filter.getByRole("button", { name: "7D" }).click();
  await expect(page.getByText("These days could not be read.")).toBeVisible();
  await expect(tiles).toHaveCount(0);
  isFailing = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(tiles.nth(1)).toContainText("$9.00");

  await page.setViewportSize({ width: 390, height: 844 });
  await custom.click();
  await expect(calendar).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("calendar-phone.png"), fullPage: true });
  expect(await page.locator("#amazonAdsWorkspace, .ads-view").first().evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  await page.keyboard.press("Escape");
  await expect(calendar).toHaveCount(0);
  await expect(custom).toBeFocused();
});

test("the ACOS target is checked, saved, and drawn, and a failure keeps what was typed", async ({ page }) => {
  let isFailing = true;
  const posts = await openApp(page, "/amazon-ads/dashboard", connected(), {
    dashboard: (route) => route.fulfill({ json: { dashboard: dashboardData() } }),
    setTargetAcos: (route, body) => (isFailing ? route.fulfill({ status: 409, json: { error: "The target was changed by someone else. Reload the page." } }) : route.fulfill({ json: { target: { percent: body.percent, canSet: true } } })),
  });
  await dismiss(page);
  const input = page.getByLabel("Target ACOS, in percent");
  const save = page.getByRole("button", { name: "Save target" });
  await input.fill("140");
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "from 1 to 100" })).toBeVisible();
  await expect(input).toBeFocused();
  await input.fill("20%");
  await save.click();
  await expect(page.getByText("changed by someone else")).toBeVisible();
  await dismiss(page);
  await expect(input).toHaveValue("20%");
  isFailing = false;
  await save.click();
  await expect(page.locator(".ads-dash-target-line")).toHaveCount(1);
  await expect(input).toHaveValue("20");
  await expect(input).toBeFocused();
  expect(posts.filter(({ action }) => action === "setTargetAcos")).toEqual([{ action: "setTargetAcos", percent: 20, current: null }, { action: "setTargetAcos", percent: 20, current: null }]);
});

test("the dashboard says why it could not be read, and what is not there yet", async ({ page }) => {
  let answer = { status: 500, json: { error: "Unable to load Amazon Ads. Try again." } };
  await openApp(page, "/amazon-ads/dashboard", connected(), { dashboard: (route) => route.fulfill(answer) });
  await dismiss(page);
  await expect(page.getByText("The dashboard could not be read.")).toBeVisible();
  answer = { json: { dashboard: { firstDay: null, target: { percent: null, canSet: false }, updatedAt: null, problem: null } } };
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No ad results are saved yet.")).toBeVisible();
});

test("shows each listing's main image, which opens large", async ({ page }, testInfo) => {
  await openApp(page, "/amazon-ads/sales", connected());
  await dismiss(page);
  const sales = page.getByRole("table", { name: "Sales by listing" });
  await expect(sales.locator("img")).toHaveCount(1);
  await sales.screenshot({ path: testInfo.outputPath("pictures.png") });
  const picture = page.getByRole("button", { name: "View main photo of Nurse badge reel <custom> full screen" });
  await picture.click();
  const viewer = page.getByRole("dialog", { name: "Listing photo" });
  await expect(viewer).toContainText("600 × 600 px");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(picture).toBeFocused();
  // The picture opens only itself, not the weeks.
  await expect(page.locator("[data-sales-chart]")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByRole("button", { name: "Dashboard", exact: true })).not.toBeInViewport();
  await sales.getByRole("row").nth(2).screenshot({ path: testInfo.outputPath("pictures-phone.png") });
});

const positionRow = (keyword, values = {}) => ({ keyword, status: "checked", message: null, checkedAt: "2027-01-04T12:10:00Z", normalCount: 97, adCount: 20, hasPrevious: true, isTracked: true, addedBy: "Marketing", addedAt: null, listings: [], ...values });
const positionListing = (values) => ({ asin: "B0H5TJYK3D", sku: "4569116470", title: "Custom Badge Reel <Personalized>", normal: null, normalOverall: null, ad: null, adOverall: null, previousNormal: null, previousAd: null, ...values });
const positions = (values = {}) => ({
  isConfigured: true, problem: null, canSet: true, cap: 800, weeklyOn: true, trackedCount: 34, leftOut: [], weeklyCostMicros: 51_000, nextCheckAt: "2099-01-11T12:00:00Z", open: null,
  runs: [{ id: "r2", isFirst: false, keywordCount: 33, startedAt: "2027-01-04T12:05:00Z", finishedAt: "2027-01-04T12:15:00Z" }, { id: "r1", isFirst: true, keywordCount: 33, startedAt: "2026-12-29T12:05:00Z", finishedAt: "2026-12-29T12:15:00Z" }],
  rows: [
    positionRow("custom badge reels", { listings: [positionListing({ normal: 4, normalOverall: 8, previousNormal: 9 }), positionListing({ asin: "B2", sku: "COW", title: "Cow Badge Reel", normal: 26, ad: 3, previousNormal: 20, previousAd: 5 })] }),
    positionRow("nurse gifts", { status: "failed", message: "DataForSEO could not finish this search.", checkedAt: null }),
    positionRow("pharmacy lanyard", { addedBy: "Marketing", hasPrevious: false }),
    positionRow("rn badge", { listings: [positionListing({ ad: 17, previousNormal: 60 })] }),
    positionRow("new idea", { status: "new", addedBy: "Mark", checkedAt: null, normalCount: null, hasPrevious: false }),
    ...Array.from({ length: 30 }, (_, index) => positionRow(`quiet word ${index}`)),
  ], ...values,
});
const positionHistory = (route) => route.fulfill({ json: { searchPositionHistory: { count: 2, rows: [{ keyword: "custom badge reels", checkedAt: "2027-01-04T12:10:00Z", normalCount: 97, adCount: 20, positions: [positionListing({ normal: 4 })] }, { keyword: "custom badge reels", checkedAt: "2026-12-29T12:10:00Z", normalCount: 96, adCount: 20, positions: [] }] } } });

test("shows where the listings are in Amazon's search, with earlier checks", async ({ page }, testInfo) => {
  const posts = await openApp(page, "/listings", connected(), {
    searchPositions: (route, { runId }) => route.fulfill({ json: { searchPositions: runId ? positions({ rows: [positionRow("older word")] }) : positions() } }),
    searchPositionHistory: positionHistory,
  });
  await go(page, "Search positions");
  await expect(page).toHaveURL(/\/amazon-ads\/positions$/);
  await dismiss(page);
  const table = page.getByRole("table", { name: "Search positions" });
  const row = (keyword) => table.getByRole("row").filter({ has: page.getByRole("button", { name: keyword, exact: true }) });
  await expect(row("custom badge reels")).toContainText("Custom Badge Reel <Personalized>SKU 4569116470, and 1 more listing#4Up 5#3Another listing#9Ad #5Jan 4, 2027");
  await expect(row("pharmacy lanyard")).toContainText("Added by MarketingNot in the first 97Not checked");
  await expect(row("rn badge")).toContainText("Not found#17#60");
  await expect(row("nurse gifts")).toContainText("Could not be checkedDataForSEO could not finish this search.");
  await expect(row("new idea")).toContainText("Waits for the next check");
  await expect(page.getByText("found for 2 of 33 keywords")).toBeVisible();
  await expect(page.getByText(/Next check: .*costs about \$0\.05/)).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(26);
  await page.screenshot({ path: testInfo.outputPath("positions.png") });
  await page.getByRole("button", { name: "Show all keywords" }).click();
  await expect(table.getByRole("row")).toHaveCount(36);
  await page.getByRole("button", { name: "Not found", exact: true }).click();
  await expect(table.getByRole("row")).toHaveCount(26);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search keywords and listings" }).fill("cow");
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(page.getByRole("searchbox", { name: "Search keywords and listings" })).toBeFocused();
  await page.getByRole("button", { name: "custom badge reels" }).click();
  const checks = page.getByRole("table", { name: "Checks of custom badge reels" });
  await expect(checks.getByRole("row")).toHaveCount(3);
  await expect(checks).toContainText("Dec 29, 2026Not in the first 96");
  await expect(page.getByRole("button", { name: "Remove this keyword" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("history.png") });
  await page.getByRole("searchbox", { name: "Search keywords and listings" }).fill("");
  await page.getByRole("combobox", { name: "Check" }).selectOption("r1");
  await expect(page.getByRole("button", { name: "older word" })).toBeVisible();
  expect(posts.filter(({ action }) => action === "searchPositions").map(({ runId }) => runId)).toEqual([undefined, "r1"]);
});

test("adds and removes keywords, and saves the limit and the weekly checks", async ({ page }, testInfo) => {
  let view = positions({ weeklyOn: false, nextCheckAt: null });
  let release;
  const posts = await openApp(page, "/amazon-ads/positions", connected(), {
    searchPositions: (route) => route.fulfill({ json: { searchPositions: view } }), searchPositionHistory: positionHistory,
    addSearchKeywords: async (route, { keywords }) => {
      if (keywords[0] === "fails") return route.fulfill({ status: 500, json: { error: "The database is busy." } });
      await new Promise((resolve) => { release = resolve; });
      view = { ...view, trackedCount: 35, rows: [positionRow("cow lanyard", { status: "new", addedBy: "Mark" }), ...view.rows] };
      return route.fulfill({ json: { searchKeywords: { trackedCount: 35, cap: 35, results: [{ keyword: "cow lanyard", result: "added" }, { keyword: "too much", result: "refused", problem: "The list is full: it can hold 35 keywords." }] } } });
    },
    removeSearchKeywords: (route) => { view = { ...view, rows: view.rows.slice(1) }; return route.fulfill({ json: { searchKeywords: { results: [{ keyword: "cow lanyard", result: "removed" }] } } }); },
    setSearchSettings: (route, body) => { view = { ...view, ...(body.cap ? { cap: body.cap } : { weeklyOn: body.weeklyOn, nextCheckAt: "2099-01-11T12:00:00Z" }) }; return route.fulfill({ json: { searchPositions: view } }); },
  });
  const box = page.getByRole("textbox", { name: "Keywords to add" });
  const add = page.getByRole("button", { name: "Add keywords" });
  await add.click();
  await expect(page.getByText("Enter at least one keyword.")).toBeVisible();
  await box.fill("fails");
  await add.click();
  await expect(page.getByRole("dialog")).toContainText("The database is busy.");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
  await expect(box).toHaveValue("fails");
  await box.fill("Cow  Lanyard\ntoo much");
  await add.click();
  await expect(page.getByRole("dialog")).toContainText("Adding 2 keywords to the list.");
  await expect.poll(() => typeof release).toBe("function");
  release();
  await expect(page.getByText("1 keyword added, 1 not added. The list now has 35 of at most 35.")).toBeVisible();
  await expect(page.getByText("too much: The list is full")).toBeVisible();
  await expect(box).toHaveValue("too much");
  await page.screenshot({ path: testInfo.outputPath("added.png"), fullPage: true });
  await page.getByRole("button", { name: "cow lanyard" }).click();
  await page.getByRole("button", { name: "Remove this keyword" }).click();
  await expect(page.getByRole("button", { name: "cow lanyard" })).toHaveCount(0);
  await expect(page.getByText("Weekly checks are off.")).toBeVisible();
  await page.getByRole("button", { name: "Start weekly checks" }).click();
  await expect(page.getByRole("button", { name: "Stop weekly checks" })).toBeFocused();
  const cap = page.getByRole("textbox", { name: "Most keywords to check" });
  await cap.fill("9000");
  await cap.press("Enter");
  await expect(page.getByText("Enter a whole number from 1 to 5,000.")).toBeVisible();
  await cap.fill("1,000");
  await cap.press("Enter");
  await expect(cap).toHaveValue("1000");
  expect(posts.filter(({ action }) => /SearchKeywords|SearchSettings/.test(action)).map(({ accessToken: _, ...body }) => body)).toEqual([
    { action: "addSearchKeywords", keywords: ["fails"] }, { action: "addSearchKeywords", keywords: ["cow lanyard", "too much"] }, { action: "removeSearchKeywords", keywords: ["cow lanyard"] },
    { action: "setSearchSettings", weeklyOn: true }, { action: "setSearchSettings", cap: 1000, current: 800 },
  ]);
});

test("says why checks stopped or what is left out, and search positions fit a phone", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let fails = true;
  let empty = false;
  await openApp(page, "/amazon-ads/positions", connected(), {
    searchPositionHistory: positionHistory,
    searchPositions: (route) => (fails ? route.fulfill({ status: 500, json: { error: "Unable to read." } }) : empty ? route.fulfill({ json: { searchPositions: positions({ rows: [], runs: [], trackedCount: 0, weeklyOn: false }) } }) : route.fulfill({ json: { searchPositions: positions({ canSet: false, problem: "DataForSEO has $0.10 left.", leftOut: ["rare word"], open: { startedAt: "2027-01-04T12:05:00Z", keywordCount: 33, doneCount: 12 } }) } })),
  });
  await expect(page.getByText("The search positions could not be read. Unable to read.")).toBeVisible();
  fails = false;
  empty = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The list is empty. Checks start once it has keywords.")).toBeVisible();
  await expect(page.getByText("No keywords yet.")).toBeVisible();
  empty = false;
  await page.getByRole("button", { name: "Refresh the page" }).click();
  await expect(page.getByText("The last try to check stopped. DataForSEO has $0.10 left.")).toBeVisible();
  await expect(page.getByText(/the 1 keyword added last is not checked: rare word/)).toBeVisible();
  await expect(page.getByText("A check is running: 12 of 33 keywords done.")).toBeVisible();
  await expect(page.getByRole("button", { name: /weekly checks/ })).toHaveCount(0);
  await page.getByRole("button", { name: "custom badge reels" }).click();
  await expect(page.getByRole("table", { name: "Checks of custom badge reels" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath("phone.png") });
  await page.getByRole("button", { name: "custom badge reels" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("phone-table.png") });
});
