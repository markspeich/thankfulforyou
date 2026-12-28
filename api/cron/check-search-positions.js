import { createAmazonAdsService } from "../_lib/amazon-ads-service.js";
import { listWorkspacesForScheduledImport, recordBackgroundJobRun } from "../_lib/background-job-run-store.js";
import { databaseErrorLogFields } from "../_lib/database-error-log.js";
import { hasSearchPositionsConfig } from "../_lib/search-positions-client.js";
import { isAuthorizedCronRequest } from "./import-orders.js";

export const SCHEDULED_SEARCH_POSITIONS_JOB_NAME = "scheduled_search_positions";
// The function may run 300 seconds. No new part starts after this.
const WORK_UNTIL_MS = 200_000;

// Runs every 10 minutes. Most runs find nothing to do: a check is due once a week, and its answers take a few minutes.
export function createScheduledSearchPositionsHandler({
  env = process.env, listWorkspaces = listWorkspacesForScheduledImport, createService = createAmazonAdsService,
  recordRun = recordBackgroundJobRun, now = () => new Date(), logError = console.error,
} = {}) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ error: "Method not allowed." }); }
    const auth = isAuthorizedCronRequest(req, env);
    if (!auth.ok) return res.status(auth.statusCode).json({ error: auth.error });
    const job = SCHEDULED_SEARCH_POSITIONS_JOB_NAME;
    if (!hasSearchPositionsConfig(env)) return res.status(200).json({ job, status: "not_configured" });
    try {
      const service = createService();
      const until = now().getTime() + WORK_UNTIL_MS;
      const results = [];
      for (const { id: workspaceId } of await listWorkspaces()) {
        // A workspace without ads has no keywords to look up.
        if ((await service.describe({ workspaceId })).state !== "connected") continue;
        const startedAt = now();
        let result;
        try { result = await service.searchPositions().update({ workspaceId, isTimeLeft: () => now().getTime() < until }); }
        catch (failure) { result = { action: "stopped", error: "Unexpected error." }; logError("Scheduled search positions failed", databaseErrorLogFields(failure)); }
        const status = result.error ? "failed" : "completed";
        results.push({ workspaceId, action: result.action, status });
        if (result.action === "none") continue;
        try { await recordRun({ jobName: job, workspaceId, status, startedAt, finishedAt: now(), summary: result }); }
        catch (failure) { logError("Scheduled search positions was not recorded", databaseErrorLogFields(failure)); }
      }
      return res.status(200).json({ job, status: results.some(({ status }) => status === "failed") ? "completed_with_issues" : "completed", workspaces: results });
    } catch (error) {
      logError("Scheduled search positions error", databaseErrorLogFields(error));
      return res.status(500).json({ error: "Unable to check search positions." });
    }
  };
}

export default createScheduledSearchPositionsHandler();
