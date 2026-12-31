import { normalizeOrderColorUpdates, normalizeOrderTextColorUpdates } from "./order-color-updates.js";
import { createSupabaseAdminClient } from "./supabase-admin.js";
import {
  buildProductionBatchRowsFromSnapshot,
  buildSnapshotFromProductionBatchRows,
} from "./production-batch-mapper.js";
import { listWorkspaceFontAliases } from "./font-alias-store.js";

function createSharedSessionAccessError() {
  return Object.assign(new Error("Shared workspace access denied."), {
    code: "SHARED_SESSION_FORBIDDEN",
    statusCode: 403,
    expose: true,
  });
}

function normalizeBatchRow(row) {
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name ?? null,
    status: row.status ?? null,
    updatedAt: row.updated_at ?? null,
    updatedBy: row.updated_by ?? null,
  };
}

// Pass orderItemIds to load only those items' rows. A full batch carries every design's stored
// build (megabytes for a large batch), so a save that touches one item should not read them all.
const ORDER_ITEM_COLUMNS = "id, workspace_id, status, order_number, buyer_name, listing_id, transaction_id, imported_color, text_color, quantity, source_json, etsy_import_diagnostics, production_tags, keychain_name, revision, updated_at, updated_by";
const DESIGN_COLUMNS = "id, workspace_id, order_item_id, design_text, custom_notes, preset_id, size_guide_id, size_guide_none, backing_border_mm, weld_exported_design, notch_fill, uppercase_text, global_horizontal_scale, global_vertical_scale, production_status, cached_build_json, previous_completed_build_json, saved_settings_signature, completed_settings_signature, analysis_badge_json, pending_analysis_signature, revision, updated_at, updated_by";
const DESIGN_LINE_COLUMNS = "design_id, line_index, item_kind, text, font_id, letter_bridge_mm, line_bridge_mm, offset_x_mm, offset_y_mm, text_height_mm, horizontal_scale, vertical_scale, lock_text_height, fixed_design_id, fixed_design_version, svg_size_mm, fixed_svg_backing_border, fixed_svg_layer";

export async function loadProductionBatch({ batchId, workspaceId, orderItemIds: onlyOrderItemIds = null }) {
  const supabase = createSupabaseAdminClient();
  const scoped = Array.isArray(onlyOrderItemIds);
  const noRows = Promise.resolve({ data: [], error: null });

  // Each database call is a network round trip, so independent reads run together. A scoped load
  // knows its order item ids up front and fetches their rows alongside the batch and membership.
  const loadsItems = !scoped || onlyOrderItemIds.length > 0;
  const loadBatchItems = () => {
    const query = supabase
      .from("batch_items")
      .select("order_item_id, batch_position, status")
      .eq("batch_id", batchId)
      .eq("workspace_id", workspaceId)
      .neq("status", "archived");
    return (scoped ? query.in("order_item_id", onlyOrderItemIds) : query).order("batch_position", { ascending: true });
  };
  const [
    { data: batch, error: batchError },
    { data: batchItems, error: batchItemsError },
    scopedOrderItemsResult,
    scopedDesignsResult,
    fontAliases,
  ] = await Promise.all([
    supabase
      .from("production_batches")
      .select("id, workspace_id, name, status, active_order_item_id, revision, updated_at, updated_by")
      .eq("id", batchId)
      .eq("workspace_id", workspaceId)
      .maybeSingle(),
    loadsItems ? loadBatchItems() : noRows,
    scoped && loadsItems ? supabase.from("order_items").select(ORDER_ITEM_COLUMNS).in("id", onlyOrderItemIds) : noRows,
    scoped && loadsItems ? supabase.from("designs").select(DESIGN_COLUMNS).in("order_item_id", onlyOrderItemIds) : noRows,
    listWorkspaceFontAliases({ workspaceId, supabase }),
  ]);

  if (batchError) {
    throw batchError;
  }

  if (!batch) {
    return null;
  }

  if (batchItemsError) {
    throw batchItemsError;
  }

  const orderItemIds = (batchItems || []).map((item) => item.order_item_id);
  if (!orderItemIds.length) {
    return buildSnapshotFromProductionBatchRows({
      batch, batchItems: [], orderItems: [], designs: [], designLines: [], fontAliases,
    });
  }

  const [
    { data: orderItems, error: orderItemsError },
    { data: designs, error: designsError },
  ] = scoped
    ? [scopedOrderItemsResult, scopedDesignsResult]
    : await Promise.all([
      supabase.from("order_items").select(ORDER_ITEM_COLUMNS).in("id", orderItemIds),
      supabase.from("designs").select(DESIGN_COLUMNS).in("order_item_id", orderItemIds),
    ]);

  if (orderItemsError) {
    throw orderItemsError;
  }

  if (designsError) {
    throw designsError;
  }

  // A scoped load fetched rows by the requested ids; keep only those still in the batch.
  const memberIds = new Set(orderItemIds);
  const memberOrderItems = (orderItems || []).filter((orderItem) => memberIds.has(orderItem.id));
  const memberDesigns = (designs || []).filter((design) => memberIds.has(design.order_item_id));

  const designIds = memberDesigns.map((design) => design.id);
  const { data: designLines, error: designLinesError } = designIds.length
    ? await supabase
      .from("design_lines")
      .select(DESIGN_LINE_COLUMNS)
      .in("design_id", designIds)
      .order("line_index", { ascending: true })
    : { data: [], error: null };

  if (designLinesError) {
    throw designLinesError;
  }

  return buildSnapshotFromProductionBatchRows({
    batch,
    batchItems,
    orderItems: memberOrderItems,
    designs: memberDesigns,
    designLines,
    fontAliases,
  });
}

