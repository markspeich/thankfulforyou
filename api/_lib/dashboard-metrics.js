import { createSupabaseAdminClient } from "./supabase-admin.js";
import { itemNeedsProductionTag, resolveProductionMethod } from "../../src/production-method.js";
import { SCHEDULED_ORDER_IMPORT_JOB_NAME } from "./marketplace-import-runner.js";
import { SCHEDULED_SALES_SYNC_JOB_NAME } from "./sales-sync-service.js";

export const VALID_DASHBOARD_RANGES = new Set(["today", "yesterday", "7d", "30d", "mtd", "ytd", "custom"]);
export const VALID_DASHBOARD_CHANNELS = new Set(["all", "etsy", "amazon"]);
export const DEFAULT_DASHBOARD_TIMEZONE = "America/Chicago";
export const MAX_CUSTOM_RANGE_DAYS = 731;

const PAGE_SIZE = 1000;
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function getLocalDateParts(date, timeZone = DEFAULT_DASHBOARD_TIMEZONE) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour === "24" ? "0" : parts.hour);
  return {
    year,
    month,
    day,
    hour,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

function zonedMidnightUtc(year, month, day, timeZone = DEFAULT_DASHBOARD_TIMEZONE) {
  // Resolve the UTC instant corresponding to 00:00:00 local time in `timeZone`.
  let guess = Date.UTC(year, month - 1, day, 6, 0, 0);
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(new Date(guess));
    const map = Object.fromEntries(formatted.map((part) => [part.type, part.value]));
    const actualAsUtc = Date.UTC(
      Number(map.year),
      Number(map.month) - 1,
      Number(map.day),
      Number(map.hour === "24" ? "0" : map.hour),
      Number(map.minute),
      Number(map.second),
    );
    const targetAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
    const diff = targetAsUtc - actualAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

function shiftCalendarDate(year, month, day, deltaDays) {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function formatDateKey(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatShortDay(month, day) {
  return `${MONTH_LABELS[month - 1]} ${day}`;
}

export function parseCalendarDateKey(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year
    || probe.getUTCMonth() + 1 !== month
    || probe.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    year,
    month,
    day,
    dateKey: formatDateKey(year, month, day),
    utcDayIndex: Math.floor(Date.UTC(year, month - 1, day) / 86400000),
  };
}

function calendarFromParts(year, month, day) {
  return {
    year,
    month,
    day,
    dateKey: formatDateKey(year, month, day),
    utcDayIndex: Math.floor(Date.UTC(year, month - 1, day) / 86400000),
  };
}

function formatCalendarRangeLabel(startCal, endCal, referenceYear) {
  const showYear = startCal.year !== endCal.year || startCal.year !== referenceYear;
  if (startCal.dateKey === endCal.dateKey) {
    return showYear
      ? `${formatShortDay(startCal.month, startCal.day)}, ${startCal.year}`
      : formatShortDay(startCal.month, startCal.day);
  }
  if (startCal.year === endCal.year && startCal.month === endCal.month) {
    return showYear
      ? `${MONTH_LABELS[startCal.month - 1]} ${startCal.day}–${endCal.day}, ${startCal.year}`
      : `${MONTH_LABELS[startCal.month - 1]} ${startCal.day}–${endCal.day}`;
  }
  if (startCal.year === endCal.year) {
    return showYear
      ? `${formatShortDay(startCal.month, startCal.day)} – ${formatShortDay(endCal.month, endCal.day)}, ${startCal.year}`
      : `${formatShortDay(startCal.month, startCal.day)} – ${formatShortDay(endCal.month, endCal.day)}`;
  }
  return `${formatShortDay(startCal.month, startCal.day)}, ${startCal.year} – ${formatShortDay(endCal.month, endCal.day)}, ${endCal.year}`;
}

export function computeDashboardWindows({
  range = "30d",
  startDate = null,
  endDate = null,
  now = new Date(),
  timeZone = DEFAULT_DASHBOARD_TIMEZONE,
} = {}) {
  const normalizedRange = VALID_DASHBOARD_RANGES.has(range) ? range : "30d";
  const current = now instanceof Date ? now : new Date(now);
  const local = getLocalDateParts(current, timeZone);
  const localCal = calendarFromParts(local.year, local.month, local.day);

  let start;
  let end = current;
  let prevStart;
  let prevEnd;
  let comparisonLabel;
  let chartSubtitle;
  let startCal;
  let endCal = localCal;
  let bucketGranularity;

  if (normalizedRange === "custom") {
    const parsedStart = parseCalendarDateKey(startDate);
    const parsedEnd = parseCalendarDateKey(endDate);
    if (!parsedStart || !parsedEnd) {
      throw Object.assign(
        new Error("Custom date range requires valid startDate and endDate in YYYY-MM-DD format."),
        { statusCode: 400, expose: true },
      );
    }
    if (parsedStart.utcDayIndex > parsedEnd.utcDayIndex) {
      throw Object.assign(
        new Error("Start date must be on or before end date."),
        { statusCode: 400, expose: true },
      );
    }
    const daySpan = parsedEnd.utcDayIndex - parsedStart.utcDayIndex + 1;
    if (daySpan > MAX_CUSTOM_RANGE_DAYS) {
      throw Object.assign(
        new Error(`Custom date range cannot exceed ${MAX_CUSTOM_RANGE_DAYS} days.`),
        { statusCode: 400, expose: true },
      );
    }

    startCal = parsedStart;
    endCal = parsedEnd;
    start = zonedMidnightUtc(startCal.year, startCal.month, startCal.day, timeZone);
    const dayAfterEnd = shiftCalendarDate(endCal.year, endCal.month, endCal.day, 1);
    const endOfSelectedDay = new Date(
      zonedMidnightUtc(dayAfterEnd.year, dayAfterEnd.month, dayAfterEnd.day, timeZone).getTime() - 1,
    );
    end = endCal.dateKey === local.dateKey ? current : endOfSelectedDay;

    const prevStartRaw = shiftCalendarDate(startCal.year, startCal.month, startCal.day, -daySpan);
    const prevEndRaw = shiftCalendarDate(startCal.year, startCal.month, startCal.day, -1);
    const prevStartCal = calendarFromParts(prevStartRaw.year, prevStartRaw.month, prevStartRaw.day);
    const prevEndCal = calendarFromParts(prevEndRaw.year, prevEndRaw.month, prevEndRaw.day);
    prevStart = zonedMidnightUtc(prevStartCal.year, prevStartCal.month, prevStartCal.day, timeZone);
    prevEnd = new Date(start.getTime() - 1);

    let granularityLabel;
    if (daySpan === 1) {
      bucketGranularity = "2hour";
      granularityLabel = "2-hour buckets";
    } else if (daySpan <= 62) {
      bucketGranularity = "day";
      granularityLabel = "Daily totals";
    } else if (daySpan <= 180) {
      bucketGranularity = "week";
      granularityLabel = "Weekly totals";
    } else {
      bucketGranularity = "month";
      granularityLabel = "Monthly totals";
    }

    comparisonLabel = `vs. ${formatCalendarRangeLabel(prevStartCal, prevEndCal, local.year)}`;
    chartSubtitle = `${formatCalendarRangeLabel(startCal, endCal, local.year)} · ${granularityLabel}`;
  } else if (normalizedRange === "today") {
    startCal = localCal;
    start = zonedMidnightUtc(local.year, local.month, local.day, timeZone);
    const prev = shiftCalendarDate(local.year, local.month, local.day, -1);
    prevStart = zonedMidnightUtc(prev.year, prev.month, prev.day, timeZone);
    prevEnd = new Date(prevStart.getTime() + (end.getTime() - start.getTime()));
    comparisonLabel = "vs. yesterday";
    chartSubtitle = `${formatShortDay(local.month, local.day)} · 2-hour buckets`;
    bucketGranularity = "2hour";
  } else if (normalizedRange === "yesterday") {
    const y = shiftCalendarDate(local.year, local.month, local.day, -1);
    startCal = calendarFromParts(y.year, y.month, y.day);
    endCal = startCal;
    start = zonedMidnightUtc(y.year, y.month, y.day, timeZone);
    end = new Date(zonedMidnightUtc(local.year, local.month, local.day, timeZone).getTime() - 1);
    const prev = shiftCalendarDate(local.year, local.month, local.day, -2);
    prevStart = zonedMidnightUtc(prev.year, prev.month, prev.day, timeZone);
    prevEnd = new Date(start.getTime() - 1);
    comparisonLabel = `vs. ${formatShortDay(prev.month, prev.day)}`;
    chartSubtitle = `${formatShortDay(y.month, y.day)} · 2-hour buckets`;
    bucketGranularity = "2hour";
  } else if (normalizedRange === "7d") {
    const startRaw = shiftCalendarDate(local.year, local.month, local.day, -6);
    startCal = calendarFromParts(startRaw.year, startRaw.month, startRaw.day);
    start = zonedMidnightUtc(startCal.year, startCal.month, startCal.day, timeZone);
    const prevCal = shiftCalendarDate(local.year, local.month, local.day, -13);
    prevStart = zonedMidnightUtc(prevCal.year, prevCal.month, prevCal.day, timeZone);
    prevEnd = new Date(start.getTime() - 1);
    comparisonLabel = "vs. prior 7 days";
    chartSubtitle = "Last 7 days · Daily totals";
    bucketGranularity = "day";
  } else if (normalizedRange === "mtd") {
    startCal = calendarFromParts(local.year, local.month, 1);
    start = zonedMidnightUtc(local.year, local.month, 1, timeZone);
    const prevYear = local.month === 1 ? local.year - 1 : local.year;
    const prevMonth = local.month === 1 ? 12 : local.month - 1;
    prevStart = zonedMidnightUtc(prevYear, prevMonth, 1, timeZone);
    const prevEndCal = shiftCalendarDate(prevYear, prevMonth, local.day + 1, 0);
    const nextMonthStart = zonedMidnightUtc(local.year, local.month, 1, timeZone);
    prevEnd = new Date(Math.min(
      zonedMidnightUtc(prevEndCal.year, prevEndCal.month, prevEndCal.day, timeZone).getTime() - 1,
      nextMonthStart.getTime() - 1,
    ));
    comparisonLabel = `vs. ${MONTH_LABELS[prevMonth - 1]} 1–${local.day}`;
    chartSubtitle = `${MONTH_LABELS[local.month - 1]} 1 – ${local.day} · Daily totals`;
    bucketGranularity = "day";
  } else if (normalizedRange === "ytd") {
    startCal = calendarFromParts(local.year, 1, 1);
    start = zonedMidnightUtc(local.year, 1, 1, timeZone);
    prevStart = zonedMidnightUtc(local.year - 1, 1, 1, timeZone);
    prevEnd = new Date(zonedMidnightUtc(local.year - 1, local.month, local.day, timeZone).getTime()
      + (end.getTime() - zonedMidnightUtc(local.year, local.month, local.day, timeZone).getTime()));
    comparisonLabel = `vs. ${local.year - 1} YTD`;
    chartSubtitle = `${local.year} Year to Date · Monthly totals`;
    bucketGranularity = "month";
  } else {
    const startRaw = shiftCalendarDate(local.year, local.month, local.day, -29);
    startCal = calendarFromParts(startRaw.year, startRaw.month, startRaw.day);
    start = zonedMidnightUtc(startCal.year, startCal.month, startCal.day, timeZone);
    const prevCal = shiftCalendarDate(local.year, local.month, local.day, -59);
    prevStart = zonedMidnightUtc(prevCal.year, prevCal.month, prevCal.day, timeZone);
    prevEnd = new Date(start.getTime() - 1);
    comparisonLabel = "vs. prior 30 days";
    chartSubtitle = "Last 30 days · Daily totals";
    bucketGranularity = "day";
  }

  const daySpan = endCal.utcDayIndex - startCal.utcDayIndex + 1;
  const tomorrowCal = shiftCalendarDate(local.year, local.month, local.day, 1);

  return {
    range: normalizedRange,
    timeZone,
    localTodayKey: local.dateKey,
    localTomorrowKey: formatDateKey(tomorrowCal.year, tomorrowCal.month, tomorrowCal.day),
    localParts: local,
    startCal,
    endCal,
    startDate: startCal.dateKey,
    endDate: endCal.dateKey,
    daySpan,
    bucketGranularity,
    start,
    end,
    prevStart,
    prevEnd,
    comparisonLabel,
    chartSubtitle,
  };
}

function buildEmptyBuckets(windows) {
  const { bucketGranularity, startCal, endCal, daySpan } = windows;
  const buckets = [];
  const indexByKey = new Map();

  const pushBucket = (key, label) => {
    indexByKey.set(key, buckets.length);
    buckets.push({
      key,
      label,
      etsy: { revenueCents: 0, orders: 0, units: 0 },
      amazon: { revenueCents: 0, orders: 0, units: 0 },
    });
  };

  if (bucketGranularity === "2hour") {
    for (let h = 0; h < 24; h += 2) {
      const hour12 = h % 12 === 0 ? 12 : h % 12;
      const suffix = h < 12 ? "a" : "p";
      pushBucket(String(h), `${hour12}${suffix}`);
    }
  } else if (bucketGranularity === "month") {
    const multiYear = startCal.year !== endCal.year;
    let y = startCal.year;
    let m = startCal.month;
    while (y < endCal.year || (y === endCal.year && m <= endCal.month)) {
      const key = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
      const label = multiYear ? `${MONTH_LABELS[m - 1]} '${String(y).slice(-2)}` : MONTH_LABELS[m - 1];
      pushBucket(key, label);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
  } else if (bucketGranularity === "week") {
    for (let offset = 0; offset < daySpan; offset += 7) {
      const cal = shiftCalendarDate(startCal.year, startCal.month, startCal.day, offset);
      pushBucket(`week:${Math.floor(offset / 7)}`, formatShortDay(cal.month, cal.day));
    }
  } else {
    for (let offset = 0; offset < daySpan; offset += 1) {
      const cal = shiftCalendarDate(startCal.year, startCal.month, startCal.day, offset);
      pushBucket(formatDateKey(cal.year, cal.month, cal.day), formatShortDay(cal.month, cal.day));
    }
  }

  return { buckets, indexByKey };
}

function bucketKeyForOrder(orderDateIso, windows) {
  const parts = getLocalDateParts(new Date(orderDateIso), windows.timeZone);
  if (windows.bucketGranularity === "2hour") {
    return String(Math.floor(parts.hour / 2) * 2);
  }
  if (windows.bucketGranularity === "month") {
    return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}`;
  }
  if (windows.bucketGranularity === "week") {
    const orderDayIdx = Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000);
    const diff = orderDayIdx - windows.startCal.utcDayIndex;
    if (diff < 0) return "";
    return `week:${Math.floor(diff / 7)}`;
  }
  return parts.dateKey;
}

function pctDelta(current, previous) {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function isCountedSale(order) {
  return order.status !== "canceled" && order.status !== "refunded";
}

function sumActiveOrders(orders) {
  let revenueCents = 0;
  let shippingCents = 0;
  let discountCents = 0;
  let taxCents = 0;
  let grandTotalCents = 0;
  let orderCount = 0;
  let unitCount = 0;

  for (const order of orders) {
    if (!isCountedSale(order)) continue;
    revenueCents += Number(order.subtotal_cents || 0);
    shippingCents += Number(order.shipping_cents || 0);
    discountCents += Number(order.discount_cents || 0);
    taxCents += Number(order.tax_cents || 0);
    grandTotalCents += Number(order.grand_total_cents || 0);
    orderCount += 1;
    unitCount += Number(order.unit_count || 0);
  }

  const aovCents = orderCount > 0 ? Math.round(revenueCents / orderCount) : 0;
  return {
    revenueCents,
    shippingCents,
    discountCents,
    taxCents,
    grandTotalCents,
    orders: orderCount,
    units: unitCount,
    aovCents,
  };
}

export function aggregateOpenQueue({
  openOrderItems = [],
  listingMethods = new Map(),
  todayKey,
  tomorrowKey,
}) {
  const byOrder = new Map();
  const itemShipBy = [];
  let openUnits = 0;

  for (const item of openOrderItems) {
    // Items added by hand to a batch have no marketplace order number. They
    // are not orders waiting to ship, so they stay out of the queue and its
    // Needs Tag count, which keeps it in step with ShipStation.
    const orderNumber = typeof item.order_number === "string" ? item.order_number.trim() : "";
    if (!orderNumber) continue;
    const orderKey = `order:${orderNumber}`;
    const qty = Number(item.quantity) > 0 ? Number(item.quantity) : 1;
    openUnits += qty;

    const sku = item?.source_json?.sku ? `sku:${String(item.source_json.sku).trim()}` : null;
    const listingId = item?.listing_id ? `listing:${String(item.listing_id).trim()}` : null;
    const listingMethod = (sku && listingMethods.get(sku)) || (listingId && listingMethods.get(listingId)) || null;
    const resolved = resolveProductionMethod({
      productionTags: Array.isArray(item.production_tags) ? item.production_tags : null,
      listingMethod,
    });
    const method = resolved?.method === "acrylic" || resolved?.method === "printed" ? resolved.method : "unknown";
    const needsTag = itemNeedsProductionTag(resolved?.tagState);

    const entry = byOrder.get(orderKey) || {
      methods: new Set(),
      needsTag: false,
      earliestShipBy: null,
    };
    entry.methods.add(method);
    if (needsTag) entry.needsTag = true;
    const shipBy = typeof item.ship_by_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.ship_by_date)
      ? item.ship_by_date
      : null;
    itemShipBy.push({ shipBy, qty });
    if (shipBy && (!entry.earliestShipBy || shipBy < entry.earliestShipBy)) {
      entry.earliestShipBy = shipBy;
    }
    byOrder.set(orderKey, entry);
  }

  let acrylicOrders = 0;
  let printedOrders = 0;
  let needsTagOrders = 0;
  // The two calendar days after tomorrow get their own tiles (named by weekday in the UI);
  // anything past them counts as "later".
  const upcomingKeys = [];
  if (typeof tomorrowKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(tomorrowKey)) {
    const [y, m, d] = tomorrowKey.split("-").map(Number);
    for (let offset = 1; offset <= 2; offset += 1) {
      const next = new Date(Date.UTC(y, m - 1, d + offset));
      upcomingKeys.push(next.toISOString().slice(0, 10));
    }
  }
  const createShipByBuckets = () => ({
    overdue: 0,
    dueToday: 0,
    dueTomorrow: 0,
    later: 0,
    unscheduled: 0,
    upcomingDays: upcomingKeys.map((date) => ({ date, count: 0 })),
  });
  const addToShipBy = (buckets, shipByDate, amount) => {
    if (!shipByDate) buckets.unscheduled += amount;
    else if (shipByDate < todayKey) buckets.overdue += amount;
    else if (shipByDate === todayKey) buckets.dueToday += amount;
    else if (shipByDate === tomorrowKey) buckets.dueTomorrow += amount;
    else {
      const upcoming = buckets.upcomingDays.find((day) => day.date === shipByDate);
      if (upcoming) upcoming.count += amount;
      else buckets.later += amount;
    }
  };
  // shipBy counts orders by their earliest ship-by date; shipByItems counts order item
  // units (quantity) by each item's own ship-by date.
  const shipBy = createShipByBuckets();
  const shipByItems = createShipByBuckets();
  for (const entry of itemShipBy) addToShipBy(shipByItems, entry.shipBy, entry.qty);

  for (const entry of byOrder.values()) {
    if (entry.methods.has("acrylic")) acrylicOrders += 1;
    if (entry.methods.has("printed")) printedOrders += 1;
    if (entry.needsTag) needsTagOrders += 1;

    addToShipBy(shipBy, entry.earliestShipBy, 1);
  }

  return {
    openOrders: byOrder.size,
    openUnits,
    acrylicOrders,
    printedOrders,
    needsTagOrders,
    shipBy,
    shipByItems,
  };
}

export function aggregateDashboardMetrics({
  windows,
  channel = "all",
  currentOrders = [],
  previousOrders = [],
  currentItems = [],
  openQueue,
  jobs = {},
  syncState = null,
}) {
  const normalizedChannel = VALID_DASHBOARD_CHANNELS.has(channel) ? channel : "all";
  const matchesChannel = (order) => normalizedChannel === "all" || order.marketplace === normalizedChannel;

  const filteredCurrent = currentOrders.filter(matchesChannel);
  const filteredPrevious = previousOrders.filter(matchesChannel);

  const currentTotals = sumActiveOrders(filteredCurrent);
  const previousTotals = sumActiveOrders(filteredPrevious);

  // Channel mix always reflects both channels in the selected date window.
  const etsyTotals = sumActiveOrders(currentOrders.filter((o) => o.marketplace === "etsy"));
  const amazonTotals = sumActiveOrders(currentOrders.filter((o) => o.marketplace === "amazon"));

  // Refunds & cancellations across filteredCurrent.
  let canceledOrRefundedOrders = 0;
  let refundedCents = 0;
  for (const order of filteredCurrent) {
    const isCanceledOrRefunded = order.status === "canceled" || order.status === "refunded";
    if (isCanceledOrRefunded) {
      canceledOrRefundedOrders += 1;
    }
    refundedCents += Number(order.refunded_cents || 0);
  }
  const totalOrdersIncludingCanceled = filteredCurrent.length;
  const refundRatePct = totalOrdersIncludingCanceled > 0
    ? Number(((canceledOrRefundedOrders / totalOrdersIncludingCanceled) * 100).toFixed(1))
    : 0;

  // Time series buckets.
  const { buckets, indexByKey } = buildEmptyBuckets(windows);
  for (const order of filteredCurrent) {
    if (!isCountedSale(order)) continue;
    const key = bucketKeyForOrder(order.order_date, windows);
    const idx = indexByKey.get(key);
    if (idx === undefined) continue;
    const slot = order.marketplace === "amazon" ? buckets[idx].amazon : buckets[idx].etsy;
    slot.revenueCents += Number(order.subtotal_cents || 0);
    slot.orders += 1;
    slot.units += Number(order.unit_count || 0);
  }

  // Group items by active filtered sales_order_id.
  const activeOrderById = new Map();
  for (const order of filteredCurrent) {
    if (isCountedSale(order)) activeOrderById.set(order.id, order);
  }

  const itemsByOrderId = new Map();
  for (const item of currentItems) {
    if (!activeOrderById.has(item.sales_order_id)) continue;
    const list = itemsByOrderId.get(item.sales_order_id) || [];
    list.push(item);
    itemsByOrderId.set(item.sales_order_id, list);
  }

  const productionLines = {
    acrylic: { revenueCents: 0, units: 0 },
    printed: { revenueCents: 0, units: 0 },
    other: { revenueCents: 0, units: 0 },
  };
  const productsMap = new Map();

  for (const [orderId, order] of activeOrderById.entries()) {
    const orderItems = itemsByOrderId.get(orderId) || [];
    const orderSubtotal = Number(order.subtotal_cents || 0);

    if (!orderItems.length) {
      productionLines.other.revenueCents += orderSubtotal;
      productionLines.other.units += Number(order.unit_count || 0);
      continue;
    }

    const grossItemSum = orderItems.reduce((sum, item) => sum + Number(item.line_total_cents || 0), 0);
    const scale = grossItemSum > 0 ? orderSubtotal / grossItemSum : 0;
    const seenProductKeysForOrder = new Set();

    for (const item of orderItems) {
      const allocatedCents = grossItemSum > 0
        ? Math.round(Number(item.line_total_cents || 0) * scale)
        : Math.round(orderSubtotal / orderItems.length);
      const qty = Number(item.quantity || 1);
      const lineBucket = item.production_method === "acrylic"
        ? productionLines.acrylic
        : item.production_method === "printed"
          ? productionLines.printed
          : productionLines.other;
      lineBucket.revenueCents += allocatedCents;
      lineBucket.units += qty;

      const productKey = `${order.marketplace}:${item.listing_key || item.listing_id || item.sku || item.title || "unknown"}`;
      const existing = productsMap.get(productKey) || {
        key: productKey,
        title: item.title || "Untitled product",
        // An Etsy listing with no SKU goes by its listing ID, as it does in ShipStation.
        sku: item.sku || (order.marketplace === "etsy" ? item.listing_id : null) || null,
        marketplace: order.marketplace,
        productionMethod: item.production_method || null,
        orders: 0,
        units: 0,
        revenueCents: 0,
      };
      if (!seenProductKeysForOrder.has(productKey)) {
        existing.orders += 1;
        seenProductKeysForOrder.add(productKey);
      }
      if (!existing.productionMethod && item.production_method) {
        existing.productionMethod = item.production_method;
      }
      existing.units += qty;
      existing.revenueCents += allocatedCents;
      productsMap.set(productKey, existing);
    }
  }

  const topProducts = [...productsMap.values()]
    .sort((a, b) => b.revenueCents - a.revenueCents || b.units - a.units);

  return {
    range: windows.range,
    channel: normalizedChannel,
    timeZone: windows.timeZone,
    period: {
      start: windows.start.toISOString(),
      end: windows.end.toISOString(),
      startDate: windows.startDate,
      endDate: windows.endDate,
      comparisonLabel: windows.comparisonLabel,
      chartSubtitle: windows.chartSubtitle,
    },
    revenueDefinition: "item_subtotal",
    kpis: {
      ...currentTotals,
      deltas: {
        revenuePct: pctDelta(currentTotals.revenueCents, previousTotals.revenueCents),
        ordersPct: pctDelta(currentTotals.orders, previousTotals.orders),
        unitsPct: pctDelta(currentTotals.units, previousTotals.units),
        aovPct: pctDelta(currentTotals.aovCents, previousTotals.aovCents),
      },
    },
    refunds: {
      count: canceledOrRefundedOrders,
      amountCents: refundedCents,
      ratePct: refundRatePct,
    },
    channels: {
      etsy: etsyTotals,
      amazon: amazonTotals,
    },
    productionLines,
    series: buckets,
    topProducts,
    queue: openQueue,
    jobs,
    syncState,
  };
}

async function fetchAllRows(buildQuery) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await buildQuery(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    const chunk = data || [];
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) break;
  }
  return rows;
}

export async function loadDashboardMetrics({
  workspaceId,
  range = "30d",
  startDate = null,
  endDate = null,
  channel = "all",
  timeZone = DEFAULT_DASHBOARD_TIMEZONE,
  now = new Date(),
  supabase,
} = {}) {
  const client = supabase ?? createSupabaseAdminClient();
  const windows = computeDashboardWindows({ range, startDate, endDate, now, timeZone });
  const earliestStartIso = windows.prevStart.toISOString();
  const endIso = windows.end.toISOString();

  const [
    allSalesOrders,
    openOrderItems,
    listingMethodRows,
    latestOrderImportResult,
    latestSalesSyncResult,
    syncStateResult,
  ] = await Promise.all([
    fetchAllRows((from, to) => client
      .from("sales_orders")
      .select("id, marketplace, order_date, status, subtotal_cents, shipping_cents, discount_cents, tax_cents, grand_total_cents, refunded_cents, item_count, unit_count")
      .eq("workspace_id", workspaceId)
      .gte("order_date", earliestStartIso)
      .lte("order_date", endIso)
      .order("order_date", { ascending: true })
      .range(from, to)),
    fetchAllRows((from, to) => client
      .from("order_items")
      .select("id, order_number, listing_id, quantity, ship_by_date, production_tags, source_json")
      .eq("workspace_id", workspaceId)
      .eq("status", "open")
      .order("id", { ascending: true })
      .range(from, to)),
    client
      .from("listing_production_methods")
      .select("listing_key, production_method")
      .eq("workspace_id", workspaceId),
    client
      .from("background_job_runs")
      .select("id, status, started_at, finished_at, duration_ms, summary_json")
      .eq("workspace_id", workspaceId)
      .eq("job_name", SCHEDULED_ORDER_IMPORT_JOB_NAME)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    client
      .from("background_job_runs")
      .select("id, status, started_at, finished_at, duration_ms, summary_json")
      .eq("workspace_id", workspaceId)
      .eq("job_name", SCHEDULED_SALES_SYNC_JOB_NAME)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    client
      .from("sales_sync_state")
      .select("etsy_last_synced_at, amazon_last_synced_at, backfill_completed_through")
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
  ]);

  if (listingMethodRows.error) throw listingMethodRows.error;
  if (latestOrderImportResult.error) throw latestOrderImportResult.error;
  if (latestSalesSyncResult.error) throw latestSalesSyncResult.error;
  if (syncStateResult.error) throw syncStateResult.error;

  const startMs = windows.start.getTime();
  const prevStartMs = windows.prevStart.getTime();
  const prevEndMs = windows.prevEnd.getTime();

  const currentOrders = [];
  const previousOrders = [];
  for (const order of allSalesOrders) {
    const ts = Date.parse(order.order_date);
    if (!Number.isFinite(ts)) continue;
    if (ts >= startMs && ts <= windows.end.getTime()) {
      currentOrders.push(order);
    } else if (ts >= prevStartMs && ts <= prevEndMs) {
      previousOrders.push(order);
    }
  }

  const currentOrderIds = currentOrders
    .filter((order) => isCountedSale(order))
    .map((order) => order.id);

  const currentItems = [];
  for (let start = 0; start < currentOrderIds.length; start += 250) {
    const idChunk = currentOrderIds.slice(start, start + 250);
    const chunkItems = await fetchAllRows((from, to) => client
      .from("sales_order_items")
      .select("sales_order_id, marketplace, listing_id, sku, listing_key, title, production_method, quantity, unit_price_cents, line_total_cents")
      .eq("workspace_id", workspaceId)
      .in("sales_order_id", idChunk)
      .range(from, to));
    currentItems.push(...chunkItems);
  }

  const listingMethods = new Map(
    (listingMethodRows.data || [])
      .filter((row) => row?.listing_key && row?.production_method)
      .map((row) => [String(row.listing_key).trim(), row.production_method]),
  );

  const openQueue = aggregateOpenQueue({
    openOrderItems,
    listingMethods,
    todayKey: windows.localTodayKey,
    tomorrowKey: windows.localTomorrowKey,
  });

  const formatJob = (row) => (row ? {
    id: row.id,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    summary: row.summary_json || {},
  } : null);

  return aggregateDashboardMetrics({
    windows,
    channel,
    currentOrders,
    previousOrders,
    currentItems,
    openQueue,
    jobs: {
      orderImport: formatJob(latestOrderImportResult.data),
      salesSync: formatJob(latestSalesSyncResult.data),
    },
    syncState: syncStateResult.data
      ? {
        etsyLastSyncedAt: syncStateResult.data.etsy_last_synced_at,
        amazonLastSyncedAt: syncStateResult.data.amazon_last_synced_at,
        backfillCompletedThrough: syncStateResult.data.backfill_completed_through,
      }
      : null,
  });
}
