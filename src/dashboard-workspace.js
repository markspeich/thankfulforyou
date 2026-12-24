import { isAuthenticationError, runAuthenticatedRequest } from "./authenticated-request.js";
import { fetchDashboardMetrics } from "./dashboard-api.js";

const RANGE_OPTIONS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
  { id: "mtd", label: "This Month" },
  { id: "ytd", label: "YTD" },
];

const CHANNEL_OPTIONS = [
  { id: "all", label: "All" },
  { id: "etsy", label: "Etsy" },
  { id: "amazon", label: "Amazon" },
];

const METRIC_OPTIONS = [
  { id: "revenue", label: "Revenue" },
  { id: "orders", label: "Orders" },
  { id: "units", label: "Units" },
];

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MAX_CUSTOM_RANGE_DAYS = 731;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatDateKeyParts(year, month, day) {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

function getLocalTodayKey(now = new Date()) {
  return formatDateKeyParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function parseDateKey(key) {
  if (typeof key !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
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
    dateKey: formatDateKeyParts(year, month, day),
    utcDay: Math.floor(Date.UTC(year, month - 1, day) / 86400000),
  };
}

function shiftDateKey(key, deltaDays) {
  const parsed = parseDateKey(key);
  if (!parsed) return key;
  const d = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays));
  return formatDateKeyParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function addMonths(year, month, delta) {
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

function daysInCalendarMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatShortRangeLabel(startKey, endKey, referenceYear) {
  const s = parseDateKey(startKey);
  const e = parseDateKey(endKey);
  if (!s || !e) return "Custom";
  const showYear = s.year !== e.year || s.year !== referenceYear;
  if (s.dateKey === e.dateKey) {
    return showYear
      ? `${MONTH_SHORT[s.month - 1]} ${s.day}, ${s.year}`
      : `${MONTH_SHORT[s.month - 1]} ${s.day}`;
  }
  if (s.year === e.year && s.month === e.month) {
    return showYear
      ? `${MONTH_SHORT[s.month - 1]} ${s.day}–${e.day}, ${s.year}`
      : `${MONTH_SHORT[s.month - 1]} ${s.day}–${e.day}`;
  }
  if (s.year === e.year) {
    return showYear
      ? `${MONTH_SHORT[s.month - 1]} ${s.day} – ${MONTH_SHORT[e.month - 1]} ${e.day}, ${s.year}`
      : `${MONTH_SHORT[s.month - 1]} ${s.day} – ${MONTH_SHORT[e.month - 1]} ${e.day}`;
  }
  return `${MONTH_SHORT[s.month - 1]} ${s.day}, ${s.year} – ${MONTH_SHORT[e.month - 1]} ${e.day}, ${e.year}`;
}

function validateCustomDraft(startKey, endKey, todayKey) {
  const s = parseDateKey(startKey);
  const e = parseDateKey(endKey);
  if (!s || !e) {
    return "Select both a valid start date and end date.";
  }
  if (s.utcDay > e.utcDay) {
    return "Start date must be on or before end date.";
  }
  if (todayKey && (s.dateKey > todayKey || e.dateKey > todayKey)) {
    return "Dates cannot be in the future.";
  }
  const span = e.utcDay - s.utcDay + 1;
  if (span > MAX_CUSTOM_RANGE_DAYS) {
    return `Custom range cannot exceed ${MAX_CUSTOM_RANGE_DAYS} days.`;
  }
  return null;
}

function buildQuickPresets(todayKey) {
  const today = parseDateKey(todayKey);
  if (!today) return [];
  const yesterday = shiftDateKey(todayKey, -1);
  const prevMonth = addMonths(today.year, today.month, -1);
  const prevMonthStart = formatDateKeyParts(prevMonth.year, prevMonth.month, 1);
  const prevMonthEnd = formatDateKeyParts(
    prevMonth.year,
    prevMonth.month,
    daysInCalendarMonth(prevMonth.year, prevMonth.month),
  );
  const last90Start = shiftDateKey(todayKey, -89);
  const currentQStartMonth = Math.floor((today.month - 1) / 3) * 3 + 1;
  const thisQuarterStart = formatDateKeyParts(today.year, currentQStartMonth, 1);
  const lastQStart = addMonths(today.year, currentQStartMonth, -3);
  const lastQEnd = addMonths(today.year, currentQStartMonth, -1);
  const lastQuarterStart = formatDateKeyParts(lastQStart.year, lastQStart.month, 1);
  const lastQuarterEnd = formatDateKeyParts(
    lastQEnd.year,
    lastQEnd.month,
    daysInCalendarMonth(lastQEnd.year, lastQEnd.month),
  );

  return [
    { id: "yesterday", label: "Yesterday", start: yesterday, end: yesterday },
    { id: "last_month", label: "Last Month", start: prevMonthStart, end: prevMonthEnd },
    { id: "last_90d", label: "Last 90 Days", start: last90Start, end: todayKey },
    { id: "this_quarter", label: "This Quarter", start: thisQuarterStart, end: todayKey },
    { id: "last_quarter", label: "Last Quarter", start: lastQuarterStart, end: lastQuarterEnd },
  ];
}

function renderCalendarMonth({ year, month, todayKey, startKey, endKey }) {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const totalDays = daysInCalendarMonth(year, month);
  const cells = [];
  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push(`<span class="dashboard-cal-spacer" aria-hidden="true"></span>`);
  }
  for (let day = 1; day <= totalDays; day += 1) {
    const key = formatDateKeyParts(year, month, day);
    const isFuture = Boolean(todayKey && key > todayKey);
    const isToday = key === todayKey;
    const isStart = Boolean(startKey && key === startKey);
    const isEnd = Boolean(endKey && key === endKey);
    const isSingle = Boolean((isStart && isEnd) || (isStart && !endKey));
    const isInRange = Boolean(startKey && endKey && key > startKey && key < endKey);
    const classes = [
      "dashboard-cal-day",
      isToday ? "is-today" : "",
      isFuture ? "is-future" : "",
      isStart ? "is-selected-start" : "",
      isEnd ? "is-selected-end" : "",
      isSingle ? "is-selected-single" : "",
      isInRange ? "is-in-range" : "",
    ].filter(Boolean).join(" ");
    const ariaLabel = `${MONTH_LONG[month - 1]} ${day}, ${year}`;
    cells.push(`
      <button
        type="button"
        class="${classes}"
        data-cal-date="${key}"
        aria-label="${escapeHtml(ariaLabel)}"
        aria-pressed="${String(isStart || isEnd)}"
        ${isFuture ? "disabled" : ""}
      >${day}</button>
    `);
  }

  return `
    <div class="dashboard-cal-month">
      <div class="dashboard-cal-month-title">${escapeHtml(MONTH_LONG[month - 1])} ${year}</div>
      <div class="dashboard-cal-weekdays" aria-hidden="true">
        ${WEEKDAY_SHORT.map((d) => `<span>${d}</span>`).join("")}
      </div>
      <div class="dashboard-cal-grid">
        ${cells.join("")}
      </div>
    </div>
  `;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatMoney(cents) {
  const dollars = Number(cents || 0) / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Math.abs(dollars) >= 1000 ? 0 : 2,
    maximumFractionDigits: Math.abs(dollars) >= 1000 ? 0 : 2,
  }).format(dollars);
}

