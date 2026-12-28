// The permanent daily history of ad results. Every hour each kind of result moves one step: a
// finished report is saved, then the next one is asked for. The last 30 days are read again once
// a day, because Amazon corrects them. Older days follow, 30 at a time, until Amazon has no more.
import { AmazonAdsError } from "./amazon-ads-client.js";
import { addDays, assertReadableRows, isDay, METRICS, parseFields, REPORT_DAYS, reportPeriod } from "./amazon-ads-report.js";
import { createAmazonAdsHistoryStore } from "./amazon-ads-history-store.js";

const DAILY_MS = 20 * 60 * 60 * 1000;
const REPORT_LIMIT_MS = 6 * 60 * 60 * 1000;
// Older reports in a row without results after which Amazon has nothing older.
const MAX_MISSES = 3;
const MAX_ROWS = 5000;

const CAMPAIGN = { "date.value": "day", "campaign.id": "campaignId", "campaign.name": "campaign" };
const AD_GROUP = { ...CAMPAIGN, "adGroup.id": "adGroupId", "adGroup.name": "adGroup" };
// What a row is about besides its campaign and ad group. Where several choices are listed, Amazon's
// documentation does not say which one a report takes, so the next is tried when one is refused.
// The first name in a choice is the item. Amazon refuses a product's id without its marketplace.
const PRODUCT_MARKETPLACE = "advertisedProductMarketplace.value";
const KINDS = {
  campaigns: { base: CAMPAIGN, choices: [[]] },
  targets: { base: AD_GROUP, choices: [["adGroupTarget.id"]] },
  searchTerms: { base: AD_GROUP, choices: [["searchTerm.value"]] },
  placements: { base: CAMPAIGN, choices: [["placement.name"], ["placementClassification.value"]] },
  products: { base: AD_GROUP, choices: [["advertisedProduct.id", PRODUCT_MARKETPLACE], ["advertisedProductSku.value"], ["advertisedProductSku.value", PRODUCT_MARKETPLACE]] },
};
export const HISTORY_KINDS = Object.freeze(Object.keys(KINDS));
export function historyFields(kind, choice = 0) {
  const { base, choices } = KINDS[kind];
  const [item, marketplace] = choices[choice] || [];
  return { ...base, ...(item ? { [item]: "itemId" } : {}), ...(marketplace ? { [marketplace]: "marketplace" } : {}), ...METRICS, "budgetCurrency.value": "currency" };
}

/** One row per day and item, because the database keeps only one. */
function merge(rows) {
  const merged = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.day, row.campaignId, row.adGroupId, row.itemId]);
    const found = merged.get(key);
    if (found) for (const name of Object.values(METRICS)) found[name] += row[name];
    else merged.set(key, { ...row });
  }
  return [...merged.values()];
}

