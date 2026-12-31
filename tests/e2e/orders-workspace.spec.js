import { expect, test } from "playwright/test";
import { installSeededFontRoute } from "./font-test-routes.js";
import { applyProductionBatchSaveRequest, buildProductionBatchSaveResponse } from "./production-batch-save-mock.js";

for (const mode of ["item", "selected", "checked", "paste"]) {
  for (const warning of [false, true]) {
    test(`automatic ShipStation tagging ${mode} addition ${warning ? "keeps additions and reports incomplete tagging" : "reports successful tagging"}`, async ({ page }) => {
      const addedItems = [];
      const posts = [];
      const taggingRequests = [];
      let release;
      const held = new Promise(resolve => { release = resolve; });
      await installSupabaseSession(page);
      await installClipboardText(page, buildClipboardPayload());
      await installProductionBatchRoutes(page, { onGet(snapshot) { snapshot.orderItems = addedItems; } });
      await installOrdersWorkspaceRoutes(page);
      await page.route("**/api/orders**", async route => {
        if (route.request().method() !== "POST") return route.fallback();
        posts.push(route.request().postDataJSON());
        await held;
        addedItems.push(buildAdaProductionBatchOrderItem());
        await route.fulfill({ json: {
          importedOrderItemCount: mode === "paste" ? 1 : 0,
          addedOrderItemCount: 1, addedOrderItemIds: ["item-1"], skippedOrderItemCount: 0,
          shipStationTagging: {
            status: warning ? "warning" : "success", tagName: "Current Production Batch",
            taggedOrders: warning ? 0 : 1, removedTags: 0,
            unmatchedOrders: warning ? ["1001"] : [],
            failures: warning ? [{ orderNumber: "1002", message: "Unable to apply the batch tag." }] : [],
          },
        } });
      });
      await page.route("**/api/production-batch", async route => {
        if (route.request().method() !== "POST") return route.fallback();
        taggingRequests.push(route.request().postDataJSON());
        await route.fulfill({ status: 500, json: { error: "Unexpected second request" } });
      });
      await gotoAfterBatchLoads(page);
      if (mode === "paste") {
        await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
        await page.getByLabel("Batch tools").click();
        await page.getByRole("button", { name: "Paste", exact: true }).click();
      } else {
        await page.getByRole("button", { name: "Orders", exact: true }).click();
        const workspace = page.getByRole("region", { name: "Orders workspace" });
        await expect(workspace.getByText("Ada RN")).toBeVisible();
        if (mode === "item") {
          const item = workspace.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
          await item.getByRole("button", { name: "Item actions" }).click();
          await item.getByRole("button", { name: "Add to Acrylic Batch" }).click();
        } else if (mode === "selected") {
          await workspace.getByLabel("Order actions", { exact: true }).click();
          await workspace.getByRole("menu", { name: "Selected order actions" }).getByRole("button", { name: "Add to Acrylic Batch" }).click();
        } else {
          await workspace.getByLabel("Select order 1001").check();
          await workspace.getByLabel("Orders tools").click();
          await workspace.getByRole("button", { name: "Add Checked to Acrylic Batch" }).click();
        }
      }
      await expect.poll(() => posts.length).toBe(1);
      await expect(page.locator("#pasteSummaryDialog")).toContainText("ShipStation");
      await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "progress");
      release();
      await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", warning ? "error" : "complete");
      await expect(page.locator("#pasteSummaryDialog")).toContainText(warning ? "Tag Batch in ShipStation" : "Orders tagged");
      if (warning) {
        await expect(page.locator("#pasteSummaryDialog")).toContainText("1001");
        await expect(page.locator("#pasteSummaryDialog")).toContainText("1002");
        await expect(page.locator("#pasteSummaryDialog")).toContainText("saved");
      }
      await page.locator("#pasteSummaryDoneButton").click();
      await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
      await expect(page.locator("#orderList .order-row")).toHaveCount(1);
      expect(posts).toHaveLength(1);
      expect(taggingRequests).toHaveLength(0);
    });
  }
}

function installSupabaseSession(page) {
  return page.addInitScript(() => {
    window.__APP_CONFIG__ = {
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
    };
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => ({
          data: {
            session: {
              access_token: "token-1",
              user: {
                id: "user-1",
                email: "mark@example.com",
              },
            },
          },
          error: null,
        }),
        onAuthStateChange: () => ({
          data: {
            subscription: {
              unsubscribe() {},
            },
          },
        }),
      },
    };
  });
}

function installRefreshableSupabaseSession(page) {
  return page.addInitScript(() => {
    window.__APP_CONFIG__ = { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "anon-key" };
    let session = { access_token: "expired-token", refresh_token: "refresh-1", user: { id: "user-1", email: "mark@example.com" } };
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => ({ data: { session }, error: null }),
        refreshSession: async () => {
          window.ordersRefreshCalls = (window.ordersRefreshCalls || 0) + 1;
          session = { ...session, access_token: "fresh-token", refresh_token: "refresh-2" };
          return { data: { session }, error: null };
        },
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
    };
  });
}

function installClipboardText(page, text) {
  return page.addInitScript((clipboardText) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => clipboardText,
        writeText: async () => {},
      },
    });
  }, text);
}

function installClipboardReadError(page, { name, message }) {
  return page.addInitScript(({ errorName, errorMessage }) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => {
          throw new DOMException(errorMessage, errorName);
        },
        writeText: async () => {},
      },
    });
  }, { errorName: name, errorMessage: message });
}

async function installProductionBatchRoutes(page, options = {}) {
  const { orderItems = [], onGet = null, onPut = null, putStatus = 200, printedBatch = null } = options;
  let productionBatchSnapshot = {
    batch: { id: "batch-1", workspaceId: "workspace-1" },
    activeOrderItemId: orderItems[0]?.id || null,
    orderItems,
  };

  await page.route("**/api/batch-session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        ...(printedBatch ? { printedBatch } : {}),
      }),
    });
  });

  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await onGet?.(productionBatchSnapshot);
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(productionBatchSnapshot),
    });
  });

  await page.route("**/api/production-batch", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.fallback();
      return;
    }

    productionBatchSnapshot = applyProductionBatchSaveRequest(productionBatchSnapshot, route.request().postDataJSON());
    const responseStatus = typeof putStatus === "function" ? putStatus(productionBatchSnapshot) : putStatus;
    await onPut?.(productionBatchSnapshot);
    await route.fulfill({
      status: responseStatus,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(responseStatus >= 400 ? { error: "Save failed." } : buildProductionBatchSaveResponse(productionBatchSnapshot, route.request().postDataJSON())),
    });
  });
}

function buildOrdersPayload() {
  return {
    orders: [
      {
        id: "order:1001",
        orderDate: "2026-07-20T15:30:00.000Z",
        shipByDate: "2026-07-24",
        orderNumber: "1001",
        buyerName: "Ada Lovelace",
        isInActiveBatch: false,
        items: [
          {
            id: "item-1",
            listingTitle: "Custom badge reel",
            isInActiveBatch: false,
            source: {
              colorName: "Red Glitter",
              quantity: "2",
              listingImageUrl75x75: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='75' height='75'%3E%3Crect width='75' height='75' fill='%23d92d20'/%3E%3C/svg%3E",
            },
            design: {
              text: "Ada RN",
              lines: [
                { lineIndex: 0, text: "Ada", fontId: "skywalk" },
                { lineIndex: 1, text: "RN", fontId: "somekind" },
              ],
              cachedBuild: {
                signature: "sig-1",
                layout: {
                  widthMm: 56,
                  heightMm: 32,
                  backingMm: 3.1,
                  letters: [],
                  lines: [],
                },
                analysis: {
                  connectedComponents: 1,
                  backingPath: "M2 2H54V30H2Z",
                  facePath: "M12 11H44V21H12Z",
                },
              },
            },
          },
          {
            id: "item-2",
            listingTitle: "Badge buddy",
            isInActiveBatch: true,
            design: {
              text: "PICU",
              lines: [{ lineIndex: 0, text: "PICU", fontId: "somekind" }],
            },
          },
        ],
      },
      {
        id: "order:1002",
        orderNumber: "1002",
        buyerName: "Grace Hopper",
        isInActiveBatch: true,
        items: [
          {
            id: "item-3",
            listingTitle: "Name badge reel",
            isInActiveBatch: true,
            design: {
              text: "Grace",
              lines: [{ lineIndex: 0, text: "Grace", fontId: "candlepin" }],
            },
          },
        ],
      },
    ],
  };
}

function buildOrdersPayloadWithImportedOrder() {
  const payload = buildOrdersPayload();
  return {
    ...payload,
    importedOrderItemCount: 1,
    addedOrderItemCount: 0,
    skippedOrderItemCount: 0,
    alreadyInBatchCount: 0,
    orders: [
      ...payload.orders,
      {
        id: "order:1003",
        orderNumber: "1003",
        buyerName: "Katherine Johnson",
        isInActiveBatch: false,
        items: [
          {
            id: "item-1003",
            listingTitle: "Custom badge reel",
            isInActiveBatch: false,
            design: {
              text: "Katherine RN",
              lines: [{ lineIndex: 0, text: "Katherine RN", fontId: "candlepin" }],
            },
          },
        ],
      },
    ],
  };
}

function buildScrollableOrdersPayload() {
  const firstOrder = buildOrdersPayload().orders[0];
  return {
    orders: Array.from({ length: 30 }, (_, index) => {
      const orderNumber = String(2001 + index);
      return {
        ...firstOrder,
        id: `order:${orderNumber}`,
        orderNumber,
        buyerName: `Buyer ${index + 1}`,
        isInActiveBatch: index % 3 === 0,
        items: firstOrder.items.map((item, itemIndex) => ({
          ...item,
          id: `item-${orderNumber}-${itemIndex + 1}`,
        })),
      };
    }),
  };
}

async function installOrdersWorkspaceRoutes(page, options = {}) {
  const {
    getDelayMs = 0,
    onGet = null,
    onPost = null,
    ordersPayload = buildOrdersPayload(),
    posts = [],
    postStatus = 200,
    postBody = null,
    postDelayMs = 0,
  } = options;

  await page.route("**/api/orders**", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const post = JSON.parse(request.postData() || "{}");
      posts.push(post);
      onPost?.(post, request);
      const delayMs = typeof postDelayMs === "function" ? postDelayMs(post) : postDelayMs;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      await route.fulfill({
        status: typeof postStatus === "function" ? postStatus(post, request) : postStatus,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(typeof postBody === "function" ? postBody(post) : postBody || {
          ...buildOrdersPayload(),
          importedOrderItemCount: 1,
          addedOrderItemCount: 1,
          skippedOrderItemCount: 0,
          alreadyInBatchCount: 0,
        }),
      });
      return;
    }

    const requestUrl = new URL(request.url());
    const view = requestUrl.searchParams.get("view");
    const orderId = requestUrl.searchParams.get("orderId");
    if (getDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, getDelayMs));
    }
    onGet?.(request);
    const status = requestUrl.searchParams.get("status") || "open";
    const batch = requestUrl.searchParams.get("batch") || "all";
    const search = (requestUrl.searchParams.get("search") || "").toLowerCase();
    const filteredOrders = (ordersPayload.orders || []).filter((order) => {
      const orderStatus = order.status || "open";
      if (status !== "all" && orderStatus !== status) return false;
      if (batch === "inBatch" && !order.isInActiveBatch) return false;
      if (batch === "notInBatch" && order.isInActiveBatch) return false;
      return !search || JSON.stringify(order).toLowerCase().includes(search);
    });
    const responsePayload = view === "compact"
      ? {
          ...ordersPayload,
          orders: filteredOrders.map((order) => ({
            ...order,
            items: order.items.map(({ design, ...item }) => ({
              ...item,
              designText: design?.text || "",
            })),
          })),
        }
      : view === "detail"
        ? { order: ordersPayload.orders.find((order) => order.id === orderId) || null }
        : { ...ordersPayload, orders: filteredOrders };
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(responsePayload),
    });
  });
}

function buildClipboardPayload() {
  return JSON.stringify({
    items: [
      {
        orderNumber: "1003",
        buyerName: "Katherine Johnson",
        listingId: "listing-1",
        transactionId: "txn-1003",
        personalization: "Katherine RN",
      },
    ],
  });
}

function buildEmptyClipboardPayload() {
  return JSON.stringify({
    items: [
      {
        orderNumber: "1004",
        buyerName: "Empty Clipboard",
        listingId: "listing-empty",
        transactionId: "txn-empty",
        personalization: "",
      },
    ],
  });
}

function buildDuplicateBatchOrderItem() {
  return {
    id: "local-duplicate",
    text: "Katherine RN",
    status: "captured",
    source: {
      orderNumber: "1003",
      buyerName: "Katherine Johnson",
      listingId: "listing-1",
      transactionId: "txn-1003",
    },
    settings: {
      text: "Katherine RN",
      presetId: "candlepin",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [{ text: "Katherine RN", fontId: "candlepin" }],
    },
  };
}

function buildAdaProductionBatchOrderItem() {
  return {
    id: "item-1",
    text: "Ada RN",
    status: "not-started",
    source: {
      marketplace: "amazon",
      orderNumber: "1001",
      buyerName: "Ada Lovelace",
      listingId: "listing-ada",
      transactionId: "item-1",
    },
    settings: {
      text: "Ada RN",
      presetId: "preset-b7d2e9f4c318",
      backingMm: 3.1,
      weldExportedDesign: true,
      lines: [
        { text: "Ada", fontId: "skywalk" },
        { text: "RN", fontId: "somekind" },
      ],
    },
  };
}

async function gotoAfterBatchLoads(page) {
  const batchReady = page.waitForResponse((response) => (
    response.url().includes("/api/production-batch?batchId=batch-1") && response.status() === 200
  ));
  await page.goto("/orders");
  await batchReady;
}

test("opens the Dashboard by default with Dashboard first in the nav", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);

  await page.goto("/");

  const dashboardNavButton = page.getByRole("button", { name: "Dashboard", exact: true });
  await expect(page.locator(".workspace-nav .workspace-nav-item").first()).toHaveAttribute("aria-label", "Dashboard");
  await expect(page.locator(".workspace-nav .workspace-nav-item").nth(1)).toHaveAttribute("aria-label", "Orders");
  await expect(dashboardNavButton).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Dashboard workspace" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Orders workspace" })).toBeHidden();
});

test("opens the Orders workspace shell at /orders", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);

  await page.goto("/orders");

  const ordersNavButton = page.getByRole("button", { name: "Orders", exact: true });
  await expect(ordersNavButton).toBeVisible();

  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await expect(ordersNavButton).toHaveAttribute("aria-pressed", "true");
  await expect(ordersWorkspace.getByRole("heading", { name: "Orders" })).toBeVisible();
  await expect(ordersWorkspace.getByLabel("Orders list")).toBeVisible();
  await expect(ordersWorkspace.getByLabel("Selected order items")).toBeVisible();
});

