import { createSupabaseAdminClient } from "./supabase-admin.js";

const PAGE = 1000;
const IDS_AT_ONCE = 100;
const OPEN = ["queued", "sending", "waiting"];
const CHECK_COLUMNS = "id, run_id, keyword, status, task_id, sent_at, checked_at, normal_count, ad_count, positions, message";

function check({ data, error }) { if (error) throw error; return data; }
const toRun = (row) => row && ({ id: row.id, isFirst: row.is_first, keywordCount: row.keyword_count, startedAt: row.started_at, finishedAt: row.finished_at });
const toCheck = (row) => ({ id: row.id, runId: row.run_id, keyword: row.keyword, status: row.status, taskId: row.task_id, sentAt: row.sent_at, checkedAt: row.checked_at, normalCount: row.normal_count, adCount: row.ad_count, positions: row.positions, message: row.message });

export function createSearchPositionsStore({ supabase = createSupabaseAdminClient(), now = () => new Date().toISOString() } = {}) {
  const settings = () => supabase.from("amazon_search_settings");
  const keywords = () => supabase.from("amazon_search_keywords");
  const runs = () => supabase.from("amazon_search_runs");
  const checks = () => supabase.from("amazon_search_checks");
  /** The database gives at most 1,000 rows at a time. */
  async function readAll(query) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const part = check(await query().range(from, from + PAGE - 1));
      rows.push(...part);
      if (part.length < PAGE) return rows;
    }
  }

  return {
    async getSettings({ workspaceId }) {
      const row = check(await settings().select("*").eq("workspace_id", workspaceId).maybeSingle());
      return { cap: row?.keyword_cap ?? 800, weeklyOn: row?.weekly_on ?? false, problem: row?.problem ?? null };
    },
    async saveSettings({ workspaceId, cap, weeklyOn, problem }) {
      const values = { keyword_cap: cap, weekly_on: weeklyOn, problem };
      check(await settings().upsert({ workspace_id: workspaceId, ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)), updated_at: now() }, { onConflict: "workspace_id" }));
    },
    async listKeywords({ workspaceId }) {
      const rows = await readAll(() => keywords().select("keyword, added_by, added_at").eq("workspace_id", workspaceId).order("added_at").order("keyword"));
      return rows.map((row) => ({ keyword: row.keyword, addedBy: row.added_by, addedAt: row.added_at }));
    },
    /** Each keyword gets its own time, so the list keeps the order it was sent in. */
    async addKeywords({ workspaceId, addedBy, keywords: words }) {
      if (words.length) check(await keywords().upsert(words.map((keyword, index) => ({ workspace_id: workspaceId, keyword, added_by: addedBy, added_at: new Date(Date.parse(now()) + index).toISOString() })), { onConflict: "workspace_id,keyword", ignoreDuplicates: true }));
    },
    async removeKeywords({ workspaceId, keywords: words }) {
      // One at a time, because keywords can hold signs that have a meaning in an address.
      for (const keyword of words) check(await keywords().delete().eq("workspace_id", workspaceId).eq("keyword", keyword));
    },
    async listRuns({ workspaceId, limit = 60 }) {
      return check(await runs().select("*").eq("workspace_id", workspaceId).order("started_at", { ascending: false }).limit(limit)).map(toRun);
    },
    /** Null when another check is already open. */
    async addRun({ workspaceId, isFirst, keywords: words }) {
      const { data, error } = await runs().insert({ workspace_id: workspaceId, is_first: isFirst, keyword_count: words.length, started_at: now() }).select("*").single();
      if (error?.code === "23505") return null;
      if (error) throw error;
      const { error: problem } = await checks().insert(words.map((keyword) => ({ run_id: data.id, workspace_id: workspaceId, keyword })));
      // Nothing was sent yet, so a check without its keywords can go.
      if (problem) { await runs().delete().eq("id", data.id); throw problem; }
      return toRun(data);
    },
    async finishRun({ runId }) { check(await runs().update({ finished_at: now() }).eq("id", runId).is("finished_at", null)); },
    async listChecks({ runId, status }) {
      return (await readAll(() => { const query = checks().select(CHECK_COLUMNS).eq("run_id", runId).order("keyword"); return status ? query.eq("status", status) : query; })).map(toCheck);
    },
    async countOpen({ runId }) {
      const { count, error } = await checks().select("id", { count: "exact", head: true }).eq("run_id", runId).in("status", OPEN);
      if (error) throw error;
      return count;
    },
    /** Takes queued searches before they are paid for, so two jobs can never send the same one. */
    async claimQueued({ runId, limit }) {
      const ids = check(await checks().select("id").eq("run_id", runId).eq("status", "queued").order("keyword").limit(Math.min(limit, IDS_AT_ONCE))).map(({ id }) => id);
      if (!ids.length) return [];
      return check(await checks().update({ status: "sending", sent_at: now() }).in("id", ids).eq("status", "queued").select(CHECK_COLUMNS)).map(toCheck);
    },
    async requeue({ ids }) { check(await checks().update({ status: "queued", sent_at: null }).in("id", ids).eq("status", "sending")); },
    async setSent({ id, taskId, costMicros }) { check(await checks().update({ status: "waiting", task_id: taskId, cost_micros: costMicros }).eq("id", id).eq("status", "sending")); },
    async setChecked({ id, checkedAt, normalCount, adCount, positions }) {
      check(await checks().update({ status: "checked", checked_at: checkedAt || now(), normal_count: normalCount, ad_count: adCount, positions, message: null }).eq("id", id).eq("status", "waiting"));
    },
    async setFailed({ id, message }) { check(await checks().update({ status: "failed", message }).eq("id", id).in("status", OPEN)); },
    /** Gives up on searches in one state that were sent before a time, or on all of them. */
    async failOpen({ runId, status, before, message }) {
      const query = checks().update({ status: "failed", message }).eq("run_id", runId).eq("status", status);
      check(await (before ? query.lt("sent_at", before) : query));
    },
    /** Finished checks of one keyword or one listing, newest first. */
    async listHistory({ workspaceId, keyword, asin, from, to, offset, limit }) {
      let query = checks().select("keyword, checked_at, normal_count, ad_count, positions", { count: "exact" }).eq("workspace_id", workspaceId).eq("status", "checked").gte("checked_at", from).lt("checked_at", to);
      if (keyword) query = query.eq("keyword", keyword);
      if (asin) query = query.contains("positions", JSON.stringify([{ asin }]));
      const { data, error, count } = await query.order("checked_at", { ascending: false }).order("keyword").range(offset, offset + limit - 1);
      if (error) throw error;
      return { count, rows: data.map((row) => ({ keyword: row.keyword, checkedAt: row.checked_at, normalCount: row.normal_count, adCount: row.ad_count, positions: row.positions })) };
    },
  };
}
