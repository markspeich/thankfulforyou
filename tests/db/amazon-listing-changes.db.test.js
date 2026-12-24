import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAmazonListingChangeStore } from "../../api/_lib/amazon-listing-change-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

let admin, store;
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const must = (result) => { expect(result.error).toBeNull(); return result.data; };
const add = (sku) => store.addChange({ workspaceId, userId: null, sku, title: "Reel", productType: "BADGE_HOLDER", changes: [{ field: "title", before: "Old", after: "New" }], issues: [] });

beforeAll(async () => {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL || "")) throw new Error("Amazon change DB tests require local Supabase.");
  admin = createSupabaseAdminClient();
  store = createAmazonListingChangeStore({ supabase: admin });
  must(await admin.from("workspaces").insert([{ id: workspaceId, name: "Change test" }, { id: otherWorkspaceId, name: "Other change test" }]));
});
afterAll(async () => { if (admin) await admin.from("workspaces").delete().in("id", [workspaceId, otherWorkspaceId]); });

describe("Amazon change persistence", () => {
  it("lets one request claim a change, and one change per listing be sent at a time", async () => {
    const sku = 'A "B", (1)/2';
    const [first, second] = [await add(sku), await add(sku)];
    const claim = (id, values = {}) => store.claimChange({ workspaceId, id, revision: 1, userId: null, ...values });
    expect(await claim(first.id, { workspaceId: otherWorkspaceId })).toBe(false);
    expect(await claim(first.id, { revision: 2 })).toBe(false);
    expect((await Promise.all([claim(first.id), claim(first.id)])).filter(Boolean)).toHaveLength(1);
    expect(await claim(second.id)).toBe(false);
    await store.finishChange({ workspaceId, id: first.id, status: "accepted", issues: [], submissionId: "s" });
    expect(await claim(second.id)).toBe(true);
    await store.expireSending({ workspaceId, before: "2099-01-01T00:00:00Z" });
    await store.recordCheck({ workspaceId, id: first.id, status: "applied", issues: [] });
    expect((await store.listChanges({ workspaceId, sku })).map((change) => change.status)).toEqual(["unknown", "applied"]);
    expect((await store.getChange({ workspaceId, id: first.id })).appliedAt).toEqual(expect.any(String));
    expect(await store.getChange({ workspaceId: otherWorkspaceId, id: first.id })).toBeNull();
  });
  it("revises or discards only a waiting change", async () => {
    const { id } = await add("REVISE");
    expect(await store.reviseChange({ workspaceId, id, revision: 1, changes: [{ field: "title", before: "Newer", after: "New" }] })).toBe(true);
    expect(await store.reviseChange({ workspaceId, id, revision: 1, changes: [{}] })).toBe(false);
    expect(await store.listByStatus({ workspaceId, statuses: ["ready"] })).toMatchObject([{ id, revision: 2 }]);
    expect(await store.discardChange({ workspaceId, id })).toBe(true);
    expect(await store.discardChange({ workspaceId, id })).toBe(false);
  });
  it("starts with nobody allowed to confirm", async () => {
    expect(await store.isConfirmer({ workspaceId, userId: randomUUID() })).toBe(false);
    // Only a member of the workspace can be given the permission.
    await expect(store.setConfirmer({ workspaceId, userId: null, memberId: randomUUID(), allowed: true })).rejects.toMatchObject({ code: "23503" });
  });
});
