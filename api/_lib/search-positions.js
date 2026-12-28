// Where our listings show up in Amazon's search, checked once a week (To-Do item 53).
import { AmazonAdsError } from "./amazon-ads-client.js";
import { createSearchPositionsClient, hasSearchPositionsConfig, SEARCH_COST_MICROS, TASKS_PER_REQUEST } from "./search-positions-client.js";
import { createSearchPositionsStore } from "./search-positions-store.js";

export const FIRST_CHECK_KEYWORDS = 50;
export const KEYWORDS_PER_REQUEST = 500;
const KEYWORD_LENGTH = 80;
const MAX_CAP = 5000;
const HISTORY_PAGE = 1000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// A send that never reported back may have been charged, so it is given up instead of sent again.
const SENDING_LIMIT_MS = 10 * MINUTE_MS;
const RUN_LIMIT_MS = DAY_MS;
const READS_AT_ONCE = 10;

const refuse = (statusCode, message) => new AmazonAdsError(message, { statusCode });
const dollars = (micros) => `$${(micros / 1_000_000).toFixed(2)}`;
export const cleanKeyword = (value) => (typeof value === "string" ? value.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase() : "");
function keywordProblem(keyword) {
  if (!keyword) return "Enter a keyword.";
  if (keyword.length > KEYWORD_LENGTH) return `A keyword can have at most ${KEYWORD_LENGTH} characters.`;
  return /[\u0000-\u001f\u007f<>]/.test(keyword) ? "This keyword has a sign that can't be searched." : "";
}

/** The next Monday at 12:00 UTC (6 or 7 AM in Chicago) that is at least 3 days after a check. */
export function nextCheckAt(lastStartedAt) {
  const earliest = new Date(new Date(lastStartedAt).getTime() + 3 * DAY_MS);
  const monday = new Date(Date.UTC(earliest.getUTCFullYear(), earliest.getUTCMonth(), earliest.getUTCDate() + ((8 - earliest.getUTCDay()) % 7), 12));
  return monday < earliest ? new Date(monday.getTime() + 7 * DAY_MS) : monday;
}
/** Our own listings among the results, each with its best place. Other sellers' products are never kept. */
export function findPositions(items, titles) {
  const found = new Map();
  for (const { asin, isAd, position, overall } of items) {
    if (!titles.has(asin) || !Number.isInteger(position)) continue;
    const entry = found.get(asin) || { asin, title: titles.get(asin), normal: null, normalOverall: null, ad: null, adOverall: null };
    const name = isAd ? "ad" : "normal";
    if (entry[name] === null || position < entry[name]) Object.assign(entry, { [name]: position, [`${name}Overall`]: Number.isInteger(overall) ? overall : null });
    found.set(asin, entry);
  }
  return [...found.values()].sort((a, b) => (a.normal ?? 1e6) - (b.normal ?? 1e6) || (a.ad ?? 1e6) - (b.ad ?? 1e6));
}
/** The list, oldest first. Lowering the cap leaves out the newest ones. */
const splitByCap = (settings, added) => ({ checked: added.slice(0, settings.cap), leftOut: added.slice(settings.cap) });

