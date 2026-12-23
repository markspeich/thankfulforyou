import { gzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { createAmazonAdsClient } from "../../api/_lib/amazon-ads-client.js";
import { parseCsv, parseReport, reportFields, reportPeriod, summarizeReport } from "../../api/_lib/amazon-ads-report.js";
import { createAmazonAdsService } from "../../api/_lib/amazon-ads-service.js";
import { createAmazonAdsCallbackHandler, createAmazonAdsHandler } from "../../api/_lib/amazon-ads-handler.js";
import { createScheduledAmazonAdsHandler } from "../../api/cron/refresh-amazon-ads.js";
import { acos, filterSearchTerms } from "../../src/amazon-ads-page.js";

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