export async function getSessionContext(auth) {
  const supabase = createSupabaseAdminClient();

  const [
    { data: membership, error: membershipError },
    { data: workspace, error: workspaceError },
    { data: batch, error: batchError },
    { data: userData, error: userError },
  ] = await Promise.all([
    supabase
      .from("workspace_memberships")
      .select("workspace_id")
      .eq("workspace_id", auth.workspaceId)
      .eq("user_id", auth.userId)
      .maybeSingle(),
    supabase
      .from("workspaces")
      .select("id, name")
      .eq("id", auth.workspaceId)
      .maybeSingle(),
    supabase
      .from("production_batches")
      .select("id, workspace_id, name, status, updated_at, updated_by")
      .eq("workspace_id", auth.workspaceId)
      .eq("kind", "acrylic")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.auth.admin.getUserById(auth.userId),
  ]);

  if (membershipError) {
    throw membershipError;
  }

  if (!membership) {
    throw createSharedSessionAccessError();
  }

  if (workspaceError) {
    throw workspaceError;
  }

  if (!workspace) {
    throw createSharedSessionAccessError();
  }

  if (batchError) {
    throw batchError;
  }

  if (userError) {
    throw userError;
  }

  const printedBatch = await ensurePrintedBatch({ supabase, workspaceId: workspace.id });

  return {
    operator: {
      id: userData?.user?.id || auth.userId,
      email: userData?.user?.email ?? null,
    },
    workspace: {
      id: workspace.id,
      name: workspace.name ?? null,
    },
    batch: normalizeBatchRow(batch),
    printedBatch: normalizeBatchRow(printedBatch),
  };
}

const PRINTED_BATCH_COLUMNS = "id, workspace_id, name, status, updated_at, updated_by";

/** The workspace's 3D printed batch, created on first use (one per workspace). */
async function ensurePrintedBatch({ supabase, workspaceId }) {
  const select = () => supabase
    .from("production_batches")
    .select(PRINTED_BATCH_COLUMNS)
    .eq("workspace_id", workspaceId)
    .eq("kind", "printed")
    .maybeSingle();
  const { data: existing, error } = await select();
  if (error) throw error;
  if (existing) return existing;

  const { data: created, error: insertError } = await supabase
    .from("production_batches")
    .insert({ workspace_id: workspaceId, name: "3D Printed Batch", kind: "printed" })
    .select(PRINTED_BATCH_COLUMNS)
    .single();
  if (!insertError) return created;
  // Another request created it first.
  if (insertError.code === "23505") {
    const { data: raced, error: racedError } = await select();
    if (racedError) throw racedError;
    if (raced) return raced;
  }
  throw insertError;
}

