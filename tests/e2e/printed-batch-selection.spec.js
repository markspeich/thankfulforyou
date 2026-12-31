import { expect, test } from "playwright/test";
import { installSeededFontRoute } from "./font-test-routes.js";

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await installSeededFontRoute(page);
});

function installSupabaseSession(page) {
  return page.addInitScript(({ providedSession }) => {
    window.__APP_CONFIG__ = {
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
    };
    window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = providedSession.access_token;
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => ({
          data: { session: providedSession },
          error: null,
        }),
        signInWithPassword: async () => ({
          data: { session: providedSession },
          error: null,
        }),
        signOut: async () => ({ error: null }),
        onAuthStateChange: () => ({
          data: {
            subscription: {
              unsubscribe() {},
            },
          },
        }),
      },
    };
  }, {
    providedSession: {
      access_token: "token-1",
      user: {
        id: "user-1",
        email: "mark@example.com",
      },
    },
  });
}

function buildPrintedItem({ id, orderNumber, buyerName, name, listingId = "555", colorName = "Black", quantity = "1" }) {
  return {
    id,
    text: name,
    keychainName: null,
    source: {
      marketplace: "etsy",
      orderNumber,
      buyerName,
      listingId,
      listingTitle: "Custom 3D Keychain",
      colorName,
      quantity,
    },
  };
}

async function installPrintedBatch(page, {
  failStatus = null,
  waitForRelease = null,
  shipStationTagging = null,
  extraOrders = 0,
  unmatchedOptions = [],
  acrylicItems = [],
  firstQuantity = "1",
} = {}) {
  await installSupabaseSession(page);

  const acrylicBatch = { id: "acrylic-batch-1", workspaceId: "workspace-1", kind: "acrylic" };
  const printedBatch = { id: "printed-batch-1", workspaceId: "workspace-1", kind: "printed" };
  const printedSnapshot = {
    batch: printedBatch,
    activeOrderItemId: "item-1a",
    orderItems: [
      { ...buildPrintedItem({ id: "item-1a", orderNumber: "1001", buyerName: "Alice", name: "Sarah", listingId: "555", quantity: firstQuantity }), unmatchedOptions },
      buildPrintedItem({ id: "item-1b", orderNumber: "1001", buyerName: "Alice", name: "Mason", listingId: "555" }),
      buildPrintedItem({ id: "item-2a", orderNumber: "1002", buyerName: "Bob", name: "Chloe", listingId: "555" }),
      buildPrintedItem({ id: "item-3a", orderNumber: "1003", buyerName: "Cara", name: "Noah", listingId: "999" }),
      ...Array.from({ length: extraOrders }, (_, index) => buildPrintedItem({ id: `extra-${index}`, orderNumber: String(2000 + index), buyerName: "Dana", name: `Name ${index}`, listingId: "555" })),
    ],
  };
  const requests = [];

  await page.route("**/api/batch-session", (route) => route.fulfill({
    json: {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1" },
      batch: acrylicBatch,
      printedBatch,
    },
  }));

  await page.route("**/api/orders*", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("view") === "listingMethods") {
      return route.fulfill({
        json: {
          methods: [
            { listingKey: "listing:555", productionMethod: "printed", keychainDesign: "bat" },
          ],
        },
      });
    }
    return route.fulfill({ json: { orders: [], nextCursor: null, total: 0 } });
  });

  await page.route("**/api/production-batch?*", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("batchId") === printedBatch.id) {
      return route.fulfill({ json: printedSnapshot });
    }
    return route.fulfill({
      json: { batch: acrylicBatch, activeOrderItemId: null, orderItems: acrylicItems },
    });
  });

  await page.route("**/api/production-batch", async (route) => {
    if (route.request().method() !== "POST") {
      return route.fulfill({ json: { batch: acrylicBatch, activeOrderItemId: null, orderItems: [] } });
    }
    const body = route.request().postDataJSON();
    requests.push(body);
    if (waitForRelease) await waitForRelease;
    if (failStatus) {
      return route.fulfill({
        status: failStatus,
        json: { error: failStatus === 409 ? "Selection changed." : "Server unavailable." },
      });
    }
    const removeIds = new Set(body.orderItemIds || []);
    printedSnapshot.orderItems = printedSnapshot.orderItems.filter((item) => !removeIds.has(item.id));
    printedSnapshot.activeOrderItemId = printedSnapshot.orderItems[0]?.id || null;
    const responseBody = {
      ...printedSnapshot,
      ...(shipStationTagging ? { shipStationTagging } : {}),
    };
    return route.fulfill({ json: responseBody });
  });

  await page.goto("/3d-printed-batch");
  await expect(page.locator("#printedBatchWorkspace .printed-order-row")).toHaveCount(3 + extraOrders);
  return requests;
}

