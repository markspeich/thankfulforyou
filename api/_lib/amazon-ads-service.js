import { AmazonAdsError, createAmazonAdsClient, hasAmazonAdsConfig } from "./amazon-ads-client.js";
import { assertReadableRows, parseReport, reportFields, reportPeriod, summarizeReport } from "./amazon-ads-report.js";
import { advertisedProducts } from "./amazon-ads-advertised.js";
import { createAmazonAdsChangeService } from "./amazon-ads-changes.js";
import { createAmazonAdsChangeStore } from "./amazon-ads-change-store.js";
import { createAmazonAdsDashboard, dashboardPeriod } from "./amazon-ads-dashboard.js";
import { createAmazonAdsHistory } from "./amazon-ads-history.js";
import { createSalesByListing } from "./amazon-sales-by-listing.js";
import { createSalesByListingStore } from "./amazon-sales-by-listing-store.js";
import { createAmazonAdsStore } from "./amazon-ads-store.js";
import { createSearchPositions } from "./search-positions.js";

// Amazon asks apps to check a report at most once a minute.
const CHECK_INTERVAL_MS = 55_000;
const PENDING_LIMIT_MS = 3 * 60 * 60 * 1000;
const REPORT_KINDS = ["campaigns", "searchTerms"];
// Results per keyword are extra: without them, the rest of the page still updates.
const TARGET_WAIT_MS = 30 * 60 * 1000;

