import { describe, expect, it, vi } from "vitest";
import {
  aggregateDashboardMetrics,
  aggregateOpenQueue,
  computeDashboardWindows,
} from "../../api/_lib/dashboard-metrics.js";
import { createDashboardMetricsHandler } from "../../api/dashboard-metrics.js";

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

describe("Dashboard metrics aggregation & API", () => {
  it("computes Item Subtotal KPIs, prior-period deltas, channel mix, production lines, top products, and refunds", () => {
    const now = new Date("2026-12-16T18:00:00.000Z");
    const windows = computeDashboardWindows({ range: "7d", now, timeZone: "America/Chicago" });

    const currentOrders = [
      {
        id: "o1",
        marketplace: "etsy",
        order_date: "2026-12-15T16:00:00.000Z",
        status: "shipped",
        subtotal_cents: 3000,
        shipping_cents: 500,
        discount_cents: 0,
        tax_cents: 250,
        grand_total_cents: 3750,
        refunded_cents: 0,
        item_count: 1,
        unit_count: 2,
      },
      {
        id: "o2",
        marketplace: "amazon",
        order_date: "2026-12-16T15:00:00.000Z",
        status: "paid",
        subtotal_cents: 2000,
        shipping_cents: 0,
        discount_cents: 200,
        tax_cents: 160,
        grand_total_cents: 2160,
        refunded_cents: 0,
        item_count: 1,
        unit_count: 1,
      },
      {
        id: "o3",
        marketplace: "etsy",
        order_date: "2026-12-14T15:00:00.000Z",
        status: "canceled",
        subtotal_cents: 1800,
        shipping_cents: 400,
        discount_cents: 0,
        tax_cents: 0,
        grand_total_cents: 2200,
        refunded_cents: 1800,
        item_count: 1,
        unit_count: 1,
      },
    ];

    const previousOrders = [
      {
        id: "p1",
        marketplace: "etsy",
        order_date: "2026-12-08T16:00:00.000Z",
        status: "shipped",
        subtotal_cents: 2500,
        shipping_cents: 500,
        discount_cents: 0,
        tax_cents: 200,
        grand_total_cents: 3200,
        refunded_cents: 0,
        item_count: 1,
        unit_count: 2,
      },
    ];

    const currentItems = [
      {
        sales_order_id: "o1",
        marketplace: "etsy",
        listing_id: "123",
        sku: "ACRYLIC-1",
        listing_key: "sku:ACRYLIC-1",
        title: "Custom Acrylic Reel",
        production_method: "acrylic",
        quantity: 2,
        unit_price_cents: 1500,
        line_total_cents: 3000,
      },
      {
        sales_order_id: "o2",
        marketplace: "amazon",
        listing_id: "456",
        sku: "PRINT-1",
        listing_key: "sku:PRINT-1",
        title: "3D Nurse Reel",
        production_method: "printed",
        quantity: 1,
        unit_price_cents: 2200,
        line_total_cents: 2200,
      },
    ];

    const openQueue = aggregateOpenQueue({
      openOrderItems: [
        { id: "i1", order_number: "9001", quantity: 2, ship_by_date: "2026-12-15", production_tags: ["Laser Cut Acrylic"] },
        { id: "i2", order_number: "9002", quantity: 1, ship_by_date: "2026-12-16", production_tags: ["3d Printed"] },
        { id: "i3", order_number: "9003", quantity: 1, ship_by_date: "2026-12-17", production_tags: [] },
        { id: "i4", order_number: "9004", quantity: 1, ship_by_date: "2026-12-18", production_tags: ["3d Printed"] },
        { id: "i5", order_number: "9005", quantity: 1, ship_by_date: "2026-12-19", production_tags: ["3d Printed"] },
        { id: "i6", order_number: "9006", quantity: 1, ship_by_date: "2026-12-20", production_tags: ["3d Printed", "Laser Cut Acrylic"] },
        // Hand-added batch items have no order number and are left out.
        { id: "m1", order_number: null, quantity: 1, ship_by_date: null, production_tags: null },
        { id: "m2", order_number: "  ", quantity: 2, ship_by_date: null, production_tags: null },
      ],
      listingMethods: new Map(),
      todayKey: windows.localTodayKey,
      tomorrowKey: windows.localTomorrowKey,
    });

    const metrics = aggregateDashboardMetrics({
      windows,
      channel: "all",
      currentOrders,
      previousOrders,
      currentItems,
      openQueue,
    });

    // Item subtotal excludes shipping/tax and excludes canceled order o3.
    expect(metrics.revenueDefinition).toBe("item_subtotal");
    expect(metrics.kpis.revenueCents).toBe(5000);
    expect(metrics.kpis.orders).toBe(2);
    expect(metrics.kpis.units).toBe(3);
    expect(metrics.kpis.aovCents).toBe(2500);
    expect(metrics.kpis.deltas.revenuePct).toBe(100);
    expect(metrics.refunds).toEqual({ count: 1, amountCents: 1800, ratePct: 33.3 });
    expect(metrics.channels.etsy.revenueCents).toBe(3000);
    expect(metrics.channels.amazon.revenueCents).toBe(2000);
    expect(metrics.productionLines.acrylic).toEqual({ revenueCents: 3000, units: 2 });
    expect(metrics.productionLines.printed).toEqual({ revenueCents: 2000, units: 1 });
    expect(metrics.topProducts[0]).toMatchObject({ title: "Custom Acrylic Reel", revenueCents: 3000, units: 2 });
    expect(metrics.queue).toEqual({
      openOrders: 6,
      openUnits: 7,
      acrylicOrders: 1,
      printedOrders: 3,
      needsTagOrders: 1,
      shipBy: {
        overdue: 1,
        dueToday: 1,
        dueTomorrow: 1,
        later: 1,
        unscheduled: 0,
        upcomingDays: [
          { date: "2026-12-18", count: 1 },
          { date: "2026-12-19", count: 1 },
        ],
      },
      shipByItems: {
        overdue: 2,
        dueToday: 1,
        dueTomorrow: 1,
        later: 1,
        unscheduled: 0,
        upcomingDays: [
          { date: "2026-12-18", count: 1 },
          { date: "2026-12-19", count: 1 },
        ],
      },
    });
  });

  it("validates HTTP method, range, channel, and auth in /api/dashboard-metrics", async () => {
    const loadMetrics = vi.fn().mockResolvedValue({ range: "30d", channel: "etsy", kpis: { revenueCents: 1000 } });
    const handler = createDashboardMetricsHandler({
      resolveAuth: vi.fn().mockResolvedValue({ workspaceId: "ws-1", userId: "u-1" }),
      loadMetrics,
    });

    const badMethod = createResponse();
    await handler({ method: "POST", query: {} }, badMethod);
    expect(badMethod.statusCode).toBe(405);

    const badRange = createResponse();
    await handler({ method: "GET", query: { range: "999d" } }, badRange);
    expect(badRange.statusCode).toBe(400);

    const ok = createResponse();
    await handler({ method: "GET", query: { range: "30d", channel: "etsy" } }, ok);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["Cache-Control"]).toBe("no-store");
    expect(loadMetrics).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: "ws-1",
      range: "30d",
      channel: "etsy",
    }));

    const customOk = createResponse();
    await handler({
      method: "GET",
      query: { range: "custom", startDate: "2026-11-01", endDate: "2026-11-30", channel: "all" },
    }, customOk);
    expect(customOk.statusCode).toBe(200);
    expect(loadMetrics).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: "ws-1",
      range: "custom",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      channel: "all",
    }));
  });

  it("computes custom date range windows, smart bucketing, prior-period comparisons, and rejects invalid ranges", () => {
    const now = new Date("2026-12-16T18:00:00.000Z");

    // 1-day custom range uses 2-hour buckets.
    const singleDay = computeDashboardWindows({
      range: "custom",
      startDate: "2026-11-15",
      endDate: "2026-11-15",
      now,
      timeZone: "America/Chicago",
    });
    expect(singleDay.bucketGranularity).toBe("2hour");
    expect(singleDay.comparisonLabel).toBe("vs. Nov 14");
    expect(singleDay.chartSubtitle).toBe("Nov 15 · 2-hour buckets");

    // 30-day custom range uses daily buckets and compares against immediately preceding 30 days.
    const monthRange = computeDashboardWindows({
      range: "custom",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      now,
      timeZone: "America/Chicago",
    });
    expect(monthRange.bucketGranularity).toBe("day");
    expect(monthRange.daySpan).toBe(30);
    expect(monthRange.comparisonLabel).toBe("vs. Oct 2–31");
    expect(monthRange.chartSubtitle).toBe("Nov 1–30 · Daily totals");
    const monthMetrics = aggregateDashboardMetrics({
      windows: monthRange,
      currentOrders: [
        {
          id: "m1",
          marketplace: "etsy",
          order_date: "2026-11-10T18:00:00.000Z",
          status: "shipped",
          subtotal_cents: 4200,
          shipping_cents: 0,
          discount_cents: 0,
          tax_cents: 0,
          grand_total_cents: 4200,
          refunded_cents: 0,
          item_count: 1,
          unit_count: 2,
        },
      ],
      previousOrders: [],
      currentItems: [],
      openQueue: { openOrders: 0, openUnits: 0, acrylicOrders: 0, printedOrders: 0, needsTagOrders: 0, shipBy: { overdue: 0, dueToday: 0, dueTomorrow: 0, later: 0, unscheduled: 0 } },
    });
    expect(monthMetrics.series).toHaveLength(30);
    expect(monthMetrics.series.find((b) => b.key === "2026-11-10")?.etsy.revenueCents).toBe(4200);
    expect(monthMetrics.period.startDate).toBe("2026-11-01");
    expect(monthMetrics.period.endDate).toBe("2026-11-30");

    // 91-day custom range uses weekly buckets.
    const quarterRange = computeDashboardWindows({
      range: "custom",
      startDate: "2026-09-01",
      endDate: "2026-11-30",
      now,
      timeZone: "America/Chicago",
    });
    expect(quarterRange.bucketGranularity).toBe("week");
    const quarterMetrics = aggregateDashboardMetrics({
      windows: quarterRange,
      currentOrders: [
        {
          id: "q1",
          marketplace: "amazon",
          order_date: "2026-09-09T18:00:00.000Z",
          status: "shipped",
          subtotal_cents: 1900,
          shipping_cents: 0,
          discount_cents: 0,
          tax_cents: 0,
          grand_total_cents: 1900,
          refunded_cents: 0,
          item_count: 1,
          unit_count: 1,
        },
      ],
      previousOrders: [],
      currentItems: [],
      openQueue: { openOrders: 0, openUnits: 0, acrylicOrders: 0, printedOrders: 0, needsTagOrders: 0, shipBy: { overdue: 0, dueToday: 0, dueTomorrow: 0, later: 0, unscheduled: 0 } },
    });
    expect(quarterMetrics.series).toHaveLength(13);
    expect(quarterMetrics.series[1].amazon.revenueCents).toBe(1900);

    // >180-day custom range uses monthly buckets.
    const longRange = computeDashboardWindows({
      range: "custom",
      startDate: "2026-01-01",
      endDate: "2026-11-30",
      now,
      timeZone: "America/Chicago",
    });
    expect(longRange.bucketGranularity).toBe("month");

    // Validation errors.
    expect(() => computeDashboardWindows({ range: "custom", startDate: "", endDate: "2026-11-30", now })).toThrow(/valid startDate and endDate/i);
    expect(() => computeDashboardWindows({ range: "custom", startDate: "2026-02-30", endDate: "2026-03-01", now })).toThrow(/valid startDate and endDate/i);
    expect(() => computeDashboardWindows({ range: "custom", startDate: "2026-11-20", endDate: "2026-11-10", now })).toThrow(/on or before/i);
    expect(() => computeDashboardWindows({ range: "custom", startDate: "2024-01-01", endDate: "2026-12-01", now })).toThrow(/cannot exceed/i);
  });
});

