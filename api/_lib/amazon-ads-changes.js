// Pausing, restarting, budget, and bid changes for Sponsored Products campaigns. Any member
// prepares a change; only a confirmer sends it. Amazon has no way to check an ads change
// without making it, so the rules here are the only check before real money is affected.
import { AmazonAdsError } from "./amazon-ads-client.js";
import { createAmazonAdsChangeStore } from "./amazon-ads-change-store.js";

const SENDING_TIMEOUT_MS = 5 * 60_000;
const SETTLE_TIMEOUT_MS = 15 * 60_000;
const MIN_BUDGET_CENTS = 100;
const MAX_CENTS = 100_000_000;
const MIN_BID_CENTS = 2;
const MAX_BID_CENTS = 100_000;
const MAX_SUGGESTIONS = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN = ["sending", "accepted", "unknown"];
export const CONFIRM_DENIED = "Your sign-in can prepare ad changes but not send them. Ask someone who can confirm ad changes to review this one.";

const refuse = (statusCode, message) => new AmazonAdsError(message, { statusCode });
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const isBid = (field) => ["bid", "default_bid"].includes(field);
const isOpen = (change) => OPEN.includes(change.status);

/** What a campaign can cost on its daily budget: nothing while paused or ended, and the higher amount while a budget rule applies. */
const dailyCents = ({ state, ended, budgetCents, ruleBudgetCents }) => (state === "ENABLED" && !ended ? Math.max(budgetCents, ruleBudgetCents || 0) : 0);
/** The total to compare with the limit. A change Amazon has not shown yet counts at its higher value. */
export function totalDailyCents(campaigns, changes = []) {
  return campaigns.reduce((total, campaign) => {
    const open = changes.filter((change) => change.campaignId === campaign.id && !isBid(change.field) && isOpen(change));
    return total + Math.max(dailyCents(campaign), dailyCents(open.reduceRight((next, change) => withChange(next, change), campaign)));
  }, 0);
}
const withChange = (campaign, { field, after }) => (field === "state" ? { ...campaign, state: after } : { ...campaign, budgetCents: after });