function formatExactMoney(cents) {
  const dollars = Number(cents || 0) / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

function formatInteger(value) {
  return new Intl.NumberFormat("en-US").format(Math.round(Number(value || 0)));
}

function formatRelativeTime(isoString, nowMs = Date.now()) {
  if (!isoString) return "Not run yet";
  const ts = Date.parse(isoString);
  if (!Number.isFinite(ts)) return "Not run yet";
  const diffSec = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  return `${diffDays}d ago`;
}

function renderDeltaBadge(pct) {
  if (pct == null || !Number.isFinite(Number(pct))) {
    return `<span class="dashboard-delta is-neutral">—</span>`;
  }
  const num = Number(pct);
  const cls = num >= 0 ? "is-positive" : "is-negative";
  return `<span class="dashboard-delta ${cls}">${num >= 0 ? "+" : ""}${num.toFixed(1)}%</span>`;
}

const URGENCY_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const URGENCY_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseUrgencyDateKey(key) {
  if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? null : date;
}

function renderShipByTiles(shipBy = {}) {
  const upcoming = Array.isArray(shipBy.upcomingDays) ? shipBy.upcomingDays.slice(0, 2) : [];
  const tiles = [
    { label: "Overdue", count: shipBy.overdue, tone: shipBy.overdue > 0 ? "is-error" : "" },
    { label: "Today", count: shipBy.dueToday, tone: shipBy.dueToday > 0 ? "is-warning" : "" },
    { label: "Tomorrow", count: shipBy.dueTomorrow, tone: "" },
  ];
  for (const day of upcoming) {
    const date = parseUrgencyDateKey(day?.date);
    tiles.push({
      label: date ? URGENCY_WEEKDAYS[date.getUTCDay()] : "Upcoming",
      hint: date ? `${URGENCY_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}` : "",
      count: day?.count,
      tone: "",
    });
  }
  tiles.push({ label: "After", count: shipBy.later, tone: "" });
  return tiles.map((tile) => `
                <div class="dashboard-urgency-tile">
                  <span>${escapeHtml(tile.label)}${tile.hint ? ` <small class="dashboard-urgency-hint">${escapeHtml(tile.hint)}</small>` : ""}</span>
                  <strong class="${tile.tone}">${escapeHtml(formatInteger(tile.count || 0))}</strong>
                </div>`).join("");
}

function renderJobPill(job) {
  if (!job) {
    return `<span class="dashboard-job-pill is-idle">Not run yet</span>`;
  }
  if (job.status === "completed") {
    return `<span class="dashboard-job-pill is-healthy">Healthy</span>`;
  }
  if (job.status === "completed_with_issues") {
    return `<span class="dashboard-job-pill is-warning">Issues</span>`;
  }
  return `<span class="dashboard-job-pill is-error">Failed</span>`;
}

function describeOrderImportJob(job) {
  if (!job) return "Waiting for first scheduled run";
  const when = formatRelativeTime(job.finishedAt || job.startedAt);
  const etsyCount = Number(job.summary?.etsy?.imported || 0);
  const amazonCount = Number(job.summary?.amazon?.importedItems || 0);
  const parts = [`Last run ${when}`];
  if (etsyCount || amazonCount) {
    parts.push(`+${amazonCount} Amazon, +${etsyCount} Etsy`);
  }
  return parts.join(" · ");
}

function describeSalesSyncJob(job, syncState) {
  if (!job) {
    return syncState?.backfillCompletedThrough
      ? `Backfilled through ${syncState.backfillCompletedThrough.slice(0, 10)}`
      : "Waiting for first hourly sync";
  }
  const when = formatRelativeTime(job.finishedAt || job.startedAt);
  const etsyOrders = Number(job.summary?.etsy?.ordersUpserted || 0);
  const amazonOrders = Number(job.summary?.amazon?.ordersUpserted || 0);
  const modeLabel = job.summary?.mode === "backfill" ? "backfill" : "14d rolling";
  return `Last run ${when} · ${modeLabel} (${etsyOrders + amazonOrders} synced)`;
}

function buildTrendSvg({ series = [], metric = "revenue", channel = "all" }) {
  const key = metric === "revenue" ? "revenueCents" : metric === "orders" ? "orders" : "units";
  const points = series.map((pt) => {
    const etsy = channel === "amazon" ? 0 : Number(pt.etsy?.[key] || 0);
    const amazon = channel === "etsy" ? 0 : Number(pt.amazon?.[key] || 0);
    return { label: pt.label, etsy, amazon, total: etsy + amazon };
  });

  if (!points.length) {
    return `<p class="dashboard-empty-note">No sales recorded in this period yet.</p>`;
  }

  const maxVal = Math.max(...points.map((p) => p.total), 1);
  const niceMax = metric === "revenue"
    ? Math.max(1000, Math.ceil((maxVal * 1.12) / 1000) * 1000)
    : Math.max(4, Math.ceil(maxVal * 1.15));

  const slotWidth = points.length > 16 ? 26 : 56;
  const padL = 62;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const width = Math.max(580, padL + padR + points.length * slotWidth);
  const height = 236;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const actualSlotW = plotW / points.length;
  const barW = Math.min(34, Math.max(10, actualSlotW * 0.62));
  const yFor = (val) => padT + plotH - (val / niceMax) * plotH;
  const labelStep = points.length > 18 ? Math.ceil(points.length / 10) : 1;

  const formatAxis = (val) => {
    if (metric !== "revenue") return formatInteger(val);
    const dollars = val / 100;
    if (dollars >= 1000) return `$${(dollars / 1000).toFixed(1)}k`;
    return `$${Math.round(dollars)}`;
  };

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
    const val = niceMax * frac;
    const y = yFor(val);
    return `
      <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" class="dashboard-chart-grid" ${frac === 0 ? "" : 'stroke-dasharray="3 3"'} />
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" class="dashboard-chart-axis">${escapeHtml(formatAxis(val))}</text>
    `;
  }).join("");

  const bars = points.map((pt, idx) => {
    const xCenter = padL + actualSlotW * idx + actualSlotW / 2;
    const x = xCenter - barW / 2;
    const etsyH = (pt.etsy / niceMax) * plotH;
    const amzH = (pt.amazon / niceMax) * plotH;
    const yEtsy = padT + plotH - etsyH;
    const yAmz = yEtsy - amzH;
    const showLabel = idx % labelStep === 0 || idx === points.length - 1;
    return `
      <g class="dashboard-bar-group" data-point-index="${idx}" tabindex="0" role="group" aria-label="${escapeHtml(pt.label)}">
        <rect class="dashboard-bar-hit" x="${padL + actualSlotW * idx}" y="${padT}" width="${actualSlotW}" height="${plotH}" rx="4" />
        ${pt.etsy > 0 ? `<rect class="dashboard-bar-etsy" x="${x}" y="${yEtsy}" width="${barW}" height="${etsyH}" rx="${pt.amazon === 0 ? 3 : 0}" />` : ""}
        ${pt.amazon > 0 ? `<rect class="dashboard-bar-amazon" x="${x}" y="${yAmz}" width="${barW}" height="${amzH}" rx="3" />` : ""}
        ${showLabel ? `<text x="${xCenter}" y="${height - 10}" text-anchor="middle" class="dashboard-chart-axis">${escapeHtml(pt.label)}</text>` : ""}
      </g>
    `;
  }).join("");

  return `
    <svg viewBox="0 0 ${width} ${height}" class="dashboard-trend-svg" role="img" aria-label="Sales performance over time">
      ${gridLines}
      ${bars}
    </svg>
  `;
}