// `mark(name)` records how long each step took since the previous mark; the route logs slow saves.
export async function saveProductionBatch({ snapshot, userId, changedOrderItemIds = null, colorUpdates = [], textColorUpdates = [], mark = () => {} }) {
  const supabase = createSupabaseAdminClient();
  const rows = buildProductionBatchRowsFromSnapshot(snapshot, {
    workspaceId: snapshot.batch.workspaceId,
    updatedBy: userId,
  });

  const changedOrderItemIdSet = Array.isArray(changedOrderItemIds)
    ? new Set(changedOrderItemIds.filter((value) => typeof value === "string" && value))
    : null;
  const shouldSaveOrderItem = (orderItemId) => !changedOrderItemIdSet || changedOrderItemIdSet.has(orderItemId);
  const savedOrderItemIds = rows.orderItems.filter(row => shouldSaveOrderItem(row.id)).map(row => row.id);
  const normalizedColorUpdates = normalizeOrderColorUpdates(colorUpdates, savedOrderItemIds);
  const normalizedTextColorUpdates = normalizeOrderTextColorUpdates(textColorUpdates, savedOrderItemIds);
  const savedAt = new Date().toISOString();
  let nextOrderItems = rows.orderItems.filter((orderItem) => shouldSaveOrderItem(orderItem.id)).map((orderItem) => ({
    ...orderItem,
    revision: Number.isInteger(orderItem.revision) ? orderItem.revision + 1 : 1,
    updated_at: savedAt,
  }));
  let nextDesigns = rows.designs.filter((design) => shouldSaveOrderItem(design.order_item_id)).map((design) => ({
    ...design,
    revision: Number.isInteger(design.revision) ? design.revision + 1 : 1,
    updated_at: savedAt,
  }));
  const referencedPresetIds = [...new Set(nextDesigns
    .map((design) => design.preset_id)
    .filter((presetId) => typeof presetId === "string" && presetId))];
  const referencedSizeGuideIds = [...new Set(nextDesigns
    .map((design) => design.size_guide_id)
    .filter((sizeGuideId) => typeof sizeGuideId === "string" && sizeGuideId))];

  // These reads do not depend on each other; each database call costs a network round trip.
  const noRows = Promise.resolve({ data: [], error: null });
  const [storedItemsResult, presetsResult, sizeGuidesResult] = await Promise.all([
    nextOrderItems.length
      ? supabase.from("order_items")
        .select("id, status, imported_color, text_color, source_json")
        .eq("workspace_id", snapshot.batch.workspaceId)
        .in("id", nextOrderItems.map(row => row.id))
      : noRows,
    referencedPresetIds.length
      ? supabase.from("presets").select("id").eq("workspace_id", snapshot.batch.workspaceId).in("id", referencedPresetIds)
      : noRows,
    referencedSizeGuideIds.length
      ? supabase.from("size_guides").select("id").eq("workspace_id", snapshot.batch.workspaceId).in("id", referencedSizeGuideIds)
      : noRows,
  ]);
  for (const { error } of [storedItemsResult, presetsResult, sizeGuidesResult]) {
    if (error) throw error;
  }

  // Order items this save creates. Only these may join the batch through a scoped save.
  let createdOrderItemIds = [];
  if (nextOrderItems.length) {
    const storedById = new Map((storedItemsResult.data || []).map(row => [row.id, row]));
    createdOrderItemIds = nextOrderItems.map(row => row.id).filter(id => !storedById.has(id));
    const updatesById = new Map(normalizedColorUpdates.map(update => [update.orderItemId, update]));
    const textColorUpdatesById = new Map(normalizedTextColorUpdates.map(update => [update.orderItemId, update]));
    nextOrderItems = nextOrderItems.map(row => {
      const stored = storedById.get(row.id);
      const update = updatesById.get(row.id);
      const color = update ? (update.action === "clear" ? "" : update.colorName)
        : stored ? stored.imported_color ?? stored.source_json?.colorName ?? "" : row.imported_color || "";
      // Text color changes only through explicit edits; otherwise keep what is stored.
      const textColorUpdate = textColorUpdatesById.get(row.id);
      const textColor = textColorUpdate ? (textColorUpdate.action === "clear" ? "" : textColorUpdate.textColorName)
        : stored ? stored.text_color ?? "" : row.text_color || "";
      return {
        ...row,
        // Saving a design must not reopen an order that is already complete (for example, shipped).
        status: stored?.status === "complete" ? "complete" : row.status,
        imported_color: color || null,
        text_color: textColor || null,
        source_json: {
          ...row.source_json,
          // The browser does not send this back; keep what import stored.
          ...(stored?.source_json?.unmatchedOptions ? { unmatchedOptions: stored.source_json.unmatchedOptions } : {}),
          colorName: color,
          textColorName: textColor,
        },
      };
    });
  }

  if (referencedPresetIds.length) {
    const validPresetIds = new Set((presetsResult.data || []).map((preset) => preset.id));
    nextDesigns = nextDesigns.map((design) => ({
      ...design,
      preset_id: !design.preset_id || validPresetIds.has(design.preset_id)
        ? design.preset_id
        : null,
    }));
  }

  if (referencedSizeGuideIds.length) {
    const validSizeGuideIds = new Set((sizeGuidesResult.data || []).map((guide) => guide.id));
    nextDesigns = nextDesigns.map((design) => ({
      ...design,
      size_guide_id: !design.size_guide_id || validSizeGuideIds.has(design.size_guide_id)
        ? design.size_guide_id
        : null,
    }));
  }
  mark("save.reads");

  if (nextOrderItems.length) {
    const { error: orderItemsError } = await supabase.rpc("save_production_order_items", {
      p_order_items: nextOrderItems,
      p_color_updates: normalizedColorUpdates,
      p_text_color_updates: normalizedTextColorUpdates,
    });

    if (orderItemsError) {
      if (["PT409", "40001"].includes(orderItemsError.code)) throw Object.assign(new Error("Order item revision conflict."), { code: "REVISION_CONFLICT" });
      if (orderItemsError.code === "22023") throw Object.assign(new Error("Invalid explicit color or text color update."), { statusCode: 400, expose: true });
      throw orderItemsError;
    }
  }
  mark("save.orderItems");

  // After the order items exist, the batch row + membership and the designs + lines are
  // independent, so they run side by side. Both chains finish before the save reports an error.
  const writeResults = await Promise.allSettled([
    saveBatchRowAndMembership(),
    saveDesignsAndLines(),
  ]);
  const failedWrite = writeResults.find((result) => result.status === "rejected");
  if (failedWrite) {
    throw failedWrite.reason;
  }
  mark("save.writes");

  async function saveBatchRowAndMembership() {
    // Update the existing row without writing workspace_id: the production_batches trigger fires on
    // any write to that column (even an unchanged one) and rebuilds batch visibility for every order
    // group in the workspace, which made each save take seconds. Insert only a batch that is new.
    const { id: batchRowId, workspace_id: batchWorkspaceId, ...batchFields } = rows.batch;
    const nextBatchFields = {
      ...batchFields,
      revision: Number.isInteger(rows.batch.revision) ? rows.batch.revision + 1 : 1,
      updated_at: savedAt,
    };
    const { data: updatedBatches, error: batchError } = await supabase
      .from("production_batches")
      .update(nextBatchFields)
      .eq("id", batchRowId)
      .eq("workspace_id", batchWorkspaceId)
      .select("id");

    if (batchError) {
      throw batchError;
    }

    if (!updatedBatches?.length) {
      const { error: insertBatchError } = await supabase
        .from("production_batches")
        .insert({ id: batchRowId, workspace_id: batchWorkspaceId, ...nextBatchFields });

      if (insertBatchError) {
        throw insertBatchError;
      }
    }

    if (changedOrderItemIdSet) {
      await appendCreatedBatchItems({
        supabase,
        batchId: snapshot.batch.id,
        workspaceId: snapshot.batch.workspaceId,
        orderItemIds: createdOrderItemIds,
        addedBy: userId,
      });
      return;
    }

    const { error: deleteBatchItemsError } = await supabase
      .from("batch_items")
      .delete()
      .eq("batch_id", snapshot.batch.id)
      .eq("workspace_id", snapshot.batch.workspaceId);

    if (deleteBatchItemsError) {
      throw deleteBatchItemsError;
    }

    if (rows.batchItems.length) {
      const { error: batchItemsError } = await supabase
        .from("batch_items")
        .insert(rows.batchItems);

      if (batchItemsError) {
        throw batchItemsError;
      }
    }
  }

  async function saveDesignsAndLines() {
    if (!nextDesigns.length) {
      return;
    }

    const { data: savedDesigns, error: designsError } = await supabase
      .from("designs")
      .upsert(nextDesigns, { onConflict: "order_item_id" })
      .select("id, order_item_id");

    if (designsError) {
      throw designsError;
    }

    const designIdByOrderItemId = new Map((savedDesigns || []).map((design) => [design.order_item_id, design.id]));
    const savedDesignIds = (savedDesigns || []).map((design) => design.id);

    if (savedDesignIds.length) {
      const { error: deleteLinesError } = await supabase
        .from("design_lines")
        .delete()
        .in("design_id", savedDesignIds);

      if (deleteLinesError) {
        throw deleteLinesError;
      }
    }

    const designLines = rows.designLines
      .filter((line) => shouldSaveOrderItem(line.order_item_id))
      .map((line) => {
        const { order_item_id: orderItemId, ...lineRow } = line;
        return {
          ...lineRow,
          design_id: designIdByOrderItemId.get(orderItemId),
        };
      })
      .filter((line) => line.design_id);

    if (designLines.length) {
      const { error: linesError } = await supabase
        .from("design_lines")
        .insert(designLines);

      if (linesError) {
        throw linesError;
      }
    }
  }

  // A scoped save answers with only the items it saved; the client keeps the rest.
  const savedSnapshot = await loadProductionBatch({
    batchId: snapshot.batch.id,
    workspaceId: snapshot.batch.workspaceId,
    ...(changedOrderItemIdSet ? { orderItemIds: savedOrderItemIds } : {}),
  });
  mark("save.reload");
  return savedSnapshot;
}