test("3D printed batch checkboxes select independently, support Select All, and survive search", async ({ page }) => {
  await installPrintedBatch(page);
  const ws = page.locator("#printedBatchWorkspace");
  const queueMenuToggle = ws.locator(".printed-batch-queue .printed-tools-menu summary");
  const selectAll = ws.locator("[data-action='select-all']");
  const selectedCount = ws.locator(".printed-selected-count");

  await expect(ws.locator(".printed-editor-header h2")).toHaveText("Order 1001");
  await expect(selectedCount).toHaveText("0 selected");

  await queueMenuToggle.click();
  await expect(ws.getByRole("menuitem", { name: "Mark as Complete", exact: true })).toBeDisabled();
  await expect(ws.getByRole("menuitem", { name: "Skip", exact: true })).toBeDisabled();
  await expect(ws.getByRole("menuitem", { name: "Remove from Batch", exact: true })).toBeDisabled();
  await queueMenuToggle.click();

  // Checking another order does not switch the open order in the editor.
  await ws.locator("[data-action='toggle-order']").nth(1).check();
  await expect(ws.locator(".printed-editor-header h2")).toHaveText("Order 1001");
  await expect(selectedCount).toHaveText("1 selected");
  await expect(selectAll).toHaveJSProperty("indeterminate", true);

  await queueMenuToggle.click();
  await expect(ws.getByRole("menuitem", { name: "Mark as Complete", exact: true })).toBeEnabled();
  await expect(ws.getByRole("menuitem", { name: "Skip", exact: true })).toBeEnabled();
  await expect(ws.getByRole("menuitem", { name: "Remove from Batch", exact: true })).toBeEnabled();
  await queueMenuToggle.click();

  // Search filters visible rows, preserves hidden selection, and Select All scopes to visible rows.
  await ws.locator("[data-action='search']").fill("1001");
  await expect(ws.locator(".printed-order-row")).toHaveCount(1);
  await expect(selectAll).toHaveJSProperty("checked", false);
  await expect(selectAll).toHaveJSProperty("indeterminate", false);
  await selectAll.check();
  await expect(selectedCount).toHaveText("2 selected");

  await ws.locator("[data-action='search']").fill("");
  await expect(ws.locator(".printed-order-row")).toHaveCount(3);
  await expect(ws.locator("[data-action='toggle-order']:checked")).toHaveCount(2);
  await expect(selectAll).toHaveJSProperty("indeterminate", true);

  await selectAll.check();
  await expect(selectedCount).toHaveText("3 selected");
  await expect(selectAll).toHaveJSProperty("checked", true);
  await expect(selectAll).toHaveJSProperty("indeterminate", false);

  await selectAll.uncheck();
  await expect(selectedCount).toHaveText("0 selected");
  await expect(ws.locator("[data-action='toggle-order']:checked")).toHaveCount(0);
});