describe("Dashboard sales by SKU", () => {
  const windows = computeDashboardWindows({ range: "7d", now: new Date("2026-12-16T18:00:00.000Z") });
  const sale = (id, marketplace, item) => ({
    order: {
      id, marketplace, order_date: "2026-12-15T16:00:00.000Z", status: "shipped", subtotal_cents: 1000, unit_count: 1,
    },
    item: { sales_order_id: id, marketplace, title: id, quantity: 1, line_total_cents: 1000, ...item },
  });
  const productsFor = (sales) => aggregateDashboardMetrics({
    windows,
    currentOrders: sales.map((s) => s.order),
    currentItems: sales.map((s) => s.item),
  }).topProducts;

  it("lists every product sold, past the old limit of 25", () => {
    const sales = Array.from({ length: 180 }, (_, i) => sale(`o${i}`, "amazon", { sku: `SKU-${i}`, listing_key: `sku:SKU-${i}` }));
    const products = productsFor(sales);
    expect(products).toHaveLength(180);
    expect(products.reduce((sum, p) => sum + p.revenueCents, 0)).toBe(180000);
  });

  it("shows the SKU, or the listing ID for an Etsy listing without one", () => {
    const products = productsFor([
      sale("a", "amazon", { sku: "TFY-1", listing_id: "0123", listing_key: "sku:TFY-1" }),
      sale("b", "etsy", { sku: "SKY-1", listing_id: "111", listing_key: "sku:SKY-1" }),
      sale("c", "etsy", { sku: null, listing_id: "4503237485", listing_key: "listing:4503237485" }),
      sale("d", "amazon", { sku: null, listing_id: "0456", listing_key: "listing:0456" }),
    ]);
    expect(Object.fromEntries(products.map((p) => [p.title, p.sku]))).toEqual({
      a: "TFY-1", b: "SKY-1", c: "4503237485", d: null,
    });
  });
});

describe("Dashboard yesterday range", () => {
  it("covers the full prior local day and compares against the day before", () => {
    const now = new Date("2026-12-16T18:00:00.000Z");
    const w = computeDashboardWindows({ range: "yesterday", now, timeZone: "America/Chicago" });
    expect(w.range).toBe("yesterday");
    expect(w.startDate).toBe("2026-12-15");
    expect(w.endDate).toBe("2026-12-15");
    expect(w.daySpan).toBe(1);
    expect(w.bucketGranularity).toBe("2hour");
    expect(w.start.toISOString()).toBe("2026-12-15T06:00:00.000Z");
    expect(w.end.toISOString()).toBe("2026-12-16T05:59:59.999Z");
    expect(w.prevStart.toISOString()).toBe("2026-12-14T06:00:00.000Z");
    expect(w.prevEnd.toISOString()).toBe("2026-12-15T05:59:59.999Z");
    expect(w.comparisonLabel).toBe("vs. Dec 14");
  });
});
