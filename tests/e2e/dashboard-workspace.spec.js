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

function sampleMetrics({ range = "30d", startDate = null, endDate = null, channel = "all", revenueCents = 124500 } = {}) {
  return {
    range,
    channel,
    timeZone: "America/Chicago",
    period: {
      start: "2026-11-17T06:00:00.000Z",
      end: "2026-12-16T23:00:00.000Z",
      startDate: startDate || "2026-11-17",
      endDate: endDate || "2026-12-16",
      comparisonLabel: range === "custom" ? "vs. Oct 28 – Nov 4" : range === "7d" ? "vs. prior 7 days" : "vs. prior 30 days",
      chartSubtitle: range === "custom" ? "Nov 5–12 · Daily totals" : range === "7d" ? "Last 7 days · Daily totals" : "Last 30 days · Daily totals",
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
      { key: "etsy:sku:SKY-1", title: "Custom Skywalk Badge Reel", sku: "SKY-1", marketplace: "etsy", productionMethod: "acrylic", orders: 20, units: 28, revenueCents: 52000 },
      { key: "amazon:sku:3D-1", title: "3D Nurse Stethoscope Reel", sku: "3D-1", marketplace: "amazon", productionMethod: "printed", orders: 14, units: 30, revenueCents: 32000 },
    ],
    queue: {
      openOrders: 12,
      openUnits: 16,
      acrylicOrders: 8,
      printedOrders: 3,
      needsTagOrders: 1,
      shipBy: { overdue: 1, dueToday: 3, dueTomorrow: 4, later: 5, unscheduled: 0, upcomingDays: [{ date: "2026-12-22", count: 2 }, { date: "2026-12-23", count: 1 }] },
      shipByItems: { overdue: 2, dueToday: 7, dueTomorrow: 30, later: 9, unscheduled: 0, upcomingDays: [{ date: "2026-12-22", count: 4 }, { date: "2026-12-23", count: 1 }] },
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
    const startDate = url.searchParams.get("startDate");
    const endDate = url.searchParams.get("endDate");
    const channel = url.searchParams.get("channel") || "all";
    requests.push({ range, startDate, endDate, channel });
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
      body: JSON.stringify(sampleMetrics({ range, startDate, endDate, channel, revenueCents })),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const dashboard = page.getByRole("region", { name: "Dashboard workspace" });
  await expect(dashboard.locator("#dashboardKpiRevenue")).toHaveText("$1,245");
  await expect(dashboard.locator("#dashboardKpiOrders")).toHaveText("58");
  await expect(dashboard.locator("#dashboardKpiQueue")).toHaveText("12 orders");
  await expect(dashboard.locator("#dashboardKpiQueueUnits")).toHaveText("16 units");
  if (process.env.QUEUE_SHOT) {
    await dashboard.locator(".dashboard-kpi-card").last().screenshot({ path: process.env.QUEUE_SHOT });
  }
  await expect(dashboard.locator(".dashboard-urgency-tile span")).toHaveText([
    "Overdue", "Today", "Tomorrow", "Tue Dec 22", "Wed Dec 23", "After",
  ]);
  await expect(dashboard.locator(".dashboard-urgency-tile strong")).toHaveText(["2", "7", "30", "4", "1", "9"]);
  if (process.env.URGENCY_SHOT) {
    await dashboard.locator(".dashboard-health-card").screenshot({ path: process.env.URGENCY_SHOT });
  }

  // Dashboard refresh icon matches the Orders page refresh icon.
  const ordersRefreshPaths = await page.locator("#refreshOrdersButton svg path").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("d")));
  const dashboardRefreshPaths = await dashboard.locator("#dashboardRefreshButton svg path").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("d")));
  expect(dashboardRefreshPaths).toEqual(ordersRefreshPaths);

  // Today is the default range.
  await expect(dashboard.locator('[data-dashboard-range="today"]')).toHaveAttribute("aria-pressed", "true");
  expect(requests[0].range).toBe("today");
  // Switch date range and channel.
  await expect(dashboard.locator('[data-dashboard-range="yesterday"]')).toHaveText("Yesterday");
  await dashboard.locator('[data-dashboard-range="yesterday"]').click();
  await expect.poll(() => requests.some((r) => r.range === "yesterday")).toBe(true);
  await dashboard.locator('[data-dashboard-range="7d"]').click();
  await expect.poll(() => requests.some((r) => r.range === "7d")).toBe(true);
  await dashboard.locator('[data-dashboard-channel="etsy"]').click();
  await expect.poll(() => requests.some((r) => r.range === "7d" && r.channel === "etsy")).toBe(true);

  // Every product shows its SKU.
  await expect(dashboard.locator("#dashboardProductCount")).toHaveText("2 products sold in the selected period");
  await expect(dashboard.locator(".dashboard-product-sku")).toHaveText(["SKU SKY-1", "SKU 3D-1"]);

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

  // Custom date range picker: inline validation, two-click calendar selection, apply, and Escape dismissal.
  await dashboard.locator("#dashboardCustomRangeButton").click();
  const popover = dashboard.locator("#dashboardDateRangePopover");
  await expect(popover).toBeVisible();

  // Inline red validation when start > end disables Apply.
  await popover.locator("#dashboardCustomStartInput").fill("2026-11-20");
  await popover.locator("#dashboardCustomEndInput").fill("2026-11-10");
  await expect(popover.locator("#dashboardCustomRangeError")).toContainText("Start date must be on or before end date.");
  await expect(popover.locator("#dashboardCustomRangeApply")).toBeDisabled();

  // Pick a custom range directly on the visual calendar (Nov 5 -> Nov 12).
  await popover.locator('[data-cal-date="2026-11-05"]').click();
  await popover.locator('[data-cal-date="2026-11-12"]').click();
  await expect(popover.locator("#dashboardCustomRangeError")).toHaveCount(0);
  await expect(popover.locator("#dashboardCustomRangeSummary")).toContainText("8 days");

  revenueCents = 212000;
  await popover.locator("#dashboardCustomRangeApply").click();
  await expect(popover).toHaveCount(0);
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect.poll(() => requests.some((r) => r.range === "custom" && r.startDate === "2026-11-05" && r.endDate === "2026-11-12")).toBe(true);
  await expect(dashboard.locator("#dashboardCustomRangeButton")).toHaveAttribute("aria-pressed", "true");
  await expect(dashboard.locator("#dashboardCustomRangeButton")).toContainText("Nov 5–12");
  await expect(dashboard.locator("#dashboardKpiRevenue")).toHaveText("$2,120");
  await expect(dashboard.locator("#dashboardCustomRangeButton")).toBeFocused();

  // Quick preset highlights range and Escape dismisses popover cleanly restoring focus.
  await dashboard.locator("#dashboardCustomRangeButton").click();
  await expect(dashboard.locator("#dashboardDateRangePopover")).toBeVisible();
  await dashboard.locator('[data-cal-preset="last_month"]').click();
  await expect(dashboard.locator('[data-cal-preset="last_month"]')).toHaveClass(/is-active/);
  await page.keyboard.press("Escape");
  await expect(dashboard.locator("#dashboardDateRangePopover")).toHaveCount(0);
  await expect(dashboard.locator("#dashboardCustomRangeButton")).toBeFocused();
});
