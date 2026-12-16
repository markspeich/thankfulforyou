// Auto Batch: adds the open items of the checked orders that are not in the
// acrylic or the 3D printed batch to the batch for its production method. Items whose
// production method is unknown (no ShipStation tag and no saved listing
// method) are skipped. See docs/requirements.md, "Auto Batch".
import { createSupabaseAdminClient } from "./supabase-admin.js";
import { listingKeyFor, resolveProductionMethod } from "../../src/production-method.js";
import { listListingProductionMethods } from "./listing-production-methods.js";
import { addOrderItemsToProductionBatch } from "./orders-store.js";

const PAGE_SIZE = 1000;
const MAX_LISTED_ORDERS = 25;

function orderLabel(item) {
  const number = typeof item.orderNumber === "string" ? item.orderNumber.trim() : "";
  return number || `item ${item.id}`;
}

function sortedUnique(values) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/**
 * Pure planning step, so it can be tested without a database.
 * items: [{ id, orderNumber, productionTags, listingKey }] (open items only)
 * listingMethods: Map of listingKey -> "acrylic" | "printed"
 * inBatchItemIds: Set of item ids already active in either target batch
 * batchIds: { acrylic, printed } ("" when that batch is not available)
 */
export function planAutoBatch({ items = [], listingMethods = new Map(), inBatchItemIds = new Set(), batchIds = {} } = {}) {
  const plan = { acrylic: [], printed: [], unknown: [], noBatch: [] };
  for (const item of items) {
    if (!item?.id || inBatchItemIds.has(item.id)) continue;
    const { method } = resolveProductionMethod({
      productionTags: Array.isArray(item.productionTags) ? item.productionTags : null,
      listingMethod: listingMethods.get(item.listingKey) || null,
    });
    if (!method) plan.unknown.push(item);
    else if (!batchIds[method]) plan.noBatch.push(item);
    else plan[method].push(item);
  }
  const orders = (list) => sortedUnique(list.map(orderLabel));
  return {
    acrylic: { itemIds: plan.acrylic.map((item) => item.id), orders: orders(plan.acrylic) },
    printed: { itemIds: plan.printed.map((item) => item.id), orders: orders(plan.printed) },
    skippedUnknown: { itemCount: plan.unknown.length, orders: orders(plan.unknown) },
    skippedNoBatch: { itemCount: plan.noBatch.length, orders: orders(plan.noBatch) },
  };
}

