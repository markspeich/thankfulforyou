// The "Sales by listing" part of the Amazon Ads page: total Amazon sales beside what the ads cost and sold.
import { photoButtonMarkup } from "./photo-viewer.js";

const SHORT_COUNT = 10;
const WEEKS = 52;
const SERIES = [["totalSalesCents", "Total sales", "is-total"], ["adSalesCents", "Ad sales", "is-ads"], ["adSpendCents", "Ad cost", "is-cost"]];
const CHART = { width: 900, height: 250, left: 58, right: 16, top: 14, bottom: 30 };

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const count = (value) => value.toLocaleString("en-US");
const plural = (value, word) => `${count(value)} ${word}${value === 1 ? "" : "s"}`;
const addDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** Weeks run from Monday to Sunday, like on the dashboard, so the newest one is the last that is over. */
const lastSunday = (day) => addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());
const formatDay = (day, options = {}) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...options });

/** Ad cost as a share of all sales, not only of ad sales (which is ACOS). */
export function costShare({ adSpendCents, totalSalesCents }) {
  if (adSpendCents === null) return "";
  if (!totalSalesCents) return adSpendCents ? "No sales" : "";
  return `${((adSpendCents / totalSalesCents) * 100).toFixed(1)}%`;
}
/** The change from the period before, in words. */
export function salesChange({ totalSalesCents, previousSalesCents }) {
  if (previousSalesCents === null || previousSalesCents === undefined || (!previousSalesCents && !totalSalesCents)) return "";
  if (!previousSalesCents) return "None in the period before";
  const percent = Math.round(((totalSalesCents - previousSalesCents) / previousSalesCents) * 100);
  return percent ? `${percent > 0 ? "Up" : "Down"} ${count(Math.abs(percent))}% from ${money(previousSalesCents)}` : `Same as before, ${money(previousSalesCents)}`;
}
const niceStep = (highest) => { const rough = highest / 4; const power = 10 ** Math.floor(Math.log10(rough)); return [1, 2, 2.5, 5, 10].find((step) => step * power >= rough) * power; };