test("Amazon import failure details remain actionable in the operation dialog", async ({ page }) => {
  // Break caught: a partial Amazon import failure is presented as a successful aggregate-only completion.
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page);
  await page.route("**/api/etsy-connection", route => route.fulfill({ json: { status: "connected", shopName: "Badge Shop" } }));
  await page.route("**/api/etsy-import", route => route.fulfill({
    status: 200,
    contentType: "application/x-ndjson",
    body: `${JSON.stringify({ type: "complete", imported: 3, existing: 1, customizationNeeded: 0, failed: 0 })}\n`,
  }));
  await page.route("**/api/amazon-import", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body: `${JSON.stringify({
        type: "complete",
        processedShipments: 3,
        importedItems: 4,
        existingItems: 2,
        alreadyProcessedShipments: 1,
        customizationNeeded: 2,
        warnings: 2,
        failed: 1,
        warningDetails: [
          {
            orderNumber: "111-0000002-0000002",
            stage: "notes_update",
            summary: "ShipStation synchronization could not be completed.",
          },
          {
            orderNumber: "111-0000003-0000003",
            stage: "tag_update",
            summary: "ShipStation synchronization could not be completed.",
          },
        ],
        failures: [{
          orderNumber: "111-0318024-9415409",
          stage: "notes_update",
          reasonCode: "required_field",
          summary: "Package weight is required.",
        }],
      })}\n`,
    });
  });

  await gotoAfterBatchLoads(page);
  await expect(page.getByRole("region", { name: "Orders workspace" })).toBeVisible();
  await page.locator("#ordersToolsMenu summary").click();
  await page.getByRole("button", { name: "Import", exact: true }).click();

  const dialog = page.locator("#pasteSummaryDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#pasteSummaryTitle")).toHaveText("Import Completed with Issues");
  await expect(dialog.locator("#pasteSummaryDescription")).toHaveText(["Amazon and Etsy orders have been checked.",
    "Amazon order 111-0318024-9415409 failed while updating ShipStation notes: Package weight is required.",
    "Amazon order 111-0000002-0000002 was imported, but ShipStation Notes to Buyer could not be updated.",
    "Amazon order 111-0000003-0000003 was imported, but the ShipStation Customization Needed tag could not be removed.",
  ].join(" "));
  await expect(dialog.locator("#marketplaceImportSummary tbody td")).toHaveText([
    "4", "3", "7",
    "2", "1", "3",
    "1", "0", "1",
  ]);
  await expect(dialog.getByRole("button", { name: "Close paste summary" })).toBeVisible();
});

test("updates the URL when switching top-level workspaces", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page);

  await gotoAfterBatchLoads(page);

  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  await expect(page).toHaveURL(/\/production-batch$/);

  await page.getByRole("button", { name: "Presets", exact: true }).click();
  await expect(page).toHaveURL(/\/presets$/);

  await page.getByRole("button", { name: "Fonts", exact: true }).click();
  await expect(page).toHaveURL(/\/fonts$/);

  await page.getByRole("button", { name: "Size Guides", exact: true }).click();
  await expect(page).toHaveURL(/\/size-guides$/);

  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);
});

test("opens a bookmarked production batch design URL", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page, {
    orderItems: [
      buildAdaProductionBatchOrderItem(),
      buildDuplicateBatchOrderItem(),
    ],
  });

  await page.goto("/production-batch/local-duplicate");

  await expect(page.getByRole("region", { name: "Order items workspace" })).toBeVisible();
  await expect(page.locator("#textInput")).toHaveValue("Katherine RN");
  await expect(page.locator("#orderList .order-row.active")).toContainText("Katherine RN");
});

test("shows imported customer font selections beneath Quantity and hides them when absent", async ({ page }) => {
  await installSupabaseSession(page);
  const amazonOrder = buildAdaProductionBatchOrderItem();
  amazonOrder.source.customerFontSelections = [
    { lineIndex: 1, name: "Somekind" },
    { lineIndex: 0, name: "Skywalk" },
  ];
  await installProductionBatchRoutes(page, {
    orderItems: [amazonOrder, buildDuplicateBatchOrderItem()],
  });

  await page.goto("/production-batch/item-1");

  const customerFonts = page.locator("#customerFontSelections");
  await expect(customerFonts).toBeVisible();
  await expect(customerFonts.evaluate((element) => element.previousElementSibling?.id)).resolves.toBe("importedQuantityField");
  await expect(customerFonts.locator(".customer-font-selection")).toHaveText([
    "Line 1 Font: Skywalk (Unmapped)Map font",
    "Line 2 Font: Somekind (Unmapped)Map font",
  ]);

  await page.locator("#orderList .order-row").filter({ hasText: "Katherine RN" }).locator(".order-item").click();
  await expect(customerFonts).toBeHidden();
  await expect(customerFonts.locator(".customer-font-selection")).toHaveCount(0);
});

test("updates and opens bookmarked Orders workspace order URLs", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page);

  await page.goto("/orders/order%3A1002");

  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  const ordersTable = ordersWorkspace.getByRole("table", { name: "Orders list" });
  await expect(ordersTable).toBeVisible();
  await expect(ordersTable.getByRole("button", { name: /Sort by Order Date/ })).toBeVisible();
  await expect(ordersTable.getByRole("columnheader").filter({ hasText: "Ship By" })).toHaveAttribute("aria-sort", "ascending");
  await expect(ordersTable.getByRole("columnheader")).toHaveText([
    "", "Images", "Order↕", "Order Date↕", "Ship By↑", "Buyer↕", "Items↕", "Type", "Production Batch↕",
  ]);
  await expect(ordersWorkspace.getByRole("heading", { name: "Order 1002" })).toBeVisible();
  await expect(ordersWorkspace.locator(".database-order-row.is-selected")).toContainText("Order 1002");

  await ordersWorkspace
    .locator(".database-order-row")
    .filter({ hasText: "Order 1001" })
    .getByRole("button")
    .click();

  await expect(page).toHaveURL(/\/orders\/order%3A1001$/);
});

test("hydrates a bookmarked Orders detail that is outside the loaded compact page", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const detail = buildOrdersPayload().orders[1];
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload: { orders: [buildOrdersPayload().orders[0]], nextCursor: "page-2", hasMore: true },
  });
  await page.route("**/api/orders?*view=detail*", async (route) => {
    await route.fulfill({ json: { order: detail } });
  });

  await page.goto("/orders/order%3A1002");

  const workspace = page.getByRole("region", { name: "Orders workspace" });
  await expect(workspace.getByRole("heading", { name: "Order 1002" })).toBeVisible();
  await expect(workspace.locator(".database-order-row")).toHaveCount(1);
  await expect(workspace.locator(".database-order-row")).toContainText("Order 1001");
});

test("keeps the latest selected Orders detail when earlier detail requests finish late", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const compactPayload = buildOrdersPayload();
  compactPayload.orders[1] = { ...compactPayload.orders[1], buyerName: "Compact placeholder" };
  await installOrdersWorkspaceRoutes(page, { ordersPayload: compactPayload });
  const releases = new Map();
  const fulfilledOrderIds = [];
  await page.route("**/api/orders?*view=detail*", async (route) => {
    const orderId = new URL(route.request().url()).searchParams.get("orderId");
    await new Promise((resolve) => releases.set(orderId, resolve));
    const order = buildOrdersPayload().orders.find((candidate) => candidate.id === orderId);
    await route.fulfill({ json: { order } });
    fulfilledOrderIds.push(orderId);
  });

  await page.goto("/orders");
  const workspace = page.getByRole("region", { name: "Orders workspace" });
  await expect.poll(() => releases.has("order:1001")).toBe(true);
  await workspace.getByRole("button", { name: "Order 1002" }).click();
  await expect.poll(() => releases.has("order:1002")).toBe(true);
  releases.get("order:1002")();
  await expect(workspace.getByRole("heading", { name: "Order 1002" })).toBeVisible();
  await expect(workspace.locator(".database-order-items-panel .editor-meta")).toContainText("Grace Hopper");
  releases.get("order:1001")();
  await expect.poll(() => fulfilledOrderIds.includes("order:1001")).toBe(true);
  await expect(workspace.locator(".database-order-items-panel .editor-meta")).toContainText("Grace Hopper");
});

test("does not let a stale selected Orders detail overwrite an add-to-batch delta", async ({ page }) => {
  await installSupabaseSession(page);
  const productionBatchOrderItems = [];
  await installProductionBatchRoutes(page, { orderItems: productionBatchOrderItems });
  const posts = [];
  await installOrdersWorkspaceRoutes(page, {
    posts,
    onPost(post) {
      if (post.action === "addOrdersToProductionBatch") {
        productionBatchOrderItems.push(buildAdaProductionBatchOrderItem());
      }
    },
    postBody: {
      addedOrderItemCount: 1,
      addedOrderItemIds: ["item-1"],
    },
  });
  let releaseStaleDetail;
  let staleDetailFulfilled = false;
  const staleDetail = buildOrdersPayload().orders[0];
  await page.route("**/api/orders?*view=detail*", async (route) => {
    await new Promise((resolve) => { releaseStaleDetail = resolve; });
    await route.fulfill({ json: { order: staleDetail } });
    staleDetailFulfilled = true;
  });

  await page.goto("/orders");

  const workspace = page.getByRole("region", { name: "Orders workspace" });
  await expect.poll(() => typeof releaseStaleDetail).toBe("function");
  await workspace.getByLabel("Order actions", { exact: true }).click();
  await workspace.getByRole("menu", { name: "Selected order actions" }).getByRole("button", { name: "Add to Acrylic Batch" }).click();
  await expect.poll(() => posts.some((post) => post.action === "addOrdersToProductionBatch")).toBe(true);
  await expect(workspace.locator(".database-order-item-status")).toHaveText(["Already in active batch", "Already in active batch"]);

  releaseStaleDetail();
  await expect.poll(() => staleDetailFulfilled).toBe(true);
  await expect(workspace.locator(".database-order-item-status")).toHaveText(["Already in active batch", "Already in active batch"]);
});

test("does not let a stale selected Orders detail overwrite a bulk reopen delta", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const posts = [];
  const ordersPayload = buildOrdersPayload();
  ordersPayload.orders[0] = {
    ...ordersPayload.orders[0],
    status: "skipped",
    items: ordersPayload.orders[0].items.map((item) => ({
      ...item,
      status: "skipped",
      isInActiveBatch: false,
    })),
  };
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload,
    posts,
    postBody: (post) => {
      if (post.action === "reopenOrders") {
        ordersPayload.orders[0] = {
          ...ordersPayload.orders[0],
          status: "open",
          items: ordersPayload.orders[0].items.map((item) => ({ ...item, status: "open" })),
        };
        return { orderItemIds: ["item-1", "item-2"], status: "open" };
      }
      return ordersPayload;
    },
  });
  const detailReleases = [];
  const fulfilledDetailIndexes = [];
  const staleDetail = structuredClone(ordersPayload.orders[0]);
  await page.route("**/api/orders?*view=detail*", async (route) => {
    const detailIndex = detailReleases.length;
    await new Promise((resolve) => { detailReleases.push(resolve); });
    await route.fulfill({ json: { order: detailIndex === 1 ? staleDetail : ordersPayload.orders[0] } });
    fulfilledDetailIndexes.push(detailIndex);
  });

  await page.goto("/orders");

  const workspace = page.getByRole("region", { name: "Orders workspace" });
  await expect.poll(() => detailReleases).toHaveLength(1);
  await page.locator("#databaseOrdersStatusFilter").selectOption("skipped");
  await expect.poll(() => detailReleases).toHaveLength(2);
  await workspace.getByLabel("Select order 1001").check();
  await workspace.getByLabel("Orders tools").click();
  await workspace.getByRole("button", { name: "Reopen Orders" }).click();
  await expect.poll(() => posts.some((post) => post.action === "reopenOrders")).toBe(true);
  await expect.poll(() => detailReleases).toHaveLength(3);
  detailReleases[2]();
  await expect.poll(() => fulfilledDetailIndexes).toContain(2);
  await expect(workspace.locator(".database-order-item-status")).toHaveText(["Not in active batch", "Not in active batch"]);

  detailReleases[1]();
  await expect.poll(() => fulfilledDetailIndexes).toContain(1);
  await expect(workspace.locator(".database-order-item-status")).toHaveText(["Not in active batch", "Not in active batch"]);
});

test("does not restore a filtered-out selected order from a stale detail after adding it to the batch", async ({ page }) => {
  await installSupabaseSession(page);
  const productionBatchOrderItems = [];
  await installProductionBatchRoutes(page, { orderItems: productionBatchOrderItems });
  const posts = [];
  await installOrdersWorkspaceRoutes(page, {
    posts,
    onPost(post) {
      if (post.action === "addOrdersToProductionBatch") {
        productionBatchOrderItems.push(buildAdaProductionBatchOrderItem());
      }
    },
    postBody: {
      addedOrderItemCount: 1,
      addedOrderItemIds: ["item-1"],
    },
  });
  const detailReleases = [];
  const fulfilledDetailIndexes = [];
  const staleDetail = buildOrdersPayload().orders[0];
  await page.route("**/api/orders?*view=detail*", async (route) => {
    const detailIndex = detailReleases.length;
    await new Promise((resolve) => { detailReleases.push(resolve); });
    await route.fulfill({ json: { order: staleDetail } });
    fulfilledDetailIndexes.push(detailIndex);
  });

  await page.goto("/orders");

  const workspace = page.getByRole("region", { name: "Orders workspace" });
  await expect.poll(() => detailReleases).toHaveLength(1);
  await page.locator("#databaseOrdersBatchFilter").selectOption("notInBatch");
  await expect(workspace.getByRole("button", { name: "Order 1001" })).toBeVisible();
  await expect.poll(() => detailReleases).toHaveLength(2);
  await workspace.getByLabel("Order actions", { exact: true }).click();
  await workspace.getByRole("menu", { name: "Selected order actions" }).getByRole("button", { name: "Add to Acrylic Batch" }).click();
  await expect.poll(() => posts.some((post) => post.action === "addOrdersToProductionBatch")).toBe(true);
  await expect(workspace.getByText("No order selected.")).toBeVisible();

  detailReleases[1]();
  await expect.poll(() => fulfilledDetailIndexes).toContain(1);
  await expect(workspace.getByText("No order selected.")).toBeVisible();
});

test("identifies Etsy and Amazon in selected imported order headers", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const ordersPayload = buildOrdersPayload();
  ordersPayload.orders.push({
    id: "item:amazon-order-item:1234567890",
    orderNumber: null,
    buyerName: null,
    status: "open",
    isInActiveBatch: false,
    items: [{
      id: "amazon-order-item:1234567890",
      orderNumber: null,
      buyerName: null,
      listingTitle: "Badge Reel - Custom",
      isInActiveBatch: false,
      source: {
        marketplace: "amazon",
        orderNumber: "114-1234567-1234567",
        listingTitle: "Badge Reel - Custom",
      },
      design: {
        text: "Slave Driver",
        lines: [{ lineIndex: 0, text: "Slave Driver", fontId: "candlepin" }],
      },
    }],
  });
  await installOrdersWorkspaceRoutes(page, { ordersPayload });

  await page.goto("/orders/order%3A1001");

  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  const selectedHeading = ordersWorkspace.locator(".database-order-items-panel .editor-header h2");
  await expect(selectedHeading).toHaveText("Order 1001");
  await expect(selectedHeading.getByRole("img", { name: "Etsy" })).toBeVisible();

  await ordersWorkspace
    .locator(".database-order-row")
    .filter({ hasText: "Manual Order: Slave Driver" })
    .getByRole("button")
    .click();

  await expect(selectedHeading).toHaveText("Order 114-1234567-1234567");
  await expect(selectedHeading.getByRole("img", { name: "Amazon" })).toBeVisible();
  await expect(selectedHeading).not.toContainText("Manual Order:");
});