for (const [operation, label] of [["complete", "Mark as Complete"], ["skip", "Skip"], ["remove", "Remove from Batch"]]) {
  test(`3D printed batch selected ${operation} mutates all items in checked orders and preserves surviving drafts`, async ({ page }) => {
    let release;
    const waitForRelease = new Promise((resolve) => { release = resolve; });
    const requests = await installPrintedBatch(page, {
      waitForRelease,
      shipStationTagging: {
        status: "success",
        tagName: "Current Production Batch",
        taggedOrders: 2,
        removedTags: 1,
        unmatchedOrders: [],
        failures: [],
      },
    });
    const ws = page.locator("#printedBatchWorkspace");
    const queueMenuToggle = ws.locator(".printed-batch-queue .printed-tools-menu summary");

    // Open Order 1002 and type an unsaved name correction so we verify it survives removing Order 1001.
    await ws.locator(".printed-order-button").nth(1).click();
    await expect(ws.locator(".printed-editor-header h2")).toHaveText("Order 1002");
    await ws.locator("[data-action='name']").fill("Chloe Draft");

    // Check Order 1001 (which has 2 items: item-1a and item-1b).
    await ws.locator("[data-action='toggle-order']").first().check();
    await queueMenuToggle.click();
    await ws.getByRole("menuitem", { name: label, exact: true }).click();
    await expect(page.locator("#confirmationDialogDescription")).toContainText("1 selected order (2 items)");

    // Canceling preserves selection and restores focus to the queue menu toggle.
    await page.locator("#confirmationDialogCancelButton").click();
    await expect(ws.locator(".printed-selected-count")).toHaveText("1 selected");
    await expect(queueMenuToggle).toBeFocused();

    // Re-open and confirm.
    await queueMenuToggle.click();
    await ws.getByRole("menuitem", { name: label, exact: true }).click();
    await page.locator("#confirmationDialogConfirmButton").click();

    await expect.poll(() => requests.length).toBe(1);
    await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "progress");
    await expect(ws.locator("[data-action='select-all']")).toBeDisabled();

    release();

    await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "complete");
    await expect(page.locator("#pasteSummaryDialog")).toContainText("ShipStation tags now match");
    expect(requests).toEqual([{
      action: "selected-items",
      batchId: "printed-batch-1",
      operation,
      orderItemIds: ["item-1a", "item-1b"],
    }]);

    await expect(ws.locator(".printed-order-row")).toHaveCount(2);
    await expect(ws.locator(".printed-selected-count")).toHaveText("0 selected");
    await expect(ws.locator(".printed-editor-header h2")).toHaveText("Order 1002");
    await expect(ws.locator("[data-action='name']")).toHaveValue("Chloe Draft");

    await page.locator("#pasteSummaryDoneButton").click();
    await expect(queueMenuToggle).toBeFocused();
  });
}

test("3D printed batch shows choices the app does not recognize", async ({ page }) => {
  await installPrintedBatch(page, { unmatchedOptions: [{ name: "Title", value: "RN" }, { name: "Badge Shape", value: "Rectangle" }] });
  const options = page.locator('.printed-item[data-item-id="item-1a"] .unmatched-options');
  await expect(options).toContainText("Badge Shape: Rectangle");
  await expect(options).not.toContainText("Title");
  await expect(page.locator('.printed-item[data-item-id="item-1b"] .unmatched-options')).toHaveCount(0);
});

test("3D printed batch complete selected warns when checked orders have items needing attention", async ({ page }) => {
  await installPrintedBatch(page);
  const ws = page.locator("#printedBatchWorkspace");
  const queueMenuToggle = ws.locator(".printed-batch-queue .printed-tools-menu summary");

  // Order 1003 (listing 999) has no 3D design linked -> needs attention.
  await ws.locator("[data-action='toggle-order']").nth(2).check();
  await queueMenuToggle.click();
  await ws.getByRole("menuitem", { name: "Mark as Complete", exact: true }).click();

  await expect(page.locator("#confirmationDialogTitle")).toContainText("Items Needing Attention");
  await expect(page.locator("#confirmationDialogDescription")).toContainText("1 selected item still needs attention");
  await page.locator("#confirmationDialogCancelButton").click();
  await expect(ws.locator(".printed-order-row")).toHaveCount(3);
  await expect(ws.locator(".printed-selected-count")).toHaveText("1 selected");
});

