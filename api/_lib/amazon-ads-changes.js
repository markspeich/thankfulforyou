// Changes to Sponsored Products campaigns and what is in them. Any member,
// or a Claude with ads access (agentId), prepares a change; only a confirmer sends it. Amazon has no way to check an ads change
// without making it, so the rules here are the only check before real money is affected.
import { AmazonAdsError } from "./amazon-ads-client.js";
import { datesProblem, datesText, mergeDates, timesToSend } from "./amazon-ads-dates.js";
import { createAmazonAdsChangeStore } from "./amazon-ads-change-store.js";
import { isBid, isBidding, isItem, isSameThing, isSetting, nameOfSetting, nameOfWords, NONE, nounFor, readLine, readWordsId, refuse, requirePlanWithinLimits, requireWithinLimits, TARGET_KINDS, wordsId } from "./amazon-ads-lines.js";
import { createCampaign, isMade, isNewCampaign, newCampaignId, readCampaignPlan, sameName, STRATEGIES } from "./amazon-ads-new-campaign.js";
import { createListingCatalogStore } from "./listing-catalog-store.js";

const SENDING_TIMEOUT_MS = 5 * 60_000;
const SETTLE_TIMEOUT_MS = 15 * 60_000;
const MIN_BUDGET_CENTS = 100;
const MAX_CENTS = 100_000_000;
const MAX_INCREASE_PERCENT = 1000;
const MAX_SUGGESTIONS = 25;
const MAX_REASON = 500;
// More than this can't be reviewed with care.
const MAX_AGENT_WAITING = 500;
const MAX_PREPARED_AT_ONCE = 500;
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

const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const INCOMPLETE = "The campaign is on Amazon, paused, but the app stopped before it was complete.";
const findShopListings = async (workspaceId) => (await createListingCatalogStore().getSnapshots({ workspaceId })).amazon?.items || [];
const MAX_KEYWORD_IDEAS = 100;
const MAX_IDEA_PRODUCTS = 10;
const STOPPED = "Sending ad changes is stopped in this app, so nothing was sent. Someone who can confirm ad changes can allow it again.";
// The limits only a confirmer sets, with the smallest and largest amount of each. Null means no limit.
const LIMITS = {
  limitCents: [MIN_BUDGET_CENTS, MAX_CENTS, "Enter a daily limit of at least $1.00."],
  maxBidCents: [2, 100_000, "Enter a highest bid from $0.02 to $1,000.00, or leave it empty."],
  maxBudgetCents: [MIN_BUDGET_CENTS, MAX_CENTS, "Enter a highest budget of at least $1.00, or leave it empty."],
  maxIncreasePercent: [1, MAX_INCREASE_PERCENT, `Enter a largest increase from 1% to ${MAX_INCREASE_PERCENT}%, or leave it empty.`],
};
const isOpen = (change) => OPEN.includes(change.status);

