import { createSupabaseAdminClient } from "./supabase-admin.js";

const COLUMNS = "id, advertiser_account_id, campaign_id, campaign_name, item_id, item_name, field, before_value, after_value, status, message, created_by, created_at, confirmed_by, confirmed_at, finished_at, reason, plan, batch_id";
const HISTORY_LIMIT = 50;
const OPEN = ["ready", "sending", "accepted", "unknown"];

function check({ data, error }) { if (error) throw error; return data; }
// A keyword without its own bid uses its ad group's default bid.
const DEFAULT_BID = "default";
const NUMBERS = ["budget", "limit", "bid", "default_bid", "new_target", "placement", "max_bid", "max_budget", "max_increase", "target_acos"];
// A keyword that is not there yet has NONE before.
const toValue = (field, value) => (value === DEFAULT_BID && field !== "name" ? null : NUMBERS.includes(field) && value !== "NONE" ? Number(value) : value);
const fromValue = (value) => (value === null ? DEFAULT_BID : String(value));
// Every limit is saved with the field `limit`. The item name says which one, and is empty for the daily limit.
export const LIMIT_COLUMNS = { limitCents: ["limit", "daily_budget_limit_cents"], maxBidCents: ["max_bid", "max_bid_cents"], maxBudgetCents: ["max_budget", "max_campaign_budget_cents"], maxIncreasePercent: ["max_increase", "max_increase_percent"] };
const fieldOf = (row) => (row.field === "limit" && row.item_name ? row.item_name : row.field);
const toChange = (row) => row && ({
  id: row.id, accountId: row.advertiser_account_id, campaignId: row.campaign_id, campaign: row.campaign_name, itemId: row.item_id, item: row.field === "limit" ? "" : row.item_name, field: fieldOf(row),
  before: toValue(fieldOf(row), row.before_value), after: toValue(fieldOf(row), row.after_value), status: row.status, message: row.message,
  createdBy: row.created_by, createdAt: row.created_at, confirmedBy: row.confirmed_by, confirmedAt: row.confirmed_at, finishedAt: row.finished_at, reason: row.reason,
  ...(row.plan ? { plan: row.plan } : {}), ...(row.batch_id ? { batchId: row.batch_id } : {}),
});

