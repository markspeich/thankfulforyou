import { gunzipSync } from "node:zlib";

// The Amazon Ads API is separate from the Selling Partner API: it has its own app,
// sign-in, and host. updateCampaign is the only call here that changes ads. Creating a
// report asks Amazon to prepare results; it does not change campaigns, bids, or budgets.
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
const MAX_CAMPAIGN_PAGES = 10;

export class AmazonAdsError extends Error {
  constructor(message, { statusCode = 502, reconnect = false, uncertain = false } = {}) {
    super(message);
    this.name = "AmazonAdsError";
    this.statusCode = statusCode;
    this.expose = true;
    this.reconnect = reconnect;
    // True when Amazon may have received the request, so a change must not be called refused.
    this.uncertain = uncertain;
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

export function createAmazonAdsClient({ env = process.env, fetchImpl = fetch } = {}) {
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

  async function post(path, accessToken, body, headers = {}) {
    const response = await send(`${API_URL}${path}`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Amazon-Ads-ClientId": clientId, "Content-Type": "application/json", Accept: "application/json", ...headers }, body: JSON.stringify(body) });
    const payload = await readJson(response);
    if (response.ok && payload) return payload;
    const reason = payload?.message || payload?.details;
    if (response.status === 401 || response.status === 403) throw new AmazonAdsError(withReason("Amazon refused access to the ads account. Check that Amazon approved this app for the Ads API and that the person who connected it can open the ads account.", reason));
    if (response.status === 429) throw new AmazonAdsError("Amazon Ads is limiting requests right now. Try again in a few minutes.");
    throw new AmazonAdsError(withReason("Amazon Ads could not complete the request.", reason), { uncertain: response.ok || response.status >= 500 });
  }
  // The profile is one account in the United States. The account id covers every country, and Amazon refuses to list campaigns that way.
  const profileHeader = ({ profileId }) => {
    if (!profileId) throw new AmazonAdsError("Amazon did not say which US profile this ads account uses, so ads can't be changed here.");
    return { "Amazon-Advertising-API-Scope": profileId };
  };

  function campaignFrom(campaign) {
    const budget = campaign?.budgets?.[0];
    const amount = budget?.budgetValue?.monetaryBudgetValue?.monetaryBudget;
    // The daily limit is only right when every budget can be read.
    if (!campaign?.campaignId || !["ENABLED", "PAUSED"].includes(campaign.state) || budget?.recurrenceTimePeriod !== "DAILY" || amount?.currencyCode !== "USD" || !Number.isFinite(amount.value)) throw new AmazonAdsError("Amazon sent a campaign this page cannot read, so ads can't be changed here right now.");
    return {
      id: String(campaign.campaignId), name: safeReason(campaign.name) || "Campaign", state: campaign.state, budgetCents: Math.round(amount.value * 100),
      ruleBudgetCents: Number.isFinite(amount.ruleValue) ? Math.round(amount.ruleValue * 100) : null, ended: Boolean(campaign.endDateTime) && Date.parse(campaign.endDateTime) < Date.now(),
    };
  }

  // Report calls answer per item, so one HTTP success can still hold a failure.
  function reportFrom(payload) {
    const report = payload.success?.[0]?.report;
    if (report?.reportId) return report;
    const failure = payload.error?.[0];
    const detail = failure?.errors?.[0] || failure;
    throw new AmazonAdsError(withReason("Amazon did not accept the report request.", detail?.message || detail?.code));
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
    async listCampaigns({ accessToken, ...account }) {
      const campaigns = [];
      let nextToken = null;
      for (let page = 0; page < MAX_CAMPAIGN_PAGES; page += 1) {
        const payload = await post("/adsApi/v1/query/campaigns", accessToken, { adProductFilter: { include: ["SPONSORED_PRODUCTS"] }, stateFilter: { include: ["ENABLED", "PAUSED"] }, maxResults: 100, ...(nextToken ? { nextToken } : {}) }, profileHeader(account));
        campaigns.push(...(payload.campaigns || []).map(campaignFrom));
        nextToken = payload.nextToken || null;
        if (!nextToken) return campaigns;
      }
      throw new AmazonAdsError("There are too many campaigns to change ads on this page.");
    },
    /** Changes one campaign. Only the given value is sent, so nothing else on it can change. */
    async updateCampaign({ accessToken, campaignId, state, budgetCents, ...account }) {
      const change = state ? { state } : { budgets: [{ budgetType: "MONETARY", recurrenceTimePeriod: "DAILY", budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: budgetCents / 100 } } } }] };
      const payload = await post("/adsApi/v1/update/campaigns", accessToken, { campaigns: [{ campaignId, ...change }] }, profileHeader(account));
      if (payload.success?.length) return { status: "accepted", message: null };
      const reasons = (payload.error || []).flatMap((entry) => entry?.errors || []).map((entry) => safeReason(entry?.message || entry?.code)).filter(Boolean);
      if (payload.error?.length) return { status: "failed", message: withReason("Amazon did not accept the change.", reasons.join(" ")) };
      return { status: "unknown", message: "Amazon did not say whether it made the change." };
    },
    async createReport({ accessToken, advertiserAccountId, startDate, endDate, fields }) {
      return (await reportFrom(await post("/adsApi/v1/create/reports", accessToken, {
        accessRequestedAccounts: [{ advertiserAccountId }],
        reports: [{ format: "CSV", periods: [{ datePeriod: { startDate, endDate } }], query: { fields } }],
      }))).reportId;
    },
    async getReport({ accessToken, reportId }) {
      const report = reportFrom(await post("/adsApi/v1/retrieve/reports", accessToken, { reportIds: [reportId] }));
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
