import { createSupabaseAdminClient } from "./supabase-admin.js";

function check({ data, error }) { if (error) throw error; return data; }

export function createAmazonAdsHistoryStore({ supabase = createSupabaseAdminClient(), now = () => new Date().toISOString() } = {}) {
  const jobs = () => supabase.from("amazon_ads_history_jobs");
  return {
    async getJob({ workspaceId, accountId, kind }) {
      const row = check(await jobs().select("*").eq("workspace_id", workspaceId).eq("advertiser_account_id", accountId).eq("kind", kind).maybeSingle());
      return {
        reportId: row?.report_id ?? null, requestedAt: row?.requested_at ?? null, startDate: row?.start_date ?? null, endDate: row?.end_date ?? null,
        recentAt: row?.recent_at ?? null, reachesBackTo: row?.reaches_back_to ?? null, isComplete: row?.is_complete ?? false, notBefore: row?.not_before ?? null,
        misses: row?.misses ?? 0, fieldChoice: row?.field_choice ?? 0, lastError: row?.last_error ?? null,
      };
    },
    async saveJob({ workspaceId, accountId, kind, job }) {
      check(await jobs().upsert({
        workspace_id: workspaceId, advertiser_account_id: accountId, kind, report_id: job.reportId, requested_at: job.requestedAt, start_date: job.startDate, end_date: job.endDate,
        recent_at: job.recentAt, reaches_back_to: job.reachesBackTo, is_complete: job.isComplete, not_before: job.notBefore, misses: job.misses, field_choice: job.fieldChoice, last_error: job.lastError, updated_at: now(),
      }, { onConflict: "workspace_id,advertiser_account_id,kind" }));
    },
    // Replaces the days of one report in one step.
    async saveDays({ workspaceId, accountId, kind, startDate, endDate, rows }) {
      return check(await supabase.rpc("save_amazon_ads_days", {
        p_workspace_id: workspaceId, p_account_id: accountId, p_kind: kind, p_start: startDate, p_end: endDate,
        p_rows: rows.map((row) => ({ day: row.day, item_id: row.itemId, item_name: row.item, campaign_id: row.campaignId, campaign_name: row.campaign, ad_group_id: row.adGroupId, ad_group_name: row.adGroup, impressions: row.impressions, clicks: row.clicks, spend_cents: row.spendCents, sales_cents: row.salesCents, orders: row.orders })),
      }));
    },
    async readDays({ workspaceId, accountId, kind, from, to, campaignId, adGroupId, totals, offset, limit }) {
      const found = check(await supabase.rpc("read_amazon_ads_days", { p_workspace_id: workspaceId, p_account_id: accountId, p_kind: kind, p_start: from, p_end: to, p_campaign_id: campaignId, p_ad_group_id: adGroupId, p_totals: totals, p_offset: offset, p_limit: limit }));
      return {
        count: found.count, firstDay: found.first_day, lastDay: found.last_day,
        rows: found.rows.map((row) => ({ ...(totals ? {} : { day: row.day }), campaignId: row.campaign_id, campaign: row.campaign_name, adGroupId: row.ad_group_id, adGroup: row.ad_group_name, itemId: row.item_id, item: row.item_name, impressions: row.impressions, clicks: row.clicks, spendCents: row.spend_cents, salesCents: row.sales_cents, orders: row.orders })),
      };
    },
  };
}
