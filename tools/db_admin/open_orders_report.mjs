// Read-only production report: every open order item, with its sales-ledger
// status, production tags and batch membership, plus the latest sales sync run.
// Usage: npm run db:prod:orders:open-report
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCommand } from "../supabase_env.mjs";

const PRODUCTION_PROJECT_REF = "oezjskcygvfyezvoulzw";

export const OPEN_ORDERS_REPORT_SQL = `select json_build_object(
  'open_items', coalesce((select json_agg(json_build_object(
    'order_number', item.order_number,
    'marketplace', item.source_json ->> 'marketplace',
    'quantity', item.quantity,
    'order_date', item.order_date,
    'created_at', item.created_at,
    'production_tags', item.production_tags,
    'production_tags_checked_at', item.production_tags_checked_at,
    'sales_status', (select string_agg(sales.marketplace || ':' || sales.status || '@' || sales.synced_at, ',') from public.sales_orders sales
                     where sales.workspace_id = item.workspace_id and sales.order_number = item.order_number),
    'active_batch', exists (select 1 from public.batch_items member where member.order_item_id = item.id and member.status = 'active')
  ) order by item.order_number) from public.order_items item where item.status = 'open'), '[]'::json),
  'latest_sales_sync', (select json_build_object('status', run.status, 'started_at', run.started_at, 'summary', run.summary_json)
    from public.background_job_runs run where run.job_name = 'scheduled_sales_metrics_sync' order by run.started_at desc limit 1)
) as result;`;

export function run() {
  const link = spawnCommand("npx", ["supabase", "link", "--project-ref", PRODUCTION_PROJECT_REF], { encoding: "utf8" });
  if (link.status !== 0) {
    process.stderr.write(link.stderr || link.stdout);
    throw new Error(`Unable to link Supabase CLI to production project ${PRODUCTION_PROJECT_REF}.`);
  }
  // Multi-line SQL arguments do not survive the Windows shell, so pass a file.
  const dir = mkdtempSync(join(tmpdir(), "open-orders-"));
  const sqlPath = join(dir, "query.sql");
  writeFileSync(sqlPath, OPEN_ORDERS_REPORT_SQL);
  let result;
  try {
    result = spawnCommand("npx", ["supabase", "db", "query", "--remote", "--read-only", "--output-format", "json", "--file", sqlPath], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    throw new Error("Open orders report query failed.");
  }
  process.stdout.write(result.stdout || "[]\n");
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  try { run(); } catch (error) { console.error(error instanceof Error ? error.message : error); process.exit(1); }
}
