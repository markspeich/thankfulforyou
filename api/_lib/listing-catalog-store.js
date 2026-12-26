import { createSupabaseAdminClient } from "./supabase-admin.js";
import { currentEtsySkus } from "./listing-catalog.js";

const PAGE_SIZE = 1000;
const MAX_SKU_PAGES = 50;

function check({ data, error }) { if (error) throw error; return data; }

export function createListingCatalogStore({ supabase = createSupabaseAdminClient(), now = () => new Date().toISOString() } = {}) {
  return {
    async getSnapshots({ workspaceId }) {
      const rows = check(await supabase.from("listing_catalog_snapshots").select("source, items, total_available, fetched_at, last_attempt_at, last_error").eq("workspace_id", workspaceId));
      return Object.fromEntries((rows || []).map((row) => [row.source, { items: row.items || [], totalAvailable: row.total_available, fetchedAt: row.fetched_at, lastAttemptAt: row.last_attempt_at, error: row.last_error }]));
    },
    async saveSnapshot({ workspaceId, source, items, totalAvailable = null }) {
      const time = now();
      check(await supabase.from("listing_catalog_snapshots").upsert({ workspace_id: workspaceId, source, items, total_available: totalAvailable, fetched_at: time, last_attempt_at: time, last_error: null }, { onConflict: "workspace_id,source" }));
    },
    // Keeps the last good items so one unavailable service does not empty the page.
    async saveFailure({ workspaceId, source, message }) {
      check(await supabase.from("listing_catalog_snapshots").upsert({ workspace_id: workspaceId, source, last_attempt_at: now(), last_error: message }, { onConflict: "workspace_id,source" }));
    },
    async listMatches({ workspaceId }) {
      const rows = check(await supabase.from("listing_marketplace_matches").select("amazon_sku, etsy_listing_id").eq("workspace_id", workspaceId).limit(PAGE_SIZE));
      return (rows || []).map((row) => ({ amazonSku: row.amazon_sku, etsyListingId: row.etsy_listing_id }));
    },
    async saveMatch({ workspaceId, userId = null, amazonSku, etsyListingId }) {
      check(await supabase.from("listing_marketplace_matches").upsert({ workspace_id: workspaceId, amazon_sku: amazonSku, etsy_listing_id: etsyListingId, updated_by: userId, updated_at: now() }, { onConflict: "workspace_id,amazon_sku" }));
    },
    async deleteMatch({ workspaceId, amazonSku }) {
      check(await supabase.from("listing_marketplace_matches").delete().eq("workspace_id", workspaceId).eq("amazon_sku", amazonSku));
    },
    async listDrafts({ workspaceId }) {
      const [drafts, submissions] = await Promise.all([
        supabase.from("listing_drafts").select("id, etsy_listing_id, title, source_title").eq("workspace_id", workspaceId).order("updated_at", { ascending: true }),
        supabase.from("listing_amazon_production_attempts").select("draft_id, sku").eq("workspace_id", workspaceId).eq("action", "submit").in("status", ["accepted", "unknown"]),
      ]).then((results) => results.map(check));
      // A color group has one SKU per color, plus its main entry.
      const submittedSkus = new Map();
      for (const row of submissions || []) submittedSkus.set(row.draft_id, [...new Set([...(submittedSkus.get(row.draft_id) || []), row.sku])]);
      return (drafts || []).map((row) => ({ id: row.id, etsyListingId: row.etsy_listing_id, title: row.source_title || row.title || "", amazonSkus: submittedSkus.get(row.id) || [], submitted: submittedSkus.has(row.id) }));
    },
    // The SKUs a draft's Etsy listing has now, or null when Etsy has not been asked yet.
    async getEtsySkus({ workspaceId, draft }) {
      const row = check(await supabase.from("listing_catalog_snapshots").select("items, fetched_at").eq("workspace_id", workspaceId).eq("source", "etsy").maybeSingle());
      return currentEtsySkus({ draft, items: row?.items || [], fetchedAt: row?.fetched_at || null });
    },
    // Units on Etsy orders since a date, by listing ID. Canceled and refunded orders do not count.
    async listEtsyUnitsSold({ workspaceId, since }) {
      const units = new Map();
      for (let page = 0; page < MAX_SKU_PAGES; page += 1) {
        const rows = check(await supabase.from("sales_order_items").select("listing_id, quantity, sales_orders!inner(order_date, status)").eq("workspace_id", workspaceId).eq("marketplace", "etsy").not("listing_id", "is", null).gte("sales_orders.order_date", since).in("sales_orders.status", ["paid", "shipped"]).order("id").range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1));
        for (const row of rows || []) units.set(row.listing_id, (units.get(row.listing_id) || 0) + row.quantity);
        if ((rows || []).length < PAGE_SIZE) break;
      }
      return units;
    },
    // SKUs seen on past Etsy orders, for listings Etsy returns without a SKU.
    async listOrderedEtsySkus({ workspaceId }) {
      const skus = new Map();
      for (let page = 0; page < MAX_SKU_PAGES; page += 1) {
        const rows = check(await supabase.from("sales_order_items").select("listing_id, sku").eq("workspace_id", workspaceId).eq("marketplace", "etsy").not("sku", "is", null).not("listing_id", "is", null).order("id").range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1));
        for (const row of rows || []) if (row.sku.trim()) skus.set(row.listing_id, (skus.get(row.listing_id) || new Set()).add(row.sku.trim()));
        if ((rows || []).length < PAGE_SIZE) break;
      }
      return skus;
    },
  };
}