test("3D printed batch selected action reports partial ShipStation tagging warning in error state", async ({ page }) => {
  await installPrintedBatch(page, {
    shipStationTagging: {
      status: "warning",
      tagName: "Current Production Batch",
      taggedOrders: 2,
      removedTags: 0,
      unmatchedOrders: ["1001"],
      failures: [{ orderNumber: "1001", message: "Tag update failed." }],
    },
  });
  const ws = page.locator("#printedBatchWorkspace");
  const queueMenuToggle = ws.locator(".printed-batch-queue .printed-tools-menu summary");

  await ws.locator("[data-action='toggle-order']").first().check();
  await queueMenuToggle.click();
  await ws.getByRole("menuitem", { name: "Remove from Batch", exact: true }).click();
  await page.locator("#confirmationDialogConfirmButton").click();

  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("Removals were saved");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("1001");
  await expect(ws.locator(".printed-order-row")).toHaveCount(2);
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(queueMenuToggle).toBeFocused();
});

test("3D printed batch selected action preserves selection and unsaved name edits on failure", async ({ page }) => {
  let release;
  const waitForRelease = new Promise((resolve) => { release = resolve; });
  const requests = await installPrintedBatch(page, { failStatus: 409, waitForRelease });
  const ws = page.locator("#printedBatchWorkspace");
  const queueMenuToggle = ws.locator(".printed-batch-queue .printed-tools-menu summary");

  await ws.locator("[data-action='name']").first().fill("Unsaved Sarah");
  await ws.locator("[data-action='toggle-order']").first().check();
  await queueMenuToggle.click();
  await ws.getByRole("menuitem", { name: "Remove from Batch", exact: true }).click();
  await page.locator("#confirmationDialogConfirmButton").click();

  await expect.poll(() => requests.length).toBe(1);
  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "progress");

  release();

  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("Selection changed");
  await expect(ws.locator(".printed-order-row")).toHaveCount(3);
  await expect(ws.locator("[data-action='toggle-order']:checked")).toHaveCount(1);
  await expect(ws.locator(".printed-selected-count")).toHaveText("1 selected");
  await expect(ws.locator("[data-action='name']").first()).toHaveValue("Unsaved Sarah");

  await page.locator("#pasteSummaryDoneButton").click();
  await expect(queueMenuToggle).toBeFocused();
});

