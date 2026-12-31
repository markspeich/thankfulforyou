import { describe, expect, it } from "vitest";
import {
  closeFinishedOrderItems,
  planFinishedOrderItemClosures,
} from "../../api/_lib/close-finished-order-items.js";

// Minimal stand-in for the supabase-js query builder over in-memory tables.
function createFakeSupabase(tables) {
  const updates = [];
  return {
    updates,
    from(table) {
      const filters = [];
      let patch = null;
      const builder = {
        select() { return builder; },
        update(values) { patch = values; return builder; },
        eq(column, value) { filters.push((row) => row[column] === value); return builder; },
        in(column, values) { filters.push((row) => values.includes(row[column])); return builder; },
        then(resolve, reject) {
          try {
            const rows = (tables[table] || []).filter((row) => filters.every((test) => test(row)));
            if (patch) {
              rows.forEach((row) => Object.assign(row, patch));
              updates.push({ table, patch, ids: rows.map((row) => row.id) });
            }
            resolve({ data: rows.map((row) => ({ ...row })), error: null });
          } catch (error) {
            reject(error);
          }
        },
      };
      return builder;
    },
  };
}

describe("planFinishedOrderItemClosures", () => {
  it("completes shipped orders, skips cancelled or refunded ones, and holds only cancelled items that are batched", () => {
    const plan = planFinishedOrderItemClosures({
      openItems: [
        { id: "a1", order_number: "1001" },
        { id: "a2", order_number: "1001" },
        { id: "b1", order_number: "1002" },
        { id: "c1", order_number: "1003" },
        { id: "d1", order_number: "1004" },
        { id: "e1", order_number: "1005" },
        { id: "f1", order_number: "1006" },
      ],
      salesOrders: [
        { order_number: "1001", status: "shipped" },
        { order_number: "1002", status: "canceled" },
        { order_number: "1003", status: "refunded" },
        { order_number: "1004", status: "paid" },
        { order_number: "1005", status: "shipped" },
        { order_number: "1006", status: "canceled" },
      ],
      batchedItemIds: new Set(["e1", "f1"]),
    });
    expect(plan.closures).toEqual({ complete: ["a1", "a2", "e1"], skipped: ["b1", "c1"] });
    expect(plan.shippedOrders).toEqual(["1001", "1005"]);
    expect(plan.canceledOrders).toEqual(["1002", "1003"]);
    expect(plan.heldInBatchOrders).toEqual(["1006"]);
  });
});

describe("closeFinishedOrderItems", () => {
  function tables() {
    return {
      order_items: [
        { id: "a1", workspace_id: "ws", order_number: "1001", status: "open" },
        { id: "b1", workspace_id: "ws", order_number: "1002", status: "open" },
        { id: "c1", workspace_id: "ws", order_number: "1003", status: "open" },
        { id: "d1", workspace_id: "ws", order_number: "1004", status: "skipped" },
        { id: "x1", workspace_id: "other", order_number: "1001", status: "open" },
      ],
      sales_orders: [
        { workspace_id: "ws", order_number: "1001", status: "shipped" },
        { workspace_id: "ws", order_number: "1002", status: "canceled" },
        { workspace_id: "ws", order_number: "1003", status: "paid" },
        { workspace_id: "ws", order_number: "1004", status: "shipped" },
      ],
      batch_items: [],
    };
  }

  it("closes only this workspace's open items whose order shipped or was cancelled", async () => {
    const data = tables();
    const supabase = createFakeSupabase(data);
    const result = await closeFinishedOrderItems({
      workspaceId: "ws",
      supabase,
      now: () => new Date("2026-12-20T15:00:00.000Z"),
    });
    expect(result).toEqual({
      checkedOrders: 3,
      closedItems: 2,
      shippedOrders: ["1001"],
      canceledOrders: ["1002"],
      heldInBatchOrders: [],
    });
    const status = Object.fromEntries(data.order_items.map((row) => [row.id, row.status]));
    expect(status).toEqual({ a1: "complete", b1: "skipped", c1: "open", d1: "skipped", x1: "open" });
    expect(data.order_items[0].updated_at).toBe("2026-12-20T15:00:00.000Z");
  });

  it("completes a shipped item in an active batch without touching its membership, and holds a cancelled one", async () => {
    const data = tables();
    data.batch_items.push(
      { workspace_id: "ws", order_item_id: "a1", status: "active" },
      { workspace_id: "ws", order_item_id: "b1", status: "active" },
    );
    const supabase = createFakeSupabase(data);
    const result = await closeFinishedOrderItems({ workspaceId: "ws", supabase });
    expect(result.shippedOrders).toEqual(["1001"]);
    expect(result.heldInBatchOrders).toEqual(["1002"]);
    expect(data.order_items.find((row) => row.id === "a1").status).toBe("complete");
    expect(data.order_items.find((row) => row.id === "b1").status).toBe("open");
    expect(data.batch_items.every((row) => row.status === "active")).toBe(true);
    expect(supabase.updates.every((update) => update.table === "order_items")).toBe(true);
  });

  it("writes nothing on a dry run", async () => {
    const data = tables();
    const supabase = createFakeSupabase(data);
    const result = await closeFinishedOrderItems({ workspaceId: "ws", supabase, dryRun: true });
    expect(result.closedItems).toBe(2);
    expect(supabase.updates).toEqual([]);
    expect(data.order_items.every((row) => row.id === "d1" || row.status === "open")).toBe(true);
  });
});
