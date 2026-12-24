import { expect, test } from "playwright/test";

const time = "2026-12-24T12:00:00Z";
const orderAlert = (id, sku, title) => ({ key: `order:${id}`, kind: "order_personalization", subject: id, title, message: "This order arrived without personalization.", details: { orderNumber: `111-000000${id}-0000000`, sku }, createdAt: time, dismissedAt: null });
const listingAlert = (suffix, kind, message) => ({ key: `listing:NURSE:${suffix}`, kind, subject: "NURSE", title: "Nurse Badge Reel", message, details: { sku: "NURSE" }, createdAt: time, dismissedAt: null });
const startingAlerts = () => [
  orderAlert("1", "NURSE", "Nurse Badge Reel"),
  orderAlert("2", "DISCO", "Disco Ball <b>Badge Reel</b>"),
  listingAlert("buyable", "listing_not_buyable", "Shoppers can no longer buy it."),
  listingAlert("search", "listing_not_in_search", "It no longer appears in Amazon search."),
  { ...listingAlert("problem:1", "listing_problem", "Already dismissed."), dismissedAt: time },
];

async function openApp(page, path, { alerts = startingAlerts(), respond = {} } = {}) {
  const posts = [];
  const state = { alerts, posts, setting: null };
  await page.addInitScript(() => { window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token"; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/batch-session", (route) => route.fulfill({ json: { workspace: { id: "w" }, batch: { id: "b", workspaceId: "w" } } }));
  await page.route("**/api/production-batch**", (route) => route.fulfill({ json: { batch: { id: "b", workspaceId: "w" }, orderItems: [] } }));
  await page.route("**/api/listings**", async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      posts.push(body);
      if (respond[body.action]) return respond[body.action](route, body);
      if (body.action === "dismissAlerts") state.alerts = state.alerts.map((alert) => (body.keys.includes(alert.key) ? { ...alert, dismissedAt: time } : alert));
      if (body.action === "saveCustomization") {
        state.setting = body.needsCustomization;
        if (body.needsCustomization === false) state.alerts = state.alerts.filter((alert) => !(alert.kind === "order_personalization" && alert.details.sku === body.amazonSku));
      }
      return route.fulfill({ json: { alerts: state.alerts, needsCustomization: state.setting } });
    }
    const view = url.searchParams.get("view");
    if (respond[view]) return respond[view](route);
    if (view === "alerts") return route.fulfill({ json: { alerts: state.alerts } });
    if (view === "customization") return route.fulfill({ json: { needsCustomization: state.setting } });
    if (view === "catalog") return route.fulfill({ json: { rows: [], etsyListings: [], sources: [{ source: "amazon", fetchedAt: time, error: null }], warnings: [] } });
    if (url.searchParams.has("amazonSku")) return route.fulfill({ json: { listing: { sku: url.searchParams.get("amazonSku"), title: "Live Nurse Reel", buyable: false, issues: [], bullets: [], images: [], attributes: [], checkedAt: time, needsCustomization: state.setting } } });
    return route.fulfill({ json: { draft: { id: url.searchParams.get("id") || "draft-1", revision: 1, title: "Draft title", bullets: [], images: [], warnings: [], facts: {} }, drafts: [], capabilities: {} } });
  });
  await page.goto(path);
  return state;
}
const card = (page, name) => page.locator(".alert-card").filter({ hasText: name });
const nav = (page, count) => page.locator("#alertsWorkspaceButton").and(page.getByRole("button", { name: count ? `Alerts, ${count} open` : "Alerts", exact: true }));

test("counts alerts on every page and lists each order and listing once", async ({ page }) => {
  await openApp(page, "/listings");
  await expect(nav(page, 3)).toBeVisible();
  await nav(page, 3).click();
  await expect(page).toHaveURL(/\/alerts$/);
  await expect(page.locator(".alert-card")).toHaveCount(3);
  await expect(card(page, "Shoppers can no longer buy it.")).toContainText("It no longer appears in Amazon search.");
  await expect(page.getByText("Already dismissed.")).toHaveCount(0);
  await expect(card(page, "Disco Ball <b>Badge Reel</b>")).toBeVisible();
});

test("dismisses a listing's alerts together and opens the live listing", async ({ page }) => {
  const state = await openApp(page, "/alerts");
  await card(page, "Shoppers can no longer").getByRole("button", { name: "View listing" }).click();
  await expect(page).toHaveURL(/\/listings\/amazon%3ANURSE$/);
  await page.goBack();
  await card(page, "Shoppers can no longer").getByRole("button", { name: "Dismiss" }).click();
  await expect(card(page, "Shoppers can no longer")).toHaveCount(0);
  await expect(nav(page, 2)).toBeVisible();
  expect(state.posts).toEqual([{ action: "dismissAlerts", keys: ["listing:NURSE:buyable", "listing:NURSE:search"] }]);
});

test("marks a product as never personalized from its order, and opens the order", async ({ page }) => {
  const state = await openApp(page, "/alerts");
  await card(page, "Disco Ball").getByRole("button", { name: "No personalization needed" }).click();
  await expect(card(page, "Disco Ball")).toHaveCount(0);
  expect(state.posts).toEqual([{ action: "saveCustomization", amazonSku: "DISCO", needsCustomization: false }]);
  await card(page, "Order 111-0000001").getByRole("button", { name: "Open order" }).click();
  await expect(page).toHaveURL(/\/orders\/order%3A111-0000001-0000000$/);
});

test("keeps the alert when saving fails, and says why", async ({ page }) => {
  await openApp(page, "/alerts", { respond: { dismissAlerts: (route) => route.fulfill({ status: 500, json: { error: "Unable to manage listing drafts." } }) } });
  await card(page, "Disco Ball").getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("dialog")).toContainText("Unable to manage listing drafts.");
  await page.keyboard.press("Escape");
  await expect(card(page, "Disco Ball")).toBeVisible();
});

test("explains a failed load and recovers", async ({ page }) => {
  let fail = true;
  await openApp(page, "/alerts", { respond: { alerts: (route) => (fail ? route.fulfill({ status: 500, json: { error: "Unable to load alerts right now." } }) : route.fulfill({ json: { alerts: [] } })) } });
  await expect(page.getByRole("alert").filter({ hasText: "Unable to load alerts right now." })).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No open alerts.")).toBeVisible();
});

for (const [name, path, target] of [["draft", "/listings/draft-1", { draftId: "draft-1" }], ["live listing", "/listings/amazon%3ANURSE%201", { amazonSku: "NURSE 1" }]]) {
  test(`sets whether a product needs personalization on its ${name}`, async ({ page }) => {
    const state = await openApp(page, path);
    const setting = page.getByLabel("Needs personalization");
    await expect(setting).toHaveValue("null");
    await setting.selectOption("No");
    await expect.poll(() => state.posts).toEqual([{ action: "saveCustomization", ...target, needsCustomization: false }]);
    await expect(setting).toHaveValue("false");
    await expect(setting).toBeFocused();
    await page.reload();
    await expect(setting).toHaveValue("false");
  });
}

test("puts the old setting back when saving fails", async ({ page }) => {
  await openApp(page, "/listings/draft-1", { respond: { saveCustomization: (route) => route.fulfill({ status: 500, json: { error: "Not saved." } }) } });
  await page.getByLabel("Needs personalization").selectOption("No");
  await expect(page.getByRole("dialog")).toContainText("Not saved.");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Needs personalization")).toHaveValue("null");
});

test("shows the alert count on a phone without opening the menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, "/listings");
  await page.locator("#mobileAlertsButton").click();
  await expect(page.locator(".alert-card")).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
