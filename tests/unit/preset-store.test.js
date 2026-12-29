import { beforeEach, expect, it, vi } from "vitest";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const tables = {};

// In-memory tables with the database's unique (workspace_id, name) rule on size_guides.
function from(name) {
  const rows = tables[name] ||= new Map();
  const filters = [];
  let deleting = false;
  let changes = null;
  const query = {
    select: () => query,
    eq: (column, value) => {
      filters.push((row) => row[column] === undefined || row[column] === value);
      return query;
    },
    in: () => query,
    order: () => query,
    delete: () => {
      deleting = true;
      return query;
    },
    update: (values) => {
      changes = values;
      return query;
    },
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
    then: (resolve) => {
      const data = [...rows.values()].filter((row) => filters.every((matches) => matches(row)));
      if (deleting) data.forEach((row) => rows.delete(row.id));
      if (changes) data.forEach((row) => rows.set(row.id, { ...row, ...changes }));
      resolve({ data, count: data.length, error: null });
    },
  };
  return query;
}

vi.mock("../../api/_lib/supabase-admin.js", () => ({ createSupabaseAdminClient: () => ({ from }) }));

const { deletePreset, deleteSizeGuide, loadPresetSnapshot, savePresetSnapshot } = await import("../../api/_lib/preset-store.js");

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

it("deletes an unused size guide and refuses one that presets or designs use", async () => {
  await savePresetSnapshot(WORKSPACE_ID, {
    ...snapshot([guide("size-a", "1 x 1"), guide("size-b", "2 x 1"), guide("size-c", "3 x 1")]),
    presets: [{ id: "preset-a", name: "A", globalDefaults: { boundingSizePresetId: "size-a" } }],
  });
  await from("designs").upsert([{ id: "design-1", workspace_id: WORKSPACE_ID, size_guide_id: "size-b" }]);

  await expect(deleteSizeGuide(WORKSPACE_ID, "size-a")).rejects.toThrow("used by 1 preset and");
  await expect(deleteSizeGuide(WORKSPACE_ID, "size-b")).rejects.toThrow("used by 1 saved design and");
  await expect(deleteSizeGuide(WORKSPACE_ID, "size-2-2x1-5")).rejects.toThrow("default size guide");
  await deleteSizeGuide(WORKSPACE_ID, "size-c");

  const { sizePresets } = (await loadPresetSnapshot(WORKSPACE_ID)).snapshot;
  expect(sizePresets.map((preset) => preset.id)).toEqual(["size-a", "size-b"]);
});

it("deletes a preset, hands the default to another one and keeps the last preset", async () => {
  await savePresetSnapshot(WORKSPACE_ID, {
    ...snapshot([]),
    presets: [{ id: "preset-a", name: "A" }, { id: "preset-b", name: "B" }],
  });

  await deletePreset(WORKSPACE_ID, "preset-a");

  const saved = (await loadPresetSnapshot(WORKSPACE_ID)).snapshot;
  expect(saved.presets.map((preset) => preset.id)).toEqual(["preset-b"]);
  expect(tables.presets.get("preset-b").is_default).toBe(true);
  await expect(deletePreset(WORKSPACE_ID, "preset-b")).rejects.toThrow("At least one preset");
});
