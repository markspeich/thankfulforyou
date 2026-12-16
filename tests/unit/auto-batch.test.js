import { describe, expect, it, vi } from "vitest";
import { planAutoBatch, runAutoBatch } from "../../api/_lib/auto-batch.js";

const batchIds = { acrylic: "batch-a", printed: "batch-p" };

describe("planAutoBatch", () => {
  it("sends each open item to the batch for its production type", () => {
    const plan = planAutoBatch({
      batchIds,
      items: [
        { id: "1", orderNumber: "100", productionTags: ["Laser Cut Acrylic"], listingKey: "listing:a" },
        { id: "2", orderNumber: "101", productionTags: ["3d Printed"], listingKey: "listing:b" },
        { id: "3", orderNumber: "102", productionTags: [], listingKey: "listing:p" },
        { id: "4", orderNumber: "102", productionTags: null, listingKey: "listing:a2" },
      ],
      listingMethods: new Map([["listing:p", "printed"], ["listing:a2", "acrylic"]]),
    });
    expect(plan.acrylic).toEqual({ itemIds: ["1", "4"], orders: ["100", "102"] });
    expect(plan.printed).toEqual({ itemIds: ["2", "3"], orders: ["101", "102"] });
    expect(plan.skippedUnknown.itemCount).toBe(0);
  });

  it("skips items already in a batch and items with no production type", () => {
    const plan = planAutoBatch({
      batchIds,
      inBatchItemIds: new Set(["1"]),
      items: [
        { id: "1", orderNumber: "100", productionTags: ["Laser Cut Acrylic"] },
        { id: "2", orderNumber: "101", productionTags: [] },
        { id: "3", orderNumber: "103", productionTags: ["Laser Cut Acrylic", "3d Printed"] },
      ],
    });
    expect(plan.acrylic.itemIds).toEqual([]);
    expect(plan.printed.itemIds).toEqual([]);
    expect(plan.skippedUnknown).toEqual({ itemCount: 2, orders: ["101", "103"] });
  });

  it("skips items whose batch is not open", () => {
    const plan = planAutoBatch({
      batchIds: { acrylic: "batch-a", printed: "" },
      items: [{ id: "2", orderNumber: "101", productionTags: ["3d Printed"] }],
    });
    expect(plan.printed.itemIds).toEqual([]);
    expect(plan.skippedNoBatch).toEqual({ itemCount: 1, orders: ["101"] });
  });
});

function fakeSupabase({ items, batches, memberships, methods = [] }) {
  const tables = {
    order_items: items,
    production_batches: batches,
    batch_items: memberships,
    listing_production_methods: methods,
  };
  return {
    from(table) {
      let rows = [...tables[table]];
      const query = {
        select: () => query,
        eq: (column, value) => { rows = rows.filter((row) => row[column] === value); return query; },
        in: (column, values) => { rows = rows.filter((row) => values.includes(row[column])); return query; },
        order: () => query,
        range: (from, to) => Promise.resolve({ data: rows.slice(from, to + 1), error: null }),
        then: (resolve) => resolve({ data: rows, error: null }),
      };
      return query;
    },
  };
}

describe("runAutoBatch", () => {
  it("adds acrylic and printed items to their own batches and reports existing items", async () => {
    const supabase = fakeSupabase({
      items: [
        { id: "1", workspace_id: "w", status: "open", order_number: "100", production_tags: ["Laser Cut Acrylic"], listing_id: null, sku: null },
        { id: "2", workspace_id: "w", status: "open", order_number: "101", production_tags: ["3d Printed"], listing_id: null, sku: null },
        { id: "3", workspace_id: "w", status: "open", order_number: "102", production_tags: [], listing_id: "9", sku: null },
        { id: "4", workspace_id: "w", status: "open", order_number: "103", production_tags: ["Laser Cut Acrylic"], listing_id: null, sku: null },
        { id: "5", workspace_id: "w", status: "open", order_number: "104", production_tags: ["Laser Cut Acrylic"], listing_id: null, sku: null },
        { id: "6", workspace_id: "w", status: "open", order_number: "", production_tags: ["3d Printed"], listing_id: null, sku: null },
      ],
      batches: [
        { id: "batch-a", workspace_id: "w", kind: "acrylic" },
        { id: "batch-p", workspace_id: "w", kind: "printed" },
      ],
      memberships: [{ batch_id: "batch-a", order_item_id: "4", workspace_id: "w", status: "active" }],
    });
    const addItems = vi.fn(async ({ orderItemIds }) => ({ addedOrderItemIds: orderItemIds }));
    const result = await runAutoBatch({
      workspaceId: "w", userId: "u", acrylicBatchId: "batch-a", printedBatchId: "batch-p", supabase, addItems,
      orderIds: ["order:100", "order:101", "order:102", "order:103", "item:6"],
    });
    // Order 104 was not checked, so it is left alone.
    expect(addItems).toHaveBeenCalledWith(expect.objectContaining({ batchId: "batch-a", orderItemIds: ["1"] }));
    expect(addItems).toHaveBeenCalledWith(expect.objectContaining({ batchId: "batch-p", orderItemIds: ["2", "6"] }));
    expect(result.acrylic).toMatchObject({ existingItemCount: 1, itemCount: 1, orderCount: 1 });
    expect(result.printed).toMatchObject({ existingItemCount: 0, itemCount: 2 });
    expect(result.skippedUnknown).toMatchObject({ itemCount: 1, orders: ["102"] });
    expect(result.added).toEqual({ acrylic: ["1"], printed: ["2", "6"] });
  });

  it("ignores a batch id that is not this workspace's batch of that kind", async () => {
    const supabase = fakeSupabase({
      items: [{ id: "1", workspace_id: "w", status: "open", order_number: "100", production_tags: ["3d Printed"] }],
      batches: [{ id: "batch-a", workspace_id: "w", kind: "acrylic" }],
      memberships: [],
    });
    const addItems = vi.fn();
    const result = await runAutoBatch({ workspaceId: "w", acrylicBatchId: "batch-a", printedBatchId: "batch-a", orderIds: ["order:100"], supabase, addItems });
    expect(addItems).not.toHaveBeenCalled();
    expect(result.skippedNoBatch.orders).toEqual(["100"]);
  });
});