// A scoped save never restores membership: an item that already exists may have been completed,
// skipped or removed by another operator. An item created by this save is new work, so it joins
// the end of the batch. Concurrent appends can pick the same position; retry with a fresh one.
async function appendCreatedBatchItems({ supabase, batchId, workspaceId, orderItemIds, addedBy }) {
  if (!orderItemIds.length) return;
  for (let attempt = 1; ; attempt += 1) {
    const { data: activeRows, error: activeError } = await supabase
      .from("batch_items")
      .select("batch_position")
      .eq("batch_id", batchId)
      .eq("workspace_id", workspaceId)
      .neq("status", "archived");
    if (activeError) throw activeError;
    const nextPosition = (activeRows || []).reduce((max, row) => Math.max(max, Number(row.batch_position) || 0), -1) + 1;
    const { error: insertError } = await supabase
      .from("batch_items")
      .insert(orderItemIds.map((orderItemId, index) => ({
        workspace_id: workspaceId,
        batch_id: batchId,
        order_item_id: orderItemId,
        batch_position: nextPosition + index,
        status: "active",
        added_by: addedBy,
      })));
    if (!insertError) return;
    if (insertError.code !== "23505" || attempt >= 3) throw insertError;
  }
}

export async function completeProductionBatch({ batchId, workspaceId, userId }) {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.rpc("complete_production_batch_fast", {
    p_workspace_id: workspaceId,
    p_user_id: userId || null,
    p_batch_id: batchId,
  });

  if (error) {
    throw error;
  }

  const completed = Array.isArray(data) ? data[0] : data;
  if (!completed?.id) {
    return null;
  }

  return buildSnapshotFromProductionBatchRows({
    batch: completed,
    batchItems: [],
    orderItems: [],
    designs: [],
    designLines: [],
  });
}