test("keeps compact badge reel status accurate when detail hydration fails", async ({ page }) => {
  const ordersPayload = buildOrdersPayload();
  const items = ordersPayload.orders[0].items;
  items[0].badgeReelTypeId = null;
  items[0].hasBadgeReelTypeCandidate = true;
  items[0].source = { marketplace: "amazon" };
  items[1].badgeReelTypeId = null;
  items[1].hasBadgeReelTypeCandidate = false;
  items[1].source = { marketplace: "etsy" };
  items.push({ id: "blank-marker", badgeReelTypeId: null,
    source: { marketplace: "amazon", badgeReelTypeCandidate: { present: true, id: null }, personalizationResponses: [] },
    design: { text: "Blank first", lines: [] } });
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { ordersPayload });
  await page.route("**/api/orders?*view=detail*", (route) => route.fulfill({ status: 500, json: { error: "Detail unavailable" } }));
  await page.goto("/orders");
  const workspace = page.getByRole("region", { name: "Orders workspace" });
  await workspace.locator(".database-order-row").filter({ hasText: "Order 1001" }).getByRole("button").click();
  const cards = workspace.locator(".database-order-item-card");
  await expect(cards.filter({ hasText: "Ada RN" }).locator(".database-order-item-meta > dd").nth(3)).toHaveText("Unrecognized");
  await expect(cards.filter({ hasText: "PICU" }).locator(".database-order-item-meta > dd").nth(3)).toHaveText("Not set");
  await expect(cards.filter({ hasText: "Blank first" }).locator(".database-order-item-meta > dd").nth(3)).toHaveText("Unrecognized");
});

test("shows choices the app does not recognize below the recognized fields", async ({ page }) => {
  const ordersPayload = buildOrdersPayload();
  ordersPayload.orders[0].items[0].unmatchedOptions = [{ name: "Badge Shape", value: "Rectangle" }];
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { ordersPayload });
  await page.goto("/orders");
  const workspace = page.getByRole("region", { name: "Orders workspace" });
  await workspace.locator(".database-order-row").filter({ hasText: "Order 1001" }).getByRole("button").click();
  const cards = workspace.locator(".database-order-item-card");
  await expect(cards.filter({ hasText: "Ada RN" }).locator(".database-order-item-meta + .unmatched-options")).toContainText("Badge Shape: Rectangle");
  await expect(cards.filter({ hasText: "PICU" }).locator(".unmatched-options")).toBeHidden();
});

test("renders canonical badge reel type metadata in selected order item cards", async ({ page }) => {
  const ordersPayload = buildOrdersPayload();
  ordersPayload.orders[0].items[0].badgeReelTypeId = "swivel-alligator";
  ordersPayload.orders[1].items[0].badgeReelTypeId = null;
  ordersPayload.orders[1].items[0].source = {
    marketplace: "amazon",
    personalizationResponses: [
      { name: "Badge Reel Type", value: "Swivel Alligator Clip" },
    ],
  };
  ordersPayload.orders[1].items.push(
    {
      id: "item-4",
      listingTitle: "Etsy badge reel",
      isInActiveBatch: false,
      badgeReelTypeId: null,
      source: {
        marketplace: "etsy",
        badgeReelTypeCandidate: { present: true, id: null },
      },
      design: {
        text: "Etsy",
        lines: [{ lineIndex: 0, text: "Etsy", fontId: "candlepin" }],
      },
    },
    {
      id: "item-5",
      listingTitle: "Unknown stored type badge reel",
      isInActiveBatch: false,
      badgeReelTypeId: "legacy-badge-reel",
      design: {
        text: "Lin",
        lines: [{ lineIndex: 0, text: "Lin", fontId: "candlepin" }],
      },
    },
    {
      id: "item-6",
      listingTitle: "Legacy source badge reel",
      isInActiveBatch: false,
      badgeReelTypeId: null,
      source: {
        variations: [
          { formatted_name: "Badge Reel Type", formatted_value: "Swivel Alligator" },
        ],
      },
      design: {
        text: "Legacy",
        lines: [{ lineIndex: 0, text: "Legacy", fontId: "candlepin" }],
      },
    },
    {
      id: "item-7",
      listingTitle: "Unknown marketplace badge reel",
      isInActiveBatch: false,
      badgeReelTypeId: null,
      source: {
        marketplace: "shopify",
        personalizationResponses: [
          { name: "Badge Reel", value: "Swivel Alligator" },
        ],
      },
      design: {
        text: "Shopify",
        lines: [{ lineIndex: 0, text: "Shopify", fontId: "candlepin" }],
      },
    },
  );
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { ordersPayload });

  const batchReady = page.waitForResponse((response) => (
    response.url().includes("/api/production-batch?batchId=batch-1") && response.status() === 200
  ));
  await page.goto("/orders");
  await batchReady;
  await page.getByRole("button", { name: "Orders", exact: true }).click();

  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await expect(ordersWorkspace.locator(".database-orders-filter-row")).toHaveCSS(
    "grid-template-columns",
    "140px 140px 140px 140px",
  );
  await expect(ordersWorkspace.getByRole("button", { name: /Order 1001/ })).toBeVisible();
  await expect(ordersWorkspace.getByRole("button", { name: /Ada Lovelace/ })).toBeVisible();
  await expect(ordersWorkspace.getByRole("button", { name: /Order 1002/ })).toBeVisible();
  await expect(ordersWorkspace.getByRole("button", { name: /In batch/ })).toBeVisible();
  const firstOrderRow = ordersWorkspace.locator(".database-order-row").filter({ hasText: "Order 1001" });
  await expect(firstOrderRow.locator(".database-order-row-image-stack")).toHaveCount(1);
  await expect(firstOrderRow.locator(".database-order-row-thumbnail")).toHaveCount(2);
  await expect(firstOrderRow.locator(".database-order-row-thumbnail").first()).toHaveCSS("width", "64px");
  await expect(firstOrderRow.locator(".database-order-row-thumbnail").first()).toHaveCSS("height", "64px");
  await expect(firstOrderRow.getByRole("img", { name: "Custom badge reel" })).toBeVisible();
  await expect(firstOrderRow.getByRole("cell", { name: "Order Date" })).toContainText("Jul 20, 2026");
  await expect(firstOrderRow.getByRole("cell", { name: "Buyer" })).toHaveText("Ada Lovelace");
  await expect(firstOrderRow.locator(".database-order-status")).toHaveText("Open");
  await expect(firstOrderRow.getByRole("cell", { name: "Ship By" })).toHaveText("Jul 24, 2026");
  await expect(firstOrderRow.getByRole("cell", { name: "Items" })).toHaveText("2");
  await expect(firstOrderRow.getByRole("cell", { name: "Production Batch" })).toHaveText("Not in batch");
  await expect(firstOrderRow.locator(".database-order-row-thumbnail-placeholder")).toHaveCount(1);
  await expect(ordersWorkspace.locator(".database-orders-list-shell > .section-heading")).toHaveCount(0);
  await expect(ordersWorkspace.locator(".database-orders-list-shell")).toHaveCSS("gap", "10px");
  await expect(ordersWorkspace.locator(".database-order-row").first()).toHaveCSS("border-left-width", "4px");
  await expect(ordersWorkspace.locator(".database-order-row").first()).toHaveCSS("border-radius", "12px");
  await expect(ordersWorkspace.locator(".database-order-row-button").first()).toHaveCSS("border-top-width", "0px");
  await ordersWorkspace.getByRole("button", { name: /Order 1002/ }).hover();
  await expect(ordersWorkspace.locator(".database-order-row").nth(1)).toHaveCSS("background-color", "rgb(244, 251, 250)");
  await expect(ordersWorkspace.locator(".database-order-row").nth(1)).toHaveCSS("border-top-color", "rgb(219, 236, 235)");
  await expect(ordersWorkspace.locator(".database-order-row").nth(1)).toHaveCSS("border-left-color", "rgb(0, 128, 124)");
  await expect(ordersWorkspace.locator(".database-order-row-button").nth(1)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  await ordersWorkspace.getByLabel("Orders tools").click();
  const addCheckedButton = ordersWorkspace.getByRole("button", { name: "Add Checked to Acrylic Batch" });
  await expect(addCheckedButton).toBeDisabled();
  await ordersWorkspace.getByLabel("Select order 1001").check();
  await ordersWorkspace.getByLabel("Orders tools").click();
  await expect(addCheckedButton).toBeEnabled();

  await expect(ordersWorkspace.getByRole("heading", { name: "Order 1001" })).toBeVisible();
  await expect(ordersWorkspace.locator(".database-order-selected-status")).toHaveText("Open");
  await expect(ordersWorkspace.locator(".database-order-items-shell > .section-heading")).toHaveCount(0);
  await expect(ordersWorkspace.locator(".database-order-items-shell > .database-order-selected-meta")).toHaveCount(0);
  await expect(ordersWorkspace.getByText("Ada RN")).toBeVisible();
  await expect(ordersWorkspace.getByText("Saved design available", { exact: true })).toBeVisible();
  await expect(ordersWorkspace.getByText("Badge buddy")).toBeVisible();
  await expect(ordersWorkspace.getByText("Already in active batch")).toBeVisible();
  await ordersWorkspace.getByLabel("Order actions", { exact: true }).click();
  const orderActions = ordersWorkspace.getByRole("menu", { name: "Selected order actions" });
  await expect(orderActions.getByRole("button").nth(0)).toHaveText("Add to Acrylic Batch");
  await expect(orderActions.getByRole("button").nth(1)).toHaveText("Skip Order");
  await expect(orderActions.getByRole("button", { name: "Add to Acrylic Batch" })).toBeEnabled();
  const selectedOrderMenuWidth = await ordersWorkspace.locator("#selectedOrderActionsMenu .workspace-tools-popover").evaluate((popover) => popover.getBoundingClientRect().width);
  expect(selectedOrderMenuWidth).toBeLessThan(300);
  expect(selectedOrderMenuWidth).toBeGreaterThan(190);
  await page.keyboard.press("Escape");

  const firstItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
  await expect(firstItemCard.getByRole("heading", { name: "Order Item" })).toBeVisible();
  await expect(firstItemCard.locator(".database-order-item-listing")).toHaveText("Custom badge reel");
  await expect(firstItemCard.locator(".database-order-item-listing-column")).not.toContainText("Ada RN");
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("Personalization");
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("Ada RN");
  await expect(firstItemCard.getByRole("img", { name: "Custom badge reel" })).toBeVisible();
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("Color");
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("Red Glitter");
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("Text Color");
  await expect(firstItemCard.locator(".database-order-item-meta > dt:text-is('Text Color') + dd")).toHaveText("White");
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("Badge reel");
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("Swivel Alligator");
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("Quantity");
  await expect(firstItemCard.locator(".database-order-item-meta")).toContainText("2");
  await expect(firstItemCard.locator(".database-order-item-meta > dt")).toHaveText([
    "Personalization",
    "Color",
    "Text Color",
    "Badge reel",
    "Quantity",
    "Ship By Date",
  ]);
  await expect(firstItemCard.locator(".database-order-item-preview-column .database-order-item-preview")).toBeVisible();
  await expect(firstItemCard.locator(".database-order-item-body > *")).toHaveCount(2);
  await expect(
    firstItemCard.locator(".database-order-item-preview").getByText("Export-ready design available"),
  ).toHaveCount(0);
  await expect(firstItemCard.locator(".database-order-item-preview svg path")).toHaveCount(2);
  await firstItemCard.getByRole("button", { name: "Item actions" }).click();
  await expect(firstItemCard.getByRole("button", { name: "Copy Design" })).toBeVisible();
  await expect(firstItemCard.getByRole("button", { name: "Add to Acrylic Batch" })).toBeEnabled();
  await page.keyboard.press("Escape");

  const missingTypeCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "PICU" });
  await expect(missingTypeCard.locator(".database-order-item-meta > dd")).toContainText([
    "PICU",
    "No color",
    "Not set",
    "1",
    "Not available",
  ]);

  await ordersWorkspace
    .locator(".database-order-row")
    .filter({ hasText: "Order 1002" })
    .getByRole("button")
    .click();
  await expect(ordersWorkspace.getByRole("heading", { name: "Order 1002" })).toBeVisible();
  const inBatchItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Grace" });
  await expect(inBatchItemCard.locator(".database-order-item-meta")).toContainText("Grace");
  await expect(inBatchItemCard.locator(".database-order-item-meta > dd")).toContainText([
    "Grace",
    "No color",
    "Unrecognized",
    "1",
    "Not available",
  ]);
  await expect(inBatchItemCard.locator(".database-order-item-meta")).not.toContainText("Swivel Alligator Clip");
  const etsyTypeCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Etsy" });
  await expect(etsyTypeCard.locator(".database-order-item-meta > dd")).toContainText([
    "Etsy",
    "No color",
    "Unrecognized",
    "1",
    "Not available",
  ]);
  await expect(etsyTypeCard.locator(".database-order-item-meta")).not.toContainText("Swivel Alligator Clip");
  const unknownTypeCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Lin" });
  await expect(unknownTypeCard.locator(".database-order-item-meta > dd")).toContainText([
    "Lin",
    "No color",
    "Unrecognized",
    "1",
    "Not available",
  ]);
  await expect(unknownTypeCard.locator(".database-order-item-meta")).not.toContainText("legacy-badge-reel");
  const legacySourceCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Legacy" });
  await expect(legacySourceCard.locator(".database-order-item-meta > dd")).toContainText([
    "Legacy",
    "No color",
    "Unrecognized",
    "1",
    "Not available",
  ]);
  await expect(legacySourceCard.locator(".database-order-item-meta")).not.toContainText("Swivel Alligator");
  const unknownMarketplaceCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Shopify" });
  await expect(unknownMarketplaceCard.locator(".database-order-item-meta > dd")).toContainText([
    "Shopify",
    "No color",
    "Not set",
    "1",
    "Not available",
  ]);
  await expect(unknownMarketplaceCard.locator(".database-order-item-meta")).not.toContainText("Swivel Alligator");
  await inBatchItemCard.getByRole("button", { name: "Item actions" }).click();
  await expect(inBatchItemCard.getByRole("button", { name: "Add to Acrylic Batch" })).toBeDisabled();
});

test("loads compact rows and hydrates bookmarked order detail", async ({ page }) => {
  const requests = [];
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, {
    onGet(request) {
      requests.push(new URL(request.url()).searchParams.toString());
    },
  });

  await page.goto("/orders/order%3A1002");

  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await expect(ordersWorkspace.getByRole("heading", { name: "Order 1002" })).toBeVisible();
  await expect(ordersWorkspace.getByText("Grace", { exact: true })).toBeVisible();
  await expect.poll(() => requests.some((query) => query.includes("view=compact"))).toBe(true);
  await expect.poll(() => requests.some((query) => (
    query.includes("view=detail") && query.includes("orderId=order%3A1002")
  ))).toBe(true);
});

