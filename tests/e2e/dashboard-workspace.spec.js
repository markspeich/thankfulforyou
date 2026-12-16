import { expect, test } from "playwright/test";

async function installSession(page) {
  await page.addInitScript(() => {
    window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token";
  });
  await page.route("**/api/batch-session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        workspace: { id: "ws-1", name: "Primary Workspace" },
        batch: { id: "batch-1", workspaceId: "ws-1", name: "Primary Batch" },
        printedBatch: { id: "batch-printed", workspaceId: "ws-1", name: "3D Printed Batch" },
      }),
    });
  });
  await page.route("**/api/production-batch**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        batch: { id: "batch-1", workspaceId: "ws-1", name: "Primary Batch" },
        orderItems: [],
        activeOrderItemId: null,
      }),
    });
  });
  await page.route("**/api/orders**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ orders: [], nextCursor: null, hasMore: false, listingMethods: [] }),
    });
  });
  await page.route("**/api/etsy-connection", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "connected", shopName: "ThankfulForYou", reconnectRequired: false }),
    });
  });
  await page.route("**/api/fonts**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ fonts: [], aliases: [] }) });
  });
  await page.route("**/api/presets**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ snapshot: null }) });
  });
}

function sampleMetrics({ range = "30d", channel = "all", revenueCents = 124500 } = {}) {
  return {
    range,
    channel,
    timeZone: "America/Chicago",
    period: {
      start: "2026-11-17T06:00:00.000Z",
      end: "2026-12-16T23:00:00.000Z",
      comparisonLabel: range === "7d" ? "vs. prior 7 days" : "vs. prior 30 days",
      chartSubtitle: range === "7d" ? "Last 7 days · Daily totals" : "Last 30 days · Daily totals",
    },
    revenueDefinition: "item_subtotal",
    kpis: {
      revenueCents,
      shippingCents: 8400,
      discountCents: 1500,
      taxCents: 6200,
      grandTotalCents: revenueCents + 14600,
      orders: 58,
      units: 84,
      aovCents: Math.round(revenueCents / 58),
      deltas: { revenuePct: 18.4, ordersPct: 12.0, unitsPct: 15.2, aovPct: 5.7 },
    },
    refunds: { count: 2, amountCents: 3600, ratePct: 3.3 },
    channels: {
      etsy: { revenueCents: 74500, orders: 34, units: 50 },
      amazon: { revenueCents: 50000, orders: 24, units: 34 },
    },
    productionLines: {
      acrylic: { revenueCents: 88000, units: 60 },
      printed: { revenueCents: 32000, units: 21 },
      other: { revenueCents: 4500, units: 3 },
    },
    series: [
      { label: "Dec 15", etsy: { revenueCents: 38000, orders: 17, units: 25 }, amazon: { revenueCents: 24000, orders: 11, units: 16 } },
      { label: "Dec 16", etsy: { revenueCents: 36500, orders: 17, units: 25 }, amazon: { revenueCents: 26000, orders: 13, units: 18 } },
    ],
    topProducts: [
      { key: "etsy:sku:SKY-1", title: "Custom Skywalk Badge Reel", marketplace: "etsy", productionMethod: "acrylic", orders: 20, units: 28, revenueCents: 52000 },
      { key: "amazon:sku:3D-1", title: "3D Nurse Stethoscope Reel", marketplace: "amazon", productionMethod: "printed", orders: 14, units: 30, revenueCents: 32000 },
    ],
    queue: {
      openOrders: 12,
      openUnits: 16,
      acrylicOrders: 8,
      printedOrders: 3,
      needsTagOrders: 1,
      shipBy: { overdue: 0, dueToday: 3, dueTomorrow: 4, later: 5, unscheduled: 0 },
    },
    jobs: {
      orderImport: { status: "completed", finishedAt: new Date().toISOString(), summary: { etsy: { imported: 1 }, amazon: { importedItems: 2 } } },
      salesSync: { status: "completed", finishedAt: new Date().toISOString(), summary: { mode: "incremental", etsy: { ordersUpserted: 5 }, amazon: { ordersUpserted: 4 } } },
    },
    syncState: {
      etsyLastSyncedAt: new Date().toISOString(),
      amazonLastSyncedAt: new Date().toISOString(),
      backfillCompletedThrough: new Date().toISOString(),
    },
  };
}

test("navigates to Dashboard, filters range/channel, sorts products, and handles refresh pending/success/error feedback", async ({ page }) => {
  await installSession(page);
  const requests = [];
  let failNext = false;
  let revenueCents = 124500;

  await page.route("**/api/dashboard-metrics**", async (route) => {
    const url = new URL(route.request().url());
    const range = url.searchParams.get("range") || "30d";
    const channel = url.searchParams.get("channel") || "all";
    requests.push({ range, channel });
    if (failNext) {
      failNext = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Dashboard database unavailable." }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(sampleMetrics({ range, channel, revenueCents })),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const dashboard = page.getByRole("region", { name: "Dashboard workspace" });
  await expect(dashboard.locator("#dashboardKpiRevenue")).toHaveText("$1,245");
  await expect(dashboard.locator("#dashboardKpiOrders")).toHaveText("58");
  await expect(dashboard.locator("#dashboardKpiQueue")).toHaveText("12 orders");

  // Switch date range and channel.
  await dashboard.locator('[data-dashboard-range="7d"]').click();
  await expect.poll(() => requests.some((r) => r.range === "7d")).toBe(true);
  await dashboard.locator('[data-dashboard-channel="etsy"]').click();
  await expect.poll(() => requests.some((r) => r.range === "7d" && r.channel === "etsy")).toBe(true);

  // Sort products by units.
  await dashboard.locator("#dashboardProductSort").selectOption("units");
  await expect(dashboard.locator(".dashboard-table tbody tr").first()).toContainText("3D Nurse Stethoscope Reel");

  // Refresh success updates KPIs and restores focus to Refresh button.
  revenueCents = 158000;
  const refreshButton = dashboard.locator("#dashboardRefreshButton");
  await refreshButton.click();
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(dashboard.locator("#dashboardKpiRevenue")).toHaveText("$1,580");
  await expect(dashboard.locator("#dashboardRefreshButton")).toBeFocused();

  // Refresh failure shows red error dialog, retains inline error + Retry, and restores focus.
  failNext = true;
  await dashboard.locator("#dashboardRefreshButton").click();
  await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryDescription")).toContainText("Dashboard database unavailable.");
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(dashboard.locator("#dashboardRefreshButton")).toBeFocused();
  await expect(dashboard.locator("#dashboardErrorBanner")).toContainText("Dashboard database unavailable.");
  await expect(dashboard.locator("#dashboardRetryButton")).toBeVisible();
});