export function createAmazonAdsChangeStore({ supabase = createSupabaseAdminClient(), now = () => new Date().toISOString() } = {}) {
  const table = () => supabase.from("amazon_ads_changes");
  const suggestions = () => supabase.from("amazon_ads_suggested_bids");
  const connections = () => supabase.from("amazon_ads_connections");
  const toRow = ({ workspaceId, accountId, campaignId = null, campaign = "", itemId = null, item = "", field, before, after, userId, ...values }) => ({
    workspace_id: workspaceId, advertiser_account_id: accountId, campaign_id: campaignId, campaign_name: campaign, item_id: itemId, item_name: item, field, before_value: fromValue(before), after_value: fromValue(after), created_by: userId, created_at: now(), ...values,
  });
  const insert = async (change) => toChange(check(await table().insert(toRow(change)).select(COLUMNS).single()));
  /** Gives back who prepared the discarded changes. */
  async function discardChanges({ workspaceId, ids }) {
    const createdBy = new Set();
    // The ids travel in the address, which has a maximum length.
    for (let from = 0; from < ids.length; from += 100) {
      const discarded = check(await table().update({ status: "discarded", finished_at: now() }).eq("workspace_id", workspaceId).in("id", ids.slice(from, from + 100)).eq("status", "ready").select("created_by"));
      for (const row of discarded) createdBy.add(row.created_by);
    }
    return [...createdBy];
  }
  const logSetting = ({ field, userId, ...values }) => insert({ ...values, field: "limit", item: field === "limit" ? "" : field, userId, status: "applied", confirmed_by: userId, confirmed_at: now(), finished_at: now() });
  return {
    async isConfirmer({ workspaceId, userId }) {
      if (!userId) return false;
      return Boolean(check(await supabase.from("amazon_ads_confirmers").select("user_id").eq("workspace_id", workspaceId).eq("user_id", userId).maybeSingle()));
    },
    /** The Claude this key belongs to, and whether it may use the ads. Null for an unknown key. */
    async findAgent({ keyHash }) {
      const row = check(await supabase.from("todo_people").select("id, workspace_id, can_prepare_ad_changes").eq("key_hash", keyHash).eq("kind", "claude").maybeSingle());
      return row && { agentId: row.id, workspaceId: row.workspace_id, canPrepare: row.can_prepare_ad_changes };
    },
    /** Suggested bids by target id, as { lowCents, cents, highCents, fetchedAt }. */
    async listSuggestions({ workspaceId, accountId, since }) {
      const found = {};
      // The database gives at most 1,000 rows at a time.
      for (let from = 0; ; from += 1000) {
        const rows = check(await suggestions().select("target_id, low_cents, suggested_cents, high_cents, fetched_at").eq("workspace_id", workspaceId).eq("advertiser_account_id", accountId).gte("fetched_at", since).order("target_id").range(from, from + 999));
        for (const row of rows) found[row.target_id] = { lowCents: row.low_cents, cents: row.suggested_cents, highCents: row.high_cents, fetchedAt: row.fetched_at };
        if (rows.length < 1000) return found;
      }
    },
    async saveSuggestions({ workspaceId, accountId, suggestions: found }) {
      const rows = Object.entries(found).map(([id, { lowCents, cents, highCents }]) => ({ workspace_id: workspaceId, advertiser_account_id: accountId, target_id: id, low_cents: lowCents, suggested_cents: cents, high_cents: highCents, fetched_at: now() }));
      if (rows.length) check(await suggestions().upsert(rows));
    },
    /** What only a confirmer sets. Null means there is no such limit. */
    async getLimits({ workspaceId }) {
      const row = check(await connections().select([...Object.values(LIMIT_COLUMNS).map(([, column]) => column), "sending_stopped"].join(", ")).eq("workspace_id", workspaceId).maybeSingle());
      return { ...Object.fromEntries(Object.entries(LIMIT_COLUMNS).map(([name, [, column]]) => [name, row?.[column] ?? null])), isStopped: Boolean(row?.sending_stopped) };
    },
    // Two people opening the page together must not replace a limit someone just chose.
    async startLimit({ workspaceId, limitCents }) {
      check(await connections().update({ daily_budget_limit_cents: limitCents }).eq("workspace_id", workspaceId).is("daily_budget_limit_cents", null));
    },
    /** Saves the limits in `after` that differ from `before`. False when someone else changed one in the meantime. */
    async setLimits({ workspaceId, userId, before, after }) {
      const changed = Object.entries(LIMIT_COLUMNS).filter(([name]) => before[name] !== after[name]);
      let saving = connections().update(Object.fromEntries(changed.map(([name, [, column]]) => [column, after[name]]))).eq("workspace_id", workspaceId);
      for (const [name, [, column]] of changed) saving = before[name] === null ? saving.is(column, null) : saving.eq(column, before[name]);
      const [row] = check(await saving.select("advertiser_account_id"));
      if (!row) return false;
      for (const [name, [field]] of changed) await logSetting({ workspaceId, userId, accountId: row.advertiser_account_id, field, before: before[name], after: after[name] });
      return true;
    },
    /** Works without Amazon, so sending can always be stopped. */
    async setStopped({ workspaceId, userId, isStopped }) {
      const [row] = check(await connections().update({ sending_stopped: isStopped }).eq("workspace_id", workspaceId).eq("sending_stopped", !isStopped).select("advertiser_account_id"));
      if (row) await logSetting({ workspaceId, userId, accountId: row.advertiser_account_id, field: "sending", before: isStopped ? "ON" : "OFF", after: isStopped ? "OFF" : "ON" });
    },
    /** The ACOS the dashboard draws a line at. It limits nothing. */
    async getTargetAcos({ workspaceId }) {
      return check(await connections().select("target_acos_percent").eq("workspace_id", workspaceId).maybeSingle())?.target_acos_percent ?? null;
    },
    /** False when someone else changed the target in the meantime. */
    async setTargetAcos({ workspaceId, userId, accountId, before, after }) {
      const saving = connections().update({ target_acos_percent: after }).eq("workspace_id", workspaceId);
      const [row] = check(await (before === null ? saving.is("target_acos_percent", null) : saving.eq("target_acos_percent", before)).select("workspace_id"));
      if (row) await logSetting({ workspaceId, userId, accountId, field: "target_acos", before, after });
      return Boolean(row);
    },
    /** Every ad change that is on Amazon, oldest first, without settings of this app. */
    async listApplied({ workspaceId, accountId }) {
      const found = [];
      // The database gives at most 1,000 rows at a time.
      for (let from = 0; ; from += 1000) {
        const rows = check(await table().select("id, campaign_id, campaign_name, item_id, item_name, field, before_value, after_value, finished_at").eq("workspace_id", workspaceId).eq("advertiser_account_id", accountId).eq("status", "applied").neq("field", "limit").not("finished_at", "is", null).order("finished_at").order("id").range(from, from + 999));
        found.push(...rows.map((row) => { const { campaignId, campaign, itemId, item, field, before, after, finishedAt } = toChange(row); return { campaignId, campaign, itemId, item, field, before, after, finishedAt }; }));
        if (rows.length < 1000) return found;
      }
    },
    async listChanges({ workspaceId, accountId }) {
      const recent = () => table().select(COLUMNS).eq("workspace_id", workspaceId).eq("advertiser_account_id", accountId).order("created_at", { ascending: false });
      // Changes that still need something always show, however many finished ones are newer.
      const [open, finished] = await Promise.all([recent().in("status", OPEN), recent().not("status", "in", `(${OPEN.join(",")})`).limit(HISTORY_LIMIT)]);
      return [...check(open), ...check(finished)].map(toChange).sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt));
    },
    async countReady({ workspaceId, accountId }) {
      const { count, error } = await table().select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("advertiser_account_id", accountId).eq("status", "ready");
      if (error) throw error;
      return count || 0;
    },
    /** One person's or Claude's changes that were confirmed or discarded at or after a time, oldest first. */
    async listDecided({ workspaceId, accountId, createdBy, since }) {
      const found = [];
      // The database gives at most 1,000 rows at a time.
      for (let from = 0; ; from += 1000) {
        const rows = check(await table().select(COLUMNS).eq("workspace_id", workspaceId).eq("advertiser_account_id", accountId).eq("created_by", createdBy).gte("finished_at", since).order("finished_at").order("id").range(from, from + 999));
        found.push(...rows.map(toChange));
        if (rows.length < 1000) return found;
      }
    },
    async getChange({ workspaceId, id }) {
      return toChange(check(await table().select(COLUMNS).eq("workspace_id", workspaceId).eq("id", id).maybeSingle()));
    },
    // Only the newest waiting change of a campaign, or of one bid, can be confirmed.
    async addChange({ workspaceId, campaignId, itemId = null, ...change }) {
      const waiting = table().update({ status: "discarded", finished_at: now() }).eq("workspace_id", workspaceId).eq("campaign_id", campaignId).eq("status", "ready");
      check(await (itemId ? waiting.eq("item_id", itemId).eq("field", change.field) : waiting.is("item_id", null)));
      return insert({ workspaceId, campaignId, itemId, ...change });
    },
    async discardChange({ workspaceId, id, message = null }) {
      return Boolean(check(await table().update({ status: "discarded", message, finished_at: now() }).eq("workspace_id", workspaceId).eq("id", id).eq("status", "ready").select("id")).length);
    },
    discardChanges,
    /** Saves many changes for review in the order given, then takes away the waiting ones they replace. Gives back their ids. */
    async addChanges({ workspaceId, accountId, userId, changes, replacedIds }) {
      const ids = [];
      for (let from = 0; from < changes.length; from += 100) {
        const rows = check(await table().insert(changes.slice(from, from + 100).map((change) => toRow({ workspaceId, accountId, userId, ...change }))).select("id"));
        ids.push(...rows.map(({ id }) => id));
      }
      await discardChanges({ workspaceId, ids: replacedIds });
      return ids;
    },
    /** The changes that were confirmed together. */
    async listBatch({ workspaceId, accountId, batchId }) {
      return check(await table().select(COLUMNS).eq("workspace_id", workspaceId).eq("advertiser_account_id", accountId).eq("batch_id", batchId).order("created_at").order("id").limit(1000)).map(toChange);
    },
    // True only for the one request that may send this change to Amazon.
    // `from` is `failed` to finish a new campaign that is not complete.
    async claimChange({ workspaceId, id, userId, from = "ready", batchId = null }) {
      const { data, error } = await table().update({ status: "sending", confirmed_by: userId, confirmed_at: now(), ...(batchId ? { batch_id: batchId } : {}) }).eq("workspace_id", workspaceId).eq("id", id).eq("status", from).select("id");
      if (error?.code === "23505") return false;
      return Boolean(check({ data, error }).length);
    },
    async finishChange({ workspaceId, id, status, message = null }) {
      check(await table().update({ status, message, finished_at: now() }).eq("workspace_id", workspaceId).eq("id", id).in("status", ["sending", "accepted", "unknown"]));
    },
    /** Saves the id Amazon gave a new campaign, so a later try goes on with the same one. */
    async setCampaign({ workspaceId, id, campaignId }) {
      check(await table().update({ campaign_id: campaignId }).eq("workspace_id", workspaceId).eq("id", id).eq("field", "new_campaign"));
    },
    // A send that never reported back may or may not have reached Amazon.
    async expireSending({ workspaceId, before }) {
      check(await table().update({ status: "unknown" }).eq("workspace_id", workspaceId).eq("status", "sending").lt("confirmed_at", before));
    },
    /** Who made each change: a person's email address or a Claude's name. */
    async namesFor({ workspaceId, ids }) {
      const wanted = [...new Set(ids.filter(Boolean))];
      const agents = wanted.length ? check(await supabase.from("todo_people").select("id, name").eq("workspace_id", workspaceId).in("id", wanted)) : [];
      const names = new Map(agents.map(({ id, name }) => [id, name]));
      return new Map(await Promise.all(wanted.map(async (userId) => {
        if (names.has(userId)) return [userId, names.get(userId)];
        const { data } = await supabase.auth.admin.getUserById(userId);
        return [userId, data?.user?.email || "Unknown sign-in"];
      })));
    },
  };
}
