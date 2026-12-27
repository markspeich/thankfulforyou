// Pausing, restarting, and budget changes for Sponsored Products campaigns. Any member
// prepares a change; only a confirmer sends it. Amazon has no way to check an ads change
// without making it, so the rules here are the only check before real money is affected.
import { AmazonAdsError } from "./amazon-ads-client.js";
import { createAmazonAdsChangeStore } from "./amazon-ads-change-store.js";

const SENDING_TIMEOUT_MS = 5 * 60_000;
const SETTLE_TIMEOUT_MS = 15 * 60_000;
const MIN_BUDGET_CENTS = 100;
const MAX_CENTS = 100_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN = ["sending", "accepted", "unknown"];
export const CONFIRM_DENIED = "Your sign-in can prepare ad changes but not send them. Ask someone who can confirm ad changes to review this one.";

const refuse = (statusCode, message) => new AmazonAdsError(message, { statusCode });
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const valueOf = (campaign, field) => (field === "state" ? campaign.state : campaign.budgetCents);

/** What a campaign can cost on its daily budget: nothing while paused or ended, and the higher amount while a budget rule applies. */
const dailyCents = ({ state, ended, budgetCents, ruleBudgetCents }) => (state === "ENABLED" && !ended ? Math.max(budgetCents, ruleBudgetCents || 0) : 0);
/** The total to compare with the limit. A change Amazon has not shown yet counts at its higher value. */
export function totalDailyCents(campaigns, changes = []) {
  return campaigns.reduce((total, campaign) => {
    const open = changes.filter((change) => change.campaignId === campaign.id && OPEN.includes(change.status));
    return total + Math.max(dailyCents(campaign), dailyCents(open.reduceRight((next, change) => withChange(next, change), campaign)));
  }, 0);
}
const withChange = (campaign, { field, after }) => (field === "state" ? { ...campaign, state: after } : { ...campaign, budgetCents: after });