test("3D printed batch Refresh button performs a full workspace refresh with unsaved-edit confirmation and error recovery", async ({ page }) => {
  await installSupabaseSession(page);

  const acrylicBatch = { id: "acrylic-batch-1", workspaceId: "workspace-1", kind: "acrylic" };
  const printedBatch = { id: "printed-batch-1", workspaceId: "workspace-1", kind: "printed" };
  const printedItems = [
    buildPrintedItem({ id: "item-1a", orderNumber: "1001", buyerName: "Alice", name: "Sarah", listingId: "555" }),
  ];
  const acrylicItems = [];
  let printedGets = 0;
  let acrylicGets = 0;
  let ordersCompactGets = 0;
  let holdNextPrintedGet = false;
  let releasePendingRefresh = null;
  let failNextPrintedGet = false;

  await page.route("**/api/batch-session", (route) => route.fulfill({
    json: {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1" },
      batch: acrylicBatch,
      printedBatch,
    },
  }));

  await page.route("**/api/orders*", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("view") === "listingMethods") {
      return route.fulfill({
        json: {
          methods: [{ listingKey: "listing:555", productionMethod: "printed", keychainDesign: "bat" }],
        },
      });
    }
    if (url.searchParams.get("view") === "compact") {
      ordersCompactGets += 1;
    }
    return route.fulfill({ json: { orders: [], nextCursor: null, hasMore: false, listingMethods: [] } });
  });

  await page.route("**/api/production-batch?*", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("batchId") === printedBatch.id) {
      printedGets += 1;
      if (holdNextPrintedGet) {
        holdNextPrintedGet = false;
        await new Promise((resolve) => {
          releasePendingRefresh = resolve;
        });
      }
      if (failNextPrintedGet) {
        failNextPrintedGet = false;
        return route.fulfill({
          status: 500,
          json: { error: "Unable to load 3D printed batch from Supabase." },
        });
      }
      return route.fulfill({
        json: {
          batch: printedBatch,
          activeOrderItemId: printedItems[0]?.id || null,
          orderItems: [...printedItems],
        },
      });
    }
    acrylicGets += 1;
    return route.fulfill({
      json: {
        batch: acrylicBatch,
        activeOrderItemId: acrylicItems[0]?.id || null,
        orderItems: [...acrylicItems],
      },
    });
  });

  await page.goto("/3d-printed-batch");
  const ws = page.locator("#printedBatchWorkspace");
  const headingGroup = ws.locator(".database-orders-heading-group");
  const refreshButton = ws.locator("#refreshPrintedBatchButton");

  await expect(ws.locator(".printed-order-row")).toHaveCount(1);
  await expect(headingGroup.locator(":scope > *")).toHaveCount(2);
  await expect(headingGroup.locator(":scope > *").nth(0)).toHaveText("3D Printed Batch");
  await expect(headingGroup.locator(":scope > *").nth(1)).toHaveAttribute("id", "refreshPrintedBatchButton");
  await expect(refreshButton).toBeEnabled();

  // Typing an unsaved name correction triggers confirmation before discarding on refresh.
  const printedGetsBeforeCancel = printedGets;
  await ws.locator("[data-action='name']").fill("Unsaved Sarah");
  await refreshButton.click();
  await expect(page.locator("#confirmationDialogTitle")).toHaveText("Discard Unsaved Changes?");
  await page.locator("#confirmationDialogCancelButton").click();
  await expect(ws.locator("[data-action='name']")).toHaveValue("Unsaved Sarah");
  await expect(refreshButton).toBeFocused();
  expect(printedGets).toBe(printedGetsBeforeCancel);

  // Simulate another computer adding orders to both the 3D Printed Batch and Acrylic Batch.
  printedItems.push(
    buildPrintedItem({ id: "item-2a", orderNumber: "1002", buyerName: "Bob", name: "Chloe", listingId: "555" }),
  );
  acrylicItems.push({
    id: "acrylic-item-1",
    text: "Ada RN",
    status: "not-started",
    source: { marketplace: "etsy", orderNumber: "2001", buyerName: "Ada", listingId: "900", quantity: "1" },
  });

  const acrylicGetsBefore = acrylicGets;
  const ordersGetsBefore = ordersCompactGets;
  holdNextPrintedGet = true;
  try {
    await refreshButton.click();
    await page.locator("#confirmationDialogConfirmButton").click();
    await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
    await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "progress");
    await expect(page.locator("#pasteSummaryTitle")).toHaveText("Refreshing Data");
    await expect(refreshButton).toBeDisabled();
    await expect(refreshButton).toHaveAttribute("aria-busy", "true");
    await expect.poll(() => Boolean(releasePendingRefresh)).toBe(true);
    const printedGetsWhilePending = printedGets;
    await refreshButton.evaluate((el) => el.click());
    expect(printedGets).toBe(printedGetsWhilePending);
  } finally {
    releasePendingRefresh?.();
  }

  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(refreshButton).toBeEnabled();
  await expect(refreshButton).toHaveAttribute("aria-busy", "false");
  await expect(refreshButton).toBeFocused();
  await expect(ws.locator(".printed-order-row")).toHaveCount(2);
  await expect(ws.locator("[data-action='name']")).toHaveValue("Sarah");
  expect(acrylicGets).toBeGreaterThan(acrylicGetsBefore);
  expect(ordersCompactGets).toBeGreaterThan(ordersGetsBefore);
  await expect(page.locator("#orderList .order-row")).toHaveCount(1);

  // Failure preserves loaded orders, shows red error dialog + inline Retry, restores focus to Refresh button.
  failNextPrintedGet = true;
  await refreshButton.click();
  await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryDescription")).toContainText("Unable to load 3D printed batch from Supabase.");
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(refreshButton).toBeFocused();
  await expect(ws.locator(".printed-issue")).toContainText("Unable to load 3D printed batch from Supabase.");
  await expect(ws.locator(".printed-order-row")).toHaveCount(2);

  // Recovery clears error and succeeds.
  await refreshButton.click();
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(ws.locator(".printed-issue")).toHaveCount(0);
  await expect(refreshButton).toBeFocused();
});

