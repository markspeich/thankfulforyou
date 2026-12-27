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
    await expect(add("5", { field: "target_state", before: "ENABLED", after: "PAUSED" })).rejects.toMatchObject({ code: "23514" });
    await expect(add("5", { field: "bid", before: 1, after: 2 })).rejects.toMatchObject({ code: "23514" });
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
  it("starts the limit once and logs who changed it", async () => {
    await store.startLimit({ workspaceId, limitCents: 1500 });
    await store.startLimit({ workspaceId, limitCents: 9900 });
    expect(await store.getLimit({ workspaceId })).toBe(1500);
    expect(await store.setLimit({ workspaceId, accountId: "a1", userId: null, before: 1400, after: 2000 })).toBe(false);
    expect(await store.setLimit({ workspaceId, accountId: "a1", userId: null, before: 1500, after: 2000 })).toBe(true);
    expect(await store.getLimit({ workspaceId })).toBe(2000);
    expect((await store.listChanges({ workspaceId, accountId: "a1" }))[0]).toMatchObject({ field: "limit", campaignId: null, before: 1500, after: 2000, status: "applied" });
    expect(await store.listChanges({ workspaceId, accountId: "a2" })).toEqual([]);
  });
  it("starts with nobody allowed to confirm", async () => {
    expect(await store.isConfirmer({ workspaceId, userId: randomUUID() })).toBe(false);
    expect((await admin.from("amazon_ads_confirmers").insert({ workspace_id: workspaceId, user_id: randomUUID() })).error.code).toBe("23503");
  });
});
