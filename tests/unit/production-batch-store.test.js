import { afterEach, describe, expect, it, vi } from "vitest";

const supabaseMock = vi.hoisted(() => ({
  calls: [],
  batchItems: null,
  storedOrderItemIds: ["order-1"],
  storedColor: "Hot Pink",
  storedTextColor: "Navy Blue",
  storedStatus: "open",
  rpcError: null,
  fontAliases: [],
  presets: [],
  sizeGuides: [],
  // Rows an update(...).select() reports as changed; empty means the row does not exist yet.
  updatedRows: [{ id: "batch-1" }],
}));

vi.mock("../../api/_lib/supabase-admin.js", () => ({
  createSupabaseAdminClient: () => createSupabaseClientMock(),
}));

function createSupabaseClientMock() {
  return {
    from(table) {
      return createTableMock(table);
    },
    async rpc(name, args) {
      supabaseMock.calls.push({ operation: "rpc", name, args });
      if (name === "mutate_selected_production_batch_items") return { data: true, error: supabaseMock.rpcError };
      if (name === "save_production_order_items") {
        supabaseMock.calls.push({ table: "order_items", operation: "upsert", payload: args.p_order_items });
        return { error: supabaseMock.rpcError };
      }
      return { data: [{ id: args.p_batch_id, workspace_id: args.p_workspace_id, name: "Primary Batch", status: "active", revision: 1, updated_at: "2026-07-21T00:00:00.000Z", updated_by: args.p_user_id, completed_count: 1 }], error: null };
    },
  };
}

function createTableMock(table) {
  return {
    update(payload) {
      supabaseMock.calls.push({ table, operation: "update", payload });
      return createUpdateChain();
    },
    upsert(payload) {
      supabaseMock.calls.push({ table, operation: "upsert", payload });

      if (table === "designs") {
        return {
          select: async () => ({
            data: [{ id: "design-1", order_item_id: "order-1" }],
            error: null,
          }),
        };
      }

      return Promise.resolve({ error: null });
    },
    insert(payload) {
      supabaseMock.calls.push({ table, operation: "insert", payload });
      return Promise.resolve({ error: null });
    },
    delete() {
      supabaseMock.calls.push({ table, operation: "delete" });
      return createDeleteChain();
    },
    select(columns) {
      supabaseMock.calls.push({ table, operation: "select", columns });
      return createSelectChain(table);
    },
  };
}

function createDeleteChain() {
  let eqCount = 0;
  return {
    eq() {
      eqCount += 1;
      return eqCount >= 3 ? Promise.resolve({ error: null }) : this;
    },
    in() {
      return Promise.resolve({ error: null });
    },
  };
}

function createUpdateChain() {
  let selected = false;
  return {
    eq() {
      return this;
    },
    in() {
      return Promise.resolve({ error: null });
    },
    neq() {
      return Promise.resolve({ error: null });
    },
    select() {
      selected = true;
      return this;
    },
    maybeSingle() {
      return Promise.resolve({
        data: { id: "batch-1" },
        error: null,
      });
    },
    then(resolve) {
      return Promise.resolve(selected ? { data: supabaseMock.updatedRows, error: null } : { error: null }).then(resolve);
    },
  };
}

