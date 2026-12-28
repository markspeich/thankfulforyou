import { gunzipSync } from "node:zlib";
import { datesFrom } from "./amazon-ads-dates.js";

// The Amazon Ads API is separate from the Selling Partner API: it has its own app,
// sign-in, and host. The calls named update, add, remove, and create change ads, except createReport.
// Creating a report asks Amazon to prepare results; it does not change campaigns, bids, or budgets.
const AUTHORIZE_URL = "https://www.amazon.com/ap/oa";
const TOKEN_URL = "https://api.amazon.com/auth/o2/token";
const API_URL = "https://advertising-api.amazon.com";
// Amazon has one permission for the Ads API. There is no read-only version of it.
const SCOPE = "advertising::campaign_management";
const REQUEST_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_REPORT_BYTES = 24 * 1024 * 1024;
const MAX_ACCOUNT_PAGES = 10;
const MAX_LIST_PAGES = 10;
// Waits between tries when Amazon says there are too many requests. Only reads are repeated.
const BUSY_WAITS_MS = [1_000, 3_000];
// Amazon takes only a few new reports at a time (seen December 28, 2026).
// Amazon needs a moment to make the groups of an automatic campaign.
const AUTOMATIC_WAITS_MS = [2_000, 4_000, 6_000];
/** What Amazon aims at by itself in an automatic campaign. */
export const AUTOMATIC_GROUPS = ["CLOSE_MATCH", "LOOSE_MATCH", "SUBSTITUTES", "COMPLEMENTS"];
const REPORT_WAITS_MS = [5_000, 15_000];
const MAX_BUSY_WAIT_MS = 30_000;
// Amazon allows few suggested bids at a time, and refuses larger requests more often.
const SUGGESTION_WAITS_MS = [3_000, 6_000, 12_000, 20_000];
const KEYWORD_IDEAS_TYPE = "application/vnd.spkeywordsrecommendation.v5+json";
const SUGGESTION_TYPE = "application/vnd.spthemebasedbidrecommendation.v3+json";

export class AmazonAdsError extends Error {
  constructor(message, { statusCode = 502, reconnect = false, uncertain = false, refused = false, busy = false } = {}) {
    super(message);
    this.name = "AmazonAdsError";
    this.statusCode = statusCode;
    this.expose = true;
    this.reconnect = reconnect;
    // True when Amazon may have received the request, so a change must not be called refused.
    this.uncertain = uncertain;
    // True when Amazon turned down what was asked, so asking the same again won't help.
    this.refused = refused;
    // True when Amazon had too many requests.
    this.busy = busy;
  }
}

const configuredValue = (env, key) => (typeof env?.[key] === "string" ? env[key].trim() : "");

export function hasAmazonAdsConfig(env = process.env) {
  return Boolean(configuredValue(env, "AMAZON_ADS_CLIENT_ID") && configuredValue(env, "AMAZON_ADS_CLIENT_SECRET"));
}

// Keeps Amazon's own reason short and printable so an operator can act on it.
function safeReason(value) {
  return typeof value === "string" ? value.replace(/https?:\/\/\S+/g, "").replace(/[^\x20-\x7e]+/g, " ").trim().slice(0, 240) : "";
}
const withReason = (message, reason) => (safeReason(reason) ? `${message} Amazon said: ${safeReason(reason)}` : message);

async function readBytes(response, maximum, tooLarge) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    length += value.byteLength;
    if (length > maximum) { await reader.cancel(); throw new AmazonAdsError(tooLarge); }
    chunks.push(Buffer.from(value));
  }
}