test("falls back to Orders when a bookmarked order no longer exists", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page);

  await page.goto("/orders/order%3Amissing");

  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole("region", { name: "Orders workspace" }).getByRole("button", { name: /Order 1001/ })).toBeVisible();
});

test("ignores stale order detail after a newer selection", async ({ page }) => {
  const payload = buildOrdersPayload();
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await page.route("**/api/orders**", async (route) => {
    const url = new URL(route.request().url());
    const view = url.searchParams.get("view");
    const orderId = url.searchParams.get("orderId");
    if (view === "compact") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          orders: payload.orders.map((order) => ({
            ...order,
            items: order.items.map(({ design, ...item }) => ({ ...item, designText: design?.text || "" })),
          })),
        }),
      });
      return;
    }
    if (view === "detail") {
      if (orderId === "order:1001") await new Promise((resolve) => setTimeout(resolve, 250));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ order: payload.orders.find((order) => order.id === orderId) || null }),
      });
      return;
    }
    await route.fulfill({ status: 500, body: "legacy list contract used" });
  });

  await page.goto("/orders");
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await ordersWorkspace.getByRole("button", { name: /Order 1002/ }).click();

  await expect(ordersWorkspace.getByRole("heading", { name: "Order 1002" })).toBeVisible();
  await expect(ordersWorkspace.getByText("Grace", { exact: true })).toBeVisible();
  await expect(ordersWorkspace.getByText("Ada RN", { exact: true })).toHaveCount(0);
});

test("refreshes Orders after saving a new manual production batch design", async ({ page }) => {
  await installSupabaseSession(page);
  await installSeededFontRoute(page);
  const ordersPayload = buildOrdersPayload();
  await installProductionBatchRoutes(page, {
    onPut: async (snapshot) => {
      const manualItem = snapshot.orderItems.find((item) => item.text === "Manual Bob");
      if (!manualItem || ordersPayload.orders.some((order) => order.id === `item:${manualItem.id}`)) {
        return;
      }

      ordersPayload.orders.push({
        id: `item:${manualItem.id}`,
        orderNumber: null,
        buyerName: null,
        status: "open",
        isInActiveBatch: true,
        items: [{
          id: manualItem.id,
          orderNumber: null,
          buyerName: null,
          isInActiveBatch: true,
          quantity: 1,
          design: {
            text: manualItem.text,
            lines: [{ lineIndex: 0, text: manualItem.text, fontId: "candlepin" }],
          },
          source: {},
        }],
      });
    },
  });
  await installOrdersWorkspaceRoutes(page, { ordersPayload });
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        isConnected: true,
        connectedComponentCount: 1,
        facePath: "M0 0 L10 0 L10 10 L0 10 Z",
        exportFacePath: "M0 0 L10 0 L10 10 L0 10 Z",
        backingPath: "M-1 -1 L11 -1 L11 11 L-1 11 Z",
        faceBoundsMm: { x: 0, y: 0, width: 10, height: 10 },
      }),
    });
  });

  await page.goto("/orders");
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await expect(ordersWorkspace.getByRole("button", { name: /Order 1001/ })).toBeVisible();
  await expect(ordersWorkspace.getByText("Manual Bob")).toHaveCount(0);

  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  await page.getByLabel("Batch tools").click();
  await page.getByRole("button", { name: "Add Design" }).click();
  await page.locator("#textInput").fill("Manual Bob");
  await expect(page.locator("#captureButton")).toBeEnabled();
  await page.locator("#captureButton").click();
  await expect.poll(() => ordersPayload.orders.some((order) => order.id.startsWith("item:"))).toBe(true);

  await page.getByRole("button", { name: "Orders", exact: true }).click();

  await expect(ordersWorkspace.getByText("Manual Order: Manual Bob")).toBeVisible();
});
test("debounces server-filtered order searches and ignores an older response", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const initialPayload = {
    orders: [{
      id: "order:initial",
      orderNumber: "1000",
      buyerName: "Initial order",
      status: "open",
      isInActiveBatch: false,
      items: [],
    }],
    nextCursor: "initial-cursor",
    hasMore: true,
  };
  const responseFor = (id, buyerName) => ({
    orders: [{
      id,
      orderNumber: id.replace("order:", ""),
      buyerName,
      status: "open",
      isInActiveBatch: false,
      items: [],
    }],
    nextCursor: null,
    hasMore: false,
  });
  const requestedSearches = [];
  const requestedFilters = [];
  let resolveAdaResponse;
  let resolveGraceResponse;
  await page.route("**/api/orders**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("view") === "detail") {
      const orderId = url.searchParams.get("orderId");
      const buyerName = orderId === "order:grace" ? "Grace Hopper" : "Initial order";
      await route.fulfill({ json: { order: responseFor(orderId, buyerName).orders[0] } });
      return;
    }
    const search = url.searchParams.get("search");
    const status = url.searchParams.get("status");
    const batch = url.searchParams.get("batch");
    if (!search && status === "open" && batch === "all") {
      await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify(initialPayload) });
      return;
    }
    requestedSearches.push({ search, cursor: url.searchParams.get("cursor") });
    requestedFilters.push({ status, batch, search, cursor: url.searchParams.get("cursor") });
    await new Promise((resolve) => {
      if (search === "ada") resolveAdaResponse = () => resolve(route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify(responseFor("order:ada", "Ada Lovelace")) }));
      if (search === "grace") resolveGraceResponse = () => resolve(route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify(responseFor("order:grace", "Grace Hopper")) }));
      if (search !== "ada" && search !== "grace") resolve(route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify({ orders: [], nextCursor: null, hasMore: false }) }));
    });
  });

  await page.goto("/orders");

  const ordersWorkspace = page.locator("#databaseOrdersWorkspace");
  await expect(ordersWorkspace.locator(".database-order-row")).toContainText("Initial order");

  await page.locator("#databaseOrdersSearchInput").fill("ada");
  await expect.poll(() => requestedSearches.map(({ search }) => search)).toEqual(["ada"]);
  await page.locator("#databaseOrdersSearchInput").fill("grace");
  await expect.poll(() => requestedSearches.map(({ search }) => search)).toEqual(["ada", "grace"]);
  expect(requestedSearches).toEqual([
    { search: "ada", cursor: null },
    { search: "grace", cursor: null },
  ]);

  resolveGraceResponse();
  await expect(ordersWorkspace.locator(".database-order-row")).toContainText("Grace Hopper");
  await expect(ordersWorkspace.locator(".database-order-row.is-selected")).toContainText("Grace Hopper");
  resolveAdaResponse();
  await expect(ordersWorkspace.locator(".database-order-row")).toContainText("Grace Hopper");
  await expect(ordersWorkspace.locator(".database-order-row")).not.toContainText("Ada Lovelace");

  await page.locator("#databaseOrdersBatchFilter").selectOption("notInBatch");
  await expect.poll(() => requestedFilters.some((query) => query.batch === "notInBatch" && query.cursor === null)).toBe(true);
  await page.locator("#databaseOrdersStatusFilter").selectOption("complete");
  await expect.poll(() => requestedFilters.some((query) => query.status === "complete" && query.cursor === null)).toBe(true);
});

test("filters Orders by quick and custom Ship By date ranges", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const requests = [];
  await page.route("**/api/orders**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("view") === "detail") {
      await route.fulfill({ json: { order: buildOrdersPayload().orders[0] } });
      return;
    }
    requests.push({
      from: url.searchParams.get("shipByFrom"),
      to: url.searchParams.get("shipByTo"),
      cursor: url.searchParams.get("cursor"),
    });
    await route.fulfill({ json: { orders: buildOrdersPayload().orders, nextCursor: null, hasMore: false } });
  });

  await page.goto("/orders");
  const dateFilter = page.locator("#databaseOrdersShipByFilter");
  await expect(dateFilter).toHaveValue("all");
  await expect(page.locator("#databaseOrdersCustomDateRange")).toBeHidden();

  await dateFilter.selectOption("today");
  const today = await page.evaluate(() => {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  });
  await expect.poll(() => requests.some((request) => request.from === today && request.to === today && request.cursor === null)).toBe(true);

  await dateFilter.selectOption("custom");
  await expect(page.locator("#databaseOrdersCustomDateRange")).toBeVisible();
  await page.locator("#databaseOrdersShipByFrom").fill("2026-08-12");
  await page.locator("#databaseOrdersShipByTo").fill("2026-08-14");
  await expect.poll(() => requests.some((request) => request.from === "2026-08-12" && request.to === "2026-08-14" && request.cursor === null)).toBe(true);
});

test("appends another Orders page without losing the current rows, selection, checks, or scroll position", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const createOrders = (start, count) => Array.from({ length: count }, (_, index) => {
    const orderNumber = String(start + index);
    return {
      id: `order:${orderNumber}`,
      orderNumber,
      buyerName: `Buyer ${orderNumber}`,
      status: "open",
      isInActiveBatch: false,
      items: [{ id: `item:${orderNumber}`, isInActiveBatch: false }],
    };
  });
  const firstPage = createOrders(1001, 50);
  const secondPage = createOrders(1051, 3);
  await page.route("**/api/orders**", async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    const response = cursor === "page-1"
      ? { orders: secondPage, nextCursor: null, hasMore: false }
      : { orders: firstPage, nextCursor: "page-1", hasMore: true };
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(response),
    });
  });

  await page.goto("/orders");

  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  const ordersList = ordersWorkspace.getByLabel("Orders list");
  await expect(ordersList.locator(".database-order-row")).toHaveCount(50);
  await ordersWorkspace.getByLabel("Select order 1001").check();
  await ordersWorkspace.getByRole("button", { name: "Order 1002" }).click();
  const scrollTopBeforeAppend = await ordersList.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  expect(scrollTopBeforeAppend).toBeGreaterThan(0);

  await ordersWorkspace.getByRole("button", { name: "Load more orders" }).click();

  await expect(ordersList.locator(".database-order-row")).toHaveCount(53);
  await expect(ordersWorkspace.getByRole("button", { name: "Order 1001" })).toBeVisible();
  await expect(ordersWorkspace.getByRole("button", { name: "Order 1053" })).toBeVisible();
  await expect(ordersWorkspace.getByLabel("Select order 1001")).toBeChecked();
  await expect(ordersWorkspace.getByRole("button", { name: "Order 1002" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => ordersList.evaluate((element) => element.scrollTop)).toBe(scrollTopBeforeAppend);
  await expect(ordersWorkspace.getByRole("button", { name: "Load more orders" })).toHaveCount(0);
});

test("keeps the loaded Orders page visible and offers retry when appending fails", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const firstPage = Array.from({ length: 50 }, (_, index) => ({
    id: `order:${1001 + index}`,
    orderNumber: String(1001 + index),
    buyerName: `Buyer ${1001 + index}`,
    status: "open",
    isInActiveBatch: false,
    items: [{ id: `item:${1001 + index}`, isInActiveBatch: false }],
  }));
  let appendAttempts = 0;
  await page.route("**/api/orders**", async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    if (cursor === "page-1") {
      appendAttempts += 1;
      if (appendAttempts === 1) {
        await route.fulfill({ status: 500, contentType: "application/json; charset=utf-8", body: JSON.stringify({ error: "Page two failed." }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify({ orders: [{ id: "order:1051", orderNumber: "1051", buyerName: "Buyer 1051", status: "open", isInActiveBatch: false, items: [{ id: "item:1051", isInActiveBatch: false }] }], nextCursor: null, hasMore: false }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify({ orders: firstPage, nextCursor: "page-1", hasMore: true }) });
  });

  await page.goto("/orders");

  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  const ordersList = ordersWorkspace.getByLabel("Orders list");
  await expect(ordersList.locator(".database-order-row")).toHaveCount(50);
  await ordersWorkspace.getByRole("button", { name: "Load more orders" }).click();
  await expect(ordersList.locator(".database-order-row")).toHaveCount(50);
  await expect(ordersWorkspace.getByRole("button", { name: "Retry loading more orders" })).toBeVisible();

  await ordersWorkspace.getByRole("button", { name: "Retry loading more orders" }).click();
  await expect(ordersList.locator(".database-order-row")).toHaveCount(51);
  await expect(ordersWorkspace.getByRole("button", { name: "Retry loading more orders" })).toHaveCount(0);
});

test("skips and reopens an order item from the Orders screen", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const posts = [];
  let ordersPayload = buildOrdersPayload();
  const buildStatusPayload = (status) => ({
    ...ordersPayload,
    orders: [{
      ...ordersPayload.orders[0],
      status,
      items: [{
        ...ordersPayload.orders[0].items[0],
        status,
        isInActiveBatch: false,
      }],
      isInActiveBatch: false,
    }],
    importedOrderItemCount: 0,
    addedOrderItemCount: 0,
  });
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload,
    posts,
    postBody: (post) => {
      if (post.action === "skipOrderItem") {
        Object.assign(ordersPayload, buildStatusPayload("skipped"));
        return { ...ordersPayload, shipStationTagging: { status: "warning", taggedOrders: 0, removedTags: 0, unmatchedOrders: [], failures: [{ orderNumber: "1001", message: "Tag update failed." }] } };
      }
      if (post.action === "reopenOrderItem") {
        Object.assign(ordersPayload, buildStatusPayload("open"));
        return ordersPayload;
      }
      return ordersPayload;
    },
  });

  await page.goto("/orders");

  const ordersWorkspace = page.locator("#databaseOrdersWorkspace");
  const firstItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
  await firstItemCard.getByRole("button", { name: "Item actions" }).click();
  await firstItemCard.getByRole("button", { name: "Skip Order Item" }).click();
  await expect(page.locator("#confirmationDialogTitle")).toHaveText("Skip Order Item?");
  await expect(page.locator("#confirmationDialogDescription")).toContainText("It will not be added to a production batch.");
  await page.locator("#confirmationDialogConfirmButton").click();
  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("Removals were saved");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("Tag update failed.");
  await page.locator("#pasteSummaryDoneButton").click();

  await expect.poll(() => posts.some((post) => post.action === "skipOrderItem" && post.orderItemId === "item-1")).toBe(true);
  await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("open");
  await expect(ordersWorkspace.locator(".database-order-row")).toHaveCount(0);

  await page.locator("#databaseOrdersStatusFilter").selectOption("skipped");
  await expect(ordersWorkspace.locator(".database-order-row")).toContainText("Order 1001");
  await expect(ordersWorkspace.locator(".database-order-row .database-order-status")).toHaveText("Skipped");
  await expect(firstItemCard.locator(".database-order-item-status")).toHaveText("Skipped");
  await firstItemCard.getByRole("button", { name: "Item actions" }).click();
  await expect(firstItemCard.getByRole("button", { name: "Add to Acrylic Batch" })).toBeEnabled();
  await firstItemCard.getByRole("button", { name: "Reopen Order" }).click();

  await expect.poll(() => posts.some((post) => post.action === "reopenOrderItem" && post.orderItemId === "item-1")).toBe(true);
  await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("open");
  await expect(firstItemCard.locator(".database-order-item-status")).toHaveText("Not in active batch");
});

