import { pathToFileURL } from "node:url";
import { listWorkspacesForScheduledImport } from "../api/_lib/background-job-run-store.js";
import {
  DEFAULT_BACKFILL_SINCE,
  syncSalesMetricsForWorkspace,
} from "../api/_lib/sales-sync-service.js";

function parseArgs(argv) {
  let since = DEFAULT_BACKFILL_SINCE;
  for (const arg of argv) {
    if (arg.startsWith("--since=")) {
      const raw = arg.slice("--since=".length).trim();
      since = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw;
    }
  }
  return { since };
}

async function main() {
  const { since } = parseArgs(process.argv.slice(2));
  const workspaces = await listWorkspacesForScheduledImport();
  const results = [];
  for (const workspace of workspaces) {
    const result = await syncSalesMetricsForWorkspace({
      workspaceId: workspace.id,
      mode: "backfill",
      since,
    });
    results.push(result);
  }
  console.log(JSON.stringify({ since, workspaces: results }, null, 2));
  if (results.some((entry) => entry.status === "failed")) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
