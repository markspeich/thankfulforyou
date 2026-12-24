import { databaseErrorLogFields } from "../_lib/database-error-log.js";
import { listWorkspacesForScheduledImport, recordBackgroundJobRun } from "../_lib/background-job-run-store.js";
import { createListingCatalogService } from "../_lib/listing-catalog-service.js";
import { isAuthorizedCronRequest } from "./import-orders.js";

export const SCHEDULED_LISTINGS_REFRESH_JOB_NAME = "scheduled_listings_refresh";

function overallStatus(statuses) {
  if (statuses.length && statuses.every((status) => status === "failed")) return "failed";
  return statuses.every((status) => status === "completed") ? "completed" : "completed_with_issues";
}

// Reads ShipStation, Etsy, and Amazon into the Listings page's saved results, as its Refresh button does.
export function createScheduledListingsRefreshHandler({
  env = process.env,
  listWorkspaces = listWorkspacesForScheduledImport,
  createService = createListingCatalogService,
  recordRun = recordBackgroundJobRun,
  logError = console.error,
} = {}) {
  async function refreshWorkspace(service, workspaceId) {
    const startedAt = new Date();
    let status = "failed";
    let summary = {};
    try {
      const { rows, sources, endedListings, listingAlerts } = await service.refresh({ workspaceId });
      status = overallStatus(sources.map((source) => (source.error ? "failed" : "completed")));
      summary = { rows: rows.length, errors: Object.fromEntries(sources.filter((source) => source.error).map((source) => [source.source, source.error])), endedListings, listingAlerts };
    } catch (error) {
      logError("Scheduled listings refresh failed", databaseErrorLogFields(error));
    }
    try {
      await recordRun({ jobName: SCHEDULED_LISTINGS_REFRESH_JOB_NAME, workspaceId, status, startedAt, finishedAt: new Date(), summary });
    } catch (error) {
      logError("Scheduled listings refresh was not recorded", databaseErrorLogFields(error));
    }
    return { workspaceId, status, ...summary };
  }

  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET" && req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "Method not allowed." });
    }
    const auth = isAuthorizedCronRequest(req, env);
    if (!auth.ok) return res.status(auth.statusCode).json({ error: auth.error });
    try {
      const service = createService();
      const results = [];
      for (const workspace of await listWorkspaces()) results.push(await refreshWorkspace(service, workspace.id));
      const status = overallStatus(results.map((result) => result.status));
      return res.status(status === "failed" ? 500 : 200).json({ job: SCHEDULED_LISTINGS_REFRESH_JOB_NAME, status, workspaces: results });
    } catch (error) {
      logError("Scheduled listings refresh cron error", databaseErrorLogFields(error));
      return res.status(500).json({ error: "Unable to refresh listings." });
    }
  };
}

export default createScheduledListingsRefreshHandler();