for (const [name, viewport] of [["computer", { width: 1300, height: 640 }], ["phone", { width: 390, height: 844 }]]) {
  test(`a long 3D printed batch scrolls to its last order on a ${name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await installPrintedBatch(page, { extraOrders: 30 });
    const last = page.locator(".printed-order-button").last();
    await page.locator(".printed-order-button").first().hover();
    await page.mouse.wheel(0, 20_000);
    await expect(last).toBeInViewport({ ratio: 1 });
    const queueScroll = () => page.locator(".printed-batch-queue").evaluate((node) => node.scrollTop);
    const before = await queueScroll();
    await last.click();
    await expect(last).toHaveAttribute("aria-pressed", "true");
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
    if (name === "phone") return;
    expect(before).toBeGreaterThan(500);
    expect(await queueScroll()).toBe(before);
    await expect(page.getByRole("heading", { name: "Order 2029" })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(viewport.height);
    await page.locator(".printed-batch-editor").hover();
    await page.mouse.wheel(0, 20_000);
    await expect.poll(() => page.locator(".printed-batch-editor").evaluate((node) => Math.ceil(node.scrollTop + node.clientHeight) >= node.scrollHeight)).toBe(true);
    expect(await queueScroll()).toBe(before);
    await page.locator(".printed-batch-queue").evaluate((node) => { node.scrollTop = 0; });
    await page.locator(".printed-batch-queue .printed-tools-menu summary").click();
    await expect(page.locator(".printed-batch-queue .batch-tools-popover")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("menu.png") });
  });
}

test("the menu shows the units in each batch and follows removals", async ({ page }, testInfo) => {
  let counts = { acrylic: 128, printed: 4 };
  await page.route("**/api/batch-session?view=unitCounts", (route) => route.fulfill({ json: counts }));
  await installPrintedBatch(page, { acrylicItems: [buildPrintedItem({ id: "a-1", orderNumber: "3001", buyerName: "Eve", name: "Eve RN", quantity: "125" }), buildPrintedItem({ id: "a-2", orderNumber: "3002", buyerName: "Finn", name: "Finn", quantity: "3" })], firstQuantity: "3" });
  const menu = page.locator("#workspaceNav");
  await expect(menu.getByRole("button", { name: "Acrylic Batch, 128 units" })).toContainText("128");
  // Three of one item and one each of three more.
  await expect(menu.getByRole("button", { name: "3D Printed Batch, 6 units" })).toContainText("6");
  await page.screenshot({ path: testInfo.outputPath("batch-units.png"), clip: { x: 0, y: 0, width: 640, height: 1200 } });

  const ws = page.locator("#printedBatchWorkspace");
  counts = { acrylic: 128, printed: 2 };
  await ws.locator("[data-action='toggle-order']").first().check();
  await ws.locator(".printed-batch-queue .printed-tools-menu summary").click();
  await ws.getByRole("menuitem", { name: "Skip", exact: true }).click();
  await page.locator("#confirmationDialogConfirmButton").click();
  await expect(menu.getByRole("button", { name: "3D Printed Batch, 2 units" })).toBeVisible();
});
