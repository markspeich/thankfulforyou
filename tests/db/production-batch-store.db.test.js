import { beforeAll, describe, expect, it } from "vitest";

import { loadEnvFile } from "../../tools/env_file.mjs";
import {
  completeProductionBatch,
  loadProductionBatch,
  removeProductionBatchItem,
  saveProductionBatch,
} from "../../api/_lib/production-batch-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

const PRIMARY_WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PRIMARY_BATCH_ID = "22222222-2222-4222-8222-222222222222";

beforeAll(() => {
  loadEnvFile();

  const supabaseUrl = process.env.SUPABASE_URL || "";
  const allowRemote = process.env.TFY_ALLOW_REMOTE_DB_TESTS === "1";
  if (!allowRemote && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(supabaseUrl)) {
    throw new Error(
      `Refusing to run DB tests against non-local SUPABASE_URL: ${supabaseUrl || "<missing>"}.`,
    );
  }
});

describe("production batch store database integration", () => {
  it("loads the seeded primary batch from local Supabase", async () => {
    const snapshot = await loadProductionBatch({
      batchId: PRIMARY_BATCH_ID,
      workspaceId: PRIMARY_WORKSPACE_ID,
    });

    expect(snapshot).toMatchObject({
      batch: {
        id: PRIMARY_BATCH_ID,
        workspaceId: PRIMARY_WORKSPACE_ID,
        name: "Primary Batch",
        status: "active",
      },
      activeOrderItemId: null,
      orderItems: [],
    });
  });

  it("saves, reloads, and completes a production batch without deleting design records", async () => {
    const suffix = Date.now().toString(36);
    const batchId = "33333333-3333-4333-8333-333333333333";
    const orderItemId = `db-test-order-${suffix}`;

    const saved = await saveProductionBatch({
      userId: null,
      snapshot: {
        batch: {
          id: batchId,
          workspaceId: PRIMARY_WORKSPACE_ID,
          name: "DB Integration Batch",
          status: "active",
        },
        activeOrderItemId: orderItemId,
        orderItems: [{
          id: orderItemId,
          revision: 1,
          text: "Nora\nRN",
          status: "captured",
          source: {
            orderNumber: `TEST-${suffix}`,
            buyerName: "DB Test Buyer",
            listingId: "db-test-listing",
            transactionId: `txn-${suffix}`,
            colorName: "Red",
            quantity: "2",
          },
          settings: {
            text: "Nora\nRN",
            presetId: "preset-c3e8a1d7f520",
            boundingSizePresetId: "size-2-2x1-5",
            backingMm: 3.1,
            weldExportedDesign: true,
            globalHorizontalScale: 1,
            globalVerticalScale: 1,
            lines: [
              {
                fontId: "skywalk",
                bridgeMm: 0.6,
                lineBridgeMm: 0.5,
                offsetXMm: 0,
                fontSizeMm: 18,
                horizontalScale: 1,
                verticalScale: 1,
                lockTextHeight: false,
              },
              {
                fontId: "somekind",
                bridgeMm: 0.5,
                lineBridgeMm: 0.4,
                offsetXMm: 1.25,
                fontSizeMm: 23,
                horizontalScale: 0.95,
                verticalScale: 1.05,
                lockTextHeight: true,
              },
            ],
          },
        }],
      },
    });

    expect(saved).toMatchObject({
      batch: {
        id: batchId,
        workspaceId: PRIMARY_WORKSPACE_ID,
        name: "DB Integration Batch",
      },
      activeOrderItemId: orderItemId,
    });
    expect(saved.orderItems).toHaveLength(1);
    expect(saved.orderItems[0]).toMatchObject({
      id: orderItemId,
      text: "Nora\nRN",
      status: "captured",
      source: {
        orderNumber: `TEST-${suffix}`,
        buyerName: "DB Test Buyer",
        listingId: "db-test-listing",
        transactionId: `txn-${suffix}`,
        colorName: "Red",
        quantity: "2",
      },
      settings: {
        presetId: "preset-c3e8a1d7f520",
        boundingSizePresetId: "size-2-2x1-5",
        lines: [
          { fontId: "skywalk", bridgeMm: 0.6, fontSizeMm: 18 },
          {
            fontId: "somekind",
            lineBridgeMm: 0.4,
            offsetXMm: 1.25,
            fontSizeMm: 23,
            horizontalScale: 0.95,
            verticalScale: 1.05,
            lockTextHeight: true,
          },
        ],
      },
    });

    const reloaded = await loadProductionBatch({
      batchId,
      workspaceId: PRIMARY_WORKSPACE_ID,
    });
    expect(reloaded?.orderItems).toHaveLength(1);
    expect(reloaded?.orderItems[0]?.id).toBe(orderItemId);

    const completed = await completeProductionBatch({
      batchId,
      workspaceId: PRIMARY_WORKSPACE_ID,
      userId: null,
    });
    expect(completed).toMatchObject({
      batch: { id: batchId },
      activeOrderItemId: null,
      orderItems: [],
    });

    const supabase = createSupabaseAdminClient();
    const [
      { data: orderItem, error: orderItemError },
      { data: design, error: designError },
    ] = await Promise.all([
      supabase
        .from("order_items")
        .select("id, status")
        .eq("id", orderItemId)
        .maybeSingle(),
      supabase
        .from("designs")
        .select("order_item_id")
        .eq("order_item_id", orderItemId)
        .maybeSingle(),
    ]);

    expect(orderItemError).toBeNull();
    expect(designError).toBeNull();
    expect(orderItem).toEqual({ id: orderItemId, status: "complete" });
    expect(design).toEqual({ order_item_id: orderItemId });
  });

  it("adds a brand-new row from a scoped save but never restores a completed row", async () => {
    // A design created after another operator completed the batch is new work and joins the batch;
    // a stale tab saving an already-completed item must not put it back.
    const suffix = Date.now().toString(36);
    const batchId = "44444444-4444-4444-8444-444444444444";
    const completedOrderItemId = `db-test-completed-${suffix}`;
    const activeOrderItemId = `db-test-active-${suffix}`;

    await saveProductionBatch({
      userId: null,
      snapshot: {
        batch: {
          id: batchId,
          workspaceId: PRIMARY_WORKSPACE_ID,
          name: "Complete Position Batch",
          status: "active",
        },
        activeOrderItemId: completedOrderItemId,
        orderItems: [{
          id: completedOrderItemId,
          revision: 1,
          text: "Old",
          status: "captured",
          source: { orderNumber: `COMPLETE-${suffix}` },
          settings: {
            text: "Old",
            presetId: "preset-c3e8a1d7f520",
            boundingSizePresetId: "size-2-2x1-5",
            lines: [{ fontId: "skywalk" }],
          },
        }],
      },
    });

    await completeProductionBatch({
      batchId,
      workspaceId: PRIMARY_WORKSPACE_ID,
      userId: null,
    });

    const saved = await saveProductionBatch({
      userId: null,
      changedOrderItemIds: [activeOrderItemId],
      snapshot: {
        batch: {
          id: batchId,
          workspaceId: PRIMARY_WORKSPACE_ID,
          name: "Complete Position Batch",
          status: "active",
        },
        activeOrderItemId,
        orderItems: [{
          id: activeOrderItemId,
          revision: 1,
          text: "New",
          status: "captured",
          source: { orderNumber: `ACTIVE-${suffix}` },
          settings: {
            text: "New",
            presetId: "preset-c3e8a1d7f520",
            boundingSizePresetId: "size-2-2x1-5",
            lines: [{ fontId: "somekind" }],
          },
        }],
      },
    });

    expect(saved?.orderItems.map((order) => order.id)).toEqual([activeOrderItemId]);

    const supabase = createSupabaseAdminClient();
    const [{ data: batchItems, error: batchItemsError }, { data: orderItem, error: orderItemError }, { data: design, error: designError }] = await Promise.all([
      supabase
        .from("batch_items")
        .select("order_item_id, batch_position, status")
        .eq("batch_id", batchId)
        .order("batch_position", { ascending: true }),
      supabase
        .from("order_items")
        .select("id")
        .eq("id", activeOrderItemId)
        .maybeSingle(),
      supabase
        .from("designs")
        .select("order_item_id")
        .eq("order_item_id", activeOrderItemId)
        .maybeSingle(),
    ]);

    expect(batchItemsError).toBeNull();
    expect(orderItemError).toBeNull();
    expect(designError).toBeNull();
    expect(orderItem).toEqual({ id: activeOrderItemId });
    expect(design).toEqual({ order_item_id: activeOrderItemId });
    expect(batchItems).toEqual([
      expect.objectContaining({ order_item_id: activeOrderItemId, status: "active" }),
    ]);

    const staleCompleted = await saveProductionBatch({
      userId: null,
      changedOrderItemIds: [completedOrderItemId],
      snapshot: {
        batch: { id: batchId, workspaceId: PRIMARY_WORKSPACE_ID, name: "Complete Position Batch", status: "active" },
        activeOrderItemId: completedOrderItemId,
        orderItems: [{
          id: completedOrderItemId,
          revision: 2,
          text: "Old edited",
          status: "captured",
          source: { orderNumber: `COMPLETE-${suffix}` },
          settings: { text: "Old edited", presetId: "preset-c3e8a1d7f520", boundingSizePresetId: "size-2-2x1-5", lines: [{ fontId: "skywalk" }] },
        }],
      },
    });
    expect(staleCompleted.orderItems).toHaveLength(0);
    const { data: finalBatchItems } = await supabase
      .from("batch_items")
      .select("order_item_id")
      .eq("batch_id", batchId);
    expect(finalBatchItems.map((item) => item.order_item_id)).toEqual([activeOrderItemId]);
  });

  it("answers a scoped save with only the saved item and loads a requested subset", async () => {
    // Break caught: a one-item save read and returned every stored build in the batch.
    const suffix = Date.now().toString(36);
    const batchId = "55555555-5555-4555-8555-555555555555";
    const firstId = `db-test-scope-a-${suffix}`;
    const secondId = `db-test-scope-b-${suffix}`;
    const buildOrder = (id, text, revision) => ({
      id, revision, text, status: "captured", source: { orderNumber: `SCOPE-${id}` },
      settings: { text, presetId: "preset-c3e8a1d7f520", boundingSizePresetId: "size-2-2x1-5", lines: [{ fontId: "skywalk" }] },
    });
    const batch = { id: batchId, workspaceId: PRIMARY_WORKSPACE_ID, name: "Scoped Response Batch", status: "active" };

    const full = await saveProductionBatch({ userId: null, snapshot: { batch, activeOrderItemId: firstId, orderItems: [buildOrder(firstId, "One", 1), buildOrder(secondId, "Two", 1)] } });
    expect(full.orderItems.map((order) => order.id)).toEqual([firstId, secondId]);
    const secondRevision = full.orderItems[1].revision;

    const scoped = await saveProductionBatch({
      userId: null,
      changedOrderItemIds: [secondId],
      snapshot: { batch: { ...batch, revision: full.batch.revision }, activeOrderItemId: secondId, orderItems: [buildOrder(secondId, "Two edited", secondRevision)] },
    });
    expect(scoped.orderItems.map((order) => order.id)).toEqual([secondId]);
    expect(scoped.orderItems[0]).toMatchObject({ text: "Two edited", revision: secondRevision + 1 });

    const subset = await loadProductionBatch({ batchId, workspaceId: PRIMARY_WORKSPACE_ID, orderItemIds: [firstId] });
    expect(subset.orderItems.map((order) => order.id)).toEqual([firstId]);
    const reloaded = await loadProductionBatch({ batchId, workspaceId: PRIMARY_WORKSPACE_ID });
    expect(reloaded.orderItems.map((order) => order.id)).toEqual([firstId, secondId]);
  });

  it("saves the batch row without rebuilding order-group visibility for the workspace", async () => {
    // Break caught: the save upserted workspace_id, which fired a trigger that refreshed visibility
    // for every order group in the workspace and made each production save take seconds.
    const supabase = createSupabaseAdminClient();
    const batchId = "77777777-7777-4777-8777-777777777777";
    const batch = { id: batchId, workspaceId: PRIMARY_WORKSPACE_ID, name: "Visibility Trigger Batch", status: "active" };
    const readVisibilityStamps = async () => {
      const { data, error } = await supabase.from("order_group_batch_visibility")
        .select("group_id, updated_at").eq("batch_id", batchId).order("group_id");
      if (error) throw error;
      return data;
    };

    try {
      // A brand-new batch is inserted, so the trigger builds its visibility rows once.
      const created = await saveProductionBatch({ userId: null, changedOrderItemIds: [], snapshot: { batch, activeOrderItemId: null, orderItems: [] } });
      expect(created.batch).toMatchObject({ id: batchId, workspaceId: PRIMARY_WORKSPACE_ID });
      const before = await readVisibilityStamps();

      const saved = await saveProductionBatch({
        userId: null,
        changedOrderItemIds: [],
        snapshot: { batch: { ...batch, name: "Visibility Trigger Batch renamed", revision: created.batch.revision }, activeOrderItemId: null, orderItems: [] },
      });

      expect(saved.batch).toMatchObject({ name: "Visibility Trigger Batch renamed", revision: created.batch.revision + 1 });
      expect(await readVisibilityStamps()).toEqual(before);
    } finally {
      await supabase.from("production_batches").delete().eq("id", batchId);
    }
  });

  it("removes one batch item so it stays hidden after reload while preserving saved design records", async () => {
    const suffix = Date.now().toString(36);
    const batchId = "55555555-5555-4555-8555-555555555555";
    const removedOrderItemId = `db-test-remove-one-${suffix}`;
    const activeOrderItemId = `db-test-keep-one-${suffix}`;

    await saveProductionBatch({
      userId: null,
      snapshot: {
        batch: {
          id: batchId,
          workspaceId: PRIMARY_WORKSPACE_ID,
          name: "Single Remove Batch",
          status: "active",
        },
        activeOrderItemId: removedOrderItemId,
        orderItems: [
          {
            id: removedOrderItemId,
            revision: 1,
            text: "Remove Me",
            status: "captured",
            source: { orderNumber: `REMOVE-${suffix}` },
            settings: {
              text: "Remove Me",
              presetId: "preset-c3e8a1d7f520",
              boundingSizePresetId: "size-2-2x1-5",
              lines: [{ fontId: "skywalk" }],
            },
          },
          {
            id: activeOrderItemId,
            revision: 1,
            text: "Keep Me",
            status: "captured",
            source: { orderNumber: `KEEP-${suffix}` },
            settings: {
              text: "Keep Me",
              presetId: "preset-c3e8a1d7f520",
              boundingSizePresetId: "size-2-2x1-5",
              lines: [{ fontId: "somekind" }],
            },
          },
        ],
      },
    });

    const removed = await removeProductionBatchItem({
      batchId,
      orderItemId: removedOrderItemId,
      activeOrderItemId,
      workspaceId: PRIMARY_WORKSPACE_ID,
      userId: null,
    });

    expect(removed).toMatchObject({
      batch: { id: batchId },
      activeOrderItemId,
      orderItems: [{ id: activeOrderItemId }],
    });
    expect(removed?.orderItems.map((orderItem) => orderItem.id)).not.toContain(removedOrderItemId);

    const reloaded = await loadProductionBatch({
      batchId,
      workspaceId: PRIMARY_WORKSPACE_ID,
    });
    expect(reloaded?.activeOrderItemId).toBe(activeOrderItemId);
    expect(reloaded?.orderItems.map((orderItem) => orderItem.id)).toEqual([activeOrderItemId]);

    const supabase = createSupabaseAdminClient();
    const [
      { data: batchItems, error: batchItemsError },
      { data: orderItem, error: orderItemError },
      { data: design, error: designError },
    ] = await Promise.all([
      supabase
        .from("batch_items")
        .select("order_item_id, batch_position, status")
        .eq("batch_id", batchId)
        .order("batch_position", { ascending: true }),
      supabase
        .from("order_items")
        .select("id")
        .eq("id", removedOrderItemId)
        .maybeSingle(),
      supabase
        .from("designs")
        .select("order_item_id")
        .eq("order_item_id", removedOrderItemId)
        .maybeSingle(),
    ]);

    expect(batchItemsError).toBeNull();
    expect(orderItemError).toBeNull();
    expect(designError).toBeNull();
    expect(batchItems).toEqual([
      { order_item_id: activeOrderItemId, batch_position: 1, status: "active" },
    ]);
    expect(orderItem).toEqual({ id: removedOrderItemId });
    expect(design).toEqual({ order_item_id: removedOrderItemId });
  });
});
