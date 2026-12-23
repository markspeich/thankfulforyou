import { expect, test } from "playwright/test";

const metrics = (spendCents, salesCents, orders, clicks, impressions) => ({ spendCents, salesCents, orders, clicks, impressions });
const period = (days, startDate) => ({
  days, startDate, endDate: "2026-12-22", totals: metrics(6420, 23988, 12, 107, 14210), searchTermCount: 3,
  campaigns: [{ name: "Nurse badge reels", adType: "SPONSORED_PRODUCTS", ...metrics(4210, 17991, 9, 68, 9120) }, { name: "Teacher badge reels", adType: "SPONSORED_PRODUCTS", ...metrics(2210, 5997, 3, 39, 5090) }],
  searchTerms: [
    { term: "personalized nurse badge reel", campaign: "Nurse badge reels", adGroup: "Main", ...metrics(2630, 13993, 7, 41, 3800) },
    { term: "badge holder", campaign: "Teacher badge reels", adGroup: "Main", ...metrics(1240, 0, 0, 22, 2950) },
    { term: "teacher badge reel <custom>", campaign: "Teacher badge reels", adGroup: "Main", ...metrics(970, 5997, 3, 17, 2140) },
  ],
});
const connected = (values = {}) => ({ state: "connected", accounts: [{ id: "a1", name: "Thankful For You" }], account: { id: "a1", name: "Thankful For You" }, pending: false, error: null, fetchedAt: "2026-12-23T18:00:00Z", periods: [period(7, "2026-12-16"), period(14, "2026-12-09"), period(30, "2026-11-23")], ...values });
const setup = { state: "not_configured", returnUrl: "https://app.example/api/amazon-ads-callback" };

async function openApp(page, path, view, respond = {}) {
  const posts = [];
  await page.addInitScript(() => { window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token"; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/batch-session", (route) => route.fulfill({ json: { workspace: { id: "w" }, batch: { id: "b", workspaceId: "w" } } }));
  await page.route("**/api/production-batch**", (route) => route.fulfill({ json: { batch: { id: "b", workspaceId: "w" }, orderItems: [] } }));
  await page.route("**/api/amazon-ads", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: view });
    const body = route.request().postDataJSON();
    posts.push(body);
    return respond[body.action](route, body);
  });
  await page.goto(path);
  return posts;
}

test("opens from Tools and lists the setup steps before Amazon approves the app", async ({ page }, testInfo) => {
  await openApp(page, "/listings", setup);
  await page.getByRole("group", { name: "Tools" }).getByRole("button", { name: "Amazon Ads" }).click();
  await expect(page).toHaveURL(/\/amazon-ads$/);
  await expect(page.getByRole("heading", { name: "Amazon Ads", level: 1 })).toBeVisible();
  await expect(page.getByText(setup.returnUrl)).toBeVisible();
  await expect(page.getByRole("link", { name: "Request API access" })).toHaveAttribute("href", "https://advertising.amazon.com/about-api");
  await page.getByRole("button", { name: "Done" }).click();
  await page.screenshot({ path: testInfo.outputPath("setup.png") });
});

test("shows spend, sales, and search terms", async ({ page }, testInfo) => {
  await openApp(page, "/amazon-ads", connected());
  await expect(page.locator(".ads-tiles")).toContainText("$64.20");
  await expect(page.locator(".ads-tiles")).toContainText("26.8%");
  await page.getByRole("button", { name: "Done" }).click();
  await page.screenshot({ path: testInfo.outputPath("results.png") });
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

test("refresh shows a working dialog, then waits for Amazon", async ({ page }) => {
  let release;
  const posts = await openApp(page, "/amazon-ads", connected(), { refresh: async (route) => { await new Promise((resolve) => { release = resolve; }); return route.fulfill({ json: connected({ pending: true }) }); } });
  await page.getByRole("button", { name: "Refresh", exact: true }).last().click();
  await expect(page.getByRole("dialog")).toContainText("Refreshing Amazon Ads");
  release();
  await expect(page.getByText("Amazon is preparing your report.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".ads-tiles")).toContainText("$64.20");
  expect(posts).toEqual([{ action: "refresh" }]);
});

test("a failed refresh explains why and keeps the results", async ({ page }) => {
  await openApp(page, "/amazon-ads", connected(), { refresh: (route) => route.fulfill({ status: 502, json: { error: "Amazon Ads did not respond. Try again in a few minutes." } }) });
  await page.getByRole("button", { name: "Refresh", exact: true }).last().click();
  await expect(page.getByRole("dialog")).toContainText("Amazon Ads did not respond.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".ads-tiles")).toContainText("$64.20");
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
  await expect(second.locator(".ads-tiles")).toBeVisible();
  expect(posts).toEqual([{ action: "selectAccount", accountId: "a2" }]);
});

test("a short window scrolls the menu instead of stretching the page", async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 640 });
  await openApp(page, "/amazon-ads", connected());
  await expect(page.locator(".ads-tiles")).toBeVisible();
  expect(await page.locator("#amazonAdsWorkspace").evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(640);
  await page.locator("#productionBatchLogoutButton").scrollIntoViewIfNeeded();
  await expect(page.locator("#productionBatchLogoutButton")).toBeInViewport();
});