export function createAmazonAdsSales({ view, request, onAuthenticationError }) {
  let epoch = 0;
  let period = null; // the days the page shows
  let result = null;
  let problem = "";
  let showsAll = false;
  let openKey = null;
  let weekly = null; // { key, rows, ads } or { key, problem }

  const node = () => view.querySelector("[data-sales]");
  const isShown = (days) => result && result.from === days.from && result.to === days.to;

  /** Reads what the page shows. `fresh` also replaces numbers it already has. */
  async function load(days, { fresh = false } = {}) {
    period = days;
    if (!fresh && isShown(days)) { render(); return; }
    const requestEpoch = ++epoch;
    problem = "";
    render();
    try {
      const next = await request({ action: "salesByListing", from: days.from, to: days.to });
      if (requestEpoch !== epoch) return;
      result = next.salesByListing;
    } catch (error) {
      if (requestEpoch !== epoch) return;
      if (onAuthenticationError(error)) return;
      problem = error.message;
    }
    render();
    if (openKey && !problem) await loadWeeks(openKey);
  }

  async function loadWeeks(key) {
    const requestEpoch = epoch;
    const to = lastSunday(period.to);
    if (weekly?.key !== key) weekly = null;
    render();
    const firstDay = addDays(to, 1 - WEEKS * 7);
    const start = result.sales.firstDay;
    let next;
    try {
      const { salesByListing } = await request({ action: "salesByListing", from: firstDay < start ? start : firstDay, to, by: "week", listing: key });
      next = { key, rows: salesByListing.rows, ads: salesByListing.ads };
    } catch (error) {
      if (requestEpoch !== epoch || openKey !== key) return;
      if (onAuthenticationError(error)) return;
      next = { key, problem: error.message };
    }
    if (requestEpoch !== epoch || openKey !== key) return;
    weekly = next;
    render();
  }

  const cell = (label, value, note = "") => (value === "" ? '<td role="cell"></td>' : `<td role="cell" data-label="${label}" class="is-num"><span>${value}${note ? `<span class="catalog-sku">${escapeHtml(note)}</span>` : ""}</span></td>`);
  const withoutAds = (row) => (row.adSalesCents === null ? [""] : row.withoutAdsCents === null ? ["Can't tell", "Ads credited with more"] : [money(row.withoutAdsCents)]);
  const amountCells = (row) => [
    cell("Total sales", money(row.totalSalesCents), salesChange(row)),
    cell("Orders", count(row.orders), row.units === row.orders ? "" : plural(row.units, "unit")),
    cell("Ad sales", row.adSalesCents === null ? "" : money(row.adSalesCents)),
    cell("Without ads", ...withoutAds(row)),
    cell("Ad cost", row.adSpendCents === null ? "" : money(row.adSpendCents)),
    cell("Ad cost share", costShare(row)),
  ].join("");
  const HEADS = [["Total sales", "All Amazon sales, with and without ads"], ["Orders"], ["Ad sales", "Sales Amazon credits to the ads"], ["Without ads", "Total sales minus ad sales. An estimate"], ["Ad cost"], ["Ad cost share", "Ad cost as a share of total sales"]];
  const heads = (first, before = "") => `<thead role="rowgroup"><tr role="row">${before}<th scope="col" role="columnheader">${first}</th>${HEADS.map(([label, title]) => `<th scope="col" role="columnheader" class="is-num"${title ? ` title="${title}"` : ""}>${label}</th>`).join("")}</tr></thead>`;

  const picture = (row) => `<td role="cell" class="ads-picture">${row.imageUrl ? photoButtonMarkup(row.imageUrl, `Main photo of ${row.title}`, { className: "catalog-photo" }) : '<span class="catalog-photo is-empty" aria-hidden="true"></span>'}</td>`;

  function listingRow(row) {
    const isOpen = row.key === openKey;
    const notes = [row.skus.length ? `SKU ${row.skus.join(", ")}` : "", row.isListed ? "" : "Not on Amazon now", row.fulfilledByAmazon ? "Shipped by Amazon, so sales may be missing" : ""].filter(Boolean).join(" · ");
    return `<tr role="row" class="${isOpen ? "is-picked" : ""}" data-sales-row="${escapeHtml(row.key)}">${picture(row)}<th scope="row" role="rowheader"><button type="button" class="catalog-title ads-pick" data-sales-open="${escapeHtml(row.key)}" aria-expanded="${isOpen}">${escapeHtml(row.title)}</button><span class="catalog-sku">${escapeHtml(notes)}</span></th>${amountCells(row)}</tr>`
      + (isOpen ? `<tr role="row" class="ads-weeks-row"><td role="cell" colspan="${HEADS.length + 2}">${weeksView(row)}</td></tr>` : "");
  }

  function chart(rows) {
    const highest = Math.max(...rows.flatMap((row) => SERIES.map(([name]) => row[name] || 0)));
    if (!highest) return '<p class="catalog-empty">No sales or ad cost in these weeks.</p>';
    const { width, height, left, right, top, bottom } = CHART;
    const step = niceStep(highest);
    const limit = Math.ceil(highest / step) * step;
    const x = (index) => left + (rows.length === 1 ? 0.5 : index / (rows.length - 1)) * (width - left - right);
    const y = (cents) => top + (1 - cents / limit) * (height - top - bottom);
    const grid = Array.from({ length: Math.round(limit / step) + 1 }, (_, index) => index * step).map((cents) => `<line x1="${left}" x2="${width - right}" y1="${y(cents)}" y2="${y(cents)}" class="ads-chart-grid" /><text x="${left - 8}" y="${y(cents) + 4}" text-anchor="end">${escapeHtml(`$${count(cents / 100)}`)}</text>`).join("");
    const every = Math.ceil(rows.length / 8);
    const days = rows.map((row, index) => ((rows.length - 1 - index) % every ? "" : `<text x="${x(index)}" y="${height - 8}" text-anchor="${index === rows.length - 1 && rows.length > 1 ? "end" : "middle"}">${formatDay(row.from)}</text>`)).join("");
    // A line breaks where there are no ad results, so missing never looks like zero.
    const lines = SERIES.map(([name, , style]) => {
      let isDrawing = false;
      const path = rows.map((row, index) => {
        if (row[name] === null) { isDrawing = false; return ""; }
        const point = `${isDrawing ? "L" : "M"}${x(index).toFixed(1)} ${y(row[name]).toFixed(1)}`;
        isDrawing = true;
        return point;
      }).join("");
      const lone = rows.map((row, index) => (row[name] !== null && (rows[index - 1]?.[name] ?? null) === null && (rows[index + 1]?.[name] ?? null) === null ? `<circle cx="${x(index)}" cy="${y(row[name])}" r="4" class="${style}" />` : "")).join("");
      return `<path d="${path}" class="${style}" />${lone}`;
    }).join("");
    return `<div class="ads-chart"><ul class="ads-legend">${SERIES.map(([, label, style]) => `<li><span class="ads-key ${style}"></span>${label}</li>`).join("")}</ul>
      <div class="ads-chart-scroll"><div class="ads-chart-plot"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Total sales, ad sales, and ad cost by week. The table below has the same numbers." data-sales-chart data-left="${left}" data-right="${right}">${grid}${days}<line class="ads-chart-cursor" y1="${top}" y2="${height - bottom}" x1="0" x2="0" data-cursor hidden />${lines}</svg><div class="ads-chart-tip" data-tip hidden></div></div></div></div>`;
  }

  function weeksView(row) {
    if (weekly?.key !== row.key) return '<p class="catalog-empty" role="status">Loading the weeks...</p>';
    if (weekly.problem) return `<p class="catalog-empty" role="alert">The weeks could not be read. ${escapeHtml(weekly.problem)}</p><button type="button" class="catalog-button" data-sales-weeks-retry>Try again</button>`;
    const { rows, ads } = weekly;
    const adsNote = ads.firstDay ? `Saved ad results start ${formatDay(ads.firstDay, { year: "numeric" })}, so earlier weeks show only total sales.` : "There are no saved ad results per listing yet, so only total sales show.";
    return `<div class="ads-weeks"><p>If total sales rise once ads run, the ads are probably adding sales. If ad sales rise while the total stays flat, you may be paying for sales you would get anyway. Seasons, prices, and reviews change sales too.</p>
      ${chart(rows)}<p class="catalog-muted">${escapeHtml(adsNote)}</p>
      <details><summary>Show the numbers by week</summary><div class="catalog-table-wrap"><table class="catalog-table" role="table" aria-label="Weeks of ${escapeHtml(row.title)}">${heads("Week")}<tbody role="rowgroup">${[...rows].reverse().map((week) => `<tr role="row"><th scope="row" role="rowheader">${formatDay(week.from)} to ${formatDay(week.to)}</th>${amountCells(week)}</tr>`).join("")}</tbody></table></div></details></div>`;
  }

  function body() {
    if (problem) return `<p class="catalog-empty" role="alert">Sales by listing could not be read. ${escapeHtml(problem)}</p><div class="ads-more"><button type="button" class="catalog-button" data-sales-retry>Try again</button></div>`;
    if (!result || !isShown(period)) return '<p class="catalog-empty" role="status">Loading sales by listing...</p>';
    const { rows, all, ads } = result;
    const openIndex = rows.findIndex(({ key }) => key === openKey);
    const canShorten = rows.length > SHORT_COUNT + 1;
    const shown = canShorten && !showsAll ? rows.filter((row, index) => index < SHORT_COUNT || index === openIndex) : rows;
    const notes = [
      all.adSalesCents === null ? `Amazon's ad results per listing are not ready for these days, so the ad columns are empty.${ads.problem ? ` ${escapeHtml(ads.problem)}` : " The app asks for them every hour."}` : "",
      rows.some(({ fulfilledByAmazon }) => fulfilledByAmazon) ? "Orders that Amazon ships itself may be missing from total sales." : "",
    ].filter(Boolean);
    return `${notes.map((note) => `<p class="ads-intro">${note}</p>`).join("")}<div class="catalog-table-wrap"><table class="catalog-table" role="table" aria-label="Sales by listing">${heads("Listing", '<th scope="col" role="columnheader" class="ads-picture"><span class="catalog-visually-hidden">Main photo</span></th>')}<tbody role="rowgroup"><tr role="row" class="ads-all-row"><td role="cell" class="ads-picture"></td><th scope="row" role="rowheader"><span class="catalog-title">All listings</span></th>${amountCells(all)}</tr>${shown.map(listingRow).join("")}</tbody></table></div>
      ${canShorten ? `<div class="ads-more"><p class="catalog-muted">Showing ${count(shown.length)} of ${count(rows.length)}, most sales first.</p><button type="button" class="catalog-button" data-sales-all aria-expanded="${showsAll}">${showsAll ? "Show fewer listings" : "Show all listings"}</button></div>` : ""}`;
  }

  function render() {
    const target = node();
    if (!target || !period) return;
    const focused = target.contains(document.activeElement) ? document.activeElement : null;
    const selector = focused?.dataset.salesOpen ? `[data-sales-open="${CSS.escape(focused.dataset.salesOpen)}"]` : focused?.hasAttribute("data-sales-all") ? "[data-sales-all]" : "";
    const isListOpen = target.querySelector("details")?.open;
    target.innerHTML = body();
    // On a phone the chart is wider than the screen, and the newest weeks matter most.
    const chartScroll = target.querySelector(".ads-chart-scroll");
    if (chartScroll) chartScroll.scrollLeft = chartScroll.scrollWidth;
    if (isListOpen && target.querySelector("details")) target.querySelector("details").open = true;
    if (selector) target.querySelector(selector)?.focus({ preventScroll: true });
  }

  function onClick(target) {
    const button = target.closest("button");
    const row = target.closest("[data-sales-row]");
    if (row && (!button || button.dataset.salesOpen)) {
      const key = row.dataset.salesRow;
      openKey = openKey === key ? null : key;
      if (openKey) void loadWeeks(openKey);
      else render();
    }
    if (button?.hasAttribute("data-sales-all")) { showsAll = !showsAll; render(); }
    if (button?.hasAttribute("data-sales-retry")) void load(period, { fresh: true });
    if (button?.hasAttribute("data-sales-weeks-retry")) { weekly = null; void loadWeeks(openKey); }
  }

  // The numbers of the week under the pointer. The table below the chart has them for the keyboard.
  function onPointer(event) {
    const plot = event.target.closest?.(".ads-chart-plot");
    if (!plot || !weekly?.rows) { for (const shown of view.querySelectorAll("[data-tip], [data-cursor]")) shown.toggleAttribute("hidden", true); return; }
    const box = plot.querySelector("svg").getBoundingClientRect();
    const scale = box.width / CHART.width;
    const inner = CHART.width - CHART.left - CHART.right;
    const last = weekly.rows.length - 1;
    const index = Math.max(0, Math.min(last, Math.round((((event.clientX - box.left) / scale - CHART.left) / inner) * last)));
    const at = CHART.left + (last ? index / last : 0.5) * inner;
    const week = weekly.rows[index];
    const cursor = plot.querySelector("[data-cursor]");
    cursor.setAttribute("x1", at);
    cursor.setAttribute("x2", at);
    cursor.removeAttribute("hidden");
    const tip = plot.querySelector("[data-tip]");
    tip.innerHTML = `<p>${formatDay(week.from)} to ${formatDay(week.to)}</p>${SERIES.map(([name, label, style]) => `<p><span class="ads-key ${style}"></span><strong>${week[name] === null ? "Not saved" : money(week[name])}</strong> ${label}</p>`).join("")}`;
    tip.hidden = false;
    tip.style.left = `${Math.max(0, Math.min(box.width - tip.offsetWidth, at * scale + (at > CHART.width / 2 ? -tip.offsetWidth - 12 : 12)))}px`;
  }
  view.addEventListener("pointermove", onPointer);
  view.addEventListener("pointerdown", onPointer);
  view.addEventListener("pointerleave", onPointer);

  return {
    load, render, onClick,
    reset() { epoch += 1; period = null; result = null; problem = ""; showsAll = false; openKey = null; weekly = null; },
  };
}
