import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_BACKFILL_SINCE,
  SCHEDULED_SALES_SYNC_JOB_NAME,
  syncSalesMetricsForWorkspace,
} from "../../api/_lib/sales-sync-service.js";
import { createScheduledSalesSyncHandler } from "../../api/cron/sync-sales-metrics.js";

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    json(payload) { this.body = payload; },
  };
}

describe("Sales metrics sync service & cron handler", () => {
  it("syncs Etsy receipts and Amazon ShipStation orders in backfill mode, updates cursors, and records job run", async () => {
    const upserted = [];
    const acquireSalesSyncLock = vi.fn().mockResolvedValue(true);
    const releaseSalesSyncLock = vi.fn().mockResolvedValue(true);
    const updateSalesSyncCursors = vi.fn().mockResolvedValue(undefined);
    const recordBackgroundJobRun = vi.fn().mockResolvedValue({ id: "job-1" });
    let capturedEtsyFilters;
    let capturedAmazonFilters;
    const closeFinishedOrderItemsMock = vi.fn().mockResolvedValue({
      checkedOrders: 3, closedItems: 1, shippedOrders: ["1001"], canceledOrders: [], heldInBatchOrders: [],
    });

    const result = await syncSalesMetricsForWorkspace({
      workspaceId: "ws-1",
      mode: "backfill",
      since: DEFAULT_BACKFILL_SINCE,
      dependencies: {
        acquireSalesSyncLock,
        renewSalesSyncLock: vi.fn().mockResolvedValue(true),
        releaseSalesSyncLock,
        updateSalesSyncCursors,
        getSalesSyncState: vi.fn().mockResolvedValue(null),
        loadProductionMethodResolver: vi.fn().mockResolvedValue(() => "acrylic"),
        recordBackgroundJobRun,
        etsyStore: {
          getEtsyConnectionCredentials: vi.fn().mockResolvedValue({
            status: "connected",
            etsyShopId: "shop-1",
            accessToken: "token",
            refreshToken: "refresh",
            accessTokenExpiresAt: "2099-01-01T00:00:00.000Z",
          }),
        },
        createEtsyClient: () => ({
          async *iterateReceiptPages(params) {
            capturedEtsyFilters = params;
            yield {
              results: [{
                receipt_id: 1001,
                create_timestamp: 1768000000,
                is_paid: true,
                is_shipped: true,
                was_canceled: false,
                subtotal: { amount: 2000, divisor: 100 },
                transactions: [{ transaction_id: 501, listing_id: 77, title: "Badge Reel", quantity: 1, price: { amount: 2000, divisor: 100 } }],
              }],
            };
          },
        }),
        shipStationV1Client: {
          listActiveStores: vi.fn().mockResolvedValue([
            { storeId: "4461867", storeName: "Etsy Shop", marketplaceName: "Etsy" },
            { storeId: "5010932", storeName: "Amazon Store", marketplaceName: "Amazon" },
          ]),
          async *iterateOrders(params) {
            capturedAmazonFilters = params;
            yield {
              orderId: 9001,
              orderNumber: "111-2222222-3333333",
              orderStatus: "shipped",
              paymentDate: "2026-06-15T12:00:00.000Z",
              orderTotal: 19.95,
              shippingAmount: 0,
              taxAmount: 1.0,
              items: [{ orderItemId: 1, sku: "AMZ-1", name: "Amazon Reel", quantity: 1, unitPrice: 18.95 }],
            };
          },
        },
        closeFinishedOrderItems: closeFinishedOrderItemsMock,
        upsertSalesOrders: vi.fn(async ({ orders }) => {
          upserted.push(...orders);
          return { ordersUpserted: orders.length, itemsUpserted: orders.reduce((s, o) => s + o.items.length, 0) };
        }),
      },
      clock: () => new Date("2026-12-16T23:00:00.000Z"),
    });

    expect(capturedEtsyFilters.min_created).toBe(Math.floor(Date.parse("2026-01-01T00:00:00.000Z") / 1000));
    expect(capturedAmazonFilters).toMatchObject({
      storeId: "5010932",
      orderDateStart: "2026-01-01 00:00:00",
    });
    expect(upserted).toHaveLength(2);
    expect(result.status).toBe("completed");
    expect(result.etsy).toMatchObject({ status: "completed", ordersUpserted: 1, itemsUpserted: 1 });
    expect(result.amazon).toMatchObject({ status: "completed", storeIds: ["5010932"], ordersUpserted: 1, itemsUpserted: 1 });
    expect(updateSalesSyncCursors).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: "ws-1",
      backfillCompletedThrough: "2026-12-16T23:00:00.000Z",
    }));
    expect(closeFinishedOrderItemsMock).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "ws-1" }));
    expect(result.closeFinishedItems).toMatchObject({ status: "completed", closedItems: 1, shippedOrders: ["1001"] });
    expect(releaseSalesSyncLock).toHaveBeenCalledTimes(1);
    expect(recordBackgroundJobRun).toHaveBeenCalledWith(expect.objectContaining({
      jobName: SCHEDULED_SALES_SYNC_JOB_NAME,
      status: "completed",
    }));
  });

  it("skips cleanly when another sales sync holds the lock", async () => {
    const result = await syncSalesMetricsForWorkspace({
      workspaceId: "ws-1",
      dependencies: {
        acquireSalesSyncLock: vi.fn().mockResolvedValue(false),
      },
    });
    expect(result.status).toBe("skipped");
    expect(result.reason).toBe("sync_in_progress");
  });

  it("validates CRON_SECRET and query params on /api/cron/sync-sales-metrics", async () => {
    const syncWorkspace = vi.fn().mockResolvedValue({ workspaceId: "ws-1", status: "completed" });
    const handler = createScheduledSalesSyncHandler({
      env: { CRON_SECRET: "secret-abc-123456" },
      listWorkspaces: vi.fn().mockResolvedValue([{ id: "ws-1" }]),
      syncWorkspace,
    });

    const badAuth = createResponse();
    await handler({ method: "GET", headers: { authorization: "Bearer wrong" }, query: {} }, badAuth);
    expect(badAuth.statusCode).toBe(401);

    const badMode = createResponse();
    await handler({ method: "GET", headers: { authorization: "Bearer secret-abc-123456" }, query: { mode: "bad" } }, badMode);
    expect(badMode.statusCode).toBe(400);

    const ok = createResponse();
    await handler({
      method: "POST",
      headers: { authorization: "Bearer secret-abc-123456" },
      query: { mode: "backfill", since: "2026-01-01" },
    }, ok);
    expect(ok.statusCode).toBe(200);
    expect(syncWorkspace).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: "ws-1",
      mode: "backfill",
      since: "2026-01-01T00:00:00.000Z",
    }));
  });
});
