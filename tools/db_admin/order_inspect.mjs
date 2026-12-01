// Read-only production order inspection. Runs one fixed SELECT for a single order number and prints JSON.
// Usage: npm run db:prod:order:inspect -- --order-number=4256235085
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCommand } from "../supabase_env.mjs";

const PRODUCTION_PROJECT_REF = "oezjskcygvfyezvoulzw";
// Etsy receipt ids are digits; Amazon order ids are 3-7-7 digit groups.
const ORDER_NUMBER_PATTERN = /^(?:\d{4,20}|\d{3}-\d{7}-\d{7})$/;

export function parseArgs(argv) {
  const args = { orderNumber: "" };
  for (const arg of argv) {
    if (arg.startsWith("--order-number=")) args.orderNumber = arg.slice("--order-number=".length).trim();
    else throw new Error(`Unsupported argument: ${arg}`);
  }
  if (!ORDER_NUMBER_PATTERN.test(args.orderNumber)) {
    throw new Error("--order-number must be an Etsy receipt id or an Amazon order id.");
  }
  return args;
}

// The order number is validated against ORDER_NUMBER_PATTERN, so it cannot carry SQL.
export function buildInspectQuery(orderNumber) {
  if (!ORDER_NUMBER_PATTERN.test(orderNumber)) throw new Error("Invalid order number.");
  return `select json_build_object(
  'order_items', coalesce((select json_agg(json_build_object(
    'id', item.id, 'workspace_id', item.workspace_id, 'status', item.status,
    'listing_id', item.listing_id, 'transaction_id', item.transaction_id,
    'created_at', item.created_at, 'updated_at', item.updated_at,
    'source_json', item.source_json,
    'etsy_import_diagnostics', item.etsy_import_diagnostics,
    'design', (select json_build_object(
      'id', design.id, 'design_text', design.design_text, 'preset_id', design.preset_id,
      'lines', (select json_agg(json_build_object('line_index', line.line_index, 'text', line.text, 'font_id', line.font_id) order by line.line_index)
                from public.design_lines line where line.design_id = design.id))
      from public.designs design where design.order_item_id = item.id)
  ) order by item.id) from public.order_items item where item.order_number = '${orderNumber}'), '[]'::json),
  'font_aliases', coalesce((select json_agg(json_build_object('alias_name', alias.alias_name, 'normalized_alias', alias.normalized_alias, 'font_id', alias.font_id) order by alias.normalized_alias)
    from public.font_aliases alias
    where alias.workspace_id in (select workspace_id from public.order_items where order_number = '${orderNumber}')), '[]'::json),
  'etsy_import_attempts', coalesce((select json_agg(row_to_json(attempt) order by attempt.attempted_at desc)
    from public.etsy_import_attempts attempt where attempt.order_number = '${orderNumber}'), '[]'::json)
) as result;`;
}

function runQuery(args) {
  // Pass the SQL through a file: multi-line SQL arguments do not survive the Windows shell.
  const dir = mkdtempSync(join(tmpdir(), "order-inspect-"));
  const sqlPath = join(dir, "query.sql");
  writeFileSync(sqlPath, buildInspectQuery(args.orderNumber));
  let result;
  try {
    result = spawnCommand("npx", ["supabase", "db", "query", "--remote", "--read-only", "--output-format", "json", "--file", sqlPath], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    throw new Error("Order inspection query failed.");
  }
  process.stdout.write(result.stdout || "[]\n");
}

export async function run(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const link = spawnCommand("npx", ["supabase", "link", "--project-ref", PRODUCTION_PROJECT_REF], { encoding: "utf8" });
  if (link.status !== 0) {
    process.stderr.write(link.stderr || link.stdout);
    throw new Error(`Unable to link Supabase CLI to production project ${PRODUCTION_PROJECT_REF}.`);
  }
  runQuery(args);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  run().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
}
