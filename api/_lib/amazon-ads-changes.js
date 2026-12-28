// Pausing, restarting, budget, and bid changes for Sponsored Products campaigns and keywords. Any member,
// or a Claude with ads access (agentId), prepares a change; only a confirmer sends it. Amazon has no way to check an ads change
// without making it, so the rules here are the only check before real money is affected.
import { AmazonAdsError } from "./amazon-ads-client.js";
import { createAmazonAdsChangeStore } from "./amazon-ads-change-store.js";
import { createCampaign, isMade, newCampaignId, readCampaignPlan, sameName } from "./amazon-ads-new-campaign.js";
import { createListingCatalogStore } from "./listing-catalog-store.js";

const SENDING_TIMEOUT_MS = 5 * 60_000;
const SETTLE_TIMEOUT_MS = 15 * 60_000;
const MIN_BUDGET_CENTS = 100;
const MAX_CENTS = 100_000_000;
const MIN_BID_CENTS = 2;
const MAX_BID_CENTS = 100_000;
const MAX_SUGGESTIONS = 25;
const MAX_REASON = 500;
// More than this can't be reviewed with care.
const MAX_AGENT_WAITING = 200;
// The page sends a longer list in parts, so it can show how far it is.
const MAX_CONFIRMED_AT_ONCE = 10;
const MAX_DISCARDED_AT_ONCE = 500;
// The hourly job asks for one ad group's suggestions this many at a time, and again after a day.
const SUGGESTIONS_PER_REQUEST = 100;
const SUGGESTION_FRESH_MS = 20 * 60 * 60_000;
const SUGGESTION_SHOWN_MS = 7 * 24 * 60 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN = ["sending", "accepted", "unknown"];
export const CONFIRM_DENIED = "Your sign-in can prepare ad changes but not send them. Ask someone who can confirm ad changes to review this one.";

const refuse = (statusCode, message) => new AmazonAdsError(message, { statusCode });
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const isBid = (field) => ["bid", "default_bid"].includes(field);
// Changes to one keyword, other target, or ad group instead of the whole campaign.
const isItem = (field) => isBid(field) || ["target_state", "negative"].includes(field);
const isNewCampaign = ({ field }) => field === "new_campaign";
const INCOMPLETE = "The campaign is on Amazon, paused, but the app stopped before it was complete.";
const findShopListings = async (workspaceId) => (await createListingCatalogStore().getSnapshots({ workspaceId })).amazon?.items || [];
const nounFor = (field) => (isBid(field) ? "bid" : field === "negative" ? "negative keyword" : isItem(field) ? "keyword" : "campaign");
const VALUES = { state: ["ENABLED", "PAUSED"], target_state: ["ENABLED", "PAUSED"], negative: ["ADDED", "REMOVED"] };
// The most words Amazon takes in a negative keyword of each type.
const NEGATIVE_WORDS = { PHRASE: 4, EXACT: 10 };
const MAX_NEGATIVE_LENGTH = 80;
const NEGATIVE_KINDS = { PHRASE: "Negative phrase", EXACT: "Negative exact", BROAD: "Negative broad" };
const plainWords = (text) => text.trim().replace(/\s+/g, " ").toLowerCase();
// What a negative keyword is stays the same after Amazon deletes it, so taking one off can be changed back.
const negativeId = ({ campaignId, adGroupId, matchType, keyword }) => `${adGroupId || campaignId}|${matchType}|${plainWords(keyword)}`;
function readNegativeId(itemId, campaignId) {
  const [place, matchType, keyword] = itemId.split("|");
  return { adGroupId: place === campaignId ? null : place, matchType, keyword };
}
const isOpen = (change) => OPEN.includes(change.status);

/** What a campaign can cost on its daily budget: nothing while paused or ended, and the higher amount while a budget rule applies. */
const dailyCents = ({ state, ended, budgetCents, ruleBudgetCents }) => (state === "ENABLED" && !ended ? Math.max(budgetCents, ruleBudgetCents || 0) : 0);
/** The total to compare with the limit. A change Amazon has not shown yet counts at its higher value. */
export function totalDailyCents(campaigns, changes = []) {
  return campaigns.reduce((total, campaign) => {
    const open = changes.filter((change) => change.campaignId === campaign.id && !isItem(change.field) && !isNewCampaign(change) && isOpen(change));
    return total + Math.max(dailyCents(campaign), dailyCents(open.reduceRight((next, change) => withChange(next, change), campaign)));
  }, 0);
}
const withChange = (campaign, { field, after }) => (field === "state" ? { ...campaign, state: after } : { ...campaign, budgetCents: after });

