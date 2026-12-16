import { timingSafeEqual } from "node:crypto";
import { waitUntil as vercelWaitUntil } from "@vercel/functions";
import { databaseErrorLogFields } from "../_lib/database-error-log.js";
import { listWorkspacesForScheduledImport } from "../_lib/background-job-run-store.js";
import {
  runScheduledMarketplaceImportForWorkspace,
  SCHEDULED_ORDER_IMPORT_JOB_NAME,
} from "../_lib/marketplace-import-runner.js";

function readCronSecret(env) {
  const value = env?.CRON_SECRET;
  return typeof value === "string" ? value.trim() : "";
}

export function isAuthorizedCronRequest(req, env = process.env) {
  const secret = readCronSecret(env);
  if (!secret) {
    return { ok: false, statusCode: 503, error: "Scheduled order import is not configured." };
  }

  const header = req?.headers?.authorization ?? req?.headers?.Authorization ?? "";
  if (typeof header !== "string" || !header) {
    return { ok: false, statusCode: 401, error: "Unauthorized." };
  }

  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const actual = Buffer.from(header, "utf8");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return { ok: false, statusCode: 401, error: "Unauthorized." };
  }

  return { ok: true };
}

function overallCronStatus(workspaces) {
  if (!workspaces.length) return "completed";
  if (workspaces.every((entry) => entry.status === "failed")) return "failed";
  if (workspaces.some((entry) => entry.status === "failed" || entry.status === "completed_with_issues")) {
    return "completed_with_issues";
  }
  return "completed";
}

export function createScheduledOrderImportHandler({
  env = process.env,
  waitUntil = vercelWaitUntil,
  listWorkspaces = listWorkspacesForScheduledImport,
  runWorkspaceImport = runScheduledMarketplaceImportForWorkspace,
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

      const workspaces = await listWorkspaces();
      const results = [];
      for (const workspace of workspaces) {
        const result = await runWorkspaceImport({
          workspaceId: workspace.id,
          signal: req.signal,
          env,
          waitUntil,
          logError,
        });
        results.push(result);
      }

      const status = overallCronStatus(results);
      res.status(status === "failed" ? 500 : 200).json({
        job: SCHEDULED_ORDER_IMPORT_JOB_NAME,
        status,
        workspaces: results,
      });
    } catch (error) {
      logError("Scheduled order import cron error", {
        job: SCHEDULED_ORDER_IMPORT_JOB_NAME,
        ...databaseErrorLogFields(error),
      });
      res.status(500).json({ error: "Unable to run scheduled order import." });
    }
  };
}

export default createScheduledOrderImportHandler();
