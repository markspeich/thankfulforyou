import { gzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { AmazonAdsError, createAmazonAdsClient } from "../../api/_lib/amazon-ads-client.js";
import { parseCsv, parseReport, reportFields, reportPeriod, summarizeReport } from "../../api/_lib/amazon-ads-report.js";
import { createAmazonAdsHistory } from "../../api/_lib/amazon-ads-history.js";
import { createAmazonAdsService } from "../../api/_lib/amazon-ads-service.js";
import { hashTodoKey } from "../../api/_lib/todo-service.js";
import { createAmazonAdsAuth, createAmazonAdsCallbackHandler, createAmazonAdsHandler } from "../../api/_lib/amazon-ads-handler.js";
import { createScheduledAmazonAdsHandler } from "../../api/cron/refresh-amazon-ads.js";
import { acos, filterSearchTerms } from "../../src/amazon-ads-page.js";
import { centsFrom, isBlocked } from "../../src/amazon-ads-controls.js";

const env = { AMAZON_ADS_CLIENT_ID: "client", AMAZON_ADS_CLIENT_SECRET: "secret", CRON_SECRET: "s" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const campaignCsv = (rows) => [reportFields("campaigns").join(","), ...rows].join("\n");
const termCsv = (rows) => [reportFields("searchTerms").join(","), ...rows].join("\n");

function fakeStore(connection = { status: "connected", accounts: [{ id: "a1", name: "Shop" }, { id: "a2", name: "Other" }], accountId: "a1" }, report = null) {
  const state = { connection, report };
  const patch = (values) => { state.report = { campaignRows: [], searchTermRows: [], ...state.report, ...values }; };
  return {
    state,
    getConnection: async () => state.connection, getReport: async () => state.report, getRefreshToken: async () => "refresh",
    saveConnection: vi.fn(async (values) => { state.connection = { status: "connected", accounts: values.accounts, accountId: values.accountId }; }),
    selectAccount: async ({ accountId }) => { state.connection = { ...state.connection, accountId }; },
    markReconnectRequired: async () => { state.connection = { ...state.connection, status: "reconnect_required" }; },
    savePending: async ({ pending }) => patch({ pending, lastCheckedAt: null, error: null }),
    markChecked: async () => patch({ lastCheckedAt: "2026-12-23T20:00:00Z" }),
    saveResults: async ({ workspaceId, ...values }) => patch({ ...values, fetchedAt: "2026-12-23T20:00:00Z", pending: null, error: null }),
    saveFailure: async ({ message }) => patch({ pending: null, error: message }),
  };
}

const targetCsv = (lines) => [reportFields("targets").join(","), ...lines].join("\n");
const reportIdFor = (fields) => (fields.includes("searchTerm.value") ? "terms" : fields.includes("adGroupTarget.id") ? "targets" : "campaigns");

// Answers like Amazon: sign-in, then one report per kind. Without `targets`, Amazon refuses that report.
function fakeAmazon({ status = "COMPLETED", campaigns = campaignCsv(["2026-12-22,SPONSORED_PRODUCTS,1,Nurse,100,10,5.50,39.98,2,USD"]), terms = termCsv(["2026-12-22,1,Nurse,9,Group,nurse badge reel,100,10,5.50,39.98,2,USD"]), token = () => json({ access_token: "access" }), targets = targetCsv(["2026-12-22,1,77,100,10,5.50,39.98,2,USD"]) } = {}) {
  const requests = [];
  const fetchImpl = vi.fn(async (url, options = {}) => {
    requests.push({ url: String(url), options, body: typeof options.body === "string" ? JSON.parse(options.body) : null });
    if (url.includes("/auth/o2/token")) return token();
    if (url.endsWith("/create/reports") && !targets && reportIdFor(JSON.parse(options.body).reports[0].query.fields) === "targets") return json({ success: null, error: [{ index: 0, errors: [{ code: "INVALID", message: "Unknown field" }] }] }, 207);
    if (url.endsWith("/create/reports")) return json({ success: [{ index: 0, report: { reportId: reportIdFor(JSON.parse(options.body).reports[0].query.fields), status: "PENDING" } }], error: null }, 207);
    if (url.endsWith("/retrieve/reports")) { const id = JSON.parse(options.body).reportIds[0]; return json({ success: [{ report: { reportId: id, status, failureReason: status === "FAILED" ? "Bad field" : null, completedReportParts: status === "COMPLETED" ? [{ url: `https://files.example/${id}` }] : null } }], error: null }, 207); }
    if (url.endsWith("/campaigns")) return new Response(gzipSync(campaigns));
    if (url.endsWith("/terms")) return new Response(terms);
    if (url.endsWith("/targets")) return new Response(targets);
    throw new Error(`unexpected ${url}`);
  });
  return { requests, fetchImpl };
}
function setup({ amazon = fakeAmazon(), store = fakeStore(), now = () => new Date("2026-12-23T20:30:00Z") } = {}) {
  return { amazon, store, service: createAmazonAdsService({ env, store, now, client: createAmazonAdsClient({ env, fetchImpl: amazon.fetchImpl }) }) };
}

describe("Amazon Ads report rows", () => {
  it("reads quoted CSV cells", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, ""y""",2\r\n')).toEqual([["a", "b"], ['x, "y"', "2"]]);
  });
  it("stops when Amazon leaves out a column instead of showing zeros", () => {
    expect(() => parseReport("campaigns", "date.value,campaign.id\n2026-12-22,1")).toThrow(/missing .*metric\.totalCost/);
    expect(() => parseReport("campaigns", campaignCsv(["2026-12-22,SP,1,A,x,1,1,1,1,USD"]))).toThrow(/cannot read/);
  });
  it("ends the period yesterday in Amazon's Pacific ad day", () => {
    expect(reportPeriod(new Date("2026-12-23T05:00:00Z"))).toEqual({ startDate: "2026-11-22", endDate: "2026-12-21" });
  });
  it("totals each period and keeps the same words in two ad groups apart", () => {
    const campaignRows = parseReport("campaigns", campaignCsv(["2026-12-22,SP,1,A,10,2,1.10,0,0,USD", "2026-12-10,SP,1,A,10,3,2.20,20,1,USD"]));
    const searchTermRows = parseReport("searchTerms", termCsv(["2026-12-22,1,A,1,G,reel,1,1,1,0,0,USD", "2026-12-22,1,A,2,G,reel,1,1,2,0,0,USD"]));
    const [week, , month] = summarizeReport({ campaignRows, searchTermRows, endDate: "2026-12-22" });
    expect(week).toMatchObject({ startDate: "2026-12-16", totals: { spendCents: 110, clicks: 2, orders: 0 }, searchTermCount: 2 });
    expect(week.searchTerms.map((term) => term.spendCents)).toEqual([200, 100]);
    expect(month.totals).toMatchObject({ spendCents: 330, salesCents: 2000, orders: 1 });
  });
  it("shows ACOS and finds terms that cost money without orders", () => {
    expect(acos({ spendCents: 550, salesCents: 2000 })).toBe("27.5%");
    expect(acos({ spendCents: 550, salesCents: 0 })).toBe("No sales");
    const terms = [{ term: "reel", campaign: "A", adGroup: "G", spendCents: 5, orders: 0 }, { term: "badge", campaign: "A", adGroup: "G", spendCents: 5, orders: 1 }];
    expect(filterSearchTerms(terms, { noOrders: true })).toEqual([terms[0]]);
    expect(filterSearchTerms(terms, { search: "a badge" })).toEqual([terms[1]]);
    const named = [{ ...terms[0], campaignId: "1" }, { ...terms[1], campaignId: "2" }];
    expect(filterSearchTerms(named, { campaigns: [{ id: "2" }] })).toEqual([named[1]]);
  });
});

describe("Amazon Ads service", () => {
  it("asks for the reports, then saves them once Amazon is done", async () => {
    const { service, amazon } = setup();
    expect(await service.start({ workspaceId: "w" })).toMatchObject({ state: "connected", pending: true, periods: null });
    const view = await service.collect({ workspaceId: "w" });
    expect(view).toMatchObject({ pending: false, error: null });
    expect(view.periods[0]).toMatchObject({ totals: { spendCents: 550, salesCents: 3998, orders: 2 }, searchTerms: [{ term: "nurse badge reel" }] });
    // Only reports are created, and the download link never receives the sign-in.
    expect(new Set(amazon.requests.map(({ url }) => new URL(url).pathname))).toEqual(new Set(["/auth/o2/token", "/adsApi/v1/create/reports", "/adsApi/v1/retrieve/reports", "/campaigns", "/terms", "/targets"]));
    expect(amazon.requests.filter(({ url }) => url.startsWith("https://files.example")).every(({ options }) => !options.headers)).toBe(true);
  });
  it("checks at most once a minute", async () => {
    const { service, amazon } = setup({ amazon: fakeAmazon({ status: "PROCESSING" }), now: () => new Date("2026-12-23T20:00:20Z") });
    await service.start({ workspaceId: "w" });
    await service.collect({ workspaceId: "w" });
    const calls = amazon.requests.length;
    expect(await service.collect({ workspaceId: "w" })).toMatchObject({ pending: true });
    expect(amazon.requests).toHaveLength(calls);
  });
  it("keeps earlier results when a report fails", async () => {
    const good = setup();
    await good.service.start({ workspaceId: "w" });
    await good.service.collect({ workspaceId: "w" });
    const { service } = setup({ store: good.store, amazon: fakeAmazon({ status: "FAILED" }) });
    await service.start({ workspaceId: "w" });
    const view = await service.collect({ workspaceId: "w" });
    expect(view.error).toContain("Bad field");
    expect(view.periods[0].totals.spendCents).toBe(550);
  });
  it("gives up on a report after three hours", async () => {
    let time = "2026-12-23T20:30:00Z";
    const { service } = setup({ amazon: fakeAmazon({ status: "PENDING" }), now: () => new Date(time) });
    await service.start({ workspaceId: "w" });
    time = "2026-12-23T23:31:00Z";
    expect(await service.collect({ workspaceId: "w" })).toMatchObject({ pending: false, error: expect.stringContaining("too long") });
  });
  it("asks to reconnect when Amazon rejects the saved sign-in", async () => {
    const { service } = setup({ amazon: fakeAmazon({ token: () => json({ error: "invalid_grant" }, 400) }) });
    await expect(service.start({ workspaceId: "w" })).rejects.toThrow(/Connect Amazon Ads again/);
    expect((await service.describe({ workspaceId: "w" })).state).toBe("reconnect_required");
  });
  it("hides another account's results and starts over after switching accounts", async () => {
    const { service, amazon } = setup();
    await service.start({ workspaceId: "w" });
    await service.collect({ workspaceId: "w" });
    await service.start({ workspaceId: "w" });
    expect(await service.selectAccount({ workspaceId: "w", accountId: "a2" })).toMatchObject({ account: { name: "Other" }, pending: true, periods: null });
    expect(amazon.requests.filter(({ url }) => url.endsWith("/create/reports")).at(-1).body.accessRequestedAccounts).toEqual([{ advertiserAccountId: "a2" }]);
    await expect(service.selectAccount({ workspaceId: "w", accountId: "x" })).rejects.toThrow(/listed/);
  });
  it("reports missing setup without touching the database", async () => {
    const service = createAmazonAdsService({ env: {}, client: {}, store: {} });
    expect(await service.describe({ workspaceId: "w" })).toEqual({ state: "not_configured" });
  });
  it("lists only US accounts", async () => {
    const pages = [{ advertiserAccounts: [{ advertiserAccountId: "ca", displayName: "CA", alternateIds: [{ countryCode: "CA" }] }], nextToken: "n" }, { advertiserAccounts: [{ advertiserAccountId: "us", displayName: "Shop", alternateIds: [{ countryCode: "US" }] }] }];
    const client = createAmazonAdsClient({ env, fetchImpl: async () => json(pages.shift()) });
    expect(await client.listUsAccounts({ accessToken: "t" })).toEqual([{ id: "us", name: "Shop" }]);
  });
});

describe("Amazon Ads routes", () => {
  const key = Buffer.alloc(32, 1);
  function response() {
    return { headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, redirect(location) { this.location = location; } };
  }
  const service = { configured: () => true, authorizeUrl: ({ redirectUri, state }) => `${redirectUri}|${state}`, connect: vi.fn(async () => ({ accountId: "a1" })), start: vi.fn(async () => ({})), describe: async () => ({ state: "not_configured" }) };
  const handler = createAmazonAdsHandler({ env, resolveAuth: async () => ({ workspaceId: "w", userId: "u" }), createService: () => service, readKey: () => key, now: () => 1000 });
  const callback = (now = 2000) => createAmazonAdsCallbackHandler({ env, createService: () => service, readKey: () => key, now: () => now });

  it("connects only the browser that asked, within fifteen minutes", async () => {
    const started = response();
    await handler({ method: "POST", headers: { host: "app.example" }, body: { action: "connect" } }, started);
    const [redirectUri, state] = started.body.authorizeUrl.split("|");
    expect(redirectUri).toBe("https://app.example/api/amazon-ads-callback");
    const cookie = started.headers["Set-Cookie"].split(";")[0];
    const finish = async (request, now) => { const res = response(); await callback(now)({ method: "GET", headers: { cookie }, query: { code: "c", state }, ...request }, res); return res.location; };
    expect(await finish({ query: { code: "c", state: "other" } })).toBe("/amazon-ads?connection=failed");
    expect(await finish({ headers: {} })).toBe("/amazon-ads?connection=failed");
    expect(await finish({}, 1000 + 901_000)).toBe("/amazon-ads?connection=failed");
    expect(await finish({ query: { error: "access_denied" } })).toBe("/amazon-ads?connection=cancelled");
    expect(service.connect).not.toHaveBeenCalled();
    expect(await finish({})).toBe("/amazon-ads?connection=connected");
    expect(service.connect.mock.calls[0][0]).toMatchObject({ workspaceId: "w", userId: "u", code: "c", redirectUri });
  });
  it("tells the operator which return URL to register", async () => {
    const res = response();
    await handler({ method: "GET", headers: { host: "app.example" } }, res);
    expect(res.body).toEqual({ state: "not_configured", returnUrl: "https://app.example/api/amazon-ads-callback" });
  });
  it("routes the page and its API", async () => {
    const config = JSON.parse(await readFile("vercel.json", "utf8"));
    expect(config.rewrites).toContainEqual({ source: "/api/amazon-ads", destination: "/api/etsy-connection?resource=amazon-ads" });
    expect(config.rewrites).toContainEqual({ source: "/api/amazon-ads-callback", destination: "/api/etsy-connection?resource=amazon-ads-callback" });
    expect(new RegExp(`^${config.rewrites.at(-1).source}$`).test("/amazon-ads")).toBe(true);
    expect(config.crons).toContainEqual({ path: "/api/cron/refresh-amazon-ads", schedule: "45 * * * *" });
  });
  it("asks for new results once a day and collects waiting ones every hour", async () => {
    const now = () => new Date("2026-12-23T20:45:00Z");
    // A failure here must not stop the reports.
    const refreshSuggestions = vi.fn(async () => { throw new Error("busy"); });
    const updateHistory = vi.fn(async () => { throw new Error("no history"); });
    const run = async (report) => {
      const scheduled = { start: vi.fn(async () => ({ error: null })), collect: vi.fn(async () => ({ error: null })), changes: () => ({ refreshSuggestions }), updateHistory };
      const res = response();
      await createScheduledAmazonAdsHandler({ env, now, listWorkspaces: async () => [{ id: "w" }], createStore: () => fakeStore(undefined, report), createService: () => scheduled, recordRun: async () => {}, logError: () => {} })({ method: "GET", headers: { authorization: "Bearer s" } }, res);
      return [scheduled.start.mock.calls.length, scheduled.collect.mock.calls.length, res.statusCode];
    };
    expect(await run(null)).toEqual([1, 0, 200]);
    expect(await run({ pending: {}, lastAttemptAt: "2026-12-23T19:45:00Z" })).toEqual([0, 1, 200]);
    expect(await run({ lastAttemptAt: "2026-12-23T19:45:00Z" })).toEqual([0, 0, 200]);
    expect(await run({ lastAttemptAt: "2026-12-22T20:45:00Z" })).toEqual([1, 0, 200]);
    expect(refreshSuggestions).toHaveBeenCalledTimes(4);
    expect(updateHistory).toHaveBeenCalledTimes(4);
  });
});

describe("Amazon Ads results per keyword", () => {
  const later = () => new Date("2026-12-23T20:30:00Z");
  it("adds spend and orders for each keyword", async () => {
    const { service, store } = setup({ now: later });
    await service.start({ workspaceId: "w" });
    const view = await service.collect({ workspaceId: "w" });
    expect(view).toMatchObject({ error: null, targetError: null });
    expect(view.periods[2].targets).toEqual([{ id: "77", spendCents: 550, salesCents: 3998, orders: 2, clicks: 10, impressions: 100 }]);
    expect(store.state.report.targetRows).toHaveLength(1);
  });
  it.each([["refused", null, /Unknown field/], ["unreadable", "date.value,campaign.id\n2026-12-22,1", /missing .*adGroupTarget\.id/]])("keeps the other results when Amazon's keyword report is %s", async (_, targets, reason) => {
    const { service } = setup({ now: later, amazon: fakeAmazon({ targets }) });
    await service.start({ workspaceId: "w" });
    const view = await service.collect({ workspaceId: "w" });
    expect(view).toMatchObject({ pending: false, error: null });
    expect(view.targetError).toMatch(reason);
    expect(view.periods[2]).toMatchObject({ totals: { spendCents: 550 }, targets: null });
  });
});

describe("Amazon Ads changes", () => {
  const who = { workspaceId: "w", userId: "mark" };
  const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const adsCampaign = (campaignId, value, state = "ENABLED", extra = {}) => ({ campaignId, name: `Campaign ${campaignId}`, state, budgets: [{ budgetType: "MONETARY", recurrenceTimePeriod: "DAILY", budgetValue: { monetaryBudgetValue: { monetaryBudget: { currencyCode: "USD", value, ...extra } } } }] });

  const adsGroup = (adGroupId, campaignId, defaultBid) => ({ adGroupId, campaignId, name: `Group ${adGroupId}`, state: "ENABLED", bid: { currencyCode: "USD", defaultBid } });
  const adsTarget = (targetId, adGroupId, bid, targetDetails = { keywordTarget: { keyword: `keyword ${targetId}`, matchType: "BROAD" } }) => ({ targetId, adGroupId, state: "ENABLED", negative: false, bid: { currencyCode: "USD", ...(bid ? { bid } : {}) }, targetDetails });

  function changeStore({ limit = null, confirmers = ["mark"], limits = {} } = {}) {
    const settings = { limitCents: limit, maxBidCents: null, maxBudgetCents: null, maxIncreasePercent: null, isStopped: false, ...limits };
    const rows = [];
    const suggestions = {};
    let time = 0;
    return {
      rows, suggestions, listSuggestions: async () => ({ ...suggestions }), saveSuggestions: async ({ suggestions: found }) => { Object.assign(suggestions, found); }, settings,
      isConfirmer: async ({ userId }) => confirmers.includes(userId), countReady: async () => rows.filter(({ status }) => status === "ready").length, getLimits: async () => ({ ...settings }),
      startLimit: async ({ limitCents }) => { settings.limitCents ??= limitCents; },
      setLimits: async ({ before, after }) => { if (Object.keys(before).some((name) => before[name] !== after[name] && settings[name] !== before[name])) return false; Object.assign(settings, after); return true; },
      setStopped: async ({ isStopped }) => { settings.isStopped = isStopped; },
      addChanges: async ({ workspaceId, accountId, userId, changes, replacedIds }) => changes.map((change) => { for (const row of rows) if (replacedIds.includes(row.id)) row.status = "discarded"; rows.push({ id: id(rows.length + 1), accountId, status: "ready", message: null, createdBy: userId, confirmedBy: null, createdAt: String(time += 1), ...change }); return rows.at(-1).id; }),
      listBatch: async ({ batchId }) => rows.filter((row) => row.batchId === batchId).map((row) => ({ ...row })),
      listChanges: async () => rows.map((row) => ({ ...row })).reverse(), getChange: async (query) => { const row = rows.find((entry) => entry.id === query.id); return row && { ...row }; },
      addChange: async ({ workspaceId, userId, ...change }) => { for (const row of rows) if (row.campaignId === change.campaignId && row.itemId === change.itemId && (!change.itemId || row.field === change.field) && row.status === "ready") row.status = "discarded"; rows.push({ id: id(rows.length + 1), status: "ready", message: null, createdBy: userId, confirmedBy: null, createdAt: String(time += 1), ...change }); return rows.at(-1); },
      discardChange: async (query) => { const row = rows.find((entry) => entry.id === query.id && entry.status === "ready"); if (row) Object.assign(row, { status: "discarded", message: query.message || null }); return Boolean(row); },
      discardChanges: async ({ ids }) => { const found = rows.filter((row) => ids.includes(row.id) && row.status === "ready"); for (const row of found) row.status = "discarded"; return [...new Set(found.map(({ createdBy }) => createdBy))]; },
      listDecided: async ({ createdBy }) => rows.filter((row) => row.createdBy === createdBy && row.status !== "ready").map((row) => ({ ...row })),
      setCampaign: async ({ id: changeId, campaignId }) => { rows.find((row) => row.id === changeId).campaignId = campaignId; },
      claimChange: async (query) => { if (rows.some((row) => row.status === "sending")) return false; const row = rows.find((entry) => entry.id === query.id && entry.status === (query.from || "ready")); if (row) Object.assign(row, { status: "sending", confirmedBy: query.userId, confirmedAt: "2026-12-27T20:00:00Z", ...(query.batchId ? { batchId: query.batchId } : {}) }); return Boolean(row); },
      finishChange: async ({ id: changeId, status, message = null }) => { Object.assign(rows.find((row) => row.id === changeId), { status, message }); },
      expireSending: async () => {}, namesFor: async () => new Map([["mark", "mark@example.com"]]),
    };
  }
  // Keeps campaigns like Amazon does. `answer` replaces what an update returns.
  function setupChanges({ campaigns = [adsCampaign("1", 10), adsCampaign("2", 5), adsCampaign("3", 20, "PAUSED")], store = changeStore(), answer = null, accounts, now = () => new Date("2026-12-27T20:00:30Z"), adGroups = [adsGroup("g1", "1", 0.5)], targets = [adsTarget("k1", "g1", 0.7), adsTarget("k2", "g1")], ads = [], ideas, bidsFail = false, suggest, alert, listings = [], wait = vi.fn(async () => {}) } = {}) {
    const updates = [];
    const requests = [];
    // A slow Amazon accepts new bidding but does not show it yet.
    const control = { isSlow: false };
    const fetchImpl = async (url, options) => {
      if (url.includes("/auth/o2/token")) return json({ access_token: "access" });
      requests.push({ url, headers: options.headers });
      const body = JSON.parse(options.body);
      if (url.endsWith("/query/advertiserAccounts")) return json({ advertiserAccounts: [{ advertiserAccountId: "a1", displayName: "Shop", alternateIds: [{ countryCode: "CA", profileId: 7 }, { countryCode: "US", profileId: 8 }] }] });
      if (url.endsWith("/query/campaigns")) return json({ campaigns });
      if (bidsFail && url.endsWith("/query/targets")) return json({ message: "Not today" }, 400);
      if (url.endsWith("/query/adGroups")) return json({ adGroups });
      if (url.endsWith("/query/ads")) return json({ ads });
      if (url.endsWith("/sp/targets/keywords/recommendations")) return ideas(body, options.headers);
      if (url.endsWith("/query/targets")) return json({ targets: body.nextToken ? targets.slice(1) : targets.slice(0, 1), ...(body.nextToken || targets.length < 2 ? {} : { nextToken: "more" }) });
      if (url.endsWith("/sp/targets/bid/recommendations") && suggest) return suggest(body);
      if (url.endsWith("/create/targets") || url.endsWith("/delete/targets")) {
        updates.push(body);
        if (answer) return answer();
        if (body.targetIds) for (const targetId of body.targetIds) targets.splice(targets.findIndex((entry) => entry.targetId === targetId), 1);
        else targets.push({ ...body.targets[0], targetId: `new${targets.length}` });
        return json({ success: [{ index: 0 }], error: [] }, 207);
      }
      if (!url.includes("/update/")) throw new Error(`unexpected ${url}`);
      updates.push(Object.values(body)[0]);
      if (answer) return answer();
      if (body.targets?.[0].state) { targets.find((entry) => entry.targetId === body.targets[0].targetId).state = body.targets[0].state; return json({ success: [{ index: 0 }], error: [] }, 207); }
      if (body.targets) { const found = targets.find((entry) => entry.targetId === body.targets[0].targetId); found.bid = { currencyCode: "USD", ...(body.targets[0].bid.bid === null ? {} : body.targets[0].bid) }; return json({ success: [{ index: 0 }], error: [] }, 207); }
      if (body.ads) { Object.assign(ads.find((entry) => entry.adId === body.ads[0].adId), body.ads[0]); return json({ success: [{ index: 0 }], error: [] }, 207); }
      if (body.adGroups?.[0].state) { adGroups.find((entry) => entry.adGroupId === body.adGroups[0].adGroupId).state = body.adGroups[0].state; return json({ success: [{ index: 0 }], error: [] }, 207); }
      if (body.adGroups) { Object.assign(adGroups.find((entry) => entry.adGroupId === body.adGroups[0].adGroupId).bid, body.adGroups[0].bid); return json({ success: [{ index: 0 }], error: [] }, 207); }
      const [{ campaignId, state, budgets, optimizations }] = body.campaigns;
      const campaign = campaigns.find((entry) => entry.campaignId === campaignId);
      if (state) campaign.state = state;
      for (const key of ["name", "startDateTime", "endDateTime"]) if (body.campaigns[0][key]) campaign[key] = body.campaigns[0][key];
      if (optimizations && !control.isSlow) campaign.optimizations = optimizations;
      if (budgets) campaign.budgets[0].budgetValue.monetaryBudgetValue.monetaryBudget.value = budgets[0].budgetValue.monetaryBudgetValue.monetaryBudget.value;
      return json({ success: [{ index: 0, campaign }], error: [] }, 207);
    };
    const connections = fakeStore({ status: "connected", accounts: accounts || [{ id: "a1", name: "Shop" }], accountId: "a1" });
    connections.saveAccounts = vi.fn(async (values) => { connections.state.connection = { ...connections.state.connection, accounts: values.accounts }; });
    const service = createAmazonAdsService({ env, store: connections, changeStore: store, alert, findListings: async () => listings, now, client: createAmazonAdsClient({ env, fetchImpl, wait }) });
    return { changes: service.changes(), service, store, updates, requests, campaigns, connections, targets, adGroups, control };
  }
  const prepare = (changes, campaignId, field, value, userId = "mark") => changes.prepare({ ...who, userId, campaignId, field, value });
  const send = (changes, changeId, extra = {}) => changes.confirm({ ...who, id: changeId, confirmed: true, ...extra });

  it("reads the US campaigns and starts the limit at the running total", async () => {
    const { changes, requests, connections, service } = setupChanges();
    expect(await changes.describe(who)).toMatchObject({ totalCents: 1500, limitCents: 1500, canConfirm: true, campaigns: [{ id: "1", budgetCents: 1000, state: "ENABLED" }, { id: "2" }, { id: "3", state: "PAUSED" }] });
    expect(requests.at(-1).headers).toMatchObject({ "Amazon-Advertising-API-Scope": "8" });
    expect(requests.at(-1).headers).not.toHaveProperty("Amazon-Ads-AccountId");
    await changes.describe(who);
    expect(connections.saveAccounts).toHaveBeenCalledTimes(1);
    expect((await service.describe({ workspaceId: "w" })).accounts).toEqual([{ id: "a1", name: "Shop" }]);
  });
  it("sends only the confirmed value, and keeps it in the log", async () => {
    const { changes, updates, store } = setupChanges();
    const { changeId, controls } = await prepare(changes, "1", "state", "PAUSED");
    expect(updates).toEqual([]);
    expect(controls.changes[0]).toMatchObject({ status: "ready", totalBefore: 1500, totalAfter: 500, preparedBy: "mark@example.com" });
    await expect(changes.confirm({ ...who, id: changeId })).rejects.toThrow(/Confirm/);
    expect(await send(changes, changeId)).toMatchObject({ controls: { totalCents: 500, limitCents: 1500 } });
    expect(updates).toEqual([[{ campaignId: "1", state: "PAUSED" }]]);
    expect(store.rows[0]).toMatchObject({ status: "applied", before: "ENABLED", after: "PAUSED", confirmedBy: "mark" });
    await expect(send(changes, changeId)).rejects.toThrow(/no longer waiting/);
    const back = await prepare(changes, "1", "state", "ENABLED");
    await send(changes, back.changeId);
    const lower = await prepare(changes, "1", "budget", 750);
    await send(changes, lower.changeId);
    expect(updates.at(-1)).toEqual([{ campaignId: "1", budgets: [{ budgetType: "MONETARY", recurrenceTimePeriod: "DAILY", budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: 7.5 } } } }] }]);
  });
  it("lets only a confirmer send changes or set the limit", async () => {
    const { changes, updates } = setupChanges();
    const { changeId, controls } = await prepare(changes, "1", "budget", 800, "assistant");
    expect(controls.canConfirm).toBe(false);
    await expect(send(changes, changeId, { userId: "assistant" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(changes.setLimits({ ...who, userId: "assistant", values: { limitCents: 9000 }, current: { limitCents: 1500 } })).rejects.toMatchObject({ statusCode: 403 });
    expect(updates).toEqual([]);
  });
  it("refuses a restart or raise above the limit, but always allows a lower total", async () => {
    const { changes, updates, store } = setupChanges({ store: changeStore({ limit: 1200 }) });
    await expect(prepare(changes, "3", "state", "ENABLED")).rejects.toThrow(/\$35\.00, above your limit of \$12\.00/);
    await expect(prepare(changes, "1", "budget", 1100)).rejects.toThrow(/above your limit/);
    // A paused campaign costs nothing, so its budget is free to change until it is restarted.
    await prepare(changes, "3", "budget", 2500);
    await send(changes, (await prepare(changes, "1", "budget", 900)).changeId);
    expect(updates).toHaveLength(1);
    // The limit is checked again when the change is sent.
    await changes.setLimits({ ...who, values: { limitCents: 2000 }, current: { limitCents: 1200 } });
    const { changeId } = await prepare(changes, "1", "budget", 1400);
    await changes.setLimits({ ...who, values: { limitCents: 1400 }, current: { limitCents: 2000 } });
    await expect(send(changes, changeId)).rejects.toThrow(/above your limit/);
    expect(updates).toHaveLength(1);
    expect(store.rows.at(-1).status).toBe("failed");
    await expect(changes.setLimits({ ...who, values: { limitCents: 5000 }, current: { limitCents: 9999 } })).rejects.toThrow(/someone else/);
  });
  it("needs an extra tick for more than double the budget", async () => {
    const { changes, updates } = setupChanges({ store: changeStore({ limit: 100000 }) });
    const first = await prepare(changes, "1", "budget", 2100);
    expect(first.controls.changes[0].isLarge).toBe(true);
    await expect(send(changes, first.changeId)).rejects.toThrow(/more than doubles/);
    expect(updates).toEqual([]);
    const { changeId } = await prepare(changes, "1", "budget", 2100);
    await send(changes, changeId, { largeChange: true });
    expect(updates).toHaveLength(1);
    expect((await prepare(changes, "2", "budget", 1000)).controls.changes[0].isLarge).toBe(false);
  });
  it("sends nothing when the campaign changed on Amazon after the review", async () => {
    const { changes, updates, campaigns, store } = setupChanges({ store: changeStore({ limit: 100000 }) });
    const { changeId } = await prepare(changes, "1", "budget", 1200);
    campaigns[0].budgets[0].budgetValue.monetaryBudgetValue.monetaryBudget.value = 30;
    expect((await changes.describe(who)).changes[0].moved).toBe(true);
    await expect(send(changes, changeId)).rejects.toThrow(/changed on Amazon/);
    expect(updates).toEqual([]);
    expect(store.rows[0].status).toBe("discarded");
  });
  it("records a refusal, and an unclear result only as unknown until Amazon shows it", async () => {
    const refused = setupChanges({ answer: () => json({ success: [], error: [{ index: 0, errors: [{ code: "BAD", message: "Budget too low" }] }] }, 207) });
    const one = await prepare(refused.changes, "1", "budget", 500);
    expect(await send(refused.changes, one.changeId)).toMatchObject({ status: "failed", message: expect.stringContaining("Budget too low") });

    let time = "2026-12-27T20:00:30Z";
    const unclear = setupChanges({ store: changeStore({ limit: 100000 }), answer: () => new Response("oops", { status: 502 }), now: () => new Date(time) });
    const two = await prepare(unclear.changes, "1", "budget", 1500);
    const result = await send(unclear.changes, two.changeId);
    expect(result.status).toBe("unknown");
    // The higher budget may be live, so it counts, and the campaign waits.
    expect(result.controls.totalCents).toBe(2000);
    await expect(prepare(unclear.changes, "1", "budget", 1600)).rejects.toThrow(/last change/);
    time = "2026-12-27T20:16:00Z";
    expect((await unclear.changes.describe(who))).toMatchObject({ totalCents: 1500, changes: [{ status: "failed", message: expect.stringContaining("does not show") }] });
    await prepare(unclear.changes, "1", "budget", 1600);
    expect(unclear.updates).toHaveLength(1);
  });
  it("counts the higher budget while an Amazon budget rule applies, and nothing for ended campaigns", async () => {
    const { changes } = setupChanges({ campaigns: [adsCampaign("1", 10, "ENABLED", { ruleValue: 14 }), { ...adsCampaign("2", 5), endDateTime: "2026-01-01T00:00:00Z" }] });
    expect(await changes.describe(who)).toMatchObject({ totalCents: 1400, campaigns: [{ ruleBudgetCents: 1400 }, { ended: true }] });
    await expect(prepare(changes, "2", "budget", 400)).rejects.toThrow(/ended/);
  });
  it("stops when a budget cannot be read, because the limit would be wrong", async () => {
    const { changes } = setupChanges({ campaigns: [adsCampaign("1", 10), { campaignId: "2", name: "B", state: "ENABLED", budgets: [] }] });
    await expect(changes.describe(who)).rejects.toThrow(/cannot read/);
  });
  it("starts the limit from all budgets when everything is paused", async () => {
    const { changes, store } = setupChanges({ campaigns: [adsCampaign("1", 10, "PAUSED"), adsCampaign("2", 5, "PAUSED")] });
    await prepare(changes, "1", "state", "ENABLED");
    expect(store.settings.limitCents).toBe(1500);
  });
  it("rejects values that are not a campaign change", async () => {
    const { changes } = setupChanges();
    await expect(prepare(changes, "1", "state", "ARCHIVED")).rejects.toThrow(/Choose/);
    await expect(prepare(changes, "1", "color", "x")).rejects.toThrow(/Choose/);
    for (const value of [99, 10.5, "1000", null]) await expect(prepare(changes, "1", "budget", value)).rejects.toThrow(/at least/);
    await expect(prepare(changes, "1", "budget", 1000)).rejects.toThrow(/already/);
    await expect(prepare(changes, "9", "budget", 900)).rejects.toThrow(/no longer lists/);
  });
  it("reads typed amounts exactly", () => {
    expect(["12.5", "$1,200.05", " 7 ", "1.999", "-3", "abc", "", "1,2"].map(centsFrom)).toEqual([1250, 120005, 700, null, null, null, null, null]);
  });

  const bid = (changes, itemId, value, field = "bid", campaignId = "1") => changes.prepare({ ...who, campaignId, itemId, field, value });
  it("lists every keyword with its own or the default bid", async () => {
    const auto = adsTarget("k3", "g1", 0.4, { themeTarget: { matchType: "KEYWORDS_CLOSE_MATCH" } });
    const { changes, requests } = setupChanges({ targets: [adsTarget("k1", "g1", 0.7), adsTarget("k2", "g1"), auto] });
    expect((await changes.describe(who)).bids).toEqual({
      adGroups: [{ id: "g1", campaignId: "1", name: "Group g1", state: "ENABLED", bidCents: 50 }],
      targets: [{ id: "k1", adGroupId: "g1", name: "keyword k1", kind: "Broad match", state: "ENABLED", bidCents: 70, delivery: "", suggestionTarget: { type: "KEYWORD_BROAD_MATCH", value: "keyword k1" } }, expect.objectContaining({ id: "k2", bidCents: null }), expect.objectContaining({ id: "k3", name: "Close match", kind: "Automatic targeting" })],
      suggestions: {},
    });
    expect(requests.filter(({ url }) => url.includes("/query/")).slice(1).every(({ headers }) => headers["Amazon-Advertising-API-Scope"] === "8")).toBe(true);
  });
  it("reads Amazon's suggested bids for some keywords, per ad group", async () => {
    const asked = [];
    const suggest = (body) => {
      asked.push(body);
      const entry = ({ type, value }, bids) => ({ targetingExpression: { type, value: value?.toUpperCase() ?? null }, bidValues: bids.map((suggestedBid) => ({ suggestedBid })) });
      return json({ bidRecommendations: [{ theme: "PRIME_DAY", bidRecommendationsForTargetingExpressions: body.targetingExpressions.map((target) => entry(target, [9, 9, 9])) }, { theme: "CONVERSION_OPPORTUNITIES", bidRecommendationsForTargetingExpressions: body.targetingExpressions.map((target) => entry(target, target.value === "keyword k1" ? [1] : [1.11, 1.48, 1.85])) }] });
    };
    const targets = [...Array.from({ length: 3 }, (_, index) => adsTarget(`k${index}`, "g1")), adsTarget("auto", "g1", 0.4, { themeTarget: { matchType: "PRODUCT_SUBSTITUTES" } }), adsTarget("category", "g1", 0.4, { productCategoryTarget: {} }), adsTarget("other", "g2")];
    const { changes, requests, updates } = setupChanges({ targets, adGroups: [adsGroup("g1", "1", 0.5), adsGroup("g2", "2", 0.5)], suggest });
    const found = await changes.suggestions({ ...who, itemIds: ["k0", "k1", "auto", "category", "other", "gone"] });
    expect(found.k0).toEqual({ lowCents: 111, cents: 148, highCents: 185 });
    expect(found.auto).toBeDefined();
    expect(Object.keys(found)).toEqual(["k0", "auto", "other"]);
    expect(asked.map(({ targetingExpressions, ...rest }) => [targetingExpressions.length, rest])).toEqual([[3, { recommendationType: "BIDS_FOR_EXISTING_AD_GROUP", campaignId: "1", adGroupId: "g1" }], [1, { recommendationType: "BIDS_FOR_EXISTING_AD_GROUP", campaignId: "2", adGroupId: "g2" }]]);
    expect(asked[0].targetingExpressions.at(-1)).toEqual({ type: "SUBSTITUTES" });
    expect(requests.at(-1).headers).toMatchObject({ "Amazon-Advertising-API-Scope": "8", "Amazon-Advertising-API-ClientId": expect.any(String), Accept: expect.stringContaining("spthemebasedbidrecommendation") });
    expect(updates).toEqual([]);
    for (const itemIds of [undefined, [], [7], Array(26).fill("k0")]) await expect(changes.suggestions({ ...who, itemIds })).rejects.toMatchObject({ statusCode: 400 });
  });
  it("waits when Amazon is busy with suggested bids, then gives up", async () => {
    const busy = (headers) => new Response("{}", { status: 429, headers });
    const wait = vi.fn(async () => {});
    const suggest = vi.fn(() => json({ bidRecommendations: [] })).mockImplementationOnce(() => busy({ "Retry-After": "12" }));
    await expect(setupChanges({ suggest, wait }).changes.suggestions({ ...who, itemIds: ["k1"] })).resolves.toEqual({});
    expect(wait.mock.calls).toEqual([[12_000]]);
    suggest.mockImplementation(() => busy());
    await expect(setupChanges({ suggest, wait }).changes.suggestions({ ...who, itemIds: ["k1"] })).rejects.toThrow(/limiting requests/);
    expect(suggest).toHaveBeenCalledTimes(7);
  });
  it("fills in missing suggested bids every hour, past a refused ad group and until time is up", async () => {
    const refused = new Set(["g1"]);
    const suggest = vi.fn((body) => (refused.has(body.adGroupId) ? new Response("{}", { status: 429 }) : json({ bidRecommendations: [{ theme: "CONVERSION_OPPORTUNITIES", bidRecommendationsForTargetingExpressions: body.targetingExpressions.map((targetingExpression) => ({ targetingExpression, bidValues: [0.4, 0.5, 0.6].map((suggestedBid) => ({ suggestedBid })) })) }] })));
    const targets = [adsTarget("k1", "g1"), ...Array.from({ length: 101 }, (_, index) => adsTarget(`n${index}`, "g2"))];
    const { changes, store } = setupChanges({ suggest, targets, adGroups: [adsGroup("g1", "1", 0.5), adsGroup("g2", "2", 0.5)] });
    expect(await changes.refreshSuggestions({ workspaceId: "w" })).toEqual({ saved: 101 });
    expect((await changes.describe(who)).bids.suggestions.n7).toEqual({ lowCents: 40, cents: 50, highCents: 60 });
    refused.clear();
    suggest.mockClear();
    await changes.refreshSuggestions({ workspaceId: "w", isTimeLeft: () => false });
    expect(suggest).not.toHaveBeenCalled();
    await changes.refreshSuggestions({ workspaceId: "w" });
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(store.suggestions.k1.cents).toBe(50);
  });
  it("says why a keyword is not delivering", async () => {
    const { changes } = setupChanges({ targets: [{ ...adsTarget("k1", "g1"), status: { deliveryStatus: "NOT_DELIVERING", deliveryReasons: ["CAMPAIGN_OUT_OF_BUDGET"] } }, { ...adsTarget("k2", "g1"), status: { deliveryStatus: "DELIVERING" } }] });
    expect((await changes.describe(who)).bids.targets.map(({ delivery }) => delivery)).toEqual(["Not delivering: campaign out of budget", "Delivering"]);
  });
  it("sends one bid, and can take a keyword back to the default bid", async () => {
    const { changes, updates, store } = setupChanges();
    const { changeId, controls } = await bid(changes, "k2", 60);
    expect(controls.changes[0]).toMatchObject({ item: "keyword k2, Broad match", before: null, after: 60, defaultCents: 50, isLarge: false, moved: false });
    await expect(changes.confirm({ ...who, userId: "assistant", id: changeId, confirmed: true })).rejects.toMatchObject({ statusCode: 403 });
    await send(changes, changeId);
    await send(changes, (await bid(changes, "k2", null)).changeId);
    expect(updates).toEqual([[{ targetId: "k2", bid: { bid: 0.6 } }], [{ targetId: "k2", bid: { bid: null } }]]);
    expect(store.rows.map(({ status }) => status)).toEqual(["applied", "applied"]);
  });
  it("pauses one keyword and restarts it, without touching its bid or the budgets", async () => {
    const { changes, updates, store } = setupChanges();
    const set = (value, itemId = "k1") => bid(changes, itemId, value, "target_state");
    for (const value of ["ARCHIVED", null, 70]) await expect(set(value)).rejects.toMatchObject({ statusCode: 400 });
    await expect(set("PAUSED", "g1")).rejects.toThrow(/no longer lists/);
    await expect(set("ENABLED")).rejects.toThrow(/already has this value/);
    const waitingBid = await bid(changes, "k1", 80);
    const { changeId, controls } = await set("PAUSED");
    expect(controls.changes[0]).toMatchObject({ field: "target_state", item: "keyword k1, Broad match", before: "ENABLED", after: "PAUSED", isLarge: false, moved: false });
    await expect(changes.confirm({ ...who, userId: "assistant", id: changeId, confirmed: true })).rejects.toMatchObject({ statusCode: 403 });
    const { controls: after } = await send(changes, changeId);
    expect(after.totalCents).toBe(1500);
    expect(store.rows.find(({ id: rowId }) => rowId === waitingBid.changeId).status).toBe("ready");
    await send(changes, (await set("ENABLED")).changeId);
    expect(updates).toEqual([[{ targetId: "k1", state: "PAUSED" }], [{ targetId: "k1", state: "ENABLED" }]]);
  });
  it("adds a negative keyword to a campaign or an ad group, and takes it off again", async () => {
    const existing = { targetId: "n1", adGroupId: "g1", state: "ENABLED", negative: true, targetDetails: { keywordTarget: { keyword: "Free  Shipping", matchType: "EXACT" } } };
    const { changes, updates, store } = setupChanges({ targets: [adsTarget("k1", "g1", 0.7), existing] });
    const set = (value, values) => changes.prepare({ ...who, campaignId: "1", field: "negative", value, ...values });
    const view = await changes.describe(who);
    expect(view.negatives).toEqual([{ id: "g1|EXACT|free shipping", campaignId: "1", adGroupId: "g1", keyword: "Free  Shipping", matchType: "EXACT" }]);
    expect(view.bids.targets.map((target) => target.id)).toEqual(["k1"]);

    const words = { keyword: " Badge  Buddy ", matchType: "PHRASE" };
    const added = await set("ADDED", words);
    expect(added.controls.changes[0]).toMatchObject({ itemId: "1|PHRASE|badge buddy", item: "badge buddy, Negative phrase", before: "REMOVED", after: "ADDED", isLarge: false, moved: false });
    const inGroup = await set("ADDED", { ...words, adGroupId: "g1" });
    expect(updates).toEqual([]);
    await expect(changes.confirm({ ...who, userId: "assistant", id: added.changeId, confirmed: true })).rejects.toMatchObject({ statusCode: 403 });
    expect((await changes.confirmMany({ ...who, ids: [added.changeId, inGroup.changeId], confirmed: true })).results.map(({ status }) => status)).toEqual(["accepted", "accepted"]);
    const target = { adProduct: "SPONSORED_PRODUCTS", negative: true, state: "ENABLED", targetType: "KEYWORD", targetDetails: { keywordTarget: { keyword: "badge buddy", matchType: "PHRASE" } } };
    expect(updates).toEqual([{ targets: [{ ...target, campaignId: "1" }] }, { targets: [{ ...target, adGroupId: "g1" }] }]);
    expect(store.rows.map(({ status }) => status)).toEqual(["applied", "applied"]);
    await expect(set("ADDED", words)).rejects.toThrow(/already has/);

    const removed = await set("REMOVED", { itemId: "g1|EXACT|free shipping" });
    expect((await send(changes, removed.changeId)).controls.changes[0].status).toBe("applied");
    expect(updates.at(-1)).toEqual({ targetIds: ["n1"] });
    await expect(set("REMOVED", { itemId: "g1|EXACT|free shipping" })).rejects.toThrow(/does not list/);
    await set("ADDED", { itemId: "g1|EXACT|free shipping" });
  });
  it("refuses negative keywords Amazon would not take, and keeps the rest working without them", async () => {
    const { changes } = setupChanges({ adGroups: [adsGroup("g1", "1", 0.5), adsGroup("g2", "2", 0.5)] });
    const add = (values) => changes.prepare({ ...who, campaignId: "1", field: "negative", value: "ADDED", keyword: "badge buddy", matchType: "PHRASE", ...values });
    for (const bad of [{ matchType: "BROAD" }, { matchType: undefined }, { matchType: "toString" }, { adGroupId: 5 }, { adGroupId: "" }, { value: "PAUSED" }]) await expect(add(bad)).rejects.toMatchObject({ statusCode: 400 });
    for (const keyword of [undefined, "  ", "a|b", "one two three four five", "x".repeat(81)]) await expect(add({ keyword })).rejects.toMatchObject({ statusCode: 422 });
    await add({ matchType: "EXACT", keyword: "one two three four five" });
    await expect(add({ adGroupId: "g2" })).rejects.toThrow(/no longer lists/);
    await expect(add({ campaignId: "9" })).rejects.toThrow(/no longer lists/);
    await expect(add({ itemId: "1|BROAD|badge buddy" })).rejects.toMatchObject({ statusCode: 400 });

    const failing = setupChanges({ bidsFail: true });
    expect((await failing.changes.describe(who)).negatives.problem).toMatch(/Not today/);
    await expect(failing.changes.prepare({ ...who, campaignId: "1", field: "negative", value: "ADDED", keyword: "badge buddy", matchType: "PHRASE" })).rejects.toThrow(/could not be read/);
  });
  it("matches searches the way a negative keyword does", () => {
    const phrase = { matchType: "PHRASE", keyword: "badge buddy" };
    expect(["Nurse Badge Buddy reel", "badge buddys", "badge reel buddy", "mybadge buddy"].map((term) => isBlocked(term, phrase))).toEqual([true, true, false, false]);
    expect(["badge buddy", "nurse badge buddy"].map((term) => isBlocked(term, { ...phrase, matchType: "EXACT" }))).toEqual([true, false]);
  });
  it("changes a default bid and says how many keywords use it", async () => {
    const { changes, updates } = setupChanges();
    const { changeId, controls } = await bid(changes, "g1", 65, "default_bid");
    expect(controls.changes[0]).toMatchObject({ item: "Default bid of Group g1", usedBy: 1, before: 50, after: 65 });
    await send(changes, changeId);
    expect(updates).toEqual([[{ adGroupId: "g1", bid: { defaultBid: 0.65 } }]]);
  });
  it("keeps bids apart from budgets, and refuses unsafe ones", async () => {
    const { changes, updates, store } = setupChanges({ answer: () => json({ success: [], error: [] }, 207) });
    for (const value of [1, 0, 12.5, 100_001, "70"]) await expect(bid(changes, "k1", value)).rejects.toThrow(/from \$0\.02/);
    await expect(bid(changes, "k1", 60, "bid", "2")).rejects.toThrow(/no longer lists/);
    await expect(bid(changes, "g1", null, "default_bid")).rejects.toThrow(/from \$0\.02/);
    // Double is measured from the default bid when the keyword has none of its own.
    const large = await bid(changes, "k2", 101);
    await expect(send(changes, large.changeId)).rejects.toThrow(/more than doubles the bid/);
    expect(updates).toEqual([]);
    const waiting = await bid(changes, "k1", 80);
    await prepare(changes, "1", "budget", 900);
    expect(store.rows.filter(({ status }) => status === "ready")).toHaveLength(2);
    const { controls, status } = await send(changes, waiting.changeId);
    expect(status).toBe("unknown");
    expect(controls.totalCents).toBe(1500);
    await expect(bid(changes, "k1", 90)).rejects.toThrow(/last change to this bid/);
    await bid(changes, "k2", 55);
  });
  it("counts the waiting changes for the menu, only for someone who can confirm, without asking Amazon", async () => {
    const { changes, service, requests, connections } = setupChanges();
    await prepare(changes, "1", "state", "PAUSED");
    await bid(changes, "k1", 60);
    const asked = requests.length;
    const call = async (who) => {
      const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
      await createAmazonAdsHandler({ env, resolveAuth: async () => ({ workspaceId: "w", ...who }), createService: () => service })({ method: "POST", headers: { host: "app.example" }, body: { action: "countToApprove" } }, res);
      return res;
    };
    expect((await call({ userId: "mark" })).body).toEqual({ toApprove: 2 });
    expect((await call({ userId: "paula" })).body).toEqual({ toApprove: 0 });
    expect((await call({ userId: null, agentId: "marketing" })).statusCode).toBe(403);
    expect(requests).toHaveLength(asked);
    connections.state.connection = null;
    expect((await call({ userId: "mark" })).body).toEqual({ toApprove: 0 });
  });
  it("lets a Claude's key prepare changes with a reason, but never send one", async () => {
    const { service, updates, store } = setupChanges();
    const agents = { aaa: { agentId: "marketing", workspaceId: "w", canPrepare: true }, bbb: { agentId: "designer", workspaceId: "w", canPrepare: false } };
    const resolveAuth = createAmazonAdsAuth({
      store: { findAgent: async ({ keyHash }) => Object.entries(agents).find(([key]) => hashTodoKey(`tfy_todo_${key}`) === keyHash)?.[1] || null },
      resolveAuth: async () => ({ workspaceId: "w", userId: "mark" }),
    });
    const handler = createAmazonAdsHandler({ env, resolveAuth, createService: () => service });
    const call = async (key, body, method = "POST") => {
      const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
      await handler({ method, headers: { host: "app.example", authorization: `Bearer ${key}` }, body }, res);
      return res;
    };
    const post = (body, key = "tfy_todo_aaa") => call(key, body);
    const change = { action: "prepareChange", campaignId: "1", itemId: "k1", field: "bid", value: 60, reason: " 11 clicks, no orders " };

    expect((await post({ action: "controls" }, "tfy_todo_wrong")).statusCode).toBe(401);
    expect((await call("tfy_todo_bbb", undefined, "GET")).statusCode).toBe(403);
    expect((await post(change, "tfy_todo_bbb")).statusCode).toBe(403);
    expect((await call("tfy_todo_aaa", undefined, "GET")).body.state).toBe("connected");
    expect((await post({ action: "controls" })).body.controls).toMatchObject({ canConfirm: false, limitCents: 1500 });
    for (const reason of [undefined, "  ", 5, "x".repeat(501)]) expect((await post({ ...change, reason })).statusCode).toBe(400);

    const { body: { change: saved } } = await post(change);
    expect(saved).toMatchObject({ status: "ready", before: 70, after: 60, reason: "11 clicks, no orders" });
    expect(store.rows[0].createdBy).toBe("marketing");
    for (const action of ["confirmChange", "confirmChanges", "discardChanges", "setLimits", "setSending", "undoBatch", "refresh", "check", "connect", "selectAccount", "suggestBids", "toString", undefined]) {
      expect((await post({ action, id: saved.id, confirmed: true, limitCents: 9900, currentCents: 1500, accountId: "a1" })).statusCode).toBe(403);
    }
    expect(updates).toEqual([]);

    // It replaces and takes back its own changes, not a person's.
    expect((await post({ ...change, value: 65 })).body.change.after).toBe(65);
    const { body: { changeId } } = await post({ ...change, value: 80 }, "session");
    const refused = await post(change);
    expect(refused).toMatchObject({ statusCode: 409, body: { error: expect.stringContaining("Someone else's") } });
    expect((await post({ action: "discardChange", id: changeId })).statusCode).toBe(403);
    const negative = (await post({ action: "prepareChange", campaignId: "1", field: "negative", value: "ADDED", keyword: "badge buddy", matchType: "PHRASE", adGroupId: "g1", reason: "Not sold on Amazon" })).body.change;
    expect(negative).toMatchObject({ status: "ready", itemId: "g1|PHRASE|badge buddy", after: "ADDED" });
    expect((await post({ action: "discardChange", id: negative.id })).body.change.status).toBe("discarded");
    const own = (await post({ ...change, itemId: "k2" })).body.change;
    expect((await post({ action: "discardChange", id: own.id })).body.change.status).toBe("discarded");
    // A person can confirm what it prepared.
    const budget = (await post({ action: "prepareChange", campaignId: "1", field: "budget", value: 900, reason: "Spends without sales" })).body.change;
    expect((await post({ action: "confirmChange", id: budget.id, confirmed: true }, "session")).body.controls.changes[0]).toMatchObject({ id: budget.id, status: "applied" });
    expect(updates).toHaveLength(1);
  });
  it("stops a Claude from piling up more changes than a person can review", async () => {
    const targets = Array.from({ length: 502 }, (_, index) => adsTarget(`k${index}`, "g1", 0.7));
    const { changes } = setupChanges({ targets });
    const add = (index, value = 60) => changes.prepare({ workspaceId: "w", userId: null, agentId: "marketing", campaignId: "1", itemId: `k${index}`, field: "bid", value, reason: "Test" });
    const line = (index) => ({ campaignId: "1", itemId: `k${index}`, field: "bid", value: 60 });
    const { saved, refused, results } = await changes.prepareMany({ workspaceId: "w", userId: null, agentId: "marketing", reason: "Test", changes: Array.from({ length: 500 }, (_, index) => line(index)) });
    expect([saved, refused, results[499].index]).toEqual([500, 0, 499]);
    await expect(add(500)).rejects.toThrow(/500 of your changes/);
    // Replacing one leaves room for nothing new.
    const more = await changes.prepareMany({ workspaceId: "w", userId: null, agentId: "marketing", reason: "Test", changes: [line(0), line(501)].map((entry) => ({ ...entry, value: 62 })) });
    expect(more.results).toEqual([{ index: 0, id: expect.any(String) }, { index: 1, problem: expect.stringContaining("500 of your changes") }]);
    await add(0, 65);
  });
  const line = (changes, values) => changes.prepare({ ...who, campaignId: "1", ...values });
  it("adds a keyword or a product to aim at, and says when it is there already", async () => {
    const { changes, updates, targets } = setupChanges();
    const words = { field: "new_target", keyword: " Nurse  Gift ", matchType: "PHRASE", adGroupId: "g1" };
    const { changeId, controls } = await line(changes, { ...words, value: 65 });
    expect(controls.changes[0]).toMatchObject({ itemId: "g1|PHRASE|nurse gift", item: "nurse gift, Phrase match", before: "NONE", after: 65, defaultCents: 50, moved: false });
    expect(updates).toEqual([]);
    const product = await line(changes, { field: "new_target", asin: "b012345678", adGroupId: "g1" });
    expect(product.controls.changes[0]).toMatchObject({ item: "B012345678, Product", after: null });
    const { results } = await changes.confirmMany({ ...who, ids: [changeId, product.changeId], confirmed: true });
    expect(results.map(({ status }) => status)).toEqual(["accepted", "accepted"]);
    const base = { adProduct: "SPONSORED_PRODUCTS", adGroupId: "g1", negative: false, state: "ENABLED" };
    expect(updates).toEqual([
      { targets: [{ ...base, targetType: "KEYWORD", targetDetails: { keywordTarget: { keyword: "nurse gift", matchType: "PHRASE" } }, bid: { bid: 0.65 } }] },
      { targets: [{ ...base, targetType: "PRODUCT", targetDetails: { productTarget: { matchType: "PRODUCT_EXACT", product: { productId: "B012345678" }, productIdType: "ASIN" } } }] },
    ]);
    targets.find(({ targetId }) => targetId === "new2").bid = { currencyCode: "USD", bid: 0.65 };
    expect((await changes.describe(who)).changes.map(({ status }) => status)).toEqual(["applied", "applied"]);
    await expect(line(changes, words)).rejects.toThrow(/has it already\./);
    targets.at(-1).state = "PAUSED";
    await expect(line(changes, { field: "new_target", asin: "B012345678", adGroupId: "g1" })).rejects.toThrow(/Restart it instead/);
    for (const [bad, statusCode] of [[{ adGroupId: undefined }, 400], [{ matchType: "NEGATIVE" }, 400], [{ matchType: undefined }, 400], [{ keyword: "" }, 422], [{ value: 1 }, 422], [{ asin: "B0", matchType: "PRODUCT" }, 422], [{ adGroupId: "g9" }, 404]]) await expect(line(changes, { ...words, ...bad })).rejects.toMatchObject({ statusCode });
  });
  it("blocks a product and allows it again", async () => {
    const { changes, updates, store } = setupChanges();
    const { changeId } = await line(changes, { field: "negative", value: "ADDED", asin: "B012345678", adGroupId: "g1" });
    await send(changes, changeId);
    expect(store.rows[0]).toMatchObject({ item: "B012345678, Negative product", status: "applied" });
    expect(updates[0].targets[0]).toMatchObject({ negative: true, targetType: "PRODUCT", targetDetails: { productTarget: { matchType: "PRODUCT_EXACT", product: { productId: "B012345678" } } } });
    await send(changes, (await line(changes, { field: "negative", value: "REMOVED", itemId: store.rows[0].itemId })).changeId);
    expect(updates[1]).toEqual({ targetIds: ["new2"] });
  });
  it("pauses an ad group or one advertised product, by its listing's title", async () => {
    const ads = [{ adId: "p1", adGroupId: "g1", state: "ENABLED", creative: { productCreative: { productCreativeSettings: { advertisedProduct: { productId: "SKU-1", resolvedProductId: "B012345678" } } } } }];
    const { changes, updates, store } = setupChanges({ ads, listings: [{ asin: "B012345678", title: "Nurse Badge Reel" }] });
    const product = await line(changes, { field: "product_state", itemId: "p1", value: "PAUSED" });
    const group = await line(changes, { field: "group_state", itemId: "g1", value: "PAUSED" });
    expect(group.controls.products[0]).toMatchObject({ id: "p1", campaignId: "1", asin: "B012345678" });
    await changes.confirmMany({ ...who, ids: [product.changeId, group.changeId], confirmed: true });
    expect(updates).toEqual([[{ adId: "p1", state: "PAUSED" }], [{ adGroupId: "g1", state: "PAUSED" }]]);
    expect(store.rows.map(({ item, status }) => [item, status])).toEqual([["Nurse Badge Reel, B012345678", "applied"], ["Group g1", "applied"]]);
  });
  it("changes the strategy and placements one after the other without losing any", async () => {
    const bidSettings = { bidStrategy: "SALES_DOWN_ONLY", bidAdjustments: { placementBidAdjustments: [{ placement: "PRODUCT_PAGE", percentage: 10 }], audienceBidAdjustments: [{ audienceId: "a", percentage: 5, name: "x" }] } };
    const { changes, updates, control, store } = setupChanges({ campaigns: [{ ...adsCampaign("1", 10), optimizations: { bidSettings } }, adsCampaign("2", 5)] });
    const top = await line(changes, { field: "placement", placement: "TOP_OF_SEARCH", value: 50 });
    expect(top.controls.changes[0]).toMatchObject({ itemId: "TOP_OF_SEARCH", item: "Top of search", before: 0, after: 50, isLarge: false });
    expect(top.controls.campaigns[0]).not.toHaveProperty("bidSettings");
    const strategy = await line(changes, { field: "bid_strategy", value: "MANUAL" });
    control.isSlow = true;
    expect((await changes.confirmMany({ ...who, ids: [top.changeId, strategy.changeId], confirmed: true })).results.map(({ status }) => status)).toEqual(["accepted", "accepted"]);
    const audienceBidAdjustments = [{ audienceId: "a", percentage: 5 }];
    const placementBidAdjustments = [{ placement: "PRODUCT_PAGE", percentage: 10 }, { placement: "TOP_OF_SEARCH", percentage: 50 }];
    expect(updates).toEqual([[{ campaignId: "1", optimizations: { bidSettings: { bidStrategy: "SALES_DOWN_ONLY", bidAdjustments: { placementBidAdjustments, audienceBidAdjustments } } } }], [{ campaignId: "1", optimizations: { bidSettings: { bidStrategy: "MANUAL", bidAdjustments: { placementBidAdjustments, audienceBidAdjustments } } } }]]);
    // One that is unclear holds up the next one.
    store.rows[0].status = "unknown";
    await expect(line(changes, { field: "placement", placement: "REST_OF_SEARCH", value: 20 })).rejects.toThrow(/not clear yet/);
    store.rows[0].status = "applied";
    expect((await line(changes, { field: "placement", placement: "REST_OF_SEARCH", value: 150 })).controls.changes[0].isLarge).toBe(true);
    await expect(line(changes, { campaignId: "2", field: "bid_strategy", value: "MANUAL" })).rejects.toThrow(/Amazon's own rules/);
    for (const bad of [{ value: 901 }, { value: 1.5 }, { placement: "HOME" }]) await expect(line(changes, { field: "placement", placement: "TOP_OF_SEARCH", value: 5, ...bad })).rejects.toMatchObject({ statusCode: 422 });
    await expect(line(changes, { field: "bid_strategy", value: "RULE_BASED" })).rejects.toMatchObject({ statusCode: 400 });
  });
  it("renames a campaign, but not to a name that is taken", async () => {
    const { changes, updates, store } = setupChanges({ campaigns: [adsCampaign("1", 10), adsCampaign("2", 5), { ...adsCampaign("3", 5), endDateTime: "2026-01-01T00:00:00Z" }] });
    const { changeId } = await prepare(changes, "1", "name", "  Nurse   reels ");
    // A rename waits beside a budget change instead of replacing it.
    await prepare(changes, "1", "budget", 800);
    expect(store.rows.map(({ status }) => status)).toEqual(["ready", "ready"]);
    expect(await send(changes, changeId)).toMatchObject({ controls: { totalCents: 1500, campaigns: [{ name: "Nurse reels" }, {}, {}] } });
    expect(updates).toEqual([[{ campaignId: "1", name: "Nurse reels" }]]);
    expect(store.rows[0]).toMatchObject({ status: "applied", itemId: "name", before: "Campaign 1", after: "Nurse reels" });
    await expect(prepare(changes, "2", "name", "nurse REELS")).rejects.toThrow(/already has a campaign named/);
    await expect(prepare(changes, "3", "name", "New")).rejects.toThrow(/later end date first/);
    await expect(prepare(changes, "1", "name", "Nurse reels")).rejects.toThrow(/nothing to change/);
    for (const bad of ["", " ", "x".repeat(121), "Nurse ❤", null, 5]) await expect(prepare(changes, "1", "name", bad)).rejects.toMatchObject({ statusCode: 422 });
    await prepare(changes, "1", "name", "NURSE reels");
  });
  it("changes dates by the Pacific day, and sends only the one that changes", async () => {
    // It is already December 28 in UTC, and still the 27th in Pacific time.
    const now = () => new Date("2026-12-28T06:00:00Z");
    const campaigns = [{ ...adsCampaign("1", 10), startDateTime: "2026-12-01T08:00:00Z" }, { ...adsCampaign("2", 5), startDateTime: "2027-01-10T08:00:00Z", endDateTime: "2027-01-21T07:59:59Z" }];
    const { changes, updates, store } = setupChanges({ now, campaigns });
    expect(await changes.describe(who)).toMatchObject({ campaigns: [{ startDate: "2026-12-01", endDate: null }, { startDate: "2027-01-10", endDate: "2027-01-20" }] });
    const go = async (campaignId, value) => { await send(changes, (await prepare(changes, campaignId, "dates", value)).changeId); return updates.at(-1)[0]; };
    expect(await go("1", { endDate: "2026-12-27" })).toEqual({ campaignId: "1", endDateTime: "2026-12-28T07:59:59Z" });
    expect(store.rows[0]).toMatchObject({ status: "applied", itemId: "dates", before: "2026-12-01/", after: "2026-12-01/2026-12-27" });
    // The last day in summer time.
    expect(await go("1", { endDate: "2027-07-04" })).toEqual({ campaignId: "1", endDateTime: "2027-07-05T06:59:59Z" });
    // Amazon can't take an end date away, so a far one stands for none, also when changing back.
    expect(await go("1", "2026-12-01/")).toEqual({ campaignId: "1", endDateTime: "2099-12-31T00:00:00Z" });
    expect((await changes.describe(who)).campaigns[0].endDate).toBeNull();
    // Both can move past the old end together.
    expect(await go("2", { startDate: "2027-03-14", endDate: "2027-03-14" })).toEqual({ campaignId: "2", startDateTime: "2027-03-14T08:00:00Z", endDateTime: "2027-03-15T06:59:59Z" });
    expect(await go("2", { startDate: "2026-12-27" })).toEqual({ campaignId: "2", startDateTime: "2026-12-28T06:00:00Z" });
    expect(store.rows.every(({ status }) => status === "applied")).toBe(true);
    await expect(prepare(changes, "1", "dates", { startDate: "2027-01-01" })).rejects.toThrow(/already started/);
    await expect(prepare(changes, "1", "dates", { endDate: "2026-12-26" })).rejects.toThrow(/end date has passed/);
    await expect(prepare(changes, "1", "dates", { endDate: null })).rejects.toThrow(/nothing to change/);
    for (const bad of [{}, null, "soon", "2026-02-30/", { endDate: "2027-02-30" }, { endDate: "2099-01-01" }, { endDate: "" }, []]) await expect(prepare(changes, "1", "dates", bad)).rejects.toMatchObject({ statusCode: 422 });
  });
  it("refuses a start in the past or after the end, and settles dates only once Amazon shows them", async () => {
    const campaigns = [{ ...adsCampaign("1", 10), startDateTime: "2027-01-10T08:00:00Z", endDateTime: "2027-01-21T07:59:59Z" }];
    const { changes, store } = setupChanges({ campaigns, answer: () => json({ success: [{ index: 0 }], error: [] }, 207) });
    await expect(prepare(changes, "1", "dates", { startDate: "2026-12-26" })).rejects.toThrow(/start date has passed/);
    await expect(prepare(changes, "1", "dates", { startDate: "2027-01-21" })).rejects.toThrow(/before the start date/);
    const { changeId } = await prepare(changes, "1", "dates", { startDate: "2027-01-12" });
    expect((await send(changes, changeId)).status).toBe("accepted");
    await expect(prepare(changes, "1", "dates", { startDate: "2027-01-13" })).rejects.toThrow(/does not show the last change/);
    campaigns[0].startDateTime = "2027-01-12T08:00:00Z";
    await changes.describe(who);
    expect(store.rows[0].status).toBe("applied");
  });
  it("counts an ended campaign toward the daily limit when its end date moves", async () => {
    const ended = { ...adsCampaign("2", 5), startDateTime: "2025-12-01T08:00:00Z", endDateTime: "2026-01-01T07:59:59Z" };
    const { changes, updates } = setupChanges({ store: changeStore({ limit: 1200 }), campaigns: [adsCampaign("1", 10), ended] });
    await expect(prepare(changes, "2", "dates", { endDate: "2097-02-01" })).rejects.toThrow(/\$15\.00, above your limit of \$12\.00/);
    await changes.setLimits({ ...who, values: { limitCents: 1500 }, current: { limitCents: 1200 } });
    const { changeId, controls } = await prepare(changes, "2", "dates", { endDate: "2097-02-01" });
    expect(controls.changes[0]).toMatchObject({ totalBefore: 1000, totalAfter: 1500 });
    expect((await send(changes, changeId)).controls.totalCents).toBe(1500);
    expect(updates).toEqual([[{ campaignId: "2", endDateTime: "2097-02-02T07:59:59Z" }]]);
  });
  it("prepares a name and dates together for the page, and changes both back", async () => {
    const { changes, campaigns } = setupChanges({ campaigns: [{ ...adsCampaign("1", 10), startDateTime: "2026-12-01T08:00:00Z" }] });
    const answer = await changes.prepareTogether({ ...who, changes: [{ campaignId: "1", field: "name", value: "Nurse" }, { campaignId: "1", field: "dates", value: { endDate: "2097-02-01" } }] });
    expect(answer).toMatchObject({ saved: 2, refused: 0, controls: { changes: [{ status: "ready" }, { status: "ready" }] } });
    const batchId = id(900);
    const { results } = await changes.confirmMany({ ...who, ids: answer.results.map((entry) => entry.id), confirmed: true, batchId });
    expect(results.map(({ status }) => status)).toEqual(["accepted", "accepted"]);
    expect(campaigns[0]).toMatchObject({ name: "Nurse", endDateTime: "2097-02-02T07:59:59Z" });
    expect((await changes.undoBatch({ ...who, batchId })).saved).toBe(2);
  });
  it("holds raises to the limits a confirmer sets, and never a lower amount", async () => {
    const { changes, store } = setupChanges({ store: changeStore({ limit: 100_000 }) });
    const current = { limitCents: 100_000, maxBidCents: null, maxBudgetCents: null, maxIncreasePercent: null };
    const values = { limitCents: 100_000, maxBidCents: 60, maxBudgetCents: 1200, maxIncreasePercent: 50 };
    await expect(changes.setLimits({ ...who, userId: "assistant", values, current })).rejects.toMatchObject({ statusCode: 403 });
    for (const bad of [{ limitCents: null }, { maxBidCents: 1 }, { maxBudgetCents: 50 }, { maxIncreasePercent: 0 }, { maxIncreasePercent: "9" }]) await expect(changes.setLimits({ ...who, values: { ...values, ...bad }, current })).rejects.toMatchObject({ statusCode: 422 });
    await expect(changes.setLimits({ ...who, values: current, current })).rejects.toThrow(/already/);
    const waitingBid = await bid(changes, "k1", 90);
    expect((await changes.setLimits({ ...who, values, current })).controls).toMatchObject({ limits: { ...values, isStopped: false }, changes: [{ problem: expect.stringContaining("highest bid of $0.60") }] });
    await expect(changes.setLimits({ ...who, values: { ...values, maxBidCents: 70 }, current })).rejects.toThrow(/someone else/);
    await expect(send(changes, waitingBid.changeId)).rejects.toThrow(/highest bid/);
    // Above the highest bid already, but lower than now.
    await bid(changes, "k1", 65);
    await expect(line(changes, { field: "new_target", keyword: "a", matchType: "EXACT", adGroupId: "g1", value: 61 })).rejects.toThrow(/highest bid/);
    await expect(prepare(changes, "1", "budget", 1300)).rejects.toThrow(/highest budget for one campaign of \$12\.00/);
    await expect(prepare(changes, "2", "budget", 800)).rejects.toThrow(/largest increase of 50%/);
    await prepare(changes, "2", "budget", 750);
    await prepare(changes, "3", "budget", 1900);
    expect(store.rows.filter(({ status }) => status === "ready")).toHaveLength(3);
  });
  it("sends nothing while sending is stopped, and leaves the rest waiting", async () => {
    const { changes, updates, store } = setupChanges({ targets: [adsTarget("k1", "g1", 0.7), adsTarget("k2", "g1", 0.7)] });
    const ids = [(await bid(changes, "k1", 60)).changeId, (await bid(changes, "k2", 60)).changeId];
    await expect(changes.setSending({ ...who, userId: "assistant", isStopped: true })).rejects.toMatchObject({ statusCode: 403 });
    expect(await changes.setSending({ ...who, isStopped: true })).toMatchObject({ isStopped: true, controls: { limits: { isStopped: true } } });
    await expect(send(changes, ids[0])).rejects.toThrow(/stopped in this app/);
    expect(await changes.confirmMany({ ...who, ids, confirmed: true })).toMatchObject({ results: [], stopped: true });
    // Preparing still works.
    await prepare(changes, "1", "budget", 900);
    expect(updates).toEqual([]);
    expect(store.rows.map(({ status }) => status)).toEqual(["ready", "ready", "ready"]);
    await changes.setSending({ ...who, isStopped: false });
    expect((await changes.confirmMany({ ...who, ids, confirmed: true })).results).toHaveLength(2);
  });
  it("prepares many changes at once and changes back what was confirmed together", async () => {
    const { changes, updates, store, targets, requests } = setupChanges();
    const agent = { workspaceId: "w", userId: null, agentId: "marketing" };
    const inputs = [
      { campaignId: "1", itemId: "k1", field: "bid", value: 60 }, { campaignId: "1", itemId: "k1", field: "bid", value: 55 }, { campaignId: "1", itemId: "gone", field: "bid", value: 55 }, null,
      { campaignId: "1", field: "budget", value: 900, reason: "Too much" }, { campaignId: "1", field: "new_target", keyword: "nurse gift", matchType: "EXACT", adGroupId: "g1", value: 40 }, { campaignId: "2", field: "budget", value: 99_900 },
    ];
    const checked = await changes.prepareMany({ ...agent, reason: "Weekly", changes: inputs, checkOnly: true });
    expect(checked).toMatchObject({ good: 3, refused: 4 });
    expect(store.rows).toEqual([]);
    expect(requests.length).toBeLessThan(15);
    const { saved, results } = await changes.prepareMany({ ...agent, reason: "Weekly", changes: inputs });
    expect(saved).toBe(3);
    expect(results.map(({ problem }) => problem?.slice(0, 20))).toEqual([undefined, "An earlier line in t", "Amazon no longer lis", "Describe each change", undefined, undefined, "This would take your"]);
    expect(store.rows.map(({ reason }) => reason)).toEqual(["Weekly", "Too much", "Weekly"]);
    await expect(changes.prepareMany({ ...agent, changes: [] })).rejects.toMatchObject({ statusCode: 400 });
    expect((await changes.prepareMany({ ...agent, changes: [inputs[0]] })).results[0].problem).toMatch(/reason/);

    const batchId = id(77);
    await expect(changes.confirmMany({ ...who, ids: [results[0].id], confirmed: true, batchId: "x" })).rejects.toMatchObject({ statusCode: 400 });
    await changes.confirmMany({ ...who, ids: [results[0].id, results[4].id, results[5].id], confirmed: true, batchId });
    targets.at(-1).bid = { currencyCode: "USD", bid: 0.4 };
    await changes.describe(who);
    expect(store.rows.map(({ status }) => status)).toEqual(["applied", "applied", "applied"]);
    const sent = updates.length;
    // What changed again since then is left alone.
    targets[0].bid.bid = 0.58;
    const undone = await changes.undoBatch({ ...who, batchId });
    expect(undone).toMatchObject({ saved: 2, refused: 0 });
    expect(updates).toHaveLength(sent);
    expect(store.rows.slice(3).map(({ field, after, status }) => [field, after, status])).toEqual([["budget", 1000, "ready"], ["target_state", "PAUSED", "ready"]]);
    await expect(changes.undoBatch({ ...who, batchId: id(78) })).rejects.toThrow(/nothing left/);
    await expect(changes.undoBatch({ ...who, batchId: 5 })).rejects.toMatchObject({ statusCode: 400 });
  });
  it("reads Amazon's keyword ideas for listings", async () => {
    const asked = [];
    const ideas = (body, headers) => { asked.push([body, headers.Accept]); return json({ keywordTargetList: [{ keyword: "nurse badge reel", searchTermImpressionRank: 3, bidInfo: [{ matchType: "EXACT", theme: "CONVERSION_OPPORTUNITIES", bid: 90, suggestedBid: { rangeStart: 70, rangeMedian: 90, rangeEnd: 120 } }, { matchType: "EXACT", theme: "PRIME_DAY", bid: 300 }] }] }); };
    const { changes } = setupChanges({ ideas });
    expect(await changes.keywordIdeas({ workspaceId: "w", asins: ["B012345678"] })).toEqual([{ keyword: "nurse badge reel", impressionRank: 3, impressionSharePercent: null, bids: [{ matchType: "EXACT", cents: 90, lowCents: 70, highCents: 120 }] }]);
    await changes.keywordIdeas({ workspaceId: "w", campaignId: "1", adGroupId: "g1" });
    expect(asked[0]).toEqual([{ recommendationType: "KEYWORDS_FOR_ASINS", asins: ["B012345678"], sortDimension: "DEFAULT", maxRecommendations: "100", locale: "en_US" }, "application/vnd.spkeywordsrecommendation.v5+json"]);
    expect(asked[1][0]).toMatchObject({ recommendationType: "KEYWORDS_FOR_ADGROUP", campaignId: "1", adGroupId: "g1" });
    for (const bad of [{}, { asins: [] }, { asins: ["x"] }, { campaignId: "1" }]) await expect(changes.keywordIdeas({ workspaceId: "w", ...bad })).rejects.toMatchObject({ statusCode: 400 });
  });
  it("tells the Claude who prepared a change once a person decided on it", async () => {
    const alert = vi.fn();
    const targets = Array.from({ length: 6 }, (_, index) => adsTarget(`k${index}`, "g1", 0.7));
    const { service, store } = setupChanges({ targets, alert });
    const add = async (index, value = 60) => (await service.changes().prepare({ workspaceId: "w", userId: null, agentId: "marketing", campaignId: "1", itemId: `k${index}`, field: "bid", value, reason: "Test" })).changeId;
    const ids = [];
    for (let index = 0; index < 6; index += 1) ids.push(await add(index, index === 5 ? 200 : 60));
    await service.changes().discard({ workspaceId: "w", agentId: "marketing", id: ids[0] });
    await expect(send(service.changes(), ids[1], { userId: "someone" })).rejects.toMatchObject({ statusCode: 403 });
    expect(alert).not.toHaveBeenCalled();
    await service.changes().confirmMany({ ...who, ids: ids.slice(1, 3), confirmed: true });
    expect(alert.mock.calls).toEqual([[{ workspaceId: "w", createdBy: "marketing" }]]);
    await service.changes().discard({ ...who, id: ids[3] });
    await service.changes().discardMany({ ...who, ids: [ids[4]] });
    await expect(send(service.changes(), ids[5])).rejects.toThrow(/doubles/);
    expect(alert).toHaveBeenCalledTimes(4);
    const own = (await bid(service.changes(), "k0", 65)).changeId;
    await service.changes().discard({ ...who, id: own });
    expect(alert.mock.calls.filter(([{ createdBy }]) => createdBy === "marketing")).toHaveLength(4);
    // One that was unclear is looked up again when the Claude asks.
    Object.assign(store.rows.find((row) => row.id === ids[1]), { status: "unknown" });
    const { changes, checkedAt } = await service.changes().decisions({ workspaceId: "w", agentId: "marketing", since: "2026-12-27T15:00:00Z" });
    expect(changes.map(({ status }) => status)).toEqual(["discarded", "applied", "applied", "discarded", "discarded", "failed"]);
    expect(changes[1]).not.toHaveProperty("createdBy");
    expect(checkedAt).toBe("2026-12-27T20:00:30.000Z");
    for (const since of [undefined, "yesterday", 5]) await expect(service.changes().decisions({ workspaceId: "w", agentId: "marketing", since })).rejects.toMatchObject({ statusCode: 400 });
  });
  it("sends several confirmed changes and leaves out only the ones that break a rule", async () => {
    const targets = Array.from({ length: 5 }, (_, index) => adsTarget(`k${index}`, "g1", 0.7));
    const { changes, updates, store, requests } = setupChanges({ targets });
    const ids = [];
    for (const [index, value] of [60, 200, 80, 90, 65].entries()) ids.push((await bid(changes, `k${index}`, value)).changeId);
    targets[2].bid.bid = 0.75;
    const lower = (await prepare(changes, "1", "budget", 600)).changeId;
    // Fits the limit only after the lower budget.
    store.rows.push({ ...store.rows.at(-1), id: id(90), status: "ready", campaignId: "2", before: 500, after: 900 });
    const all = (extra) => changes.confirmMany({ ...who, ids: [lower, ...ids.slice(0, 4), id(90)], confirmed: true, ...extra });
    await expect(all({ confirmed: false })).rejects.toThrow(/Confirm these/);
    await expect(all({ userId: "assistant" })).rejects.toMatchObject({ statusCode: 403 });
    for (const bad of [undefined, [], ["x"], [ids[0], ids[0]], Array.from({ length: 11 }, (_, index) => id(index))]) await expect(all({ ids: bad })).rejects.toMatchObject({ statusCode: 400 });
    expect(updates).toEqual([]);

    const { results, stopped, controls } = await all();
    expect(results.map(({ status }) => status)).toEqual(["accepted", "accepted", "failed", "failed", "accepted", "accepted"]);
    expect(results[2].message).toMatch(/more than doubles/);
    expect(results[3].message).toMatch(/changed on Amazon/);
    expect(stopped).toBe(false);
    expect(updates).toHaveLength(4);
    expect(controls.totalCents).toBe(1500);
    expect(controls.changes.filter(({ status }) => status === "ready").map((entry) => entry.id)).toEqual([ids[4]]);
    // Bids share one reading of the account.
    expect(requests.length).toBeLessThan(120);

    const large = (await bid(changes, "k1", 200)).changeId;
    expect((await all({ ids: [large], largeIds: [large] })).results[0].status).toBe("accepted");
    await changes.discardMany({ ...who, ids: [ids[4], ids[0]] });
    expect(store.rows.map(({ status }) => status).slice(0, 5)).toEqual(["applied", "failed", "discarded", "applied", "discarded"]);
  });
  it("stops sending the rest when Amazon does not answer, and waits when it is busy", async () => {
    const answers = [() => new Response("{}", { status: 429 }), () => json({ success: [{ index: 0 }], error: [] }, 207), () => new Response("oops", { status: 502 })];
    const wait = vi.fn(async () => {});
    const { changes, updates, store } = setupChanges({ wait, targets: ["k1", "k2", "k3"].map((key) => adsTarget(key, "g1", 0.7)), answer: () => answers.shift()() });
    const ids = [];
    for (const key of ["k1", "k2", "k3"]) ids.push((await bid(changes, key, 60)).changeId);
    const { results, stopped } = await changes.confirmMany({ ...who, ids, confirmed: true });
    expect(results.map(({ status }) => status)).toEqual(["accepted", "unknown"]);
    expect(stopped).toBe(true);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(3);
    expect(store.rows[2].status).toBe("ready");
  });
  it("sends nothing when the bid changed on Amazon after the review", async () => {
    const targets = [adsTarget("k1", "g1", 0.7)];
    const { changes, updates } = setupChanges({ targets });
    const { changeId } = await bid(changes, "k1", 80);
    targets[0].bid.bid = 0.9;
    await expect(send(changes, changeId)).rejects.toThrow(/This bid changed on Amazon/);
    expect(updates).toEqual([]);
  });
  it("still pauses campaigns when bids cannot be read, and leaves open bids open", async () => {
    const store = changeStore();
    store.rows.push({ id: id(1), accountId: "a1", campaignId: "1", itemId: "k1", field: "bid", before: 70, after: 80, status: "unknown", confirmedAt: "2026-12-20T00:00:00Z" });
    const { changes, updates } = setupChanges({ store, bidsFail: true });
    expect((await changes.describe(who)).bids.problem).toMatch(/Not today/);
    expect(store.rows[0].status).toBe("unknown");
    await expect(bid(changes, "k1", 80)).rejects.toThrow(/Keywords and bids could not be read/);
    await send(changes, (await prepare(changes, "1", "state", "PAUSED")).changeId);
    expect(updates).toHaveLength(1);
  });
});

describe("Amazon Ads daily history", () => {
  const hour = 60 * 60 * 1000;
  // `answer` gives the rows of a report, or "refused", "failed", "busy", or "waiting".
  function setupHistory(answer, { names = [] } = {}) {
    const clock = { time: Date.parse("2026-12-28T20:45:00Z") };
    const jobs = new Map();
    const saved = [];
    const asked = [];
    const blank = { reportId: null, requestedAt: null, startDate: null, endDate: null, recentAt: null, reachesBackTo: null, isComplete: false, notBefore: null, misses: 0, fieldChoice: 0, lastError: null };
    const store = {
      getJob: async ({ kind }) => jobs.get(kind) || blank,
      saveJob: async ({ kind, job }) => { jobs.set(kind, job); },
      saveDays: vi.fn(async (values) => { saved.push(values); }),
      readDays: vi.fn(async () => ({ rows: [{}], count: 3, firstDay: "2026-11-28", lastDay: "2026-12-27" })),
    };
    const client = {
      createReport: async (request) => {
        const result = answer(request);
        asked.push(request);
        if (result === "refused") throw new AmazonAdsError("Unknown field", { refused: true });
        if (result === "busy") throw new AmazonAdsError("Busy", { busy: true });
        return String(asked.length - 1);
      },
      getReport: async ({ reportId }) => { const result = answer(asked[reportId]); return { status: result === "failed" ? "FAILED" : result === "waiting" ? "PENDING" : "COMPLETED", urls: [reportId] }; },
      downloadReportPart: async ({ url }) => { const request = asked[url]; return [request.fields.join(","), ...answer(request).map((row) => request.fields.map((name) => row[name] ?? "").join(","))].join("\n"); },
      listBids: async () => ({ targets: names }),
    };
    const history = createAmazonAdsHistory({ readAccount: async () => ({ accessToken: "t", accountId: "a1" }), client, store, now: () => new Date(clock.time) });
    const run = async (times = 1) => { for (let index = 0; index < times; index += 1) { await history.update({ workspaceId: "w" }); clock.time += hour; } };
    return { history, store, jobs, saved, asked, run, clock };
  }
  const row = (day, values = {}) => ({ "date.value": day, "campaign.id": "1", "campaign.name": "Nurse", "metric.impressions": 10, "metric.clicks": 2, "metric.totalCost": "1.10", "metric.sales": "9.99", "metric.purchases": 1, "budgetCurrency.value": "USD", ...values });

  it("saves the last 30 days, then older ones until Amazon has no more, and reads recent days again daily", async () => {
    const { run, saved, jobs } = setupHistory(({ startDate, endDate }) => (endDate < "2026-10-01" ? [] : [row(startDate), row(startDate)]));
    await run(2);
    const campaigns = () => saved.filter(({ kind }) => kind === "campaigns").map(({ startDate, endDate }) => [startDate, endDate]);
    expect(saved.find(({ kind }) => kind === "campaigns").rows).toEqual([expect.objectContaining({ day: "2026-11-28", campaignId: "1", campaign: "Nurse", spendCents: 220, orders: 2 })]);
    await run(8);
    expect(campaigns()).toEqual([["2026-11-28", "2026-12-27"], ["2026-10-29", "2026-11-27"], ["2026-09-29", "2026-10-28"]]);
    expect(jobs.get("campaigns")).toMatchObject({ isComplete: true, reportId: null });
    await run(14);
    expect(campaigns().at(-1)).toEqual(["2026-11-29", "2026-12-28"]);
    expect(jobs.get("campaigns")).toMatchObject({ isComplete: true });
  });
  it("tries the other field name when Amazon refuses one, and keeps the other kinds going", async () => {
    const { run, saved, jobs, asked } = setupHistory(({ fields, startDate }) => (fields.includes("placement.name") || fields.some((name) => name.startsWith("advertised")) ? "refused" : [row(startDate, { "placementClassification.value": "Top of Search" })]));
    await run(2);
    expect(saved.find(({ kind }) => kind === "placements").rows[0]).toMatchObject({ itemId: "Top of Search", item: "Top of Search" });
    expect(new Set(saved.map(({ kind }) => kind))).toEqual(new Set(["campaigns", "targets", "searchTerms", "placements"]));
    expect(jobs.get("products")).toMatchObject({ reportId: null, recentAt: null, lastError: "Unknown field", fieldChoice: 0 });
    const productRequests = () => asked.filter(({ fields }) => fields.some((name) => name.startsWith("advertised"))).length;
    expect(productRequests()).toBe(3);
    await run(20);
    expect(productRequests()).toBe(6);
  });
  it("asks for a product's id together with its marketplace, and adds the marketplaces up", async () => {
    const { run, saved, jobs } = setupHistory(({ fields, startDate }) => (fields.includes("advertisedProduct.id") && !fields.includes("advertisedProductMarketplace.value") ? "refused" : [row(startDate, { "advertisedProduct.id": "B0ONE", "advertisedProductMarketplace.value": "US" }), row(startDate, { "advertisedProduct.id": "B0ONE", "advertisedProductMarketplace.value": "CA" })]));
    await run(2);
    expect(saved.find(({ kind }) => kind === "products").rows).toEqual([expect.objectContaining({ itemId: "B0ONE", item: "B0ONE", orders: 2 })]);
    expect(jobs.get("products")).toMatchObject({ fieldChoice: 0, lastError: null });
  });
  it("finishes a product report that was asked for by SKU, and tries the SKU with its marketplace when that is refused", async () => {
    const pending = { reportId: "0", requestedAt: "2026-12-28T19:45:00Z", startDate: "2026-11-28", endDate: "2026-12-27", recentAt: null, reachesBackTo: null, isComplete: false, notBefore: null, misses: 0, fieldChoice: 1, lastError: "400006" };
    for (const isRefused of [false, true]) {
      const { run, saved, jobs, asked } = setupHistory(({ fields, startDate }) => (isRefused && !fields.includes("advertisedProductMarketplace.value") ? "failed" : [row(startDate, { "advertisedProductSku.value": "SKU-1" })]));
      asked.push({ startDate: "2026-11-28", fields: ["date.value", "campaign.id", "campaign.name", "adGroup.id", "adGroup.name", "advertisedProductSku.value", "metric.impressions", "metric.clicks", "metric.totalCost", "metric.sales", "metric.purchases", "budgetCurrency.value"] });
      jobs.set("products", pending);
      await run(isRefused ? 2 : 1);
      expect(saved.find(({ kind }) => kind === "products").rows[0]).toMatchObject({ itemId: "SKU-1" });
      expect(jobs.get("products").fieldChoice).toBe(isRefused ? 2 : 1);
    }
  });
  it("never counts a busy or late Amazon as the end of the history", async () => {
    let mode = "busy";
    const { run, jobs, store } = setupHistory(({ startDate, endDate }) => (endDate === "2026-12-27" ? [row(startDate)] : mode));
    await run(6);
    expect(jobs.get("campaigns")).toMatchObject({ misses: 0, isComplete: false, lastError: "Busy" });
    mode = "waiting";
    await run(9);
    expect(jobs.get("campaigns")).toMatchObject({ misses: 0, isComplete: false, reachesBackTo: "2026-11-28" });
    expect(store.saveDays.mock.calls.filter(([{ kind }]) => kind === "campaigns")).toHaveLength(1);
  });
  it("asks for nothing more in a run once Amazon is too busy, and starts with the kind that has least", async () => {
    let left;
    const { run, asked, saved } = setupHistory(({ startDate }) => (asked.length > left ? "busy" : [row(startDate)]));
    left = 2;
    await run();
    expect(asked).toHaveLength(4);
    left = 100;
    await run();
    // The last two kinds have nothing yet, so they are asked for before the older days of the others.
    expect(asked.slice(4, 6).map(({ endDate }) => endDate)).toEqual(["2026-12-27", "2026-12-27"]);
    await run();
    expect(new Set(saved.map(({ kind }) => kind)).size).toBe(5);
  });
  it("refuses rows outside the asked days, and saves the words of a keyword", async () => {
    const { run, saved, jobs } = setupHistory(({ fields, startDate }) => [row(fields.includes("adGroupTarget.id") ? startDate : "2020-01-01", { "adGroupTarget.id": "77" })], { names: [{ id: "77", name: "badge reel", kind: "Exact match" }] });
    await run(2);
    expect(saved.map(({ kind, rows }) => [kind, rows[0].item])).toEqual([["targets", "badge reel, Exact match"]]);
    expect(jobs.get("campaigns").lastError).toMatch(/not asked for/);
  });
  it("reads saved days for the page and a Claude's key", async () => {
    const { history, store } = setupHistory(() => []);
    const ask = (values) => history.read({ workspaceId: "w", accountId: "a1", kind: "campaigns", from: "2026-12-01", to: "2026-12-27", ...values });
    expect(await ask({ offset: 1 })).toMatchObject({ count: 3, nextOffset: 2, saved: { firstDay: "2026-11-28" } });
    expect(store.readDays).toHaveBeenCalledWith(expect.objectContaining({ campaignId: null, totals: false, limit: 5000 }));
    for (const values of [{ kind: "toString" }, { kind: undefined }, { from: "2026-02-30" }, { from: "2026-12-28" }, { campaignId: 5 }, { totals: "yes" }, { offset: -1 }]) await expect(ask(values)).rejects.toMatchObject({ statusCode: 400 });
    const service = { readHistory: vi.fn(async () => "days"), listProducts: async () => ["ad"] };
    const post = async (body) => { const res = { setHeader() {}, status() { return this; }, json(body) { this.body = body; } }; await createAmazonAdsHandler({ env, resolveAuth: async () => ({ workspaceId: "w", userId: null, agentId: "m" }), createService: () => service })({ method: "POST", headers: { host: "app.example" }, body }, res); return res.body; };
    expect(await post({ action: "history", kind: "campaigns", workspaceId: "other" })).toEqual({ history: "days" });
    expect(service.readHistory.mock.calls[0][0].workspaceId).toBe("w");
    expect(await post({ action: "products" })).toEqual({ products: ["ad"] });
  });
  it("says which campaigns advertise a product, and what is paused", async () => {
    const campaign = (id, state = "ENABLED", ended = false) => ({ id, name: `C${id}`, state, ended });
    const group = (id, campaignId, state = "ENABLED") => ({ id, campaignId, state });
    const ad = (asin, adGroupId, campaignId, state = "ENABLED") => ({ asin, adGroupId, campaignId, state });
    const client = {
      getAccessToken: async () => "t",
      listCampaigns: async () => [campaign("1"), campaign("2", "PAUSED"), campaign("3", "ENABLED", true)],
      listAdGroups: async () => [group("11", "1"), group("12", "1", "PAUSED"), group("21", "2"), group("31", "3")],
      // 4 is archived, so Amazon lists its ads without the campaign. 13 is an archived ad group.
      listProducts: async () => [ad("A", "12", "1"), ad("A", "11", "1"), ad("B", "11", "1", "PAUSED"), ad("C", "12", null), ad("A", "21", "2"), ad("D", "31", "3"), ad("E", "41", "4"), ad("F", "13", "1")],
    };
    const store = { getConnection: async () => ({ accountId: "a1", accounts: [{ id: "a1", profileId: "p" }] }), getRefreshToken: async () => "r" };
    const rows = await createAmazonAdsService({ env, client, store }).listAdvertised({ workspaceId: "w" });
    expect(rows.map(({ productId, campaignName, pausedBy }) => [productId, campaignName, pausedBy])).toEqual([["A", "C1", null], ["B", "C1", "product"], ["C", "C1", "adGroup"], ["A", "C2", "campaign"]]);
    await expect(createAmazonAdsService({ env, client, store: { getConnection: async () => null } }).listAdvertised({ workspaceId: "w" })).rejects.toThrow("Connect Amazon Ads first.");
  });
  it("reads the advertised products and how a campaign bids", async () => {
    const amount = { monetaryBudgetValue: { monetaryBudget: { value: 5, currencyCode: "USD" } } };
    const fetchImpl = async (url) => json(url.endsWith("/query/ads")
      ? { ads: [{ adId: 5, adGroupId: 9, campaignId: 1, state: "ENABLED", status: { deliveryStatus: "DELIVERING" }, creative: { productCreative: { productCreativeSettings: { advertisedProduct: { productId: "B0TEST" } } } } }] }
      : { campaigns: [{ campaignId: 1, name: "Nurse", state: "ENABLED", budgets: [{ recurrenceTimePeriod: "DAILY", budgetValue: amount }], optimizations: { bidSettings: { bidStrategy: "SALES_DOWN_ONLY", bidAdjustments: { placementBidAdjustments: [{ placement: "TOP_OF_SEARCH", percentage: 20 }] } } } }] });
    const client = createAmazonAdsClient({ env, fetchImpl });
    const account = { accessToken: "t", profileId: "p" };
    expect(await client.listProducts(account)).toEqual([{ id: "5", campaignId: "1", adGroupId: "9", asin: "B0TEST", state: "ENABLED", delivery: "Delivering" }]);
    expect((await client.listCampaigns(account))[0]).toMatchObject({ bidStrategy: "SALES_DOWN_ONLY", placementAdjustments: [{ placement: "TOP_OF_SEARCH", percent: 20 }] });
  });
});

describe("New Amazon Ads campaigns", () => {
  const listings = [{ sku: "SKU-1", asin: "B0ONE", title: "Counselor Badge Reel" }, { sku: "PARENT", isVariationParent: true }];
  const group = { name: "Main", defaultBidCents: 50, skus: ["SKU-1"], keywords: [{ keyword: " Counselor  Badge Reel ", matchType: "EXACT", bidCents: 80 }, { keyword: "counselor gifts", matchType: "PHRASE" }], negatives: [{ keyword: "badge buddy", matchType: "PHRASE" }] };
  const wanted = (values = {}, groupValues = {}) => ({ name: "Counselor Badge Reels", budgetCents: 500, placementAdjustments: [{ placement: "TOP_OF_SEARCH", percent: 20 }], adGroups: [{ ...group, ...groupValues }], ...values });

  // Keeps what is made like Amazon does. `fail(kind, item)` gives Amazon's reason for refusing one, or throws.
  function setupCampaigns({ fail = () => null } = {}) {
    const amazon = { campaigns: [{ campaignId: "1", name: "Nurse", state: "ENABLED", budgets: [{ recurrenceTimePeriod: "DAILY", budgetValue: { monetaryBudgetValue: { monetaryBudget: { currencyCode: "USD", value: 10 } } } }] }], adGroups: [], ads: [], targets: [] };
    const kinds = { campaigns: ["campaign", "campaignId"], adGroups: ["adGroup", "adGroupId"], ads: ["ad", "adId"], targets: ["target", "targetId"] };
    const created = [];
    const control = { fail, onWait: () => {}, updated: [] };
    const fetchImpl = async (url, options) => {
      if (url.includes("/auth/o2/token")) return json({ access_token: "access" });
      const [, action, kind] = /\/adsApi\/v1\/(\w+)\/(\w+)$/.exec(url);
      const body = JSON.parse(options.body);
      if (action === "query") return json({ [kind]: amazon[kind].filter((entry) => !body.campaignIdFilter || body.campaignIdFilter.include.includes(entry.campaignId)) });
      const [name, idName] = kinds[kind];
      const answer = { success: [], error: [] };
      if (action === "update") {
        for (const [index, item] of body[kind].entries()) {
          const reason = control.fail(kind, item);
          if (reason) { answer.error.push({ index, errors: [{ message: reason }] }); continue; }
          const entry = amazon[kind].find((found) => found[idName] === item[idName]);
          Object.assign(entry, item, item.bid ? { bid: { ...entry.bid, ...item.bid } } : {});
          control.updated.push(item);
          answer.success.push({ index, [name]: entry });
        }
        return json(answer, 207);
      }
      for (const [index, item] of body[kind].entries()) {
        const reason = control.fail(kind, item);
        if (reason) { answer.error.push({ index, errors: [{ message: reason }] }); continue; }
        const campaignId = item.campaignId || amazon.adGroups.find(({ adGroupId }) => adGroupId === item.adGroupId)?.campaignId;
        const entry = { ...item, ...(campaignId ? { campaignId } : {}), [idName]: `${kind}-${amazon[kind].length}` };
        for (const budget of entry.budgets || []) budget.budgetValue.monetaryBudgetValue.monetaryBudget.currencyCode = "USD";
        if (kind === "adGroups" || entry.bid) entry.bid.currencyCode = "USD";
        amazon[kind].push(entry);
        created.push([kind, item]);
        answer.success.push({ index, [name]: entry });
      }
      return json(answer, 207);
    };
    const rows = [];
    const store = {
      rows, getLimits: async () => ({ limitCents: 1000 }), startLimit: async () => {}, isConfirmer: async ({ userId }) => userId === "mark", listSuggestions: async () => ({}), namesFor: async () => new Map(), expireSending: async () => {},
      listChanges: async () => rows.map((row) => ({ ...row })), getChange: async ({ id }) => ({ ...rows.find((row) => row.id === id) }),
      addChange: async ({ userId, ...change }) => { for (const row of rows) if (row.campaignId === change.campaignId && row.status === "ready") row.status = "discarded"; rows.push({ id: `00000000-0000-4000-8000-00000000000${rows.length}`, status: "ready", createdBy: userId, itemId: null, ...change }); return rows.at(-1); },
      setCampaign: async ({ id, campaignId }) => { rows.find((row) => row.id === id).campaignId = campaignId; },
      claimChange: async ({ id, from }) => { const row = rows.find((entry) => entry.id === id && entry.status === from); if (row) Object.assign(row, { status: "sending", confirmedAt: "2026-12-28T20:00:00Z" }); return Boolean(row); },
      finishChange: async ({ id, status, message = null }) => { Object.assign(rows.find((row) => row.id === id), { status, message }); },
    };
    const clock = { now: new Date("2026-12-28T20:00:00.123Z") };
    const service = createAmazonAdsService({ env, store: fakeStore({ status: "connected", accounts: [{ id: "a1", name: "Shop", profileId: "8" }], accountId: "a1" }), changeStore: store, findListings: async () => listings, now: () => clock.now, client: createAmazonAdsClient({ env, fetchImpl, wait: async () => { control.onWait(); } }) });
    const changes = service.changes();
    const prepare = (campaign = wanted()) => changes.prepareCampaign({ workspaceId: "w", userId: null, agentId: "marketing", campaign, reason: "New listing" });
    const who = { workspaceId: "w", userId: "mark", confirmed: true };
    return { amazon, created, control, store, changes, prepare, who, clock };
  }

  it("makes the whole campaign paused, only after the confirmation", async () => {
    const { created, store, changes, prepare, who } = setupCampaigns();
    const { changeId } = await prepare();
    expect(created).toEqual([]);
    expect(store.rows[0]).toMatchObject({ field: "new_campaign", campaignId: "new:counselor badge reels", plan: { bidStrategy: "SALES_DOWN_ONLY", adGroups: [{ products: [{ sku: "SKU-1", asin: "B0ONE", title: "Counselor Badge Reel" }] }] } });
    await expect(changes.confirm({ ...who, userId: "someone", id: changeId })).rejects.toMatchObject({ statusCode: 403 });
    expect((await changes.confirmMany({ ...who, ids: [changeId] })).results[0].message).toMatch(/own review/);
    expect(created).toEqual([]);
    expect(await changes.confirm({ ...who, id: changeId })).toMatchObject({ status: "applied" });
    expect(created.map(([kind]) => kind)).toEqual(["campaigns", "adGroups", "ads", "targets", "targets", "targets"]);
    expect(created[0][1]).toMatchObject({ adProduct: "SPONSORED_PRODUCTS", name: "Counselor Badge Reels", state: "PAUSED", marketplaceScope: "SINGLE_MARKETPLACE", countries: ["US"], startDateTime: "2026-12-28T20:00:00Z", autoCreationSettings: { autoCreateTargets: false }, optimizations: { bidSettings: { bidStrategy: "SALES_DOWN_ONLY", bidAdjustments: { placementBidAdjustments: [{ placement: "TOP_OF_SEARCH", percentage: 20 }] } } } });
    expect(created[0][1].budgets[0].budgetValue.monetaryBudgetValue.monetaryBudget.value).toBe(5);
    expect(created[1][1]).toEqual({ adProduct: "SPONSORED_PRODUCTS", campaignId: "campaigns-1", name: "Main", state: "ENABLED", bid: { defaultBid: 0.5, currencyCode: "USD" } });
    expect(created[2][1].creative.productCreative.productCreativeSettings.advertisedProduct).toEqual({ productId: "SKU-1", productIdType: "SKU" });
    expect(created.slice(3).map(([, { negative, bid, targetDetails }]) => [negative, bid?.bid, targetDetails.keywordTarget])).toEqual([[false, 0.8, { keyword: "counselor badge reel", matchType: "EXACT" }], [false, undefined, { keyword: "counselor gifts", matchType: "PHRASE" }], [true, undefined, { keyword: "badge buddy", matchType: "PHRASE" }]]);
    expect(store.rows[0].campaignId).toBe("campaigns-1");
    await expect(prepare()).rejects.toThrow(/already has a campaign named/);
  });
  describe("with automatic targeting", () => {
    const automatic = (groupValues = {}, values = {}) => wanted({ name: "Finder", targeting: "AUTOMATIC", placementAdjustments: [], ...values }, { keywords: undefined, automaticGroups: [{ group: "CLOSE_MATCH", bidCents: 40 }, { group: "COMPLEMENTS", state: "PAUSED" }], ...groupValues });
    const THEMES = ["KEYWORDS_CLOSE_MATCH", "KEYWORDS_LOOSE_MATCH", "PRODUCT_SUBSTITUTES", "PRODUCT_COMPLEMENTS"];
    const groupsOf = (amazon) => amazon.targets.filter(({ targetDetails }) => targetDetails.themeTarget).map(({ targetDetails, state, bid }) => [targetDetails.themeTarget.matchType, state, bid.bid]);
    const planned = [["KEYWORDS_CLOSE_MATCH", "ENABLED", 0.4], ["KEYWORDS_LOOSE_MATCH", "ENABLED", 0.5], ["PRODUCT_SUBSTITUTES", "ENABLED", 0.5], ["PRODUCT_COMPLEMENTS", "PAUSED", 0.5]];
    const addThemes = (amazon, names = THEMES) => names.forEach((matchType) => amazon.targets.push({ targetId: `auto-${matchType}`, campaignId: "campaigns-1", adGroupId: "adGroups-0", negative: false, state: "ENABLED", targetType: "THEME", targetDetails: { themeTarget: { matchType } }, bid: { currencyCode: "USD", bid: 0.5 } }));

    it("sets the bids and states of the groups Amazon makes", async () => {
      const { amazon, control, created, store, changes, prepare, who } = setupCampaigns();
      const { changeId } = await prepare(automatic());
      expect(store.rows[0].plan).toMatchObject({ isAutomatic: true, adGroups: [{ keywords: [], automaticGroups: [{ group: "CLOSE_MATCH", bidCents: 40, state: "ENABLED" }, { group: "LOOSE_MATCH", bidCents: null, state: "ENABLED" }, { group: "SUBSTITUTES" }, { group: "COMPLEMENTS", state: "PAUSED" }] }] });
      // Amazon makes the groups a little later than the ad group.
      control.onWait = () => { if (!amazon.targets.some(({ targetId }) => targetId.startsWith("auto-"))) addThemes(amazon); };
      expect(await changes.confirm({ ...who, id: changeId })).toMatchObject({ status: "applied" });
      expect(created[0][1]).toMatchObject({ state: "PAUSED", autoCreationSettings: { autoCreateTargets: true } });
      expect(created.map(([kind]) => kind)).toEqual(["campaigns", "adGroups", "ads", "targets"]);
      expect(groupsOf(amazon)).toEqual(planned);
      // Only what differs from what Amazon made is sent.
      expect(control.updated.map(({ targetId }) => targetId)).toEqual(["auto-KEYWORDS_CLOSE_MATCH", "auto-PRODUCT_COMPLEMENTS"]);
      const { bids } = await changes.describe(who);
      expect(bids.targets.filter(({ isAutomatic }) => isAutomatic).map(({ name }) => name)).toEqual(["Close match", "Loose match", "Substitutes", "Complements"]);
      await expect(changes.prepare({ ...who, campaignId: "campaigns-1", adGroupId: "adGroups-0", field: "new_target", keyword: "counselor gift", matchType: "EXACT", value: 50 })).rejects.toThrow(/automatic campaign/);
    });
    it("leaves groups that are late to Finish, which makes only the missing ones", async () => {
      const { amazon, created, changes, prepare, who } = setupCampaigns();
      const { changeId } = await prepare(automatic());
      const first = await changes.confirm({ ...who, id: changeId });
      expect(first).toMatchObject({ status: "failed", message: 'The campaign is on Amazon, paused, but not complete. Amazon has not made all automatic groups in "Main" yet. Wait a few minutes, then press Finish.' });
      addThemes(amazon, THEMES.slice(0, 2));
      const before = created.length;
      expect(await changes.finishCampaign({ ...who, id: changeId })).toMatchObject({ status: "applied" });
      expect(created.slice(before).map(([, { targetType, targetDetails }]) => [targetType, targetDetails.themeTarget.matchType])).toEqual([["THEME", "PRODUCT_SUBSTITUTES"], ["THEME", "PRODUCT_COMPLEMENTS"]]);
      expect(groupsOf(amazon)).toEqual(planned);
    });
    it("says which group Amazon refused", async () => {
      const { amazon, control, changes, prepare, who } = setupCampaigns({ fail: (kind, item) => (item.targetId === "auto-KEYWORDS_CLOSE_MATCH" ? "Bid too low" : null) });
      const { changeId } = await prepare(automatic());
      control.onWait = () => { if (amazon.targets.length < 2) addThemes(amazon); };
      expect((await changes.confirm({ ...who, id: changeId })).message).toBe('The campaign is on Amazon, paused, but not complete. Automatic group close match in "Main": Bid too low.');
    });
    it("refuses a plan that mixes targeting or goes over the highest bid", async () => {
      const { store, prepare } = setupCampaigns();
      const all = ["CLOSE_MATCH", "LOOSE_MATCH", "SUBSTITUTES", "COMPLEMENTS"].map((name) => ({ group: name, state: "PAUSED" }));
      for (const [plan, reason] of [
        [automatic({ keywords: group.keywords }), /no keywords of its own/], [wanted({}, { automaticGroups: [] }), /Only a campaign with/], [automatic({}, { targeting: "BOTH" }), /MANUAL or AUTOMATIC/], [automatic({ automaticGroups: all }), /at least one/],
        [automatic({ automaticGroups: [{ group: "GIFTS" }] }), /CLOSE_MATCH/], [automatic({ automaticGroups: [all[0], all[0]] }), /there twice/], [automatic({ automaticGroups: [{ group: "CLOSE_MATCH", bidCents: 1 }] }), /bid from/], [automatic({ automaticGroups: [{ group: "CLOSE_MATCH", state: "ARCHIVED" }] }), /ENABLED or PAUSED/],
      ]) await expect(prepare(plan)).rejects.toThrow(reason);
      store.getLimits = async () => ({ limitCents: 1000, maxBidCents: 60 });
      await expect(prepare(automatic({ automaticGroups: [{ group: "LOOSE_MATCH", bidCents: 70 }] }))).rejects.toThrow(/highest bid/);
    });
  });
  it("says what is missing, and finishes without making anything twice", async () => {
    const { created, control, store, changes, prepare, who } = setupCampaigns({ fail: (kind, item) => (kind === "ads" ? "Product is not eligible" : item.targetDetails?.keywordTarget.matchType === "EXACT" ? "Blocked word" : null) });
    const { changeId } = await prepare();
    const first = await changes.confirm({ ...who, id: changeId });
    expect(first.status).toBe("failed");
    expect(first.message).toBe('The campaign is on Amazon, paused, but not complete. Product SKU-1: Product is not eligible. "counselor badge reel" (exact): Blocked word.');
    expect(first.controls.totalCents).toBe(1000);
    control.fail = () => null;
    const before = created.length;
    expect(await changes.finishCampaign({ ...who, id: changeId })).toMatchObject({ status: "applied" });
    expect(created.slice(before).map(([kind]) => kind)).toEqual(["ads", "targets"]);
    expect(store.rows).toHaveLength(1);
    await expect(changes.finishCampaign({ ...who, id: changeId })).rejects.toMatchObject({ statusCode: 409 });
  });
  it("looks for the campaign when Amazon's answer was lost", async () => {
    const { amazon, control, created, changes, prepare, who, clock } = setupCampaigns();
    const { changeId } = await prepare();
    control.fail = (kind) => { if (kind === "campaigns") throw new Error("network"); };
    expect(await changes.confirm({ ...who, id: changeId })).toMatchObject({ status: "unknown" });
    const shown = async () => (await changes.describe(who)).changes[0];
    expect(await shown()).toMatchObject({ status: "unknown" });
    amazon.campaigns.push({ ...amazon.campaigns[0], campaignId: "77", name: "Counselor badge reels", state: "PAUSED" });
    expect(await shown()).toMatchObject({ status: "failed", campaignId: "77" });
    control.fail = () => null;
    expect(await changes.finishCampaign({ ...who, id: changeId })).toMatchObject({ status: "applied" });
    expect(created.map(([kind]) => kind)).not.toContain("campaigns");
    // One that never shows up can be made again.
    const other = await prepare(wanted({ name: "Other" }));
    control.fail = () => { throw new Error("network"); };
    await changes.confirm({ ...who, id: other.changeId });
    clock.now = new Date("2026-12-28T20:20:00Z");
    expect((await changes.describe(who)).changes[1]).toMatchObject({ status: "failed", message: "Amazon does not show this campaign." });
    control.fail = () => null;
    expect(await changes.finishCampaign({ ...who, id: other.changeId })).toMatchObject({ status: "applied" });
  });
  it("replaces its own waiting version and refuses a plan Amazon or the limit would not take", async () => {
    const { store, prepare, changes } = setupCampaigns();
    await prepare();
    await prepare(wanted({ budgetCents: 600 }));
    expect(store.rows.map(({ status }) => status)).toEqual(["discarded", "ready"]);
    for (const [plan, reason] of [
      [null, /Describe/], [wanted({ name: "" }), /name/], [wanted({ budgetCents: 99 }), /at least \$1/], [wanted({ budgetCents: 1100 }), /above the daily limit/], [wanted({ bidStrategy: "RULE_BASED" }), /bidStrategy/],
      [wanted({ placementAdjustments: [{ placement: "TOP_OF_SEARCH", percent: 901 }] }), /placement adjustment/], [wanted({ adGroups: [] }), /1 to 5 ad groups/], [wanted({ adGroups: [group, { ...group, name: "main" }] }), /there twice/],
      [wanted({}, { skus: ["OTHER"] }), /no Amazon listing/], [wanted({}, { skus: ["PARENT"] }), /only groups variations/], [wanted({}, { defaultBidCents: 1 }), /bid from/], [wanted({}, { keywords: [] }), /1 to 200 keywords/],
      [wanted({}, { keywords: [{ keyword: "a", matchType: "toString" }] }), /matchType/], [wanted({}, { keywords: [group.keywords[0], group.keywords[0]] }), /there twice/], [wanted({}, { negatives: [{ keyword: "one two three four five", matchType: "PHRASE" }] }), /1 to 4 words/],
    ]) await expect(prepare(plan)).rejects.toThrow(reason);
    await expect(changes.prepareCampaign({ workspaceId: "w", agentId: "marketing", campaign: wanted() })).rejects.toThrow(/reason/);
  });
});
