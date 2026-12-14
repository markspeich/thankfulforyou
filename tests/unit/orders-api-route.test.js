import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const addOrderGroupsToProductionBatchMock = vi.fn();
const addOrderItemsToProductionBatchMock = vi.fn();
const importWorkspaceOrderItemsMock = vi.fn();
const getWorkspaceOrderDetailMock = vi.fn();
const listWorkspaceOrderSummariesMock = vi.fn();
const listWorkspaceOrdersMock = vi.fn();
const updateOrderGroupStatusMock = vi.fn();
const updateOrderGroupsStatusMock = vi.fn();
const updateOrderItemStatusMock = vi.fn();
const resolveProductionBatchAuthMock = vi.fn();
const autoTagProductionBatchAdditionsMock = vi.fn();
const autoTagProductionBatchRemovalsMock = vi.fn();

vi.mock("../../api/_lib/production-batch-auto-tag.js", () => ({
  autoTagProductionBatchAdditions: autoTagProductionBatchAdditionsMock,
  autoTagProductionBatchRemovals: autoTagProductionBatchRemovalsMock,
}));

vi.mock("../../api/_lib/orders-store.js", () => ({
  addOrderGroupsToProductionBatch: addOrderGroupsToProductionBatchMock,
  addOrderItemsToProductionBatch: addOrderItemsToProductionBatchMock,
  importWorkspaceOrderItems: importWorkspaceOrderItemsMock,
  getWorkspaceOrderDetail: getWorkspaceOrderDetailMock,
  listWorkspaceOrderSummaries: listWorkspaceOrderSummariesMock,
  listWorkspaceOrders: listWorkspaceOrdersMock,
  updateOrderGroupStatus: updateOrderGroupStatusMock,
  updateOrderGroupsStatus: updateOrderGroupsStatusMock,
  updateOrderItemStatus: updateOrderItemStatusMock,
}));

vi.mock("../../api/_lib/listing-production-methods.js", () => ({
  listListingProductionMethods: async () => [],
  setListingProductionMethod: vi.fn(),
  setOrderItemKeychainName: vi.fn(),
}));

vi.mock("../../api/_lib/production-tags.js", () => ({
  refreshOrderProductionTags: vi.fn(),
}));

vi.mock("../../api/_lib/production-batch-auth.js", () => ({
  resolveProductionBatchAuth: resolveProductionBatchAuthMock,
}));

