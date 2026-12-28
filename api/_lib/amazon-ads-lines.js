// The kinds of ad changes, and how one is read from a request before Amazon is asked anything.
import { AmazonAdsError } from "./amazon-ads-client.js";
import { readDates } from "./amazon-ads-dates.js";
import { PLACEMENTS, readName, STRATEGIES } from "./amazon-ads-new-campaign.js";

const MIN_BUDGET_CENTS = 100;
const MAX_CENTS = 100_000_000;
const MIN_BID_CENTS = 2;
const MAX_BID_CENTS = 100_000;
const MAX_PLACEMENT_PERCENT = 900;
const MAX_WORDS_LENGTH = 80;
const ASIN = /^[0-9a-z]{10}$/i;
const STATES = ["ENABLED", "PAUSED"];
const VALUES = { state: STATES, target_state: STATES, group_state: STATES, product_state: STATES, negative: ["ADDED", "REMOVED"], bid_strategy: STRATEGIES };
const NOUNS = { bid: "bid", default_bid: "bid", target_state: "keyword", new_target: "keyword or product target", negative: "negative keyword", group_state: "ad group", product_state: "advertised product", placement: "placement adjustment", bid_strategy: "bidding strategy", name: "campaign name", dates: "start or end date" };
const PLACEMENT_NAMES = { TOP_OF_SEARCH: "Top of search", REST_OF_SEARCH: "Rest of search", PRODUCT_PAGE: "Product pages" };
// The most words Amazon takes in a keyword of each type. PRODUCT and SIMILAR name a product by its ASIN.
const NEGATIVE_WORDS = { PHRASE: 4, EXACT: 10, PRODUCT: 1 };
const TARGET_WORDS = { BROAD: 10, PHRASE: 10, EXACT: 10, PRODUCT: 1, SIMILAR: 1 };
const NEGATIVE_KINDS = { PHRASE: "Negative phrase", EXACT: "Negative exact", BROAD: "Negative broad", PRODUCT: "Negative product" };
/** As the ads client words the kind of a target. */
export const TARGET_KINDS = { BROAD: "Broad match", PHRASE: "Phrase match", EXACT: "Exact match", PRODUCT: "Product", SIMILAR: "Similar products" };
// A campaign has only one of each of these, so its item has a fixed id.
const FIXED_ITEMS = { bid_strategy: "strategy", name: "name", dates: "dates" };

export const refuse = (statusCode, message) => new AmazonAdsError(message, { statusCode });
export const isBid = (field) => ["bid", "default_bid"].includes(field);
/** Changes to something in a campaign, not to its budget or status. */
export const isItem = (field) => Object.hasOwn(NOUNS, field);
/** Amazon keeps the strategy and the placement adjustments of a campaign together. */
export const isBidding = (field) => ["placement", "bid_strategy"].includes(field);
/** What belongs to the campaign itself, but is reviewed and logged apart from its budget and status. */
export const isSetting = (field) => isBidding(field) || ["name", "dates"].includes(field);
export const nounFor = (field) => NOUNS[field] || "campaign";
export const NONE = "NONE";

const plainWords = (text) => text.trim().replace(/\s+/g, " ").toLowerCase();
const isProduct = (matchType) => ["PRODUCT", "SIMILAR"].includes(matchType);
const showWords = ({ matchType, keyword }) => (isProduct(matchType) ? keyword.toUpperCase() : keyword);
// What a keyword is stays the same after Amazon deletes it, so taking one off can be changed back.
export const wordsId = ({ campaignId, adGroupId, matchType, keyword }) => `${adGroupId || campaignId}|${matchType}|${plainWords(keyword)}`;
export function readWordsId(itemId, campaignId) {
  const [place, matchType, keyword] = itemId.split("|");
  return { adGroupId: place === campaignId ? null : place, matchType, keyword };
}
export const nameOfWords = (field, words) => `${showWords(words)}, ${(field === "negative" ? NEGATIVE_KINDS : TARGET_KINDS)[words.matchType] || "Negative"}`;
export const nameOfSetting = (field, itemId) => (field === "placement" ? PLACEMENT_NAMES[itemId] : { bid_strategy: "Bidding strategy", name: "Name", dates: "Dates" }[field]);