test("skips and reopens an entire selected order from the Orders screen", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const posts = [];
  let ordersPayload = {
    orders: [{
      ...buildOrdersPayload().orders[0],
      isInActiveBatch: true,
      items: buildOrdersPayload().orders[0].items.map((item, index) => ({
        ...item,
        isInActiveBatch: index === 1,
        status: "open",
      })),
    }],
  };
  const buildStatusPayload = (status) => ({
    ...ordersPayload,
    orders: [{
      ...ordersPayload.orders[0],
      status,
      isInActiveBatch: false,
      items: ordersPayload.orders[0].items.map((item) => ({
        ...item,
        status,
        isInActiveBatch: false,
      })),
    }],
    importedOrderItemCount: 0,
    addedOrderItemCount: 0,
  });
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload,
    posts,
    postBody: (post) => {
      if (post.action === "skipOrder") {
        Object.assign(ordersPayload, buildStatusPayload("skipped"));
        return { ...ordersPayload, shipStationTagging: { status: "warning", taggedOrders: 0, removedTags: 0, unmatchedOrders: [], failures: [{ orderNumber: "1001", message: "Tag update failed." }] } };
      }
      if (post.action === "reopenOrder") {
        Object.assign(ordersPayload, buildStatusPayload("open"));
        return ordersPayload;
      }
      return ordersPayload;
    },
  });

  await page.goto("/orders");

  const ordersWorkspace = page.locator("#databaseOrdersWorkspace");
  await expect(ordersWorkspace.locator(".database-order-item-card")).toHaveCount(2);
  await ordersWorkspace.getByLabel("Order actions", { exact: true }).click();
  await ordersWorkspace.getByRole("menu", { name: "Selected order actions" }).getByRole("button", { name: "Skip Order" }).click();
  await expect(page.locator("#confirmationDialogTitle")).toHaveText("Skip Order?");
  await expect(page.locator("#confirmationDialogDescription")).toContainText("Some order items are in the active production batch.");
  await expect(page.locator("#confirmationDialogDescription")).toContainText("Remove the open order items from the batch and skip them?");
  await page.locator("#confirmationDialogConfirmButton").click();
  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("Removals were saved");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("Tag update failed.");
  await page.locator("#pasteSummaryDoneButton").click();

  await expect.poll(() => posts.some((post) => post.action === "skipOrder" && post.orderId === "order:1001")).toBe(true);
  await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("open");
  await expect(ordersWorkspace.locator(".database-order-row")).toHaveCount(0);

  await page.locator("#databaseOrdersStatusFilter").selectOption("skipped");
  await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("skipped");
  await expect(ordersWorkspace.locator(".database-order-row")).toContainText("Order 1001");
  await expect(ordersWorkspace.locator(".database-order-row .database-order-status")).toHaveText("Skipped");
  await expect(ordersWorkspace.locator(".database-order-item-status")).toHaveText(["Skipped", "Skipped"]);

  await ordersWorkspace.getByLabel("Order actions", { exact: true }).click();
  await ordersWorkspace.getByRole("menu", { name: "Selected order actions" }).getByRole("button", { name: "Reopen Order" }).click();
  await expect.poll(() => posts.some((post) => post.action === "reopenOrder" && post.orderId === "order:1001")).toBe(true);
  await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("open");
  await expect(ordersWorkspace.locator(".database-order-item-status")).toHaveText(["Not in active batch", "Not in active batch"]);
});

test("skips and reopens checked orders from the Orders column menu", async ({ page }) => {
  await installSupabaseSession(page);
  let productionBatchGetCount = 0;
  await installProductionBatchRoutes(page, { onGet: () => { productionBatchGetCount += 1; } });
  const posts = [];
  let ordersGetCount = 0;
  const compactQueries = [];
  let ordersPayload = {
    orders: buildOrdersPayload().orders.map((order) => ({
      ...order,
      status: "open",
      isInActiveBatch: order.id === "order:1002",
      items: order.items.map((item) => ({ ...item, status: "open" })),
    })),
  };
  const buildStatusPayload = (status) => ({
    ...ordersPayload,
    orders: ordersPayload.orders.map((order) => ({
      ...order,
      status,
      isInActiveBatch: false,
      items: order.items.map((item) => ({ ...item, status, isInActiveBatch: false })),
    })),
    importedOrderItemCount: 0,
    addedOrderItemCount: 0,
  });
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload,
    posts,
    onGet: (request) => {
      const url = new URL(request.url());
      if (url.searchParams.get("view") === "compact") {
        ordersGetCount += 1;
        compactQueries.push({
          status: url.searchParams.get("status"),
          cursor: url.searchParams.get("cursor"),
        });
      }
    },
    postBody: (post) => {
      if (post.action === "skipOrders") {
        Object.assign(ordersPayload, buildStatusPayload("skipped"));
        return { orderItemIds: ["item-1", "item-2", "item-3"], status: "skipped", shipStationTagging: { status: "warning", taggedOrders: 0, removedTags: 0, unmatchedOrders: [], failures: [{ orderNumber: "1001", message: "Tag update failed." }] } };
      }
      if (post.action === "reopenOrders") {
        Object.assign(ordersPayload, buildStatusPayload("open"));
        return { orderItemIds: ["item-1", "item-2", "item-3"], status: "open" };
      }
      return ordersPayload;
    },
  });

  await page.goto("/orders");

  const ordersWorkspace = page.locator("#databaseOrdersWorkspace");
  await ordersWorkspace.getByLabel("Select order 1001").check();
  await ordersWorkspace.getByLabel("Select order 1002").check();
  await page.locator("#ordersToolsMenu summary").click();
  await ordersWorkspace.getByRole("button", { name: "Skip Orders" }).click();
  await expect(page.locator("#confirmationDialogTitle")).toHaveText("Skip Orders?");
  await expect(page.locator("#confirmationDialogDescription")).toContainText("Some selected order items are in the active production batch.");
  await page.locator("#confirmationDialogConfirmButton").click();
  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("Removals were saved");
  await expect(page.locator("#pasteSummaryDialog")).toContainText("Tag update failed.");
  await page.locator("#pasteSummaryDoneButton").click();

  await expect.poll(() => posts.some((post) => post.action === "skipOrders" && post.orderIds.includes("order:1001") && post.orderIds.includes("order:1002"))).toBe(true);
  await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("open");
  await expect(ordersWorkspace.locator(".database-order-row")).toHaveCount(0);
  expect(ordersGetCount).toBe(1);
  expect(productionBatchGetCount).toBeGreaterThanOrEqual(1);

  await page.locator("#databaseOrdersStatusFilter").selectOption("skipped");
  await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("skipped");
  await expect(ordersWorkspace.locator(".database-order-row")).toHaveCount(2);
  await ordersWorkspace.getByLabel("Select order 1001").check();
  await ordersWorkspace.getByLabel("Select order 1002").check();
  await page.locator("#ordersToolsMenu summary").click();
  await ordersWorkspace.getByRole("button", { name: "Reopen Orders" }).click();

  await expect.poll(() => posts.some((post) => post.action === "reopenOrders" && post.orderIds.includes("order:1001") && post.orderIds.includes("order:1002"))).toBe(true);
  await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("open");
  await expect.poll(() => ordersGetCount).toBe(3);
  expect(compactQueries.at(-1)).toEqual({ status: "open", cursor: null });
});

test("loads database orders on initial app startup", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { getDelayMs: 500 });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  const pasteOrdersButton = page.locator("#pasteOrdersButton");

  await expect(ordersWorkspace.getByText("Loading orders...")).toBeVisible();
  await expect(pasteOrdersButton).toBeEnabled();
  await expect(ordersWorkspace.getByRole("button", { name: /Order 1001/ })).toBeVisible();
  await expect(ordersWorkspace.getByRole("button", { name: /Ada Lovelace/ })).toBeVisible();
});

test("selects a lower database order without rebuilding the Orders list", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { ordersPayload: buildScrollableOrdersPayload() });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(ordersWorkspace.getByRole("button", { name: /Order 2030/ })).toBeVisible();

  const ordersList = ordersWorkspace.getByLabel("Orders list");
  const initialScrollTop = await ordersList.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    window.__databaseOrdersListMutationCount = 0;
    const observer = new MutationObserver((mutations) => {
      window.__databaseOrdersListMutationCount += mutations.filter((mutation) => mutation.type === "childList").length;
    });
    observer.observe(element, { childList: true });
    window.__databaseOrdersListMutationObserver = observer;
    return element.scrollTop;
  });
  expect(initialScrollTop).toBeGreaterThan(0);

  await ordersWorkspace.getByRole("button", { name: /Order 2029/ }).click();

  await expect.poll(() => ordersList.evaluate((element) => element.scrollTop)).toBe(initialScrollTop);
  await expect.poll(() => page.evaluate(() => window.__databaseOrdersListMutationCount)).toBe(0);
  await expect(ordersWorkspace.getByRole("heading", { name: "Order 2029" })).toBeVisible();
});

test("pastes imported Etsy items into the Orders workspace without adding them to the batch", async ({ page }) => {
  const orderPosts = [];
  await installSupabaseSession(page);
  await installClipboardText(page, buildClipboardPayload());
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { posts: orderPosts });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await page.locator("#ordersToolsMenu summary").click();
  await ordersWorkspace.getByRole("button", { name: "Paste orders" }).click();

  await expect.poll(() => orderPosts).toHaveLength(1);
  expect(orderPosts[0]).toMatchObject({
    action: "importClipboardItems",
    target: "orders",
    batchId: "batch-1",
  });
});

test("clears and hides previous summary stats when a new operation starts", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, {
    postDelayMs: 10000,
    postBody: {
      importedOrderItemCount: 0,
      addedOrderItemCount: 1,
      addedOrderItemIds: ["item-1"],
    },
  });

  await gotoAfterBatchLoads(page);
  await page.evaluate(() => {
    document.querySelector("#pasteSummaryImportedCount").textContent = "9";
    document.querySelector("#pasteSummarySkippedCount").textContent = "8";
    document.querySelector("#pasteSummaryAddedCount").textContent = "7";
  });

  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  const firstItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
  await firstItemCard.getByRole("button", { name: "Item actions" }).click();
  await firstItemCard.getByRole("button", { name: "Add to Acrylic Batch" }).click();

  const dialog = page.locator("#pasteSummaryDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#operationProgress")).toBeVisible();
  await expect(dialog.locator("#pasteSummaryCounts")).toBeHidden();
  await expect(dialog.locator("#pasteSummaryImportedCount")).toHaveText("0");
  await expect(dialog.locator("#pasteSummarySkippedCount")).toHaveText("0");
  await expect(dialog.locator("#pasteSummaryAddedCount")).toHaveText("0");
});

test("shows an Orders paste summary with imported and duplicate counts", async ({ page }) => {
  await installSupabaseSession(page);
  await installClipboardText(page, buildClipboardPayload());
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, {
    postBody: {
      ...buildOrdersPayloadWithImportedOrder(),
      importedOrderItemCount: 1,
      addedOrderItemCount: 0,
      skippedOrderItemCount: 2,
    },
  });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await page.locator("#ordersToolsMenu summary").click();
  await ordersWorkspace.getByRole("button", { name: "Paste orders" }).click();

  const dialog = page.locator("#pasteSummaryDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#pasteSummaryTitle")).toHaveText("Paste Summary");
  await expect(dialog.locator("#pasteSummaryTarget")).toHaveText("Orders");
  await expect(dialog.locator("#pasteSummaryImportedCount")).toHaveText("1");
  await expect(dialog.locator("#pasteSummarySkippedCount")).toHaveText("2");
  await expect(dialog.locator("#pasteSummaryAddedCount")).toHaveText("0");
});

test("keeps Orders paste available while workspace orders are loading", async ({ page }) => {
  const orderPosts = [];
  const ordersPayload = buildOrdersPayload();
  await installSupabaseSession(page);
  await installClipboardText(page, buildClipboardPayload());
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, {
    getDelayMs: 5000,
    posts: orderPosts,
    ordersPayload,
    onPost(post) {
      if (post.action === "importClipboardItems") {
        ordersPayload.orders = buildOrdersPayloadWithImportedOrder().orders;
      }
    },
    postBody: buildOrdersPayloadWithImportedOrder(),
  });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();

  const pasteOrdersButton = page.locator("#pasteOrdersButton");
  await expect(ordersWorkspace.getByText("Loading orders...")).toBeVisible();
  await expect(pasteOrdersButton).toBeEnabled();
  await page.locator("#ordersToolsMenu summary").click();
  await pasteOrdersButton.click();

  await expect.poll(() => orderPosts).toHaveLength(1);
  expect(orderPosts[0]).toMatchObject({
    action: "importClipboardItems",
    target: "orders",
  });
  await expect(ordersWorkspace.getByText("Loading orders...")).toBeHidden({ timeout: 8000 });
  await expect(ordersWorkspace.getByRole("button", { name: /Order 1003/ })).toBeVisible();
  await expect(ordersWorkspace.getByText("Katherine Johnson")).toBeVisible();
});

test("pastes imported Etsy items into the active production batch", async ({ page }) => {
  const orderPosts = [];
  let productionBatchGetCount = 0;
  await installSupabaseSession(page);
  await installClipboardText(page, buildClipboardPayload());
  await installProductionBatchRoutes(page, {
    onGet: () => {
      productionBatchGetCount += 1;
    },
  });
  await installOrdersWorkspaceRoutes(page, { posts: orderPosts });

  await gotoAfterBatchLoads(page);
  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  await page.getByLabel("Batch tools").click();
  await page.getByRole("button", { name: "Paste", exact: true }).click();

  await expect.poll(() => orderPosts).toHaveLength(1);
  expect(orderPosts[0]).toMatchObject({
    action: "importClipboardItems",
    target: "productionBatch",
    batchId: "batch-1",
  });
  await expect.poll(() => productionBatchGetCount).toBe(1);
  await expect(page.locator("#importClipboardButton")).toBeEnabled();
});

test("explains invalid clipboard data without showing import counts", async ({ page }) => {
  await installSupabaseSession(page);
  await installClipboardText(page, "this is not order data");
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page);

  await gotoAfterBatchLoads(page);
  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  await page.getByLabel("Batch tools").click();
  await page.getByRole("button", { name: "Paste", exact: true }).click();

  const dialog = page.locator("#pasteSummaryDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#operationProgress")).toBeHidden();
  await expect(dialog.locator("#pasteSummaryTitle")).toHaveText("Couldn't Paste Orders");
  await expect(dialog.locator("#pasteSummaryDescription")).toHaveText(
    "We couldn't find recognizable order data in your clipboard. Copy the orders again and retry.",
  );
  await expect(dialog.locator("#pasteSummaryCounts")).toBeHidden();
  const closeButton = dialog.getByRole("button", { name: "Close paste summary" });
  await expect(closeButton).toBeVisible();
  await closeButton.click();
  await expect(dialog).toBeHidden();
});