function createSelectChain(table) {
  return {
    eq() {
      return this;
    },
    neq() {
      return this;
    },
    in(column, values) {
      supabaseMock.calls.push({ table, operation: "in", column, values });
      return this;
    },
    order() {
      if (table === "font_aliases") {
        return Promise.resolve({ data: supabaseMock.fontAliases, error: null });
      }
      if (table === "batch_items") {
        return Promise.resolve({
          data: supabaseMock.batchItems || [{ order_item_id: "order-1", batch_position: 0, status: "active" }],
          error: null,
        });
      }

      if (table === "design_lines") {
        return Promise.resolve({
          data: [{ design_id: "design-1", line_index: 0, text: "Test", font_id: "candlepin" }],
          error: null,
        });
      }

      return this;
    },
    maybeSingle() {
      return Promise.resolve({
        data: {
          id: "batch-1",
          workspace_id: "workspace-1",
          name: "Primary Batch",
          status: "active",
          active_order_item_id: "order-1",
          revision: 1,
          updated_at: "2026-05-30T18:00:00.000Z",
          updated_by: null,
        },
        error: null,
      });
    },
    then(resolve) {
      if (table === "batch_items") {
        return Promise.resolve({
          data: supabaseMock.batchItems || [{ order_item_id: "order-1", batch_position: 0, status: "active" }],
          error: null,
        }).then(resolve);
      }

      if (table === "size_guides") {
        return Promise.resolve({
          data: supabaseMock.sizeGuides,
          error: null,
        }).then(resolve);
      }

      if (table === "presets") {
        return Promise.resolve({
          data: supabaseMock.presets,
          error: null,
        }).then(resolve);
      }

      if (table === "order_items") {
        return Promise.resolve({
          data: supabaseMock.storedOrderItemIds.map((id) => ({
            id,
            workspace_id: "workspace-1",
            status: supabaseMock.storedStatus,
            amazon_customization_json: { private: "raw Amazon document" },
            imported_color: supabaseMock.storedColor,
            text_color: supabaseMock.storedTextColor,
            source_json: { colorName: supabaseMock.storedColor, unmatchedOptions: [{ name: "Badge Shape", value: "Rectangle" }] },
            quantity: 1,
            revision: 1,
          })),
          error: null,
        }).then(resolve);
      }

      if (table === "designs") {
        return Promise.resolve({
          data: [{
            id: "design-1",
            workspace_id: "workspace-1",
            order_item_id: "order-1",
            design_text: "Test",
            production_status: "saved",
          }],
          error: null,
        }).then(resolve);
      }

      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  };
}

afterEach(() => {
  supabaseMock.calls = [];
  supabaseMock.batchItems = null;
  supabaseMock.storedOrderItemIds = ["order-1"];
  supabaseMock.storedColor = "Hot Pink";
  supabaseMock.storedTextColor = "Navy Blue";
  supabaseMock.storedStatus = "open";
  supabaseMock.rpcError = null;
  supabaseMock.fontAliases = [];
  supabaseMock.sizeGuides = [];
  supabaseMock.updatedRows = [{ id: "batch-1" }];
  vi.resetModules();
});

describe("production batch store", () => {
  it.each(["complete", "skip", "remove"])("uses atomic selected %s RPC and reloads remaining snapshot", async (operation) => {
    const { mutateSelectedProductionBatchItems } = await import("../../api/_lib/production-batch-store.js");
    const result = await mutateSelectedProductionBatchItems({ batchId: "batch-1", workspaceId: "workspace-1", userId: "user-1", operation, orderItemIds: ["order-2"] });
    expect(supabaseMock.calls).toContainEqual({ operation: "rpc", name: "mutate_selected_production_batch_items", args: { p_batch_id: "batch-1", p_workspace_id: "workspace-1", p_user_id: "user-1", p_operation: operation, p_order_item_ids: ["order-2"] } });
    expect(result.orderItems.map(item => item.id)).toEqual(["order-1"]);
    expect(supabaseMock.calls.some(call => ["delete", "update", "upsert"].includes(call.operation))).toBe(false);
  });

  it("maps stale selected membership to sanitized conflict without reloading", async () => {
    supabaseMock.rpcError = { code: "40001", message: "private database detail" };
    const { mutateSelectedProductionBatchItems } = await import("../../api/_lib/production-batch-store.js");
    await expect(mutateSelectedProductionBatchItems({ batchId: "batch-1", workspaceId: "workspace-1", operation: "skip", orderItemIds: ["stale"] })).rejects.toMatchObject({ statusCode: 409, expose: true });
    expect(supabaseMock.calls).toHaveLength(1);
  });
  it("omits raw Amazon customization JSON from the production batch client snapshot", async () => {
    // Break caught: a broad order-item select exposes the stored diagnostic document to the browser.
    const { loadProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    const result = await loadProductionBatch({ batchId: "batch-1", workspaceId: "workspace-1" });

    const orderItemsSelect = supabaseMock.calls.find(
      (call) => call.table === "order_items" && call.operation === "select",
    );
    expect(orderItemsSelect.columns).not.toContain("amazon_customization_json");
    expect(result.orderItems[0]).not.toHaveProperty("amazonCustomizationJson");
    expect(result.orderItems[0]).not.toHaveProperty("amazon_customization_json");
  });

  it("includes browser-safe workspace aliases in the bootstrap snapshot", async () => {
    // Break caught: the batch bootstrap omits aliases or leaks import diagnostics with them.
    supabaseMock.fontAliases = [{
      id: "alias-1", alias_name: "Lemonade", normalized_alias: "lemonade", font_id: "font-1",
      created_at: "2026-08-15T12:00:00.000Z", updated_at: "2026-08-15T12:00:00.000Z",
      etsy_import_diagnostics: { private: true },
      fonts: { id: "font-1", display_name: "Crushed Lemonade", archived_at: null, deleted_at: null },
    }];
    const { loadProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    const result = await loadProductionBatch({ batchId: "batch-1", workspaceId: "workspace-1" });

    expect(result.fontAliases).toEqual(expect.any(Array));
    expect(result.fontAliases[0]).toMatchObject({
      id: "alias-1", aliasName: "Lemonade", fontId: "font-1",
      font: { displayName: "Crushed Lemonade", archivedAt: null, deletedAt: null },
    });
    expect(result.fontAliases[0]).not.toHaveProperty("etsyImportDiagnostics");
  });

  it("creates order items before saving a batch that references the active order item", async () => {
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await saveProductionBatch({
      userId: null,
      snapshot: {
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "order-1",
        orderItems: [{
          id: "order-1",
          revision: 1,
          text: "Test",
          status: "captured",
          source: {},
          settings: {
            text: "Test",
            presetId: null,
            boundingSizePresetId: null,
            lines: [{ fontId: "candlepin" }],
          },
        }],
      },
    });

    const orderItemsUpsertIndex = supabaseMock.calls.findIndex((call) => call.table === "order_items" && call.operation === "upsert");
    const batchUpsertIndex = supabaseMock.calls.findIndex((call) => call.table === "production_batches" && call.operation === "update");

    expect(orderItemsUpsertIndex).toBeGreaterThanOrEqual(0);
    expect(batchUpsertIndex).toBeGreaterThanOrEqual(0);
    expect(orderItemsUpsertIndex).toBeLessThan(batchUpsertIndex);
  });

  it("only saves changed design data for scoped saves without writing batch membership", async () => {
    supabaseMock.batchItems = [{ order_item_id: "order-2", batch_position: 1, status: "active" }];
    supabaseMock.storedOrderItemIds = ["order-1", "order-2"];
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await saveProductionBatch({
      userId: "user-1",
      changedOrderItemIds: ["order-2"],
      snapshot: {
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "order-2",
        orderItems: [
          {
            id: "order-1",
            revision: 7,
            text: "Unchanged",
            status: "captured",
            source: {},
            settings: {
              text: "Unchanged",
              presetId: null,
              boundingSizePresetId: null,
              lines: [{ fontId: "candlepin" }],
            },
          },
          {
            id: "order-2",
            revision: 3,
            text: "Changed",
            status: "captured",
            source: {},
            settings: {
              text: "Changed",
              presetId: null,
              boundingSizePresetId: null,
              lines: [{ fontId: "candlepin" }],
            },
          },
        ],
      },
    });

    const orderItemsUpsert = supabaseMock.calls.find((call) => call.table === "order_items" && call.operation === "upsert");
    const designsUpsert = supabaseMock.calls.find((call) => call.table === "designs" && call.operation === "upsert");
    const batchItemsDelete = supabaseMock.calls.find((call) => call.table === "batch_items" && call.operation === "delete");
    const batchItemsUpsert = supabaseMock.calls.find((call) => call.table === "batch_items" && call.operation === "upsert");
    const batchItemsInsert = supabaseMock.calls.find((call) => call.table === "batch_items" && call.operation === "insert");

    expect(orderItemsUpsert.payload).toHaveLength(1);
    expect(orderItemsUpsert.payload[0]).toMatchObject({ id: "order-2", revision: 4 });
    expect(designsUpsert.payload).toHaveLength(1);
    expect(designsUpsert.payload[0]).toMatchObject({ order_item_id: "order-2", revision: 4 });
    expect(batchItemsDelete).toBeUndefined();
    expect(batchItemsUpsert).toBeUndefined();
    expect(batchItemsInsert).toBeUndefined();
    // The response reloads only the saved item, not every stored build in the batch.
    const reloadFilter = supabaseMock.calls.findLast((call) => call.table === "batch_items" && call.operation === "in");
    expect(reloadFilter.values).toEqual(["order-2"]);
  });

  it("loads only the requested items when a save needs part of the batch", async () => {
    // Break caught: a one-item save reads every design's stored build in a large batch.
    const { loadProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await loadProductionBatch({ batchId: "batch-1", workspaceId: "workspace-1", orderItemIds: ["order-1"] });

    expect(supabaseMock.calls).toContainEqual({ table: "batch_items", operation: "in", column: "order_item_id", values: ["order-1"] });
  });

  it("returns only requested items that are still in the batch from a scoped load", async () => {
    // A scoped load reads rows by id alongside membership; an item removed from the batch must not come back.
    supabaseMock.batchItems = [{ order_item_id: "order-1", batch_position: 0, status: "active" }];
    supabaseMock.storedOrderItemIds = ["order-1", "order-2"];
    const { loadProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    const result = await loadProductionBatch({ batchId: "batch-1", workspaceId: "workspace-1", orderItemIds: ["order-1", "order-2"] });

    expect(result.orderItems.map((orderItem) => orderItem.id)).toEqual(["order-1"]);
    expect(supabaseMock.calls.filter((call) => call.operation === "in" && call.table === "order_items"))
      .toEqual([expect.objectContaining({ column: "id", values: ["order-1", "order-2"] })]);
  });

  it("skips item queries when a scoped load asks for no items", async () => {
    const { loadProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    const result = await loadProductionBatch({ batchId: "batch-1", workspaceId: "workspace-1", orderItemIds: [] });

    expect(result.orderItems).toEqual([]);
    expect(supabaseMock.calls.some((call) => ["batch_items", "order_items", "designs"].includes(call.table))).toBe(false);
  });

  it("appends an item created by a scoped save to the end of the batch", async () => {
    // Break caught: adding one design rewrote every batch row and design in the batch.
    supabaseMock.batchItems = [
      { order_item_id: "order-1", batch_position: 0, status: "active" },
      { order_item_id: "order-9", batch_position: 4, status: "completed" },
    ];
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await saveProductionBatch({
      userId: "user-1",
      changedOrderItemIds: ["order-2"],
      snapshot: {
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "order-2",
        orderItems: [{
          id: "order-2", revision: 1, text: "New", status: "captured", source: {},
          settings: { text: "New", presetId: null, boundingSizePresetId: null, lines: [{ fontId: "candlepin" }] },
        }],
      },
    });

    const batchItemsInsert = supabaseMock.calls.find((call) => call.table === "batch_items" && call.operation === "insert");
    expect(batchItemsInsert.payload).toEqual([{
      workspace_id: "workspace-1",
      batch_id: "batch-1",
      order_item_id: "order-2",
      batch_position: 5,
      status: "active",
      added_by: "user-1",
    }]);
    expect(supabaseMock.calls.some((call) => call.table === "batch_items" && ["delete", "upsert"].includes(call.operation))).toBe(false);
  });

  it("never adds an existing item to the batch through a scoped save", async () => {
    // Break caught: a stale tab's save put back an item another operator completed or removed.
    supabaseMock.batchItems = [];
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await saveProductionBatch({
      userId: "user-1",
      changedOrderItemIds: ["order-1"],
      snapshot: {
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "order-1",
        orderItems: [{
          id: "order-1", revision: 1, text: "Existing", status: "captured", source: {},
          settings: { text: "Existing", presetId: null, boundingSizePresetId: null, lines: [{ fontId: "candlepin" }] },
        }],
      },
    });

    expect(supabaseMock.calls.some((call) => call.table === "batch_items" && ["insert", "upsert", "delete"].includes(call.operation))).toBe(false);
  });

  it("updates the batch row without writing workspace_id so the visibility trigger does not run", async () => {
    // Break caught: upserting the batch row rewrote workspace_id, which fires a trigger that rebuilt
    // batch visibility for every order group in the workspace and made each save take seconds.
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await saveProductionBatch({
      userId: "user-1",
      changedOrderItemIds: [],
      snapshot: { batch: { id: "batch-1", workspaceId: "workspace-1", revision: 4 }, activeOrderItemId: "order-1", orderItems: [] },
    });

    const batchWrites = supabaseMock.calls.filter((call) => call.table === "production_batches" && call.operation !== "select");
    expect(batchWrites).toEqual([expect.objectContaining({ operation: "update" })]);
    expect(batchWrites[0].payload).not.toHaveProperty("workspace_id");
    expect(batchWrites[0].payload).not.toHaveProperty("id");
    expect(batchWrites[0].payload).toMatchObject({ active_order_item_id: "order-1", revision: 5, updated_by: "user-1" });
  });

  it("inserts the batch row when the batch does not exist yet", async () => {
    supabaseMock.updatedRows = [];
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await saveProductionBatch({
      userId: "user-1",
      changedOrderItemIds: [],
      snapshot: { batch: { id: "batch-1", workspaceId: "workspace-1" }, activeOrderItemId: null, orderItems: [] },
    });

    const insert = supabaseMock.calls.find((call) => call.table === "production_batches" && call.operation === "insert");
    expect(insert.payload).toMatchObject({ id: "batch-1", workspace_id: "workspace-1", active_order_item_id: null, updated_by: "user-1" });
  });

  it("marks each save step in order so slow saves show where the time went", async () => {
    supabaseMock.batchItems = [];
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    const mark = vi.fn();

    await saveProductionBatch({
      userId: "user-1",
      changedOrderItemIds: ["order-1"],
      mark,
      snapshot: {
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "order-1",
        orderItems: [{
          id: "order-1", revision: 1, text: "Existing", status: "captured", source: {},
          settings: { text: "Existing", presetId: null, boundingSizePresetId: null, lines: [{ fontId: "candlepin" }] },
        }],
      },
    });

    expect(mark.mock.calls.map(([name]) => name)).toEqual([
      "save.reads", "save.orderItems", "save.writes", "save.reload",
    ]);
  });

  it("does not upsert stale size guide ids that are missing from the workspace", async () => {
    supabaseMock.sizeGuides = [{ id: "size-existing" }];
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await saveProductionBatch({
      userId: "user-1",
      snapshot: {
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "order-1",
        orderItems: [
          {
            id: "order-1",
            revision: 1,
            text: "Stale Guide",
            status: "captured",
            source: {},
            settings: {
              text: "Stale Guide",
              presetId: null,
              boundingSizePresetId: "size-missing",
              lines: [{ fontId: "candlepin" }],
            },
          },
        ],
      },
    });

    const designsUpsert = supabaseMock.calls.find((call) => call.table === "designs" && call.operation === "upsert");

    expect(designsUpsert.payload[0].size_guide_id).toBeNull();
  });

  it("does not upsert preset ids that are missing from the workspace", async () => {
    supabaseMock.presets = [{ id: "preset-existing" }];
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await saveProductionBatch({
      userId: "user-1",
      snapshot: {
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "order-1",
        orderItems: [
          {
            id: "order-1",
            revision: 1,
            text: "Lungs",
            status: "captured",
            source: {},
            settings: {
              text: "Lungs",
              presetId: "preset-missing",
              boundingSizePresetId: null,
              lines: [
                {
                  kind: "fixedSvg",
                  fixedDesignId: "fixed-design-lungs",
                  fixedDesignName: "Lungs",
                  fixedDesignVersion: 1,
                  svgSizeMm: 44.5,
                  offsetXMm: 0,
                  offsetYMm: 0,
                },
              ],
            },
          },
        ],
      },
    });

    const designsUpsert = supabaseMock.calls.find((call) => call.table === "designs" && call.operation === "upsert");

    expect(designsUpsert.payload[0].preset_id).toBeNull();
  });

  it("completes order items and removes batch memberships without writing archived status", async () => {
    const { completeProductionBatch } = await import("../../api/_lib/production-batch-store.js");

    await completeProductionBatch({
      batchId: "batch-1",
      workspaceId: "workspace-1",
      userId: "user-1",
    });

    expect(supabaseMock.calls).toContainEqual({
      operation: "rpc",
      name: "complete_production_batch_fast",
      args: {
        p_workspace_id: "workspace-1",
        p_user_id: "user-1",
        p_batch_id: "batch-1",
      },
    });
    expect(supabaseMock.calls.filter((call) => call.operation !== "rpc")).toEqual([]);
  });

  it("removes one batch membership without deleting saved order or design records", async () => {
    const { removeProductionBatchItem } = await import("../../api/_lib/production-batch-store.js");

    await removeProductionBatchItem({
      batchId: "batch-1",
      orderItemId: "order-1",
      workspaceId: "workspace-1",
      userId: "user-1",
    });

    const batchUpdate = supabaseMock.calls.find((call) => call.table === "production_batches" && call.operation === "update");
    const batchItemsDelete = supabaseMock.calls.find((call) => call.table === "batch_items" && call.operation === "delete");
    const archivedWrite = supabaseMock.calls.find((call) => JSON.stringify(call.payload || {}).includes("archived"));
    const orderItemsDelete = supabaseMock.calls.find((call) => call.table === "order_items" && call.operation === "delete");
    const designsDelete = supabaseMock.calls.find((call) => call.table === "designs" && call.operation === "delete");

    expect(batchUpdate.payload).toMatchObject({
      active_order_item_id: null,
      updated_by: "user-1",
    });
    expect(batchItemsDelete).toBeDefined();
    expect(archivedWrite).toBeUndefined();
    expect(orderItemsDelete).toBeUndefined();
    expect(designsDelete).toBeUndefined();
  });
});

describe("explicit production color updates", () => {
  const snapshot = (colorName) => ({
    batch: { id: "batch-1", workspaceId: "workspace-1" },
    orderItems: [{ id: "order-1", revision: 1, text: "TUTOR\nMENTOR", source: { colorName }, settings: { lines: [] } }],
  });
  it.each(["", "Stale Blue", undefined])("preserves stored color during design saves with snapshot color %s", async (colorName) => {
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    await saveProductionBatch({ snapshot: snapshot(colorName), userId: "user-1" });
    const row = supabaseMock.calls.find(c => c.table === "order_items" && c.operation === "upsert").payload[0];
    expect(row.imported_color).toBe("Hot Pink");
    expect(row.source_json.colorName).toBe("Hot Pink");
    expect(row.source_json.unmatchedOptions).toEqual([{ name: "Badge Shape", value: "Rectangle" }]);
  });
  it.each([
    [{ orderItemId: "order-1", action: "set", colorName: " Purple " }, "Purple"],
    [{ orderItemId: "order-1", action: "clear" }, null],
  ])("applies explicit color update %j", async (update, expected) => {
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    await saveProductionBatch({ snapshot: snapshot("Stale Blue"), userId: "user-1", colorUpdates: [update] });
    const row = supabaseMock.calls.find(c => c.table === "order_items" && c.operation === "upsert").payload[0];
    expect(row.imported_color).toBe(expected);
    expect(row.source_json.colorName).toBe(expected || "");
  });
  it.each(["complete", "open"])("keeps an order item %s when its design is saved", async (status) => {
    supabaseMock.storedStatus = status;
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    await saveProductionBatch({ snapshot: snapshot("Hot Pink"), userId: "user-1" });
    const row = supabaseMock.calls.find(c => c.table === "order_items" && c.operation === "upsert").payload[0];
    expect(row.status).toBe(status);
  });
  it("does not restore a cleared color on a later stale save", async () => {
    supabaseMock.storedColor = null;
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    await saveProductionBatch({ snapshot: snapshot("Hot Pink"), userId: "user-1" });
    const row = supabaseMock.calls.find(c => c.table === "order_items" && c.operation === "upsert").payload[0];
    expect(row.imported_color).toBeNull();
    expect(row.source_json.colorName).toBe("");
  });
  it("rejects blank set requests instead of silently clearing color", async () => {
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    await expect(saveProductionBatch({ snapshot: snapshot(""), colorUpdates: [{ orderItemId: "order-1", action: "set", colorName: " " }] })).rejects.toMatchObject({ statusCode: 400 });
    expect(supabaseMock.calls.some(c => c.operation === "upsert")).toBe(false);
  });
});

describe("explicit production text color updates", () => {
  const snapshot = (textColorName) => ({
    batch: { id: "batch-1", workspaceId: "workspace-1" },
    orderItems: [{ id: "order-1", revision: 1, text: "TUTOR", source: { colorName: "Hot Pink", textColorName }, settings: { lines: [] } }],
  });
  const savedRow = () => supabaseMock.calls.find(c => c.table === "order_items" && c.operation === "upsert").payload[0];

  it.each(["", "Stale Red", undefined])("preserves stored text color during design saves with snapshot text color %s", async (textColorName) => {
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    await saveProductionBatch({ snapshot: snapshot(textColorName), userId: "user-1" });
    expect(savedRow()).toMatchObject({ text_color: "Navy Blue", source_json: { textColorName: "Navy Blue" } });
  });
  it.each([
    [{ orderItemId: "order-1", action: "set", textColorName: " Gold " }, "Gold"],
    [{ orderItemId: "order-1", action: "clear" }, null],
  ])("applies explicit text color update %j without touching color", async (update, expected) => {
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    await saveProductionBatch({ snapshot: snapshot("Stale Red"), userId: "user-1", textColorUpdates: [update] });
    expect(savedRow()).toMatchObject({ text_color: expected, imported_color: "Hot Pink",
      source_json: { textColorName: expected || "", colorName: "Hot Pink" } });
    const rpc = supabaseMock.calls.find(c => c.operation === "rpc" && c.name === "save_production_order_items");
    if (rpc) expect(rpc.args.p_text_color_updates).toEqual([update.action === "clear" ? update : { ...update, textColorName: "Gold" }]);
  });
  it.each([
    [{ orderItemId: "order-1", action: "set", textColorName: " " }],
    [{ orderItemId: "other", action: "clear" }],
    [{ orderItemId: "order-1", action: "clear", textColorName: "Gold" }],
    [{ orderItemId: "order-1", action: "clear" }, { orderItemId: "order-1", action: "clear" }],
  ])("rejects invalid or unscoped text color intent %j before persistence", async (...updates) => {
    const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
    await expect(saveProductionBatch({ snapshot: snapshot(""), textColorUpdates: updates })).rejects.toMatchObject({ statusCode: 400 });
    expect(supabaseMock.calls.some(c => c.operation === "rpc" || c.operation === "upsert")).toBe(false);
  });
});

it.each([
  [{ orderItemId: "other", action: "clear" }],
  [{ orderItemId: "order-1", action: "clear", colorName: "Pink" }],
  [{ orderItemId: "order-1", action: "clear" }, { orderItemId: "order-1", action: "clear" }],
  [{ orderItemId: "order-1", action: "invalid" }],
])("rejects invalid or unscoped color intent %j before persistence", async (...updates) => {
  const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
  await expect(saveProductionBatch({ snapshot: { batch: { workspaceId: "workspace-1" }, orderItems: [{ id: "order-1" }] }, colorUpdates: updates })).rejects.toMatchObject({ statusCode: 400 });
  expect(supabaseMock.calls.some(c => c.operation === "rpc" || c.operation === "upsert")).toBe(false);
});
it.each(["PT409", "40001"])("reports %s revision conflicts without saving the rest of the batch", async (code) => {
  supabaseMock.rpcError = { code };
  const { saveProductionBatch } = await import("../../api/_lib/production-batch-store.js");
  await expect(saveProductionBatch({ snapshot: { batch: { workspaceId: "workspace-1" }, orderItems: [{ id: "order-1" }] } })).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
  expect(supabaseMock.calls.some(c => c.table === "production_batches" && c.operation === "upsert")).toBe(false);
  expect(supabaseMock.calls.filter(c => c.operation === "rpc")).toHaveLength(1);
  expect(supabaseMock.calls.some(c => c.table === "designs" && c.operation === "upsert")).toBe(false);
});
