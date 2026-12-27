import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAmazonAdsChangeStore } from "../../api/_lib/amazon-ads-change-store.js";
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
