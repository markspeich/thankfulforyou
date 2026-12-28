// The numbers behind "How the ads are doing" at the top of the Amazon Ads page (To-Do item 55). It only
// reads: ad results per campaign from the daily history, total sales from the sales ledger, and the days
// ad changes were applied from the change log. Every percentage is left to the page, as spend and sales,
// so totals are always divided by totals.
import { AmazonAdsError } from "./amazon-ads-client.js";
import { addDays, reportPeriod } from "./amazon-ads-report.js";
import { SALES_START } from "./amazon-sales-by-listing.js";
import { computeDashboardWindows } from "./dashboard-metrics.js";

// Fixed by its days, not by its numbers: Amazon was still adding sales to its last week.
export const STARTING_LINE = Object.freeze({ from: "2026-11-28", to: "2026-12-27" });
// The account gets about one ad order a day, so shorter windows jump around.
export const WINDOW_DAYS = 28;
// Amazon adds sales for about a week after a click.
const COUNTING_DAYS = 7;
const CHANGES_SHOWN = 20;
const DAY_MS = 86_400_000;

const daysIn = ({ from, to }) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
const later = (first, second) => (first > second ? first : second);
const earlier = (first, second) => (first < second ? first : second);
const dayAt = (time, timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(time));
const pacificDay = (time) => dayAt(time, "America/Los_Angeles");
const emptySums = () => ({ spendCents: 0, salesCents: 0, orders: 0, clicks: 0 });
function addTo(sums, row) { for (const name of Object.keys(sums)) sums[name] += row[name]; }
/** The first Sunday on or after a day. Weeks run from Monday to Sunday. */
const sundayFrom = (day) => addDays(day, (7 - new Date(`${day}T00:00:00Z`).getUTCDay()) % 7);

/** The chosen days and the days to compare them with, by the same rules as the main Dashboard. */
export function dashboardPeriod({ range = "30d", startDate = null, endDate = null, now = new Date() } = {}) {
  try {
    const chosen = computeDashboardWindows({ range, startDate, endDate, now });
    return { range: chosen.range, today: chosen.localTodayKey, from: chosen.startDate, to: chosen.endDate, before: { from: dayAt(chosen.prevStart, chosen.timeZone), to: dayAt(chosen.prevEnd, chosen.timeZone) } };
  } catch (error) {
    if (error.statusCode === 400) throw new AmazonAdsError(error.message, { statusCode: 422 });
    throw error;
  }
}

/**
 * `rows` are campaign results per day, saved from `firstDay` to `lastDay` without gaps. `orders` are the
 * Amazon orders that count as sales. `period` comes from dashboardPeriod. Null always means not known, never zero.
 */
export function summarizeDashboard({ rows, firstDay, lastDay, orders, changes, period }) {
  const saved = { from: firstDay, to: lastDay };
  const totalByDay = new Map();
  for (const { day, subtotalCents } of orders) totalByDay.set(day, (totalByDay.get(day) || 0) + subtotalCents);

  const campaigns = new Map();
  for (const row of rows) {
    const found = campaigns.get(row.campaignId);
    if (!found) campaigns.set(row.campaignId, { id: row.campaignId, name: row.campaign, firstDay: row.day, lastDay: row.day });
    else {
      if (row.day < found.firstDay) found.firstDay = row.day;
      // A renamed campaign goes by its newest name.
      if (row.day >= found.lastDay) { found.lastDay = row.day; found.name = row.campaign || found.name; }
    }
  }
  // The order never depends on the results, so a campaign keeps its color.
  const known = [...campaigns.values()].sort((a, b) => a.firstDay.localeCompare(b.firstDay) || a.id.localeCompare(b.id));

  /** Ad results and total sales over some days, or null for what is not saved for all of them. */
  function sum(span) {
    const isSaved = span.from >= saved.from && span.to <= saved.to;
    const all = emptySums();
    const byCampaign = {};
    if (isSaved) {
      for (const row of rows) {
        if (row.day < span.from || row.day > span.to) continue;
        addTo(all, row);
        addTo(byCampaign[row.campaignId] ||= emptySums(), row);
      }
    }
    let totalSalesCents = null;
    if (span.from >= SALES_START) {
      totalSalesCents = 0;
      for (let day = span.from; day <= span.to; day = addDays(day, 1)) totalSalesCents += totalByDay.get(day) || 0;
    }
    return { ...span, days: daysIn(span), ads: isSaved ? all : null, campaigns: byCampaign, totalSalesCents };
  }

  /**
   * Ad results end a day or more before today and start with the saved history, while total sales are there
   * for every day. So `ads` covers the part of the chosen days that is saved, and says which part that is.
   */
  function sumPeriod(span, adSpan) {
    const ads = adSpan && adSpan.from <= adSpan.to ? sum(adSpan) : null;
    return {
      ...sum(span), ads: ads?.ads ? { from: ads.from, to: ads.to, days: ads.days, ...ads.ads } : null, campaigns: ads?.campaigns || {},
      // What ad spend can be held against.
      adDaysSalesCents: ads?.ads ? ads.totalSalesCents : null,
    };
  }
  const current = sumPeriod({ from: period.from, to: period.to }, { from: later(period.from, firstDay), to: earlier(period.to, lastDay) });
  // The comparison leaves out as many of its last days as are missing from the chosen ones.
  const isWhole = current.ads?.from === period.from;
  const before = sumPeriod(period.before, isWhole ? { from: period.before.from, to: earlier(period.before.to, addDays(period.before.from, current.ads.days - 1)) } : null);

  const weeks = [];
  for (let to = sundayFrom(addDays(firstDay, 6)); to <= lastDay; to = addDays(to, 7)) {
    const { ads, totalSalesCents } = sum({ from: addDays(to, -6), to });
    const windowFrom = addDays(to, 1 - WINDOW_DAYS);
    const window = windowFrom >= firstDay ? sum({ from: windowFrom, to }) : null;
    weeks.push({
      from: addDays(to, -6), to, ...ads, totalSalesCents, isCounting: to > addDays(lastDay, -COUNTING_DAYS),
      window: window && {
        spendCents: window.ads.spendCents, salesCents: window.ads.salesCents,
        // A new campaign starts its line once it has 28 days of results.
        campaigns: Object.fromEntries(known.filter((campaign) => campaign.firstDay <= windowFrom || campaign.firstDay === firstDay).map(({ id }) => [id, { spendCents: window.campaigns[id]?.spendCents || 0, salesCents: window.campaigns[id]?.salesCents || 0 }])),
      },
    });
  }

  const byDay = new Map();
  for (const { finishedAt, ...change } of changes) {
    const day = pacificDay(finishedAt);
    if (!byDay.has(day)) byDay.set(day, { day, count: 0, changes: [] });
    const entry = byDay.get(day);
    entry.count += 1;
    if (entry.changes.length < CHANGES_SHOWN) entry.changes.push(change);
  }
  return {
    firstDay, lastDay, countingFrom: addDays(lastDay, 1 - COUNTING_DAYS), campaigns: known.map(({ id, name }) => ({ id, name })), range: period.range, today: period.today, current, before,
    startingLine: sumPeriod(STARTING_LINE, STARTING_LINE), weeks, changeDays: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
  };
}

