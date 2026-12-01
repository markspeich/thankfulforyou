import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { loadPresetSnapshot, savePresetSnapshot } from "../../api/_lib/preset-store.js";
import { loadProductionBatch, saveProductionBatch } from "../../api/_lib/production-batch-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

function requireLocalSupabase() {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(process.env.SUPABASE_URL || "")) {
    throw new Error("This test requires the worktree's isolated local Supabase.");
  }
}

test("presets store the uppercase default in a disposable workspace", async () => {
  requireLocalSupabase();
  const supabase = createSupabaseAdminClient();
  const workspaceId = randomUUID();
  const presetIds = [`preset-caps-${randomUUID()}`, `preset-plain-${randomUUID()}`];
  expect((await supabase.from("workspaces").insert({ id: workspaceId, name: "Disposable uppercase preset test" })).error)
    .toBeNull();
  try {
    await savePresetSnapshot(workspaceId, {
      version: 1,
      defaultPresetId: presetIds[0],
      presets: presetIds.map((id, index) => ({
        schemaVersion: 1,
        id,
        name: index ? "Plain" : "Caps",
        globalDefaults: { backingMm: 3.1, weldExportedDesign: true, ...(index ? {} : { uppercaseText: true }) },
        lineDefaults: {},
        lineRules: [{ match: { kind: "all" }, settings: {} }],
        fixedItems: [],
        listingAssignments: [],
      })),
      sizePresets: [],
    });
    const loaded = await loadPresetSnapshot(workspaceId);
    const byId = new Map(loaded.snapshot.presets.map((preset) => [preset.id, preset]));
    expect(byId.get(presetIds[0]).globalDefaults.uppercaseText).toBe(true);
    expect(byId.get(presetIds[1]).globalDefaults.uppercaseText).toBe(false);
  } finally {
    const { error } = await supabase.from("workspaces").delete().eq("id", workspaceId);
    if (error) throw error;
  }
});

test("designs keep an explicit uppercase choice and leave an unset one null", async () => {
  requireLocalSupabase();
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  const batchId = randomUUID();
  const itemIds = [randomUUID(), randomUUID(), randomUUID()];
  const supabase = createSupabaseAdminClient();
  try {
    await saveProductionBatch({ userId: null, snapshot: {
      batch: { id: batchId, workspaceId, name: "Disposable uppercase design test" },
      activeOrderItemId: itemIds[0],
      orderItems: itemIds.map((id, index) => ({
        id, text: "Ada", revision: 1, status: "in-progress",
        source: { orderNumber: id, quantity: "1" },
        settings: { uppercaseText: [true, false, undefined][index], lines: [] },
      })),
    } });
    const { data, error } = await supabase.from("designs").select("order_item_id, uppercase_text").in("order_item_id", itemIds);
    expect(error).toBeNull();
    const stored = new Map(data.map((row) => [row.order_item_id, row.uppercase_text]));
    expect(itemIds.map((id) => stored.get(id))).toEqual([true, false, null]);
    const loaded = await loadProductionBatch({ workspaceId, batchId });
    const loadedById = new Map(loaded.orderItems.map((item) => [item.id, item.settings.uppercaseText]));
    expect(itemIds.map((id) => loadedById.get(id))).toEqual([true, false, null]);
  } finally {
    const batchCleanup = await supabase.from("production_batches").delete().eq("id", batchId);
    const itemCleanup = await supabase.from("order_items").delete().in("id", itemIds);
    if (batchCleanup.error || itemCleanup.error) throw batchCleanup.error || itemCleanup.error;
  }
});