export function createDashboardWorkspace({
  root,
  getAccessToken,
  onAccessToken,
  onAuthenticationRequired,
  onRefresh = null,
  isRefreshing = null,
  isRefreshDisabled = null,
  dialogs = {},
  fetchMetrics = fetchDashboardMetrics,
} = {}) {
  const todayInitial = parseDateKey(getLocalTodayKey());
  const state = {
    range: "today",
    customStart: null,
    customEnd: null,
    pickerOpen: false,
    draftStart: null,
    draftEnd: null,
    pickingEnd: false,
    pickerError: null,
    viewYear: todayInitial?.year || 2026,
    viewMonth: todayInitial?.month || 12,
    channel: "all",
    metric: "revenue",
    productSort: "revenue",
    loading: false,
    refreshing: false,
    error: null,
    data: null,
    loadedKey: null,
    requestId: 0,
    controller: null,
  };

  let detachDocumentListeners = null;

  function teardownPickerListeners() {
    if (detachDocumentListeners) {
      detachDocumentListeners();
      detachDocumentListeners = null;
    }
  }

  function currentKey() {
    if (state.range === "custom") {
      return `custom:${state.customStart || ""}:${state.customEnd || ""}:${state.channel}`;
    }
    return `${state.range}:${state.channel}`;
  }

  function openPicker() {
    const todayKey = getLocalTodayKey();
    const fallbackStart = state.customStart
      || state.data?.period?.startDate
      || shiftDateKey(todayKey, -29);
    const fallbackEnd = state.customEnd
      || state.data?.period?.endDate
      || todayKey;
    state.draftStart = fallbackStart;
    state.draftEnd = fallbackEnd;
    state.pickingEnd = false;
    state.pickerError = null;
    const anchor = parseDateKey(fallbackEnd) || parseDateKey(todayKey);
    if (anchor) {
      state.viewYear = anchor.year;
      state.viewMonth = anchor.month;
    }
    state.pickerOpen = true;
    render();
    root?.querySelector("#dashboardCustomStartInput")?.focus();
  }

  function closePicker({ restoreFocus = false } = {}) {
    if (!state.pickerOpen) return;
    state.pickerOpen = false;
    state.pickingEnd = false;
    state.pickerError = null;
    teardownPickerListeners();
    render();
    if (restoreFocus) {
      root?.querySelector("#dashboardCustomRangeButton")?.focus();
    }
  }

  function syncRefreshButton() {
    const btn = root?.querySelector("#dashboardRefreshButton");
    if (!btn) return;
    const refreshing = Boolean(state.loading || state.refreshing || isRefreshing?.());
    btn.disabled = refreshing || !getAccessToken?.() || Boolean(isRefreshDisabled?.());
    btn.setAttribute("aria-busy", String(refreshing));
    btn.title = refreshing ? "Refreshing..." : "Refresh all data";
  }

  function render() {
    if (!root) return;
    const data = state.data;
    const isBusy = state.loading || state.refreshing;
    const refreshBusy = isBusy || Boolean(isRefreshing?.());
    const refreshDisabled = refreshBusy || !getAccessToken?.() || Boolean(isRefreshDisabled?.());
    const lastOrderImport = data?.jobs?.orderImport;
    const lastSalesSync = data?.jobs?.salesSync;
    const subtitleParts = [
      `Order import: ${lastOrderImport ? formatRelativeTime(lastOrderImport.finishedAt || lastOrderImport.startedAt) : "not run yet"}`,
      `Metrics sync: ${lastSalesSync ? formatRelativeTime(lastSalesSync.finishedAt || lastSalesSync.startedAt) : "not run yet"}`,
    ];

    const kpis = data?.kpis || {
      revenueCents: 0,
      shippingCents: 0,
      discountCents: 0,
      taxCents: 0,
      grandTotalCents: 0,
      orders: 0,
      units: 0,
      aovCents: 0,
      deltas: { revenuePct: null, ordersPct: null, unitsPct: null, aovPct: null },
    };
    const refunds = data?.refunds || { count: 0, amountCents: 0, ratePct: 0 };
    const queue = data?.queue || {
      openOrders: 0,
      openUnits: 0,
      acrylicOrders: 0,
      printedOrders: 0,
      needsTagOrders: 0,
      shipBy: { overdue: 0, dueToday: 0, dueTomorrow: 0, later: 0, unscheduled: 0, upcomingDays: [] },
    };
    const channels = data?.channels || {
      etsy: { revenueCents: 0, orders: 0, units: 0 },
      amazon: { revenueCents: 0, orders: 0, units: 0 },
    };
    const productionLines = data?.productionLines || {
      acrylic: { revenueCents: 0, units: 0 },
      printed: { revenueCents: 0, units: 0 },
      other: { revenueCents: 0, units: 0 },
    };

    const totalChannelRev = (channels.etsy?.revenueCents || 0) + (channels.amazon?.revenueCents || 0);
    const etsyPct = totalChannelRev > 0 ? (channels.etsy.revenueCents / totalChannelRev) * 100 : 0;
    const amazonPct = totalChannelRev > 0 ? (channels.amazon.revenueCents / totalChannelRev) * 100 : 0;

    const totalLineRev = (productionLines.acrylic?.revenueCents || 0)
      + (productionLines.printed?.revenueCents || 0)
      + (productionLines.other?.revenueCents || 0);
    const acrylicPct = totalLineRev > 0 ? (productionLines.acrylic.revenueCents / totalLineRev) * 100 : 0;
    const printedPct = totalLineRev > 0 ? (productionLines.printed.revenueCents / totalLineRev) * 100 : 0;
    const otherPct = totalLineRev > 0 ? (productionLines.other.revenueCents / totalLineRev) * 100 : 0;

    const sortedProducts = [...(data?.topProducts || [])].sort((a, b) => {
      if (state.productSort === "units") return b.units - a.units || b.revenueCents - a.revenueCents;
      if (state.productSort === "orders") return b.orders - a.orders || b.revenueCents - a.revenueCents;
      return b.revenueCents - a.revenueCents || b.units - a.units;
    });

    const comparisonLabel = data?.period?.comparisonLabel || "vs. prior period";
    // Matches the ship-by tiles, which count units.
    const urgentShipBy = queue.shipByItems || queue.shipBy || {};
    const urgentCount = (urgentShipBy.overdue || 0) + (urgentShipBy.dueToday || 0);
    const urgentLabel = urgentShipBy.overdue > 0
      ? `${formatInteger(urgentShipBy.overdue)} units overdue`
      : `${formatInteger(urgentShipBy.dueToday || 0)} units due today`;
    const urgentClass = urgentShipBy.overdue > 0 ? "is-negative" : urgentCount > 0 ? "is-warning" : "is-neutral";
    const unitsPerOrder = kpis.orders > 0 ? (kpis.units / kpis.orders).toFixed(2) : "0.00";

    const noSalesSyncedYet = Boolean(
      data
      && kpis.orders === 0
      && totalChannelRev === 0
      && !data.syncState?.etsyLastSyncedAt
      && !data.syncState?.amazonLastSyncedAt,
    );

    const todayKey = getLocalTodayKey();
    const todayParsed = parseDateKey(todayKey);
    const todayYear = todayParsed?.year || new Date().getFullYear();
    const customButtonLabel = state.range === "custom" && state.customStart && state.customEnd
      ? formatShortRangeLabel(state.customStart, state.customEnd, todayYear)
      : "Custom";

    const leftMonth = addMonths(state.viewYear, state.viewMonth, -1);
    const rightMonth = { year: state.viewYear, month: state.viewMonth };
    const isAtCurrentMonth = todayParsed
      && (rightMonth.year > todayParsed.year
        || (rightMonth.year === todayParsed.year && rightMonth.month >= todayParsed.month));
    const quickPresets = buildQuickPresets(todayKey);
    const effectiveEnd = state.pickingEnd ? state.draftStart : state.draftEnd;
    const draftValidationError = state.pickerError
      || (state.draftStart && effectiveEnd ? validateCustomDraft(state.draftStart, effectiveEnd, todayKey) : null);
    const parsedDraftStart = parseDateKey(state.draftStart);
    const parsedDraftEnd = parseDateKey(effectiveEnd);
    const draftDaySpan = parsedDraftStart && parsedDraftEnd && parsedDraftEnd.utcDay >= parsedDraftStart.utcDay
      ? parsedDraftEnd.utcDay - parsedDraftStart.utcDay + 1
      : 0;
    const draftSummary = state.pickingEnd && parsedDraftStart
      ? `Start: ${formatShortRangeLabel(state.draftStart, state.draftStart, todayYear)} · Click an end date (or Apply for 1 day)`
      : parsedDraftStart && parsedDraftEnd && draftDaySpan > 0
        ? `${formatShortRangeLabel(state.draftStart, effectiveEnd, todayYear)} · ${draftDaySpan} ${draftDaySpan === 1 ? "day" : "days"}`
        : "Select a start and end date";

    root.innerHTML = `
      <div class="dashboard-shell">
        <header class="dashboard-header">
          <div class="dashboard-title-block">
            <div class="database-orders-heading-group">
              <h1>Dashboard</h1>
              <button
                id="dashboardRefreshButton"
                class="orders-refresh-button"
                type="button"
                aria-label="Refresh dashboard"
                title="${refreshBusy ? "Refreshing..." : "Refresh all data"}"
                aria-busy="${String(refreshBusy)}"
                ${refreshDisabled ? "disabled" : ""}
              >
                <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                  <path d="M21 3v5h-5" />
                </svg>
              </button>
            </div>
            <p class="dashboard-subtitle">${escapeHtml(subtitleParts.join(" · "))}</p>
          </div>
          <div class="dashboard-controls">
            <div class="dashboard-range-wrap">
              <div class="dashboard-segmented" role="group" aria-label="Date range">
                ${RANGE_OPTIONS.map((opt) => `
                  <button
                    type="button"
                    class="dashboard-seg-btn"
                    data-dashboard-range="${opt.id}"
                    aria-pressed="${String(state.range === opt.id)}"
                    ${isBusy ? "disabled" : ""}
                  >${escapeHtml(opt.label)}</button>
                `).join("")}
                <button
                  id="dashboardCustomRangeButton"
                  type="button"
                  class="dashboard-seg-btn dashboard-custom-range-btn"
                  aria-pressed="${String(state.range === "custom")}"
                  aria-expanded="${String(state.pickerOpen)}"
                  aria-haspopup="dialog"
                  aria-controls="dashboardDateRangePopover"
                  ${isBusy ? "disabled" : ""}
                >
                  <svg class="dashboard-calendar-icon" viewBox="0 0 24 24" focusable="false" aria-hidden="true">
                    <rect x="3" y="4" width="18" height="18" rx="2" />
                    <path d="M16 2v4M8 2v4M3 10h18" />
                  </svg>
                  <span>${escapeHtml(customButtonLabel)}</span>
                </button>
              </div>
              ${state.pickerOpen ? `
                <div
                  id="dashboardDateRangePopover"
                  class="dashboard-date-popover"
                  role="dialog"
                  aria-label="Custom date range"
                >
                  <div class="dashboard-date-popover-body">
                    <div class="dashboard-cal-presets" aria-label="Quick date presets">
                      <p class="dashboard-cal-presets-heading">Quick Select</p>
                      ${quickPresets.map((preset) => {
                        const isActivePreset = !state.pickingEnd
                          && state.draftStart === preset.start
                          && state.draftEnd === preset.end;
                        return `
                          <button
                            type="button"
                            class="dashboard-cal-preset ${isActivePreset ? "is-active" : ""}"
                            data-cal-preset="${preset.id}"
                            data-preset-start="${preset.start}"
                            data-preset-end="${preset.end}"
                          >${escapeHtml(preset.label)}</button>
                        `;
                      }).join("")}
                    </div>
                    <div class="dashboard-cal-main">
                      <div class="dashboard-cal-inputs">
                        <label class="dashboard-cal-input-field">
                          <span>Start date</span>
                          <input
                            id="dashboardCustomStartInput"
                            type="date"
                            max="${escapeHtml(todayKey)}"
                            value="${escapeHtml(state.draftStart || "")}"
                          >
                        </label>
                        <span class="dashboard-cal-input-sep" aria-hidden="true">→</span>
                        <label class="dashboard-cal-input-field">
                          <span>End date</span>
                          <input
                            id="dashboardCustomEndInput"
                            type="date"
                            max="${escapeHtml(todayKey)}"
                            value="${escapeHtml(state.pickingEnd ? "" : (state.draftEnd || ""))}"
                          >
                        </label>
                      </div>
                      ${draftValidationError ? `
                        <p id="dashboardCustomRangeError" class="dashboard-cal-error" role="alert">Error: ${escapeHtml(draftValidationError)}</p>
                      ` : ""}
                      <div class="dashboard-cal-toolbar">
                        <button
                          id="dashboardCalPrevButton"
                          type="button"
                          class="dashboard-cal-nav"
                          aria-label="Previous month"
                        >‹</button>
                        <span class="dashboard-cal-toolbar-hint">Click a start date, then an end date</span>
                        <button
                          id="dashboardCalNextButton"
                          type="button"
                          class="dashboard-cal-nav"
                          aria-label="Next month"
                          ${isAtCurrentMonth ? "disabled" : ""}
                        >›</button>
                      </div>
                      <div class="dashboard-cal-months">
                        ${renderCalendarMonth({
                          year: leftMonth.year,
                          month: leftMonth.month,
                          todayKey,
                          startKey: state.draftStart,
                          endKey: state.pickingEnd ? null : state.draftEnd,
                        })}
                        ${renderCalendarMonth({
                          year: rightMonth.year,
                          month: rightMonth.month,
                          todayKey,
                          startKey: state.draftStart,
                          endKey: state.pickingEnd ? null : state.draftEnd,
                        })}
                      </div>
                    </div>
                  </div>
                  <div class="dashboard-date-popover-footer">
                    <span id="dashboardCustomRangeSummary" class="dashboard-cal-summary">${escapeHtml(draftSummary)}</span>
                    <div class="dashboard-cal-actions">
                      <button id="dashboardCustomRangeCancel" type="button" class="dashboard-cal-cancel">Cancel</button>
                      <button
                        id="dashboardCustomRangeApply"
                        type="button"
                        class="dashboard-cal-apply"
                        ${draftValidationError || !state.draftStart || isBusy ? "disabled" : ""}
                      >Apply Range</button>
                    </div>
                  </div>
                </div>
              ` : ""}
            </div>
            <div class="dashboard-segmented" role="group" aria-label="Marketplace channel">
              ${CHANNEL_OPTIONS.map((opt) => `
                <button
                  type="button"
                  class="dashboard-seg-btn"
                  data-dashboard-channel="${opt.id}"
                  aria-pressed="${String(state.channel === opt.id)}"
                  ${isBusy ? "disabled" : ""}
                >${escapeHtml(opt.label)}</button>
              `).join("")}
            </div>
          </div>
        </header>

        ${state.error ? `
          <div id="dashboardErrorBanner" class="dashboard-error-banner" role="alert">
            <p class="dashboard-error-text">Error: ${escapeHtml(state.error)}</p>
            <button id="dashboardRetryButton" class="batch-tool-button dashboard-retry-btn" type="button">
              <span class="batch-tool-label">Retry</span>
            </button>
          </div>
        ` : ""}

        ${noSalesSyncedYet && !state.error ? `
          <div class="dashboard-info-banner" role="status">
            No historical sales have been synced yet. The hourly sales sync (or the 2026 backfill) will populate Item Revenue, Orders, Units, and Sales by SKU automatically.
          </div>
        ` : ""}

        <section class="dashboard-kpi-grid" aria-label="Key business metrics">
          <article class="dashboard-card dashboard-kpi-card">
            <div class="dashboard-kpi-head">
              <span class="dashboard-kpi-label">Item Revenue</span>
              ${renderDeltaBadge(kpis.deltas?.revenuePct)}
            </div>
            <div id="dashboardKpiRevenue" class="dashboard-kpi-value">${escapeHtml(formatMoney(kpis.revenueCents))}</div>
            <p class="dashboard-kpi-sub">${escapeHtml(comparisonLabel)} · Item subtotal (${escapeHtml(formatMoney(kpis.shippingCents))} shipping)</p>
          </article>

          <article class="dashboard-card dashboard-kpi-card">
            <div class="dashboard-kpi-head">
              <span class="dashboard-kpi-label">Orders</span>
              ${renderDeltaBadge(kpis.deltas?.ordersPct)}
            </div>
            <div id="dashboardKpiOrders" class="dashboard-kpi-value">${escapeHtml(formatInteger(kpis.orders))}</div>
            <p class="dashboard-kpi-sub">${escapeHtml(comparisonLabel)} · ${escapeHtml(unitsPerOrder)} units/order</p>
          </article>

          <article class="dashboard-card dashboard-kpi-card">
            <div class="dashboard-kpi-head">
              <span class="dashboard-kpi-label">Units Sold</span>
              ${renderDeltaBadge(kpis.deltas?.unitsPct)}
            </div>
            <div id="dashboardKpiUnits" class="dashboard-kpi-value">${escapeHtml(formatInteger(kpis.units))}</div>
            <p class="dashboard-kpi-sub">${escapeHtml(comparisonLabel)} · Total pieces ordered</p>
          </article>

          <article class="dashboard-card dashboard-kpi-card">
            <div class="dashboard-kpi-head">
              <span class="dashboard-kpi-label">Avg Order Value</span>
              ${renderDeltaBadge(kpis.deltas?.aovPct)}
            </div>
            <div id="dashboardKpiAov" class="dashboard-kpi-value">${escapeHtml(formatExactMoney(kpis.aovCents))}</div>
            <p class="dashboard-kpi-sub">${escapeHtml(comparisonLabel)} · Item subtotal per order</p>
          </article>

          <article class="dashboard-card dashboard-kpi-card">
            <div class="dashboard-kpi-head">
              <span class="dashboard-kpi-label">Open Queue</span>
              <span class="dashboard-delta ${urgentClass}">${escapeHtml(urgentLabel)}</span>
            </div>
            <div class="dashboard-kpi-value">
              <span id="dashboardKpiQueue">${escapeHtml(formatInteger(queue.openOrders))} orders</span>
              <span class="dashboard-kpi-value-secondary">· <span id="dashboardKpiQueueUnits">${escapeHtml(formatInteger(queue.openUnits))} units</span></span>
            </div>
            <p class="dashboard-kpi-sub">${escapeHtml(formatInteger(queue.acrylicOrders))} Acrylic · ${escapeHtml(formatInteger(queue.printedOrders))} 3D Printed · ${escapeHtml(formatInteger(queue.needsTagOrders))} Needs Tag</p>
          </article>
        </section>

        <section class="dashboard-main-grid">
          <article class="dashboard-card dashboard-trend-card">
            <div class="dashboard-card-head">
              <div>
                <h2>Sales Performance Over Time</h2>
                <p class="dashboard-card-sub">${escapeHtml(data?.period?.chartSubtitle || "Item subtotal by marketplace")}</p>
              </div>
              <div class="dashboard-segmented" role="group" aria-label="Chart metric">
                ${METRIC_OPTIONS.map((opt) => `
                  <button
                    type="button"
                    class="dashboard-seg-btn"
                    data-dashboard-metric="${opt.id}"
                    aria-pressed="${String(state.metric === opt.id)}"
                  >${escapeHtml(opt.label)}</button>
                `).join("")}
              </div>
            </div>
            <div class="dashboard-chart-meta">
              <div class="dashboard-chart-legend">
                <span class="dashboard-legend-item ${state.channel === "amazon" ? "is-dimmed" : ""}">
                  <span class="dashboard-swatch is-etsy"></span> Etsy
                </span>
                <span class="dashboard-legend-item ${state.channel === "etsy" ? "is-dimmed" : ""}">
                  <span class="dashboard-swatch is-amazon"></span> Amazon
                </span>
              </div>
              <span id="dashboardChartTooltip" class="dashboard-chart-tooltip">Hover a bar for exact breakdown</span>
            </div>
            <div id="dashboardTrendChart" class="dashboard-chart-scroll">
              ${buildTrendSvg({ series: data?.series || [], metric: state.metric, channel: state.channel })}
            </div>
          </article>

          <div class="dashboard-side-stack">
            <article class="dashboard-card">
              <div class="dashboard-card-head">
                <h2>Channel Mix</h2>
                <span class="dashboard-mono-muted">${escapeHtml(formatMoney(totalChannelRev))}</span>
              </div>
              <div class="dashboard-split-bar" aria-hidden="true">
                <div class="dashboard-split-segment is-etsy" style="width: ${etsyPct.toFixed(1)}%"></div>
                <div class="dashboard-split-segment is-amazon" style="width: ${amazonPct.toFixed(1)}%"></div>
              </div>
              <div class="dashboard-split-list">
                <div class="dashboard-split-row">
                  <span class="dashboard-legend-item"><span class="dashboard-swatch is-etsy"></span> <strong>Etsy</strong> <span class="dashboard-muted">${Math.round(etsyPct)}%</span></span>
                  <span class="dashboard-mono">${escapeHtml(formatMoney(channels.etsy.revenueCents))} <span class="dashboard-muted">(${escapeHtml(formatInteger(channels.etsy.orders))})</span></span>
                </div>
                <div class="dashboard-split-row">
                  <span class="dashboard-legend-item"><span class="dashboard-swatch is-amazon"></span> <strong>Amazon</strong> <span class="dashboard-muted">${Math.round(amazonPct)}%</span></span>
                  <span class="dashboard-mono">${escapeHtml(formatMoney(channels.amazon.revenueCents))} <span class="dashboard-muted">(${escapeHtml(formatInteger(channels.amazon.orders))})</span></span>
                </div>
              </div>
            </article>

            <article class="dashboard-card">
              <div class="dashboard-card-head">
                <h2>By Production Line</h2>
                <span class="dashboard-muted">Share of item revenue</span>
              </div>
              <div class="dashboard-split-bar" aria-hidden="true">
                <div class="dashboard-split-segment is-acrylic" style="width: ${acrylicPct.toFixed(1)}%"></div>
                <div class="dashboard-split-segment is-printed" style="width: ${printedPct.toFixed(1)}%"></div>
                <div class="dashboard-split-segment is-other" style="width: ${otherPct.toFixed(1)}%"></div>
              </div>
              <div class="dashboard-split-list">
                <div class="dashboard-split-row">
                  <span class="dashboard-legend-item"><span class="dashboard-swatch is-acrylic"></span> <strong>Laser Cut Acrylic</strong></span>
                  <span class="dashboard-mono">${escapeHtml(formatMoney(productionLines.acrylic.revenueCents))} <span class="dashboard-muted">(${Math.round(acrylicPct)}%)</span></span>
                </div>
                <div class="dashboard-split-row">
                  <span class="dashboard-legend-item"><span class="dashboard-swatch is-printed"></span> <strong>3D Printed</strong></span>
                  <span class="dashboard-mono">${escapeHtml(formatMoney(productionLines.printed.revenueCents))} <span class="dashboard-muted">(${Math.round(printedPct)}%)</span></span>
                </div>
                <div class="dashboard-split-row">
                  <span class="dashboard-legend-item"><span class="dashboard-swatch is-other"></span> <strong>Unclassified / Other</strong></span>
                  <span class="dashboard-mono">${escapeHtml(formatMoney(productionLines.other.revenueCents))} <span class="dashboard-muted">(${Math.round(otherPct)}%)</span></span>
                </div>
              </div>
            </article>
          </div>
        </section>

        <section class="dashboard-main-grid">
          <article class="dashboard-card dashboard-products-card">
            <div class="dashboard-card-head">
              <div>
                <h2>Sales by SKU</h2>
                <p id="dashboardProductCount" class="dashboard-card-sub">${escapeHtml(formatInteger(sortedProducts.length))} ${sortedProducts.length === 1 ? "product" : "products"} sold in the selected period</p>
              </div>
              <label class="dashboard-sort-field">
                <span>Sort</span>
                <select id="dashboardProductSort">
                  <option value="revenue" ${state.productSort === "revenue" ? "selected" : ""}>Revenue</option>
                  <option value="units" ${state.productSort === "units" ? "selected" : ""}>Units Sold</option>
                  <option value="orders" ${state.productSort === "orders" ? "selected" : ""}>Orders</option>
                </select>
              </label>
            </div>
            <div class="dashboard-table-wrap dashboard-products-scroll" role="region" aria-label="Sales by SKU" tabindex="0">
              ${sortedProducts.length ? `
                <table class="dashboard-table">
                  <thead>
                    <tr>
                      <th>Product / SKU</th>
                      <th>Channel</th>
                      <th>Line</th>
                      <th class="is-num">Orders</th>
                      <th class="is-num">Units</th>
                      <th class="is-num">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${sortedProducts.map((product) => `
                      <tr>
                        <td class="dashboard-product-title">
                          ${escapeHtml(product.title)}
                          <span class="dashboard-product-sku">${product.sku ? `SKU ${escapeHtml(product.sku)}` : "No SKU"}</span>
                        </td>
                        <td>
                          <span class="dashboard-legend-item">
                            <span class="dashboard-swatch ${product.marketplace === "amazon" ? "is-amazon" : "is-etsy"}"></span>
                            ${product.marketplace === "amazon" ? "Amazon" : "Etsy"}
                          </span>
                        </td>
                        <td>
                          <span class="dashboard-line-pill">${product.productionMethod === "acrylic" ? "Acrylic" : product.productionMethod === "printed" ? "3D Printed" : "Other"}</span>
                        </td>
                        <td class="is-num dashboard-mono">${escapeHtml(formatInteger(product.orders))}</td>
                        <td class="is-num dashboard-mono">${escapeHtml(formatInteger(product.units))}</td>
                        <td class="is-num dashboard-mono is-strong">${escapeHtml(formatMoney(product.revenueCents))}</td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              ` : `<p class="dashboard-empty-note">No product sales found for the selected period and channel.</p>`}
            </div>
          </article>

          <article class="dashboard-card dashboard-health-card">
            <div class="dashboard-card-head">
              <div>
                <h2>Fulfillment &amp; Sync Health</h2>
                <p class="dashboard-card-sub">Live open-order deadlines &amp; automated jobs</p>
              </div>
            </div>

            <div class="dashboard-health-section">
              <p class="dashboard-health-label">Ship-By Urgency (Open Units)</p>
              <div class="dashboard-urgency-grid">
                ${renderShipByTiles(queue.shipByItems || queue.shipBy)}
              </div>
            </div>

            <div class="dashboard-refund-box">
              <div>
                <div class="dashboard-refund-title">Cancellations &amp; Refunds</div>
                <div class="dashboard-muted">${escapeHtml(formatInteger(refunds.count))} orders · ${escapeHtml(formatMoney(refunds.amountCents))}</div>
              </div>
              <strong class="dashboard-mono">${escapeHtml(refunds.ratePct.toFixed(1))}%</strong>
            </div>

            <div class="dashboard-health-section">
              <p class="dashboard-health-label">Scheduled Background Jobs</p>
              <div class="dashboard-job-row">
                <div>
                  <div class="dashboard-refund-title">Order Import (Every 10m)</div>
                  <div class="dashboard-muted">${escapeHtml(describeOrderImportJob(lastOrderImport))}</div>
                </div>
                ${renderJobPill(lastOrderImport)}
              </div>
              <div class="dashboard-job-row">
                <div>
                  <div class="dashboard-refund-title">Sales Metrics Sync (Hourly)</div>
                  <div class="dashboard-muted">${escapeHtml(describeSalesSyncJob(lastSalesSync, data?.syncState))}</div>
                </div>
                ${renderJobPill(lastSalesSync)}
              </div>
            </div>
          </article>
        </section>
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    if (!root) return;
    teardownPickerListeners();

    const refreshBtn = root.querySelector("#dashboardRefreshButton");
    refreshBtn?.addEventListener("click", () => {
      void (onRefresh
        ? onRefresh()
        : load({ force: true, showWorkingDialog: true, restoreFocusSelector: "#dashboardRefreshButton" }));
    });

    root.querySelector("#dashboardRetryButton")?.addEventListener("click", () => {
      void load({ force: true, showWorkingDialog: true, restoreFocusSelector: "#dashboardRefreshButton" });
    });

    root.querySelectorAll("[data-dashboard-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextRange = btn.dataset.dashboardRange;
        if (!nextRange || state.refreshing) return;
        const wasOpen = state.pickerOpen;
        state.pickerOpen = false;
        state.pickingEnd = false;
        if (nextRange === state.range) {
          if (wasOpen) render();
          return;
        }
        state.range = nextRange;
        void load({ force: true });
      });
    });

    const customRangeBtn = root.querySelector("#dashboardCustomRangeButton");
    customRangeBtn?.addEventListener("click", () => {
      if (state.refreshing) return;
      if (state.pickerOpen) {
        closePicker({ restoreFocus: true });
      } else {
        openPicker();
      }
    });

    if (state.pickerOpen) {
      const popover = root.querySelector("#dashboardDateRangePopover");
      if (popover) {
        const rect = popover.getBoundingClientRect();
        if (rect.left < 12) {
          popover.classList.add("is-align-left");
        }
      }
      const todayKey = getLocalTodayKey();

      const onKeyDown = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closePicker({ restoreFocus: true });
        }
      };
      const onPointerDown = (event) => {
        if (popover?.contains(event.target) || customRangeBtn?.contains(event.target)) return;
        closePicker({ restoreFocus: false });
      };
      document.addEventListener("keydown", onKeyDown);
      document.addEventListener("pointerdown", onPointerDown);
      detachDocumentListeners = () => {
        document.removeEventListener("keydown", onKeyDown);
        document.removeEventListener("pointerdown", onPointerDown);
      };

      root.querySelectorAll("[data-cal-preset]").forEach((presetBtn) => {
        presetBtn.addEventListener("click", () => {
          const start = presetBtn.dataset.presetStart;
          const end = presetBtn.dataset.presetEnd;
          if (!start || !end) return;
          state.draftStart = start;
          state.draftEnd = end;
          state.pickingEnd = false;
          state.pickerError = null;
          const anchor = parseDateKey(end);
          if (anchor) {
            state.viewYear = anchor.year;
            state.viewMonth = anchor.month;
          }
          render();
        });
      });

      const startInput = root.querySelector("#dashboardCustomStartInput");
      const endInput = root.querySelector("#dashboardCustomEndInput");
      startInput?.addEventListener("change", () => {
        state.draftStart = startInput.value || null;
        if (!state.draftEnd && state.draftStart) {
          state.draftEnd = state.draftStart;
        }
        state.pickingEnd = false;
        state.pickerError = validateCustomDraft(state.draftStart, state.draftEnd, todayKey);
        const anchor = parseDateKey(state.draftEnd || state.draftStart);
        if (anchor) {
          state.viewYear = anchor.year;
          state.viewMonth = anchor.month;
        }
        render();
      });
      endInput?.addEventListener("change", () => {
        state.draftEnd = endInput.value || null;
        state.pickingEnd = false;
        state.pickerError = validateCustomDraft(state.draftStart, state.draftEnd, todayKey);
        const anchor = parseDateKey(state.draftEnd);
        if (anchor) {
          state.viewYear = anchor.year;
          state.viewMonth = anchor.month;
        }
        render();
      });

      root.querySelector("#dashboardCalPrevButton")?.addEventListener("click", () => {
        const prev = addMonths(state.viewYear, state.viewMonth, -1);
        state.viewYear = prev.year;
        state.viewMonth = prev.month;
        render();
      });

      root.querySelector("#dashboardCalNextButton")?.addEventListener("click", () => {
        const next = addMonths(state.viewYear, state.viewMonth, 1);
        const todayParsed = parseDateKey(todayKey);
        if (
          todayParsed
          && (next.year > todayParsed.year
            || (next.year === todayParsed.year && next.month > todayParsed.month))
        ) {
          return;
        }
        state.viewYear = next.year;
        state.viewMonth = next.month;
        render();
      });

      const dayButtons = [...root.querySelectorAll(".dashboard-cal-day[data-cal-date]")];
      const applyHoverPreview = (hoverDate) => {
        if (!state.pickingEnd || !state.draftStart) return;
        const low = hoverDate < state.draftStart ? hoverDate : state.draftStart;
        const high = hoverDate < state.draftStart ? state.draftStart : hoverDate;
        for (const dayBtn of dayButtons) {
          const d = dayBtn.dataset.calDate;
          dayBtn.classList.toggle("is-preview-range", Boolean(d && d > low && d < high));
          dayBtn.classList.toggle("is-preview-end", Boolean(d && d === hoverDate && d !== state.draftStart));
        }
      };
      const clearHoverPreview = () => {
        for (const dayBtn of dayButtons) {
          dayBtn.classList.remove("is-preview-range", "is-preview-end");
        }
      };

      for (const dayBtn of dayButtons) {
        dayBtn.addEventListener("click", () => {
          const clicked = dayBtn.dataset.calDate;
          if (!clicked) return;
          if (!state.pickingEnd) {
            state.draftStart = clicked;
            state.draftEnd = null;
            state.pickingEnd = true;
            state.pickerError = null;
          } else {
            const low = clicked < state.draftStart ? clicked : state.draftStart;
            const high = clicked < state.draftStart ? state.draftStart : clicked;
            state.draftStart = low;
            state.draftEnd = high;
            state.pickingEnd = false;
            state.pickerError = validateCustomDraft(low, high, todayKey);
          }
          render();
        });
        dayBtn.addEventListener("mouseenter", () => {
          if (dayBtn.disabled) return;
          applyHoverPreview(dayBtn.dataset.calDate);
        });
      }
      root.querySelector(".dashboard-cal-months")?.addEventListener("mouseleave", clearHoverPreview);

      root.querySelector("#dashboardCustomRangeCancel")?.addEventListener("click", () => {
        closePicker({ restoreFocus: true });
      });

      root.querySelector("#dashboardCustomRangeApply")?.addEventListener("click", () => {
        const start = state.draftStart;
        const end = state.pickingEnd ? state.draftStart : state.draftEnd;
        const validationError = validateCustomDraft(start, end, todayKey);
        if (validationError) {
          state.pickerError = validationError;
          render();
          return;
        }
        state.customStart = start;
        state.customEnd = end;
        state.range = "custom";
        state.pickerOpen = false;
        state.pickingEnd = false;
        state.pickerError = null;
        teardownPickerListeners();
        void load({
          force: true,
          showWorkingDialog: true,
          restoreFocusSelector: "#dashboardCustomRangeButton",
        });
      });
    }

    root.querySelectorAll("[data-dashboard-channel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextChannel = btn.dataset.dashboardChannel;
        if (!nextChannel || nextChannel === state.channel || state.refreshing) return;
        state.channel = nextChannel;
        void load({ force: true });
      });
    });

    root.querySelectorAll("[data-dashboard-metric]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMetric = btn.dataset.dashboardMetric;
        if (!nextMetric || nextMetric === state.metric) return;
        state.metric = nextMetric;
        render();
      });
    });

    const sortSelect = root.querySelector("#dashboardProductSort");
    sortSelect?.addEventListener("change", () => {
      state.productSort = sortSelect.value || "revenue";
      render();
    });

    const tooltip = root.querySelector("#dashboardChartTooltip");
    const series = state.data?.series || [];
    const metricKey = state.metric === "revenue" ? "revenueCents" : state.metric === "orders" ? "orders" : "units";
    const fmt = (v) => (state.metric === "revenue" ? formatExactMoney(v) : formatInteger(v));
    root.querySelectorAll(".dashboard-bar-group").forEach((group) => {
      const updateTooltip = () => {
        const pt = series[Number(group.dataset.pointIndex)];
        if (!pt || !tooltip) return;
        const e = state.channel === "amazon" ? 0 : Number(pt.etsy?.[metricKey] || 0);
        const a = state.channel === "etsy" ? 0 : Number(pt.amazon?.[metricKey] || 0);
        tooltip.textContent = state.channel === "all"
          ? `${pt.label}: ${fmt(e + a)} (Etsy ${fmt(e)} · Amazon ${fmt(a)})`
          : `${pt.label}: ${fmt(e + a)}`;
      };
      group.addEventListener("mouseenter", updateTooltip);
      group.addEventListener("focus", updateTooltip);
    });
  }

  async function load({ force = false, showWorkingDialog = false, restoreFocusSelector = null, throwOnError = false } = {}) {
    const token = getAccessToken?.();
    if (!token) return;
    if (!force && state.data && state.loadedKey === currentKey()) {
      render();
      return;
    }
    if (showWorkingDialog && state.refreshing) {
      return;
    }

    state.controller?.abort();
    const controller = new AbortController();
    state.controller = controller;
    const requestId = ++state.requestId;
    state.loading = true;
    state.refreshing = Boolean(showWorkingDialog);
    state.error = null;
    if (!throwOnError) {
      render();
    }

    if (showWorkingDialog) {
      dialogs.start?.({
        title: "Refreshing Dashboard",
        description: "Loading the latest business metrics from the database.",
        progressLabel: "Loading sales and fulfillment metrics...",
      });
    }

    let failed = false;
    try {
      const payload = await runAuthenticatedRequest(
        (activeToken) => fetchMetrics({
          range: state.range,
          startDate: state.range === "custom" ? state.customStart : null,
          endDate: state.range === "custom" ? state.customEnd : null,
          channel: state.channel,
          accessToken: activeToken,
          signal: controller.signal,
        }),
        {
          accessToken: token,
          onAccessToken,
        },
      );
      if (requestId !== state.requestId) return;
      state.data = payload;
      state.loadedKey = currentKey();
      state.error = null;
      if (showWorkingDialog) {
        dialogs.close?.();
      }
    } catch (error) {
      if (requestId !== state.requestId || error?.name === "AbortError") return;
      failed = true;
      if (isAuthenticationError(error)) {
        if (showWorkingDialog) dialogs.close?.();
        onAuthenticationRequired?.();
        if (throwOnError) throw error;
        return;
      }
      const message = error instanceof Error && error.message
        ? error.message
        : "Unable to load dashboard metrics. Please try again.";
      state.error = message;
      if (showWorkingDialog) {
        if (restoreFocusSelector) {
          dialogs.onClose?.(() => root?.querySelector(restoreFocusSelector)?.focus());
        }
        dialogs.error?.(
          new Error(`${message} Click Refresh or Retry to try again.`),
          "Unable to load dashboard metrics. Click Refresh or Retry to try again.",
        );
      }
      if (throwOnError) throw error;
    } finally {
      if (requestId === state.requestId) {
        state.loading = false;
        state.refreshing = false;
        if (state.controller === controller) state.controller = null;
        render();
        if (!failed && showWorkingDialog && restoreFocusSelector) {
          root?.querySelector(restoreFocusSelector)?.focus();
        }
      }
    }
  }

  function isLoaded() {
    return Boolean(state.data || state.loadedKey || state.error);
  }

  function isBusy() {
    return Boolean(state.loading || state.refreshing);
  }

  function refresh(options = {}) {
    return load({ force: true, showWorkingDialog: false, throwOnError: true, ...options });
  }

  function open() {
    render();
    return load({ force: false });
  }

  function reset() {
    teardownPickerListeners();
    state.controller?.abort();
    state.controller = null;
    state.requestId += 1;
    state.loading = false;
    state.refreshing = false;
    state.pickerOpen = false;
    state.pickingEnd = false;
    state.pickerError = null;
    state.error = null;
    state.data = null;
    state.loadedKey = null;
    if (root) root.innerHTML = "";
  }

  return { open, load, refresh, isLoaded, isBusy, syncRefreshButton, reset };
}