test("imports through a manual paste fallback when clipboard permission is blocked", async ({ page }) => {
  const orderPosts = [];
  await installSupabaseSession(page);
  await installClipboardReadError(page, {
    name: "NotAllowedError",
    message: "Failed to execute 'readText' on 'Clipboard': Read permission denied.",
  });
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { posts: orderPosts });

  await gotoAfterBatchLoads(page);
  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  await page.getByLabel("Batch tools").click();
  await page.getByRole("button", { name: "Paste", exact: true }).click();

  const dialog = page.locator("#pasteSummaryDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#operationProgress")).toBeHidden();
  await expect(dialog.locator("#pasteSummaryTitle")).toHaveText("Clipboard Access Blocked");
  await expect(dialog.locator("#pasteSummaryDescription")).toHaveText(
    "Your browser didn't show a clipboard permission prompt. Paste the copied order data below to continue.",
  );
  await expect(dialog.locator("#pasteSummaryCounts")).toBeHidden();
  await dialog.getByLabel("Paste order data").fill(buildClipboardPayload());
  await dialog.getByRole("button", { name: "Import Pasted Orders" }).click();

  await expect.poll(() => orderPosts).toHaveLength(1);
  expect(orderPosts[0]).toMatchObject({ action: "importClipboardItems", target: "productionBatch" });
  await expect(dialog.locator("#pasteSummaryTitle")).toHaveText("Paste Summary");
  await expect(dialog.locator("#pasteSummaryImportedCount")).toHaveText("1");
});

test("skips duplicate production batch clipboard items without posting to orders", async ({ page }) => {
  const orderPosts = [];
  await installSupabaseSession(page);
  await installClipboardText(page, buildClipboardPayload());
  await installProductionBatchRoutes(page, { orderItems: [buildDuplicateBatchOrderItem()] });
  await installOrdersWorkspaceRoutes(page, { posts: orderPosts });

  await gotoAfterBatchLoads(page);
  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  await page.getByLabel("Batch tools").click();
  await page.getByRole("button", { name: "Paste", exact: true }).click();

  await expect.poll(() => orderPosts).toHaveLength(0);
  await expect(page.locator("#workflowAlertText")).toHaveText(
    "Skipped 1 Etsy design already in the batch. No new designs were added.",
  );
  const summary = page.locator("#pasteSummaryDialog");
  await expect(summary).toBeVisible();
  await expect(summary.locator("#pasteSummaryImportedCount")).toHaveText("0");
  await expect(summary.locator("#pasteSummarySkippedCount")).toHaveText("1");
  await expect(summary.locator("#pasteSummaryAddedCount")).toHaveText("0");
});

test("imports Orders clipboard items with blank personalization text", async ({ page }) => {
  const orderPosts = [];
  await installSupabaseSession(page);
  await installClipboardText(page, buildEmptyClipboardPayload());
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { posts: orderPosts });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await page.locator("#ordersToolsMenu summary").click();
  await ordersWorkspace.getByRole("button", { name: "Paste orders" }).click();

  await expect.poll(() => orderPosts).toHaveLength(1);
  expect(orderPosts[0]).toMatchObject({
    action: "importClipboardItems",
    target: "orders",
    batchId: "batch-1",
    items: [
      {
        text: "",
        source: {
          orderNumber: "1004",
          buyerName: "Empty Clipboard",
          listingId: "listing-empty",
          transactionId: "txn-empty",
        },
      },
    ],
  });
  await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
  await expect(page.locator("#pasteSummaryImportedCount")).toHaveText("1");
  await expect(page.locator("#pasteSummarySkippedCount")).toHaveText("0");
});

test("adds an individual order item to the active production batch from the item menu", async ({ page }) => {
  const orderPosts = [];
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, { posts: orderPosts });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(ordersWorkspace.getByText("Ada RN")).toBeVisible();

  const firstItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
  await firstItemCard.getByRole("button", { name: "Item actions" }).click();
  await firstItemCard.getByRole("button", { name: "Add to Acrylic Batch" }).click();

  await expect.poll(() => orderPosts).toHaveLength(1);
  expect(orderPosts[0]).toEqual({
    action: "addOrderItemToProductionBatch",
    batchId: "batch-1",
    orderItemId: "item-1",
    statusFilter: "open",
  });
});

test("aborts an Orders batch add when pending Production Batch edits cannot be saved", async ({ page }) => {
  const orderPosts = [];
  let saveAttempts = 0;
  let failSaves = false;
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page, {
    orderItems: [buildAdaProductionBatchOrderItem()],
    putStatus() { return failSaves ? 500 : 200; },
    onPut() { saveAttempts += 1; },
  });
  await installOrdersWorkspaceRoutes(page, { posts: orderPosts });

  await gotoAfterBatchLoads(page);
  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  saveAttempts = 0;
  failSaves = true;
  await page.locator("#textInput").fill("Unsaved batch edit");
  await expect.poll(() => saveAttempts).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  const firstItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
  await firstItemCard.getByRole("button", { name: "Item actions" }).click();
  await firstItemCard.getByRole("button", { name: "Add to Acrylic Batch" }).click();

  expect(orderPosts).toHaveLength(0);
  await expect(page.locator("#workflowAlertText")).toHaveText("Unable to save pending Production Batch edits.");
});

test("hydrates the selected production batch item after adding from Orders", async ({ page }) => {
  const productionBatchOrderItems = [];
  const savedBatchSnapshots = [];
  const ordersPayload = buildOrdersPayload();
  ordersPayload.orders[0].items[0].source.marketplace = "amazon";
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page, {
    orderItems: productionBatchOrderItems,
    onGet(snapshot) { snapshot.orderItems = productionBatchOrderItems; },
    onPut(snapshot) {
      savedBatchSnapshots.push(structuredClone(snapshot));
    },
  });
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload,
    onPost(post) {
      if (post.action === "addOrderItemToProductionBatch") {
        productionBatchOrderItems.push({
          ...buildAdaProductionBatchOrderItem(),
          source: { ...buildAdaProductionBatchOrderItem().source, marketplace: "amazon" },
        });
      }
    },
    postBody: {
      addedOrderItemCount: 1,
      addedOrderItemIds: ["item-1"],
    },
  });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(ordersWorkspace.getByText("Ada RN")).toBeVisible();

  const firstItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
  await firstItemCard.getByRole("button", { name: "Item actions" }).click();
  await firstItemCard.getByRole("button", { name: "Add to Acrylic Batch" }).click();
  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();

  const productionWorkspace = page.getByRole("region", { name: "Order items workspace" });
  await expect(productionWorkspace.locator(".order-row.active")).toContainText("Personalization: Ada RN");
  await expect(page.locator("#textInput")).toHaveValue("Ada RN");
  await page.locator("#textInput").fill("Ada RN updated");
  await expect.poll(() => savedBatchSnapshots.at(-1)?.orderItems?.length || 0).toBeGreaterThan(0);
  expect(savedBatchSnapshots.at(-1).orderItems[0].source).toMatchObject({
    marketplace: "amazon",
  });
});

test("shows the production batch auth gate when an orders mutation requires authentication", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page, {
    postStatus: 401,
    postBody: { error: "Authentication required." },
  });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(ordersWorkspace.getByText("Ada RN")).toBeVisible();

  const firstItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
  await firstItemCard.getByRole("button", { name: "Item actions" }).click();
  await firstItemCard.getByRole("button", { name: "Add to Acrylic Batch" }).click();

  await expect(page.getByRole("heading", { name: "Sign in to production batch" })).toBeVisible();
  await expect(page.locator("#pasteSummaryTitle")).toHaveText("Operation Failed");
  await expect(page.locator("#pasteSummaryDialog").getByRole("button", { name: "Close" })).toBeVisible();
});

test("silently refreshes an expired session and completes an orders mutation", async ({ page }) => {
  await installRefreshableSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const authorizationHeaders = [];
  await installOrdersWorkspaceRoutes(page, {
    onPost(_post, request) {
      authorizationHeaders.push(request.headers().authorization);
    },
    postStatus(_post, request) {
      return request.headers().authorization === "Bearer expired-token" ? 401 : 200;
    },
    postBody(_post) {
      return authorizationHeaders.length === 1
        ? { error: "Access denied." }
        : { ...buildOrdersPayload(), addedOrderItemCount: 1, addedOrderItemIds: ["item-1"] };
    },
  });

  await gotoAfterBatchLoads(page);
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  const card = page.locator(".database-order-item-card").filter({ hasText: "Ada RN" });
  await card.getByRole("button", { name: "Item actions" }).click();
  await card.getByRole("button", { name: "Add to Acrylic Batch" }).click();

  await expect.poll(() => authorizationHeaders).toEqual(["Bearer expired-token", "Bearer fresh-token"]);
  await expect.poll(() => page.evaluate(() => window.ordersRefreshCalls || 0)).toBe(1);
  await expect(page.locator("#pasteSummaryTitle")).toHaveText("Order Item Added");
  await expect(page.getByRole("heading", { name: "Sign in to production batch" })).toBeHidden();
});

test("adds checked orders to the active production batch", async ({ page }) => {
  const orderPosts = [];
  const productionBatchOrderItems = [];
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page, {
    orderItems: productionBatchOrderItems,
    onGet(snapshot) { snapshot.orderItems = productionBatchOrderItems; },
  });
  await installOrdersWorkspaceRoutes(page, {
    posts: orderPosts,
    onPost(post) {
      if (post.action === "addOrdersToProductionBatch") {
        productionBatchOrderItems.push(buildAdaProductionBatchOrderItem());
      }
    },
    postBody: {
      addedOrderItemCount: 1,
      addedOrderItemIds: ["item-1"],
    },
  });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(ordersWorkspace.getByLabel("Select order 1001")).toBeVisible();
  await ordersWorkspace.getByLabel("Select all visible").check();
  await expect(ordersWorkspace.getByLabel("Select order 1001")).toBeChecked();
  await expect(ordersWorkspace.getByLabel("Select order 1002")).toBeChecked();

  await page.locator("#databaseOrdersSearchInput").fill("ada");
  await expect(ordersWorkspace.locator(".database-order-row")).toHaveCount(1);
  await ordersWorkspace.getByLabel("Select all visible").uncheck();
  await expect(ordersWorkspace.getByLabel("Select order 1001")).not.toBeChecked();
  await page.locator("#databaseOrdersSearchInput").fill("");
  await expect(ordersWorkspace.locator(".database-order-row")).toHaveCount(2);
  await expect(ordersWorkspace.getByLabel("Select order 1002")).not.toBeChecked();
  await expect(ordersWorkspace.getByLabel("Select all visible")).not.toBeChecked();

  await ordersWorkspace.getByLabel("Select all visible").check();
  await ordersWorkspace.getByLabel("Orders tools").click();
  await ordersWorkspace.getByRole("button", { name: "Add Checked to Acrylic Batch" }).click();

  await expect.poll(() => orderPosts).toHaveLength(1);
  expect(orderPosts[0]).toEqual({
    action: "addOrdersToProductionBatch",
    batchId: "batch-1",
    orderIds: ["order:1001"],
    statusFilter: "open",
  });

  await page.locator("#pasteSummaryDoneButton").click();
  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  const productionWorkspace = page.getByRole("region", { name: "Order items workspace" });
  await expect(productionWorkspace.locator(".order-row.active")).toContainText("Personalization: Ada RN");
});

test("disables the batch add that does not match the checked orders' production method", async ({ page }) => {
  const ordersPayload = buildOrdersPayload();
  const tagOrder = (orderId, tag) => {
    const order = ordersPayload.orders.find((entry) => entry.id === orderId);
    order.isInActiveBatch = false;
    order.items.forEach((item) => {
      item.isInActiveBatch = false;
      item.productionTags = [tag];
    });
  };
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page, { printedBatch: { id: "batch-printed", workspaceId: "workspace-1" } });
  await installOrdersWorkspaceRoutes(page, { ordersPayload });

  tagOrder("order:1001", "3d Printed");
  tagOrder("order:1002", "3d Printed");
  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await ordersWorkspace.getByLabel("Select all visible").check();
  await ordersWorkspace.getByLabel("Orders tools").click();
  const addAcrylic = ordersWorkspace.getByRole("button", { name: "Add Checked to Acrylic Batch" });
  const addPrinted = ordersWorkspace.getByRole("button", { name: "Add Checked to 3D Printed Batch" });
  await expect(addAcrylic).toBeDisabled();
  await expect(addPrinted).toBeEnabled();

  // A mixed selection keeps both enabled.
  tagOrder("order:1002", "Laser Cut Acrylic");
  await page.reload();
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await ordersWorkspace.getByLabel("Select all visible").check();
  await ordersWorkspace.getByLabel("Orders tools").click();
  await expect(addAcrylic).toBeEnabled();
  await expect(addPrinted).toBeEnabled();

  // Only acrylic orders checked: the 3D printed add is disabled.
  await ordersWorkspace.getByLabel("Select order 1001").uncheck();
  await ordersWorkspace.getByLabel("Orders tools").click();
  await expect(addAcrylic).toBeEnabled();
  await expect(addPrinted).toBeDisabled();
});

test("adds a skipped order to production from the All status filter", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const posts = [];
  const skippedPayload = buildOrdersPayload();
  skippedPayload.orders = [skippedPayload.orders[0]];
  skippedPayload.orders[0] = {
    ...skippedPayload.orders[0],
    status: "skipped",
    items: skippedPayload.orders[0].items.map((item) => ({
      ...item,
      status: "skipped",
      isInActiveBatch: false,
    })),
  };
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload: skippedPayload,
    posts,
    postBody: {
      addedOrderItemCount: 2,
      addedOrderItemIds: ["item-1", "item-2"],
    },
  });

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await page.locator("#databaseOrdersStatusFilter").selectOption("all");

  const orderCheckbox = ordersWorkspace.getByLabel("Select order 1001");
  await expect(orderCheckbox).toBeEnabled();
  await orderCheckbox.check();
  await ordersWorkspace.getByLabel("Orders tools").click();
  await ordersWorkspace.getByRole("button", { name: "Add Checked to Acrylic Batch" }).click();

  await expect.poll(() => posts.some((post) => (
    post.action === "addOrdersToProductionBatch"
    && post.orderIds.includes("order:1001")
    && post.statusFilter === "all"
  ))).toBe(true);
  await expect(ordersWorkspace.locator(".database-order-row .database-order-status")).toHaveText("Open");
});
test("adds the selected order to the active production batch from the order actions menu", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const posts = [];
  let ordersPayload = buildOrdersPayload();
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload,
    posts,
    postBody: (post) => {
      if (post.action === "addOrdersToProductionBatch") {
        ordersPayload = {
          ...ordersPayload,
          orders: ordersPayload.orders.map((order) => (
            order.id === "order:1001"
              ? {
                ...order,
                isInActiveBatch: true,
                items: order.items.map((item) => ({ ...item, isInActiveBatch: true })),
              }
              : order
          )),
          importedOrderItemCount: 0,
          addedOrderItemCount: 1,
          addedOrderItemIds: ["item-1"],
        };
        return ordersPayload;
      }
      return ordersPayload;
    },
  });

  await page.goto("/orders");

  const ordersWorkspace = page.locator("#databaseOrdersWorkspace");
  await ordersWorkspace.getByLabel("Order actions", { exact: true }).click();
  await ordersWorkspace.getByRole("menu", { name: "Selected order actions" }).getByRole("button", { name: "Add to Acrylic Batch" }).click();

  await expect.poll(() => posts.some((post) => (
    post.action === "addOrdersToProductionBatch"
    && post.orderIds.includes("order:1001")
  ))).toBe(true);
  await expect(ordersWorkspace.locator(".database-order-item-status")).toHaveText(["Already in active batch", "Already in active batch"]);
});

