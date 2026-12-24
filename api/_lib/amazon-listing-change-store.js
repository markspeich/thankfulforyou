import { createSupabaseAdminClient } from "./supabase-admin.js";

const COLUMNS = "id, amazon_sku, title, product_type, revision, status, changes, issues, submission_id, created_by, created_at, confirmed_by, confirmed_at, checked_at, applied_at";
const HISTORY_LIMIT = 50;
const OPEN_LIMIT = 1000;

function check({ data, error }) { if (error) throw error; return data; }
const toChange = (row) => row && ({
  id: row.id, sku: row.amazon_sku, title: row.title, productType: row.product_type, revision: row.revision, status: row.status,
  changes: row.changes || [], issues: row.issues || [], submissionId: row.submission_id, createdBy: row.created_by, createdAt: row.created_at,
  confirmedBy: row.confirmed_by, confirmedAt: row.confirmed_at, checkedAt: row.checked_at, appliedAt: row.applied_at,
});

export function createAmazonListingChangeStore({ supabase = createSupabaseAdminClient(), now = () => new Date().toISOString() } = {}) {
  const table = () => supabase.from("amazon_listing_changes");
  return {
    async listChanges({ workspaceId, sku }) {
      return check(await table().select(COLUMNS).eq("workspace_id", workspaceId).eq("amazon_sku", sku).order("created_at", { ascending: false }).limit(HISTORY_LIMIT)).map(toChange);
    },
    async listByStatus({ workspaceId, statuses }) {
      return check(await table().select(COLUMNS).eq("workspace_id", workspaceId).in("status", statuses).order("created_at", { ascending: false }).limit(OPEN_LIMIT)).map(toChange);
    },
    async getChange({ workspaceId, id }) {
      return toChange(check(await table().select(COLUMNS).eq("workspace_id", workspaceId).eq("id", id).maybeSingle()));
    },
    async addChange({ workspaceId, userId, sku, title, productType, changes, issues }) {
      return toChange(check(await table().insert({ workspace_id: workspaceId, amazon_sku: sku, title, product_type: productType, changes, issues, created_by: userId, created_at: now() }).select(COLUMNS).single()));
    },
    // Replaces what a waiting change says, so an earlier review of it no longer counts.
    async reviseChange({ workspaceId, id, revision, changes }) {
      return Boolean(check(await table().update({ changes, revision: revision + 1 }).eq("workspace_id", workspaceId).eq("id", id).eq("revision", revision).eq("status", "ready").select("id")).length);
    },
    async discardChange({ workspaceId, id, issues = [] }) {
      return Boolean(check(await table().update({ status: "discarded", checked_at: now(), ...(issues.length ? { issues } : {}) }).eq("workspace_id", workspaceId).eq("id", id).eq("status", "ready").select("id")).length);
    },
    // True only for the one request that may send this change to Amazon.
    async claimChange({ workspaceId, id, revision, userId }) {
      const { data, error } = await table().update({ status: "sending", confirmed_by: userId, confirmed_at: now() }).eq("workspace_id", workspaceId).eq("id", id).eq("revision", revision).eq("status", "ready").select("id");
      if (error?.code === "23505") return false;
      return Boolean(check({ data, error }).length);
    },
    async finishChange({ workspaceId, id, status, issues, submissionId = null }) {
      check(await table().update({ status, issues, submission_id: submissionId, checked_at: now() }).eq("workspace_id", workspaceId).eq("id", id));
    },
    async recordCheck({ workspaceId, id, status, issues }) {
      check(await table().update({ status, issues, checked_at: now(), ...(status === "applied" ? { applied_at: now() } : {}) }).eq("workspace_id", workspaceId).eq("id", id).in("status", ["accepted", "unknown"]));
    },
    // A send that never reported back may or may not have reached Amazon.
    async expireSending({ workspaceId, before }) {
      check(await table().update({ status: "unknown" }).eq("workspace_id", workspaceId).eq("status", "sending").lt("confirmed_at", before));
    },
    async isConfirmer({ workspaceId, userId }) {
      if (!userId) return false;
      return Boolean(check(await supabase.from("amazon_change_confirmers").select("user_id").eq("workspace_id", workspaceId).eq("user_id", userId).maybeSingle()));
    },
    async listMembers({ workspaceId }) {
      const [members, confirmers] = (await Promise.all([
        supabase.from("workspace_memberships").select("user_id").eq("workspace_id", workspaceId).order("created_at").limit(100),
        supabase.from("amazon_change_confirmers").select("user_id").eq("workspace_id", workspaceId),
      ])).map(check);
      const allowed = new Set(confirmers.map((row) => row.user_id));
      return Promise.all(members.map(async ({ user_id: userId }) => {
        const { data } = await supabase.auth.admin.getUserById(userId);
        return { userId, email: data?.user?.email || "Unknown sign-in", canConfirm: allowed.has(userId) };
      }));
    },
    async setConfirmer({ workspaceId, userId, memberId, allowed }) {
      if (allowed) check(await supabase.from("amazon_change_confirmers").upsert({ workspace_id: workspaceId, user_id: memberId, granted_by: userId, created_at: now() }, { onConflict: "workspace_id,user_id", ignoreDuplicates: true }));
      else check(await supabase.from("amazon_change_confirmers").delete().eq("workspace_id", workspaceId).eq("user_id", memberId));
    },
  };
}
