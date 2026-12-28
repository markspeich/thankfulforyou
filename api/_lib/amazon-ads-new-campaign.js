// A new Sponsored Products campaign: what it may hold, and how it is made on Amazon. Amazon takes
// the campaign, its ad groups, its products, and its keywords or automatic groups in separate requests, so one can fail
// halfway. The campaign is always paused, so an incomplete one can't spend anything.
import { AmazonAdsError, AUTOMATIC_GROUPS } from "./amazon-ads-client.js";

const MAX_AD_GROUPS = 5;
const MAX_PRODUCTS = 20;
const MAX_KEYWORDS = 200;
const MAX_NAME = 120;
const MAX_KEYWORD_LENGTH = 80;
const MAX_KEYWORD_WORDS = 10;
const MAX_PLACEMENT_PERCENT = 900;
const MIN_BUDGET_CENTS = 100;
const MIN_BID_CENTS = 2;
const MAX_BID_CENTS = 100_000;
export const STRATEGIES = ["SALES_DOWN_ONLY", "SALES_UP_AND_DOWN", "MANUAL"];
export const PLACEMENTS = ["TOP_OF_SEARCH", "REST_OF_SEARCH", "PRODUCT_PAGE"];
const KINDS = { BROAD: "broad", PHRASE: "phrase", EXACT: "exact" };
const AUTOMATIC_NAMES = { CLOSE_MATCH: "close match", LOOSE_MATCH: "loose match", SUBSTITUTES: "substitutes", COMPLEMENTS: "complements" };
const MAX_SHOWN_PROBLEMS = 5;

const refuse = (message) => new AmazonAdsError(message, { statusCode: 422 });
const sentence = (text) => `${text.replace(/[.\s]+$/, "")}.`;
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const plain = (text) => text.trim().replace(/\s+/g, " ");
export const sameName = (first, second) => plain(first).toLowerCase() === plain(second).toLowerCase();
export const newCampaignId = (name) => `new:${plain(name).toLowerCase()}`;
export const isNewCampaign = ({ field }) => field === "new_campaign";
export const isMade = (change) => !change.campaignId.startsWith("new:");

export function readName(value, what) {
  const name = typeof value === "string" ? plain(value) : "";
  if (!name || name.length > MAX_NAME || !/^[\x20-\x7e]+$/.test(name)) throw refuse(`Give ${what} a name of 1 to ${MAX_NAME} plain characters.`);
  return name;
}
function readList(value, what, least, most) {
  if (!Array.isArray(value ?? []) || (value ?? []).length < least || (value ?? []).length > most) throw refuse(`Give ${least ? `${least} to ${most}` : `at most ${most}`} ${what}.`);
  return value ?? [];
}
function readBid(value, what) {
  if (!Number.isInteger(value) || value < MIN_BID_CENTS || value > MAX_BID_CENTS) throw refuse(`Give ${what} a bid from $0.02 to $1,000.00, in whole cents.`);
  return value;
}
function requireUnique(values, what) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value.toLowerCase())) throw refuse(`${what} "${value}" is there twice.`);
    seen.add(value.toLowerCase());
  }
}
function readWords(entry, matchTypes, maxWords) {
  const keyword = typeof entry?.keyword === "string" ? plain(entry.keyword).toLowerCase() : "";
  if (!Object.hasOwn(maxWords, entry?.matchType ?? "")) throw refuse(`Choose ${matchTypes} as the matchType of each keyword.`);
  if (!keyword || keyword.length > MAX_KEYWORD_LENGTH || keyword.split(" ").length > maxWords[entry.matchType]) throw refuse(`"${keyword.slice(0, MAX_KEYWORD_LENGTH)}" needs 1 to ${maxWords[entry.matchType]} words and at most ${MAX_KEYWORD_LENGTH} characters.`);
  return { keyword, matchType: entry.matchType };
}

/** All four automatic groups, with the given bids and states. One that is left out runs with the ad group's default bid. */
function readAutomaticGroups(input, groupName) {
  const wanted = readList(input, `automatic groups in the ad group "${groupName}"`, 0, AUTOMATIC_GROUPS.length).map((entry) => {
    if (!AUTOMATIC_GROUPS.includes(entry?.group)) throw refuse(`Choose ${AUTOMATIC_GROUPS.join(", ")} as the group in \`automaticGroups\`.`);
    if (!["ENABLED", "PAUSED"].includes(entry.state ?? "ENABLED")) throw refuse("The state of an automatic group is ENABLED or PAUSED.");
    return { group: entry.group, state: entry.state ?? "ENABLED", bidCents: entry.bidCents === undefined || entry.bidCents === null ? null : readBid(entry.bidCents, AUTOMATIC_NAMES[entry.group]) };
  });
  requireUnique(wanted.map(({ group }) => group), "The automatic group");
  const groups = AUTOMATIC_GROUPS.map((group) => wanted.find((entry) => entry.group === group) || { group, state: "ENABLED", bidCents: null });
  if (groups.every(({ state }) => state === "PAUSED")) throw refuse(`Leave at least one automatic group on in the ad group "${groupName}".`);
  return groups;
}

