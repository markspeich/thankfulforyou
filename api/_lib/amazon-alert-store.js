import { createSupabaseAdminClient } from "./supabase-admin.js";

const PAGE_SIZE = 1000;
const KEYS_PER_REQUEST = 50;

function check({ data, error }) { if (error) throw error; return data; }
const chunks = (values) => Array.from({ length: Math.ceil(values.length / KEYS_PER_REQUEST) }, (_, index) => values.slice(index * KEYS_PER_REQUEST, (index + 1) * KEYS_PER_REQUEST));

export function createAmazonAlertStore({ supabase = createSupabaseAdminClient(), now = () => new Date().toISOString() } = {}) {
  async function readAll(query) {
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const page = check(await query().range(from, from + PAGE_SIZE - 1)) || [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  }
  return {
    async listAlerts({ workspaceId }) {
      const rows = await readAll(() => supabase.from("workspace_alerts").select("alert_key, kind, subject, title, message, details, created_at, dismissed_at").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).order("alert_key"));
      return rows.map((row) => ({ key: row.alert_key, kind: row.kind, subject: row.subject, title: row.title, message: row.message, details: row.details || {}, createdAt: row.created_at, dismissedAt: row.dismissed_at }));
    },
    // An alert that is already open keeps its time and stays dismissed if it was.
    async addAlerts({ workspaceId, alerts }) {
      check(await supabase.from("workspace_alerts").upsert(alerts.map((alert) => ({ workspace_id: workspaceId, alert_key: alert.key, kind: alert.kind, subject: alert.subject, title: alert.title, message: alert.message, details: alert.details, created_at: now() })), { onConflict: "workspace_id,alert_key", ignoreDuplicates: true }));
    },
    async removeAlerts({ workspaceId, keys }) {
      for (const batch of chunks(keys)) check(await supabase.from("workspace_alerts").delete().eq("workspace_id", workspaceId).in("alert_key", batch));
    },
    async dismissAlerts({ workspaceId, userId, keys }) {
      for (const batch of chunks(keys)) check(await supabase.from("workspace_alerts").update({ dismissed_at: now(), dismissed_by: userId }).eq("workspace_id", workspaceId).in("alert_key", batch).is("dismissed_at", null));
    },
    async listSettings({ workspaceId }) {
      const rows = await readAll(() => supabase.from("product_customization_settings").select("product_key, needs_customization").eq("workspace_id", workspaceId).order("product_key"));
      return new Map(rows.map((row) => [row.product_key, row.needs_customization]));
    },
    async saveSetting({ workspaceId, userId, key, needsCustomization }) {
      check(await supabase.from("product_customization_settings").upsert({ workspace_id: workspaceId, product_key: key, needs_customization: needsCustomization, updated_by: userId, updated_at: now() }, { onConflict: "workspace_id,product_key" }));
    },
    async deleteSettings({ workspaceId, keys }) {
      check(await supabase.from("product_customization_settings").delete().eq("workspace_id", workspaceId).in("product_key", keys));
    },
    // Open Amazon order items with nothing to put on the product: no design text and no keychain name.
    async listAmazonItemsWithoutText({ workspaceId }) {
      const rows = await readAll(() => supabase.from("order_items")
        .select("id, order_number, listing_id, keychain_name, sku:source_json->>sku, title:source_json->>listingTitle, designs(design_text)")
        .eq("workspace_id", workspaceId).eq("status", "open").eq("source_json->>marketplace", "amazon").order("id"));
      return rows.filter((row) => !row.keychain_name?.trim() && ![row.designs].flat().some((design) => design?.design_text?.trim()))
        .map((row) => ({ id: row.id, orderNumber: row.order_number, listingId: row.listing_id, sku: row.sku || "", title: row.title || "" }));
    },
  };
}