export function createAmazonAdsChangeService({ readAccount, client, store = createAmazonAdsChangeStore(), now = () => new Date() }) {
  const before = (milliseconds) => new Date(now().getTime() - milliseconds);

  async function read(workspaceId) {
    const account = await readAccount(workspaceId);
    // Without the bids, budgets and pausing must still work.
    const [campaigns, bids] = await Promise.all([client.listCampaigns(account), client.listBids(account).catch((error) => {
      if (!(error instanceof AmazonAdsError)) throw error;
      return { problem: error.message };
    })]);
    return { account, campaigns, bids };
  }

  /** What a change is about as Amazon has it now, or undefined when Amazon does not list it. */
  function findItem({ campaigns, bids }, { campaignId, itemId, field }) {
    const campaign = campaigns.find(({ id }) => id === campaignId);
    if (!campaign || !isBid(field)) return campaign && { campaign, value: field === "state" ? campaign.state : campaign.budgetCents };
    const target = field === "bid" ? bids.targets?.find(({ id }) => id === itemId) : null;
    const group = bids.adGroups?.find(({ id }) => id === (field === "bid" ? target?.adGroupId : itemId));
    if (group?.campaignId !== campaignId) return undefined;
    return { campaign, group, target, value: (target || group).bidCents, name: target ? [target.name, target.kind].filter(Boolean).join(", ") : `Default bid of ${group.name}` };
  }

  /** Settles changes whose result is still open, from what Amazon shows now. */
  async function settle({ workspaceId, account, ...current }) {
    await store.expireSending({ workspaceId, before: before(SENDING_TIMEOUT_MS).toISOString() });
    const changes = await store.listChanges({ workspaceId, accountId: account.accountId });
    for (const change of changes.filter(({ status }) => ["accepted", "unknown"].includes(status))) {
      // Unread bids say nothing about whether Amazon made the change.
      if (isBid(change.field) && current.bids.problem) continue;
      const shown = findItem(current, change)?.value === change.after;
      if (!shown && new Date(change.confirmedAt) > before(SETTLE_TIMEOUT_MS)) continue;
      Object.assign(change, shown ? { status: "applied", message: null } : { status: "failed", message: "Amazon still does not show this change." });
      await store.finishChange({ workspaceId, id: change.id, status: change.status, message: change.message });
    }
    return changes;
  }

  function requireItem(current, change) {
    if (isBid(change.field) && current.bids.problem) throw refuse(502, `Bids could not be read from Amazon. ${current.bids.problem}`);
    const item = findItem(current, change);
    if (!item) throw refuse(404, `Amazon no longer lists that ${isBid(change.field) ? "keyword or ad group" : "campaign"}. Reload the page.`);
    return item;
  }

  /** Refuses a change that breaks a rule, and says what it does to the daily total. */
  function assess({ current: { campaigns, bids }, changes, item: { campaign, group, target, value }, field, after, limitCents }) {
    if (campaign.ended) throw refuse(409, "This campaign has ended. Change its end date in Amazon's campaign manager first.");
    const itemId = isBid(field) ? (target || group).id : null;
    if (changes.some((change) => change.campaignId === campaign.id && isOpen(change) && (itemId ? change.itemId === itemId && change.field === field : !isBid(change.field)))) throw refuse(409, `Amazon does not show the last change to this ${itemId ? "bid" : "campaign"} yet. Try again in a few minutes.`);
    if (itemId) {
      // Compared with what is bid now, also when that is the ad group's default.
      const bidNow = value ?? group.bidCents;
      const next = after ?? group.bidCents;
      return { defaultCents: group.bidCents, isLarge: next > bidNow * 2, ...(target ? {} : { usedBy: bids.targets.filter((entry) => entry.adGroupId === group.id && entry.bidCents === null).length }) };
    }
    const totalBefore = totalDailyCents(campaigns, changes);
    const totalAfter = totalBefore - dailyCents(campaign) + dailyCents(withChange(campaign, { field, after }));
    if (totalAfter > totalBefore && totalAfter > limitCents) throw refuse(422, `This would take your daily budgets to ${money(totalAfter)}, above your limit of ${money(limitCents)}. Nothing was sent. Lower another budget, pause a campaign, or change the limit.`);
    return { totalBefore, totalAfter, isLarge: field === "budget" && after > campaign.budgetCents * 2 };
  }

  async function describe({ workspaceId, userId }, current) {
    current ||= await read(workspaceId);
    const { campaigns, bids } = current;
    const changes = await settle({ workspaceId, ...current });
    const totalCents = totalDailyCents(campaigns, changes);
    let limitCents = await store.getLimit({ workspaceId });
    // With everything paused, the limit starts at what running them all again would cost.
    const startCents = totalCents || totalDailyCents(campaigns.map((campaign) => (campaign.ended ? campaign : { ...campaign, state: "ENABLED" })));
    if (!limitCents && startCents) {
      await store.startLimit({ workspaceId, limitCents: startCents });
      limitCents = await store.getLimit({ workspaceId });
    }
    const [canConfirm, emails] = await Promise.all([store.isConfirmer({ workspaceId, userId }), store.emailsFor({ userIds: changes.flatMap((change) => [change.createdBy, change.confirmedBy]) })]);
    return {
      campaigns, bids, totalCents, limitCents, canConfirm,
      changes: changes.map(({ createdBy, confirmedBy, accountId, ...change }) => {
        const view = { ...change, preparedBy: emails.get(createdBy) || null, confirmedBy: emails.get(confirmedBy) || null };
        if (change.status !== "ready") return view;
        try {
          const item = requireItem(current, change);
          return { ...view, moved: item.value !== change.before, ...assess({ current, changes, item, field: change.field, after: change.after, limitCents }) };
        } catch (error) {
          if (!(error instanceof AmazonAdsError)) throw error;
          return { ...view, problem: error.message };
        }
      }),
    };
  }

  function send(account, { field, campaignId, itemId, after }) {
    if (field === "bid") return client.updateBid({ ...account, targetId: itemId, cents: after });
    if (field === "default_bid") return client.updateDefaultBid({ ...account, adGroupId: itemId, cents: after });
    return client.updateCampaign({ ...account, campaignId, ...(field === "state" ? { state: after } : { budgetCents: after }) });
  }

  async function requireConfirmer({ workspaceId, userId }) {
    if (!await store.isConfirmer({ workspaceId, userId })) throw refuse(403, CONFIRM_DENIED);
  }
  async function getWaiting({ workspaceId, id }) {
    const change = typeof id === "string" && UUID.test(id) ? await store.getChange({ workspaceId, id }) : null;
    if (change?.status !== "ready") throw refuse(409, "This change is no longer waiting. Reload the page.");
    return change;
  }

  return {
    describe,
    /** Amazon's suggested bids for some targets, by target id. */
    async suggestions({ workspaceId, itemIds }) {
      if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > MAX_SUGGESTIONS || !itemIds.every((id) => typeof id === "string")) throw refuse(400, `Choose up to ${MAX_SUGGESTIONS} keywords.`);
      const account = await readAccount(workspaceId);
      const { adGroups, targets } = await client.listBids(account);
      const found = {};
      // One ad group at a time, because Amazon refuses several requests at once.
      for (const { id, campaignId } of adGroups) {
        const own = targets.filter((target) => target.adGroupId === id && target.suggestionTarget && itemIds.includes(target.id));
        if (own.length) Object.assign(found, await client.suggestBids({ ...account, campaignId, adGroupId: id, targets: own }));
      }
      return found;
    },
    /** Saves a change for review. Nothing is sent to Amazon. */
    async prepare({ workspaceId, userId, campaignId, itemId = null, field, value }) {
      if (isBid(field) ? typeof itemId !== "string" || !itemId : field === "state" ? !["ENABLED", "PAUSED"].includes(value) : field !== "budget") throw refuse(400, "Choose a change to a campaign.");
      // Null takes a keyword back to its ad group's default bid.
      if (isBid(field) && !(field === "bid" && value === null) && !(Number.isInteger(value) && value >= MIN_BID_CENTS && value <= MAX_BID_CENTS)) throw refuse(422, "Enter a bid from $0.02 to $1,000.00.");
      if (field === "budget" && !(Number.isInteger(value) && value >= MIN_BUDGET_CENTS && value <= MAX_CENTS)) throw refuse(422, "Enter a daily budget of at least $1.00.");
      const current = await read(workspaceId);
      const { limitCents, ...view } = await describe({ workspaceId, userId }, current);
      const ids = { campaignId, itemId: isBid(field) ? itemId : null };
      const item = requireItem(current, { ...ids, field });
      if (item.value === value) throw refuse(422, "Amazon already has this value, so there is nothing to change.");
      assess({ current, changes: view.changes, item, field, after: value, limitCents });
      const change = await store.addChange({ workspaceId, userId, accountId: current.account.accountId, ...ids, campaign: item.campaign.name, item: item.name, field, before: item.value, after: value });
      return { changeId: change.id, controls: await describe({ workspaceId, userId }, current) };
    },
    async confirm({ workspaceId, userId, id, confirmed, largeChange = false }) {
      if (confirmed !== true) throw refuse(400, "Confirm this change before it is sent to Amazon.");
      await requireConfirmer({ workspaceId, userId });
      const change = await getWaiting({ workspaceId, id });
      const current = await read(workspaceId);
      const { account } = current;
      if (change.accountId !== account.accountId) throw refuse(409, "This change is for another ads account. Discard it.");
      const item = requireItem(current, change);
      if (item.value !== change.before) {
        const message = `This ${isBid(change.field) ? "bid" : "campaign"} changed on Amazon after the change was prepared, so nothing was sent.`;
        await store.discardChange({ workspaceId, id, message });
        throw refuse(409, `${message} Make the change again if you still want it.`);
      }
      // Claimed before the limit check, so another change can't be sent between the two.
      if (!await store.claimChange({ workspaceId, id, userId })) throw refuse(409, "This change was already sent, or another ad change is being sent. Reload the page.");
      const finish = (status, message = null) => store.finishChange({ workspaceId, id, status, message });
      try {
        const changes = (await settle({ workspaceId, ...current })).filter((entry) => entry.id !== id);
        const { isLarge } = assess({ current, changes, item, field: change.field, after: change.after, limitCents: await store.getLimit({ workspaceId }) });
        if (isLarge && largeChange !== true) throw refuse(422, `This more than doubles the ${isBid(change.field) ? "bid" : "budget"}. Tick the box to confirm that is what you want.`);
      } catch (error) {
        await finish("failed", error instanceof AmazonAdsError ? error.message : "The app could not check this change, so nothing was sent.");
        throw error;
      }
      let status;
      let message = null;
      try {
        ({ status, message } = await send(account, change));
      } catch (error) {
        status = error instanceof AmazonAdsError && !error.uncertain ? "failed" : "unknown";
        message = error instanceof AmazonAdsError ? error.message : "The request to Amazon failed.";
      }
      await finish(status, message);
      return { changeId: id, controls: await describe({ workspaceId, userId }).catch(() => null), status, message };
    },
    async discard({ workspaceId, userId, id }) {
      await getWaiting({ workspaceId, id });
      await store.discardChange({ workspaceId, id });
      return { changeId: id, controls: await describe({ workspaceId, userId }) };
    },
    async setLimit({ workspaceId, userId, limitCents, currentCents }) {
      await requireConfirmer({ workspaceId, userId });
      if (!(Number.isInteger(limitCents) && limitCents >= MIN_BUDGET_CENTS && limitCents <= MAX_CENTS)) throw refuse(422, "Enter a daily limit of at least $1.00.");
      if (limitCents === currentCents) throw refuse(422, "That is already the limit.");
      const { accountId } = await readAccount(workspaceId);
      if (!await store.setLimit({ workspaceId, accountId, userId, before: currentCents, after: limitCents })) throw refuse(409, "The limit was changed by someone else. Reload the page.");
      return { controls: await describe({ workspaceId, userId }) };
    },
  };
}