/** The plan as it is saved and sent, or a refusal that says what is wrong. `listings` are the shop's own on Amazon. */
export function readCampaignPlan(input, listings) {
  if (!isObject(input)) throw refuse("Describe the campaign in `campaign`.");
  const name = readName(input.name, "the campaign");
  if (!Number.isInteger(input.budgetCents) || input.budgetCents < MIN_BUDGET_CENTS) throw refuse("Give a daily budget of at least $1.00 in `budgetCents`.");
  const targeting = input.targeting ?? "MANUAL";
  if (!["MANUAL", "AUTOMATIC"].includes(targeting)) throw refuse("Choose MANUAL or AUTOMATIC as the targeting.");
  const isAutomatic = targeting === "AUTOMATIC";
  const bidStrategy = input.bidStrategy ?? "SALES_DOWN_ONLY";
  if (!STRATEGIES.includes(bidStrategy)) throw refuse(`Choose ${STRATEGIES.join(", ")} as the bidStrategy.`);
  const placementAdjustments = readList(input.placementAdjustments, "placement adjustments", 0, PLACEMENTS.length).map((entry) => {
    if (!PLACEMENTS.includes(entry?.placement) || !Number.isInteger(entry.percent) || entry.percent < 0 || entry.percent > MAX_PLACEMENT_PERCENT) throw refuse(`A placement adjustment needs a placement (${PLACEMENTS.join(", ")}) and a percent from 0 to ${MAX_PLACEMENT_PERCENT}.`);
    return { placement: entry.placement, percent: entry.percent };
  });
  requireUnique(placementAdjustments.map(({ placement }) => placement), "The placement");
  const bySku = new Map(listings.map((listing) => [listing.sku, listing]));
  const adGroups = readList(input.adGroups, "ad groups", 1, MAX_AD_GROUPS).map((group) => {
    const groupName = readName(group?.name, "each ad group");
    const defaultBidCents = readBid(group.defaultBidCents, `the ad group "${groupName}"`);
    const products = readList(group.skus, `products in the ad group "${groupName}"`, 1, MAX_PRODUCTS).map((sku) => {
      const listing = bySku.get(sku);
      if (!listing) throw refuse(`The shop has no Amazon listing with the SKU "${String(sku).slice(0, 60)}". A new listing shows up here within an hour.`);
      if (listing.isVariationParent) throw refuse(`"${sku}" only groups variations and can't be advertised. Use the SKU of a variation.`);
      return { sku, asin: listing.asin || null, title: listing.title || "" };
    });
    requireUnique(products.map(({ sku }) => sku), "The SKU");
    if (isAutomatic && group.keywords?.length) throw refuse("An automatic campaign has no keywords of its own, because Amazon picks the searches. Leave out `keywords`.");
    if (!isAutomatic && group.automaticGroups !== undefined) throw refuse("Only a campaign with the targeting AUTOMATIC has `automaticGroups`.");
    const keywords = isAutomatic ? [] : readList(group.keywords, `keywords in the ad group "${groupName}"`, 1, MAX_KEYWORDS).map((entry) => ({
      ...readWords(entry, "BROAD, PHRASE, or EXACT", { BROAD: MAX_KEYWORD_WORDS, PHRASE: MAX_KEYWORD_WORDS, EXACT: MAX_KEYWORD_WORDS }),
      bidCents: entry.bidCents === undefined || entry.bidCents === null ? null : readBid(entry.bidCents, `"${entry.keyword}"`),
    }));
    const negatives = readList(group.negatives, `negative keywords in the ad group "${groupName}"`, 0, MAX_KEYWORDS).map((entry) => readWords(entry, "PHRASE or EXACT", { PHRASE: 4, EXACT: 10 }));
    for (const list of [keywords, negatives]) requireUnique(list.map(({ keyword, matchType }) => `${keyword}, ${KINDS[matchType]}`), "The keyword");
    return { name: groupName, defaultBidCents, products, keywords, negatives, ...(isAutomatic ? { automaticGroups: readAutomaticGroups(group.automaticGroups, groupName) } : {}) };
  });
  requireUnique(adGroups.map((group) => group.name), "The ad group");
  return { name, budgetCents: input.budgetCents, isAutomatic, bidStrategy, placementAdjustments, adGroups };
}

const wordsKey = ({ keyword, matchType, isNegative }) => `${isNegative ? "-" : "+"}${matchType}|${plain(keyword).toLowerCase()}`;

/**
 * Makes the campaign, or adds what an earlier try left out. Only what Amazon does not have yet is
 * sent, so trying again never makes anything twice. `onMade` saves the campaign's id right away.
 */
