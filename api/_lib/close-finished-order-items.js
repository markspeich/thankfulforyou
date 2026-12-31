// Closes open order items whose marketplace order has already shipped or was
// cancelled. The hourly sales sync keeps public.sales_orders current from Etsy
// receipts and ShipStation's Amazon orders, so this runs right after it:
//   shipped            -> item status "complete"
//   canceled/refunded  -> item status "skipped"
// A shipped item that is still in an active production batch is completed too,
// and its batch membership is not touched, so it stays in the batch until the
// batch is completed. A canceled or refunded item in a batch stays open.
import { createSupabaseAdminClient } from "./supabase-admin.js";

const CHUNK_SIZE = 200;
const CLOSED_STATUS_BY_SALES_STATUS = {
  shipped: "complete",
  canceled: "skipped",
  refunded: "skipped",
};

const text = (value) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");

function chunks(values, size = CHUNK_SIZE) {
  const result = [];
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size));
  return result;
}

/**
 * Pure planning step: decides which open items close and how.
 * openItems: [{ id, order_number }]
 * salesOrders: [{ order_number, status }]
 * batchedItemIds: Set of item ids that are in a production batch
 */
export function planFinishedOrderItemClosures({ openItems = [], salesOrders = [], batchedItemIds = new Set() } = {}) {
  const salesStatusByOrder = new Map();
  for (const order of salesOrders) {
    const number = text(order?.order_number);
    const status = text(order?.status).toLowerCase();
    if (!number || !CLOSED_STATUS_BY_SALES_STATUS[status]) continue;
    // A cancellation wins over a shipment if both somehow appear.
    if (salesStatusByOrder.get(number) !== "canceled") salesStatusByOrder.set(number, status);
  }

  const closures = { complete: [], skipped: [] };
  const shippedOrders = new Set();
  const canceledOrders = new Set();
  const heldInBatchOrders = new Set();
  for (const item of openItems) {
    const number = text(item?.order_number);
    const salesStatus = salesStatusByOrder.get(number);
    if (!salesStatus) continue;
    const nextStatus = CLOSED_STATUS_BY_SALES_STATUS[salesStatus];
    if (nextStatus !== "complete" && batchedItemIds.has(item.id)) {
      heldInBatchOrders.add(number);
      continue;
    }
    closures[nextStatus].push(item.id);
    (nextStatus === "complete" ? shippedOrders : canceledOrders).add(number);
  }

  return {
    closures,
    shippedOrders: [...shippedOrders].sort(),
    canceledOrders: [...canceledOrders].sort(),
    heldInBatchOrders: [...heldInBatchOrders].sort(),
  };
}

async function loadOpenItems(supabase, workspaceId) {
  const { data, error } = await supabase
    .from("order_items")
    .select("id, order_number")
    .eq("workspace_id", workspaceId)
    .eq("status", "open");
  if (error) throw error;
  return (data || []).filter((row) => text(row.order_number));
}

async function loadSalesOrders(supabase, workspaceId, orderNumbers) {
  const rows = [];
  for (const numbers of chunks(orderNumbers)) {
    const { data, error } = await supabase
      .from("sales_orders")
      .select("order_number, status")
      .eq("workspace_id", workspaceId)
      .in("order_number", numbers)
      .in("status", Object.keys(CLOSED_STATUS_BY_SALES_STATUS));
    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}

async function loadBatchedItemIds(supabase, workspaceId, itemIds) {
  const ids = new Set();
  for (const chunk of chunks(itemIds)) {
    const { data, error } = await supabase
      .from("batch_items")
      .select("order_item_id")
      .eq("workspace_id", workspaceId)
      .eq("status", "active")
      .in("order_item_id", chunk);
    if (error) throw error;
    (data || []).forEach((row) => ids.add(row.order_item_id));
  }
  return ids;
}

/**
 * Returns { checkedOrders, closedItems, shippedOrders, canceledOrders, heldInBatchOrders }.
 * With dryRun, nothing is written.
 */
export async function closeFinishedOrderItems({ workspaceId, supabase, now = () => new Date(), dryRun = false } = {}) {
  supabase ??= createSupabaseAdminClient();
  const openItems = await loadOpenItems(supabase, workspaceId);
  const orderNumbers = [...new Set(openItems.map((row) => text(row.order_number)))];
  const empty = { checkedOrders: orderNumbers.length, closedItems: 0, shippedOrders: [], canceledOrders: [], heldInBatchOrders: [] };
  if (!orderNumbers.length) return empty;

  const salesOrders = await loadSalesOrders(supabase, workspaceId, orderNumbers);
  if (!salesOrders.length) return empty;

  const finishedNumbers = new Set(salesOrders.map((row) => text(row.order_number)));
  const candidateIds = openItems.filter((row) => finishedNumbers.has(text(row.order_number))).map((row) => row.id);
  const batchedItemIds = await loadBatchedItemIds(supabase, workspaceId, candidateIds);
  const plan = planFinishedOrderItemClosures({ openItems, salesOrders, batchedItemIds });

  let closedItems = 0;
  const savedAt = now().toISOString();
  for (const [status, ids] of Object.entries(plan.closures)) {
    for (const chunk of chunks(ids)) {
      if (dryRun) {
        closedItems += chunk.length;
        continue;
      }
      // Only rows still open are touched, so an operator's change made in the
      // meantime wins.
      const { data, error } = await supabase
        .from("order_items")
        .update({ status, updated_at: savedAt, updated_by: null })
        .eq("workspace_id", workspaceId)
        .eq("status", "open")
        .in("id", chunk)
        .select("id");
      if (error) throw error;
      closedItems += (data || []).length;
    }
  }

  return {
    checkedOrders: orderNumbers.length,
    closedItems,
    shippedOrders: plan.shippedOrders,
    canceledOrders: plan.canceledOrders,
    heldInBatchOrders: plan.heldInBatchOrders,
  };
}
