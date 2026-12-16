import { databaseErrorLogFields } from "../_lib/database-error-log.js";
import { listWorkspacesForScheduledImport } from "../_lib/background-job-run-store.js";
import { isAuthorizedCronRequest } from "./import-orders.js";
import {
  SCHEDULED_SALES_SYNC_JOB_NAME,
  syncSalesMetricsForWorkspace,
} from "../_lib/sales-sync-service.js";

function parseMode(raw) {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!value || value === "incremental") return { mode: "incremental" };
  if (value === "backfill") return { mode: "backfill" };
  return { error: "mode must be incremental or backfill." };
}

function parseSince(raw) {
  if (raw == null || String(raw).trim() === "") return { since: null };
  const text = String(raw).trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00.000Z` : text;
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) {
    return { error: "since must be a valid YYYY-MM-DD date or ISO timestamp." };
  }
  return { since: new Date(parsed).toISOString() };
}

function overallStatus(workspaces) {
  if (!workspaces.length) return "completed";
  if (workspaces.every((entry) => entry.status === "failed")) return "failed";
  if (workspaces.some((entry) => entry.status === "failed" || entry.status === "completed_with_issues")) {
    return "completed_with_issues";
  }
  return "completed";
}

export function createScheduledSalesSyncHandler({
  env = process.env,
  listWorkspaces = listWorkspacesForScheduledImport,
  syncWorkspace = syncSalesMetricsForWorkspace,
  logError = console.error,
} = {}) {
  return async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      if (req.method !== "GET" && req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        res.status(405).json({ error: "Method not allowed." });
        return;
      }

      const auth = isAuthorizedCronRequest(req, env);
      if (!auth.ok) {
        res.status(auth.statusCode).json({ error: auth.error });
        return;
      }

      const modeResult = parseMode(req.query?.mode);
      if (modeResult.error) {
        res.status(400).json({ error: modeResult.error });
        return;
      }
      const sinceResult = parseSince(req.query?.since);
      if (sinceResult.error) {
        res.status(400).json({ error: sinceResult.error });
        return;
      }

      const workspaces = await listWorkspaces();
      const results = [];
      for (const workspace of workspaces) {
        const result = await syncWorkspace({
          workspaceId: workspace.id,
          mode: modeResult.mode,
          since: sinceResult.since,
          signal: req.signal,
          env,
          logError,
        });
        results.push(result);
      }

      const status = overallStatus(results);
      res.status(status === "failed" ? 500 : 200).json({
        job: SCHEDULED_SALES_SYNC_JOB_NAME,
        status,
        workspaces: results,
      });
    } catch (error) {
      logError("Scheduled sales sync cron error", {
        job: SCHEDULED_SALES_SYNC_JOB_NAME,
        ...databaseErrorLogFields(error),
      });
      res.status(500).json({ error: "Unable to run scheduled sales metrics sync." });
    }
  };
}

export default createScheduledSalesSyncHandler();