export function createAmazonAdsClient({ env = process.env, fetchImpl = fetch, wait = (milliseconds) => new Promise((resolve) => { setTimeout(resolve, milliseconds); }) } = {}) {
  const clientId = configuredValue(env, "AMAZON_ADS_CLIENT_ID");
  const clientSecret = configuredValue(env, "AMAZON_ADS_CLIENT_SECRET");

  async function send(url, options, timeout = REQUEST_TIMEOUT_MS) {
    try { return await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeout) }); }
    catch { throw new AmazonAdsError("Amazon Ads did not respond. Try again in a few minutes.", { uncertain: true }); }
  }
  async function readJson(response) {
    const bytes = await readBytes(response, MAX_JSON_BYTES, "Amazon Ads sent an unexpectedly large answer.");
    try { return JSON.parse(bytes.toString("utf8")); } catch { return null; }
  }

  async function requestToken(params) {
    const response = await send(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...params, client_id: clientId, client_secret: clientSecret }) });
    const payload = await readJson(response);
    if (response.ok && payload?.access_token) return payload;
    if (payload?.error === "invalid_grant") throw new AmazonAdsError("Amazon no longer accepts the saved sign-in. Connect Amazon Ads again.", { statusCode: 409, reconnect: true });
    if (["invalid_client", "unauthorized_client"].includes(payload?.error)) throw new AmazonAdsError("Amazon did not accept the app's client ID and secret. Check AMAZON_ADS_CLIENT_ID and AMAZON_ADS_CLIENT_SECRET.");
    throw new AmazonAdsError("Amazon sign-in failed. Try again in a few minutes.");
  }

  async function post(path, accessToken, body, headers = {}, waits = []) {
    const response = await send(`${API_URL}${path}`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, [path.startsWith("/sp/") ? "Amazon-Advertising-API-ClientId" : "Amazon-Ads-ClientId"]: clientId, "Content-Type": "application/json", Accept: "application/json", ...headers }, body: JSON.stringify(body) });
    const payload = await readJson(response);
    if (response.ok && payload) return payload;
    if (response.status === 429 && waits.length) {
      await wait(Math.min(Math.max(waits[0], (Number(response.headers.get("retry-after")) || 0) * 1000), MAX_BUSY_WAIT_MS));
      return post(path, accessToken, body, headers, waits.slice(1));
    }
    const reason = payload?.message || payload?.details;
    if (response.status === 401 || response.status === 403) throw new AmazonAdsError(withReason("Amazon refused access to the ads account. Check that Amazon approved this app for the Ads API and that the person who connected it can open the ads account.", reason));
    if (response.status === 429) throw new AmazonAdsError(withReason("Amazon Ads is limiting requests right now. Try again in a few minutes.", reason), { busy: true });
    throw new AmazonAdsError(withReason("Amazon Ads could not complete the request.", reason), { uncertain: response.ok || response.status >= 500, refused: response.status === 400 || response.status === 422 });
  }
  // The profile is one account in the United States. The account id covers every country, and Amazon refuses to list campaigns that way.
  const profileHeader = ({ profileId }) => {
    if (!profileId) throw new AmazonAdsError("Amazon did not say which US profile this ads account uses, so ads can't be changed here.");
    return { "Amazon-Advertising-API-Scope": profileId };
  };

  /** How Amazon may move a campaign's bids. Only shown, so an unknown value is left empty. */
  function biddingFrom({ bidStrategy, bidAdjustments } = {}) {
    const placements = (bidAdjustments?.placementBidAdjustments || []).filter(({ placement, percentage }) => placement && Number.isFinite(percentage));
    return { bidStrategy: safeReason(bidStrategy) || null, placementAdjustments: placements.map(({ placement, percentage }) => ({ placement: safeReason(placement), percent: percentage })) };
  }

  function campaignFrom(campaign) {
    const budget = campaign?.budgets?.[0];
    const amount = budget?.budgetValue?.monetaryBudgetValue?.monetaryBudget;
    // The daily limit is only right when every budget can be read.
    if (!campaign?.campaignId || !["ENABLED", "PAUSED"].includes(campaign.state) || budget?.recurrenceTimePeriod !== "DAILY" || amount?.currencyCode !== "USD" || !Number.isFinite(amount.value)) throw new AmazonAdsError("Amazon sent a campaign this page cannot read, so ads can't be changed here right now.");
    return {
      id: String(campaign.campaignId), name: safeReason(campaign.name) || "Campaign", state: campaign.state, budgetCents: Math.round(amount.value * 100),
      ruleBudgetCents: Number.isFinite(amount.ruleValue) ? Math.round(amount.ruleValue * 100) : null, ended: Boolean(campaign.endDateTime) && Date.parse(campaign.endDateTime) < Date.now(), ...datesFrom(campaign),
      ...biddingFrom(campaign.optimizations?.bidSettings), bidSettings: campaign.optimizations?.bidSettings || {},
    };
  }

  const MATCH_TYPES = { BROAD: "Broad match", PHRASE: "Phrase match", EXACT: "Exact match" };
  const THEMES = { KEYWORDS_CLOSE_MATCH: "Close match", KEYWORDS_LOOSE_MATCH: "Loose match", PRODUCT_SUBSTITUTES: "Substitutes", PRODUCT_COMPLEMENTS: "Complements" };
  const inWords = (value) => { const words = safeReason(value).toLowerCase().replaceAll("_", " "); return words.charAt(0).toUpperCase() + words.slice(1); };
  /** What a target aims at, as Amazon's campaign manager words it. */
  function describeTarget({ keywordTarget, themeTarget, productTarget, productCategoryTarget } = {}) {
    if (keywordTarget?.keyword) return [keywordTarget.keyword.slice(0, 240), MATCH_TYPES[keywordTarget.matchType] || inWords(keywordTarget.matchType)];
    if (themeTarget) return [THEMES[themeTarget.matchType] || inWords(themeTarget.matchType), "Automatic targeting"];
    if (productTarget) return [safeReason(productTarget.product?.productId) || "Product", productTarget.matchType === "PRODUCT_SIMILAR" ? "Similar products" : "Product"];
    const refinement = productCategoryTarget?.productCategoryRefinement?.productCategoryRefinement || productCategoryTarget?.productCategoryRefinement;
    return [safeReason(refinement?.productCategoryIdResolved) || safeReason(refinement?.productBrandIdResolved) || "Other targeting", productCategoryTarget ? "Category" : ""];
  }
  const SUGGESTION_THEMES = { KEYWORDS_CLOSE_MATCH: "CLOSE_MATCH", KEYWORDS_LOOSE_MATCH: "LOOSE_MATCH", PRODUCT_SUBSTITUTES: "SUBSTITUTES", PRODUCT_COMPLEMENTS: "COMPLEMENTS" };
  /** Which of the four groups of an automatic campaign this is. Amazon's documents name the first two in two ways. */
  const automaticGroup = ({ themeTarget } = {}) => SUGGESTION_THEMES[themeTarget?.matchType?.replace(/^SEARCH_/, "KEYWORDS_")] || null;
  /** The target as the bid suggestions name it, or null when Amazon suggests no bid for that kind here. */
  function suggestionTarget({ keywordTarget, themeTarget, productTarget } = {}) {
    if (keywordTarget?.keyword && MATCH_TYPES[keywordTarget.matchType]) return { type: `KEYWORD_${keywordTarget.matchType}_MATCH`, value: keywordTarget.keyword };
    if (SUGGESTION_THEMES[themeTarget?.matchType]) return { type: SUGGESTION_THEMES[themeTarget.matchType] };
    return productTarget?.product?.productId && productTarget.matchType === "PRODUCT_EXACT" ? { type: "PAT_ASIN", value: productTarget.product.productId } : null;
  }
  const suggestionKey = ({ type, value }) => `${type} ${String(value ?? "").trim().toLowerCase()}`;
  /** Whether Amazon is showing ads for a target, with its reasons when it is not. */
  function describeDelivery({ deliveryStatus, deliveryReasons } = {}) {
    if (deliveryStatus === "DELIVERING") return "Delivering";
    if (deliveryStatus !== "NOT_DELIVERING") return "";
    const reasons = (deliveryReasons || []).slice(0, 3).map((reason) => inWords(reason).toLowerCase()).filter(Boolean);
    return `Not delivering${reasons.length ? `: ${reasons.join(", ")}` : ""}`;
  }
  function bidCents(value, currency) {
    if (value === undefined || value === null) return null;
    if (currency !== "USD" || !Number.isFinite(value)) throw new AmazonAdsError("Amazon sent a bid this page cannot read, so bids can't be changed here right now.");
    return Math.round(value * 100);
  }

  const adGroupFrom = (group) => ({ id: String(group.adGroupId), campaignId: String(group.campaignId), name: safeReason(group.name) || "Ad group", state: group.state });

  /** Reads every page of a Sponsored Products list. */
  async function listAll(path, key, account, filters = {}) {
    const items = [];
    let nextToken = null;
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const payload = await post(path, account.accessToken, { adProductFilter: { include: ["SPONSORED_PRODUCTS"] }, stateFilter: { include: ["ENABLED", "PAUSED"] }, ...filters, ...(nextToken ? { nextToken } : {}) }, profileHeader(account), BUSY_WAITS_MS);
      items.push(...(payload[key] || []));
      nextToken = payload.nextToken || null;
      if (!nextToken) return items;
    }
    throw new AmazonAdsError(`There are too many ${{ campaigns: "campaigns", ads: "ads", adGroups: "ad groups" }[key] || "keywords"} to read them here.`);
  }

  /** `PRODUCT` and `SIMILAR` aim at the product with this ASIN, the other types at a keyword. */
  const targetFor = ({ keyword, matchType }) => (["PRODUCT", "SIMILAR"].includes(matchType)
    ? { targetType: "PRODUCT", targetDetails: { productTarget: { matchType: matchType === "SIMILAR" ? "PRODUCT_SIMILAR" : "PRODUCT_EXACT", product: { productId: keyword.toUpperCase() }, productIdType: "ASIN" } } }
    : { targetType: "KEYWORD", targetDetails: { keywordTarget: { keyword, matchType } } });
  const update = (kind, account, item) => change(`update/${kind}`, account, { [kind]: [item] });
  /** Sends several items of one kind. Gives the id of each, or why Amazon refused it, in the order given. */
  async function sendItems(action, kind, name, idName, account, items, atOnce) {
    const made = { ids: [], problems: [] };
    for (let from = 0; from < items.length; from += atOnce) {
      const payload = await post(`/adsApi/v1/${action}/${kind}`, account.accessToken, { [kind]: items.slice(from, from + atOnce) }, profileHeader(account), BUSY_WAITS_MS);
      for (const entry of payload.success || []) if (entry?.[name]?.[idName]) made.ids[from + entry.index] = String(entry[name][idName]);
      for (const entry of payload.error || []) made.problems[from + entry.index] = (entry.errors || []).map((error) => safeReason(error?.message || error?.code)).filter(Boolean).join(" ") || "Amazon gave no reason.";
    }
    return made;
  }
  const create = (kind, name, idName, account, items, atOnce) => sendItems("create", kind, name, idName, account, items.map((item) => ({ adProduct: "SPONSORED_PRODUCTS", ...item })), atOnce);
  async function change(path, account, body) {
    const payload = await post(`/adsApi/v1/${path}`, account.accessToken, body, profileHeader(account), BUSY_WAITS_MS);
    if (payload.success?.length) return { status: "accepted", message: null };
    const reasons = (payload.error || []).flatMap((entry) => entry?.errors || []).map((entry) => safeReason(entry?.message || entry?.code)).filter(Boolean);
    if (payload.error?.length) return { status: "failed", message: withReason("Amazon did not accept the change.", reasons.join(" ")) };
    return { status: "unknown", message: "Amazon did not say whether it made the change." };
  }

  // Report calls answer per item, so one HTTP success can still hold a failure.
  function reportFrom(payload) {
    const report = payload.success?.[0]?.report;
    if (report?.reportId) return report;
    const failure = payload.error?.[0];
    const detail = failure?.errors?.[0] || failure;
    throw new AmazonAdsError(withReason("Amazon did not accept the report request.", detail?.message || detail?.code), { refused: true });
  }

  return {
    buildAuthorizeUrl({ redirectUri, state }) {
      return `${AUTHORIZE_URL}?${new URLSearchParams({ client_id: clientId, scope: SCOPE, response_type: "code", redirect_uri: redirectUri, state })}`;
    },
    async exchangeCode({ code, redirectUri }) {
      const payload = await requestToken({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
      if (!payload.refresh_token) throw new AmazonAdsError("Amazon sign-in failed. Try connecting again.");
      return { accessToken: payload.access_token, refreshToken: payload.refresh_token };
    },
    async getAccessToken({ refreshToken }) {
      return (await requestToken({ grant_type: "refresh_token", refresh_token: refreshToken })).access_token;
    },
    // Only accounts that advertise in the United States, which is where the shop sells.
    async listUsAccounts({ accessToken }) {
      const accounts = new Map();
      let nextToken = null;
      for (let page = 0; page < MAX_ACCOUNT_PAGES; page += 1) {
        const payload = await post("/adsApi/v1/query/advertiserAccounts", accessToken, nextToken ? { nextToken } : {});
        for (const account of payload.advertiserAccounts || []) {
          const us = (account?.alternateIds || []).filter((entry) => entry?.countryCode === "US");
          if (account?.advertiserAccountId && us.length) {
            const profileId = us.find((entry) => entry.profileId)?.profileId;
            accounts.set(account.advertiserAccountId, { id: account.advertiserAccountId, name: safeReason(account.displayName) || "Amazon ads account", ...(profileId ? { profileId: String(profileId) } : {}) });
          }
        }
        nextToken = payload.nextToken || null;
        if (!nextToken) break;
      }
      return [...accounts.values()];
    },
    /** Running and paused Sponsored Products campaigns, as they are now. */
    listCampaigns: async (account) => (await listAll("/adsApi/v1/query/campaigns", "campaigns", account, { maxResults: 100 })).map(campaignFrom),
    /** Ad groups with their default bid, and what they target. A target without its own bid has null and uses the default. */
    async listBids(account) {
      const [adGroups, targets] = await Promise.all([listAll("/adsApi/v1/query/adGroups", "adGroups", account), listAll("/adsApi/v1/query/targets", "targets", account, { negativeFilter: { include: [false] } })]);
      return {
        adGroups: adGroups.map((group) => ({ ...adGroupFrom(group), bidCents: bidCents(group.bid?.defaultBid, group.bid?.currencyCode) })),
        targets: targets.filter((target) => target.adGroupId && !target.negative).map((target) => {
          const [name, kind] = describeTarget(target.targetDetails);
          return { id: String(target.targetId), adGroupId: String(target.adGroupId), name, kind, state: target.state, bidCents: bidCents(target.bid?.bid, target.bid?.currencyCode), delivery: describeDelivery(target.status), suggestionTarget: suggestionTarget(target.targetDetails), ...(automaticGroup(target.targetDetails) ? { isAutomatic: true } : {}) };
        }),
      };
    },
    /** Running and paused ad groups, without their bids. */
    listAdGroups: async (account) => (await listAll("/adsApi/v1/query/adGroups", "adGroups", account)).map(adGroupFrom),
    /** The products each ad group advertises. */
    async listProducts(account) {
      const ads = await listAll("/adsApi/v1/query/ads", "ads", account);
      return ads.map(({ adId, adGroupId, campaignId, state, status, creative }) => {
        const settings = creative?.productCreative?.productCreativeSettings;
        const product = settings?.advertisedProduct || {};
        return { id: String(adId), campaignId: campaignId ? String(campaignId) : null, adGroupId: adGroupId ? String(adGroupId) : null, asin: safeReason(product.resolvedProductId) || safeReason(product.productId) || null, state, delivery: describeDelivery(status) };
      });
    },
    /** Negative keywords and products. One of an ad group has its id, one of a whole campaign has null there. */
    async listNegatives(account) {
      const targets = await listAll("/adsApi/v1/query/targets", "targets", account, { negativeFilter: { include: [true] } });
      return targets.filter(({ negative }) => negative).map(({ targetId, adGroupId, campaignId, targetDetails: { keywordTarget, productTarget } = {} }) => ({
        targetId: String(targetId), adGroupId: adGroupId ? String(adGroupId) : null, campaignId: campaignId ? String(campaignId) : null,
        ...(productTarget ? { keyword: productTarget.product?.productId, matchType: "PRODUCT" } : { keyword: keywordTarget?.keyword, matchType: keywordTarget?.matchType }),
      })).filter(({ keyword }) => keyword);
    },
    /** Amazon's keyword ideas for some products or for an ad group, with suggested bids per match type. Reads only. */
    async suggestKeywords({ accessToken, profileId, asins, campaignId, adGroupId, most }) {
      const payload = await post("/sp/targets/keywords/recommendations", accessToken, { ...(asins ? { recommendationType: "KEYWORDS_FOR_ASINS", asins } : { recommendationType: "KEYWORDS_FOR_ADGROUP", campaignId, adGroupId }), sortDimension: "DEFAULT", maxRecommendations: String(most), locale: "en_US" }, { ...profileHeader({ profileId }), "Content-Type": KEYWORD_IDEAS_TYPE, Accept: KEYWORD_IDEAS_TYPE }, SUGGESTION_WAITS_MS);
      const number = (value) => (Number.isFinite(value) ? value : null);
      return (payload.keywordTargetList || []).filter(({ keyword }) => typeof keyword === "string" && keyword).map(({ keyword, bidInfo, searchTermImpressionRank, searchTermImpressionShare }) => ({
        keyword: keyword.slice(0, 240), impressionRank: number(searchTermImpressionRank), impressionSharePercent: number(searchTermImpressionShare),
        // Other themes are for events such as Prime Day. These amounts are in cents already.
        bids: (bidInfo || []).filter(({ theme }) => !theme || theme === "CONVERSION_OPPORTUNITIES").map(({ matchType, bid, suggestedBid }) => ({ matchType: safeReason(matchType), cents: number(suggestedBid?.rangeMedian) ?? number(bid), lowCents: number(suggestedBid?.rangeStart), highCents: number(suggestedBid?.rangeEnd) })),
      }));
    },
    /** Amazon's suggested bid for one ad group's targets, by target id, with the range it gives. Reads only. */
    async suggestBids({ accessToken, profileId, campaignId, adGroupId, targets }) {
      const found = {};
      const payload = await post("/sp/targets/bid/recommendations", accessToken, { recommendationType: "BIDS_FOR_EXISTING_AD_GROUP", campaignId, adGroupId, targetingExpressions: targets.map((target) => target.suggestionTarget) }, { ...profileHeader({ profileId }), Accept: SUGGESTION_TYPE }, SUGGESTION_WAITS_MS);
      const themes = payload.bidRecommendations || [];
      // Other themes are for events such as Prime Day.
      const usual = themes.find(({ theme }) => theme === "CONVERSION_OPPORTUNITIES") || themes[0];
      const bids = new Map((usual?.bidRecommendationsForTargetingExpressions || []).map((entry) => [suggestionKey(entry.targetingExpression || {}), (entry.bidValues || []).map(({ suggestedBid }) => suggestedBid)]));
      for (const target of targets) {
        const values = bids.get(suggestionKey(target.suggestionTarget));
        // Low, suggested, and high. Anything else is not shown rather than guessed at.
        if (values?.length !== 3 || !values.every((value) => Number.isFinite(value) && value > 0)) continue;
        const [lowCents, cents, highCents] = values.map((value) => Math.round(value * 100)).sort((first, second) => first - second);
        found[target.id] = { lowCents, cents, highCents };
      }
      return found;
    },
    // Only the given value is sent, so nothing else can change.
    updateCampaign: ({ campaignId, state, budgetCents, name, startDateTime, endDateTime, ...account }) => update("campaigns", account, { campaignId, ...(state ? { state } : {}), ...(name ? { name } : {}), ...(startDateTime ? { startDateTime } : {}), ...(endDateTime ? { endDateTime } : {}), ...(budgetCents === undefined ? {} : { budgets: [{ budgetType: "MONETARY", recurrenceTimePeriod: "DAILY", budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: budgetCents / 100 } } } }] }) }),
    /** Without an amount the target goes back to its ad group's default bid. */
    updateBid: ({ targetId, cents, ...account }) => update("targets", account, { targetId, bid: { bid: cents === null ? null : cents / 100 } }),
    updateTargetState: ({ targetId, state, ...account }) => update("targets", account, { targetId, state }),
    updateDefaultBid: ({ adGroupId, cents, ...account }) => update("adGroups", account, { adGroupId, bid: { defaultBid: cents / 100 } }),
    updateAdGroupState: ({ adGroupId, state, ...account }) => update("adGroups", account, { adGroupId, state }),
    updateProductState: ({ adId, state, ...account }) => update("ads", account, { adId, state }),
    /** Sends the strategy and every adjustment together, so none is lost if Amazon replaces the whole group. */
    updateBidding: ({ campaignId, bidSettings: { bidStrategy, bidAdjustments = {} }, strategy = bidStrategy, percents = {}, ...account }) => {
      const { audienceBidAdjustments: audiences = [], creativeBidAdjustments: creatives = [], placementBidAdjustments: placements = [] } = bidAdjustments;
      const all = { ...Object.fromEntries(placements.map(({ placement, percentage }) => [placement, percentage])), ...percents };
      return update("campaigns", account, { campaignId, optimizations: { bidSettings: { bidStrategy: strategy, bidAdjustments: {
        placementBidAdjustments: Object.entries(all).map(([placement, percentage]) => ({ placement, percentage })),
        ...(audiences.length ? { audienceBidAdjustments: audiences.map(({ audienceId, percentage }) => ({ audienceId, percentage })) } : {}),
        ...(creatives.length ? { creativeBidAdjustments: creatives.map(({ creativeType, percentage }) => ({ creativeType, percentage })) } : {}),
      } } } });
    },
    /** One keyword or product to aim at in an ad group. Without an amount it uses the ad group's default bid. */
    addTarget: ({ adGroupId, keyword, matchType, cents, ...account }) => change("create/targets", account, { targets: [{ adProduct: "SPONSORED_PRODUCTS", adGroupId, negative: false, state: "ENABLED", ...targetFor({ keyword, matchType }), ...(cents === null ? {} : { bid: { bid: cents / 100 } }) }] }),
    addNegative: ({ campaignId, adGroupId, keyword, matchType, ...account }) => change("create/targets", account, { targets: [{ adProduct: "SPONSORED_PRODUCTS", ...(adGroupId ? { adGroupId } : { campaignId }), negative: true, state: "ENABLED", ...targetFor({ keyword, matchType }) }] }),
    /** Amazon has no pause for negatives, so this deletes them. */
    removeNegatives: ({ targetIds, ...account }) => change("delete/targets", account, { targetIds }),
    /** A new campaign is always paused. It has no ad groups yet. */
    createCampaign: ({ startsAt, name, budgetCents, isAutomatic, bidStrategy, placementAdjustments, ...account }) => create("campaigns", "campaign", "campaignId", account, [{
      name, state: "PAUSED", marketplaceScope: "SINGLE_MARKETPLACE", countries: ["US"], startDateTime: startsAt.toISOString().replace(/\.\d+Z$/, "Z"), autoCreationSettings: { autoCreateTargets: isAutomatic },
      budgets: [{ budgetType: "MONETARY", recurrenceTimePeriod: "DAILY", budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: budgetCents / 100 } } } }],
      optimizations: { bidSettings: { bidStrategy, ...(placementAdjustments.length ? { bidAdjustments: { placementBidAdjustments: placementAdjustments.map(({ placement, percent }) => ({ placement, percentage: percent })) } } : {}) } },
    }], 1),
    createAdGroups: ({ campaignId, adGroups, ...account }) => create("adGroups", "adGroup", "adGroupId", account, adGroups.map(({ name, defaultBidCents }) => ({ campaignId, name, state: "ENABLED", bid: { defaultBid: defaultBidCents / 100 } })), 10),
    createProducts: ({ adGroupId, skus, ...account }) => create("ads", "ad", "adId", account, skus.map((sku) => ({ adGroupId, adType: "PRODUCT_AD", state: "ENABLED", creative: { productCreative: { productCreativeSettings: { advertisedProduct: { productId: sku, productIdType: "SKU" } } } } })), 10),
    createKeywords: ({ adGroupId, keywords, ...account }) => create("targets", "target", "targetId", account, keywords.map(({ keyword, matchType, bidCents = null, isNegative }) => ({ adGroupId, negative: isNegative, state: "ENABLED", targetType: "KEYWORD", targetDetails: { keywordTarget: { keyword, matchType } }, ...(bidCents === null ? {} : { bid: { bid: bidCents / 100 } }) })), 100),
    /**
     * The automatic groups Amazon made in these ad groups. Amazon makes them itself, a moment after the
     * ad group, so this looks again a few times until each ad group has all of them.
     */
    async readAutomaticGroups({ campaignId, adGroupIds, ...account }) {
      for (const pause of [...AUTOMATIC_WAITS_MS, null]) {
        const targets = await listAll("/adsApi/v1/query/targets", "targets", account, { campaignIdFilter: { include: [campaignId] } });
        const groups = targets.filter(({ negative, targetDetails }) => !negative && automaticGroup(targetDetails)).map(({ targetId, adGroupId, state, bid, targetDetails }) => ({ targetId: String(targetId), adGroupId: String(adGroupId), group: automaticGroup(targetDetails), state, bidCents: bidCents(bid?.bid, bid?.currencyCode) }));
        if (pause === null || adGroupIds.every((id) => AUTOMATIC_GROUPS.every((name) => groups.some(({ adGroupId, group }) => adGroupId === id && group === name)))) return groups;
        await wait(pause);
      }
    },
    createAutomaticGroups: ({ groups, ...account }) => create("targets", "target", "targetId", account, groups.map(({ adGroupId, group, state, bidCents: cents }) => ({ adGroupId, negative: false, state, targetType: "THEME", targetDetails: { themeTarget: { matchType: Object.keys(SUGGESTION_THEMES).find((name) => SUGGESTION_THEMES[name] === group) } }, bid: { bid: cents / 100 } })), 100),
    updateAutomaticGroups: ({ groups, ...account }) => sendItems("update", "targets", "target", "targetId", account, groups.map(({ targetId, state, bidCents: cents }) => ({ targetId, state, bid: { bid: cents / 100 } })), 100),
    /** What a campaign holds now, to add only what is missing. */
    async readCampaignContent({ campaignId, ...account }) {
      const own = { campaignIdFilter: { include: [campaignId] } };
      const [adGroups, ads, targets] = await Promise.all([listAll("/adsApi/v1/query/adGroups", "adGroups", account, own), listAll("/adsApi/v1/query/ads", "ads", account, own), listAll("/adsApi/v1/query/targets", "targets", account, own)]);
      return {
        adGroups: adGroups.map((group) => ({ id: String(group.adGroupId), name: String(group.name || "") })),
        products: ads.map(({ adGroupId, creative }) => { const product = creative?.productCreative?.productCreativeSettings?.advertisedProduct || {}; return { adGroupId: String(adGroupId), ids: [product.productId, product.resolvedProductId].filter(Boolean) }; }),
        keywords: targets.filter((target) => target.adGroupId && target.targetDetails?.keywordTarget?.keyword).map(({ adGroupId, negative, targetDetails: { keywordTarget } }) => ({ adGroupId: String(adGroupId), isNegative: Boolean(negative), keyword: keywordTarget.keyword, matchType: keywordTarget.matchType })),
      };
    },
    async createReport({ accessToken, advertiserAccountId, startDate, endDate, fields }) {
      return (await reportFrom(await post("/adsApi/v1/create/reports", accessToken, {
        accessRequestedAccounts: [{ advertiserAccountId }],
        reports: [{ format: "CSV", periods: [{ datePeriod: { startDate, endDate } }], query: { fields } }],
      }, {}, REPORT_WAITS_MS))).reportId;
    },
    async getReport({ accessToken, reportId }) {
      const report = reportFrom(await post("/adsApi/v1/retrieve/reports", accessToken, { reportIds: [reportId] }, {}, BUSY_WAITS_MS));
      return { status: report.status, failureReason: safeReason(report.failureReason || report.failureCode), urls: (report.completedReportParts || []).map((part) => part?.url) };
    },
    async downloadReportPart({ url }) {
      if (typeof url !== "string" || !url.startsWith("https://")) throw new AmazonAdsError("Amazon finished the report but did not give a download link.");
      // The link carries its own permission. Never send the sign-in token to it.
      const response = await send(url, {}, DOWNLOAD_TIMEOUT_MS);
      if (!response.ok) throw new AmazonAdsError("The finished Amazon report could not be downloaded. Refresh to ask for a new one.");
      const tooLarge = "The Amazon report is too large for this page.";
      const bytes = await readBytes(response, MAX_REPORT_BYTES, tooLarge);
      if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes.toString("utf8");
      try { return gunzipSync(bytes, { maxOutputLength: MAX_REPORT_BYTES }).toString("utf8"); }
      catch (error) { throw new AmazonAdsError(error?.code === "ERR_BUFFER_TOO_LARGE" ? tooLarge : "The finished Amazon report could not be read. Refresh to ask for a new one."); }
    },
  };
}
