import { gzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { createAmazonAdsClient } from "../../api/_lib/amazon-ads-client.js";
import { parseCsv, parseReport, reportFields, reportPeriod, summarizeReport } from "../../api/_lib/amazon-ads-report.js";
import { createAmazonAdsService } from "../../api/_lib/amazon-ads-service.js";
import { createAmazonAdsCallbackHandler, createAmazonAdsHandler } from "../../api/_lib/amazon-ads-handler.js";
import { createScheduledAmazonAdsHandler } from "../../api/cron/refresh-amazon-ads.js";
import { acos, filterSearchTerms } from "../../src/amazon-ads-page.js";
import { centsFrom } from "../../src/amazon-ads-controls.js";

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

// Answers like Amazon: sign-in, then one report per kind.
function fakeAmazon({ status = "COMPLETED", campaigns = campaignCsv(["2026-12-22,SPONSORED_PRODUCTS,1,Nurse,100,10,5.50,39.98,2,USD"]), terms = termCsv(["2026-12-22,1,Nurse,9,Group,nurse badge reel,100,10,5.50,39.98,2,USD"]), token = () => json({ access_token: "access" }) } = {}) {
  const requests = [];
  const fetchImpl = vi.fn(async (url, options = {}) => {
    requests.push({ url: String(url), options, body: typeof options.body === "string" ? JSON.parse(options.body) : null });
    if (url.includes("/auth/o2/token")) return token();
    if (url.endsWith("/create/reports")) return json({ success: [{ index: 0, report: { reportId: JSON.parse(options.body).reports[0].query.fields.includes("searchTerm.value") ? "terms" : "campaigns", status: "PENDING" } }], error: null }, 207);
    if (url.endsWith("/retrieve/reports")) { const id = JSON.parse(options.body).reportIds[0]; return json({ success: [{ report: { reportId: id, status, failureReason: status === "FAILED" ? "Bad field" : null, completedReportParts: status === "COMPLETED" ? [{ url: `https://files.example/${id}` }] : null } }], error: null }, 207); }
    if (url.endsWith("/campaigns")) return new Response(gzipSync(campaigns));
    if (url.endsWith("/terms")) return new Response(terms);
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
  it("asks for both reports, then saves them once Amazon is done", async () => {
    const { service, amazon } = setup();
    expect(await service.start({ workspaceId: "w" })).toMatchObject({ state: "connected", pending: true, periods: null });
    const view = await service.collect({ workspaceId: "w" });
    expect(view).toMatchObject({ pending: false, error: null });
    expect(view.periods[0]).toMatchObject({ totals: { spendCents: 550, salesCents: 3998, orders: 2 }, searchTerms: [{ term: "nurse badge reel" }] });
    // Only reports are created, and the download link never receives the sign-in.
    expect(new Set(amazon.requests.map(({ url }) => new URL(url).pathname))).toEqual(new Set(["/auth/o2/token", "/adsApi/v1/create/reports", "/adsApi/v1/retrieve/reports", "/campaigns", "/terms"]));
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
    const run = async (report) => {
      const scheduled = { start: vi.fn(async () => ({ error: null })), collect: vi.fn(async () => ({ error: null })) };
      const res = response();
      await createScheduledAmazonAdsHandler({ env, now, listWorkspaces: async () => [{ id: "w" }], createStore: () => fakeStore(undefined, report), createService: () => scheduled, recordRun: async () => {} })({ method: "GET", headers: { authorization: "Bearer s" } }, res);
      return [scheduled.start.mock.calls.length, scheduled.collect.mock.calls.length, res.statusCode];
    };
    expect(await run(null)).toEqual([1, 0, 200]);
    expect(await run({ pending: {}, lastAttemptAt: "2026-12-23T19:45:00Z" })).toEqual([0, 1, 200]);
    expect(await run({ lastAttemptAt: "2026-12-23T19:45:00Z" })).toEqual([0, 0, 200]);
    expect(await run({ lastAttemptAt: "2026-12-22T20:45:00Z" })).toEqual([1, 0, 200]);
  });
});

describe("Amazon Ads changes", () => {
  const who = { workspaceId: "w", userId: "mark" };
  const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const adsCampaign = (campaignId, value, state = "ENABLED", extra = {}) => ({ campaignId, name: `Campaign ${campaignId}`, state, budgets: [{ budgetType: "MONETARY", recurrenceTimePeriod: "DAILY", budgetValue: { monetaryBudgetValue: { monetaryBudget: { currencyCode: "USD", value, ...extra } } } }] });

  function changeStore({ limit = null, confirmers = ["mark"] } = {}) {
    const rows = [];
    let time = 0;
    return {
      rows, limit: () => limit,
      isConfirmer: async ({ userId }) => confirmers.includes(userId), getLimit: async () => limit,
      startLimit: async ({ limitCents }) => { limit ??= limitCents; },
      setLimit: async ({ before, after }) => { if (limit !== before) return false; limit = after; return true; },
      listChanges: async () => rows.map((row) => ({ ...row })).reverse(), getChange: async (query) => { const row = rows.find((entry) => entry.id === query.id); return row && { ...row }; },
      addChange: async ({ workspaceId, userId, ...change }) => { for (const row of rows) if (row.campaignId === change.campaignId && row.status === "ready") row.status = "discarded"; rows.push({ id: id(rows.length + 1), status: "ready", message: null, createdBy: userId, confirmedBy: null, createdAt: String(time += 1), ...change }); return rows.at(-1); },
      discardChange: async (query) => { const row = rows.find((entry) => entry.id === query.id && entry.status === "ready"); if (row) Object.assign(row, { status: "discarded", message: query.message || null }); return Boolean(row); },
      claimChange: async (query) => { if (rows.some((row) => row.status === "sending")) return false; const row = rows.find((entry) => entry.id === query.id && entry.status === "ready"); if (row) Object.assign(row, { status: "sending", confirmedBy: query.userId, confirmedAt: "2026-12-27T20:00:00Z" }); return Boolean(row); },
      finishChange: async ({ id: changeId, status, message = null }) => { Object.assign(rows.find((row) => row.id === changeId), { status, message }); },
      expireSending: async () => {}, emailsFor: async () => new Map([["mark", "mark@example.com"]]),
    };
  }
  // Keeps campaigns like Amazon does. `answer` replaces what an update returns.
  function setupChanges({ campaigns = [adsCampaign("1", 10), adsCampaign("2", 5), adsCampaign("3", 20, "PAUSED")], store = changeStore(), answer = null, accounts, now = () => new Date("2026-12-27T20:00:30Z") } = {}) {
    const updates = [];
    const requests = [];
    const fetchImpl = async (url, options) => {
      if (url.includes("/auth/o2/token")) return json({ access_token: "access" });
      requests.push({ url, headers: options.headers });
      const body = JSON.parse(options.body);
      if (url.endsWith("/query/advertiserAccounts")) return json({ advertiserAccounts: [{ advertiserAccountId: "a1", displayName: "Shop", alternateIds: [{ countryCode: "CA", profileId: 7 }, { countryCode: "US", profileId: 8 }] }] });
      if (url.endsWith("/query/campaigns")) return json({ campaigns });
      if (!url.endsWith("/update/campaigns")) throw new Error(`unexpected ${url}`);
      updates.push(body.campaigns);
      if (answer) return answer();
      const [{ campaignId, state, budgets }] = body.campaigns;
      const campaign = campaigns.find((entry) => entry.campaignId === campaignId);
      if (state) campaign.state = state;
      if (budgets) campaign.budgets[0].budgetValue.monetaryBudgetValue.monetaryBudget.value = budgets[0].budgetValue.monetaryBudgetValue.monetaryBudget.value;
      return json({ success: [{ index: 0, campaign }], error: [] }, 207);
    };
    const connections = fakeStore({ status: "connected", accounts: accounts || [{ id: "a1", name: "Shop" }], accountId: "a1" });
    connections.saveAccounts = vi.fn(async (values) => { connections.state.connection = { ...connections.state.connection, accounts: values.accounts }; });
    const service = createAmazonAdsService({ env, store: connections, changeStore: store, now, client: createAmazonAdsClient({ env, fetchImpl }) });
    return { changes: service.changes(), service, store, updates, requests, campaigns, connections };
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
    await expect(changes.setLimit({ ...who, userId: "assistant", limitCents: 9000, currentCents: 1500 })).rejects.toMatchObject({ statusCode: 403 });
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
    await changes.setLimit({ ...who, limitCents: 2000, currentCents: 1200 });
    const { changeId } = await prepare(changes, "1", "budget", 1400);
    await changes.setLimit({ ...who, limitCents: 1400, currentCents: 2000 });
    await expect(send(changes, changeId)).rejects.toThrow(/above your limit/);
    expect(updates).toHaveLength(1);
    expect(store.rows.at(-1).status).toBe("failed");
    await expect(changes.setLimit({ ...who, limitCents: 5000, currentCents: 9999 })).rejects.toThrow(/someone else/);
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
    expect(store.limit()).toBe(1500);
  });
  it("rejects values that are not a campaign change", async () => {
    const { changes } = setupChanges();
    await expect(prepare(changes, "1", "state", "ARCHIVED")).rejects.toThrow(/Choose/);
    await expect(prepare(changes, "1", "name", "x")).rejects.toThrow(/Choose/);
    for (const value of [99, 10.5, "1000", null]) await expect(prepare(changes, "1", "budget", value)).rejects.toThrow(/at least/);
    await expect(prepare(changes, "1", "budget", 1000)).rejects.toThrow(/already/);
    await expect(prepare(changes, "9", "budget", 900)).rejects.toThrow(/no longer lists/);
  });
  it("reads typed amounts exactly", () => {
    expect(["12.5", "$1,200.05", " 7 ", "1.999", "-3", "abc", "", "1,2"].map(centsFrom)).toEqual([1250, 120005, 700, null, null, null, null, null]);
  });
});