export async function createCampaign({ client, account, plan, campaignId = null, startsAt, onMade }) {
  const problems = [];
  const isNew = !campaignId;
  if (isNew) {
    const { ids, problems: refused } = await client.createCampaign({ ...account, startsAt, name: plan.name, budgetCents: plan.budgetCents, isAutomatic: Boolean(plan.isAutomatic), bidStrategy: plan.bidStrategy, placementAdjustments: plan.placementAdjustments });
    if (!ids[0]) return refused[0] ? { status: "failed", message: `Amazon did not accept the campaign. Amazon said: ${refused[0]}` } : { status: "unknown", message: "Amazon did not say whether it made the campaign." };
    campaignId = ids[0];
    await onMade(campaignId);
  }
  const send = async (label, items, create) => {
    if (!items.length) return [];
    const { ids, problems: refused } = await create(items);
    items.forEach((item, index) => { if (!ids[index]) problems.push(sentence(`${label(item)}: ${refused[index] || "no answer from Amazon"}`)); });
    return ids;
  };
  /** Amazon makes the automatic groups itself, all on and with the default bid. This gives them the plan's bids and states. */
  async function setAutomaticGroups() {
    const wanted = plan.adGroups.filter((group) => groupIds.has(group.name.toLowerCase())).flatMap((group) => group.automaticGroups.map((entry) => ({ ...entry, bidCents: entry.bidCents ?? group.defaultBidCents, defaultBidCents: group.defaultBidCents, adGroupId: groupIds.get(group.name.toLowerCase()), name: group.name })));
    if (!wanted.length) return;
    const made = await client.readAutomaticGroups({ ...account, campaignId, adGroupIds: [...new Set(wanted.map(({ adGroupId }) => adGroupId))] });
    const known = wanted.map((entry) => ({ ...entry, current: made.find(({ adGroupId, group }) => adGroupId === entry.adGroupId && group === entry.group) }));
    const label = ({ group, name }) => `Automatic group ${AUTOMATIC_NAMES[group]} in "${name}"`;
    const missing = known.filter(({ current }) => !current);
    // Right after the campaign was made, Amazon may only be slow. Making them here too could give each one twice.
    if (isNew) problems.push(...new Set(missing.map(({ name }) => `Amazon has not made all automatic groups in "${name}" yet. Wait a few minutes, then press Finish.`)));
    else await send(label, missing, (groups) => client.createAutomaticGroups({ ...account, groups }));
    const different = known.filter(({ current, state, bidCents, defaultBidCents }) => current && (current.state !== state || (current.bidCents ?? defaultBidCents) !== bidCents));
    await send(label, different, (groups) => client.updateAutomaticGroups({ ...account, groups: groups.map(({ current, state, bidCents }) => ({ targetId: current.targetId, state, bidCents })) }));
  }
  const groupIds = new Map();
  try {
    const found = isNew ? { adGroups: [], products: [], keywords: [] } : await client.readCampaignContent({ ...account, campaignId });
    for (const group of found.adGroups) groupIds.set(plain(group.name).toLowerCase(), group.id);
    const missing = plan.adGroups.filter((group) => !groupIds.has(group.name.toLowerCase()));
    const made = await send((group) => `Ad group "${group.name}"`, missing, (groups) => client.createAdGroups({ ...account, campaignId, adGroups: groups }));
    missing.forEach((group, index) => { if (made[index]) groupIds.set(group.name.toLowerCase(), made[index]); });
    for (const group of plan.adGroups) {
      const adGroupId = groupIds.get(group.name.toLowerCase());
      if (!adGroupId) continue;
      const shown = new Set(found.products.filter((entry) => entry.adGroupId === adGroupId).flatMap(({ ids }) => ids));
      const products = group.products.filter(({ sku, asin }) => !shown.has(sku) && !shown.has(asin));
      await send(({ sku }) => `Product ${sku}`, products, (items) => client.createProducts({ ...account, adGroupId, skus: items.map(({ sku }) => sku) }));
      const known = new Set(found.keywords.filter((entry) => entry.adGroupId === adGroupId).map(wordsKey));
      const keywords = [...group.keywords.map((entry) => ({ ...entry, isNegative: false })), ...group.negatives.map((entry) => ({ ...entry, isNegative: true }))].filter((entry) => !known.has(wordsKey(entry)));
      await send(({ keyword, matchType, isNegative }) => `"${keyword}" (${isNegative ? "negative " : ""}${KINDS[matchType]})`, keywords, (items) => client.createKeywords({ ...account, adGroupId, keywords: items }));
    }
    if (plan.isAutomatic) await setAutomaticGroups();
  } catch (error) {
    if (!(error instanceof AmazonAdsError)) throw error;
    problems.push(error.message);
  }
  if (!problems.length) return { status: "applied", message: null };
  const rest = problems.length - MAX_SHOWN_PROBLEMS;
  return { status: "failed", message: `The campaign is on Amazon, paused, but not complete. ${problems.slice(0, MAX_SHOWN_PROBLEMS).join(" ")}${rest > 0 ? ` And ${rest} more.` : ""}` };
}
