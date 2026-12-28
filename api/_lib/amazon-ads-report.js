import { AmazonAdsError } from "./amazon-ads-client.js";

export const REPORT_DAYS = 30;
export const PERIOD_DAYS = Object.freeze([7, 14, 30]);
const MAX_ROWS = 50_000;
const MAX_SEARCH_TERMS = 500;
const DAY_MS = 86_400_000;

export const METRICS = { "metric.impressions": "impressions", "metric.clicks": "clicks", "metric.totalCost": "spendCents", "metric.sales": "salesCents", "metric.purchases": "orders" };
const FIELDS = {
  campaigns: { "date.value": "date", "adProduct.value": "adType", "campaign.id": "campaignId", "campaign.name": "campaign", ...METRICS, "budgetCurrency.value": "currency" },
  // Only the id: what a keyword is and what it bids is read when the page opens.
  targets: { "date.value": "date", "campaign.id": "campaignId", "adGroupTarget.id": "targetId", ...METRICS, "budgetCurrency.value": "currency" },
  searchTerms: { "date.value": "date", "campaign.id": "campaignId", "campaign.name": "campaign", "adGroup.id": "adGroupId", "adGroup.name": "adGroup", "searchTerm.value": "term", ...METRICS, "budgetCurrency.value": "currency" },
};
const NUMBERS = new Set(Object.values(METRICS));

export const reportFields = (kind) => Object.keys(FIELDS[kind]);

export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (value) => typeof value === "string" && DAY.test(value) && !Number.isNaN(Date.parse(value)) && addDays(value, 0) === value;

// Amazon counts US ad days in Pacific time. Today is left out because it is incomplete.
export function reportPeriod(now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return { startDate: addDays(today, -REPORT_DAYS), endDate: addDays(today, -1) };
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[index + 1] === '"') { cell += '"'; index += 1; }
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += char;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  return rows.filter((entry) => entry.length > 1 || entry[0] !== "");
}

function numberFrom(value, column) {
  const text = value.trim();
  if (!text) return 0;
  const number = Number(text.replace(/[$,]/g, ""));
  if (!Number.isFinite(number)) throw new AmazonAdsError(`Amazon's report has a value this page cannot read in ${column}.`);
  return number;
}

export const parseReport = (kind, text) => parseFields(FIELDS[kind], text);

/** Reads the named columns of a report, each under its own key. */
export function parseFields(fields, text) {
  const [header, ...lines] = parseCsv(text);
  if (!header) return [];
  const names = header.map((name) => name.trim());
  // A renamed column must stop the update instead of showing zeros as if they were results.
  const missing = Object.keys(fields).filter((name) => !names.includes(name));
  if (missing.length) throw new AmazonAdsError(`Amazon's report is missing ${missing.join(", ")}, so the saved results were kept.`);
  const columns = Object.entries(fields).map(([name, key]) => ({ name, key, index: names.indexOf(name) }));
  return lines.map((line) => Object.fromEntries(columns.map(({ name, key, index }) => {
    const value = line[index] ?? "";
    if (!NUMBERS.has(key)) return [key, value.trim()];
    return [key, key.endsWith("Cents") ? Math.round(numberFrom(value, name) * 100) : numberFrom(value, name)];
  })));
}

export function assertReadableRows(rows) {
  if (rows.length > MAX_ROWS) throw new AmazonAdsError("The Amazon report has too many rows for this page.");
  if (rows.some((row) => !/^\d{4}-\d{2}-\d{2}$/.test(row.date))) throw new AmazonAdsError("Amazon's report has dates this page cannot read, so the saved results were kept.");
  if (rows.some((row) => row.currency && row.currency !== "USD")) throw new AmazonAdsError("This page only shows US dollar ad results, and Amazon's report has another currency.");
  return rows;
}

const emptyTotals = () => ({ impressions: 0, clicks: 0, spendCents: 0, salesCents: 0, orders: 0 });
function add(target, row) { for (const key of NUMBERS) target[key] += row[key]; return target; }
function groupRows(rows, keyOf, describe) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, { ...describe(row), ...emptyTotals() });
    add(groups.get(key), row);
  }
  return [...groups.values()].sort((a, b) => b.spendCents - a.spendCents || b.clicks - a.clicks || b.impressions - a.impressions);
}

export function summarizeReport({ campaignRows, searchTermRows, targetRows = null, endDate }) {
  return PERIOD_DAYS.map((days) => {
    const startDate = addDays(endDate, 1 - days);
    const inPeriod = (row) => row.date >= startDate && row.date <= endDate;
    const campaigns = campaignRows.filter(inPeriod);
    const terms = groupRows(searchTermRows.filter(inPeriod), (row) => JSON.stringify([row.adGroupId, row.term]), ({ term, campaignId, campaign, adGroup }) => ({ term, campaignId, campaign, adGroup }));
    return {
      days, startDate, endDate,
      totals: campaigns.reduce(add, emptyTotals()),
      campaigns: groupRows(campaigns, (row) => row.campaignId, ({ campaignId, campaign, adType }) => ({ id: campaignId, name: campaign, adType })),
      searchTerms: terms.slice(0, MAX_SEARCH_TERMS),
      searchTermCount: terms.length,
      targets: targetRows && groupRows(targetRows.filter(inPeriod), (row) => row.targetId, ({ targetId }) => ({ id: targetId })),
    };
  });
}