export function createAmazonAdsService({ env = process.env, client = createAmazonAdsClient({ env }), store = createAmazonAdsStore(), changeStore, historyStore, salesStore, alert, findListings, searchOptions = {}, now = () => new Date() } = {}) {
  const configured = () => hasAmazonAdsConfig(env);

  const toAccount = ({ id, name }) => ({ id, name });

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
      accounts: connection.accounts.map(toAccount),
      account: connection.accounts.filter((account) => account.id === connection.accountId).map(toAccount)[0] || null,
      pending: Boolean(report?.pending),
      error: report?.error || null,
      fetchedAt: current ? report.fetchedAt : null,
      periods: current ? summarizeReport(report) : null,
      targetError: current ? report.targetError || null : null,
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

  async function readAccount(workspaceId) {
    if (!configured()) throw new AmazonAdsError("Amazon Ads is not set up yet.", { statusCode: 409 });
    const connection = await store.getConnection({ workspaceId });
    if (!connection?.accountId) throw new AmazonAdsError("Connect Amazon Ads first.", { statusCode: 409 });
    const { accountId } = connection;
    const accessToken = await accessTokenFor(workspaceId);
    let account = connection.accounts.find(({ id }) => id === accountId);
    if (!account?.profileId) {
      // Connections made before ads could be changed here did not save the profile.
      const accounts = await client.listUsAccounts({ accessToken });
      account = accounts.find(({ id }) => id === accountId);
      if (!account) throw new AmazonAdsError("Amazon no longer lists your ads account. Connect Amazon Ads again.", { statusCode: 409 });
      await store.saveAccounts({ workspaceId, accounts });
    }
    return { accessToken, accountId, profileId: account.profileId };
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
      const create = (kind) => client.createReport({ accessToken, advertiserAccountId: connection.accountId, startDate: pending.startDate, endDate: pending.endDate, fields: reportFields(kind) });
      for (const kind of REPORT_KINDS) pending.reportIds[kind] = await create(kind);
      try { pending.reportIds.targets = await create("targets"); }
      catch (error) {
        if (!(error instanceof AmazonAdsError)) throw error;
        pending.targetError = error.message;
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

  /** The results per keyword, or why there are none. Null while Amazon still prepares them. */
  async function readTargets({ accessToken, pending }) {
    if (!pending.reportIds.targets) return { targetError: pending.targetError || null };
    try {
      const report = await client.getReport({ accessToken, reportId: pending.reportIds.targets });
      if (report.status === "COMPLETED") return { targetRows: await readRows("targets", report) };
      if (report.status === "FAILED") return { targetError: `Amazon could not prepare the results per keyword.${report.failureReason ? ` Amazon said: ${report.failureReason}` : ""}` };
      return now() - new Date(pending.startedAt) > TARGET_WAIT_MS ? { targetError: "Amazon took too long to prepare the results per keyword." } : null;
    } catch (error) {
      if (!(error instanceof AmazonAdsError)) throw error;
      return { targetError: error.message };
    }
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
        const targets = await readTargets({ accessToken, pending });
        if (!targets) return describe({ workspaceId });
        const [campaignRows, searchTermRows] = await Promise.all(REPORT_KINDS.map((kind, index) => readRows(kind, states[index])));
        await store.saveResults({ workspaceId, accountId: pending.accountId, startDate: pending.startDate, endDate: pending.endDate, campaignRows, searchTermRows, ...targets });
      } else if (now() - new Date(pending.startedAt) > PENDING_LIMIT_MS) {
        throw new AmazonAdsError("Amazon took too long to prepare the report. Refresh to ask again.");
      }
    } catch (error) {
      if (!(error instanceof AmazonAdsError)) throw error;
      await store.saveFailure({ workspaceId, message: error.message });
    }
    return describe({ workspaceId });
  }

  const history = () => createAmazonAdsHistory({ readAccount, client, now, ...(historyStore ? { store: historyStore } : {}) });

  /** What the dashboard needs. It works while Amazon does not answer, because everything is saved here. */
  async function openDashboard(workspaceId) {
    const connection = await store.getConnection({ workspaceId });
    if (!connection?.accountId) throw new AmazonAdsError("Connect Amazon Ads first.", { statusCode: 409 });
    // Far enough on both sides for every saved day.
    const readCampaigns = (scope) => history().readAll({ ...scope, kind: "campaigns", from: "2000-01-01", to: "2999-12-31" });
    return { accountId: connection.accountId, dashboard: createAmazonAdsDashboard({ readCampaigns, salesStore: salesStore || createSalesByListingStore(), changeStore: changeStore || createAmazonAdsChangeStore() }) };
  }

  return {
    async readDashboard({ workspaceId, userId, range, startDate, endDate }) {
      const period = dashboardPeriod({ range, startDate, endDate, now: new Date(now()) });
      const { accountId, dashboard } = await openDashboard(workspaceId);
      return dashboard.read({ workspaceId, accountId, userId, period });
    },
    async setTargetAcos({ workspaceId, userId, percent, current }) {
      const { accountId, dashboard } = await openDashboard(workspaceId);
      return dashboard.setTarget({ workspaceId, accountId, userId, percent, current });
    },
    /** Moves the permanent daily history one step on. */
    updateHistory: (options) => history().update(options),
    async readHistory({ workspaceId, ...options }) {
      const connection = await store.getConnection({ workspaceId });
      if (!connection?.accountId) throw new AmazonAdsError("Connect Amazon Ads first.", { statusCode: 409 });
      return history().read({ ...options, workspaceId, accountId: connection.accountId });
    },
    /** Total Amazon sales by listing, beside its ad results. */
    async readSalesByListing({ workspaceId, ...options }) {
      const connection = await store.getConnection({ workspaceId });
      if (!connection?.accountId) throw new AmazonAdsError("Connect Amazon Ads first.", { statusCode: 409 });
      const readAds = (period) => history().readAll({ ...period, kind: "products", accountId: connection.accountId });
      return createSalesByListing({ readAds, ...(salesStore ? { store: salesStore } : {}) }).read({ ...options, workspaceId });
    },
    listProducts: async ({ workspaceId }) => client.listProducts(await readAccount(workspaceId)),
    /** The products in campaigns that have not ended, with what is paused. Reads only. */
    async listAdvertised({ workspaceId }) {
      const account = await readAccount(workspaceId);
      const [campaigns, adGroups, ads] = await Promise.all([client.listCampaigns(account), client.listAdGroups(account), client.listProducts(account)]);
      return advertisedProducts({ campaigns, adGroups, ads });
    },
    configured, describe, start, collect,
    /** Where the listings show up in Amazon's search, checked by DataForSEO. */
    searchPositions: () => createSearchPositions({
      env, now, changeStore: changeStore || createAmazonAdsChangeStore(),
      readListings: async ({ workspaceId }) => (await (salesStore || createSalesByListingStore()).getListings({ workspaceId })).amazonListings, ...searchOptions,
    }),
    /** How many ad changes wait for this person's Confirm, for the menu. It never asks Amazon, and is 0 for someone who can't confirm. */
    async countToApprove({ workspaceId, userId }) {
      if (!configured()) return 0;
      const connection = await store.getConnection({ workspaceId });
      if (!connection?.accountId || connection.status === "reconnect_required") return 0;
      const saved = changeStore || createAmazonAdsChangeStore();
      return await saved.isConfirmer({ workspaceId, userId }) ? saved.countReady({ workspaceId, accountId: connection.accountId }) : 0;
    },
    changes: () => createAmazonAdsChangeService({ readAccount, client, alert, findListings, now, ...(changeStore ? { store: changeStore } : {}) }),
    authorizeUrl: ({ redirectUri, state }) => client.buildAuthorizeUrl({ redirectUri, state }),
    async connect({ workspaceId, userId, code, redirectUri }) {
      const { accessToken, refreshToken } = await client.exchangeCode({ code, redirectUri });
      const accounts = await client.listUsAccounts({ accessToken });
      if (!accounts.length) throw new AmazonAdsError("That Amazon sign-in has no US ads account.", { statusCode: 409 });
      const previous = await store.getConnection({ workspaceId });
      const kept = accounts.find((account) => account.id === previous?.accountId);
      const accountId = kept?.id || (accounts.length === 1 ? accounts[0].id : null);
      await store.saveConnection({ workspaceId, userId, refreshToken, accounts, accountId, isNewAccount: accountId !== previous?.accountId });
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
