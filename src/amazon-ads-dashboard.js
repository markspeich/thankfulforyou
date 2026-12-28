// The dashboard of the Amazon Ads section: whether the ads are changing over time, on numbers the app already saved.
import { describeChange } from "./amazon-ads-controls.js";
import { createDateRangeFilter } from "./date-range-filter.js";

// Fewer weeks than this would be a few loose points, so short periods also show 12 weeks.
const MIN_WEEKS = 12;
const LINES_SHOWN = 8;
const COLORS = 8;
const ACOS = { width: 900, height: 400, left: 82, right: 84, top: 112, bottom: 30, noSales: 52, over: 84 };
const BARS = { width: 440, height: 240, left: 56, right: 8, top: 12, bottom: 28 };
// Closer than this, two markers would cover each other.
const MARKER_WIDTH = 38;
const DAY_MS = 86_400_000;

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const count = (value) => value.toLocaleString("en-US");
const plural = (value, word) => `${count(value)} ${word}${value === 1 ? "" : "s"}`;
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const dollars = (cents) => `$${count(Math.round(cents / 100))}`;
const formatDay = (day, options = {}) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...options });
const span = ({ from, to }) => (from === to ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`);
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/** Spend as a percentage of ad sales. Null without ad sales, which is never the same as 0%. */
export const acosOf = (sums) => (sums?.salesCents > 0 ? (sums.spendCents / sums.salesCents) * 100 : null);
/** ACOS in words. `sums` is null when it is not known. */
export function acosText(sums, unknown = "Not saved") {
  if (!sums) return unknown;
  const percent = acosOf(sums);
  return percent !== null ? `${percent.toFixed(1)}%` : sums.spendCents > 0 ? "No sales" : "No spend";
}
/** The change of an amount. Periods of different lengths are compared per day. */
export function changeText(now, then) {
  if (now.value === null || then.value === null) return "";
  const isPerDay = now.days !== then.days;
  const [current, earlier] = isPerDay ? [now.value / now.days, then.value / then.days] : [now.value, then.value];
  if (!earlier) return current ? "None before" : "";
  const percent = Math.round((current / earlier - 1) * 100);
  const was = isPerDay ? `${money(earlier)} a day` : money(earlier);
  return percent ? `${percent > 0 ? "Up" : "Down"} ${count(Math.abs(percent))}% from ${was}${isPerDay ? `, now ${money(current)}` : ""}` : `Same as before, ${was}`;
}
const niceStep = (highest) => { const rough = highest / 4; const power = 10 ** Math.floor(Math.log10(rough)); return [1, 2, 2.5, 5, 10].find((step) => step * power >= rough) * power; };

/** Puts change days that would overlap on the chart into one marker. */
export function groupMarkers(days, x) {
  const groups = [];
  for (const day of days) {
    const last = groups.at(-1);
    if (last && x(day.day) - last.x < MARKER_WIDTH) last.days.push(day);
    else groups.push({ x: x(day.day), days: [day] });
  }
  return groups;
}

/** The weeks to draw for a period: those it touches, and at least 12. */
export function weeksFor(weeks, { from, to }) {
  const end = weeks.findLastIndex((week) => week.from <= to) + 1;
  const first = weeks.findIndex((week) => week.to >= from);
  return weeks.slice(Math.max(0, Math.min(first < 0 ? end : first, end - MIN_WEEKS)), end);
}

/** `run` shows the working and error dialogs and resolves to the answer, or null after a failure. */
export function createAmazonAdsDashboard({ view, request, run, onAuthenticationError }) {
  let epoch = 0;
  let data = null;
  let dataKey = ""; // the choice of days that `data` answers
  let isLoading = false;
  let problem = "";
  let compare = "before";
  const hidden = new Set();
  let openMarker = null; // the first day of the marker whose changes are listed
  let charts = null; // what the pointer needs to find a week

  const node = () => view.querySelector("[data-dashboard]");

  const dateFilter = createDateRangeFilter({
    idPrefix: "adsDashboard", initialRange: "30d", alignLeft: true, getRoot: node,
    getRightEdge: () => view.getBoundingClientRect().right,
    getPeriod: () => data?.current && { startDate: data.current.from, endDate: data.current.to },
    render: () => render(),
    onChange({ isCustom }) {
      openMarker = null;
      void load();
      if (isCustom) node()?.querySelector("#adsDashboardCustomRangeButton")?.focus({ preventScroll: true });
    },
  });

  async function load() {
    const requestEpoch = ++epoch;
    const key = dateFilter.key();
    problem = "";
    isLoading = true;
    render();
    try {
      const { dashboard } = await request({ action: "dashboard", ...dateFilter.value() });
      if (requestEpoch !== epoch) return;
      data = dashboard;
      dataKey = key;
    } catch (error) {
      if (requestEpoch !== epoch) return;
      if (onAuthenticationError(error)) return;
      problem = error.message;
    }
    isLoading = false;
    render();
  }

  const reference = () => (compare === "start" ? data.startingLine : data.before);
  const weeksShown = () => weeksFor(data.weeks, data.current);
  /** Today alone is not a whole day yet, so it is not compared. */
  const isOnlyToday = () => data.current.from === data.today;
  /** Why there are no ad results for the chosen days. */
  const missing = () => (data.current.from > data.lastDay ? "Not in yet" : "Not saved");

  /** The campaigns that spent something in the period, or in the last 28 days without results for it, each with a color that stays its own. */
  function lines() {
    const campaigns = data.current.ads?.spendCents ? data.current.campaigns : weeksShown().findLast(({ window }) => window)?.window.campaigns || {};
    const spent = data.campaigns.map((campaign, index) => ({ ...campaign, index, sums: campaigns[campaign.id] })).filter(({ sums }) => sums?.spendCents > 0).sort((a, b) => b.sums.spendCents - a.sums.spendCents);
    const taken = new Set();
    return spent.slice(0, LINES_SHOWN).sort((a, b) => a.index - b.index).map((campaign) => {
      let color = campaign.index % COLORS;
      while (taken.has(color)) color = (color + 1) % COLORS;
      taken.add(color);
      return { ...campaign, color };
    });
  }

  function tiles() {
    const { current } = data;
    const before = reference();
    const { ads } = current;
    const amount = (name) => changeText({ value: ads?.[name] ?? null, days: ads?.days }, { value: before.ads?.[name] ?? null, days: before.ads?.days });
    const [now, then] = [acosOf(ads), acosOf(before.ads)];
    const acosChange = !ads || !before.ads ? "" : now !== null && then !== null ? (now.toFixed(1) === then.toFixed(1) ? "Same as before" : `${now < then ? "Down" : "Up"} from ${then.toFixed(1)}%`) : `Was ${acosText(before.ads).toLowerCase()}`;
    const totalChange = isOnlyToday() ? "" : changeText({ value: current.totalSalesCents, days: current.days }, { value: before.totalSalesCents, days: before.days });
    const share = ads && current.adDaysSalesCents ? `Ad spend is ${((ads.spendCents / current.adDaysSalesCents) * 100).toFixed(1)}% of ${ads.days === current.days ? "this" : `the sales on ${span(ads)}`}` : isOnlyToday() ? "So far today" : "";
    const tone = (text, isUpGood) => (/^(Up|Down) /.test(text) ? (text.startsWith("Up") === isUpGood ? "is-good" : "is-bad") : "");
    const list = [
      ["ACOS", acosText(ads, missing()), acosChange, tone(acosChange, false), data.target.percent ? `Target ${data.target.percent}%` : "Ad spend as a share of ad sales"],
      ["Ad spend", ads ? money(ads.spendCents) : missing(), amount("spendCents"), "", ads ? `${plural(ads.clicks, "click")}${ads.clicks ? `, ${money(ads.spendCents / ads.clicks)} each` : ""}` : ""],
      ["Ad sales", ads ? money(ads.salesCents) : missing(), amount("salesCents"), tone(amount("salesCents"), true), ads ? `${plural(ads.orders, "order")}${before.ads?.days === ads.days ? `, was ${count(before.ads.orders)}` : ""}` : ""],
      ["Total Amazon sales", current.totalSalesCents === null ? "Not saved" : money(current.totalSalesCents), totalChange, tone(totalChange, true), share],
    ];
    return `<dl class="ads-tiles ads-dash-tiles">${list.map(([name, value, change, style, note]) => `<div class="catalog-card"><dt>${name}</dt><dd>${value}</dd>${change ? `<dd class="ads-dash-change ${style}">${change}</dd>` : ""}${note ? `<dd class="catalog-muted">${note}</dd>` : ""}</div>`).join("")}</dl>`;
  }

  function notes() {
    const { current, before, startingLine, firstDay, lastDay } = data;
    const { ads } = current;
    const then = reference();
    const savedFrom = `Ad results are saved from ${formatDay(firstDay, { year: "numeric" })}`;
    const newest = `Amazon sends ad results a day or more late, and the newest are for ${formatDay(lastDay)}`;
    const isLate = ads && ads.from > current.from;
    const isShort = ads && ads.to < current.to;
    const compared = ads || current;
    const sharedDays = Math.max(0, dayNumber(compared.to < startingLine.to ? compared.to : startingLine.to) - dayNumber(compared.from > startingLine.from ? compared.from : startingLine.from) + 1);
    const isSame = compared.from === startingLine.from && compared.to === startingLine.to;
    const isUneven = (ads && then.ads && ads.days !== then.ads.days) || (!isOnlyToday() && current.totalSalesCents !== null && then.totalSalesCents !== null && current.days !== then.days);
    const list = [
      !ads ? (current.from > lastDay ? `${newest}. The ad figures for ${current.from === current.to ? "this day" : "these days"} are not in yet.` : `${savedFrom}, so there are none for these days.`) : "",
      isLate || isShort ? `${[isLate ? savedFrom : "", isShort ? newest : ""].filter(Boolean).join(". ")}. The ad figures cover ${span(ads)}.` : "",
      isOnlyToday() ? "Today is not over, so its total sales are not compared with another day." : "",
      current.totalSalesCents === null ? "Total sales are saved from Jan 1, 2026, so there is no total for these days." : "",
      compare === "before" && ads && !before.ads ? `${isLate ? "There" : `${savedFrom}, so there`} is no earlier period to compare the ads with.` : "",
      compare === "start" && !startingLine.ads ? "The days before Claude's changes are not saved, so there is nothing to compare with." : "",
      compare === "start" && startingLine.ads && sharedDays ? (isSame ? "These are the same days, so there is nothing to compare yet." : `${plural(sharedDays, "day")} ${sharedDays === 1 ? "is" : "are"} in both periods.`) : "",
      isUneven ? "The periods have different lengths, so amounts are compared per day." : "",
      ads && ads.to >= data.countingFrom ? ((days) => `Amazon keeps adding ad sales for about a week after a click, so ${span(days)} ${days.from === days.to ? "is" : "are"} still being counted.`)({ from: ads.from > data.countingFrom ? ads.from : data.countingFrom, to: ads.to }) : "",
      data.salesReadUntil ? `Total sales were last read on ${new Date(data.salesReadUntil).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}, so the last days may be too low.` : "",
      data.problem ? `The last update from Amazon had a problem. The app tries again every hour. ${data.problem}` : "",
    ].filter(Boolean);
    return list.map((note) => `<p class="ads-dash-note">${escapeHtml(note)}</p>`).join("");
  }

  const axisDays = (weeks, x, y, every, isEndAnchored) => weeks.map((week, index) => ((weeks.length - 1 - index) % every ? "" : `<text x="${x(index)}" y="${y}" text-anchor="${isEndAnchored && index === weeks.length - 1 ? "end" : "middle"}">${formatDay(week.to)}</text>`)).join("");
  /** The part of a chart that shows the numbers of the week under the pointer. */
  const plot = (name, { width, height }, label, content, extra = "") => `<div class="ads-chart-scroll"><div class="ads-chart-plot ads-dash-plot is-${name}" data-plot="${name}"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">${content}</svg>${extra}<div class="ads-chart-tip" data-tip hidden></div></div></div>`;

  function acosChart(campaigns) {
    const weeks = weeksShown().filter(({ window }) => window);
    if (!weeks.length) return `<p class="catalog-empty">There are no 28 days of saved ad results up to these days. They are saved from ${formatDay(data.firstDay, { year: "numeric" })}.</p>`;
    const { width, height, left, right, top, bottom, noSales, over } = ACOS;
    const firstX = dayNumber(weeks[0].to);
    // Up to now, the newest changes also show. Older weeks end with their own last day.
    const isNewest = weeks.at(-1) === data.weeks.at(-1);
    const changeDays = data.changeDays.filter(({ day }) => dayNumber(day) >= firstX && (isNewest || day <= weeks.at(-1).to));
    const lastX = Math.max(dayNumber(weeks.at(-1).to), ...(isNewest ? [dayNumber(data.lastDay)] : []), ...changeDays.map(({ day }) => dayNumber(day)));
    const inner = width - left - right - 36;
    const x = (day) => left + 18 + (lastX === firstX ? 0.5 : (dayNumber(day) - firstX) / (lastX - firstX)) * inner;
    const y = (percent) => top + (1 - percent / 100) * (height - top - bottom);
    // Above the scale: one line for campaigns that cost more than they sold, and one for no sales at all.
    const place = (sums) => { const percent = acosOf(sums); return percent === null ? noSales : percent > 100 ? over : y(percent); };
    const grid = [0, 20, 40, 60, 80, 100].map((percent) => `<line x1="${left}" x2="${width - right}" y1="${y(percent)}" y2="${y(percent)}" class="ads-chart-grid" /><text x="${left - 8}" y="${y(percent) + 4}" text-anchor="end">${percent}%</text>`).join("");
    const strip = `<rect x="${left}" y="${noSales - 16}" width="${width - left - right}" height="${over - noSales + 32}" rx="6" class="ads-dash-strip" /><text x="${left - 8}" y="${noSales + 4}" text-anchor="end">No sales</text><text x="${left - 8}" y="${over + 4}" text-anchor="end">Over 100%</text>`;
    const { percent: target } = data.target;
    const groups = groupMarkers(changeDays, x);
    const markerLines = groups.map((group) => `<line x1="${group.x}" x2="${group.x}" y1="26" y2="${height - bottom}" class="ads-dash-marker-line" />`).join("");
    const shown = campaigns.filter(({ id }) => !hidden.has(id));
    const seriesOf = (style, read, attributes, jitter = 0) => {
      const points = weeks.map((week) => { const sums = read(week); if (!sums || !sums.spendCents) return null; const at = place(sums); return { x: x(week.to) + (at < top - 10 ? jitter : 0), y: at, isCounting: week.isCounting, isAbove: at < top - 10 }; });
      const parts = points.map((point, index) => { const previous = points[index - 1]; return point && previous ? `<line x1="${previous.x}" y1="${previous.y}" x2="${point.x}" y2="${point.y}" class="ads-dash-line${point.isAbove || previous.isAbove ? " is-above" : point.isCounting ? " is-counting" : ""}" />` : ""; }).join("");
      const dots = points.map((point) => (point ? `<circle cx="${point.x}" cy="${point.y}" r="${style === "is-overall" ? 5 : 4}" class="${point.isCounting ? "is-counting" : ""}" />` : "")).join("");
      return `<g class="ads-dash-series ${style}" ${attributes}>${parts}${dots}</g>`;
    };
    const all = shown.map(({ id, color }, index) => seriesOf(`is-color-${color}`, ({ window }) => window.campaigns[id], `data-series="${escapeHtml(id)}"`, (index - (shown.length - 1) / 2) * 7)).join("") + seriesOf("is-overall", ({ window }) => window, 'data-series=""');
    // The two labels at the right end must not cover each other.
    const lastWindow = weeks.at(-1).window;
    const overallY = place(lastWindow);
    const labels = [{ y: overallY, lines: ["Overall", acosText(lastWindow)], style: "is-strong" }, ...(target ? [{ y: y(target), lines: ["Target", `${target}%`], style: "" }] : [])].sort((a, b) => a.y - b.y);
    if (labels[1] && labels[1].y - labels[0].y < 34) { const middle = (labels[0].y + labels[1].y) / 2; labels[0].y = middle - 17; labels[1].y = middle + 17; }
    const labelText = labels.map(({ y: at, lines: words, style }) => words.map((word, index) => `<text x="${width - right + 8}" y="${at - 2 + index * 15}" class="${style}">${word}</text>`).join("")).join("");
    const buttons = groups.map((group) => {
      const total = group.days.reduce((sum, day) => sum + day.count, 0);
      const first = group.days[0].day;
      const words = `${plural(total, "ad change")}, ${group.days.length > 1 ? span({ from: first, to: group.days.at(-1).day }) : formatDay(first)}`;
      return `<button type="button" class="ads-dash-marker" data-marker="${first}" aria-expanded="${openMarker === first}" aria-label="${words}" title="${words}" style="left:${(group.x / width) * 100}%">${count(total)}</button>`;
    }).join("");
    charts.acos = { weeks, frame: ACOS, positions: weeks.map(({ to }) => x(to)), tip: (week) => `<p>28 days ending ${formatDay(week.to)}</p><p><span class="ads-key is-overall"></span><strong>${acosText(week.window)}</strong> Overall</p>${shown.map(({ id, name, color }) => `<p><span class="ads-key is-color-${color}"></span><strong>${acosText(week.window.campaigns[id], "Too new")}</strong> ${escapeHtml(name)}</p>`).join("")}${target ? `<p>Target ${target}%</p>` : ""}${week.isCounting ? "<p>Still being counted</p>" : ""}` };
    const open = groups.find(({ days }) => days[0].day === openMarker);
    const list = open ? `<div class="ads-dash-changes" data-changes tabindex="-1"><h3>Ad changes</h3>${open.days.map((day) => `<p><strong>${formatDay(day.day, { year: "numeric" })}</strong></p><ul>${day.changes.map((change) => `<li>${escapeHtml(change.campaign || "All campaigns")}. ${escapeHtml(describeChange(change))}</li>`).join("")}</ul>${day.count > day.changes.length ? `<p class="catalog-muted">And ${count(day.count - day.changes.length)} more.</p>` : ""}`).join("")}</div>` : "";
    return plot("acos", ACOS, `ACOS over 28 days, by week, overall and per campaign${target ? `, against a target of ${target}%` : ""}. The numbers are in the tables below.`,
      `${strip}${grid}${target ? `<line x1="${left}" x2="${width - right}" y1="${y(target)}" y2="${y(target)}" class="ads-dash-target-line" />` : ""}${markerLines}${axisDays(weeks, (index) => x(weeks[index].to), height - 8, Math.ceil(weeks.length / 7))}<line class="ads-chart-cursor" y1="${noSales - 16}" y2="${height - bottom}" data-cursor hidden />${all}${labelText}`, buttons)
      + `<p class="catalog-muted">${groups.length ? "The numbers on top count the ad changes made in this app on those days. Press one to list them. " : ""}Hollow points are still being counted.</p>${list}`;
  }

  /** Ad spend beside ad sales, or total sales stacked from its two parts. */
  function barChart(name, label, parts, { isStacked = false } = {}) {
    const weeks = weeksShown();
    const { width, height, left, right, top, bottom } = BARS;
    const heights = weeks.map((week) => (isStacked ? (week.totalSalesCents ?? 0) : Math.max(week.spendCents, week.salesCents)));
    const highest = Math.max(0, ...heights);
    if (!highest) return '<p class="catalog-empty">Nothing in these weeks.</p>';
    const step = niceStep(highest);
    const limit = Math.ceil(highest / step) * step;
    const slot = (width - left - right) / weeks.length;
    const x = (index) => left + slot * (index + 0.5);
    const y = (cents) => top + (1 - cents / limit) * (height - top - bottom);
    const grid = Array.from({ length: Math.round(limit / step) + 1 }, (_, index) => index * step).map((cents) => `<line x1="${left}" x2="${width - right}" y1="${y(cents)}" y2="${y(cents)}" class="ads-chart-grid" /><text x="${left - 8}" y="${y(cents) + 4}" text-anchor="end">${dollars(cents)}</text>`).join("");
    const bar = (at, size, from, to, style, isTop) => {
      const [low, high] = [y(from), y(to)];
      if (low - high <= 0) return "";
      const round = isTop ? Math.min(4, low - high, size / 2) : 0;
      return `<path d="M${at} ${low}V${high + round}Q${at} ${high} ${at + round} ${high}H${at + size - round}Q${at + size} ${high} ${at + size} ${high + round}V${low}Z" class="ads-dash-bar ${style}" />`;
    };
    const bars = weeks.map((week, index) => {
      const drawn = isStacked
        ? (() => {
          const size = Math.min(22, slot * 0.62);
          const at = x(index) - size / 2;
          const { totalSalesCents: total, salesCents: ads } = week;
          if (total === null) return "";
          // More ad sales than total sales can't be split.
          if (ads > total) return bar(at, size, 0, total, "is-unknown", true);
          const gap = ads && total > ads ? Math.min((2 / (height - top - bottom)) * limit, total - ads) : 0;
          return bar(at, size, 0, ads, "is-ads", total === ads) + bar(at, size, ads + gap, total, "is-total", true);
        })()
        : (() => { const size = Math.min(12, slot * 0.36); return bar(x(index) - size - 1, size, 0, week.spendCents, "is-cost", true) + bar(x(index) + 1, size, 0, week.salesCents, "is-ads", true); })();
      return `<g class="${week.isCounting ? "is-counting" : ""}">${drawn}</g>`;
    }).join("");
    charts[name] = { weeks, frame: BARS, positions: weeks.map((_, index) => x(index)), tip: (week) => `<p>${span(week)}</p>${parts.map(([style, words, read]) => `<p><span class="ads-key ${style}"></span><strong>${read(week)}</strong> ${words}</p>`).join("")}${week.isCounting ? "<p>Still being counted</p>" : ""}` };
    const legend = `<ul class="ads-legend">${parts.filter(([style]) => style).map(([style, words]) => `<li><span class="ads-key ${style}"></span>${words}</li>`).join("")}</ul>`;
    return legend + plot(name, BARS, `${label} by week. The numbers are in the tables below.`, `${grid}${axisDays(weeks, x, height - 8, Math.ceil(weeks.length / 4), true)}<line class="ads-chart-cursor" y1="${top}" y2="${height - bottom}" data-cursor hidden />${bars}`);
  }
  const withoutAds = ({ totalSalesCents: total, salesCents: ads }) => (total === null ? "Not saved" : ads > total ? "Can't tell" : money(total - ads));

  const heads = (names) => `<thead role="rowgroup"><tr role="row">${names.map((name, index) => `<th scope="col" role="columnheader"${index ? ' class="is-num"' : ""}>${escapeHtml(name)}</th>`).join("")}</tr></thead>`;
  const table = (label, names, rows) => `<div class="catalog-table-wrap"><table class="catalog-table" role="table" aria-label="${label}">${heads(names)}<tbody role="rowgroup">${rows.map(([first, ...cells]) => `<tr role="row"><th scope="row" role="rowheader"><span class="catalog-title">${escapeHtml(first)}</span></th>${cells.map((cell, index) => `<td role="cell" data-label="${escapeHtml(names[index + 1])}" class="is-num">${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

  function campaignTable() {
    const { current } = data;
    const before = reference();
    if (!current.ads) return `<p class="catalog-empty">${current.from > data.lastDay ? "Amazon has not sent ad results for these days yet." : "No ad results are saved for these days."}</p>`;
    const rows = data.campaigns.map((campaign) => ({ ...campaign, sums: current.campaigns[campaign.id] })).filter(({ sums }) => sums?.spendCents > 0).sort((a, b) => b.sums.spendCents - a.sums.spendCents);
    if (!rows.length) return '<p class="catalog-empty">No campaign spent anything in these days.</p>';
    const none = { spendCents: 0, salesCents: 0 };
    const row = (name, sums, then) => [name, money(sums.spendCents), money(sums.salesCents), acosText(sums), before.ads ? acosText(then || none) : "Not saved"];
    return table("Results by campaign", ["Campaign", "Ad spend", "Ad sales", "ACOS", compare === "start" ? "ACOS before Claude's changes" : "ACOS before"], [...rows.map(({ id, name, sums }) => row(name, sums, before.campaigns[id])), row("All campaigns", current.ads, before.ads)]);
  }

  function numbers(campaigns) {
    const weeks = [...weeksShown()].reverse();
    const windows = weeks.filter(({ window }) => window);
    return `<details class="catalog-card ads-dash-numbers" data-numbers><summary>Show the numbers behind the charts</summary>
      <h3>By week</h3>${table("Weeks", ["Week", "Ad spend", "Ad sales", "ACOS, 28 days", "Total sales", "Without ads", "Cost per click", "Orders per 100 clicks"], weeks.map((week) => [span(week), money(week.spendCents), money(week.salesCents), acosText(week.window, "Too early"), week.totalSalesCents === null ? "Not saved" : money(week.totalSalesCents), withoutAds(week), week.clicks ? money(week.spendCents / week.clicks) : "", week.clicks ? ((week.orders / week.clicks) * 100).toFixed(1) : ""]))}
      ${windows.length ? `<h3>ACOS by campaign</h3>${table("ACOS by campaign", ["28 days ending", "Overall", ...campaigns.map(({ name }) => name)], windows.map((week) => [formatDay(week.to), acosText(week.window), ...campaigns.map(({ id }) => acosText(week.window.campaigns[id], "Too new"))]))}` : ""}</details>`;
  }

  function targetForm() {
    const { percent, canSet } = data.target;
    if (!canSet) return percent ? "" : '<p class="catalog-muted">No target is set.</p>';
    return `<form class="ads-dash-target" data-target novalidate><label for="ads-target">Target ACOS, in percent</label><input id="ads-target" name="target" inputmode="numeric" autocomplete="off" value="${percent ?? ""}" aria-describedby="ads-target-error" /><button type="submit" class="catalog-button">Save target</button><p class="catalog-error" id="ads-target-error" role="alert" hidden></p></form>`;
  }

  function body() {
    if (problem && !data) return `<p class="catalog-empty" role="alert">The dashboard could not be read. ${escapeHtml(problem)}</p><button type="button" class="catalog-button" data-dash-retry>Try again</button>`;
    if (!data) return '<p class="catalog-empty" role="status">Loading the dashboard...</p>';
    if (!data.firstDay) return `<p class="catalog-empty">No ad results are saved yet. The app asks Amazon for them every hour.${data.problem ? ` ${escapeHtml(data.problem)}` : ""}</p>`;
    const pressed = (value, label) => `<button type="button" data-dash-compare="${value}" aria-pressed="${compare === value}">${label}</button>`;
    const choices = `<div class="ads-period">${dateFilter.html()}<div class="catalog-filters" role="group" aria-label="Compare with">${pressed("before", "Compare with the period before")}${pressed("start", "Before Claude's changes")}</div></div>`;
    // The numbers of other days would be taken for those of the chosen ones.
    if (problem && dataKey !== dateFilter.key()) return `${choices}<div class="catalog-notices" role="alert"><p>These days could not be read. ${escapeHtml(problem)}</p><button type="button" class="catalog-button" data-dash-retry>Try again</button></div>`;
    const campaigns = lines();
    const weeks = weeksShown();
    const lastWindow = weeks.findLast(({ window }) => window)?.window;
    charts = {};
    const { current } = data;
    const then = reference();
    const withYears = (days) => (days.from.slice(0, 4) === data.today.slice(0, 4) ? span(days) : days.from === days.to ? formatDay(days.from, { year: "numeric" }) : `${formatDay(days.from, { year: "numeric" })} to ${formatDay(days.to, { year: "numeric" })}`);
    const isCompared = !isOnlyToday() && ((current.ads && then.ads) || (current.totalSalesCents !== null && then.totalSalesCents !== null));
    return `${problem ? `<div class="catalog-notices" role="alert"><p>The newest numbers could not be read, so these are the earlier ones. ${escapeHtml(problem)}</p><button type="button" class="catalog-button" data-dash-retry>Try again</button></div>` : ""}
      ${choices}
      ${isLoading ? '<p class="ads-dash-note" role="status">Loading the numbers...</p>' : `<p class="ads-dash-note"><strong>${withYears(current)}</strong>${isCompared ? `, compared with ${withYears(then)}` : ""}.${data.updatedAt ? ` Ad results last read ${new Date(data.updatedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.` : ""}</p>`}
      ${tiles()}${notes()}
      <section class="catalog-card catalog-section"><div class="ads-dash-top"><div><h2>ACOS, 28 days ending each week</h2><p class="catalog-muted">Ad spend as a share of ad sales. Lower is better. Each point covers 28 days, so a change shows fully after about four weeks.${weeks.length ? ` The charts show full weeks, ${span({ from: weeks[0].from, to: weeks.at(-1).to })}.` : ""}</p></div>${targetForm()}</div>
        ${lastWindow ? `<div class="ads-dash-chips" role="group" aria-label="Lines"><span><span class="ads-key is-overall"></span>Overall ${acosText(lastWindow)}</span>${campaigns.map(({ id, name, color }) => `<button type="button" data-line="${escapeHtml(id)}" aria-pressed="${!hidden.has(id)}"><span class="ads-key is-color-${color}"></span>${escapeHtml(name)} ${acosText(lastWindow.campaigns[id], "Too new")}</button>`).join("")}</div>` : ""}
        <div class="ads-chart" data-acos>${acosChart(campaigns)}</div></section>
      <div class="ads-dash-two"><section class="catalog-card catalog-section"><h2>Ad spend and ad sales by week</h2><div class="ads-chart">${barChart("spend", "Ad spend and ad sales", [["is-cost", "Ad spend", (week) => money(week.spendCents)], ["is-ads", "Ad sales", (week) => money(week.salesCents)]])}</div></section>
      <section class="catalog-card catalog-section"><h2>Total Amazon sales by week</h2><div class="ads-chart">${barChart("total", "Total Amazon sales, from ads and without ads", [["is-ads", "From ads", (week) => money(week.salesCents)], ["is-total", "Without ads (estimate)", withoutAds], ["", "Total", (week) => (week.totalSalesCents === null ? "Not saved" : money(week.totalSalesCents))]], { isStacked: true })}</div></section></div>
      <section class="catalog-card"><h2 class="ads-heading">By campaign</h2>${campaignTable()}</section>${numbers(campaigns)}`;
  }

  function render({ isTargetSaved = false } = {}) {
    const target = node();
    if (!target) return;
    const focused = target.contains(document.activeElement) ? document.activeElement : null;
    const name = focused && ["dashboardRange", "calDate", "calPreset", "dashCompare", "line", "marker"].find((key) => key in focused.dataset);
    const selector = name ? `[data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}="${CSS.escape(focused.dataset[name])}"]` : focused?.id ? `#${CSS.escape(focused.id)}` : "";
    const isOpen = target.querySelector("[data-numbers]")?.open;
    const typed = target.querySelector("#ads-target")?.value;
    const scrolled = target.querySelector('[data-plot="acos"]')?.parentElement.scrollLeft;
    target.innerHTML = body();
    target.classList.toggle("is-loading", isLoading && Boolean(data));
    target.setAttribute("aria-busy", String(isLoading));
    dateFilter.bind();
    // On a phone the chart is wider than the screen, and the newest weeks matter most.
    const scroll = target.querySelector('[data-plot="acos"]')?.parentElement;
    if (scroll) scroll.scrollLeft = scrolled ?? scroll.scrollWidth;
    if (isOpen && target.querySelector("[data-numbers]")) target.querySelector("[data-numbers]").open = true;
    // A target that is typed but not saved yet stays.
    if (typed !== undefined && !isTargetSaved && target.querySelector("#ads-target")) target.querySelector("#ads-target").value = typed;
    if (selector) target.querySelector(selector)?.focus({ preventScroll: true });
  }

  async function saveTarget(form) {
    const text = form.elements.target.value.trim();
    const percent = text ? (/^\d{1,3}\s*%?$/.test(text) ? parseInt(text, 10) : NaN) : null;
    const fail = (message) => { form.elements.target.setAttribute("aria-invalid", "true"); const error = form.querySelector("#ads-target-error"); error.textContent = message; error.hidden = false; form.elements.target.focus(); };
    if (percent !== null && !(percent >= 1 && percent <= 100)) { fail("Enter a whole number from 1 to 100, or leave it empty for no target."); return; }
    if (percent === data.target.percent) { fail(percent === null ? "Enter a target first." : "That is already the target."); return; }
    const requestEpoch = epoch;
    const result = await run({ title: "Saving Target", description: "Saving your ACOS target. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to save the target.", focus: "#ads-target" }, { action: "setTargetAcos", percent, current: data.target.percent });
    if (!result || requestEpoch !== epoch) return;
    data.target = result.target;
    render({ isTargetSaved: true });
    node()?.querySelector("#ads-target")?.focus({ preventScroll: true });
  }

  function onClick(event) {
    const button = event.target.closest?.("[data-dashboard] button");
    if (!button) return;
    const { dashCompare, line, marker } = button.dataset;
    if (dashCompare) { compare = dashCompare; render(); }
    if (line) { if (!hidden.delete(line)) hidden.add(line); render(); }
    if (marker) { openMarker = openMarker === marker ? null : marker; render(); }
    if (button.hasAttribute("data-dash-retry")) void load();
  }
  /** Fades the other lines while the pointer or the keyboard is on a campaign's name. */
  function onPoint(event) {
    const line = event.type === "pointerover" || event.type === "focusin" ? event.target.closest?.("[data-line]")?.dataset.line : undefined;
    for (const series of view.querySelectorAll("[data-series]")) series.classList.toggle("is-faded", Boolean(line) && !hidden.has(line) && series.dataset.series !== line);
  }
  function onPointer(event) {
    const box = event.type === "pointerleave" ? null : event.target.closest?.("[data-plot]");
    for (const plotNode of view.querySelectorAll("[data-plot]")) if (plotNode !== box) for (const shown of plotNode.querySelectorAll("[data-tip], [data-cursor]")) shown.toggleAttribute("hidden", true);
    const chart = box && charts?.[box.dataset.plot];
    if (!chart) return;
    const area = box.querySelector("svg").getBoundingClientRect();
    const scale = area.width / chart.frame.width;
    const pointer = (event.clientX - area.left) / scale;
    const index = chart.positions.reduce((best, at, position) => (Math.abs(at - pointer) < Math.abs(chart.positions[best] - pointer) ? position : best), 0);
    const at = chart.positions[index];
    const cursor = box.querySelector("[data-cursor]");
    cursor.setAttribute("x1", at);
    cursor.setAttribute("x2", at);
    cursor.removeAttribute("hidden");
    const tip = box.querySelector("[data-tip]");
    tip.innerHTML = chart.tip(chart.weeks[index]);
    tip.hidden = false;
    // On a phone only a part of the chart shows, so the tip stays inside that part.
    const { scrollLeft: from, clientWidth } = box.parentElement;
    const place = at * scale;
    tip.style.left = `${Math.max(from, Math.min(from + clientWidth - tip.offsetWidth, place + (place - from > clientWidth / 2 ? -tip.offsetWidth - 12 : 12)))}px`;
  }
  view.addEventListener("click", onClick);
  view.addEventListener("submit", (event) => { if (event.target.matches("[data-target]")) { event.preventDefault(); void saveTarget(event.target); } });
  for (const type of ["pointerover", "pointerout", "focusin", "focusout"]) view.addEventListener(type, onPoint);
  for (const type of ["pointermove", "pointerdown", "pointerleave"]) view.addEventListener(type, onPointer);

  return {
    load, render,
    reset() { epoch += 1; data = null; dataKey = ""; isLoading = false; problem = ""; dateFilter.reset(); compare = "before"; hidden.clear(); openMarker = null; charts = null; },
  };
}