export function createSearchPositions({ env = process.env, client = createSearchPositionsClient({ env }), store = createSearchPositionsStore(), changeStore, readListings, now = () => new Date() }) {
  const ago = (milliseconds) => new Date(now().getTime() - milliseconds);
  const listingsByAsin = async (workspaceId) => new Map((await readListings({ workspaceId })).filter(({ asin }) => asin).map((listing) => [listing.asin, listing]));
  const isDue = (settings, last) => (!last ? true : settings.weeklyOn && (last.isFirst || now() >= nextCheckAt(last.startedAt)));

  async function startRun({ workspaceId, settings, isFirst }) {
    const { checked } = splitByCap(settings, await store.listKeywords({ workspaceId }));
    const keywords = checked.slice(0, isFirst ? FIRST_CHECK_KEYWORDS : undefined).map(({ keyword }) => keyword);
    if (!keywords.length) return null;
    const cost = keywords.length * SEARCH_COST_MICROS;
    const balance = await client.getBalance();
    if (balance < cost) throw refuse(409, `The check of ${keywords.length} keywords costs about ${dollars(cost)}, and DataForSEO has ${dollars(balance)} left. Add money there. The check then starts by itself.`);
    return store.addRun({ workspaceId, isFirst, keywords });
  }

  async function sendQueued({ run, isTimeLeft }) {
    while (isTimeLeft()) {
      const claimed = await store.claimQueued({ runId: run.id, limit: TASKS_PER_REQUEST });
      if (!claimed.length) return;
      let answers;
      try { answers = await client.postSearches(claimed.map(({ keyword }) => keyword)); }
      catch (error) {
        // Only a clear refusal is safe to try again. Anything else may have been charged.
        if (error instanceof AmazonAdsError && !error.uncertain) await store.requeue({ ids: claimed.map(({ id }) => id) });
        throw error;
      }
      for (const [index, { id }] of claimed.entries()) {
        const { taskId, costMicros, problem } = answers[index];
        if (problem) await store.setFailed({ id, message: problem });
        else await store.setSent({ id, taskId, costMicros });
      }
    }
  }

  async function readWaiting({ workspaceId, run, isTimeLeft }) {
    const waiting = (await store.listChecks({ runId: run.id, status: "waiting" })).filter(({ sentAt }) => new Date(sentAt) <= ago(MINUTE_MS));
    if (!waiting.length) return;
    const titles = new Map([...await listingsByAsin(workspaceId)].map(([asin, { title }]) => [asin, title || asin]));
    if (!titles.size) throw refuse(409, "The app has no copy of the Amazon listings yet. Open Listings and press Refresh.");
    for (let from = 0; from < waiting.length && isTimeLeft(); from += READS_AT_ONCE) {
      await Promise.all(waiting.slice(from, from + READS_AT_ONCE).map(async ({ id, taskId }) => {
        const answer = await client.getSearch(taskId);
        if (!answer) return;
        if (answer.problem) { await store.setFailed({ id, message: answer.problem }); return; }
        const adCount = answer.items.filter(({ isAd }) => isAd).length;
        await store.setChecked({ id, checkedAt: answer.checkedAt, normalCount: answer.items.length - adCount, adCount, positions: findPositions(answer.items, titles) });
      }));
    }
  }

  async function advance({ workspaceId, run, isTimeLeft }) {
    await store.failOpen({ runId: run.id, status: "sending", before: ago(SENDING_LIMIT_MS).toISOString(), message: "It is not known whether this search was sent, so it was not sent again." });
    const isLate = new Date(run.startedAt) < ago(RUN_LIMIT_MS);
    if (!isLate) await sendQueued({ run, isTimeLeft });
    await readWaiting({ workspaceId, run, isTimeLeft });
    if (isLate) for (const status of ["queued", "waiting"]) await store.failOpen({ runId: run.id, status, message: "DataForSEO did not finish this search within a day." });
    if (await store.countOpen({ runId: run.id })) return "working";
    await store.finishRun({ runId: run.id });
    return "finished";
  }

  /** One step of the job that runs every 10 minutes. It starts a check when one is due and moves an open one on. */
  async function update({ workspaceId, isTimeLeft = () => true }) {
    const settings = await store.getSettings({ workspaceId });
    try {
      const [last] = await store.listRuns({ workspaceId, limit: 1 });
      let run = last && !last.finishedAt ? last : null;
      let action = "none";
      if (!run && isDue(settings, last)) run = await startRun({ workspaceId, settings, isFirst: !last });
      if (run) action = await advance({ workspaceId, run, isTimeLeft });
      if (settings.problem) await store.saveSettings({ workspaceId, problem: null });
      return { action, error: null };
    } catch (error) {
      if (!(error instanceof AmazonAdsError)) throw error;
      if (error.message !== settings.problem) await store.saveSettings({ workspaceId, problem: error.message });
      return { action: "stopped", error: error.message };
    }
  }

  /** The positions of one check, beside the one before it. */
  async function read({ workspaceId, userId = null, runId }) {
    const [settings, added, runs, listings, canSet] = await Promise.all([store.getSettings({ workspaceId }), store.listKeywords({ workspaceId }), store.listRuns({ workspaceId }), listingsByAsin(workspaceId), changeStore.isConfirmer({ workspaceId, userId })]);
    if (runId !== undefined && !runs.some(({ id }) => id === runId)) throw refuse(404, "There is no such check.");
    const tracked = splitByCap(settings, added);
    const open = runs.find(({ finishedAt }) => !finishedAt);
    const finished = runs.filter(({ finishedAt }) => finishedAt);
    const run = runId ? runs.find(({ id }) => id === runId) : finished[0] || open || null;
    const previous = run ? finished.find(({ startedAt }) => startedAt < run.startedAt) || null : null;
    const [checks, earlier, names, openCount] = await Promise.all([
      run ? store.listChecks({ runId: run.id }) : [], previous ? store.listChecks({ runId: previous.id }) : [],
      changeStore.namesFor({ workspaceId, ids: added.map(({ addedBy }) => addedBy) }), open ? store.countOpen({ runId: open.id }) : 0,
    ]);
    const before = new Map(earlier.filter(({ status }) => status === "checked").map((entry) => [entry.keyword, entry]));
    const origin = new Map(added.map((entry) => [entry.keyword, entry]));
    const describeOrigin = (keyword) => {
      const entry = origin.get(keyword);
      return { isTracked: Boolean(entry), addedBy: entry?.addedBy ? names.get(entry.addedBy) || null : null, addedAt: entry?.addedAt ?? null };
    };
    const rows = checks.map((entry) => {
      const last = before.get(entry.keyword);
      const now = new Map(entry.positions.map((position) => [position.asin, position]));
      const then = new Map((last?.positions || []).map((position) => [position.asin, position]));
      // A listing that was there last time and is gone now still has a row.
      const asins = entry.status === "checked" ? [...now.keys(), ...[...then.keys()].filter((asin) => !now.has(asin))] : [];
      return {
        keyword: entry.keyword, status: ["checked", "failed"].includes(entry.status) ? entry.status : "waiting", message: entry.message, checkedAt: entry.checkedAt, normalCount: entry.normalCount, adCount: entry.adCount, hasPrevious: Boolean(last), ...describeOrigin(entry.keyword),
        listings: asins.map((asin) => ({
          asin, sku: listings.get(asin)?.sku ?? null, title: now.get(asin)?.title || then.get(asin).title,
          normal: now.get(asin)?.normal ?? null, normalOverall: now.get(asin)?.normalOverall ?? null, ad: now.get(asin)?.ad ?? null, adOverall: now.get(asin)?.adOverall ?? null,
          previousNormal: then.get(asin)?.normal ?? null, previousAd: then.get(asin)?.ad ?? null,
        })),
      };
    });
    const inRun = new Set(rows.map(({ keyword }) => keyword));
    // Keywords someone just added show up right away, before their first check.
    if (!runId) for (const { keyword } of added) if (!inRun.has(keyword)) rows.push({ keyword, status: "new", message: null, checkedAt: null, normalCount: null, adCount: null, hasPrevious: false, ...describeOrigin(keyword), listings: [] });
    const last = runs[0];
    return {
      isConfigured: hasSearchPositionsConfig(env), problem: settings.problem, canSet, cap: settings.cap, weeklyOn: settings.weeklyOn,
      trackedCount: added.length, leftOut: tracked.leftOut.map(({ keyword }) => keyword), weeklyCostMicros: tracked.checked.length * SEARCH_COST_MICROS,
      nextCheckAt: open || !settings.weeklyOn ? null : last && !last.isFirst ? nextCheckAt(last.startedAt).toISOString() : now().toISOString(),
      open: open ? { startedAt: open.startedAt, keywordCount: open.keywordCount, doneCount: open.keywordCount - openCount } : null,
      runs, run, previousRun: previous, rows,
    };
  }

  function readWords(keywords) {
    if (!Array.isArray(keywords) || !keywords.length || keywords.length > KEYWORDS_PER_REQUEST) throw refuse(400, `Send a list of 1 to ${KEYWORDS_PER_REQUEST} keywords.`);
    return [...new Set(keywords.map(cleanKeyword))];
  }

  return {
    update, read,
    /** Saved positions of one keyword or one listing (ASIN or SKU), newest first. */
    async readHistory({ workspaceId, keyword, listing, from, to, offset = 0 }) {
      const isDay = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
      if (![from, to].every((value) => value === undefined || isDay(value))) throw refuse(400, "Give from and to as days, like 2026-12-28.");
      if (!Number.isInteger(offset) || offset < 0) throw refuse(400, "The offset must be a whole number.");
      const words = keyword === undefined ? null : cleanKeyword(keyword);
      if (words === "" || (listing !== undefined && (typeof listing !== "string" || !listing)) || (words === null && listing === undefined)) throw refuse(400, "Name a keyword or a listing.");
      const listings = await listingsByAsin(workspaceId);
      // A listing that left Amazon still has its history under its ASIN.
      const asin = listing === undefined ? null : [...listings.values()].find(({ sku }) => sku === listing)?.asin || listing;
      const end = new Date(to ? Date.parse(to) + DAY_MS : now().getTime() + DAY_MS).toISOString();
      const { count, rows } = await store.listHistory({ workspaceId, keyword: words, asin, from: `${from || "2000-01-01"}T00:00:00Z`, to: end, offset, limit: HISTORY_PAGE });
      return { count, rows: rows.map((row) => ({ ...row, positions: row.positions.filter((position) => !asin || position.asin === asin).map((position) => ({ ...position, sku: listings.get(position.asin)?.sku ?? null })) })) };
    },
    /** Every line gets its own answer. A full list refuses the rest instead of dropping something else. */
    async addKeywords({ workspaceId, userId, agentId = null, keywords }) {
      const words = readWords(keywords);
      const [settings, added] = await Promise.all([store.getSettings({ workspaceId }), store.listKeywords({ workspaceId })]);
      const known = new Set(added.map(({ keyword }) => keyword));
      let room = settings.cap - added.length;
      const results = words.map((keyword) => {
        const problem = keywordProblem(keyword);
        if (problem) return { keyword, result: "refused", problem };
        if (known.has(keyword)) return { keyword, result: "alreadyTracked" };
        if (room <= 0) return { keyword, result: "refused", problem: `The list is full: it can hold ${settings.cap} keywords. Remove some, or ask someone who can confirm ad changes to raise the limit.` };
        room -= 1;
        return { keyword, result: "added" };
      });
      const saved = results.filter(({ result }) => result === "added").map(({ keyword }) => keyword);
      await store.addKeywords({ workspaceId, addedBy: userId || agentId, keywords: saved });
      return { results, trackedCount: added.length + saved.length, cap: settings.cap };
    },
    /** A person can remove every keyword, a Claude only the ones it added itself. Saved positions stay. */
    async removeKeywords({ workspaceId, agentId = null, keywords }) {
      const words = readWords(keywords);
      const addedBy = new Map((await store.listKeywords({ workspaceId })).map((entry) => [entry.keyword, entry.addedBy]));
      const canRemove = (keyword) => addedBy.has(keyword) && (!agentId || addedBy.get(keyword) === agentId);
      await store.removeKeywords({ workspaceId, keywords: words.filter(canRemove) });
      const resultOf = (keyword) => (addedBy.has(keyword) && !canRemove(keyword) ? "addedBySomeoneElse" : addedBy.has(keyword) ? "removed" : "notTracked");
      return { results: words.map((keyword) => ({ keyword, result: resultOf(keyword) })) };
    },
    /** Only people who can confirm ad changes: these decide what is spent. `current` is what the page showed. */
    async setSettings({ workspaceId, userId, cap, weeklyOn, current }) {
      if (!await changeStore.isConfirmer({ workspaceId, userId })) throw refuse(403, "Your sign-in can't change this. Ask someone who can confirm ad changes.");
      const settings = await store.getSettings({ workspaceId });
      if (cap !== undefined) {
        if (!Number.isInteger(cap) || cap < 1 || cap > MAX_CAP) throw refuse(422, `Enter a whole number from 1 to ${MAX_CAP.toLocaleString("en-US")}.`);
        if (settings.cap !== current) throw refuse(409, "The limit was changed by someone else. Reload the page.");
      }
      if (weeklyOn !== undefined && typeof weeklyOn !== "boolean") throw refuse(400, "Say whether the weekly check is on.");
      await store.saveSettings({ workspaceId, cap, weeklyOn, ...(weeklyOn === false ? { problem: null } : {}) });
      return read({ workspaceId, userId });
    },
  };
}
