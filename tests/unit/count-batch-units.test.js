import { expect, it, vi } from "vitest";

const tables = {
  production_batches: [
    { id: "old", workspace_id: "w", kind: "acrylic", updated_at: "2026-01-01" },
    { id: "acrylic", workspace_id: "w", kind: "acrylic", updated_at: "2026-02-01" },
    { id: "printed", workspace_id: "w", kind: "printed", updated_at: "2026-02-01" },
  ],
  batch_items: [
    { batch_id: "old", workspace_id: "w", order_item_id: "i4", status: "active" },
    { batch_id: "acrylic", workspace_id: "w", order_item_id: "i1", status: "active" },
    { batch_id: "acrylic", workspace_id: "w", order_item_id: "i2", status: "active" },
    { batch_id: "acrylic", workspace_id: "w", order_item_id: "i3", status: "archived" },
  ],
  order_items: [1, 2, 3, 4].map((number) => ({ id: `i${number}`, workspace_id: "w", quantity: number * 10 })),
};

vi.mock("../../api/_lib/supabase-admin.js", () => ({
  createSupabaseAdminClient: () => ({
    from(table) {
      let rows = [...tables[table]];
      const query = {
        select: () => query,
        eq(column, value) { rows = rows.filter((row) => row[column] === value); return query; },
        neq(column, value) { rows = rows.filter((row) => row[column] !== value); return query; },
        in(column, values) { rows = rows.filter((row) => values.includes(row[column])); return query; },
        order(column) { rows.sort((first, second) => second[column].localeCompare(first[column])); return query; },
        limit(count) { rows = rows.slice(0, count); return query; },
        maybeSingle: async () => ({ data: rows[0] || null, error: null }),
        then: (resolve) => resolve({ data: rows, error: null }),
      };
      return query;
    },
  }),
}));

it("adds up the quantities in the newest acrylic batch and the 3D printed batch", async () => {
  const { countBatchUnits } = await import("../../api/_lib/production-batch-store.js");
  expect(await countBatchUnits({ workspaceId: "w" })).toEqual({ acrylic: 30, printed: 0 });
  expect(await countBatchUnits({ workspaceId: "other" })).toEqual({ acrylic: 0, printed: 0 });
});