/** The id of words or a product to aim at or to block, after checking what Amazon would refuse. */
function newWordsId({ field, campaignId, adGroupId, matchType, keyword }) {
  const isNegative = field === "negative";
  const most = isNegative ? NEGATIVE_WORDS : TARGET_WORDS;
  if (!Object.hasOwn(most, matchType ?? "")) throw refuse(400, `Choose ${Object.keys(most).join(", ")} as the \`matchType\` of the ${nounFor(field)}.`);
  if (adGroupId !== null && (typeof adGroupId !== "string" || !adGroupId || adGroupId.includes("|"))) throw refuse(400, "Give the id of the ad group, or leave `adGroupId` out for the whole campaign.");
  if (!isNegative && adGroupId === null) throw refuse(400, "Give the ad group for the new keyword or product target in `adGroupId`.");
  const words = typeof keyword === "string" ? plainWords(keyword) : "";
  if (isProduct(matchType) && !ASIN.test(words)) throw refuse(422, "Name the product by its ASIN, which has 10 letters and digits, in `asin`.");
  if (!words || words.length > MAX_WORDS_LENGTH || words.includes("|") || words.split(" ").length > most[matchType]) throw refuse(422, `A${isNegative ? " negative" : "n added"} ${matchType.toLowerCase()} keyword needs 1 to ${most[matchType]} words in \`keyword\`, with at most ${MAX_WORDS_LENGTH} characters.`);
  return wordsId({ campaignId, adGroupId, matchType, keyword: words });
}

/** One change as it is saved, before it is compared with Amazon. Refuses values that can never be right. */
export function readLine(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw refuse(400, "Describe each change.");
  const { campaignId, field, keyword = null, asin = null, matchType = asin ? "PRODUCT" : null, adGroupId = null, placement = null } = input;
  let { itemId = null, value } = input;
  if (field === "new_target" && value === undefined) value = null;
  if (Object.hasOwn(FIXED_ITEMS, field ?? "")) itemId = FIXED_ITEMS[field];
  if (field === "name") value = readName(value, "the campaign");
  if (field === "dates") {
    value = readDates(value);
    if (!value) throw refuse(422, "Give the dates as `startDate` and `endDate`, such as 2027-01-31. An `endDate` of null means no end date.");
  }
  if (field === "placement") itemId ??= placement;
  if (["negative", "new_target"].includes(field)) {
    const words = itemId ? (typeof itemId === "string" ? readWordsId(itemId, campaignId) : {}) : { adGroupId, matchType, keyword: asin ?? keyword };
    // An id can come back from the log, so its words are checked like new ones, but anything Amazon lists can be taken off.
    if (!itemId || value !== "REMOVED") {
      const id = newWordsId({ field, campaignId, ...words });
      if (itemId && id !== itemId) throw refuse(400, `This is not the id of a ${nounFor(field)}.`);
      itemId = id;
    }
  }
  const isPercent = field === "placement";
  if ((isItem(field) && (typeof itemId !== "string" || !itemId)) || (VALUES[field] ? !VALUES[field].includes(value) : !isBid(field) && !["budget", "new_target", "placement", "name", "dates"].includes(field))) throw refuse(400, "Choose a change to a campaign.");
  // Null takes a keyword back to its ad group's default bid.
  if ((isBid(field) || field === "new_target") && !(field !== "default_bid" && value === null) && !(Number.isInteger(value) && value >= MIN_BID_CENTS && value <= MAX_BID_CENTS)) throw refuse(422, "Enter a bid from $0.02 to $1,000.00.");
  if (field === "budget" && !(Number.isInteger(value) && value >= MIN_BUDGET_CENTS && value <= MAX_CENTS)) throw refuse(422, "Enter a daily budget of at least $1.00.");
  if (isPercent && (!PLACEMENTS.includes(itemId) || !Number.isInteger(value) || value < 0 || value > MAX_PLACEMENT_PERCENT)) throw refuse(422, `A placement adjustment needs a \`placement\` (${PLACEMENTS.join(", ")}) and a percent from 0 to ${MAX_PLACEMENT_PERCENT} as the \`value\`.`);
  return { campaignId, itemId: isItem(field) ? itemId : null, field, value };
}

/** Whether two changes are about the same thing, so the newer one replaces the other while it waits. */
export const isSameThing = (first, second) => first.campaignId === second.campaignId && first.itemId === second.itemId && (!first.itemId || first.field === second.field);

const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
/** Refuses a raise above what a confirmer allows. Lowering is always allowed. */
export function requireWithinLimits({ field, before, after, limits }) {
  const isBudget = field === "budget";
  const most = isBudget ? limits.maxBudgetCents : limits.maxBidCents;
  if (before !== null && after <= before) return;
  if (most && after > most) throw refuse(422, `${money(after)} is above your highest ${isBudget ? "budget for one campaign" : "bid"} of ${money(most)}.`);
  if (limits.maxIncreasePercent && before && after > before * (1 + limits.maxIncreasePercent / 100)) throw refuse(422, `Going from ${money(before)} to ${money(after)} is more than your largest increase of ${limits.maxIncreasePercent}% at one time.`);
}
/** The same for everything in a new campaign. */
export function requirePlanWithinLimits(plan, limits) {
  requireWithinLimits({ field: "budget", before: null, after: plan.budgetCents, limits });
  const bids = plan.adGroups.flatMap(({ defaultBidCents, keywords, automaticGroups = [] }) => [defaultBidCents, ...[...keywords, ...automaticGroups].map(({ bidCents }) => bidCents ?? 0)]);
  requireWithinLimits({ field: "bid", before: null, after: Math.max(...bids), limits });
}