export function createAmazonAdsDashboard({ readCampaigns, salesStore, changeStore }) {
  const describeTarget = async ({ workspaceId, userId }) => {
    const [percent, canSet] = await Promise.all([changeStore.getTargetAcos({ workspaceId }), changeStore.isConfirmer({ workspaceId, userId })]);
    return { percent, canSet };
  };
  return {
    async read({ workspaceId, accountId, userId, period = dashboardPeriod() }) {
      const [ads, target, changes, salesUpdatedAt] = await Promise.all([
        readCampaigns({ workspaceId, accountId }),
        describeTarget({ workspaceId, userId }),
        changeStore.listApplied({ workspaceId, accountId }),
        salesStore.getSyncTime({ workspaceId }),
      ]);
      const status = { target, updatedAt: ads.updatedAt, problem: ads.problem };
      if (!ads.firstDay) return { ...status, firstDay: null };
      // Days without any ad activity have no rows, but a report that covers them says so. A day is taken off
      // because the report was asked for a while before it was saved.
      const covered = ads.updatedAt ? reportPeriod(new Date(Date.parse(ads.updatedAt) - DAY_MS)).endDate : ads.lastDay;
      const lastDay = later(ads.lastDay, covered);
      const from = later(SALES_START, [ads.firstDay, period.from, period.before.from, STARTING_LINE.from].reduce(earlier));
      const orders = await salesStore.listOrders({ workspaceId, from, to: later(period.to, lastDay) });
      // Today is never complete, and the page says so.
      const lastFullDay = earlier(period.to, addDays(period.today, -1));
      return {
        ...status, ...summarizeDashboard({ rows: ads.rows, firstDay: ads.firstDay, lastDay, orders, changes, period }),
        // Total sales of the last days are too low until the ledger has been read after them.
        salesReadUntil: salesUpdatedAt && pacificDay(salesUpdatedAt) <= lastFullDay ? salesUpdatedAt : null,
      };
    },
    /** `current` is what the page showed, so no newer choice is lost. */
    async setTarget({ workspaceId, accountId, userId, percent, current }) {
      const refuse = (statusCode, message) => { throw new AmazonAdsError(message, { statusCode }); };
      if (!await changeStore.isConfirmer({ workspaceId, userId })) refuse(403, "Your sign-in can't set the target. Ask someone who can confirm ad changes.");
      if (percent !== null && !(Number.isInteger(percent) && percent >= 1 && percent <= 100)) refuse(422, "Enter a target from 1% to 100%, or leave it empty for no target.");
      if (percent !== current && !await changeStore.setTargetAcos({ workspaceId, userId, accountId, before: current ?? null, after: percent })) refuse(409, "The target was changed by someone else. Reload the page.");
      return describeTarget({ workspaceId, userId });
    },
  };
}
