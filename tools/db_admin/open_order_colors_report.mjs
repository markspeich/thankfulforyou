// Read-only production report: every open Etsy order item that has a color option,
// comparing the options the buyer chose with the colors the app saved.
// Usage: npm run db:prod:orders:color-report
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCommand } from "../supabase_env.mjs";

const PRODUCTION_PROJECT_REF = "oezjskcygvfyezvoulzw";

export const OPEN_ORDER_COLORS_SQL = `select coalesce(json_agg(json_build_object(
  'order_number', item.order_number,
  'item_id', item.id,
  'listing_id', item.listing_id,
  'design_text', (select string_agg(design.design_text, ' | ') from public.designs design where design.order_item_id = item.id),
  'saved_color', item.imported_color,
  'saved_text_color', item.text_color,
  'color_options', options.color_options,
  'active_batch', exists (select 1 from public.batch_items member where member.order_item_id = item.id and member.status = 'active')
) order by item.order_number, item.id), '[]'::json) as result
from public.order_items item
cross join lateral (
  select json_object_agg(variation ->> 'name', variation ->> 'value') as color_options
  from jsonb_array_elements(case when jsonb_typeof(item.etsy_import_diagnostics -> 'variations') = 'array'
    then item.etsy_import_diagnostics -> 'variations' else '[]'::jsonb end) variation
  where variation ->> 'name' ~* 'colou?r|pattern'
) options
where item.status = 'open' and options.color_options is not null;`;

export function run() {
  const link = spawnCommand("npx", ["supabase", "link", "--project-ref", PRODUCTION_PROJECT_REF], { encoding: "utf8" });
  if (link.status !== 0) {
    process.stderr.write(link.stderr || link.stdout);
    throw new Error(`Unable to link Supabase CLI to production project ${PRODUCTION_PROJECT_REF}.`);
  }
  // Multi-line SQL arguments do not survive the Windows shell, so pass a file.
  const dir = mkdtempSync(join(tmpdir(), "open-order-colors-"));
  const sqlPath = join(dir, "query.sql");
  writeFileSync(sqlPath, OPEN_ORDER_COLORS_SQL);
  let result;
  try {
    result = spawnCommand("npx", ["supabase", "db", "query", "--remote", "--read-only", "--output-format", "json", "--file", sqlPath], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    throw new Error("Open order colors query failed.");
  }
  process.stdout.write(result.stdout || "[]\n");
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  try { run(); } catch (error) { console.error(error instanceof Error ? error.message : error); process.exit(1); }
}