export function createAmazonAdsChangeService({ readAccount, client, store = createAmazonAdsChangeStore(), alert = () => {}, findListings = findShopListings, now = () => new Date() }) {
  const told = new Set();
  /** Lets the Claude who prepared a change know that a person decided on it. Once per request is enough. */
  function tell({ workspaceId, createdBy }) {
    if (!createdBy || told.has(createdBy)) return;
    told.add(createdBy);
    alert({ workspaceId, createdBy });
  }
  const before = (milliseconds) => new Date(now().getTime() - milliseconds);

  async function read(workspaceId) {
    const account = await readAccount(workspaceId);
    // Without the bids, budgets and pausing must still work.
    const orProblem = (error) => {
      if (!(error instanceof AmazonAdsError)) throw error;
      return { problem: error.message };
    };
    const [campaigns, bids, found] = await Promise.all([client.listCampaigns(account), client.listBids(account).catch(orProblem), client.listNegatives(account).catch(orProblem)]);
    // Amazon names only the ad group of a negative that is in one.
    const campaignOf = ({ campaignId, adGroupId }) => (adGroupId ? bids.adGroups?.find(({ id }) => id === adGroupId)?.campaignId : campaignId);
    const negatives = found.problem || bids.problem ? { problem: found.problem || bids.problem } : found.map((entry) => ({ ...entry, campaignId: campaignOf(entry) })).filter(({ campaignId }) => campaignId).map((entry) => ({ id: negativeId(entry), ...entry }));
    return { account, campaigns, bids, negatives };
  }

  /** What a change is about as Amazon has it now, or undefined when Amazon does not list it. */
  function findItem({ campaigns, bids, negatives }, { campaignId, itemId, field }) {
    const campaign = campaigns.find(({ id }) => id === campaignId);
    if (!campaign || !isItem(field)) return campaign && { campaign, value: field === "state" ? campaign.state : campaign.budgetCents };
    if (field === "negative") {
      const { adGroupId, matchType, keyword } = readNegativeId(itemId, campaignId);
      const group = adGroupId && bids.adGroups?.find(({ id }) => id === adGroupId);
      if (adGroupId && group?.campaignId !== campaignId) return undefined;
      return { campaign, group, value: negatives.some?.((entry) => entry.campaignId === campaignId && entry.id === itemId) ? "ADDED" : "REMOVED", name: `${keyword}, ${NEGATIVE_KINDS[matchType] || "Negative"}` };
    }
    const target = field !== "default_bid" ? bids.targets?.find(({ id }) => id === itemId) : null;
    const group = bids.adGroups?.find(({ id }) => id === (field === "default_bid" ? itemId : target?.adGroupId));
    if (group?.campaignId !== campaignId) return undefined;
    return { campaign, group, target, value: field === "target_state" ? target.state : (target || group).bidCents, name: target ? [target.name, target.kind].filter(Boolean).join(", ") : `Default bid of ${group.name}` };
  }

  /** Settles changes whose result is still open, from what Amazon shows now. */
  async function settle({ workspaceId, account, ...current }) {
    await store.expireSending({ workspaceId, before: before(SENDING_TIMEOUT_MS).toISOString() });
    const changes = await store.listChanges({ workspaceId, accountId: account.accountId });
    for (const change of changes.filter(({ status }) => ["accepted", "unknown"].includes(status))) {
      if (isNewCampaign(change)) {
        const made = current.campaigns.find(({ id, name }) => (isMade(change) ? id === change.campaignId : sameName(name, change.plan.name)));
        if (!made && new Date(change.confirmedAt) > before(SETTLE_TIMEOUT_MS)) continue;
        if (made && !isMade(change)) await store.setCampaign({ workspaceId, id: change.id, campaignId: made.id });
        Object.assign(change, { status: "failed", ...(made ? { campaignId: made.id, message: INCOMPLETE } : { message: "Amazon does not show this campaign." }) });
        await store.finishChange({ workspaceId, id: change.id, status: change.status, message: change.message });
        continue;
      }
      // Unread bids say nothing about whether Amazon made the change.
      if (isItem(change.field) && (current.bids.problem || (change.field === "negative" && current.negatives.problem))) continue;
      const shown = findItem(current, change)?.value === change.after;
      if (!shown && new Date(change.confirmedAt) > before(SETTLE_TIMEOUT_MS)) continue;
      Object.assign(change, shown ? { status: "applied", message: null } : { status: "failed", message: "Amazon still does not show this change." });
      await store.finishChange({ workspaceId, id: change.id, status: change.status, message: change.message });
    }
    return changes;
  }

  /** Refuses a new campaign that could not be made, or never run, as things are now. */
  function assessNewCampaign({ campaigns }, { plan }, limitCents) {
    if (campaigns.some(({ name }) => sameName(name, plan.name))) throw refuse(409, `Amazon already has a campaign named "${plan.name}".`);
    if (limitCents && plan.budgetCents > limitCents) throw refuse(422, `A budget of ${money(plan.budgetCents)} a day is above the daily limit of ${money(limitCents)} for all campaigns together.`);
    return { moved: false };
  }

  function requireItem(current, change) {
    if (isItem(change.field) && current.bids.problem) throw refuse(502, `Keywords and bids could not be read from Amazon. ${current.bids.problem}`);
    if (change.field === "negative" && current.negatives.problem) throw refuse(502, `Negative keywords could not be read from Amazon. ${current.negatives.problem}`);
    const item = findItem(current, change);
    if (!item) throw refuse(404, `Amazon no longer lists that ${isItem(change.field) ? "keyword or ad group" : "campaign"}. Reload the page.`);
    return item;
  }

  /** Refuses a change that breaks a rule, and says what it does to the daily total. */
  function assess({ current: { campaigns, bids }, changes, item: { campaign, group, target, value }, itemId, field, after, limitCents }) {
    if (campaign.ended) throw refuse(409, "This campaign has ended. Change its end date in Amazon's campaign manager first.");
    if (changes.some((change) => change.campaignId === campaign.id && isOpen(change) && (itemId ? change.itemId === itemId && change.field === field : !isItem(change.field)))) throw refuse(409, `Amazon does not show the last change to this ${nounFor(field)} yet. Try again in a few minutes.`);
    if (["target_state", "negative"].includes(field)) return { isLarge: false };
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
    const { campaigns, bids, negatives, account } = current;
    const changes = await settle({ workspaceId, ...current });
    const totalCents = totalDailyCents(campaigns, changes);
    let limitCents = await store.getLimit({ workspaceId });
    // With everything paused, the limit starts at what running them all again would cost.
    const startCents = totalCents || totalDailyCents(campaigns.map((campaign) => (campaign.ended ? campaign : { ...campaign, state: "ENABLED" })));
    if (!limitCents && startCents) {
      await store.startLimit({ workspaceId, limitCents: startCents });
      limitCents = await store.getLimit({ workspaceId });
    }
    const [suggestions, canConfirm, names] = await Promise.all([store.listSuggestions({ workspaceId, accountId: account.accountId, since: before(SUGGESTION_SHOWN_MS).toISOString() }), store.isConfirmer({ workspaceId, userId }), store.namesFor({ workspaceId, ids: changes.flatMap((change) => [change.createdBy, change.confirmedBy]) })]);
    return {
      campaigns, bids: bids.problem ? bids : { ...bids, suggestions }, negatives: negatives.problem ? negatives : negatives.map(({ targetId, ...entry }) => entry), totalCents, limitCents, canConfirm,
      changes: changes.map(({ createdBy, confirmedBy, accountId, ...change }) => {
        const view = { ...change, preparedBy: names.get(createdBy) || null, confirmedBy: names.get(confirmedBy) || null };
        if (change.status !== "ready") return view;
        try {
          if (isNewCampaign(change)) return { ...view, ...assessNewCampaign(current, change, limitCents) };
          const item = requireItem(current, change);
          return { ...view, moved: item.value !== change.before, ...assess({ current, changes, item, itemId: change.itemId, field: change.field, after: change.after, limitCents }) };
        } catch (error) {
          if (!(error instanceof AmazonAdsError)) throw error;
          return { ...view, problem: error.message };
        }
      }),
    };
  }

  function send({ account, negatives }, { field, campaignId, itemId, after }) {
    if (field === "negative" && after === "ADDED") return client.addNegative({ ...account, campaignId, ...readNegativeId(itemId, campaignId) });
    if (field === "negative") return client.removeNegatives({ ...account, targetIds: negatives.filter((entry) => entry.campaignId === campaignId && entry.id === itemId).map(({ targetId }) => targetId) });
    if (field === "bid") return client.updateBid({ ...account, targetId: itemId, cents: after });
    if (field === "default_bid") return client.updateDefaultBid({ ...account, adGroupId: itemId, cents: after });
    if (field === "target_state") return client.updateTargetState({ ...account, targetId: itemId, state: after });
    return client.updateCampaign({ ...account, campaignId, ...(field === "state" ? { state: after } : { budgetCents: after }) });
  }

  async function suggest({ workspaceId, account, ...request }) {
    const found = await client.suggestBids({ ...account, ...request });
    await store.saveSuggestions({ workspaceId, accountId: account.accountId, suggestions: found });
    return found;
  }

  async function requireConfirmer({ workspaceId, userId }) {
    if (!await store.isConfirmer({ workspaceId, userId })) throw refuse(403, CONFIRM_DENIED);
  }
  async function getWaiting({ workspaceId, id }) {
    const change = typeof id === "string" && UUID.test(id) ? await store.getChange({ workspaceId, id }) : null;
    if (change?.status !== "ready") throw refuse(409, "This change is no longer waiting. Reload the page.");
    return change;
  }

  /** The id of a negative keyword to add, after checking what Amazon would refuse. */
  function newNegativeId({ campaignId, adGroupId, matchType, keyword }) {
    if (!Object.hasOwn(NEGATIVE_WORDS, matchType)) throw refuse(400, "Choose PHRASE or EXACT as the `matchType` of the negative keyword.");
    const words = typeof keyword === "string" ? plainWords(keyword) : "";
    if (!words || words.length > MAX_NEGATIVE_LENGTH || words.includes("|") || words.split(" ").length > NEGATIVE_WORDS[matchType]) throw refuse(422, `A negative ${matchType.toLowerCase()} keyword needs 1 to ${NEGATIVE_WORDS[matchType]} words in \`keyword\`, with at most ${MAX_NEGATIVE_LENGTH} characters.`);
    if (adGroupId !== null && (typeof adGroupId !== "string" || !adGroupId || adGroupId.includes("|"))) throw refuse(400, "Give the id of the ad group, or leave `adGroupId` out for the whole campaign.");
    return negativeId({ campaignId, adGroupId, matchType, keyword: words });
  }

  function requireReason(reason, agentId) {
    if (typeof reason !== "string" || reason.trim().length > MAX_REASON || (agentId && !reason.trim())) throw refuse(400, `Say why in \`reason\`, in at most ${MAX_REASON} characters.`);
  }
  function requireIds(ids, most) {
    if (!Array.isArray(ids) || !ids.length || ids.length > most || new Set(ids).size !== ids.length || !ids.every((id) => typeof id === "string" && UUID.test(id))) throw refuse(400, `Choose up to ${most} changes.`);
  }

  /** Makes a confirmed campaign on Amazon, paused, or finishes one that is not complete. */
  async function sendNewCampaign({ workspaceId, userId, change }) {
    const { id } = change;
    const current = await read(workspaceId);
    const { account } = current;
    if (change.accountId !== account.accountId) throw refuse(409, "This change is for another ads account. Discard it.");
    const isAgain = change.status === "failed";
    if (isMade(change)) {
      if (!current.campaigns.some((campaign) => campaign.id === change.campaignId)) throw refuse(404, "Amazon no longer lists that campaign. Reload the page.");
    } else assessNewCampaign(current, change, await store.getLimit({ workspaceId }));
    if (!await store.claimChange({ workspaceId, id, userId, from: isAgain ? "failed" : "ready" })) throw refuse(409, "This change was already sent, or another ad change is being sent. Reload the page.");
    let made = isMade(change);
    let answer;
    try {
      answer = await createCampaign({ client, account, plan: change.plan, campaignId: made ? change.campaignId : null, startsAt: now(), onMade: async (campaignId) => { made = true; await store.setCampaign({ workspaceId, id, campaignId }); } });
    } catch (error) {
      if (!(error instanceof AmazonAdsError)) await store.finishChange({ workspaceId, id, status: made ? "failed" : "unknown", message: made ? INCOMPLETE : "The request to Amazon failed." });
      if (!(error instanceof AmazonAdsError)) throw error;
      answer = { status: error.uncertain ? "unknown" : "failed", message: error.message };
    }
    await store.finishChange({ workspaceId, id, ...answer });
    tell({ workspaceId, createdBy: change.createdBy });
    return { ...answer, isAnswered: true };
  }

  /** Whether a Claude may save one more change, after `same` picked out the waiting one it replaces. */
  async function requireRoom({ workspaceId, accountId, agentId, same, noun }) {
    const waiting = (await store.listChanges({ workspaceId, accountId })).filter(({ status }) => status === "ready");
    const replaced = waiting.find(same);
    if (replaced && replaced.createdBy !== agentId) throw refuse(409, `Someone else's change to this ${noun} is waiting for review. Nothing was saved.`);
    if (!replaced && waiting.filter(({ createdBy }) => createdBy === agentId).length >= MAX_AGENT_WAITING) throw refuse(409, `${MAX_AGENT_WAITING} of your changes are waiting for review already. Discard some or wait for the review.`);
  }

  /** Sends one waiting change that was confirmed. `known` is what Amazon showed a moment ago, for sending several in a row. */
  async function sendWaiting({ workspaceId, userId, id, largeChange, known = null }) {
    const change = await getWaiting({ workspaceId, id });
    if (isNewCampaign(change)) {
      if (known) throw refuse(409, `The new campaign "${change.plan.name}" needs its own review.`);
      return sendNewCampaign({ workspaceId, userId, change });
    }
    // The daily limit needs the budgets as they are now, after any change just sent.
    const current = known && isItem(change.field) ? known : await read(workspaceId);
    const { account } = current;
    if (change.accountId !== account.accountId) throw refuse(409, "This change is for another ads account. Discard it.");
    const item = requireItem(current, change);
    if (item.value !== change.before) {
      const message = `This ${nounFor(change.field)} changed on Amazon after the change was prepared, so nothing was sent.`;
      await store.discardChange({ workspaceId, id, message });
      tell({ workspaceId, createdBy: change.createdBy });
      throw refuse(409, `${message} Make the change again if you still want it.`);
    }
    // Claimed before the limit check, so another change can't be sent between the two.
    if (!await store.claimChange({ workspaceId, id, userId })) throw refuse(409, "This change was already sent, or another ad change is being sent. Reload the page.");
    const finish = async (status, message = null) => {
      await store.finishChange({ workspaceId, id, status, message });
      tell({ workspaceId, createdBy: change.createdBy });
    };
    try {
      const changes = (await settle({ workspaceId, ...current })).filter((entry) => entry.id !== id);
      const { isLarge } = assess({ current, changes, item, itemId: change.itemId, field: change.field, after: change.after, limitCents: await store.getLimit({ workspaceId }) });
      if (isLarge && largeChange !== true) throw refuse(422, `This more than doubles the ${isBid(change.field) ? "bid" : "budget"}. Tick the box to confirm that is what you want.`);
    } catch (error) {
      await finish("failed", error instanceof AmazonAdsError ? error.message : "The app could not check this change, so nothing was sent.");
      throw error;
    }
    let status;
    let message = null;
    let isAnswered = true;
    try {
      ({ status, message } = await send(current, change));
    } catch (error) {
      isAnswered = false;
      status = error instanceof AmazonAdsError && !error.uncertain ? "failed" : "unknown";
      message = error instanceof AmazonAdsError ? error.message : "The request to Amazon failed.";
    }
    await finish(status, message);
    return { status, message, isAnswered };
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
        if (own.length) Object.assign(found, await suggest({ workspaceId, account, campaignId, adGroupId: id, targets: own }));
      }
      return found;
    },
    /** Asks for the suggested bids that are missing or a day old, for as long as `isTimeLeft` says. */
    async refreshSuggestions({ workspaceId, isTimeLeft = () => true }) {
      const account = await readAccount(workspaceId);
      const [{ adGroups, targets }, fresh] = await Promise.all([client.listBids(account), store.listSuggestions({ workspaceId, accountId: account.accountId, since: before(SUGGESTION_FRESH_MS).toISOString() })]);
      const requests = adGroups.flatMap(({ id, campaignId }) => {
        const missing = targets.filter((target) => target.adGroupId === id && target.suggestionTarget && !fresh[target.id]);
        return Array.from({ length: Math.ceil(missing.length / SUGGESTIONS_PER_REQUEST) }, (_, index) => ({ campaignId, adGroupId: id, targets: missing.slice(index * SUGGESTIONS_PER_REQUEST, (index + 1) * SUGGESTIONS_PER_REQUEST) }));
      });
      // Starts somewhere else each hour, so one refused ad group does not hold up the others.
      const first = requests.length ? now().getUTCHours() % requests.length : 0;
      let saved = 0;
      for (const request of [...requests.slice(first), ...requests.slice(0, first)]) {
        if (!isTimeLeft()) break;
        try { saved += Object.keys(await suggest({ workspaceId, account, ...request })).length; }
        catch (error) { if (!(error instanceof AmazonAdsError)) throw error; }
      }
      return { saved };
    },
    /** Saves a change for review. Nothing is sent to Amazon. A negative keyword is named by its id, or by its words, type, and place. */
    async prepare({ workspaceId, userId, agentId = null, campaignId, itemId = null, field, value, reason = "", keyword = null, matchType = null, adGroupId = null }) {
      if (field === "negative" && !itemId) itemId = newNegativeId({ campaignId, adGroupId, matchType, keyword });
      if ((isItem(field) && (typeof itemId !== "string" || !itemId)) || (VALUES[field] ? !VALUES[field].includes(value) : !isBid(field) && field !== "budget")) throw refuse(400, "Choose a change to a campaign.");
      // Null takes a keyword back to its ad group's default bid.
      if (isBid(field) && !(field === "bid" && value === null) && !(Number.isInteger(value) && value >= MIN_BID_CENTS && value <= MAX_BID_CENTS)) throw refuse(422, "Enter a bid from $0.02 to $1,000.00.");
      if (field === "budget" && !(Number.isInteger(value) && value >= MIN_BUDGET_CENTS && value <= MAX_CENTS)) throw refuse(422, "Enter a daily budget of at least $1.00.");
      requireReason(reason, agentId);
      const current = await read(workspaceId);
      const { limitCents, ...view } = await describe({ workspaceId, userId }, current);
      const ids = { campaignId, itemId: isItem(field) ? itemId : null };
      const item = requireItem(current, { ...ids, field });
      if (field === "negative") {
        // An id can come back from the log, so its words are checked like new ones.
        if (value === "ADDED" && newNegativeId({ campaignId, ...readNegativeId(itemId, campaignId) }) !== itemId) throw refuse(400, "This is not a negative keyword's id.");
        if (item.value === value) throw refuse(422, value === "ADDED" ? "Amazon already has this negative keyword there." : "Amazon does not list this negative keyword there.");
      }
      if (item.value === value) throw refuse(422, "Amazon already has this value, so there is nothing to change.");
      assess({ current, changes: view.changes, item, itemId: ids.itemId, field, after: value, limitCents });
      if (agentId) {
        await requireRoom({ workspaceId, accountId: current.account.accountId, agentId, noun: nounFor(field), same: (change) => change.campaignId === campaignId && change.itemId === ids.itemId && (!ids.itemId || change.field === field) });
      }
      const change = await store.addChange({ workspaceId, userId: agentId || userId, reason: reason.trim(), accountId: current.account.accountId, ...ids, campaign: item.campaign.name, item: item.name, field, before: item.value, after: value });
      return { changeId: change.id, controls: await describe({ workspaceId, userId }, current) };
    },
    /** Saves a new campaign for review. A new version with the same name replaces the one that is waiting. */
    async prepareCampaign({ workspaceId, userId, agentId = null, campaign, reason = "" }) {
      requireReason(reason, agentId);
      const plan = readCampaignPlan(campaign, await findListings(workspaceId));
      const current = await read(workspaceId);
      const { accountId } = current.account;
      const { limitCents } = await describe({ workspaceId, userId }, current);
      assessNewCampaign(current, { plan }, limitCents);
      const campaignId = newCampaignId(plan.name);
      if (agentId) await requireRoom({ workspaceId, accountId, agentId, noun: "campaign", same: (change) => change.campaignId === campaignId });
      const change = await store.addChange({ workspaceId, userId: agentId || userId, reason: reason.trim(), accountId, campaignId, campaign: plan.name, field: "new_campaign", before: "NONE", after: "CREATED", plan });
      return { changeId: change.id, controls: await describe({ workspaceId, userId }, current) };
    },
    /** Adds what is missing to a new campaign that Amazon has only in part. */
    async finishCampaign({ workspaceId, userId, id, confirmed }) {
      if (confirmed !== true) throw refuse(400, "Confirm this campaign before it is sent to Amazon.");
      await requireConfirmer({ workspaceId, userId });
      const change = typeof id === "string" && UUID.test(id) ? await store.getChange({ workspaceId, id }) : null;
      if (!change || !isNewCampaign(change) || change.status !== "failed") throw refuse(409, "There is nothing left to finish for this campaign. Reload the page.");
      const { status, message } = await sendNewCampaign({ workspaceId, userId, change });
      return { changeId: id, controls: await describe({ workspaceId, userId }).catch(() => null), status, message };
    },
    async confirm({ workspaceId, userId, id, confirmed, largeChange = false }) {
      if (confirmed !== true) throw refuse(400, "Confirm this change before it is sent to Amazon.");
      await requireConfirmer({ workspaceId, userId });
      const { status, message } = await sendWaiting({ workspaceId, userId, id, largeChange });
      return { changeId: id, controls: await describe({ workspaceId, userId }).catch(() => null), status, message };
    },
    /**
     * Sends several confirmed changes, one after the other. One that breaks a rule does not hold up the rest, but
     * nothing more is sent once Amazon stops answering. `largeIds` are the ones confirmed as more than double.
     */
    async confirmMany({ workspaceId, userId, ids, confirmed, largeIds = [] }) {
      if (confirmed !== true) throw refuse(400, "Confirm these changes before they are sent to Amazon.");
      requireIds(ids, MAX_CONFIRMED_AT_ONCE);
      await requireConfirmer({ workspaceId, userId });
      const known = await read(workspaceId);
      const results = [];
      let stopped = false;
      for (const id of ids) {
        try {
          const { status, message, isAnswered } = await sendWaiting({ workspaceId, userId, id, known, largeChange: Array.isArray(largeIds) && largeIds.includes(id) });
          results.push({ id, status, message });
          stopped = !isAnswered || status === "unknown";
        } catch (error) {
          if (!(error instanceof AmazonAdsError)) throw error;
          results.push({ id, status: "failed", message: error.message });
          stopped = error.statusCode >= 500;
        }
        if (stopped) break;
      }
      return { results, stopped, controls: await describe({ workspaceId, userId }).catch(() => null) };
    },
    async discardMany({ workspaceId, userId, ids }) {
      requireIds(ids, MAX_DISCARDED_AT_ONCE);
      for (const createdBy of await store.discardChanges({ workspaceId, ids })) tell({ workspaceId, createdBy });
      return { controls: await describe({ workspaceId, userId }) };
    },
    async discard({ workspaceId, userId, agentId = null, id }) {
      const { createdBy } = await getWaiting({ workspaceId, id });
      if (agentId && createdBy !== agentId) throw refuse(403, "You can only discard changes you prepared.");
      await store.discardChange({ workspaceId, id });
      if (!agentId) tell({ workspaceId, createdBy });
      return { changeId: id, controls: await describe({ workspaceId, userId }) };
    },
    /** A Claude's own changes that were decided since a time, with what came of them. */
    async decisions({ workspaceId, agentId, since }) {
      const time = typeof since === "string" && /^\d{4}-\d{2}-\d{2}T/.test(since) ? Date.parse(since) : NaN;
      if (Number.isNaN(time)) throw refuse(400, "Give `since` as a time such as 2026-12-28T15:00:00Z.");
      const checkedAt = now().toISOString();
      const { accountId } = await readAccount(workspaceId);
      const list = () => store.listDecided({ workspaceId, accountId, createdBy: agentId, since: new Date(time).toISOString() });
      let changes = await list();
      if (changes.some(({ status }) => status === "accepted" || status === "unknown")) {
        // Amazon may show by now what came of them. When it can't be read, they stay unclear.
        const isRead = await read(workspaceId).then((current) => settle({ workspaceId, ...current })).then(() => true, (error) => { if (!(error instanceof AmazonAdsError)) throw error; return false; });
        if (isRead) changes = await list();
      }
      return { checkedAt, changes: changes.map(({ createdBy, confirmedBy, accountId: account, ...change }) => change) };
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
