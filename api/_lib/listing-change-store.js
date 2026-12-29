import { createSupabaseAdminClient } from "./supabase-admin.js";

const COLUMNS = "id, title, revision, status, changes, issues, created_by, created_at, confirmed_by, confirmed_at, checked_at, applied_at";
const HISTORY_LIMIT = 50;
const OPEN_LIMIT = 1000;

function check({ data, error }) { if (error) throw error; return data; }

/**
 * The change log and the confirm permission of one marketplace. `key` names the listing in the arguments and
 * results, and `keyColumn` holds it. `extra` maps the marketplace's own values to their columns.
 */
export function createListingChangeStore({ changesTable, confirmersTable, key, keyColumn, extra = {}, supabase = createSupabaseAdminClient(), now = () => new Date().toISOString() }) {
  const table = () => supabase.from(changesTable);
  const columns = [COLUMNS, keyColumn, ...Object.values(extra)].join(", ");
  const extraColumns = (values) => Object.fromEntries(Object.entries(extra).filter(([name]) => values[name] !== undefined).map(([name, column]) => [column, values[name]]));
  const toChange = (row) => row && ({
    id: row.id, [key]: row[keyColumn], title: row.title, revision: row.revision, status: row.status,
    changes: row.changes || [], issues: row.issues || [], createdBy: row.created_by, createdAt: row.created_at,
    confirmedBy: row.confirmed_by, confirmedAt: row.confirmed_at, checkedAt: row.checked_at, appliedAt: row.applied_at,
    ...Object.fromEntries(Object.entries(extra).map(([name, column]) => [name, row[column]])),
  });
  return {
    async listChanges({ workspaceId, ...listing }) {
      return check(await table().select(columns).eq("workspace_id", workspaceId).eq(keyColumn, listing[key]).order("created_at", { ascending: false }).limit(HISTORY_LIMIT)).map(toChange);
    },
    async listByStatus({ workspaceId, statuses }) {
      return check(await table().select(columns).eq("workspace_id", workspaceId).in("status", statuses).order("created_at", { ascending: false }).limit(OPEN_LIMIT)).map(toChange);
    },
    async getChange({ workspaceId, id }) {
      return toChange(check(await table().select(columns).eq("workspace_id", workspaceId).eq("id", id).maybeSingle()));
    },
    async addChange({ workspaceId, userId, title, changes, issues, ...values }) {
      return toChange(check(await table().insert({ workspace_id: workspaceId, [keyColumn]: values[key], title, changes, issues, ...extraColumns(values), created_by: userId, created_at: now() }).select(columns).single()));
    },
    // Replaces what a waiting change says, so an earlier review of it no longer counts.
    async reviseChange({ workspaceId, id, revision, changes }) {
      return Boolean(check(await table().update({ changes, revision: revision + 1 }).eq("workspace_id", workspaceId).eq("id", id).eq("revision", revision).eq("status", "ready").select("id")).length);
    },
    async discardChange({ workspaceId, id, issues = [] }) {
      return Boolean(check(await table().update({ status: "discarded", checked_at: now(), ...(issues.length ? { issues } : {}) }).eq("workspace_id", workspaceId).eq("id", id).eq("status", "ready").select("id")).length);
    },
    // True only for the one request that may send this change.
    async claimChange({ workspaceId, id, revision, userId }) {
      const { data, error } = await table().update({ status: "sending", confirmed_by: userId, confirmed_at: now() }).eq("workspace_id", workspaceId).eq("id", id).eq("revision", revision).eq("status", "ready").select("id");
      if (error?.code === "23505") return false;
      return Boolean(check({ data, error }).length);
    },
    async finishChange({ workspaceId, id, status, issues, changes, ...values }) {
      check(await table().update({ status, issues, ...(changes ? { changes } : {}), ...extraColumns(values), checked_at: now(), ...(status === "applied" ? { applied_at: now() } : {}) }).eq("workspace_id", workspaceId).eq("id", id));
    },
    async recordCheck({ workspaceId, id, status, issues }) {
      check(await table().update({ status, issues, checked_at: now(), ...(status === "applied" ? { applied_at: now() } : {}) }).eq("workspace_id", workspaceId).eq("id", id).in("status", ["accepted", "unknown"]));
    },
    // A send that never reported back may or may not have reached the marketplace.
    async expireSending({ workspaceId, before }) {
      check(await table().update({ status: "unknown" }).eq("workspace_id", workspaceId).eq("status", "sending").lt("confirmed_at", before));
    },
    async isConfirmer({ workspaceId, userId }) {
      if (!userId) return false;
      return Boolean(check(await supabase.from(confirmersTable).select("user_id").eq("workspace_id", workspaceId).eq("user_id", userId).maybeSingle()));
    },
    async listMembers({ workspaceId }) {
      const [members, confirmers] = (await Promise.all([
        supabase.from("workspace_memberships").select("user_id").eq("workspace_id", workspaceId).order("created_at").limit(100),
        supabase.from(confirmersTable).select("user_id").eq("workspace_id", workspaceId),
      ])).map(check);
      const allowed = new Set(confirmers.map((row) => row.user_id));
      return Promise.all(members.map(async ({ user_id: userId }) => {
        const { data } = await supabase.auth.admin.getUserById(userId);
        return { userId, email: data?.user?.email || "Unknown sign-in", canConfirm: allowed.has(userId) };
      }));
    },
    async setConfirmer({ workspaceId, userId, memberId, allowed }) {
      if (allowed) check(await supabase.from(confirmersTable).upsert({ workspace_id: workspaceId, user_id: memberId, granted_by: userId, created_at: now() }, { onConflict: "workspace_id,user_id", ignoreDuplicates: true }));
      else check(await supabase.from(confirmersTable).delete().eq("workspace_id", workspaceId).eq("user_id", memberId));
    },
  };
}

/**
 * Marks sent changes as applied once the listing shows them. `listings` is a Map of the marketplace's own data by
 * listing. `isApplied(listing, entry)` says whether it shows a value, `issuesFor(listing, change)` what it reports about it.
 */
export async function settleSentChanges({ store, key, workspaceId, listings, sendingBefore, isApplied, issuesFor }) {
  await store.expireSending({ workspaceId, before: sendingBefore });
  const open = await store.listByStatus({ workspaceId, statuses: ["accepted", "unknown"] });
  for (const id of new Set(open.map((change) => change[key]))) {
    const listing = listings.get(id);
    if (!listing) continue;
    // A later change to the same field replaces an earlier one, so only the latest can still show.
    const replaced = new Set();
    for (const change of await store.listChanges({ workspaceId, [key]: id })) {
      if (!["accepted", "unknown", "applied"].includes(change.status)) continue;
      const current = change.changes.filter(({ field }) => !replaced.has(field));
      for (const { field } of change.changes) replaced.add(field);
      if (change.status === "applied") continue;
      const applied = current.every((entry) => isApplied(listing, entry));
      await store.recordCheck({ workspaceId, id: change.id, status: applied ? "applied" : change.status, issues: issuesFor(listing, change) });
    }
  }
}
