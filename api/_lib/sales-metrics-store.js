import { createSupabaseAdminClient } from "./supabase-admin.js";
import { resolveProductionMethod } from "../../src/production-method.js";

const SALES_SYNC_LEASE_MS = 10 * 60 * 1000;
const UPSERT_CHUNK_SIZE = 200;
const STALE_LINE_ORDER_GROUP = 50;

function requireString(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${name} is required.`);
  }
  return value.trim();
}

function normalizeDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError("Valid date is required.");
  }
  return date;
}

export async function getSalesSyncState({ workspaceId, supabase } = {}) {
  const client = supabase ?? createSupabaseAdminClient();
  const { data, error } = await client
    .from("sales_sync_state")
    .select("workspace_id, etsy_last_synced_at, amazon_last_synced_at, backfill_completed_through, sync_lock_until, updated_at")
    .eq("workspace_id", requireString(workspaceId, "workspaceId"))
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    workspaceId: data.workspace_id,
    etsyLastSyncedAt: data.etsy_last_synced_at,
    amazonLastSyncedAt: data.amazon_last_synced_at,
    backfillCompletedThrough: data.backfill_completed_through,
    syncLockUntil: data.sync_lock_until,
    updatedAt: data.updated_at,
  };
}

export async function acquireSalesSyncLock({ workspaceId, lockToken, now = new Date(), supabase } = {}) {
  const wsId = requireString(workspaceId, "workspaceId");
  const token = requireString(lockToken, "lockToken");
  const current = normalizeDate(now);
  const currentIso = current.toISOString();
  const lockUntil = new Date(current.getTime() + SALES_SYNC_LEASE_MS).toISOString();
  const client = supabase ?? createSupabaseAdminClient();

  const { error: upsertError } = await client
    .from("sales_sync_state")
    .upsert({ workspace_id: wsId }, { onConflict: "workspace_id", ignoreDuplicates: true });
  if (upsertError) throw upsertError;

  const { data, error } = await client
    .from("sales_sync_state")
    .update({
      sync_lock_token: token,
      sync_lock_until: lockUntil,
      updated_at: currentIso,
    })
    .eq("workspace_id", wsId)
    .or(`sync_lock_until.is.null,sync_lock_until.lte.${currentIso}`)
    .select("workspace_id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function renewSalesSyncLock({ workspaceId, lockToken, now = new Date(), supabase } = {}) {
  const wsId = requireString(workspaceId, "workspaceId");
  const token = requireString(lockToken, "lockToken");
  const current = normalizeDate(now);
  const currentIso = current.toISOString();
  const lockUntil = new Date(current.getTime() + SALES_SYNC_LEASE_MS).toISOString();
  const client = supabase ?? createSupabaseAdminClient();

  const { data, error } = await client
    .from("sales_sync_state")
    .update({
      sync_lock_until: lockUntil,
      updated_at: currentIso,
    })
    .eq("workspace_id", wsId)
    .eq("sync_lock_token", token)
    .select("workspace_id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function releaseSalesSyncLock({ workspaceId, lockToken, supabase } = {}) {
  const wsId = requireString(workspaceId, "workspaceId");
  const token = requireString(lockToken, "lockToken");
  const client = supabase ?? createSupabaseAdminClient();

  const { data, error } = await client
    .from("sales_sync_state")
    .update({
      sync_lock_until: null,
      sync_lock_token: null,
      updated_at: new Date().toISOString(),
    })
    .eq("workspace_id", wsId)
    .eq("sync_lock_token", token)
    .select("workspace_id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function updateSalesSyncCursors({
  workspaceId,
  etsyLastSyncedAt,
  amazonLastSyncedAt,
  backfillCompletedThrough,
  supabase,
} = {}) {
  const wsId = requireString(workspaceId, "workspaceId");
  const patch = { updated_at: new Date().toISOString() };
  if (etsyLastSyncedAt !== undefined) patch.etsy_last_synced_at = etsyLastSyncedAt;
  if (amazonLastSyncedAt !== undefined) patch.amazon_last_synced_at = amazonLastSyncedAt;
  if (backfillCompletedThrough !== undefined) patch.backfill_completed_through = backfillCompletedThrough;

  const client = supabase ?? createSupabaseAdminClient();
  const { error } = await client
    .from("sales_sync_state")
    .update(patch)
    .eq("workspace_id", wsId);
  if (error) throw error;
}

export async function loadProductionMethodResolver({ workspaceId, supabase } = {}) {
  const wsId = requireString(workspaceId, "workspaceId");
  const client = supabase ?? createSupabaseAdminClient();

  const [{ data: listingRows, error: listingError }, { data: orderRows, error: orderError }] = await Promise.all([
    client
      .from("listing_production_methods")
      .select("listing_key, production_method")
      .eq("workspace_id", wsId),
    client
      .from("order_items")
      .select("order_number, listing_id, production_tags")
      .eq("workspace_id", wsId)
      .not("production_tags", "is", null),
  ]);
  if (listingError) throw listingError;
  if (orderError) throw orderError;

  const methodByListingKey = new Map();
  for (const row of listingRows || []) {
    if (row?.listing_key && (row.production_method === "acrylic" || row.production_method === "printed")) {
      methodByListingKey.set(String(row.listing_key).trim(), row.production_method);
    }
  }

  const tagsByOrderNumber = new Map();
  for (const row of orderRows || []) {
    const orderNumber = typeof row?.order_number === "string" ? row.order_number.trim() : "";
    if (!orderNumber || !Array.isArray(row?.production_tags) || !row.production_tags.length) continue;
    const set = tagsByOrderNumber.get(orderNumber) || new Set();
    for (const tag of row.production_tags) set.add(tag);
    tagsByOrderNumber.set(orderNumber, set);
  }

  return ({ orderNumber = "", listingKey = null, listingId = null, sku = null } = {}) => {
    const cleanOrder = typeof orderNumber === "string" ? orderNumber.trim() : "";
    const tags = cleanOrder && tagsByOrderNumber.has(cleanOrder)
      ? [...tagsByOrderNumber.get(cleanOrder)]
      : null;

    const candidates = [
      listingKey,
      sku ? `sku:${String(sku).trim()}` : null,
      listingId ? `listing:${String(listingId).trim()}` : null,
    ].filter(Boolean);

    let listingMethod = null;
    for (const key of candidates) {
      if (methodByListingKey.has(key)) {
        listingMethod = methodByListingKey.get(key);
        break;
      }
    }

    const resolved = resolveProductionMethod({
      productionTags: tags,
      listingMethod,
    });
    return resolved?.method === "acrylic" || resolved?.method === "printed"
      ? resolved.method
      : null;
  };
}

export async function upsertSalesOrders({ workspaceId, orders = [], now = new Date(), supabase } = {}) {
  const wsId = requireString(workspaceId, "workspaceId");
  if (!Array.isArray(orders) || !orders.length) {
    return { ordersUpserted: 0, itemsUpserted: 0 };
  }

  const client = supabase ?? createSupabaseAdminClient();
  const syncedAt = normalizeDate(now).toISOString();

  // Deduplicate incoming orders by marketplace + externalOrderId (latest wins).
  const dedupedByKey = new Map();
  for (const order of orders) {
    if (!order?.marketplace || !order?.externalOrderId) continue;
    dedupedByKey.set(`${order.marketplace}:${order.externalOrderId}`, order);
  }
  const uniqueOrders = [...dedupedByKey.values()];

  let ordersUpserted = 0;
  let itemsUpserted = 0;

  for (let start = 0; start < uniqueOrders.length; start += UPSERT_CHUNK_SIZE) {
    const chunk = uniqueOrders.slice(start, start + UPSERT_CHUNK_SIZE);
    const orderRows = chunk.map((order) => ({
      workspace_id: wsId,
      marketplace: order.marketplace,
      external_order_id: order.externalOrderId,
      order_number: order.orderNumber,
      order_date: order.orderDate,
      status: order.status,
      currency: order.currency || "USD",
      subtotal_cents: order.subtotalCents,
      shipping_cents: order.shippingCents,
      discount_cents: order.discountCents,
      tax_cents: order.taxCents,
      grand_total_cents: order.grandTotalCents,
      refunded_cents: order.refundedCents,
      item_count: order.itemCount,
      unit_count: order.unitCount,
      synced_at: syncedAt,
      updated_at: syncedAt,
    }));

    const { data: savedOrders, error: orderError } = await client
      .from("sales_orders")
      .upsert(orderRows, { onConflict: "workspace_id,marketplace,external_order_id" })
      .select("id, marketplace, external_order_id");
    if (orderError) throw orderError;

    const idByKey = new Map(
      (savedOrders || []).map((row) => [`${row.marketplace}:${row.external_order_id}`, row.id]),
    );
    ordersUpserted += savedOrders?.length || 0;

    const itemRows = [];
    for (const order of chunk) {
      const salesOrderId = idByKey.get(`${order.marketplace}:${order.externalOrderId}`);
      if (!salesOrderId || !Array.isArray(order.items)) continue;
      const seenLineIds = new Set();
      for (const item of order.items) {
        if (!item?.externalLineId || seenLineIds.has(item.externalLineId)) continue;
        seenLineIds.add(item.externalLineId);
        itemRows.push({
          sales_order_id: salesOrderId,
          workspace_id: wsId,
          marketplace: order.marketplace,
          external_line_id: item.externalLineId,
          listing_id: item.listingId ?? null,
          sku: item.sku ?? null,
          listing_key: item.listingKey ?? null,
          title: item.title || "",
          production_method: item.productionMethod ?? null,
          quantity: item.quantity,
          unit_price_cents: item.unitPriceCents,
          line_total_cents: item.lineTotalCents,
          updated_at: syncedAt,
        });
      }
    }

    for (let itemStart = 0; itemStart < itemRows.length; itemStart += UPSERT_CHUNK_SIZE) {
      const itemChunk = itemRows.slice(itemStart, itemStart + UPSERT_CHUNK_SIZE);
      const { error: itemsError } = await client
        .from("sales_order_items")
        .upsert(itemChunk, { onConflict: "sales_order_id,external_line_id" });
      if (itemsError) throw itemsError;
      itemsUpserted += itemChunk.length;
    }

    // A marketplace can re-key an order's lines (ShipStation issues a new
    // orderItemId whenever a shipment is edited), so lines no longer in the
    // order are removed instead of being counted twice.
    const currentLineIds = new Map();
    for (const row of itemRows) {
      if (!currentLineIds.has(row.sales_order_id)) currentLineIds.set(row.sales_order_id, new Set());
      currentLineIds.get(row.sales_order_id).add(row.external_line_id);
    }
    const orderIds = [...currentLineIds.keys()];
    // Small groups keep each read well under the API's row limit.
    for (let orderStart = 0; orderStart < orderIds.length; orderStart += STALE_LINE_ORDER_GROUP) {
      const { data: existingLines, error: existingError } = await client
        .from("sales_order_items")
        .select("id, sales_order_id, external_line_id")
        .in("sales_order_id", orderIds.slice(orderStart, orderStart + STALE_LINE_ORDER_GROUP));
      if (existingError) throw existingError;
      const staleIds = (existingLines || [])
        .filter((line) => !currentLineIds.get(line.sales_order_id)?.has(line.external_line_id))
        .map((line) => line.id);
      for (let staleStart = 0; staleStart < staleIds.length; staleStart += UPSERT_CHUNK_SIZE) {
        const { error: deleteError } = await client
          .from("sales_order_items")
          .delete()
          .in("id", staleIds.slice(staleStart, staleStart + UPSERT_CHUNK_SIZE));
        if (deleteError) throw deleteError;
      }
    }
  }

  return { ordersUpserted, itemsUpserted };
}