/** What a campaign can cost on its daily budget: nothing while paused or ended, and the higher amount while a budget rule applies. */
const dailyCents = ({ state, ended, budgetCents, ruleBudgetCents }) => (state === "ENABLED" && !ended ? Math.max(budgetCents, ruleBudgetCents || 0) : 0);
/** The total to compare with the limit. A change Amazon has not shown yet counts at its higher value. */
export function totalDailyCents(campaigns, changes = []) {
  return campaigns.reduce((total, campaign) => {
    const open = changes.filter((change) => change.campaignId === campaign.id && (!isItem(change.field) || change.field === "dates") && !isNewCampaign(change) && isOpen(change));
    return total + Math.max(dailyCents(campaign), dailyCents(open.reduceRight((next, change) => withChange(next, change), campaign)));
  }, 0);
}
// New dates are never over already, so an ended campaign can spend again.
const withChange = (campaign, { field, after }) => ({ ...campaign, ...(field === "state" ? { state: after } : field === "dates" ? { ended: false } : { budgetCents: after }) });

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
    const [campaigns, bids, found, ads] = await Promise.all([client.listCampaigns(account), client.listBids(account).catch(orProblem), client.listNegatives(account).catch(orProblem), client.listProducts(account).catch(orProblem)]);
    // Amazon names only the ad group of a negative that is in one.
    const campaignOf = ({ campaignId, adGroupId }) => (adGroupId ? bids.adGroups?.find(({ id }) => id === adGroupId)?.campaignId : campaignId);
    const negatives = found.problem || bids.problem ? { problem: found.problem || bids.problem } : found.map((entry) => ({ ...entry, campaignId: campaignOf(entry) })).filter(({ campaignId }) => campaignId).map((entry) => ({ id: wordsId(entry), ...entry }));
    const products = ads.problem || bids.problem ? { problem: ads.problem || bids.problem } : ads.map((entry) => ({ ...entry, campaignId: campaignOf(entry) })).filter(({ campaignId }) => campaignId);
    return { account, campaigns, bids, negatives, products };
  }

  /** Why what a change is about could not be read, or empty. */
  function unreadable({ bids, negatives, products }, field) {
    if (!isItem(field) || isSetting(field)) return "";
    if (field === "negative" && negatives.problem) return `Negative keywords could not be read from Amazon. ${negatives.problem}`;
    if (field === "product_state" && products.problem) return `The advertised products could not be read from Amazon. ${products.problem}`;
    return bids.problem ? `Keywords and bids could not be read from Amazon. ${bids.problem}` : "";
  }

  /** What a change is about as Amazon has it now, or undefined when Amazon does not list it. */
  function findItem({ campaigns, bids, negatives, products }, { campaignId, itemId, field }) {
    const campaign = campaigns.find(({ id }) => id === campaignId);
    if (!campaign || !isItem(field)) return campaign && { campaign, value: field === "state" ? campaign.state : campaign.budgetCents };
    if (field === "name" || field === "dates") return { campaign, name: nameOfSetting(field), value: field === "name" ? campaign.name : datesText(campaign) };
    if (isBidding(field)) return { campaign, name: nameOfSetting(field, itemId), value: field === "bid_strategy" ? campaign.bidStrategy : campaign.placementAdjustments.find(({ placement }) => placement === itemId)?.percent ?? 0 };
    const isWords = ["negative", "new_target"].includes(field);
    const words = isWords ? readWordsId(itemId, campaignId) : null;
    const target = ["bid", "target_state"].includes(field) ? bids.targets?.find(({ id }) => id === itemId) : null;
    const product = field === "product_state" ? products.find?.(({ id }) => id === itemId) : null;
    const groupId = isWords ? words.adGroupId : ["default_bid", "group_state"].includes(field) ? itemId : (target || product)?.adGroupId;
    const group = bids.adGroups?.find(({ id }) => id === groupId);
    if (group ? group.campaignId !== campaignId : !(field === "negative" && !groupId)) return undefined;
    if (field === "negative") return { campaign, group, name: nameOfWords(field, words), value: negatives.some?.((entry) => entry.campaignId === campaignId && entry.id === itemId) ? "ADDED" : "REMOVED" };
    if (field === "new_target") {
      const added = bids.targets.find((entry) => entry.adGroupId === group.id && entry.kind === TARGET_KINDS[words.matchType] && wordsId({ ...words, campaignId, keyword: entry.name }) === itemId);
      return { campaign, group, added, name: nameOfWords(field, words), value: added ? added.bidCents : NONE };
    }
    if (field === "group_state") return { campaign, group, name: group.name, value: group.state };
    if (product) return { campaign, group, product, name: product.asin || "Product", value: product.state };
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
      if (unreadable(current, change.field)) continue;
      const value = findItem(current, change)?.value;
      const shown = change.field === "new_target" ? value !== undefined && value !== NONE : value === change.after;
      if (!shown && new Date(change.confirmedAt) > before(SETTLE_TIMEOUT_MS)) continue;
      Object.assign(change, shown ? { status: "applied", message: null } : { status: "failed", message: "Amazon still does not show this change." });
      await store.finishChange({ workspaceId, id: change.id, status: change.status, message: change.message });
    }
    return changes;
  }

  /** Refuses a new campaign that could not be made, or never run, as things are now. */
  function assessNewCampaign({ campaigns }, { plan }, limits) {
    const { limitCents } = limits;
    if (campaigns.some(({ name }) => sameName(name, plan.name))) throw refuse(409, `Amazon already has a campaign named "${plan.name}".`);
    if (limitCents && plan.budgetCents > limitCents) throw refuse(422, `A budget of ${money(plan.budgetCents)} a day is above the daily limit of ${money(limitCents)} for all campaigns together.`);
    requirePlanWithinLimits(plan, limits);
    return { moved: false };
  }

  function requireItem(current, change) {
    const problem = unreadable(current, change.field);
    if (problem) throw refuse(502, problem);
    const item = findItem(current, change);
    if (!item) throw refuse(404, `Amazon no longer lists that ${isItem(change.field) && !isSetting(change.field) ? "keyword, product, or ad group" : "campaign"}. Reload the page.`);
    return item;
  }

  /** Refuses a change that breaks a rule, and says what it does to the daily total. */
  function assess({ current: { campaigns, bids }, changes, item: { campaign, group, target, value }, itemId, field, after, limits }) {
    const { limitCents } = limits;
    if (campaign.ended && field !== "dates") throw refuse(409, "This campaign has ended. Give it a later end date first.");
    if (changes.some((change) => change.campaignId === campaign.id && isOpen(change) && (itemId ? change.itemId === itemId && change.field === field : !isItem(change.field)))) throw refuse(409, `Amazon does not show the last change to this ${nounFor(field)} yet. Try again in a few minutes.`);
    if (field === "name") {
      if (campaigns.some(({ id, name }) => id !== campaign.id && sameName(name, after))) throw refuse(409, `Amazon already has a campaign named "${after}".`);
      return { isLarge: false };
    }
    if (field === "dates") {
      const problem = datesProblem({ before: value, after, now: now() });
      if (problem) throw refuse(422, problem);
      if (!campaign.ended) return { isLarge: false };
    }
    if (isBidding(field)) {
      if (!STRATEGIES.includes(campaign.bidStrategy)) throw refuse(409, "This campaign bids by Amazon's own rules, or its bidding could not be read. Change it in Amazon's campaign manager.");
      if (changes.some((change) => change.campaignId === campaign.id && isBidding(change.field) && ["sending", "unknown"].includes(change.status))) throw refuse(409, "It is not clear yet whether Amazon made the last change to this campaign's bidding. Try again in a few minutes.");
      // The adjustment raises every bid of the campaign for this placement.
      return { isLarge: field === "placement" && 100 + after > 2 * (100 + value) };
    }
    if (field === "new_target") {
      requireWithinLimits({ field: "bid", before: null, after: after ?? group.bidCents, limits });
      return { defaultCents: group.bidCents, isLarge: false };
    }
    if (!isBid(field) && isItem(field) && field !== "dates") return { isLarge: false };
    if (isBid(field)) {
      // Compared with what is bid now, also when that is the ad group's default.
      const bidNow = value ?? group.bidCents;
      const next = after ?? group.bidCents;
      requireWithinLimits({ field, before: bidNow, after: next, limits });
      return { defaultCents: group.bidCents, isLarge: next > bidNow * 2, ...(target ? {} : { usedBy: bids.targets.filter((entry) => entry.adGroupId === group.id && entry.bidCents === null).length }) };
    }
    if (field === "budget") requireWithinLimits({ field, before: campaign.budgetCents, after, limits });
    const totalBefore = totalDailyCents(campaigns, changes);
    const totalAfter = totalBefore - dailyCents(campaign) + dailyCents(withChange(campaign, { field, after }));
    if (totalAfter > totalBefore && totalAfter > limitCents) throw refuse(422, `This would take your daily budgets to ${money(totalAfter)}, above your limit of ${money(limitCents)}. Nothing was sent. Lower another budget, pause a campaign, or change the limit.`);
    return { totalBefore, totalAfter, isLarge: field === "budget" && after > campaign.budgetCents * 2 };
  }

  async function describe({ workspaceId, userId }, current) {
    current ||= await read(workspaceId);
    const { campaigns, bids, negatives, products, account } = current;
    const changes = await settle({ workspaceId, ...current });
    const totalCents = totalDailyCents(campaigns, changes);
    let limits = await store.getLimits({ workspaceId });
    // With everything paused, the limit starts at what running them all again would cost.
    const startCents = totalCents || totalDailyCents(campaigns.map((campaign) => (campaign.ended ? campaign : { ...campaign, state: "ENABLED" })));
    if (!limits.limitCents && startCents) {
      await store.startLimit({ workspaceId, limitCents: startCents });
      limits = await store.getLimits({ workspaceId });
    }
    const [suggestions, canConfirm, names] = await Promise.all([store.listSuggestions({ workspaceId, accountId: account.accountId, since: before(SUGGESTION_SHOWN_MS).toISOString() }), store.isConfirmer({ workspaceId, userId }), store.namesFor({ workspaceId, ids: changes.flatMap((change) => [change.createdBy, change.confirmedBy]) })]);
    return {
      campaigns: campaigns.map(({ bidSettings, ...campaign }) => campaign), products, bids: bids.problem ? bids : { ...bids, suggestions }, negatives: negatives.problem ? negatives : negatives.map(({ targetId, ...entry }) => entry), totalCents, limitCents: limits.limitCents, limits, canConfirm,
      changes: changes.map(({ createdBy, confirmedBy, accountId, ...change }) => {
        const view = { ...change, preparedBy: names.get(createdBy) || null, confirmedBy: names.get(confirmedBy) || null };
        if (change.status !== "ready") return view;
        try {
          if (isNewCampaign(change)) return { ...view, ...assessNewCampaign(current, change, limits) };
          const item = requireItem(current, change);
          return { ...view, moved: item.value !== change.before, ...assess({ current, changes, item, itemId: change.itemId, field: change.field, after: change.after, limits }) };
        } catch (error) {
          if (!(error instanceof AmazonAdsError)) throw error;
          return { ...view, problem: error.message };
        }
      }),
    };
  }

  function send({ account, campaigns, negatives }, { field, campaignId, itemId, after }, changes) {
    if (isBidding(field)) {
      // Amazon may not show the last changes yet, so what it accepted goes along, oldest first.
      const accepted = changes.filter((change) => change.campaignId === campaignId && isBidding(change.field) && change.status === "accepted").reverse();
      const all = [...accepted, { field, itemId, after }];
      return client.updateBidding({
        ...account, campaignId, bidSettings: campaigns.find(({ id }) => id === campaignId).bidSettings,
        strategy: all.findLast((change) => change.field === "bid_strategy")?.after, percents: Object.fromEntries(all.filter((change) => change.field === "placement").map((change) => [change.itemId, change.after])),
      });
    }
    if (field === "name") return client.updateCampaign({ ...account, campaignId, name: after });
    if (field === "dates") return client.updateCampaign({ ...account, campaignId, ...timesToSend({ before: datesText(campaigns.find(({ id }) => id === campaignId)), after, now: now() }) });
    if (field === "new_target") return client.addTarget({ ...account, ...readWordsId(itemId, campaignId), cents: after });
    if (field === "group_state") return client.updateAdGroupState({ ...account, adGroupId: itemId, state: after });
    if (field === "product_state") return client.updateProductState({ ...account, adId: itemId, state: after });
    if (field === "negative" && after === "ADDED") return client.addNegative({ ...account, campaignId, ...readWordsId(itemId, campaignId) });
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

  function requireReason(reason, agentId) {
    if (typeof reason !== "string" || reason.trim().length > MAX_REASON || (agentId && !reason.trim())) throw refuse(400, `Say why in \`reason\`, in at most ${MAX_REASON} characters.`);
  }
  function requireIds(ids, most) {
    if (!Array.isArray(ids) || !ids.length || ids.length > most || new Set(ids).size !== ids.length || !ids.every((id) => typeof id === "string" && UUID.test(id))) throw refuse(400, `Choose up to ${most} changes.`);
  }

  /** Makes a confirmed campaign on Amazon, paused, or finishes one that is not complete. */
  async function sendNewCampaign({ workspaceId, userId, change }) {
    const { id } = change;
    const limits = await requireSending(workspaceId);
    const current = await read(workspaceId);
    const { account } = current;
    if (change.accountId !== account.accountId) throw refuse(409, "This change is for another ads account. Discard it.");
    const isAgain = change.status === "failed";
    if (isMade(change)) {
      if (!current.campaigns.some((campaign) => campaign.id === change.campaignId)) throw refuse(404, "Amazon no longer lists that campaign. Reload the page.");
    } else assessNewCampaign(current, change, limits);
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

  /** The limits as they are now, while sending is allowed. */
  async function requireSending(workspaceId) {
    const limits = await store.getLimits({ workspaceId });
    if (limits.isStopped) throw Object.assign(refuse(409, STOPPED), { isStopped: true });
    return limits;
  }

  /** The waiting change that a new one replaces. A Claude replaces only its own, and can have so many waiting. */
  function findReplaced({ waiting, agentId, line, noun, added = 0 }) {
    const replaced = waiting.find((change) => isSameThing(change, line));
    if (!agentId) return replaced;
    if (replaced && replaced.createdBy !== agentId) throw refuse(409, `Someone else's change to this ${noun} is waiting for review. Nothing was saved.`);
    if (!replaced && added + waiting.filter(({ createdBy }) => createdBy === agentId).length >= MAX_AGENT_WAITING) throw refuse(409, `${MAX_AGENT_WAITING} of your changes are waiting for review already. Discard some or wait for the review.`);
    return replaced;
  }
  const listWaiting = async ({ workspaceId, account }) => (await store.listChanges({ workspaceId, accountId: account.accountId })).filter(({ status }) => status === "ready");

  /** Compares one change with what Amazon has now. Gives what is saved for review. */
  function checkLine({ current, changes, limits, line: { campaignId, itemId, field, value: given } }) {
    const item = requireItem(current, { campaignId, itemId, field });
    const value = field === "dates" ? mergeDates(item.value, given) : given;
    if (field === "new_target" && current.bids.targets.some(({ adGroupId, isAutomatic }) => isAutomatic && adGroupId === item.group.id)) throw refuse(422, "This is an automatic campaign, where Amazon picks the searches and products. Add it to another campaign.");
    if (field === "new_target" && item.added) throw refuse(422, item.added.state === "PAUSED" ? "This ad group has it already, paused. Restart it instead." : "This ad group has it already.");
    if (field === "negative" && item.value === value) throw refuse(422, value === "ADDED" ? "Amazon already has this negative keyword there." : "Amazon does not list this negative keyword there.");
    if (item.value === value) throw refuse(422, "Amazon already has this value, so there is nothing to change.");
    assess({ current, changes, item, itemId, field, after: value, limits });
    return { campaignId, itemId, field, campaign: item.campaign.name, item: item.name, before: item.value, after: value, asin: item.product?.asin };
  }
  /** Adds the listing's title to an advertised product, which Amazon Ads knows only by its ASIN. */
  async function nameProducts(workspaceId, lines) {
    if (lines.some(({ asin }) => asin)) {
      const titles = new Map((await findListings(workspaceId)).map(({ asin, title }) => [asin, title]));
      for (const line of lines) if (titles.get(line.asin)) line.item = `${titles.get(line.asin).slice(0, 200)}, ${line.asin}`;
    }
    return lines.map(({ asin, ...line }) => line);
  }

  /** Saves the lines that can be, for review. Nothing is sent to Amazon. The answer names each line by its place in the list. */
  async function saveLines({ workspaceId, userId, agentId, inputs, reason, checkOnly = false, current }) {
    const { changes, limits } = await describe({ workspaceId, userId }, current);
    const waiting = await listWaiting({ workspaceId, account: current.account });
    const lines = [];
    const replacedIds = [];
    const results = inputs.map((input, index) => {
      try {
        const line = readLine(input);
        const why = input.reason ?? reason;
        requireReason(why, agentId);
        if (lines.some((other) => isSameThing(other, line))) throw refuse(422, "An earlier line in this list changes the same thing.");
        const checked = checkLine({ current, changes, limits, line });
        const replaced = findReplaced({ waiting, agentId, line, noun: nounFor(line.field), added: lines.length - replacedIds.length });
        if (replaced) replacedIds.push(replaced.id);
        lines.push({ ...checked, reason: why.trim() });
        return { index };
      } catch (error) {
        if (!(error instanceof AmazonAdsError)) throw error;
        return { index, problem: error.message };
      }
    });
    if (!checkOnly && lines.length) {
      const ids = await store.addChanges({ workspaceId, accountId: current.account.accountId, userId: agentId || userId, changes: await nameProducts(workspaceId, lines), replacedIds });
      for (const result of results) if (!result.problem) result.id = ids.shift();
    }
    return { [checkOnly ? "good" : "saved"]: lines.length, refused: inputs.length - lines.length, results };
  }

  /** Sends one waiting change that was confirmed. `known` is what Amazon showed a moment ago, for sending several in a row. */
  async function sendWaiting({ workspaceId, userId, id, largeChange, known = null, batchId = null }) {
    const change = await getWaiting({ workspaceId, id });
    if (isNewCampaign(change)) {
      if (known) throw refuse(409, `The new campaign "${change.plan.name}" needs its own review.`);
      return sendNewCampaign({ workspaceId, userId, change });
    }
    const limits = await requireSending(workspaceId);
    // The daily limit needs the budgets as they are now, after any change just sent. So do a campaign's bidding, name, and dates.
    const current = known && isItem(change.field) && !isSetting(change.field) ? known : await read(workspaceId);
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
    if (!await store.claimChange({ workspaceId, id, userId, batchId })) throw refuse(409, "This change was already sent, or another ad change is being sent. Reload the page.");
    const finish = async (status, message = null) => {
      await store.finishChange({ workspaceId, id, status, message });
      tell({ workspaceId, createdBy: change.createdBy });
    };
    let changes;
    try {
      changes = (await settle({ workspaceId, ...current })).filter((entry) => entry.id !== id);
      const { isLarge } = assess({ current, changes, item, itemId: change.itemId, field: change.field, after: change.after, limits });
      if (isLarge && largeChange !== true) throw refuse(422, `This more than doubles the ${isBid(change.field) ? "bid" : change.field === "placement" ? "bids for this placement" : "budget"}. Tick the box to confirm that is what you want.`);
    } catch (error) {
      await finish("failed", error instanceof AmazonAdsError ? error.message : "The app could not check this change, so nothing was sent.");
      throw error;
    }
    let status;
    let message = null;
    let isAnswered = true;
    try {
      ({ status, message } = await send(current, change, changes));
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
    /** Amazon's keyword ideas for some products, or for an ad group. Reads only. */
    async keywordIdeas({ workspaceId, asins, campaignId, adGroupId }) {
      const isGroup = asins === undefined && [campaignId, adGroupId].every((id) => typeof id === "string" && id);
      if (!isGroup && !(Array.isArray(asins) && asins.length && asins.length <= MAX_IDEA_PRODUCTS && asins.every((asin) => typeof asin === "string" && /^[0-9A-Z]{10}$/.test(asin)))) throw refuse(400, `Give 1 to ${MAX_IDEA_PRODUCTS} products in \`asins\`, or a \`campaignId\` and an \`adGroupId\`.`);
      return client.suggestKeywords({ ...await readAccount(workspaceId), ...(isGroup ? { campaignId, adGroupId } : { asins }), most: MAX_KEYWORD_IDEAS });
    },
    /** Saves a change for review. Nothing is sent to Amazon. */
    async prepare({ workspaceId, userId, agentId = null, reason = "", ...input }) {
      const line = readLine(input);
      requireReason(reason, agentId);
      const current = await read(workspaceId);
      const { limits, changes } = await describe({ workspaceId, userId }, current);
      const checked = checkLine({ current, changes, limits, line });
      if (agentId) findReplaced({ waiting: await listWaiting({ workspaceId, account: current.account }), agentId, line, noun: nounFor(line.field) });
      const [named] = await nameProducts(workspaceId, [checked]);
      const change = await store.addChange({ workspaceId, userId: agentId || userId, reason: reason.trim(), accountId: current.account.accountId, ...named });
      return { changeId: change.id, controls: await describe({ workspaceId, userId }, current) };
    },
    /** Saves many changes for review at once. One that breaks a rule does not hold up the others. */
    async prepareMany({ workspaceId, userId, agentId = null, changes: inputs, reason = "", checkOnly = false }) {
      if (!Array.isArray(inputs) || !inputs.length || inputs.length > MAX_PREPARED_AT_ONCE) throw refuse(400, `Give 1 to ${MAX_PREPARED_AT_ONCE} changes in \`changes\`.`);
      return saveLines({ workspaceId, userId, agentId, inputs, reason, checkOnly: checkOnly === true, current: await read(workspaceId) });
    },
    /** The same for the page, which then shows them for review. */
    async prepareTogether({ workspaceId, userId, changes }) {
      const answer = await this.prepareMany({ workspaceId, userId, changes });
      return { ...answer, controls: await describe({ workspaceId, userId }) };
    },
    /** Prepares the old values of changes that were confirmed together, for review. What changed again since then stays. */
    async undoBatch({ workspaceId, userId, batchId }) {
      if (typeof batchId !== "string" || !UUID.test(batchId)) throw refuse(400, "Choose changes that were confirmed together.");
      const current = await read(workspaceId);
      const sent = (await store.listBatch({ workspaceId, accountId: current.account.accountId, batchId })).filter(({ status }) => status === "applied");
      const inputs = sent.flatMap((change) => {
        const { campaignId, itemId, field, before, after } = change;
        const item = unreadable(current, field) ? null : findItem(current, change);
        // A keyword that was added is paused, which keeps its results.
        if (field === "new_target") return item?.added?.state === "ENABLED" ? [{ campaignId, itemId: item.added.id, field: "target_state", value: "PAUSED" }] : [];
        return item?.value === after ? [{ campaignId, itemId, field, value: before }] : [];
      });
      if (!inputs.length) throw refuse(409, "There is nothing left to change back. These values changed again since then.");
      const answer = await saveLines({ workspaceId, userId, agentId: null, inputs, reason: "Changes back what was confirmed together.", current });
      return { ...answer, controls: await describe({ workspaceId, userId }, current) };
    },
    /** Saves a new campaign for review. A new version with the same name replaces the one that is waiting. */
    async prepareCampaign({ workspaceId, userId, agentId = null, campaign, reason = "" }) {
      requireReason(reason, agentId);
      const plan = readCampaignPlan(campaign, await findListings(workspaceId));
      const current = await read(workspaceId);
      const { accountId } = current.account;
      const { limits } = await describe({ workspaceId, userId }, current);
      assessNewCampaign(current, { plan }, limits);
      const campaignId = newCampaignId(plan.name);
      if (agentId) findReplaced({ waiting: await listWaiting({ workspaceId, account: current.account }), agentId, line: { campaignId, itemId: null }, noun: "campaign" });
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
     * nothing more is sent once Amazon stops answering or someone stops sending. `largeIds` are the ones confirmed as
     * more than double. `batchId` is the same for everything confirmed together, so it can be changed back together.
     */
    async confirmMany({ workspaceId, userId, ids, confirmed, largeIds = [], batchId = null }) {
      if (confirmed !== true) throw refuse(400, "Confirm these changes before they are sent to Amazon.");
      requireIds(ids, MAX_CONFIRMED_AT_ONCE);
      if (batchId !== null && (typeof batchId !== "string" || !UUID.test(batchId))) throw refuse(400, "This list of changes has no valid id.");
      await requireConfirmer({ workspaceId, userId });
      const known = await read(workspaceId);
      const results = [];
      let stopped = false;
      for (const id of ids) {
        try {
          const { status, message, isAnswered } = await sendWaiting({ workspaceId, userId, id, known, batchId, largeChange: Array.isArray(largeIds) && largeIds.includes(id) });
          results.push({ id, status, message });
          stopped = !isAnswered || status === "unknown";
        } catch (error) {
          if (!(error instanceof AmazonAdsError)) throw error;
          // This one and the rest keep waiting.
          if (error.isStopped) { stopped = true; break; }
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
    /** `values` and `current` hold every limit. `current` is what the page showed, so no newer choice is lost. */
    async setLimits({ workspaceId, userId, values, current }) {
      await requireConfirmer({ workspaceId, userId });
      const read = (given, isNew) => Object.fromEntries(Object.entries(LIMITS).map(([name, [least, most, problem]]) => {
        const value = given?.[name] ?? null;
        if (isNew && !(value === null ? name !== "limitCents" : Number.isInteger(value) && value >= least && value <= most)) throw refuse(422, problem);
        return [name, value];
      }));
      const [before, after] = [read(current, false), read(values, true)];
      if (Object.keys(LIMITS).every((name) => before[name] === after[name])) throw refuse(422, "Those are already the limits.");
      if (!await store.setLimits({ workspaceId, userId, before, after })) throw refuse(409, "The limits were changed by someone else. Reload the page.");
      return { controls: await describe({ workspaceId, userId }) };
    },
    /** Stops or allows sending. It works even while Amazon does not answer. */
    async setSending({ workspaceId, userId, isStopped }) {
      await requireConfirmer({ workspaceId, userId });
      if (typeof isStopped !== "boolean") throw refuse(400, "Choose whether sending is stopped.");
      await store.setStopped({ workspaceId, userId, isStopped });
      return { isStopped, controls: await describe({ workspaceId, userId }).catch(() => null) };
    },
  };
}