test("copying an incomplete order item design shows a completion-needed status", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page);

  await gotoAfterBatchLoads(page);
  const ordersWorkspace = page.getByRole("region", { name: "Orders workspace" });
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  await expect(ordersWorkspace.getByText("Badge buddy")).toBeVisible();

  const incompleteItemCard = ordersWorkspace.locator(".database-order-item-card").filter({ hasText: "Badge buddy" });
  await incompleteItemCard.getByRole("button", { name: "Item actions" }).click();
  await incompleteItemCard.getByRole("button", { name: "Copy Design" }).click({ force: true });

  await expect(page.locator("#workflowAlertText")).toHaveText("Complete and save this design before copying.");
});

test("Orders copy uses the chosen item's saved custom notes", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const payload = buildOrdersPayload();
  const [first, second] = payload.orders[0].items;
  first.design.customNotes = "Other item's notes";
  second.design.customNotes = "Orders copy\nCheck clasp";
  second.design.cachedBuild = structuredClone(first.design.cachedBuild);
  second.design.cachedBuild.layout.text = "PICU";
  second.design.cachedBuild.analysis.exportFacePath = "M12 11H44V21H12Z";
  await installOrdersWorkspaceRoutes(page, { ordersPayload: payload });
  await page.addInitScript(() => {
    window.__copiedSvg = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (svg) => { window.__copiedSvg = svg; },
    } });
  });
  const exportRequests = [];
  page.on("request", request => {
    if (request.url().endsWith("/api/export-svg")) exportRequests.push(request.postDataJSON());
  });
  await gotoAfterBatchLoads(page);
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  const card = page.locator(".database-order-item-card").filter({ hasText: "Badge buddy" });
  await card.getByRole("button", { name: "Item actions" }).click();
  await card.getByRole("button", { name: "Copy Design" }).click();
  await expect.poll(() => page.evaluate(() => window.__copiedSvg)).toContain("Orders copy");
  expect(exportRequests).toHaveLength(1);
  expect(exportRequests[0].customNotes).toBe("Orders copy\nCheck clasp");
  const svg = await page.evaluate(() => window.__copiedSvg);
  expect(svg).toContain("Check clasp");
  expect(svg).not.toContain("Other item's notes");
});

for (const scope of ["item", "order", "checked"]) {
  test(`reopens completed ${scope} to Open without adding to production`, async ({ page }) => {
    await installSupabaseSession(page);
    await installProductionBatchRoutes(page);
    const posts = [];
    const order = buildOrdersPayload().orders[0];
    const ordersPayload = { orders: [{ ...order, status: "complete", isInActiveBatch: false,
      items: order.items.map((item) => ({ ...item, status: "complete", isInActiveBatch: false })),
    }] };
    const action = { item: "reopenOrderItem", order: "reopenOrder", checked: "reopenOrders" }[scope];
    await installOrdersWorkspaceRoutes(page, { ordersPayload, posts, postBody: (post) => {
      if (post.action !== action) throw new Error(`Unexpected mutation: ${post.action}`);
      const target = ordersPayload.orders[0];
      target.status = "open";
      const ids = scope === "item" ? ["item-1"] : target.items.map((item) => item.id);
      target.items.forEach((item) => { if (ids.includes(item.id)) item.status = "open"; });
      return scope === "checked" ? { orderItemIds: ids, status: "open" } : ordersPayload;
    } });
    await page.goto("/orders");
    await page.locator("#databaseOrdersStatusFilter").selectOption("complete");
    const workspace = page.locator("#databaseOrdersWorkspace");
    await expect(workspace.locator(".database-order-item-card")).toHaveCount(2);
    if (scope === "item") {
      const card = workspace.locator(".database-order-item-card").first();
      await card.getByRole("button", { name: "Item actions" }).click();
      await card.getByRole("button", { name: "Reopen Order", exact: true }).click();
    } else if (scope === "order") {
      await workspace.getByLabel("Order actions", { exact: true }).click();
      await workspace.getByRole("menu", { name: "Selected order actions" }).getByRole("button", { name: "Reopen Order", exact: true }).click();
    } else {
      await workspace.getByLabel("Select order 1001").check();
      await page.locator("#ordersToolsMenu summary").click();
      await workspace.getByRole("button", { name: "Reopen Orders", exact: true }).click();
    }
    await expect(page.locator("#databaseOrdersStatusFilter")).toHaveValue("open");
    await expect(workspace.locator(".database-order-row .database-order-status")).toHaveText("Open");
    await expect(workspace.locator(".database-order-item-status").first()).toHaveText("Not in active batch");
    expect(posts.map((post) => post.action)).toEqual([action]);
  });
}

for (const terminal of ["complete", "skipped"]) {
  test(`offers Skip and Reopen independently for open+${terminal} groups`, async ({ page }) => {
    await installSupabaseSession(page);
    await installProductionBatchRoutes(page);
    const posts = [];
    const order = buildOrdersPayload().orders[0];
    const ordersPayload = { orders: [{ ...order, status: "open", items: order.items.map((item, index) => ({ ...item, status: index === 0 ? "open" : terminal })) }] };
    await installOrdersWorkspaceRoutes(page, { ordersPayload, posts, postBody: () => {
      ordersPayload.orders[0].items[0].status = "skipped";
      ordersPayload.orders[0].status = terminal === "complete" ? "archived" : "skipped";
      return ordersPayload;
    } });
    await page.goto("/orders");
    const workspace = page.locator("#databaseOrdersWorkspace");
    await expect(workspace.locator(".database-order-item-card")).toHaveCount(2);
    await workspace.getByLabel("Order actions", { exact: true }).click();
    const menu = workspace.getByRole("menu", { name: "Selected order actions" });
    await expect(menu.getByRole("button", { name: "Skip Order", exact: true })).toBeEnabled();
    await expect(menu.getByRole("button", { name: "Reopen Order", exact: true })).toBeEnabled();
    await menu.getByRole("button", { name: "Skip Order", exact: true }).click();
    await expect(page.locator("#confirmationDialogDescription")).toContainText("preserved");
    await page.locator("#confirmationDialogConfirmButton").click();
    await expect.poll(() => posts.some(post => post.action === "skipOrder")).toBe(true);
    await expect(workspace.locator(".database-order-row")).toHaveCount(0);
    expect(ordersPayload.orders[0].items[1].status).toBe(terminal);
    await page.locator("#databaseOrdersStatusFilter").selectOption("all");
    await expect(workspace.locator(".database-order-row")).toHaveCount(1);
    await expect(workspace.locator(".database-order-item-status")).toHaveText(["Skipped", terminal === "complete" ? "Already in active batch" : "Skipped"]);
    await workspace.getByLabel("Order actions", { exact: true }).click();
    await expect(menu.getByRole("button", { name: "Skip Order", exact: true })).toHaveCount(0);
    await expect(menu.getByRole("button", { name: "Reopen Order", exact: true })).toBeEnabled();
  });
}

test("refreshes all workspace data from the Orders header button with pending, success, and error feedback", async ({ page }) => {
  const ordersPayload = buildOrdersPayload();
  const acrylicBatchItems = [buildAdaProductionBatchOrderItem()];
  const printedBatch = { id: "printed-batch-1", workspaceId: "workspace-1", kind: "printed" };
  const printedBatchItems = [
    {
      id: "printed-item-1",
      text: "Maya",
      keychainName: null,
      source: {
        marketplace: "etsy",
        orderNumber: "3001",
        buyerName: "Maya Lin",
        listingId: "701",
        listingTitle: "3D Keychain",
        colorName: "Black",
        quantity: "1",
      },
    },
  ];
  let compactRequestCount = 0;
  let detailRequestCount = 0;
  let acrylicBatchGetCount = 0;
  let printedBatchGetCount = 0;
  let holdNextCompactLoad = false;
  let releasePendingRefresh = null;
  let failNextCompactLoad = false;

  await installSupabaseSession(page);
  await installProductionBatchRoutes(page, {
    orderItems: acrylicBatchItems,
    printedBatch,
    onGet: (snapshot) => {
      acrylicBatchGetCount += 1;
      snapshot.orderItems = [...acrylicBatchItems];
    },
  });
  await page.route("**/api/production-batch?batchId=printed-batch-1", async (route) => {
    printedBatchGetCount += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        batch: printedBatch,
        activeOrderItemId: printedBatchItems[0]?.id || null,
        orderItems: [...printedBatchItems],
      }),
    });
  });
  await page.route("**/api/orders**", async (route) => {
    const request = route.request();
    if (request.method() !== "GET") {
      await route.fulfill({ status: 405, contentType: "application/json", body: JSON.stringify({ error: "Method not allowed." }) });
      return;
    }
    const url = new URL(request.url());
    const view = url.searchParams.get("view");
    if (view === "listingMethods") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ methods: [{ listingKey: "listing:701", productionMethod: "printed", keychainDesign: "bat" }] }),
      });
      return;
    }
    if (view === "detail") {
      detailRequestCount += 1;
      const orderId = url.searchParams.get("orderId");
      const order = ordersPayload.orders.find((entry) => entry.id === orderId) || null;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ order }),
      });
      return;
    }

    compactRequestCount += 1;
    if (holdNextCompactLoad) {
      holdNextCompactLoad = false;
      await new Promise((resolve) => {
        releasePendingRefresh = resolve;
      });
    }
    if (failNextCompactLoad) {
      failNextCompactLoad = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Unable to load orders from Supabase." }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        orders: ordersPayload.orders,
        nextCursor: null,
        hasMore: false,
        listingMethods: [],
      }),
    });
  });

  await gotoAfterBatchLoads(page);
  const workspace = page.locator("#databaseOrdersWorkspace");
  const headingGroup = workspace.locator(".database-orders-heading-group");
  const refreshButton = workspace.locator("#refreshOrdersButton");

  await expect(headingGroup.locator(":scope > *")).toHaveCount(2);
  await expect(headingGroup.locator(":scope > *").nth(0)).toHaveText("Orders");
  await expect(headingGroup.locator(":scope > *").nth(1)).toHaveAttribute("id", "refreshOrdersButton");
  await expect(refreshButton).toBeEnabled();
  await expect(workspace.locator(".database-order-row")).toHaveCount(2);

  // Check an order and keep order:1001 selected before refreshing.
  await workspace.getByLabel("Select order 1001").check();
  await expect(workspace.getByLabel("Select order 1001")).toBeChecked();

  // Mutate backend data across Orders, Acrylic Batch, and 3D Printed Batch to simulate work on another computer.
  ordersPayload.orders[0].items[0].design.text = "Ada Updated\nRN";
  ordersPayload.orders.push({
    id: "order:1003",
    orderNumber: "1003",
    buyerName: "Katherine Johnson",
    status: "open",
    isInActiveBatch: false,
    shipByDate: "2026-07-24",
    itemCount: 1,
    totalQuantity: 1,
    items: [
      {
        id: "item-1003",
        orderNumber: "1003",
        buyerName: "Katherine Johnson",
        listingId: "listing-3",
        transactionId: "tx-3",
        importedColor: "Navy",
        quantity: 1,
        status: "open",
        isInActiveBatch: false,
        source: { listingTitle: "Navy Badge Reel", quantity: "1" },
        design: { id: "design-3", text: "Katherine\nNASA", lines: [{ text: "Katherine" }, { text: "NASA" }] },
      },
    ],
  });
  acrylicBatchItems.push({
    ...buildAdaProductionBatchOrderItem(),
    id: "item-1003",
    text: "Katherine\nNASA",
    source: {
      marketplace: "etsy",
      orderNumber: "1003",
      buyerName: "Katherine Johnson",
      listingId: "listing-3",
      listingTitle: "Navy Badge Reel",
      colorName: "Navy",
      quantity: "1",
    },
  });
  printedBatchItems.push({
    id: "printed-item-2",
    text: "Liam",
    keychainName: null,
    source: {
      marketplace: "etsy",
      orderNumber: "3002",
      buyerName: "Liam Chen",
      listingId: "701",
      listingTitle: "3D Keychain",
      colorName: "Blue",
      quantity: "1",
    },
  });

  const compactCountBeforeRefresh = compactRequestCount;
  const detailCountBeforeRefresh = detailRequestCount;
  const acrylicGetsBeforeRefresh = acrylicBatchGetCount;
  const printedGetsBeforeRefresh = printedBatchGetCount;
  holdNextCompactLoad = true;
  try {
    await refreshButton.click();

    // Pending state: working dialog opens, button disables with aria-busy, duplicate clicks ignored.
    const summaryCard = page.locator("#pasteSummaryDialog .batch-summary-card");
    await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
    await expect(summaryCard).toHaveAttribute("data-operation-state", "progress");
    await expect(page.locator("#pasteSummaryTitle")).toHaveText("Refreshing Data");
    await expect(refreshButton).toBeDisabled();
    await expect(refreshButton).toHaveAttribute("aria-busy", "true");
    await expect.poll(() => Boolean(releasePendingRefresh)).toBe(true);
    await refreshButton.evaluate((el) => el.click());
    expect(compactRequestCount).toBe(compactCountBeforeRefresh + 1);
  } finally {
    releasePendingRefresh?.();
  }

  // Success state: dialog closes, Orders + both batches update, selection & check persist, focus returns.
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(refreshButton).toBeEnabled();
  await expect(refreshButton).toHaveAttribute("aria-busy", "false");
  await expect(refreshButton).toBeFocused();
  await expect(workspace.locator(".database-order-row")).toHaveCount(3);
  await expect(workspace.locator(".database-order-row").filter({ hasText: "Katherine Johnson" })).toHaveCount(1);
  await expect(workspace.getByLabel("Select order 1001")).toBeChecked();
  expect(detailRequestCount).toBeGreaterThan(detailCountBeforeRefresh);
  expect(acrylicBatchGetCount).toBeGreaterThan(acrylicGetsBeforeRefresh);
  expect(printedBatchGetCount).toBeGreaterThan(printedGetsBeforeRefresh);
  await expect(workspace.locator(".database-order-item-card").first()).toContainText("Ada Updated");
  await expect(page.locator("#orderList .order-row")).toHaveCount(2);
  await expect(page.locator("#printedBatchWorkspace .printed-order-row")).toHaveCount(2);

  // Failure state: transitions to red dismissible error dialog, retains inline error + retry, restores focus.
  failNextCompactLoad = true;
  await refreshButton.click();
  await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
  const errorCard = page.locator("#pasteSummaryDialog .batch-summary-card");
  await expect(errorCard).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryTitle")).toHaveText("Operation Failed");
  await expect(page.locator("#pasteSummaryDescription")).toContainText("Unable to load orders from Supabase.");
  await expect(refreshButton).toBeEnabled();
  await expect(refreshButton).toHaveAttribute("aria-busy", "false");

  await page.locator("#pasteSummaryDoneButton").click();
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(refreshButton).toBeFocused();
  await expect(workspace.locator("#databaseOrdersListStatus")).toContainText("Unable to load orders");
  await expect(workspace.locator("#databaseOrdersRetryButton")).toBeVisible();

  // Recovery: clicking Refresh again recovers cleanly.
  await refreshButton.click();
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(workspace.locator(".database-order-row")).toHaveCount(3);
  await expect(refreshButton).toBeFocused();
});