export async function mutateSelectedProductionBatchItems({ batchId, workspaceId, userId, operation, orderItemIds }) {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.rpc("mutate_selected_production_batch_items", {
    p_workspace_id: workspaceId, p_user_id: userId || null, p_batch_id: batchId,
    p_operation: operation, p_order_item_ids: orderItemIds,
  });
  if (error?.code === "40001") {
    throw Object.assign(new Error("Selected items changed or left the batch. Refresh the batch and select the items again."), { statusCode: 409, expose: true });
  }
  if (error?.code === "22023") {
    throw Object.assign(new Error("Invalid selected item operation. Select items and try again."), { statusCode: 400, expose: true });
  }
  if (error) throw error;
  if (!data) return null;
  return loadProductionBatch({ batchId, workspaceId });
}

export async function removeProductionBatchItem({
  batchId,
  orderItemId,
  workspaceId,
  userId,
  activeOrderItemId = null,
}) {
  const supabase = createSupabaseAdminClient();
  const savedAt = new Date().toISOString();

  const { data: batch, error: batchError } = await supabase
    .from("production_batches")
    .update({
      active_order_item_id: activeOrderItemId || null,
      updated_at: savedAt,
      updated_by: userId || null,
    })
    .eq("id", batchId)
    .eq("workspace_id", workspaceId)
    .select("id")
    .maybeSingle();

  if (batchError) {
    throw batchError;
  }

  if (!batch) {
    return null;
  }

  const { error: batchItemsError } = await supabase
    .from("batch_items")
    .delete()
    .eq("batch_id", batchId)
    .eq("workspace_id", workspaceId)
    .eq("order_item_id", orderItemId);

  if (batchItemsError) {
    throw batchItemsError;
  }

  return loadProductionBatch({ batchId, workspaceId });
}

