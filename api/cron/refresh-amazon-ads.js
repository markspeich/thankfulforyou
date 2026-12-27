import { hasAmazonAdsConfig } from "../_lib/amazon-ads-client.js";
import { createAmazonAdsService } from "../_lib/amazon-ads-service.js";
import { createAmazonAdsStore } from "../_lib/amazon-ads-store.js";
import { listWorkspacesForScheduledImport, recordBackgroundJobRun } from "../_lib/background-job-run-store.js";
import { databaseErrorLogFields } from "../_lib/database-error-log.js";
import { isAuthorizedCronRequest } from "./import-orders.js";

export const SCHEDULED_AMAZON_ADS_JOB_NAME = "scheduled_amazon_ads_refresh";
const SUGGESTIONS_MS = 200_000;
const DAILY_MS = 20 * 60 * 60 * 1000;

// Runs hourly: collects reports Amazon has finished, asks for new ones once a day,
// and fills in suggested bids.
export function createScheduledAmazonAdsHandler({
  env = process.env, listWorkspaces = listWorkspacesForScheduledImport, createStore = createAmazonAdsStore, createService = createAmazonAdsService,
  recordRun = recordBackgroundJobRun, now = () => new Date(), logError = console.error,
} = {}) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ error: "Method not allowed." }); }
    const auth = isAuthorizedCronRequest(req, env);
    if (!auth.ok) return res.status(auth.statusCode).json({ error: auth.error });
    if (!hasAmazonAdsConfig(env)) return res.status(200).json({ job: SCHEDULED_AMAZON_ADS_JOB_NAME, status: "not_configured" });
    try {
      const store = createStore();
      const service = createService({ store });
      const results = [];
      for (const { id: workspaceId } of await listWorkspaces()) {
        const connection = await store.getConnection({ workspaceId });
        if (connection?.status !== "connected" || !connection.accountId) continue;
        const suggestUntil = now().getTime() + SUGGESTIONS_MS;
        try { await service.changes().refreshSuggestions({ workspaceId, isTimeLeft: () => now().getTime() < suggestUntil }); }
        catch (failure) { logError("Scheduled Amazon Ads suggested bids failed", databaseErrorLogFields(failure)); }
        const report = await store.getReport({ workspaceId });
        if (!report?.pending && report?.lastAttemptAt && now() - new Date(report.lastAttemptAt) < DAILY_MS) continue;
        const startedAt = now();
        const action = report?.pending ? "collect" : "start";
        let error = null;
        try { error = (await service[action]({ workspaceId })).error; }
        catch (failure) { error = failure?.expose ? failure.message : "Unexpected error."; logError("Scheduled Amazon Ads refresh failed", databaseErrorLogFields(failure)); }
        const status = error ? "failed" : "completed";
        results.push({ workspaceId, action, status });
        try { await recordRun({ jobName: SCHEDULED_AMAZON_ADS_JOB_NAME, workspaceId, status, startedAt, finishedAt: now(), summary: { action, error } }); }
        catch (failure) { logError("Scheduled Amazon Ads refresh was not recorded", databaseErrorLogFields(failure)); }
      }
      return res.status(200).json({ job: SCHEDULED_AMAZON_ADS_JOB_NAME, status: results.some((result) => result.status === "failed") ? "completed_with_issues" : "completed", workspaces: results });
    } catch (error) {
      logError("Scheduled Amazon Ads refresh error", databaseErrorLogFields(error));
      return res.status(500).json({ error: "Unable to refresh Amazon Ads." });
    }
  };
}

export default createScheduledAmazonAdsHandler();