async function queryAllPages(buildQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

/** Order group ids as the Orders page uses them: "order:<number>" or "item:<id>". */
function splitOrderIds(orderIds) {
  const ids = [...new Set((orderIds || []).filter((id) => typeof id === "string" && id))];
  return {
    orderNumbers: ids.filter((id) => id.startsWith("order:")).map((id) => id.slice(6)).filter(Boolean),
    itemIds: ids.filter((id) => id.startsWith("item:")).map((id) => id.slice(5)).filter(Boolean),
  };
}

async function loadOpenItems({ supabase, workspaceId, orderIds }) {
  const { orderNumbers, itemIds } = splitOrderIds(orderIds);
  const select = () => supabase
    .from("order_items")
    .select("id, order_number, listing_id, production_tags, sku:source_json->>sku")
    .eq("workspace_id", workspaceId)
    .eq("status", "open");
  const chunks = (values) => {
    const out = [];
    for (let i = 0; i < values.length; i += 200) out.push(values.slice(i, i + 200));
    return out;
  };
  const results = await Promise.all([
    ...chunks(orderNumbers).map((numbers) => queryAllPages(() => select().in("order_number", numbers).order("id", { ascending: true }))),
    ...chunks(itemIds).map((ids) => queryAllPages(() => select().in("id", ids).order("id", { ascending: true }))),
  ]);
  const byId = new Map();
  for (const row of results.flat()) byId.set(row.id, row);
  return [...byId.values()].map((row) => ({
    id: row.id,
    orderNumber: row.order_number ?? null,
    productionTags: Array.isArray(row.production_tags) ? row.production_tags : null,
    listingKey: listingKeyFor({ sku: row.sku, listingId: row.listing_id }),
  }));
}

/** Verifies the batch ids belong to this workspace and have the expected kind. */
async function resolveBatchIds({ supabase, workspaceId, acrylicBatchId, printedBatchId }) {
  const ids = [acrylicBatchId, printedBatchId].filter(Boolean);
  if (!ids.length) return { acrylic: "", printed: "" };
  const { data, error } = await supabase
    .from("production_batches")
    .select("id, kind")
    .eq("workspace_id", workspaceId)
    .in("id", ids);
  if (error) throw error;
  const kindById = new Map((data || []).map((row) => [row.id, row.kind || "acrylic"]));
  return {
    acrylic: acrylicBatchId && kindById.get(acrylicBatchId) === "acrylic" ? acrylicBatchId : "",
    printed: printedBatchId && kindById.get(printedBatchId) === "printed" ? printedBatchId : "",
  };
}

async function loadActiveMemberships({ supabase, workspaceId, batchIds }) {
  const ids = Object.values(batchIds).filter(Boolean);
  if (!ids.length) return [];
  return queryAllPages(() => supabase
    .from("batch_items")
    .select("batch_id, order_item_id")
    .eq("workspace_id", workspaceId)
    .in("batch_id", ids)
    .eq("status", "active")
    .order("order_item_id", { ascending: true }));
}

/** Plan plus how many items each target batch already holds. Reads only. */
export async function previewAutoBatch({
  workspaceId, acrylicBatchId = "", printedBatchId = "", orderIds = [],
  supabase = createSupabaseAdminClient(),
}) {
  const batchIds = await resolveBatchIds({ supabase, workspaceId, acrylicBatchId, printedBatchId });
  const [items, methods, memberships] = await Promise.all([
    loadOpenItems({ supabase, workspaceId, orderIds }),
    listListingProductionMethods({ workspaceId, supabase }),
    loadActiveMemberships({ supabase, workspaceId, batchIds }),
  ]);
  const listingMethods = new Map(methods.map((row) => [row.listingKey, row.productionMethod]));
  const inBatchItemIds = new Set(memberships.map((row) => row.order_item_id));
  const existing = { acrylic: 0, printed: 0 };
  for (const row of memberships) {
    if (row.batch_id === batchIds.acrylic) existing.acrylic += 1;
    if (row.batch_id === batchIds.printed) existing.printed += 1;
  }
  const plan = planAutoBatch({ items, listingMethods, inBatchItemIds, batchIds });
  return { batchIds, existing, plan };
}

function publicPlan({ batchIds, existing, plan }) {
  const side = (method) => ({
    available: Boolean(batchIds[method]),
    existingItemCount: existing[method],
    itemCount: plan[method].itemIds.length,
    orderCount: plan[method].orders.length,
    orders: plan[method].orders.slice(0, MAX_LISTED_ORDERS),
  });
  const skipped = (entry) => ({
    itemCount: entry.itemCount,
    orderCount: entry.orders.length,
    orders: entry.orders.slice(0, MAX_LISTED_ORDERS),
  });
  return {
    acrylic: side("acrylic"),
    printed: side("printed"),
    skippedUnknown: skipped(plan.skippedUnknown),
    skippedNoBatch: skipped(plan.skippedNoBatch),
  };
}

export async function handleAutoBatchPreview({ workspaceId, acrylicBatchId, printedBatchId, orderIds, supabase }) {
  return publicPlan(await previewAutoBatch({ workspaceId, acrylicBatchId, printedBatchId, orderIds, supabase }));
}

/**
 * Re-plans from current data (so it never double-adds), then adds each
 * method's items to its batch. Tagging is left to the caller.
 */
export async function runAutoBatch({
  workspaceId, userId, acrylicBatchId, printedBatchId, orderIds,
  supabase = createSupabaseAdminClient(),
  addItems = addOrderItemsToProductionBatch,
}) {
  const preview = await previewAutoBatch({ workspaceId, acrylicBatchId, printedBatchId, orderIds, supabase });
  const added = { acrylic: [], printed: [] };
  for (const method of ["acrylic", "printed"]) {
    const itemIds = preview.plan[method].itemIds;
    if (!itemIds.length) continue;
    const result = await addItems({ workspaceId, userId, batchId: preview.batchIds[method], orderItemIds: itemIds });
    added[method] = result?.addedOrderItemIds || [];
  }
  return { ...publicPlan(preview), batchIds: preview.batchIds, added };
}
