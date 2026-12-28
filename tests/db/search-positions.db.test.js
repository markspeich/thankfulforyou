import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSearchPositions } from "../../api/_lib/search-positions.js";
import { createSearchPositionsStore } from "../../api/_lib/search-positions-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

let admin, store;
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const must = (result) => { expect(result.error).toBeNull(); return result.data; };

beforeAll(async () => {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL || "")) throw new Error("Search position DB tests require local Supabase.");
  admin = createSupabaseAdminClient();
  store = createSearchPositionsStore({ supabase: admin });
  must(await admin.from("workspaces").insert([{ id: workspaceId, name: "Search positions" }, { id: otherWorkspaceId, name: "Other positions" }]));
});
afterAll(async () => { if (admin) await admin.from("workspaces").delete().in("id", [workspaceId, otherWorkspaceId]); });

describe("search positions persistence", () => {
  it("keeps settings and keywords, with who added them first", async () => {
    expect(await store.getSettings({ workspaceId })).toEqual({ cap: 800, weeklyOn: false, problem: null });
    await store.saveSettings({ workspaceId, cap: 900 });
    await store.saveSettings({ workspaceId, weeklyOn: true, problem: "Stopped" });
    await store.saveSettings({ workspaceId, problem: null });
    expect(await store.getSettings({ workspaceId })).toMatchObject({ cap: 900, weeklyOn: true, problem: null });
    const [mark, claude] = [randomUUID(), randomUUID()];
    await store.addKeywords({ workspaceId, addedBy: mark, keywords: ["100% nurse, (gift) \"a\"", "rn badge"] });
    await store.addKeywords({ workspaceId, addedBy: claude, keywords: ["rn badge", "cow reel"] });
    expect((await store.listKeywords({ workspaceId })).map(({ keyword, addedBy }) => [keyword, addedBy === mark])).toEqual([["100% nurse, (gift) \"a\"", true], ["rn badge", true], ["cow reel", false]]);
    // The order they were sent in stays.
    await store.addKeywords({ workspaceId: otherWorkspaceId, addedBy: claude, keywords: ["z", "a"] });
    expect((await store.listKeywords({ workspaceId: otherWorkspaceId })).map(({ keyword }) => keyword)).toEqual(["z", "a"]);
    await store.removeKeywords({ workspaceId, keywords: ["100% nurse, (gift) \"a\"", "cow reel", "never there"] });
    expect(await store.listKeywords({ workspaceId })).toHaveLength(1);
    expect(await store.listKeywords({ workspaceId: otherWorkspaceId })).toHaveLength(2);
  });

  it("runs whole checks of over 1,000 keywords and reads their history", async () => {
    await store.saveSettings({ workspaceId, cap: 5000, weeklyOn: true });
    let time = new Date();
    let place = 9;
    const sent = [];
    const words = Array.from({ length: 1100 }, (_, index) => `word ${index}`);
    const service = createSearchPositions({
      env: {}, now: () => time, store: createSearchPositionsStore({ supabase: admin, now: () => time.toISOString() }),
      readListings: async () => [{ sku: "RN", asin: "B1", title: "Nurse reel" }], changeStore: { isConfirmer: async () => true, namesFor: async () => new Map() },
      client: {
        getBalance: async () => 100_000_000,
        postSearches: async (keywords) => { sent.push(...keywords); return keywords.map((keyword) => (keyword === "word 7" ? { problem: "Bad keyword" } : { taskId: keyword, costMicros: 1500 })); },
        getSearch: async (keyword) => ({ checkedAt: time.toISOString(), items: [{ asin: "OTHER", isAd: false, position: 1, overall: 1 }, ...(keyword === "rn badge" ? [{ asin: "B1", isAd: false, position: place, overall: place }] : [])] }),
      },
    });
    await store.addKeywords({ workspaceId, addedBy: randomUUID(), keywords: words });
    const step = () => { time = new Date(time.getTime() + 600_000); return service.update({ workspaceId }); };
    expect(await step()).toEqual({ action: "working", error: null });
    expect(sent).toHaveLength(50);
    // A second check can't be opened beside this one.
    expect(await store.addRun({ workspaceId, isFirst: false, keywords: ["x"] })).toBeNull();
    expect(await step()).toEqual({ action: "finished", error: null });
    place = 4;
    expect(await step()).toEqual({ action: "working", error: null });
    expect(sent).toHaveLength(50 + 1101);
    expect(await step()).toEqual({ action: "finished", error: null });
    const view = await service.read({ workspaceId, userId: "u" });
    expect(view.rows).toHaveLength(1101);
    expect(view).toMatchObject({ open: null, run: { isFirst: false, keywordCount: 1101 }, trackedCount: 1101 });
    expect(view.rows.find(({ keyword }) => keyword === "rn badge")).toMatchObject({ isTracked: true, listings: [{ asin: "B1", normal: 4, previousNormal: 9 }] });
    expect(view.rows.find(({ keyword }) => keyword === "word 7")).toMatchObject({ status: "failed", message: "Bad keyword" });
    const history = await service.readHistory({ workspaceId, listing: "RN" });
    expect(history.count).toBe(2);
    expect(history.rows.map(({ keyword, positions }) => [keyword, positions[0].normal])).toEqual([["rn badge", 4], ["rn badge", 9]]);
    // Other sellers' products are never saved.
    expect(JSON.stringify(must(await admin.from("amazon_search_checks").select("positions").eq("workspace_id", workspaceId).neq("positions", "[]")))).not.toContain("OTHER");
  }, 60_000);

  it("hands out each paid search once and gives up only on old ones", async () => {
    const run = await store.addRun({ workspaceId: otherWorkspaceId, isFirst: true, keywords: ["a", "b", "c"] });
    const claims = await Promise.all([store.claimQueued({ runId: run.id, limit: 3 }), store.claimQueued({ runId: run.id, limit: 3 })]);
    expect(claims.flat()).toHaveLength(3);
    await store.requeue({ ids: [claims.flat()[0].id] });
    await store.failOpen({ runId: run.id, status: "sending", before: "2020-01-01T00:00:00Z", message: "Old" });
    expect(await store.countOpen({ runId: run.id })).toBe(3);
    await store.failOpen({ runId: run.id, status: "sending", message: "Old" });
    expect(await store.countOpen({ runId: run.id })).toBe(1);
  });

  it("is closed to the browser", async () => {
    const { createClient } = await import("@supabase/supabase-js");
    const browser = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
    for (const table of ["settings", "keywords", "runs", "checks"]) expect((await browser.from(`amazon_search_${table}`).select("workspace_id")).error).not.toBeNull();
  });
});
