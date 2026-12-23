import { AmazonAdsError, createAmazonAdsClient, hasAmazonAdsConfig } from "./amazon-ads-client.js";
import { assertReadableRows, parseReport, reportFields, reportPeriod, summarizeReport } from "./amazon-ads-report.js";
import { createAmazonAdsStore } from "./amazon-ads-store.js";

// Amazon asks apps to check a report at most once a minute.
const CHECK_INTERVAL_MS = 55_000;
const PENDING_LIMIT_MS = 3 * 60 * 60 * 1000;
const REPORT_KINDS = ["campaigns", "searchTerms"];

export function createAmazonAdsService({ env = process.env, client = createAmazonAdsClient({ env }), store = createAmazonAdsStore(), now = () => new Date() } = {}) {
  const configured = () => hasAmazonAdsConfig(env);

  async function describe({ workspaceId }) {
    if (!configured()) return { state: "not_configured" };
    const connection = await store.getConnection({ workspaceId });
    if (!connection) return { state: "not_connected" };
    const report = await store.getReport({ workspaceId });
    const state = connection.status === "reconnect_required" ? "reconnect_required" : !connection.accountId ? "choose_account" : "connected";
    // Results of an account that is no longer selected must not appear under the new name.
    const current = report?.fetchedAt && report.accountId === connection.accountId;
    return {
      state,
      accounts: connection.accounts,
      account: connection.accounts.find((account) => account.id === connection.accountId) || null,
      pending: Boolean(report?.pending),
      error: report?.error || null,
      fetchedAt: current ? report.fetchedAt : null,
      periods: current ? summarizeReport(report) : null,
    };
  }

  async function accessTokenFor(workspaceId) {
    const refreshToken = await store.getRefreshToken({ workspaceId });
    if (!refreshToken) throw new AmazonAdsError("Connect Amazon Ads first.", { statusCode: 409 });
    try { return await client.getAccessToken({ refreshToken }); }
    catch (error) {
      if (error?.reconnect) await store.markReconnectRequired({ workspaceId });
      throw error;
    }
  }

  async function start({ workspaceId }) {
    if (!configured()) throw new AmazonAdsError("Amazon Ads is not set up yet.", { statusCode: 409 });
    const connection = await store.getConnection({ workspaceId });
    if (!connection?.accountId) throw new AmazonAdsError(connection ? "Choose an ads account first." : "Connect Amazon Ads first.", { statusCode: 409 });
    const report = await store.getReport({ workspaceId });
    if (report?.pending && report.pending.accountId === connection.accountId) return collect({ workspaceId });
    try {
      const accessToken = await accessTokenFor(workspaceId);
      const pending = { ...reportPeriod(now()), accountId: connection.accountId, startedAt: now().toISOString(), reportIds: {} };
      for (const kind of REPORT_KINDS) {
        pending.reportIds[kind] = await client.createReport({ accessToken, advertiserAccountId: connection.accountId, startDate: pending.startDate, endDate: pending.endDate, fields: reportFields(kind) });
      }
      await store.savePending({ workspaceId, pending });
    } catch (error) {
      if (error instanceof AmazonAdsError) await store.saveFailure({ workspaceId, message: error.message });
      throw error;
    }
    return describe({ workspaceId });
  }

  async function readRows(kind, report) {
    const rows = [];
    for (const url of report.urls) rows.push(...parseReport(kind, await client.downloadReportPart({ url })));
    return assertReadableRows(rows);
  }

  // Saves the results once Amazon has finished both reports. Until then nothing changes.
  async function collect({ workspaceId }) {
    const report = await store.getReport({ workspaceId });
    const pending = report?.pending;
    if (!pending || (report.lastCheckedAt && now() - new Date(report.lastCheckedAt) < CHECK_INTERVAL_MS)) return describe({ workspaceId });
    await store.markChecked({ workspaceId });
    try {
      const accessToken = await accessTokenFor(workspaceId);
      const states = await Promise.all(REPORT_KINDS.map((kind) => client.getReport({ accessToken, reportId: pending.reportIds[kind] })));
      const failed = states.find((state) => state.status === "FAILED");
      if (failed) throw new AmazonAdsError(`Amazon could not prepare the report.${failed.failureReason ? ` Amazon said: ${failed.failureReason}` : ""} Refresh to try again.`);
      if (states.every((state) => state.status === "COMPLETED")) {
        const [campaignRows, searchTermRows] = await Promise.all(REPORT_KINDS.map((kind, index) => readRows(kind, states[index])));
        await store.saveResults({ workspaceId, accountId: pending.accountId, startDate: pending.startDate, endDate: pending.endDate, campaignRows, searchTermRows });
      } else if (now() - new Date(pending.startedAt) > PENDING_LIMIT_MS) {
        throw new AmazonAdsError("Amazon took too long to prepare the report. Refresh to ask again.");
      }
    } catch (error) {
      if (!(error instanceof AmazonAdsError)) throw error;
      await store.saveFailure({ workspaceId, message: error.message });
    }
    return describe({ workspaceId });
  }

  return {
    configured, describe, start, collect,
    authorizeUrl: ({ redirectUri, state }) => client.buildAuthorizeUrl({ redirectUri, state }),
    async connect({ workspaceId, userId, code, redirectUri }) {
      const { accessToken, refreshToken } = await client.exchangeCode({ code, redirectUri });
      const accounts = await client.listUsAccounts({ accessToken });
      if (!accounts.length) throw new AmazonAdsError("That Amazon sign-in has no US ads account.", { statusCode: 409 });
      const previous = await store.getConnection({ workspaceId });
      const kept = accounts.find((account) => account.id === previous?.accountId);
      const accountId = kept?.id || (accounts.length === 1 ? accounts[0].id : null);
      await store.saveConnection({ workspaceId, userId, refreshToken, accounts, accountId });
      return { accountId };
    },
    async selectAccount({ workspaceId, accountId }) {
      const connection = await store.getConnection({ workspaceId });
      if (!connection?.accounts.some((account) => account.id === accountId)) throw new AmazonAdsError("Choose one of the listed ads accounts.", { statusCode: 400 });
      await store.selectAccount({ workspaceId, accountId });
      return start({ workspaceId });
    },
  };
}
