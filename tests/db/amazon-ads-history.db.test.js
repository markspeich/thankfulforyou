import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAmazonAdsHistoryStore } from "../../api/_lib/amazon-ads-history-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

let admin, store;
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const must = (result) => { expect(result.error).toBeNull(); return result.data; };
const row = (day, values = {}) => ({ day, campaignId: "1", campaign: "Nurse", adGroupId: "9", adGroup: "Group", itemId: "77", item: "badge reel", impressions: 10, clicks: 2, spendCents: 110, salesCents: 999, orders: 1, ...values });
const save = (startDate, endDate, rows, kind = "targets") => store.saveDays({ workspaceId, accountId: "a1", kind, startDate, endDate, rows });
const read = (values = {}) => store.readDays({ workspaceId, accountId: "a1", kind: "targets", from: "2026-01-01", to: "2026-12-31", campaignId: null, adGroupId: null, totals: false, offset: 0, limit: 100, ...values });

beforeAll(async () => {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL || "")) throw new Error("Amazon Ads history DB tests require local Supabase.");
  admin = createSupabaseAdminClient();
  store = createAmazonAdsHistoryStore({ supabase: admin });
  must(await admin.from("workspaces").insert([{ id: workspaceId, name: "Ads history" }, { id: otherWorkspaceId, name: "Other history" }]));
});
afterAll(async () => { if (admin) await admin.from("workspaces").delete().in("id", [workspaceId, otherWorkspaceId]); });

describe("Amazon Ads history persistence", () => {
  it("replaces only the days of the report, and keeps a deleted keyword's words", async () => {
    await save("2026-11-01", "2026-11-30", [row("2026-11-30")]);
    await save("2026-12-01", "2026-12-30", [row("2026-12-01"), row("2026-12-02"), row("2026-12-02", { itemId: "78", item: "rn badge", adGroupId: "8", spendCents: 500 })]);
    expect(await save("2026-12-01", "2026-12-30", [row("2026-12-02", { item: "", spendCents: 120 }), row("2026-12-02", { itemId: "78", item: "rn badge", adGroupId: "8", spendCents: 500 })])).toBe(2);
    const days = await read();
    expect(days).toMatchObject({ count: 3, firstDay: "2026-11-30", lastDay: "2026-12-02" });
    expect(days.rows.map(({ day, item, spendCents }) => [day, item, spendCents])).toEqual([["2026-12-02", "rn badge", 500], ["2026-12-02", "badge reel", 120], ["2026-11-30", "badge reel", 110]]);
    expect((await read({ totals: true, adGroupId: "9" })).rows).toEqual([{ campaignId: "1", campaign: "Nurse", adGroupId: "9", adGroup: "Group", itemId: "77", item: "badge reel", impressions: 20, clicks: 4, spendCents: 230, salesCents: 1998, orders: 2 }]);
    expect(await read({ offset: 2, limit: 1 })).toMatchObject({ count: 3, rows: [{ day: "2026-11-30" }] });
    expect(await read({ workspaceId: otherWorkspaceId })).toEqual({ count: 0, rows: [], firstDay: null, lastDay: null });
  });
  it("changes nothing for an empty report or one with other days", async () => {
    await expect(save("2026-11-01", "2026-12-30", [])).rejects.toMatchObject({ code: "22023" });
    await expect(save("2026-12-01", "2026-12-30", [row("2026-11-30")])).rejects.toMatchObject({ code: "22023" });
    expect((await read()).count).toBe(3);
  });
  it("keeps the report being prepared for each kind", async () => {
    const at = { workspaceId, accountId: "a1", kind: "products" };
    const blank = await store.getJob(at);
    expect(blank).toMatchObject({ reportId: null, isComplete: false, fieldChoice: 0 });
    await store.saveJob({ ...at, job: { ...blank, reportId: "r1", requestedAt: "2026-12-28T20:45:00+00:00", startDate: "2026-11-28", endDate: "2026-12-27", fieldChoice: 1 } });
    expect(await store.getJob(at)).toEqual({ ...blank, reportId: "r1", requestedAt: "2026-12-28T20:45:00+00:00", startDate: "2026-11-28", endDate: "2026-12-27", fieldChoice: 1 });
  });
  it("is closed to the browser", async () => {
    const { createClient } = await import("@supabase/supabase-js");
    const browser = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
    expect((await browser.from("amazon_ads_daily").select("day")).error).not.toBeNull();
    expect((await browser.rpc("read_amazon_ads_days", { p_workspace_id: workspaceId, p_account_id: "a1", p_kind: "targets", p_start: "2026-01-01", p_end: "2026-12-31", p_campaign_id: null, p_ad_group_id: null, p_totals: false, p_offset: 0, p_limit: 10 })).error).not.toBeNull();
  });
});
