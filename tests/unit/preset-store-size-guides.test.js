import { beforeEach, expect, it, vi } from "vitest";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const tables = {};

// In-memory tables with the database's unique (workspace_id, name) rule on size_guides.
function from(name) {
  const rows = tables[name] ||= new Map();
  const result = { data: [...rows.values()], error: null };
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    order: () => query,
    delete: () => query,
    insert: async () => ({ error: null }),
    upsert: async (incoming) => {
      const next = new Map(rows);
      for (const row of incoming) {
        if (name === "size_guides" && [...next.values()].some((other) => other.id !== row.id && other.name === row.name)) {
          return { error: { code: "23505", message: "duplicate key value" } };
        }
        next.set(row.id, row);
      }
      next.forEach((row, id) => rows.set(id, row));
      return { error: null };
    },
    then: (resolve) => resolve(result),
  };
  return query;
}

vi.mock("../../api/_lib/supabase-admin.js", () => ({ createSupabaseAdminClient: () => ({ from }) }));

const { loadPresetSnapshot, savePresetSnapshot } = await import("../../api/_lib/preset-store.js");

function guide(id, label, name) {
  const [widthIn, heightIn] = label.split(" x ").map(Number);
  return { id, label, ...(name ? { name } : {}), max: { widthIn, heightIn }, min: { widthIn, heightIn } };
}

function snapshot(sizePresets) {
  return { version: 1, defaultPresetId: "preset-a", sizePresets, presets: [{ id: "preset-a", name: "A" }] };
}

beforeEach(() => {
  Object.values(tables).forEach((rows) => rows.clear());
});

it("saves a size guide changed to the same dimensions as another guide", async () => {
  // Rows saved before the id was stored with the label.
  await from("size_guides").upsert([
    { id: "size-a", name: "2 x 0.6", max_width_in: 2, max_height_in: 0.6, min_width_in: 2, min_height_in: 0.6 },
    { id: "size-b", name: "1.3 x 0.6", max_width_in: 1.3, max_height_in: 0.6, min_width_in: 1.3, min_height_in: 0.6 },
  ]);
  const guides = [guide("size-a", "2 x 0.6", "Oval"), guide("size-b", "2 x 0.6")];

  await savePresetSnapshot(WORKSPACE_ID, snapshot(guides));

  expect((await loadPresetSnapshot(WORKSPACE_ID)).snapshot.sizePresets).toEqual(guides);
});

it("loads the plain label of a guide saved before the id was stored with it", async () => {
  await savePresetSnapshot(WORKSPACE_ID, snapshot([]));
  await from("size_guides").upsert([
    { id: "size-a", name: "2 x 0.6", max_width_in: 2, max_height_in: 0.6, min_width_in: 2, min_height_in: 0.6 },
  ]);

  expect((await loadPresetSnapshot(WORKSPACE_ID)).snapshot.sizePresets[0].label).toBe("2 x 0.6");
});
