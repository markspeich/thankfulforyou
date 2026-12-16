import { resolveProductionBatchAuth } from "./_lib/production-batch-auth.js";
import { databaseErrorLogFields } from "./_lib/database-error-log.js";
import {
  DEFAULT_DASHBOARD_TIMEZONE,
  loadDashboardMetrics,
  VALID_DASHBOARD_CHANNELS,
  VALID_DASHBOARD_RANGES,
} from "./_lib/dashboard-metrics.js";

function normalizeQueryString(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function createDashboardMetricsHandler({
  resolveAuth = resolveProductionBatchAuth,
  loadMetrics = loadDashboardMetrics,
  logError = console.error,
} = {}) {
  return async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        res.status(405).json({ error: "Method not allowed." });
        return;
      }

      const auth = await resolveAuth(req);
      const rawRange = normalizeQueryString(req.query?.range);
      const range = rawRange || "30d";
      if (!VALID_DASHBOARD_RANGES.has(range)) {
        res.status(400).json({ error: "range must be today, 7d, 30d, mtd, or ytd." });
        return;
      }

      const rawChannel = normalizeQueryString(req.query?.channel);
      const channel = rawChannel || "all";
      if (!VALID_DASHBOARD_CHANNELS.has(channel)) {
        res.status(400).json({ error: "channel must be all, etsy, or amazon." });
        return;
      }

      const payload = await loadMetrics({
        workspaceId: auth.workspaceId,
        range,
        channel,
        timeZone: DEFAULT_DASHBOARD_TIMEZONE,
      });
      res.status(200).json(payload);
    } catch (error) {
      if (error?.statusCode && error?.expose) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      logError("Dashboard metrics API error", {
        ...databaseErrorLogFields(error),
      });
      res.status(500).json({ error: "Unable to load dashboard metrics." });
    }
  };
}

export default createDashboardMetricsHandler();
