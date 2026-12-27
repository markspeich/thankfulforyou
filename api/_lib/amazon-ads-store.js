import { createSupabaseAdminClient } from "./supabase-admin.js";
import { decryptEtsySecret, encryptEtsySecret, readEtsyTokenEncryptionKey } from "./etsy-token-crypto.js";

function check({ data, error }) { if (error) throw error; return data; }

// Sign-ins are encrypted with the same server key as the Etsy connection.
export function createAmazonAdsStore({ supabase = createSupabaseAdminClient(), readKey = readEtsyTokenEncryptionKey, now = () => new Date().toISOString() } = {}) {
  const connections = () => supabase.from("amazon_ads_connections");
  const reports = () => supabase.from("amazon_ads_reports");
  return {
    async getConnection({ workspaceId }) {
      const row = check(await connections().select("status, accounts, advertiser_account_id").eq("workspace_id", workspaceId).maybeSingle());
      return row ? { status: row.status, accounts: row.accounts || [], accountId: row.advertiser_account_id } : null;
    },
    async getRefreshToken({ workspaceId }) {
      const row = check(await connections().select("refresh_token_envelope").eq("workspace_id", workspaceId).maybeSingle());
      return row ? decryptEtsySecret(row.refresh_token_envelope, readKey()) : null;
    },
    async saveConnection({ workspaceId, userId = null, refreshToken, accounts, accountId, isNewAccount = true }) {
      check(await connections().upsert({ workspace_id: workspaceId, status: "connected", refresh_token_envelope: encryptEtsySecret(refreshToken, readKey()), accounts, advertiser_account_id: accountId, connected_by: userId, updated_at: now(), ...(isNewAccount ? { daily_budget_limit_cents: null } : {}) }, { onConflict: "workspace_id" }));
    },
    async saveAccounts({ workspaceId, accounts }) {
      check(await connections().update({ accounts, updated_at: now() }).eq("workspace_id", workspaceId));
    },
    // The daily budget limit belongs to one account's campaigns.
    async selectAccount({ workspaceId, accountId }) {
      check(await connections().update({ advertiser_account_id: accountId, daily_budget_limit_cents: null, updated_at: now() }).eq("workspace_id", workspaceId));
    },
    async markReconnectRequired({ workspaceId }) {
      check(await connections().update({ status: "reconnect_required", updated_at: now() }).eq("workspace_id", workspaceId));
    },
    async getReport({ workspaceId }) {
      const row = check(await reports().select("*").eq("workspace_id", workspaceId).maybeSingle());
      return row ? { accountId: row.advertiser_account_id, startDate: row.start_date, endDate: row.end_date, campaignRows: row.campaign_rows, searchTermRows: row.search_term_rows, targetRows: row.target_rows, targetError: row.target_error, fetchedAt: row.fetched_at, pending: row.pending, lastCheckedAt: row.last_checked_at, lastAttemptAt: row.last_attempt_at, error: row.last_error } : null;
    },
    async savePending({ workspaceId, pending }) {
      check(await reports().upsert({ workspace_id: workspaceId, pending, last_checked_at: null, last_attempt_at: now(), last_error: null }, { onConflict: "workspace_id" }));
    },
    async markChecked({ workspaceId }) {
      check(await reports().update({ last_checked_at: now() }).eq("workspace_id", workspaceId));
    },
    async saveResults({ workspaceId, accountId, startDate, endDate, campaignRows, searchTermRows, targetRows = null, targetError = null }) {
      check(await reports().upsert({ workspace_id: workspaceId, advertiser_account_id: accountId, start_date: startDate, end_date: endDate, campaign_rows: campaignRows, search_term_rows: searchTermRows, target_rows: targetRows, target_error: targetError, fetched_at: now(), pending: null, last_error: null }, { onConflict: "workspace_id" }));
    },
    // Keeps the last good results.
    async saveFailure({ workspaceId, message }) {
      check(await reports().upsert({ workspace_id: workspaceId, pending: null, last_attempt_at: now(), last_error: message }, { onConflict: "workspace_id" }));
    },
  };
}
