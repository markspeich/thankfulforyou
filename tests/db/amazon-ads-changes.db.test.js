import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAmazonAdsChangeStore } from "../../api/_lib/amazon-ads-change-store.js";
import { createAmazonAdsStore } from "../../api/_lib/amazon-ads-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

let admin, store;
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const must = (result) => { expect(result.error).toBeNull(); return result.data; };
const add = (campaignId, values = {}) => store.addChange({ workspaceId, userId: null, accountId: "a1", campaignId, campaign: "Nurse", field: "budget", before: 1000, after: 1200, ...values });

beforeAll(async () => {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL || "")) throw new Error("Amazon Ads change DB tests require local Supabase.");
  admin = createSupabaseAdminClient();
  store = createAmazonAdsChangeStore({ supabase: admin });
  must(await admin.from("workspaces").insert([{ id: workspaceId, name: "Ads test" }, { id: otherWorkspaceId, name: "Other ads test" }]));
  must(await admin.from("amazon_ads_connections").insert({ workspace_id: workspaceId, refresh_token_envelope: {}, advertiser_account_id: "a1" }));
});
afterAll(async () => { if (admin) await admin.from("workspaces").delete().in("id", [workspaceId, otherWorkspaceId]); });

describe("Amazon Ads change persistence", () => {
  it("replaces a campaign's waiting change and sends one change at a time", async () => {
    const old = await add("1");
    const [first, second] = [await add("1", { after: 1300 }), await add("2", { field: "state", before: "ENABLED", after: "PAUSED" })];
    expect((await store.getChange({ workspaceId, id: old.id })).status).toBe("discarded");
    expect(second).toMatchObject({ before: "ENABLED", after: "PAUSED" });
    expect(await store.getChange({ workspaceId: otherWorkspaceId, id: first.id })).toBeNull();
    const claim = (id) => store.claimChange({ workspaceId, id, userId: null });
    expect((await Promise.all([claim(first.id), claim(first.id), claim(second.id)])).filter(Boolean)).toHaveLength(1);
    await store.expireSending({ workspaceId, before: "2099-01-01T00:00:00Z" });
    const sent = (await store.listChanges({ workspaceId, accountId: "a1" })).find((change) => change.status === "unknown");
    await store.finishChange({ workspaceId, id: sent.id, status: "applied" });
    await store.finishChange({ workspaceId, id: sent.id, status: "failed" });
    expect((await store.getChange({ workspaceId, id: sent.id })).status).toBe("applied");
    expect(await store.discardChange({ workspaceId, id: sent.id })).toBe(false);
  });
  it("keeps a bid change apart from the campaign's other changes", async () => {
    const budget = await add("5");
    const first = await add("5", { field: "bid", itemId: "k1", item: "badge reel", before: null, after: 60 });
    const second = await add("5", { field: "bid", itemId: "k2", item: "nurse gift", before: 70, after: null });
    const newer = await add("5", { field: "bid", itemId: "k1", item: "badge reel", before: null, after: 65 });
    const status = async ({ id }) => (await store.getChange({ workspaceId, id })).status;
    expect(await Promise.all([budget, first, second, newer].map(status))).toEqual(["ready", "discarded", "ready", "ready"]);
    expect(await store.getChange({ workspaceId, id: second.id })).toMatchObject({ itemId: "k2", item: "nurse gift", before: 70, after: null });
    await add("5", { after: 1400 });
    expect(await Promise.all([budget, second, newer].map(status))).toEqual(["discarded", "ready", "ready"]);
    const pause = await add("5", { field: "target_state", itemId: "k1", item: "badge reel", before: "ENABLED", after: "PAUSED" });
    expect(await store.getChange({ workspaceId, id: pause.id })).toMatchObject({ itemId: "k1", before: "ENABLED", after: "PAUSED" });
    expect(await status(newer)).toBe("ready");
    const negative = await add("5", { field: "negative", itemId: "5|PHRASE|badge buddy", item: "badge buddy, Negative phrase", before: "REMOVED", after: "ADDED" });
    expect(await store.getChange({ workspaceId, id: negative.id })).toMatchObject({ itemId: "5|PHRASE|badge buddy", before: "REMOVED", after: "ADDED" });
    await expect(add("5", { field: "negative", before: "REMOVED", after: "ADDED" })).rejects.toMatchObject({ code: "23514" });
    await expect(add("5", { field: "target_state", before: "ENABLED", after: "PAUSED" })).rejects.toMatchObject({ code: "23514" });
    await expect(add("5", { field: "bid", before: 1, after: 2 })).rejects.toMatchObject({ code: "23514" });
  });
  it("discards many waiting changes at once, and only waiting ones of its workspace", async () => {
    const rows = await Promise.all(Array.from({ length: 101 }, (_, index) => add("7", { field: "bid", itemId: `m${index}`, item: "word", before: 70, after: 60 })));
    const ids = rows.map(({ id }) => id);
    await store.claimChange({ workspaceId, id: ids[0], userId: null });
    await store.finishChange({ workspaceId, id: ids[0], status: "applied" });
    await store.discardChanges({ workspaceId: otherWorkspaceId, ids });
    expect((await store.getChange({ workspaceId, id: ids[1] })).status).toBe("ready");
    expect(await store.discardChanges({ workspaceId, ids })).toEqual([null]);
    expect(await Promise.all([0, 1, 100].map(async (index) => (await store.getChange({ workspaceId, id: ids[index] })).status))).toEqual(["applied", "discarded", "discarded"]);
  });
  it("saves many changes of every kind, replaces older ones, and finds what was confirmed together", async () => {
    const old = await add("80", { field: "bid", itemId: "k1", before: 70, after: 60 });
    const line = (field, itemId, before, after) => ({ campaignId: "80", campaign: "Nurse", field, itemId, item: "x", before, after, reason: "Test" });
    const changes = [line("bid", "k1", 70, 65), line("new_target", "g|EXACT|a", "NONE", null), line("group_state", "g", "ENABLED", "PAUSED"), line("product_state", "p", "ENABLED", "PAUSED"), line("placement", "TOP_OF_SEARCH", 0, 50), line("bid_strategy", "strategy", "SALES_DOWN_ONLY", "MANUAL"), line("name", "name", "Nurse", "default"), line("dates", "dates", "2026-12-01/", "2026-12-01/2027-01-31"),
      ...Array.from({ length: 200 }, (_, index) => line("bid", `n${index}`, 70, 60))];
    const ids = await store.addChanges({ workspaceId, accountId: "a1", userId: null, changes, replacedIds: [old.id] });
    expect(new Set(ids).size).toBe(208);
    expect((await store.getChange({ workspaceId, id: old.id })).status).toBe("discarded");
    const saved = await Promise.all(ids.slice(0, 8).map((id) => store.getChange({ workspaceId, id })));
    expect(saved.map(({ field, itemId, before, after }) => line(field, itemId, before, after))).toEqual(changes.slice(0, 8));
    const batchId = randomUUID();
    for (const id of ids.slice(0, 2)) { await store.claimChange({ workspaceId, id, userId: null, batchId }); await store.finishChange({ workspaceId, id, status: "applied" }); }
    const batch = await store.listBatch({ workspaceId, accountId: "a1", batchId });
    expect(batch.map(({ id }) => id).sort()).toEqual(ids.slice(0, 2).sort());
    expect(batch[0].batchId).toBe(batchId);
    expect(await store.listBatch({ workspaceId: otherWorkspaceId, accountId: "a1", batchId })).toEqual([]);
    await expect(add("80", { field: "group_state", before: "ENABLED", after: "PAUSED" })).rejects.toMatchObject({ code: "23514" });
    await store.discardChanges({ workspaceId, ids });
  });
  it("lists what was decided about one Claude's changes since a time", async () => {
    const marketing = randomUUID();
    const [first, , third] = [await add("70", { userId: marketing }), await add("71", { userId: marketing }), await add("72", { userId: marketing }), await add("73")];
    await store.discardChanges({ workspaceId, ids: [first.id] });
    await store.claimChange({ workspaceId, id: third.id, userId: null });
    await store.finishChange({ workspaceId, id: third.id, status: "applied" });
    const decided = (since) => store.listDecided({ workspaceId, accountId: "a1", createdBy: marketing, since });
    expect((await decided("2020-01-01T00:00:00Z")).map(({ id, status }) => [id, status])).toEqual([[first.id, "discarded"], [third.id, "applied"]]);
    expect(await decided("2099-01-01T00:00:00Z")).toEqual([]);
  });
  it("keeps a new campaign's plan, replaces its waiting version, and lets one that failed go on", async () => {
    const plan = { name: "Counselor", adGroups: [] };
    const values = { field: "new_campaign", before: "NONE", after: "CREATED", plan };
    const old = await add("new:counselor", values);
    const change = await add("new:counselor", values);
    expect((await store.getChange({ workspaceId, id: old.id })).status).toBe("discarded");
    expect(change).toMatchObject({ plan, before: "NONE", after: "CREATED" });
    const claim = (from) => store.claimChange({ workspaceId, id: change.id, userId: null, ...(from ? { from } : {}) });
    expect(await claim("failed")).toBe(false);
    expect(await claim()).toBe(true);
    await store.setCampaign({ workspaceId, id: change.id, campaignId: "77" });
    await store.finishChange({ workspaceId, id: change.id, status: "failed", message: "Not complete" });
    expect(await claim()).toBe(false);
    expect(await claim("failed")).toBe(true);
    await store.finishChange({ workspaceId, id: change.id, status: "applied" });
    expect(await store.getChange({ workspaceId, id: change.id })).toMatchObject({ campaignId: "77", status: "applied", message: null });
    await expect(add("9", { field: "new_campaign", before: "NONE", after: "CREATED" })).rejects.toMatchObject({ code: "23514" });
  });
  it("keeps suggested bids and replaces older ones", async () => {
    const who = { workspaceId, accountId: "a1" };
    const many = Object.fromEntries(Array.from({ length: 1001 }, (_, index) => [`k${index}`, { lowCents: 40, cents: 50, highCents: 60 }]));
    await store.saveSuggestions({ ...who, suggestions: many });
    await store.saveSuggestions({ ...who, suggestions: { k1: { lowCents: 41, cents: 51, highCents: 61 } } });
    await store.saveSuggestions({ ...who, suggestions: {} });
    const found = await store.listSuggestions({ ...who, since: "2020-01-01T00:00:00Z" });
    expect(Object.keys(found)).toHaveLength(1001);
    expect(found.k1).toMatchObject({ lowCents: 41, cents: 51, highCents: 61 });
    expect(await store.listSuggestions({ ...who, since: "2099-01-01T00:00:00Z" })).toEqual({});
    expect(await store.listSuggestions({ ...who, accountId: "a2", since: "2020-01-01T00:00:00Z" })).toEqual({});
  });
  it("saves results with and without the ones per keyword", async () => {
    const reports = createAmazonAdsStore({ supabase: admin });
    const rows = { workspaceId, accountId: "a1", startDate: "2026-11-27", endDate: "2026-12-26", campaignRows: [], searchTermRows: [] };
    await reports.saveResults({ ...rows, targetRows: [{ targetId: "k1" }] });
    expect(await reports.getReport({ workspaceId })).toMatchObject({ targetRows: [{ targetId: "k1" }], targetError: null });
    await reports.saveResults({ ...rows, targetError: "Unknown field" });
    expect(await reports.getReport({ workspaceId })).toMatchObject({ targetRows: null, targetError: "Unknown field" });
  });
  it("saves the ACOS target, logs it, and lists only ad changes as applied", async () => {
    const at = { workspaceId, accountId: "a1", userId: null };
    expect(await store.getTargetAcos({ workspaceId })).toBeNull();
    expect(await store.setTargetAcos({ ...at, before: 30, after: 20 })).toBe(false);
    expect(await store.setTargetAcos({ ...at, before: null, after: 20 })).toBe(true);
    expect(await store.setTargetAcos({ ...at, before: null, after: 25 })).toBe(false);
    expect(await store.getTargetAcos({ workspaceId })).toBe(20);
    await expect(store.setTargetAcos({ ...at, before: 20, after: 101 })).rejects.toMatchObject({ code: "23514" });
    expect(await store.setTargetAcos({ ...at, before: 20, after: null })).toBe(true);
    const logged = (await store.listChanges({ workspaceId, accountId: "a1" })).filter(({ field }) => field === "target_acos");
    expect(logged.map(({ before, after, status }) => [before, after, status])).toEqual(expect.arrayContaining([[null, 20, "applied"], [20, null, "applied"]]));
    const applied = await store.listApplied({ workspaceId, accountId: "a1" });
    expect(applied.length).toBeGreaterThan(0);
    expect(applied.every(({ field, finishedAt }) => finishedAt && field !== "target_acos")).toBe(true);
  });
  it("starts the limit once and logs who changed it", async () => {
    await store.startLimit({ workspaceId, limitCents: 1500 });
    await store.startLimit({ workspaceId, limitCents: 9900 });
    const before = { limitCents: 1500, maxBidCents: null, maxBudgetCents: null, maxIncreasePercent: null };
    expect(await store.getLimits({ workspaceId })).toEqual({ ...before, isStopped: false });
    const after = { ...before, limitCents: 2000, maxBidCents: 150 };
    const save = (values) => store.setLimits({ workspaceId, userId: null, before, after, ...values });
    expect(await save({ before: { ...before, limitCents: 1400 } })).toBe(false);
    expect(await save({ before: { ...before, maxBidCents: 90 } })).toBe(false);
    expect(await save()).toBe(true);
    expect(await store.setLimits({ workspaceId, userId: null, before: after, after: { ...after, maxBidCents: null, maxIncreasePercent: 50 } })).toBe(true);
    expect(await store.getLimits({ workspaceId })).toEqual({ limitCents: 2000, maxBidCents: null, maxBudgetCents: null, maxIncreasePercent: 50, isStopped: false });
    const logged = async () => (await store.listChanges({ workspaceId, accountId: "a1" })).filter(({ campaignId }) => campaignId === null);
    expect((await logged()).map(({ field, before: was, after: now, item, status }) => [field, was, now, item, status])).toEqual(expect.arrayContaining([["limit", 1500, 2000, "", "applied"], ["max_bid", null, 150, "", "applied"], ["max_bid", 150, null, "", "applied"], ["max_increase", null, 50, "", "applied"]]));
    for (const isStopped of [true, true, false]) await store.setStopped({ workspaceId, userId: null, isStopped });
    expect((await store.getLimits({ workspaceId })).isStopped).toBe(false);
    expect((await logged()).filter(({ field }) => field === "sending").map(({ after: now }) => now).sort()).toEqual(["OFF", "ON"]);
    expect(await store.listChanges({ workspaceId, accountId: "a2" })).toEqual([]);
  });
  it("finds a Claude by its key and shows its name and reason", async () => {
    const keyHash = "ab".repeat(32);
    const agent = must(await admin.from("todo_people").insert({ workspace_id: workspaceId, name: "Marketing", kind: "claude", key_hash: keyHash }).select("id").single());
    expect(await store.findAgent({ keyHash })).toEqual({ agentId: agent.id, workspaceId, canPrepare: false });
    must(await admin.from("todo_people").update({ can_prepare_ad_changes: true }).eq("id", agent.id));
    expect(await store.findAgent({ keyHash })).toMatchObject({ canPrepare: true });
    expect(await store.findAgent({ keyHash: "cd".repeat(32) })).toBeNull();
    expect((await admin.from("todo_people").insert({ workspace_id: workspaceId, name: "Person", can_prepare_ad_changes: true })).error.code).toBe("23514");
    const { id } = await add("8", { userId: agent.id, reason: "No orders in 30 days" });
    expect(await store.getChange({ workspaceId, id })).toMatchObject({ createdBy: agent.id, reason: "No orders in 30 days" });
    expect((await store.namesFor({ workspaceId, ids: [agent.id, null] })).get(agent.id)).toBe("Marketing");
    expect((await store.namesFor({ workspaceId: otherWorkspaceId, ids: [agent.id] })).get(agent.id)).toBe("Unknown sign-in");
  });
  it("lists a waiting change behind any number of finished ones", async () => {
    const waiting = await add("9");
    const finished = Array.from({ length: 60 }, (_, index) => ({ workspace_id: workspaceId, advertiser_account_id: "a1", campaign_id: "10", field: "budget", before_value: "1", after_value: "2", status: "applied", created_at: `2099-01-01T00:00:${String(index).padStart(2, "0")}Z` }));
    must(await admin.from("amazon_ads_changes").insert(finished));
    const listed = await store.listChanges({ workspaceId, accountId: "a1" });
    expect(listed.filter(({ status }) => status === "applied")).toHaveLength(50);
    expect(listed.map(({ id }) => id)).toContain(waiting.id);
    must(await admin.from("amazon_ads_changes").delete().eq("campaign_id", "10"));
  });
  it("starts with nobody allowed to confirm", async () => {
    expect(await store.isConfirmer({ workspaceId, userId: randomUUID() })).toBe(false);
    expect((await admin.from("amazon_ads_confirmers").insert({ workspace_id: workspaceId, user_id: randomUUID() })).error.code).toBe("23503");
  });
});
