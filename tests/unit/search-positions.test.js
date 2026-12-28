import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { AmazonAdsError } from "../../api/_lib/amazon-ads-client.js";
import { createAmazonAdsHandler } from "../../api/_lib/amazon-ads-handler.js";
import { createSearchPositionsClient } from "../../api/_lib/search-positions-client.js";
import { cleanKeyword, createSearchPositions, findPositions, nextCheckAt } from "../../api/_lib/search-positions.js";
import { createScheduledSearchPositionsHandler } from "../../api/cron/check-search-positions.js";
import { describeAdded, filterPositions, positionChange, sortPositions, splitKeywords } from "../../src/amazon-ads-positions.js";

const workspaceId = "w";
const env = { DATAFORSEO_LOGIN: "login", DATAFORSEO_PASSWORD: "secret" };
const LISTINGS = [{ sku: "RN", asin: "B1", title: "Nurse reel" }, { sku: "COW", asin: "B2", title: "Cow reel" }, { sku: "GONE", asin: "", title: "No ASIN" }];
const found = (asin, position, isAd = false) => ({ asin, isAd, position, overall: position + 3 });

/** The database, in memory. The database test runs the same steps on the real one. */
function memoryStore() {
  let settings = { cap: 800, weeklyOn: false, problem: null };
  const keywords = [];
  const runs = [];
  const checks = [];
  let ids = 0;
  const OPEN = ["queued", "sending", "waiting"];
  const of = (id) => checks.find((entry) => entry.id === id);
  const store = {
    time: () => new Date(), checks, runs, keywords,
    getSettings: async () => ({ ...settings }),
    saveSettings: async ({ workspaceId: _, ...values }) => { settings = { ...settings, ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) }; },
    listKeywords: async () => keywords.map((entry) => ({ ...entry })),
    addKeywords: async ({ addedBy, keywords: words }) => { keywords.push(...words.map((keyword) => ({ keyword, addedBy, addedAt: "t" }))); },
    removeKeywords: async ({ keywords: words }) => { for (const word of words) keywords.splice(keywords.findIndex(({ keyword }) => keyword === word), 1); },
    listRuns: async ({ limit = 60 }) => [...runs].reverse().slice(0, limit).map((run) => ({ ...run })),
    addRun: async ({ isFirst, keywords: words }) => {
      const run = { id: `r${ids += 1}`, isFirst, keywordCount: words.length, startedAt: store.time().toISOString(), finishedAt: null };
      runs.push(run);
      checks.push(...words.map((keyword) => ({ id: `c${ids += 1}`, runId: run.id, keyword, status: "queued", taskId: null, sentAt: null, checkedAt: null, normalCount: null, adCount: null, positions: [], message: null })));
      return { ...run };
    },
    finishRun: async ({ runId }) => { runs.find(({ id }) => id === runId).finishedAt = store.time().toISOString(); },
    listChecks: async ({ runId, status }) => checks.filter((entry) => entry.runId === runId && (!status || entry.status === status)).map((entry) => ({ ...entry })),
    countOpen: async ({ runId }) => checks.filter((entry) => entry.runId === runId && OPEN.includes(entry.status)).length,
    claimQueued: async ({ runId, limit }) => checks.filter((entry) => entry.runId === runId && entry.status === "queued").slice(0, limit).map((entry) => ({ ...Object.assign(entry, { status: "sending", sentAt: store.time().toISOString() }) })),
    requeue: async ({ ids: list }) => { for (const id of list) Object.assign(of(id), { status: "queued", sentAt: null }); },
    setSent: async ({ id, taskId }) => { Object.assign(of(id), { status: "waiting", taskId }); },
    setChecked: async ({ id, ...values }) => { Object.assign(of(id), { status: "checked", ...values }); },
    setFailed: async ({ id, message }) => { Object.assign(of(id), { status: "failed", message }); },
    failOpen: async ({ runId, status, before, message }) => { for (const entry of checks) if (entry.runId === runId && entry.status === status && (!before || entry.sentAt < before)) Object.assign(entry, { status: "failed", message }); },
    listHistory: async () => ({ count: 1, rows: [{ keyword: "x", checkedAt: "t", normalCount: 99, adCount: 1, positions: [{ asin: "B1", normal: 1 }, { asin: "B2", normal: 2 }] }] }),
  };
  return store;
}
function setup({ words = ["rn badge", "badge reel"], balance = 1_000_000, results = {}, ...options } = {}) {
  const store = memoryStore();
  store.keywords.push(...words.map((keyword) => ({ keyword, addedBy: "claude", addedAt: "t" })));
  let time = new Date("2026-12-28T20:00:00Z"); // a Monday
  store.time = () => time;
  const client = {
    getBalance: vi.fn(async () => balance),
    postSearches: vi.fn(async (words) => words.map((keyword) => ({ taskId: keyword, costMicros: 1500 }))),
    getSearch: vi.fn(async (keyword) => ({ checkedAt: time.toISOString(), items: results[keyword] || [found("OTHER", 1)] })),
  };
  const service = createSearchPositions({
    env, store, client, readListings: async () => LISTINGS, now: () => time,
    changeStore: { isConfirmer: async ({ userId }) => userId === "mark", namesFor: async () => new Map([["claude", "Marketing"], ["mark", "Mark"]]) }, ...options,
  });
  return { store, client, service, results, step: (minutes = 10) => { time = new Date(time.getTime() + minutes * 60_000); return service.update({ workspaceId }); }, read: (values) => service.read({ workspaceId, ...values }) };
}

