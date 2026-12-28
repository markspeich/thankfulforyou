import { addDays } from "./amazon-ads-report.js";
import { amazonOrderDay } from "./sales-normalizer.js";
import { createSupabaseAdminClient } from "./supabase-admin.js";

const PAGE_SIZE = 1000;

function check({ data, error }) { if (error) throw error; return data; }

export function createSalesByListingStore({ supabase = createSupabaseAdminClient() } = {}) {
  return {
    /** Amazon orders that count as sales, like on the Dashboard: not canceled or refunded. */
    async listOrders({ workspaceId, from, to }) {
      const orders = [];
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const rows = check(await supabase.from("sales_orders")
          .select("id, order_date, subtotal_cents, unit_count, sales_order_items(sku, title, quantity, line_total_cents)")
          .eq("workspace_id", workspaceId).eq("marketplace", "amazon").in("status", ["paid", "shipped"])
          .gte("order_date", `${from}T00:00:00Z`).lt("order_date", `${addDays(to, 1)}T00:00:00Z`)
          .order("order_date").order("id").range(offset, offset + PAGE_SIZE - 1));
        for (const row of rows) {
          orders.push({
            day: amazonOrderDay(row.order_date), subtotalCents: row.subtotal_cents, unitCount: row.unit_count,
            items: row.sales_order_items.map((item) => ({ sku: item.sku?.trim() || null, title: item.title, quantity: item.quantity, lineTotalCents: item.line_total_cents })),
          });
        }
        if (rows.length < PAGE_SIZE) return orders;
      }
    },
    async getListings({ workspaceId }) {
      const row = check(await supabase.from("listing_catalog_snapshots").select("items, fetched_at").eq("workspace_id", workspaceId).eq("source", "amazon").maybeSingle());
      return { amazonListings: row?.items || [], listingsReadAt: row?.fetched_at || null };
    },
    async getSyncTime({ workspaceId }) {
      return check(await supabase.from("sales_sync_state").select("amazon_last_synced_at").eq("workspace_id", workspaceId).maybeSingle())?.amazon_last_synced_at || null;
    },
  };
}