export function createAmazonAdsHistory({ readAccount, client, store = createAmazonAdsHistoryStore(), now = () => new Date() }) {
  const age = (time) => now() - new Date(time);
  const isRecent = (job) => !job.reachesBackTo || job.endDate >= job.reachesBackTo;
  const refusal = (message) => new AmazonAdsError(message, { refused: true });

  function readRows(kind, job, texts) {
    try {
      const rows = texts.flatMap((text) => parseFields(historyFields(kind, job.fieldChoice), text)).map((row) => ({ itemId: "", adGroupId: "", adGroup: "", ...row }));
      assertReadableRows(rows.map(({ day, currency }) => ({ date: day, currency })));
      if (rows.some(({ day }) => day < job.startDate || day > job.endDate)) throw refusal("Amazon's report has days that were not asked for.");
      return merge(rows);
    } catch (error) { throw error instanceof AmazonAdsError ? refusal(error.message) : error; }
  }

  /** A keyword's words are saved with its results, because the keyword can be deleted later. */
  async function keywordNames(account) {
    try { return new Map((await client.listBids(account)).targets.map(({ id, name, kind }) => [id, [name, kind].filter(Boolean).join(", ")])); }
    catch (error) {
      if (!(error instanceof AmazonAdsError)) throw error;
      return new Map();
    }
  }

  /** The job after its report ended, with or without results. */
  function ended(job, isSaved) {
    const next = { ...job, reportId: null, requestedAt: null, lastError: null };
    if (isRecent(job)) return { ...next, recentAt: now().toISOString(), reachesBackTo: job.reachesBackTo || job.startDate };
    const misses = isSaved ? 0 : job.misses + 1;
    return { ...next, reachesBackTo: job.startDate, misses, isComplete: misses >= MAX_MISSES };
  }
  /** The job after Amazon turned its report down. */
  function refused(kind, job, message) {
    // Amazon also refuses days that are too long ago, which ends the older days.
    if (!isRecent(job)) return { ...ended(job, false), lastError: message };
    const next = { ...job, reportId: null, requestedAt: null, lastError: message };
    // The first refusal can be about the field name. Once one has worked, it stays.
    if (!job.recentAt && job.fieldChoice + 1 < KINDS[kind].choices.length) return { ...next, fieldChoice: job.fieldChoice + 1 };
    return { ...next, fieldChoice: job.recentAt ? job.fieldChoice : 0, notBefore: new Date(now().getTime() + DAILY_MS).toISOString() };
  }

  async function collect(kind, job, { workspaceId, account }) {
    const report = await client.getReport({ accessToken: account.accessToken, reportId: job.reportId });
    if (report.status === "FAILED") throw refusal(`Amazon could not prepare the report.${report.failureReason ? ` Amazon said: ${report.failureReason}` : ""}`);
    if (report.status !== "COMPLETED") return job;
    const texts = [];
    for (const url of report.urls) texts.push(await client.downloadReportPart({ url }));
    const rows = readRows(kind, job, texts);
    if (!rows.length) return ended(job, false);
    const names = kind === "targets" ? await keywordNames(account) : null;
    await store.saveDays({ workspaceId, accountId: account.accountId, kind, startDate: job.startDate, endDate: job.endDate, rows: rows.map((row) => ({ ...row, item: names ? names.get(row.itemId) || "" : row.itemId })) });
    return ended(job, true);
  }

  function nextPeriod(job) {
    if (job.notBefore && new Date(job.notBefore) > now()) return null;
    if (!job.recentAt || age(job.recentAt) >= DAILY_MS) return reportPeriod(now());
    return job.isComplete ? null : { startDate: addDays(job.reachesBackTo, -REPORT_DAYS), endDate: addDays(job.reachesBackTo, -1) };
  }

  async function advance(kind, { workspaceId, account, pass }) {
    const accountId = account.accountId;
    let job = await store.getJob({ workspaceId, accountId, kind });
    /** Runs one step. A refusal moves the job on; any other failure of Amazon's leaves it for the next hour. */
    const step = async (run) => {
      try { job = await run(); }
      catch (error) {
        if (!(error instanceof AmazonAdsError)) throw error;
        if (error.busy) pass.isBusy = true;
        const isLate = job.reportId && age(job.requestedAt) > REPORT_LIMIT_MS;
        job = error.refused ? refused(kind, job, error.message) : { ...job, ...(isLate ? { reportId: null, requestedAt: null } : {}), lastError: error.message };
      }
      await store.saveJob({ workspaceId, accountId, kind, job });
    };
    if (job.reportId) {
      await step(async () => {
        const next = await collect(kind, job, { workspaceId, account });
        if (next.reportId && age(next.requestedAt) > REPORT_LIMIT_MS) throw new AmazonAdsError("Amazon took too long to prepare the report.");
        return next;
      });
    }
    // Once per choice, so a refused field name makes way for the next one right away.
    for (let tries = 0; tries < KINDS[kind].choices.length && !job.reportId && !pass.isBusy; tries += 1) {
      const period = nextPeriod(job);
      if (!period) return;
      const { fieldChoice } = job;
      job = { ...job, ...period };
      await step(async () => ({ ...job, reportId: await client.createReport({ accessToken: account.accessToken, advertiserAccountId: accountId, ...period, fields: Object.keys(historyFields(kind, fieldChoice)) }), requestedAt: now().toISOString(), lastError: null }));
      if (job.fieldChoice === fieldChoice) return;
    }
  }

  return {
    /** One step for each kind. One kind that fails does not stop the others. */
    async update({ workspaceId, isTimeLeft = () => true, onError = () => {} }) {
      const account = await readAccount(workspaceId);
      const jobs = await Promise.all(HISTORY_KINDS.map(async (kind) => ({ kind, job: await store.getJob({ workspaceId, accountId: account.accountId, kind }) })));
      // The kind with the least history goes first, because Amazon may take only some of the new reports.
      const reach = ({ job }) => job.reachesBackTo || (job.reportId ? "9998" : "9999");
      const pass = { isBusy: false };
      for (const { kind } of jobs.sort((first, second) => reach(second).localeCompare(reach(first)))) {
        if (!isTimeLeft()) return;
        try { await advance(kind, { workspaceId, account, pass }); } catch (error) { onError(error); }
      }
    },
    /** Every saved result per advertised product, by day or added up, and how far back these results go. */
    async readProducts({ workspaceId, accountId, from, to, totals }) {
      const rows = [];
      const job = await store.getJob({ workspaceId, accountId, kind: "products" });
      for (;;) {
        const page = await store.readDays({ workspaceId, accountId, kind: "products", from, to, campaignId: null, adGroupId: null, totals, offset: rows.length, limit: MAX_ROWS });
        rows.push(...page.rows);
        if (!page.rows.length || rows.length >= page.count) return { rows, firstDay: page.firstDay, lastDay: page.lastDay, reachesBackTo: job.reachesBackTo, updatedAt: job.recentAt, problem: job.lastError };
      }
    },
    /** Saved results by day, or added up over the days. */
    async read({ workspaceId, accountId, kind, from, to, campaignId = null, adGroupId = null, totals = false, offset = 0 }) {
      const refuse = (message) => { throw new AmazonAdsError(message, { statusCode: 400 }); };
      if (!Object.hasOwn(KINDS, kind ?? "")) refuse(`Choose a kind: ${HISTORY_KINDS.join(", ")}.`);
      if (!isDay(from) || !isDay(to) || from > to) refuse("Give from and to as dates such as 2026-12-01, from first.");
      if ([campaignId, adGroupId].some((id) => id !== null && (typeof id !== "string" || !id))) refuse("Give campaignId and adGroupId as text, or leave them out.");
      if (typeof totals !== "boolean") refuse("Give totals as true or false.");
      if (!Number.isInteger(offset) || offset < 0 || offset > 10_000_000) refuse("Give offset as a whole number from 0.");
      const [{ rows, count, firstDay, lastDay }, job] = await Promise.all([
        store.readDays({ workspaceId, accountId, kind, from, to, campaignId, adGroupId, totals, offset, limit: MAX_ROWS }),
        store.getJob({ workspaceId, accountId, kind }),
      ]);
      const nextOffset = offset + rows.length < count ? offset + rows.length : null;
      return { kind, from, to, totals, rows, count, nextOffset, saved: { firstDay, lastDay, updatedAt: job.recentAt, hasAllOlderDays: job.isComplete, problem: job.lastError } };
    },
  };
}