describe("search positions client", () => {
  const answering = (...answers) => { const fetchImpl = vi.fn(async () => { const next = answers.shift(); if (next instanceof Error) throw next; return { json: async () => next }; }); return { fetchImpl, client: createSearchPositionsClient({ env, fetchImpl }) }; };
  it("orders searches with only the words and the country", async () => {
    const { client, fetchImpl } = answering({ status_code: 20000, tasks: [{ status_code: 20100, id: "t1", cost: 0.0015 }, { status_code: 40501, status_message: "Invalid Field: 'keyword'." }] });
    expect(await client.postSearches(["100% nurse+rn", "bad"])).toEqual([{ taskId: "t1", costMicros: 1500 }, { problem: "Invalid Field: 'keyword'." }]);
    const [url, { body, headers }] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.dataforseo.com/v3/merchant/amazon/products/task_post");
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("login:secret").toString("base64")}`);
    expect(JSON.parse(body)[0]).toEqual({ keyword: "100%25 nurse%2Brn", location_code: 2840, language_code: "en_US", depth: 100 });
  });
  it("tells results, waiting, no results, and problems apart", async () => {
    const task = (values) => ({ status_code: 20000, tasks: [values] });
    const { client } = answering(
      task({ status_code: 40602 }), task({ status_code: 40102 }), task({ status_code: 40501, status_message: "Broken" }), task({ status_code: 20000, result: [{ items: null }] }),
      task({ status_code: 20000, result: [{ datetime: "2026-12-28 21:10:00 +00:00", items: [{ type: "amazon_paid", rank_group: 1, rank_absolute: 1, data_asin: "B1" }, { type: "related_searches" }, { type: "amazon_serp", rank_group: 1, rank_absolute: 2, data_asin: "B2" }] }] }),
    );
    expect(await client.getSearch("t")).toBeNull();
    expect(await client.getSearch("t")).toEqual({ checkedAt: null, items: [] });
    expect(await client.getSearch("t")).toEqual({ problem: "Broken" });
    expect(await client.getSearch("t")).toEqual({ problem: "DataForSEO sent no results for this search." });
    expect(await client.getSearch("t")).toEqual({ checkedAt: "2026-12-28T21:10:00.000Z", items: [{ isAd: true, position: 1, overall: 1, asin: "B1" }, { isAd: false, position: 1, overall: 2, asin: "B2" }] });
  });
  it("marks an answer that never came as uncertain, and a clear refusal not", async () => {
    const { client } = answering(new Error("timeout"), { status_code: 40100 }, { status_code: 40200, status_message: "Payment Required." }, { status_code: 50000, status_message: "Internal" });
    await expect(client.postSearches(["a"])).rejects.toMatchObject({ uncertain: true });
    await expect(client.getBalance()).rejects.toThrow("did not accept the login");
    await expect(client.postSearches(["a"])).rejects.toMatchObject({ uncertain: false, message: expect.stringContaining("Payment Required.") });
    await expect(client.postSearches(["a"])).rejects.toMatchObject({ uncertain: true });
  });
});

describe("search positions rules", () => {
  it("reads a keyword the same way however it is typed", () => {
    expect(cleanKeyword("  Nurse\n  Reel ")).toBe("nurse reel");
  });
  it("keeps the best place of our own listings only", () => {
    expect(findPositions([found("OTHER", 1), found("B2", 9), found("B1", 4), found("B1", 7), found("B1", 2, true), { asin: "B2", isAd: true, position: null }], new Map([["B1", "One"], ["B2", "Two"]]))).toEqual([
      { asin: "B1", title: "One", normal: 4, normalOverall: 7, ad: 2, adOverall: 5 }, { asin: "B2", title: "Two", normal: 9, normalOverall: 12, ad: null, adOverall: null },
    ]);
  });
  it("checks again on a Monday at least three days later", () => {
    for (const [last, next] of [["2026-12-28T12:05:00Z", "2027-01-04"], ["2026-12-31T12:00:00Z", "2027-01-04"], ["2027-01-01T12:00:00Z", "2027-01-04"], ["2027-01-01T13:00:00Z", "2027-01-11"], ["2027-01-03T12:00:00Z", "2027-01-11"]]) expect(nextCheckAt(last).toISOString()).toBe(`${next}T12:00:00.000Z`);
  });
});

describe("search positions checks", () => {
  it("runs one small first check, then waits until weekly checks are started", async () => {
    const words = Array.from({ length: 60 }, (_, index) => `word ${index}`);
    const { client, step, read, service, store } = setup({ words, results: { "word 0": [found("B1", 3), found("B1", 1, true)] } });
    expect(await step()).toEqual({ action: "working", error: null });
    expect(client.postSearches.mock.calls[0][0]).toEqual(words.slice(0, 50));
    expect(client.getSearch).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({ open: { keywordCount: 50, doneCount: 0 }, trackedCount: 60, weeklyCostMicros: 90_000, canSet: false });
    expect(await step()).toEqual({ action: "finished", error: null });
    const view = await read({ userId: "mark" });
    expect(view).toMatchObject({ open: null, canSet: true, weeklyOn: false, nextCheckAt: null, run: { isFirst: true } });
    expect(view.rows.find(({ keyword }) => keyword === "word 0")).toMatchObject({ status: "checked", isTracked: true, addedBy: "Marketing", hasPrevious: false, listings: [{ asin: "B1", sku: "RN", normal: 3, ad: 1, previousNormal: null }] });
    expect(view.rows.find(({ keyword }) => keyword === "word 1")).toMatchObject({ listings: [], normalCount: 1 });
    expect(await step(60 * 24 * 14)).toEqual({ action: "none", error: null });
    await expect(service.setSettings({ workspaceId, userId: "paula", weeklyOn: true })).rejects.toMatchObject({ statusCode: 403 });
    await service.setSettings({ workspaceId, userId: "mark", weeklyOn: true });
    await step();
    expect(store.runs).toHaveLength(2);
    expect(store.runs[1].keywordCount).toBe(60);
    expect(client.postSearches).toHaveBeenCalledTimes(2);
  });
  it("shows the check before beside the new one, also for a listing that dropped out", async () => {
    const { step, service, read, results } = setup({ results: { "rn badge": [found("B1", 9), found("B2", 20)] } });
    await step(); await step();
    await service.setSettings({ workspaceId, userId: "mark", weeklyOn: true });
    results["rn badge"] = [found("B1", 5)];
    await step(); await step();
    const view = await read();
    const row = view.rows.find(({ keyword }) => keyword === "rn badge");
    expect(row.hasPrevious).toBe(true);
    expect(row.listings.map(({ asin, normal, previousNormal }) => [asin, normal, previousNormal])).toEqual([["B1", 5, 9], ["B2", null, 20]]);
    const earlier = await read({ runId: view.previousRun.id });
    expect(earlier.rows.find(({ keyword }) => keyword === "rn badge").listings[0].normal).toBe(9);
    await expect(read({ runId: "nope" })).rejects.toMatchObject({ statusCode: 404 });
  });
  it("does not start without enough money, says so, and starts once there is", async () => {
    const { step, client, store, read } = setup({ balance: 100 });
    expect(await step()).toMatchObject({ action: "stopped", error: expect.stringContaining("has $0.00 left") });
    expect(store.runs).toHaveLength(0);
    expect((await read()).problem).toContain("Add money there");
    client.getBalance.mockResolvedValue(1_000_000);
    await step();
    expect(store.runs).toHaveLength(1);
    expect((await read()).problem).toBeNull();
  });
  it("never sends a search again that may have been charged", async () => {
    const { step, client, read } = setup();
    client.postSearches.mockRejectedValueOnce(new AmazonAdsError("DataForSEO did not answer.", { uncertain: true }));
    expect((await step()).action).toBe("stopped");
    expect((await step(5)).action).toBe("working");
    expect((await step(10)).action).toBe("finished");
    expect(client.postSearches).toHaveBeenCalledTimes(1);
    expect((await read()).rows[0]).toMatchObject({ status: "failed", message: expect.stringContaining("not known") });
  });
  it("sends a refused batch again, and gives up on answers after a day", async () => {
    const { step, client, read } = setup();
    client.postSearches.mockRejectedValueOnce(new AmazonAdsError("Refused.", { uncertain: false }));
    client.getSearch.mockResolvedValue(null);
    await step();
    expect(await step()).toMatchObject({ action: "working" });
    expect(client.postSearches).toHaveBeenCalledTimes(2);
    expect((await step(24 * 60)).action).toBe("finished");
    expect((await read()).rows.every(({ status }) => status === "failed")).toBe(true);
  });
  it("spends nothing while the list is empty, and starts once it has keywords", async () => {
    const { step, service, client, read } = setup({ words: [] });
    expect(await step()).toEqual({ action: "none", error: null });
    expect(client.getBalance).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({ rows: [], trackedCount: 0, problem: null });
    await service.addKeywords({ workspaceId, agentId: "claude", keywords: ["z first", "a second"] });
    expect((await step()).action).toBe("working");
    expect(client.postSearches.mock.calls[0][0]).toEqual(["z first", "a second"]);
  });
});

describe("search positions keyword list", () => {
  it("adds, reports each line, and refuses what does not fit instead of dropping others", async () => {
    const { service, step, read } = setup();
    await step();
    await service.setSettings({ workspaceId, userId: "mark", cap: 3, current: 800 });
    const added = await service.addKeywords({ workspaceId, agentId: "claude", keywords: ["Nurse  Lanyard", "nurse lanyard", "rn badge", "one more", "x".repeat(81)] });
    expect(added).toMatchObject({ trackedCount: 3, cap: 3 });
    expect(added.results.map(({ keyword, result }) => [keyword.slice(0, 20), result])).toEqual([["nurse lanyard", "added"], ["rn badge", "alreadyTracked"], ["one more", "refused"], ["x".repeat(20), "refused"]]);
    expect(added.results[2].problem).toContain("The list is full");
    expect((await read()).rows.find(({ keyword }) => keyword === "nurse lanyard")).toMatchObject({ status: "new", isTracked: true, addedBy: "Marketing" });
    await service.setSettings({ workspaceId, userId: "mark", cap: 2, current: 3 });
    expect((await read()).leftOut).toEqual(["nurse lanyard"]);
    await expect(service.setSettings({ workspaceId, userId: "mark", cap: 5, current: 3 })).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.setSettings({ workspaceId, userId: "mark", cap: 0, current: 2 })).rejects.toMatchObject({ statusCode: 422 });
    await expect(service.addKeywords({ workspaceId, keywords: "one" })).rejects.toMatchObject({ statusCode: 400 });
  });
  it("lets a Claude remove only what it added, and a person everything added", async () => {
    const { service, store } = setup({ words: [] });
    await service.addKeywords({ workspaceId, userId: "mark", keywords: ["from mark"] });
    await service.addKeywords({ workspaceId, agentId: "claude", keywords: ["from claude", "from mark"] });
    const remove = async (who, keywords) => (await service.removeKeywords({ workspaceId, ...who, keywords })).results.map(({ result }) => result);
    expect(await remove({ agentId: "claude" }, ["from mark", "from claude", "unknown"])).toEqual(["addedBySomeoneElse", "removed", "notTracked"]);
    expect(store.keywords.map(({ keyword }) => keyword)).toEqual(["from mark"]);
    expect(await remove({ userId: "paula" }, ["from mark"])).toEqual(["removed"]);
  });
  it("reads the history of a keyword or of one listing by SKU", async () => {
    const { service } = setup();
    expect((await service.readHistory({ workspaceId, listing: "COW" })).rows[0].positions).toEqual([{ asin: "B2", normal: 2, sku: "COW" }]);
    expect((await service.readHistory({ workspaceId, keyword: "X" })).rows[0].positions).toHaveLength(2);
    for (const values of [{}, { keyword: " " }, { keyword: "x", from: "yesterday" }, { keyword: "x", offset: -1 }]) await expect(service.readHistory({ workspaceId, ...values })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("search positions access", () => {
  const call = async (auth, body) => {
    const search = { read: vi.fn(async () => "view"), readHistory: vi.fn(async () => "history"), addKeywords: vi.fn(async () => "added"), removeKeywords: vi.fn(async () => "removed"), setSettings: vi.fn(async () => "set") };
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(answer) { this.body = answer; } };
    await createAmazonAdsHandler({ env: { AMAZON_ADS_REDIRECT_URI: "https://app.example/x" }, resolveAuth: async () => auth, createService: () => ({ configured: () => true, searchPositions: () => search }) })({ method: "POST", headers: {}, body }, res);
    return { ...res, search };
  };
  const claude = { workspaceId: "w", userId: null, agentId: "claude" };
  it("lets a Claude's key read, add, and remove, but not set the limit or the switch", async () => {
    expect((await call(claude, { action: "searchPositions" })).body).toEqual({ searchPositions: "view" });
    expect((await call(claude, { action: "searchPositionHistory", keyword: "x" })).body).toEqual({ searchPositionHistory: "history" });
    const added = await call(claude, { action: "addSearchKeywords", keywords: ["x"], agentId: "other" });
    expect(added.body).toEqual({ searchKeywords: "added" });
    expect(added.search.addKeywords.mock.calls[0][0]).toMatchObject({ agentId: "claude", keywords: ["x"] });
    expect((await call(claude, { action: "removeSearchKeywords", keywords: ["x"] })).search.removeKeywords.mock.calls[0][0]).toMatchObject({ agentId: "claude" });
    const refused = await call(claude, { action: "setSearchSettings", cap: 5000 });
    expect(refused.statusCode).toBe(403);
    expect(refused.search.setSettings).not.toHaveBeenCalled();
  });
});

describe("scheduled search positions", () => {
  const run = async (overrides = {}) => {
    const update = vi.fn(async () => ({ action: "working", error: null }));
    const recordRun = vi.fn(async () => ({}));
    const handler = createScheduledSearchPositionsHandler({ env: { CRON_SECRET: "s", ...env }, listWorkspaces: async () => [{ id: "w1" }, { id: "w2" }], recordRun, logError: vi.fn(), createService: () => ({ describe: async ({ workspaceId: id }) => ({ state: id === "w1" ? "connected" : "disconnected" }), searchPositions: () => ({ update: overrides.update || update }) }), ...overrides });
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
    await handler({ method: "GET", headers: { authorization: "Bearer s" }, ...overrides.req }, res);
    return { res, update, recordRun };
  };
  it("moves connected workspaces on and records only runs that did something", async () => {
    const { res, update, recordRun } = await run();
    expect(res).toMatchObject({ statusCode: 200, body: { status: "completed", workspaces: [{ workspaceId: "w1", action: "working" }] } });
    expect(update).toHaveBeenCalledTimes(1);
    expect(recordRun.mock.calls[0][0]).toMatchObject({ jobName: "scheduled_search_positions", status: "completed" });
    expect((await run({ update: async () => ({ action: "none", error: null }) })).recordRun).not.toHaveBeenCalled();
    expect((await run({ update: async () => { throw new Error("database"); } })).res.body.status).toBe("completed_with_issues");
  });
  it("does nothing without the secret or the login", async () => {
    expect((await run({ req: { headers: {} } })).res.statusCode).toBe(401);
    expect((await run({ env: { CRON_SECRET: "s" } })).res.body.status).toBe("not_configured");
  });
  it("runs every ten minutes", async () => {
    const config = JSON.parse(await readFile(new URL("../../vercel.json", import.meta.url), "utf8"));
    expect(config.crons.find(({ path }) => path === "/api/cron/check-search-positions").schedule).toBe("5-55/10 * * * *");
    expect(config.functions["api/cron/check-search-positions.js"].maxDuration).toBe(300);
  });
});

describe("search positions page", () => {
  it("reads typed keywords, filters, and describes changes", () => {
    expect(splitKeywords("Nurse Reel\n\nrn badge, nurse  reel ,")).toEqual(["nurse reel", "rn badge"]);
    const rows = [{ keyword: "a", status: "checked", listings: [{ title: "Cow", sku: "S1", normal: 1, ad: null }] }, { keyword: "b", status: "checked", listings: [] }, { keyword: "c", status: "new", listings: [] }];
    const names = (options) => filterPositions(rows, options).map(({ keyword }) => keyword).join("");
    expect([names(), names({ filter: "found" }), names({ filter: "missing" }), names({ search: "cow s1" })]).toEqual(["abc", "a", "b", "a"]);
    const more = [...rows, { keyword: "z", status: "checked", listings: [{ normal: null, ad: 2 }] }, { keyword: "y", status: "checked", listings: [{ normal: 90, ad: null }, { normal: null, ad: 1 }] }];
    expect(sortPositions([...more].reverse()).map(({ keyword }) => keyword).join("")).toBe("ayzcb");
    expect([positionChange(4, 9), positionChange(9, 4), positionChange(4, 4), positionChange(4, null), positionChange(null, null)]).toEqual(["Up 5", "Down 5", "Same", "New in the results", ""]);
    expect(describeAdded({ results: [{ result: "added" }, { result: "alreadyTracked" }, { result: "refused" }], trackedCount: 61, cap: 800 })).toBe("1 keyword added, 1 already on the list, 1 not added. The list now has 61 of at most 800.");
  });
});