export function createAmazonAdsChangeService({ readAccount, client, store = createAmazonAdsChangeStore(), now = () => new Date() }) {
  const before = (milliseconds) => new Date(now().getTime() - milliseconds);

  async function read(workspaceId) {
    const account = await readAccount(workspaceId);
    return { account, campaigns: await client.listCampaigns(account) };
  }

  /** Settles changes whose result is still open, from what Amazon shows now. */
  async function settle({ workspaceId, account, campaigns }) {
    await store.expireSending({ workspaceId, before: before(SENDING_TIMEOUT_MS).toISOString() });
    const changes = await store.listChanges({ workspaceId, accountId: account.accountId });
    for (const change of changes.filter(({ status }) => ["accepted", "unknown"].includes(status))) {
      const campaign = campaigns.find(({ id }) => id === change.campaignId);
      const shown = campaign && valueOf(campaign, change.field) === change.after;
      if (!shown && new Date(change.confirmedAt) > before(SETTLE_TIMEOUT_MS)) continue;
      Object.assign(change, shown ? { status: "applied", message: null } : { status: "failed", message: "Amazon still does not show this change." });
      await store.finishChange({ workspaceId, id: change.id, status: change.status, message: change.message });
    }
    return changes;
  }

  function findCampaign(campaigns, id) {
    const campaign = campaigns.find((entry) => entry.id === id);
    if (!campaign) throw refuse(404, "Amazon no longer lists that campaign. Reload the page.");
    return campaign;
  }

  /** Refuses a change that breaks a rule, and says what it does to the daily total. */
  function assess({ campaigns, changes, campaign, field, after, limitCents }) {
    if (campaign.ended) throw refuse(409, "This campaign has ended. Change its end date in Amazon's campaign manager first.");
    if (changes.some((change) => change.campaignId === campaign.id && OPEN.includes(change.status))) throw refuse(409, "Amazon does not show the last change to this campaign yet. Try again in a few minutes.");
    const totalBefore = totalDailyCents(campaigns, changes);
    const totalAfter = totalBefore - dailyCents(campaign) + dailyCents(withChange(campaign, { field, after }));
    if (totalAfter > totalBefore && totalAfter > limitCents) throw refuse(422, `This would take your daily budgets to ${money(totalAfter)}, above your limit of ${money(limitCents)}. Nothing was sent. Lower another budget, pause a campaign, or change the limit.`);
    return { totalBefore, totalAfter, isLarge: field === "budget" && after > campaign.budgetCents * 2 };
  }

  async function describe({ workspaceId, userId }, { account, campaigns } = {}) {
    if (!campaigns) ({ account, campaigns } = await read(workspaceId));
    const changes = await settle({ workspaceId, account, campaigns });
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
      campaigns, totalCents, limitCents, canConfirm,
      changes: changes.map(({ createdBy, confirmedBy, accountId, ...change }) => {
        const view = { ...change, preparedBy: emails.get(createdBy) || null, confirmedBy: emails.get(confirmedBy) || null };
        if (change.status !== "ready") return view;
        try {
          const campaign = findCampaign(campaigns, change.campaignId);
          return { ...view, moved: valueOf(campaign, change.field) !== change.before, ...assess({ campaigns, changes, campaign, field: change.field, after: change.after, limitCents }) };
        } catch (error) {
          if (!(error instanceof AmazonAdsError)) throw error;
          return { ...view, problem: error.message };
        }
      }),
    };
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
    /** Saves a change for review. Nothing is sent to Amazon. */
    async prepare({ workspaceId, userId, campaignId, field, value }) {
      if (field === "state" ? !["ENABLED", "PAUSED"].includes(value) : field !== "budget") throw refuse(400, "Choose a change to a campaign.");
      if (field === "budget" && !(Number.isInteger(value) && value >= MIN_BUDGET_CENTS && value <= MAX_CENTS)) throw refuse(422, "Enter a daily budget of at least $1.00.");
      const current = await read(workspaceId);
      const { limitCents, ...view } = await describe({ workspaceId, userId }, current);
      const campaign = findCampaign(current.campaigns, campaignId);
      if (valueOf(campaign, field) === value) throw refuse(422, "Amazon already has this value, so there is nothing to change.");
      assess({ campaigns: current.campaigns, changes: view.changes, campaign, field, after: value, limitCents });
      const change = await store.addChange({ workspaceId, userId, accountId: current.account.accountId, campaignId, campaign: campaign.name, field, before: valueOf(campaign, field), after: value });
      return { changeId: change.id, controls: await describe({ workspaceId, userId }, current) };
    },
    async confirm({ workspaceId, userId, id, confirmed, largeChange = false }) {
      if (confirmed !== true) throw refuse(400, "Confirm this change before it is sent to Amazon.");
      await requireConfirmer({ workspaceId, userId });
      const change = await getWaiting({ workspaceId, id });
      const { account, campaigns } = await read(workspaceId);
      if (change.accountId !== account.accountId) throw refuse(409, "This change is for another ads account. Discard it.");
      const campaign = findCampaign(campaigns, change.campaignId);
      if (valueOf(campaign, change.field) !== change.before) {
        const message = "This campaign changed on Amazon after the change was prepared, so nothing was sent.";
        await store.discardChange({ workspaceId, id, message });
        throw refuse(409, `${message} Make the change again if you still want it.`);
      }
      // Claimed before the limit check, so another change can't be sent between the two.
      if (!await store.claimChange({ workspaceId, id, userId })) throw refuse(409, "This change was already sent, or another ad change is being sent. Reload the page.");
      const finish = (status, message = null) => store.finishChange({ workspaceId, id, status, message });
      try {
        const changes = (await settle({ workspaceId, account, campaigns })).filter((entry) => entry.id !== id);
        const { isLarge } = assess({ campaigns, changes, campaign, field: change.field, after: change.after, limitCents: await store.getLimit({ workspaceId }) });
        if (isLarge && largeChange !== true) throw refuse(422, "This more than doubles the budget. Tick the box to confirm that is what you want.");
      } catch (error) {
        await finish("failed", error instanceof AmazonAdsError ? error.message : "The app could not check this change, so nothing was sent.");
        throw error;
      }
      let status;
      let message = null;
      try {
        ({ status, message } = await client.updateCampaign({ ...account, campaignId: campaign.id, ...(change.field === "state" ? { state: change.after } : { budgetCents: change.after }) }));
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