function createResponseRecorder() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function encodeCursor(cursor) {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

beforeEach(() => {
  vi.resetModules();
  addOrderGroupsToProductionBatchMock.mockReset();
  addOrderItemsToProductionBatchMock.mockReset();
  importWorkspaceOrderItemsMock.mockReset();
  getWorkspaceOrderDetailMock.mockReset();
  listWorkspaceOrderSummariesMock.mockReset();
  listWorkspaceOrdersMock.mockReset();
  updateOrderGroupStatusMock.mockReset();
  updateOrderGroupsStatusMock.mockReset();
  updateOrderItemStatusMock.mockReset();
  resolveProductionBatchAuthMock.mockReset();
  autoTagProductionBatchAdditionsMock.mockReset();
  autoTagProductionBatchRemovalsMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("orders api route", () => {
  it.each(["skipOrderItem", "skipOrder", "skipOrders"])("syncs tags after successful %s", async action => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    const tagging = { status: "warning", taggedOrders: 0, removedTags: 0, unmatchedOrders: [], failures: [] };
    autoTagProductionBatchRemovalsMock.mockResolvedValue(tagging);
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();
    await handler({ method: "POST", body: { action, batchId: "batch-1", orderItemId: "item-1", orderId: "order:100", orderIds: ["order:100"] } }, response);
    expect(response.statusCode).toBe(200);
    expect(response.body.shipStationTagging).toEqual(tagging);
    expect(autoTagProductionBatchRemovalsMock).toHaveBeenCalledExactlyOnceWith({ batchId: "batch-1", workspaceId: "workspace-1" });
  });
  it.each(["addOrderItemToProductionBatch", "addOrdersToProductionBatch", "importClipboardItems"])("automatically tags saved additions from %s", async action => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    addOrderItemsToProductionBatchMock.mockResolvedValue({ addedOrderItemIds: ["item-1"] });
    addOrderGroupsToProductionBatchMock.mockResolvedValue({ addedOrderItemIds: ["item-1"] });
    importWorkspaceOrderItemsMock.mockResolvedValue({ addedToBatchCount: 1, importedCount: 1, orders: [] });
    const tagging = { status: "warning", tagName: "Current Production Batch", taggedOrders: 0, unmatchedOrders: ["100"], failures: [] };
    autoTagProductionBatchAdditionsMock.mockResolvedValue(tagging);
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();
    await handler({ method: "POST", body: { action, batchId: "batch-1", orderItemId: "item-1", orderIds: ["order:100"], target: "productionBatch", items: [{ id: "item-1", text: "Ada", source: { orderNumber: "100" } }] } }, response);
    expect(autoTagProductionBatchAdditionsMock).toHaveBeenCalledExactlyOnceWith({ batchId: "batch-1", workspaceId: "workspace-1" });
    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({ addedOrderItemCount: 1, shipStationTagging: tagging });
  });
  it.each(["orders-import", "no-op", "failed-add"])("does not auto-tag %s", async kind => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    importWorkspaceOrderItemsMock.mockResolvedValue({ importedCount: 1, orders: [], addedToBatchCount: 1 });
    addOrderItemsToProductionBatchMock.mockResolvedValue({ addedOrderItemIds: [] });
    if (kind === "failed-add") addOrderItemsToProductionBatchMock.mockRejectedValue(Object.assign(new Error("Failed"), { expose: true, statusCode: 409 }));
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();
    await handler({ method: "POST", body: { action: kind === "orders-import" ? "importClipboardItems" : "addOrderItemToProductionBatch", target: "orders", batchId: "batch-1", orderItemId: "item-1", items: [] } }, response);
    expect(autoTagProductionBatchAdditionsMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(kind === "failed-add" ? 409 : 200);
  });
  it("passes validated compact pagination parameters to the summaries store", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    listWorkspaceOrderSummariesMock.mockResolvedValue({
      orders: [{ id: "order:1001", items: [{ id: "item-1", designText: "Ada\nRN" }] }],
      nextCursorValues: null,
      hasMore: false,
    });
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "GET",
      headers: { authorization: "Bearer token-1" },
      query: {
        view: "compact",
        batchId: " batch-1 ",
        status: " all ",
        batch: " notInBatch ",
        type: " needsTag ",
        search: " 4118855809 ",
        limit: "50",
        sort: "buyerName",
        direction: "desc",
        shipByFrom: "2026-08-12",
        shipByTo: "2026-08-14",
        cursor: encodeCursor({ version: 1, sortKey: "0:grace hopper", groupId: "order:1001" }),
      },
    }, response);

    expect(listWorkspaceOrderSummariesMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "all",
      batchFilter: "notInBatch",
      typeFilter: "needsTag",
      searchTerm: "4118855809",
      limit: 50,
      sortField: "buyerName",
      sortDirection: "desc",
      shipByFrom: "2026-08-12",
      shipByTo: "2026-08-14",
      cursor: { version: 1, sortKey: "0:grace hopper", groupId: "order:1001" },
    });
    expect(listWorkspaceOrdersMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    expect(response.body.orders[0].items[0]).toEqual({ id: "item-1", designText: "Ada\nRN" });
    expect(response.body.nextCursor).toBeNull();
  });

  it("rejects an unknown compact type filter", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({ method: "GET", headers: {}, query: { view: "compact", type: "resin" } }, response);

    expect(response.statusCode).toBe(400);
    expect(listWorkspaceOrderSummariesMock).not.toHaveBeenCalled();
  });

  it("uses compact pagination defaults", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    listWorkspaceOrderSummariesMock.mockResolvedValue({ orders: [], nextCursorValues: null, hasMore: false });
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({ method: "GET", headers: {}, query: { view: "compact" } }, response);

    expect(listWorkspaceOrderSummariesMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: null,
      statusFilter: "open",
      batchFilter: "all",
      typeFilter: "all",
      searchTerm: "",
      limit: 50,
      sortField: "shipByDate",
      sortDirection: "asc",
      shipByFrom: null,
      shipByTo: null,
      cursor: null,
    });
    expect(response.body).toEqual({ orders: [], nextCursor: null, hasMore: false, listingMethods: [] });
  });

  it("serializes a store cursor without exposing its values", async () => {
    const cursorValues = {
      version: 1,
      sortKey: "0:20260724",
      groupId: "order:1050",
    };
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    listWorkspaceOrderSummariesMock
      .mockResolvedValueOnce({
        orders: Array.from({ length: 50 }, (_, index) => ({ id: `order:${index + 1001}` })),
        nextCursorValues: cursorValues,
        hasMore: true,
      })
      .mockResolvedValueOnce({ orders: [], nextCursorValues: null, hasMore: false });
    const { default: handler } = await import("../../api/orders.js");
    const firstResponse = createResponseRecorder();

    await handler({ method: "GET", headers: {}, query: { view: "compact" } }, firstResponse);

    expect(firstResponse.statusCode).toBe(200);
    expect(firstResponse.body.orders).toHaveLength(50);
    expect(firstResponse.body).not.toHaveProperty("nextCursorValues");
    expect(firstResponse.body.nextCursor).toEqual(expect.any(String));
    expect(firstResponse.body.nextCursor).not.toContain(cursorValues.sortKey);
    expect(firstResponse.body.nextCursor).not.toContain(cursorValues.groupId);
    expect(firstResponse.body.hasMore).toBe(true);

    const secondResponse = createResponseRecorder();
    await handler({
      method: "GET",
      headers: {},
      query: { view: "compact", cursor: firstResponse.body.nextCursor },
    }, secondResponse);

    expect(listWorkspaceOrderSummariesMock).toHaveBeenLastCalledWith(expect.objectContaining({
      cursor: cursorValues,
    }));
    expect(secondResponse.body).toEqual({ orders: [], nextCursor: null, hasMore: false });
  });

  it.each([
    ["a malformed cursor", { cursor: "not-base64url" }],
    ["a cursor with unexpected fields", { cursor: encodeCursor({ version: 1, sortKey: "2026-08-05", groupId: "order:1001", extra: true }) }],
    ["a cursor with a type-valid but out-of-range sort key", { cursor: encodeCursor({ version: 1, sortKey: "20261305000000000000:3:0000000000000000000000000000000000000000000000000000000000001001", groupId: "order:1001" }) }],
    ["limit zero", { limit: "0" }],
    ["a limit above 50", { limit: "51" }],
    ["an unknown status", { status: "pending" }],
    ["an unknown batch filter", { batch: "archived" }],
    ["an unknown sort field", { sort: "updatedAt" }],
    ["an unknown sort direction", { direction: "sideways" }],
    ["a repeated cursor", { cursor: ["cursor-1", "cursor-2"] }],
    ["a repeated limit", { limit: ["25", "50"] }],
    ["a repeated status", { status: ["open", "all"] }],
    ["a repeated batch filter", { batch: ["all", "notInBatch"] }],
  ])("rejects compact requests with %s before loading the store", async (_label, invalidQuery) => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({ method: "GET", headers: {}, query: { view: "compact", ...invalidQuery } }, response);

    expect(response.statusCode).toBe(400);
    expect(listWorkspaceOrderSummariesMock).not.toHaveBeenCalled();
  });

  it("returns one complete order through the additive detail contract", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    getWorkspaceOrderDetailMock.mockResolvedValue({
      order: { id: "order:1001", items: [{ id: "item-1", design: { lines: [{ text: "Ada" }] } }] },
    });
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "GET",
      headers: { authorization: "Bearer token-1" },
      query: { view: "detail", orderId: " order:1001 ", batchId: "batch-1" },
    }, response);

    expect(getWorkspaceOrderDetailMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      orderId: "order:1001",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.order.items[0].design.lines).toEqual([{ text: "Ada" }]);
  });

  it("returns 404 when the requested detail order does not exist", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    getWorkspaceOrderDetailMock.mockResolvedValue({ order: null });
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({ method: "GET", headers: {}, query: { view: "detail", orderId: "item:missing" } }, response);

    expect(response.statusCode).toBe(404);
    expect(response.body).toEqual({ error: "Order not found." });
  });

  it("returns workspace orders for an authenticated GET request", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{ id: "order:1001", items: [{ id: "item-1" }] }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "GET",
      headers: { authorization: "Bearer token-1" },
      query: { batchId: " batch-1 " },
    }, response);

    expect(resolveProductionBatchAuthMock).toHaveBeenCalledWith(expect.objectContaining({
      method: "GET",
      headers: { authorization: "Bearer token-1" },
      query: { batchId: " batch-1 " },
    }));
    expect(listWorkspaceOrdersMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "open",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      orders: [{ id: "order:1001", items: [{ id: "item-1" }] }],
    });
  });

  it("loads skipped workspace orders when requested", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{ id: "order:1003", status: "skipped", items: [{ id: "item-3", status: "skipped" }] }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "GET",
      headers: { authorization: "Bearer token-1" },
      query: { batchId: "batch-1", status: "skipped" },
    }, response);

    expect(listWorkspaceOrdersMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "skipped",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.orders[0]).toMatchObject({ status: "skipped" });
  });

  it("imports clipboard items to workspace orders and returns counts with refreshed orders", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    importWorkspaceOrderItemsMock.mockResolvedValue({
      orders: [{ id: "order:1001", items: [{ id: "item-1" }] }],
      importedOrderItemIds: ["item-1"],
    });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{ id: "order:1001", items: [{ id: "item-1" }] }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();
    const items = [{ id: "item-1", text: "Mark" }];

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "importClipboardItems",
        target: " orders ",
        items,
      },
    }, response);

    expect(importWorkspaceOrderItemsMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      items,
      target: "orders",
      batchId: null,
    });
    expect(listWorkspaceOrdersMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      importedOrderItemCount: 1,
      addedOrderItemCount: 0,
      skippedOrderItemCount: 0,
      orders: [{ id: "order:1001", items: [{ id: "item-1" }] }],
    });
  });

  it("reports skipped duplicate clipboard items from import counts", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    importWorkspaceOrderItemsMock.mockResolvedValue({
      importedCount: 1,
      importedOrderItemIds: ["item-3"],
      addedToBatchCount: 0,
    });
    listWorkspaceOrdersMock.mockResolvedValue({ orders: [] });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "importClipboardItems",
        target: "orders",
        items: [
          { id: "item-1", text: "Duplicate" },
          { id: "item-2", text: "Duplicate" },
          { id: "item-3", text: "New" },
        ],
      },
    }, response);

    expect(response.body).toEqual({
      importedOrderItemCount: 1,
      addedOrderItemCount: 0,
      skippedOrderItemCount: 2,
      orders: [],
    });
  });

  it("uses batch id as membership context when importing clipboard items to workspace orders", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    importWorkspaceOrderItemsMock.mockResolvedValue({
      importedCount: 0,
      addedToBatchCount: 0,
    });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{ id: "order:1001", isInActiveBatch: true, items: [{ id: "item-1", isInActiveBatch: true }] }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();
    const items = [{ id: "item-1", text: "Mark" }];

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "importClipboardItems",
        target: "orders",
        batchId: " batch-1 ",
        items,
      },
    }, response);

    expect(importWorkspaceOrderItemsMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      items,
      target: "orders",
      batchId: "batch-1",
    });
    expect(listWorkspaceOrdersMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "open",
    });
    expect(response.body).toEqual({
      importedOrderItemCount: 0,
      addedOrderItemCount: 0,
      skippedOrderItemCount: 1,
      orders: [{ id: "order:1001", isInActiveBatch: true, items: [{ id: "item-1", isInActiveBatch: true }] }],
    });
  });

  it("passes complete status filters to the orders store", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{ id: "order:1002", items: [{ id: "item-2", status: "complete" }] }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "GET",
      headers: { authorization: "Bearer token-1" },
      query: { batchId: "batch-1", status: " complete " },
    }, response);

    expect(listWorkspaceOrdersMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "complete",
    });
    expect(response.statusCode).toBe(200);
  });

  it("returns the store's production batch add count when importing clipboard items to a batch", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    importWorkspaceOrderItemsMock.mockResolvedValue({
      importedCount: 3,
      addedToBatchCount: 1,
      orders: [{ id: "order:1001", isInActiveBatch: true, items: [{ id: "item-1" }] }],
    });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{ id: "order:1001", isInActiveBatch: true, items: [{ id: "item-1" }] }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();
    const items = [
      { id: "item-1", text: "Mark" },
      { id: "item-2", text: "Sam" },
      { id: "item-3", text: "Lee" },
    ];

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "importClipboardItems",
        target: "productionBatch",
        batchId: "batch-1",
        items,
      },
    }, response);

    expect(importWorkspaceOrderItemsMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      items,
      target: "productionBatch",
      batchId: "batch-1",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      importedOrderItemCount: 3,
      addedOrderItemCount: 1,
      skippedOrderItemCount: 0,
      orders: [{ id: "order:1001", isInActiveBatch: true, items: [{ id: "item-1" }] }],
    });
  });

  it("adds one order item to a production batch and returns a compact delta", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    addOrderItemsToProductionBatchMock.mockResolvedValue({
      addedOrderItemIds: ["item-1"],
    });
    listWorkspaceOrdersMock.mockResolvedValue({
      addedOrderItemIds: ["item-1"],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "addOrderItemToProductionBatch",
        batchId: " batch-1 ",
        orderItemId: " item-1 ",
        statusFilter: " complete ",
      },
    }, response);

    expect(addOrderItemsToProductionBatchMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      batchId: "batch-1",
      orderItemIds: ["item-1"],
    });
    expect(listWorkspaceOrdersMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      importedOrderItemCount: 0,
      addedOrderItemCount: 1,
      addedOrderItemIds: ["item-1"],
    });
  });

  it("adds grouped orders to a production batch and returns a compact delta", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    addOrderGroupsToProductionBatchMock.mockResolvedValue({
      addedOrderItemIds: ["item-1", "item-2"],
    });
    listWorkspaceOrdersMock.mockResolvedValue({
      addedOrderItemIds: ["item-1", "item-2"],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "addOrdersToProductionBatch",
        batchId: " batch-1 ",
        orderIds: [" order:1001 ", "", "order:1002"],
      },
    }, response);

    expect(addOrderGroupsToProductionBatchMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      batchId: "batch-1",
      orderIds: ["order:1001", "order:1002"],
    });
    expect(listWorkspaceOrdersMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      importedOrderItemCount: 0,
      addedOrderItemCount: 2,
      addedOrderItemIds: ["item-1", "item-2"],
    });
  });

  it("marks an order item skipped and returns refreshed skipped orders", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    updateOrderItemStatusMock.mockResolvedValue({ orderItemId: "item-1", status: "skipped" });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{ id: "order:1001", status: "skipped", items: [{ id: "item-1", status: "skipped" }] }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "skipOrderItem",
        batchId: " batch-1 ",
        orderItemId: " item-1 ",
      },
    }, response);

    expect(updateOrderItemStatusMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      orderItemId: "item-1",
      status: "skipped",
    });
    expect(listWorkspaceOrdersMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "skipped",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.orders[0]).toMatchObject({ status: "skipped" });
  });

  it("reopens a skipped order item and returns refreshed open orders", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    updateOrderItemStatusMock.mockResolvedValue({ orderItemId: "item-1", status: "open" });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{ id: "order:1001", status: "open", items: [{ id: "item-1", status: "open" }] }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "reopenOrderItem",
        batchId: "batch-1",
        orderItemId: "item-1",
      },
    }, response);

    expect(updateOrderItemStatusMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      orderItemId: "item-1",
      status: "open",
    });
    expect(listWorkspaceOrdersMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "open",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.orders[0]).toMatchObject({ status: "open" });
  });

  it("marks every item in an order skipped and returns refreshed skipped orders", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    updateOrderGroupStatusMock.mockResolvedValue({ orderItemIds: ["item-1", "item-2"], status: "skipped" });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{
        id: "order:1001",
        status: "skipped",
        items: [{ id: "item-1", status: "skipped" }, { id: "item-2", status: "skipped" }],
      }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "skipOrder",
        batchId: "batch-1",
        orderId: " order:1001 ",
      },
    }, response);

    expect(updateOrderGroupStatusMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      orderId: "order:1001",
      status: "skipped",
    });
    expect(listWorkspaceOrdersMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "skipped",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.orders[0]).toMatchObject({ status: "skipped" });
  });

  it("reopens every skipped item in an order and returns refreshed open orders", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    updateOrderGroupStatusMock.mockResolvedValue({ orderItemIds: ["item-1", "item-2"], status: "open" });
    listWorkspaceOrdersMock.mockResolvedValue({
      orders: [{
        id: "order:1001",
        status: "open",
        items: [{ id: "item-1", status: "open" }, { id: "item-2", status: "open" }],
      }],
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "reopenOrder",
        batchId: "batch-1",
        orderId: "order:1001",
      },
    }, response);

    expect(updateOrderGroupStatusMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      orderId: "order:1001",
      status: "open",
    });
    expect(listWorkspaceOrdersMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      activeBatchId: "batch-1",
      statusFilter: "open",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.orders[0]).toMatchObject({ status: "open" });
  });

  it("marks checked orders skipped and returns a compact mutation result", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });
    updateOrderGroupsStatusMock.mockResolvedValue({ orderItemIds: ["item-1", "item-2"], status: "skipped" });
    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "skipOrders",
        batchId: "batch-1",
        orderIds: [" order:1001 ", "", "order:1002"],
      },
    }, response);

    expect(updateOrderGroupsStatusMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      userId: "user-1",
      orderIds: ["order:1001", "order:1002"],
      status: "skipped",
    });
    expect(listWorkspaceOrdersMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      orderItemIds: ["item-1", "item-2"],
      status: "skipped",
    });
  });

  it("rejects unsupported POST actions", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: { action: "deleteEverything" },
    }, response);

    expect(addOrderGroupsToProductionBatchMock).not.toHaveBeenCalled();
    expect(addOrderItemsToProductionBatchMock).not.toHaveBeenCalled();
    expect(importWorkspaceOrderItemsMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({
      error: "Unsupported orders action.",
    });
  });

  it("returns 405 with allowed methods for unsupported methods", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "DELETE",
      headers: { authorization: "Bearer token-1" },
    }, response);

    expect(response.statusCode).toBe(405);
    expect(response.headers).toMatchObject({ Allow: "GET, POST" });
    expect(response.body).toEqual({
      error: "Method not allowed.",
    });
  });

  it("returns exposed auth errors without loading orders", async () => {
    resolveProductionBatchAuthMock.mockRejectedValue(Object.assign(new Error("Shared workspace access denied."), {
      statusCode: 403,
      expose: true,
    }));

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "GET",
      headers: { authorization: "Bearer token-1" },
    }, response);

    expect(listWorkspaceOrdersMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(403);
    expect(response.body).toEqual({
      error: "Shared workspace access denied.",
    });
  });

  it("rejects production batch imports without a batch id", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: {
        action: "importClipboardItems",
        target: "productionBatch",
        items: [{ id: "item-1", text: "Mark" }],
      },
    }, response);

    expect(importWorkspaceOrderItemsMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({
      error: "batchId is required when importing to a production batch.",
    });
  });

  it("returns 400 for malformed JSON request bodies", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: "{ not-json",
    }, response);

    expect(importWorkspaceOrderItemsMock).not.toHaveBeenCalled();
    expect(listWorkspaceOrdersMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({
      error: "Invalid JSON request body.",
    });
  });

  it("returns 400 for null JSON request bodies", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({
      userId: "user-1",
      workspaceId: "workspace-1",
    });

    const { default: handler } = await import("../../api/orders.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: "null",
    }, response);

    expect(importWorkspaceOrderItemsMock).not.toHaveBeenCalled();
    expect(listWorkspaceOrdersMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({
      error: "Request body must be a JSON object.",
    });
  });
});