test("keeps unedited production batch designs Not started in the queue and summary", async ({ page }) => {
  await installSupabaseSession(page);
  const second = buildAdaProductionBatchOrderItem();
  second.id = "item-2";
  second.text = "Grace RN";
  second.settings = { ...second.settings, text: "Grace RN", lines: [{ text: "Grace", fontId: "skywalk" }, { text: "RN", fontId: "somekind" }] };
  second.source = { ...second.source, orderNumber: "1002", transactionId: "item-2" };
  await installProductionBatchRoutes(page, {
    orderItems: [buildAdaProductionBatchOrderItem(), second, buildDuplicateBatchOrderItem()],
  });

  await page.goto("/production-batch/item-1");
  await expect(page.locator("#textInput")).toHaveValue("Ada RN");

  const rows = page.locator("#orderList .order-row");
  await rows.filter({ hasText: "Grace RN" }).locator(".order-item").click();
  await expect(page.locator("#textInput")).toHaveValue("Grace RN");
  await rows.filter({ hasText: "Katherine RN" }).locator(".order-item").click();

  await expect(rows.filter({ hasText: "Ada RN" }).locator(".order-status")).toHaveText("Not started");
  await expect(rows.filter({ hasText: "Grace RN" }).locator(".order-status")).toHaveText("Not started");
  const summary = page.getByLabel("Design status summary");
  await expect(summary.locator("div").filter({ hasText: "Not started" }).locator("strong")).toHaveText("2");
  // The Katherine fixture has no saved geometry, so it loads as In progress.
  await expect(summary.locator("div").filter({ hasText: "In progress" }).locator("strong")).toHaveText("1");

  await rows.filter({ hasText: "Grace RN" }).locator(".order-item").click();
  await page.locator("#textInput").fill("Grace BSN");
  await rows.filter({ hasText: "Ada RN" }).locator(".order-item").click();
  await expect(rows.filter({ hasText: "Grace BSN" }).locator(".order-status")).toHaveText("In progress");
  await expect(summary.locator("div").filter({ hasText: "In progress" }).locator("strong")).toHaveText("2");
});

test("links Etsy and Amazon order numbers in the Orders Order Workspace header while keeping manual orders plain text", async ({ page }) => {
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  const ordersPayload = {
    orders: [
      {
        id: "order:4286644944",
        orderDate: "2026-12-17T15:30:00.000Z",
        shipByDate: "2026-12-17",
        orderNumber: "4286644944",
        buyerName: "Megan Spencer",
        status: "open",
        isInActiveBatch: false,
        items: [
          {
            id: "item-etsy-1",
            orderNumber: "4286644944",
            listingTitle: "Custom Badge Reel",
            status: "open",
            isInActiveBatch: false,
            source: { marketplace: "etsy", orderNumber: "4286644944", colorName: "Pink", quantity: "1" },
            design: { text: "Megan", lines: [{ lineIndex: 0, text: "Megan", fontId: "candlepin" }] },
          },
        ],
      },
      {
        id: "order:113-1234567-7654321",
        orderDate: "2026-12-17T16:00:00.000Z",
        shipByDate: "2026-12-18",
        orderNumber: "113-1234567-7654321",
        buyerName: "Jordan Lee",
        status: "open",
        isInActiveBatch: false,
        items: [
          {
            id: "item-amz-1",
            orderNumber: "113-1234567-7654321",
            listingTitle: "Amazon Badge Reel",
            status: "open",
            isInActiveBatch: false,
            source: { marketplace: "amazon", orderNumber: "113-1234567-7654321", colorName: "White", quantity: "1" },
            design: { text: "Jordan", lines: [{ lineIndex: 0, text: "Jordan", fontId: "skywalk" }] },
          },
        ],
      },
      {
        id: "item:manual-1",
        orderNumber: "",
        buyerName: "Manual Customer",
        status: "open",
        isInActiveBatch: false,
        items: [
          {
            id: "manual-1",
            listingTitle: "Manual Design",
            status: "open",
            isInActiveBatch: false,
            source: {},
            design: { text: "Custom Name", lines: [{ lineIndex: 0, text: "Custom Name", fontId: "candlepin" }] },
          },
        ],
      },
    ],
  };
  await installOrdersWorkspaceRoutes(page, { ordersPayload });

  await gotoAfterBatchLoads(page);
  const workspace = page.locator("#databaseOrdersWorkspace");
  const titleHeading = workspace.locator(".database-order-items-panel .editor-header h2");

  // Etsy order selected by default
  await expect(titleHeading).toHaveText("Order 4286644944");
  const etsyLink = titleHeading.locator("a.marketplace-order-link");
  await expect(etsyLink).toHaveText("4286644944");
  await expect(etsyLink).toHaveAttribute(
    "href",
    "https://www.etsy.com/your/orders/sold?ref=seller-platform-mcnav&order_id=4286644944",
  );
  await expect(etsyLink).toHaveAttribute("target", "_blank");
  await expect(etsyLink).toHaveAttribute("rel", "noopener noreferrer");
  await expect(etsyLink).toHaveAttribute("title", "Open order 4286644944 on Etsy");

  // Select Amazon order
  await workspace.getByRole("button", { name: /Order 113-1234567-7654321/ }).click();
  await expect(titleHeading).toHaveText("Order 113-1234567-7654321");
  const amazonLink = titleHeading.locator("a.marketplace-order-link");
  await expect(amazonLink).toHaveText("113-1234567-7654321");
  await expect(amazonLink).toHaveAttribute(
    "href",
    "https://sellercentral.amazon.com/orders-v3/order/113-1234567-7654321",
  );
  await expect(amazonLink).toHaveAttribute("target", "_blank");
  await expect(amazonLink).toHaveAttribute("rel", "noopener noreferrer");
  await expect(amazonLink).toHaveAttribute("title", "Open order 113-1234567-7654321 on Amazon");

  // Select manual order (no marketplace link)
  await workspace.getByRole("button", { name: /Manual Order: Custom Name/ }).click();
  await expect(titleHeading).toHaveText("Manual Order: Custom Name");
  await expect(titleHeading.locator("a.marketplace-order-link")).toHaveCount(0);
});

test("refreshes all workspace data from the Acrylic Batch header button with confirmation for unsaved edits and error recovery", async ({ page }) => {
  const ordersPayload = buildOrdersPayload();
  const acrylicBatchItems = [buildAdaProductionBatchOrderItem()];
  let acrylicGetCount = 0;
  let ordersCompactGetCount = 0;
  let holdNextAcrylicGet = false;
  let failNextAcrylicGet = false;
  let releasePendingRefresh = null;

  await installSupabaseSession(page);
  await page.route("**/api/batch-session", (route) => route.fulfill({
    json: {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1", name: "Thankful For You" },
      batch: { id: "batch-1", workspaceId: "workspace-1" },
    },
  }));
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    acrylicGetCount += 1;
    if (holdNextAcrylicGet) {
      holdNextAcrylicGet = false;
      await new Promise((resolve) => {
        releasePendingRefresh = resolve;
      });
    }
    if (failNextAcrylicGet) {
      failNextAcrylicGet = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Unable to load acrylic batch from Supabase." }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: acrylicBatchItems[0]?.id || null,
        orderItems: [...acrylicBatchItems],
      }),
    });
  });
  await installOrdersWorkspaceRoutes(page, {
    ordersPayload,
    onGet: (request) => {
      const url = new URL(request.url());
      if (url.searchParams.get("view") === "compact") ordersCompactGetCount += 1;
    },
  });

  await gotoAfterBatchLoads(page);
  await page.getByRole("button", { name: "Acrylic Batch", exact: true }).click();

  const acrylicWorkspace = page.locator("#ordersWorkspace");
  const headingGroup = acrylicWorkspace.locator(".database-orders-heading-group");
  const refreshButton = acrylicWorkspace.locator("#refreshAcrylicBatchButton");

  await expect(headingGroup.locator(":scope > *")).toHaveCount(2);
  await expect(headingGroup.locator(":scope > *").nth(0)).toHaveText("Acrylic Batch");
  await expect(headingGroup.locator(":scope > *").nth(1)).toHaveAttribute("id", "refreshAcrylicBatchButton");
  await expect(refreshButton).toBeEnabled();
  await expect(acrylicWorkspace.locator("#orderList .order-row")).toHaveCount(1);

  // Add a second item in the backend to simulate moving from another computer.
  acrylicBatchItems.push({
    ...buildAdaProductionBatchOrderItem(),
    id: "item-2",
    text: "Grace\nHopper",
    source: {
      marketplace: "etsy",
      orderNumber: "1002",
      buyerName: "Grace Hopper",
      listingId: "listing-2",
      listingTitle: "Name badge reel",
      colorName: "Teal",
      quantity: "1",
    },
  });
  ordersPayload.orders.push({
    id: "order:1004",
    orderNumber: "1004",
    buyerName: "Margaret Hamilton",
    status: "open",
    isInActiveBatch: false,
    items: [
      {
        id: "item-1004",
        orderNumber: "1004",
        listingTitle: "Apollo Reel",
        status: "open",
        isInActiveBatch: false,
        design: { text: "Margaret", lines: [{ lineIndex: 0, text: "Margaret", fontId: "candlepin" }] },
      },
    ],
  });

  const ordersGetsBefore = ordersCompactGetCount;
  const acrylicGetsBefore = acrylicGetCount;
  holdNextAcrylicGet = true;
  try {
    await refreshButton.click();
    await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
    await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "progress");
    await expect(page.locator("#pasteSummaryTitle")).toHaveText("Refreshing Data");
    await expect(refreshButton).toBeDisabled();
    await expect(refreshButton).toHaveAttribute("aria-busy", "true");
    await expect.poll(() => Boolean(releasePendingRefresh)).toBe(true);
    await refreshButton.evaluate((el) => el.click());
    expect(acrylicGetCount).toBe(acrylicGetsBefore + 1);
  } finally {
    releasePendingRefresh?.();
  }

  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(refreshButton).toBeEnabled();
  await expect(refreshButton).toHaveAttribute("aria-busy", "false");
  await expect(refreshButton).toBeFocused();
  await expect(acrylicWorkspace.locator("#orderList .order-row")).toHaveCount(2);
  expect(ordersCompactGetCount).toBeGreaterThan(ordersGetsBefore);
  await expect(page.locator("#databaseOrdersWorkspace .database-order-row")).toHaveCount(3);

  // Failure + focus restoration + recovery
  failNextAcrylicGet = true;
  await refreshButton.click();
  await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
  await expect(page.locator("#pasteSummaryDialog .batch-summary-card")).toHaveAttribute("data-operation-state", "error");
  await expect(page.locator("#pasteSummaryDescription")).toContainText("Unable to load acrylic batch from Supabase.");
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(refreshButton).toBeFocused();
  await expect(acrylicWorkspace.locator("#orderList .order-row")).toHaveCount(2);

  await refreshButton.click();
  await expect(page.locator("#pasteSummaryDialog")).toBeHidden();
  await expect(refreshButton).toBeFocused();
});

test("uses a compact top bar and slide-out navigation drawer on mobile viewports without clipping", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.localStorage.setItem("thankfulforyou.workspaceNavCollapsed", "true");
  });
  await installSupabaseSession(page);
  await installProductionBatchRoutes(page);
  await installOrdersWorkspaceRoutes(page);

  await gotoAfterBatchLoads(page);

  const appShell = page.locator(".app-shell");
  const mobileBar = page.locator("#mobileNavBar");
  const mobileToggle = page.locator("#mobileNavToggleButton");
  const mobileClose = page.locator("#mobileNavCloseButton");
  const mobileBackdrop = page.locator("#mobileNavBackdrop");
  const currentLabel = page.locator("#mobileNavCurrentLabel");
  const drawer = page.locator("#workspaceNav");

  // Closed by default: compact sticky bar visible, desktop collapse toggle hidden, no horizontal overflow.
  await expect(mobileBar).toBeVisible();
  const barBox = await mobileBar.boundingBox();
  expect(barBox.height).toBeLessThanOrEqual(64);
  await expect(currentLabel).toHaveText("Orders");
  await expect(appShell).toHaveAttribute("data-mobile-nav-open", "false");
  await expect(mobileToggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#navCollapseButton")).toBeHidden();
  await expect(drawer).toBeHidden();
  await expect(mobileBackdrop).toBeHidden();

  // Open drawer: full labels and section headings show cleanly inside the drawer even with desktop navCollapsed saved.
  await mobileToggle.click();
  await expect(appShell).toHaveAttribute("data-mobile-nav-open", "true");
  await expect(mobileToggle).toHaveAttribute("aria-expanded", "true");
  await expect(drawer).toBeVisible();
  await expect(mobileBackdrop).toBeVisible();
  await expect(mobileClose).toBeFocused();
  await expect(drawer.locator("#navAcrylicHeading")).toBeVisible();
  await expect(drawer.locator("#navPrintedHeading")).toBeVisible();
  await expect(drawer.locator("#navAmazonAdsHeading")).toBeVisible();

  // Verify the drawer slides fully onscreen and every visible nav item fits within the drawer width without clipping.
  await expect.poll(async () => (await drawer.boundingBox())?.x ?? -1).toBeGreaterThanOrEqual(0);
  const drawerBox = await drawer.boundingBox();
  expect(drawerBox.x + drawerBox.width).toBeLessThanOrEqual(390);
  const clippedCount = await drawer.locator(".workspace-nav-item:not([hidden])").evaluateAll((items) => {
    const navRect = document.querySelector("#workspaceNav").getBoundingClientRect();
    return items.filter((item) => item.getBoundingClientRect().right > navRect.right + 1).length;
  });
  expect(clippedCount).toBe(0);

  // Escape closes drawer and restores focus to toggle button.
  await page.keyboard.press("Escape");
  await expect(appShell).toHaveAttribute("data-mobile-nav-open", "false");
  await expect(drawer).toBeHidden();
  await expect(mobileToggle).toBeFocused();

  // Backdrop tap closes drawer and restores focus to toggle button.
  await mobileToggle.click();
  await expect(mobileBackdrop).toBeVisible();
  await mobileBackdrop.click({ position: { x: 360, y: 400 } });
  await expect(appShell).toHaveAttribute("data-mobile-nav-open", "false");
  await expect(mobileToggle).toBeFocused();

  // Selecting a workspace switches page, updates top bar title, and closes drawer automatically.
  await mobileToggle.click();
  await drawer.getByRole("button", { name: "Acrylic Batch", exact: true }).click();
  await expect(appShell).toHaveAttribute("data-workspace", "orders");
  await expect(appShell).toHaveAttribute("data-mobile-nav-open", "false");
  await expect(drawer).toBeHidden();
  await expect(currentLabel).toHaveText("Acrylic Batch");

  // Desktop viewport hides the mobile bar and shows the regular sidebar.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(mobileBar).toBeHidden();
  await expect(drawer).toBeVisible();
  await expect(page.locator("#navCollapseButton")).toBeVisible();
});