/**
 * Orders in the workspace's other current batches (the newest acrylic batch and
 * the 3D printed batch, except `excludeBatchId`). Both batches share the
 * "Current Production Batch" ShipStation tag, so tag cleanup for one batch must
 * keep the tags of orders still in the other. Returns tag-matching fields only.
 */
export async function loadOtherBatchTagItems({ workspaceId, excludeBatchId }) {
  const supabase = createSupabaseAdminClient();
  const [{ data: acrylic, error: acrylicError }, { data: printed, error: printedError }] = await Promise.all([
    supabase.from("production_batches").select("id").eq("workspace_id", workspaceId).eq("kind", "acrylic")
      .order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("production_batches").select("id").eq("workspace_id", workspaceId).eq("kind", "printed").maybeSingle(),
  ]);
  if (acrylicError) throw acrylicError;
  if (printedError) throw printedError;
  const batchIds = [acrylic?.id, printed?.id].filter((id) => id && id !== excludeBatchId);
  if (!batchIds.length) return [];

  const { data: memberships, error: membershipError } = await supabase
    .from("batch_items")
    .select("order_item_id")
    .eq("workspace_id", workspaceId)
    .in("batch_id", batchIds)
    .eq("status", "active");
  if (membershipError) throw membershipError;
  const ids = [...new Set((memberships || []).map((row) => row.order_item_id))];
  if (!ids.length) return [];

  const { data: rows, error } = await supabase
    .from("order_items")
    .select("id, order_number, source_json")
    .eq("workspace_id", workspaceId)
    .in("id", ids);
  if (error) throw error;
  return (rows || []).map((row) => ({
    id: row.id,
    source: {
      orderNumber: row.order_number || row.source_json?.orderNumber || "",
      shipStationShipmentId: row.source_json?.shipStationShipmentId || "",
    },
  }));
}

/**
 * Units (item quantities added up) in the workspace's current acrylic and 3D printed batches, for
 * the menu. Counts the same items `loadProductionBatch` returns, without reading their designs.
 */
export async function countBatchUnits({ workspaceId }) {
  const supabase = createSupabaseAdminClient();
  const batches = () => supabase.from("production_batches").select("id").eq("workspace_id", workspaceId);
  const countUnits = async (findBatch) => {
    const { data: batch, error: batchError } = await findBatch.maybeSingle();
    if (batchError) throw batchError;
    if (!batch) return 0;
    const { data: members, error: membersError } = await supabase
      .from("batch_items")
      .select("order_item_id")
      .eq("workspace_id", workspaceId)
      .eq("batch_id", batch.id)
      .neq("status", "archived");
    if (membersError) throw membersError;
    if (!members?.length) return 0;
    const { data: items, error: itemsError } = await supabase
      .from("order_items")
      .select("quantity")
      .eq("workspace_id", workspaceId)
      .in("id", members.map((row) => row.order_item_id));
    if (itemsError) throw itemsError;
    return (items || []).reduce((total, { quantity }) => total + (quantity > 0 ? quantity : 1), 0);
  };
  const [acrylic, printed] = await Promise.all([
    countUnits(batches().eq("kind", "acrylic").order("updated_at", { ascending: false }).limit(1)),
    countUnits(batches().eq("kind", "printed")),
  ]);
  return { acrylic, printed };
}

/** The batch's snapshot plus the other batch's orders, for shared-tag reconciliation. */
export async function loadTaggingSnapshot({ batchId, workspaceId }) {
  const [snapshot, otherItems] = await Promise.all([
    loadProductionBatch({ batchId, workspaceId }),
    loadOtherBatchTagItems({ workspaceId, excludeBatchId: batchId }),
  ]);
  if (!snapshot) return null;
  return { ...snapshot, orderItems: [...(snapshot.orderItems || []), ...otherItems] };
}
