import { randomBytes } from "node:crypto";
import { AmazonAdsError } from "./amazon-ads-client.js";
import { createAmazonAdsService } from "./amazon-ads-service.js";
import { databaseErrorLogArgs } from "./database-error-log.js";
import { openEtsyOAuthState, readEtsyTokenEncryptionKey, sealEtsyOAuthState } from "./etsy-token-crypto.js";
import { readBearerToken, resolveProductionBatchAuth } from "./production-batch-auth.js";
import { createAmazonAdsChangeStore } from "./amazon-ads-change-store.js";
import { createAmazonListingLookup } from "./amazon-listing-lookup.js";
import { createAdAlerts } from "./todo-alerts.js";
import { createTodoStore } from "./todo-store.js";
import { hashTodoKey, TODO_KEY_PREFIX } from "./todo-service.js";

const CALLBACK_PATH = "/api/amazon-ads-callback";
const COOKIE = "amazon_ads_oauth";
const STATE_MAX_AGE_SECONDS = 900;

const lineFrom = ({ campaignId, itemId, field, value, keyword, asin, matchType, adGroupId, placement }) => ({ campaignId, itemId, field, value, keyword, asin, matchType, adGroupId, placement });

// Except for suggestions, each answers with the campaigns, the daily limit, and the change log as they are now.
const CHANGE_ACTIONS = {
  controls: async (changes, who) => ({ controls: await changes.describe(who) }),
  suggestBids: async (changes, who, { itemIds }) => ({ suggestions: await changes.suggestions({ ...who, itemIds }) }),
  prepareChange: (changes, who, body) => changes.prepare({ ...who, ...lineFrom(body) }),
  prepareChanges: (changes, who, { changes: list }) => changes.prepareTogether({ ...who, changes: list }),
  confirmChange: (changes, who, { id, confirmed, largeChange }) => changes.confirm({ ...who, id, confirmed, largeChange }),
  confirmChanges: (changes, who, { ids, confirmed, largeIds, batchId }) => changes.confirmMany({ ...who, ids, confirmed, largeIds, batchId }),
  finishCampaign: (changes, who, { id, confirmed }) => changes.finishCampaign({ ...who, id, confirmed }),
  discardChange: (changes, who, { id }) => changes.discard({ ...who, id }),
  discardChanges: (changes, who, { ids }) => changes.discardMany({ ...who, ids }),
  undoBatch: (changes, who, { batchId }) => changes.undoBatch({ ...who, batchId }),
  setLimits: (changes, who, { values, current }) => changes.setLimits({ ...who, values, current }),
  setSending: (changes, who, { isStopped }) => changes.setSending({ ...who, isStopped }),
};

// These only read. People and a Claude's key can both use them.
const READ_ACTIONS = {
  history: async (service, workspaceId, { kind, from, to, campaignId, adGroupId, totals, offset }) => ({ history: await service.readHistory({ workspaceId, kind, from, to, campaignId, adGroupId, totals, offset }) }),
  salesByListing: async (service, workspaceId, { from, to, by, listing, offset }) => ({ salesByListing: await service.readSalesByListing({ workspaceId, from, to, by, listing, offset }) }),
  searchPositions: async (service, workspaceId, { runId }, _lookup, { userId }) => ({ searchPositions: await service.searchPositions().read({ workspaceId, userId, runId }) }),
  searchPositionHistory: async (service, workspaceId, { keyword, listing, from, to, offset }) => ({ searchPositionHistory: await service.searchPositions().readHistory({ workspaceId, keyword, listing, from, to, offset }) }),
  products: async (service, workspaceId) => ({ products: await service.listProducts({ workspaceId }) }),
  advertised: async (service, workspaceId) => ({ advertised: await service.listAdvertised({ workspaceId }) }),
  keywordIdeas: async (service, workspaceId, { asins, campaignId, adGroupId }) => ({ keywordIdeas: await service.changes().keywordIdeas({ workspaceId, asins, campaignId, adGroupId }) }),
  // The Listings page's own API also changes listings, so a key gets this lookup instead.
  listings: (service, workspaceId, { sku }, lookup) => (sku === undefined ? lookup().list({ workspaceId }) : lookup().read({ sku })),
};

// The list of keywords to look up in Amazon's search. It changes nothing on Amazon, and a cap limits what it can cost.
const KEYWORD_ACTIONS = {
  addSearchKeywords: async (service, who, { keywords }) => ({ searchKeywords: await service.searchPositions().addKeywords({ ...who, keywords }) }),
  removeSearchKeywords: async (service, who, { keywords }) => ({ searchKeywords: await service.searchPositions().removeKeywords({ ...who, keywords }) }),
};

// All a Claude's key can do with the ads besides reading. Sending a change to Amazon, the limits, the stop switch,
// and the connection are not here, so a key can never reach them.
const onlyChange = ({ changeId, controls }) => ({ change: controls.changes.find(({ id }) => id === changeId) });
const AGENT_ACTIONS = {
  controls: CHANGE_ACTIONS.controls,
  decisions: async (changes, { workspaceId, agentId }, { since }) => ({ decisions: await changes.decisions({ workspaceId, agentId, since }) }),
  prepareChange: async (changes, who, body) => onlyChange(await changes.prepare({ ...who, ...lineFrom(body), reason: body.reason })),
  prepareChanges: async (changes, who, { changes: list, reason, checkOnly }) => ({ prepared: await changes.prepareMany({ ...who, changes: list, reason, checkOnly }) }),
  prepareCampaign: async (changes, who, { campaign, reason }) => onlyChange(await changes.prepareCampaign({ ...who, campaign, reason })),
  discardChange: async (changes, who, body) => onlyChange(await CHANGE_ACTIONS.discardChange(changes, who, body)),
};

/** People sign in as usual. A Claude uses its To-Do key, once it has access to the ads. */
export function createAmazonAdsAuth({ store = null, resolveAuth = resolveProductionBatchAuth } = {}) {
  return async (req) => {
    const token = readBearerToken(req);
    if (!token?.startsWith(TODO_KEY_PREFIX)) return resolveAuth(req);
    const agent = await (store || createAmazonAdsChangeStore()).findAgent({ keyHash: hashTodoKey(token) });
    if (!agent) throw new AmazonAdsError("This key is not valid.", { statusCode: 401 });
    if (!agent.canPrepare) throw new AmazonAdsError("This key has no access to Amazon Ads.", { statusCode: 403 });
    return { workspaceId: agent.workspaceId, userId: null, agentId: agent.agentId };
  };
}

// Amazon only returns to addresses registered with the app, so a wrong host fails there.
export function amazonAdsRedirectUri(req, env = process.env) {
  const configured = typeof env.AMAZON_ADS_REDIRECT_URI === "string" ? env.AMAZON_ADS_REDIRECT_URI.trim() : "";
  if (configured) return configured;
  const host = String(req.headers?.host || "");
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new AmazonAdsError("Unable to read this app's address.", { statusCode: 400 });
  return `${/^(localhost|127\.0\.0\.1)(:|$)/i.test(host) ? "http" : "https"}://${host}${CALLBACK_PATH}`;
}

function readBody(req) {
  let body = req.body ?? {};
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AmazonAdsError("Invalid request body.", { statusCode: 400 });
  return body;
}

export function createAmazonAdsHandler({ env = process.env, resolveAuth = createAmazonAdsAuth(), createService = () => createAmazonAdsService({ alert: createAdAlerts({ store: createTodoStore() }) }), createLookup = createAmazonListingLookup, readKey = readEtsyTokenEncryptionKey, now = () => Date.now() } = {}) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (!["GET", "POST"].includes(req.method)) { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ error: "Method not allowed." }); }
      const { workspaceId, userId, agentId = null } = await resolveAuth(req);
      const service = createService();
      const redirectUri = amazonAdsRedirectUri(req, env);
      const answer = (view) => res.status(200).json({ ...view, ...(view.state === "not_configured" ? { returnUrl: redirectUri } : {}) });
      if (req.method === "GET") return answer(await service.describe({ workspaceId }));
      const body = readBody(req);
      if (Object.hasOwn(READ_ACTIONS, body.action ?? "")) return res.status(200).json(await READ_ACTIONS[body.action](service, workspaceId, body, createLookup, { userId }));
      if (Object.hasOwn(KEYWORD_ACTIONS, body.action ?? "")) return res.status(200).json(await KEYWORD_ACTIONS[body.action](service, { workspaceId, userId, agentId }, body));
      if (agentId) {
        const action = Object.hasOwn(AGENT_ACTIONS, body.action) ? AGENT_ACTIONS[body.action] : null;
        if (!action) throw new AmazonAdsError("This key can only read the ads, prepare or discard its own changes, and add or remove tracked search keywords. A person confirms changes in the app.", { statusCode: 403 });
        return res.status(200).json(await action(service.changes(), { workspaceId, userId, agentId }, body));
      }
      if (body.action === "countToApprove") return res.status(200).json({ toApprove: await service.countToApprove({ workspaceId, userId }) });
      if (body.action === "dashboard") return res.status(200).json({ dashboard: await service.readDashboard({ workspaceId, userId, range: body.range, startDate: body.startDate, endDate: body.endDate }) });
      if (body.action === "setTargetAcos") return res.status(200).json({ target: await service.setTargetAcos({ workspaceId, userId, percent: body.percent, current: body.current }) });
      if (body.action === "setSearchSettings") return res.status(200).json({ searchPositions: await service.searchPositions().setSettings({ workspaceId, userId, cap: body.cap, weeklyOn: body.weeklyOn, current: body.current }) });
      if (body.action === "refresh") return answer(await service.start({ workspaceId }));
      if (body.action === "check") return answer(await service.collect({ workspaceId }));
      const change = CHANGE_ACTIONS[body.action];
      // The page compares versions, because a tab that stays open keeps the code it was opened with.
      if (change) return res.status(200).json({ ...await change(service.changes(), { workspaceId, userId }, body), appVersion: env.VERCEL_GIT_COMMIT_SHA || null });
      if (body.action === "selectAccount") return answer(await service.selectAccount({ workspaceId, accountId: body.accountId }));
      if (body.action === "connect") {
        if (!service.configured()) throw new AmazonAdsError("Amazon Ads is not set up yet.", { statusCode: 409 });
        const state = randomBytes(32).toString("base64url");
        const sealed = sealEtsyOAuthState({ purpose: COOKIE, state, workspaceId, userId, redirectUri, issuedAt: now() }, readKey(env));
        res.setHeader("Set-Cookie", `${COOKIE}=${sealed}; HttpOnly${redirectUri.startsWith("https:") ? "; Secure" : ""}; SameSite=Lax; Path=${CALLBACK_PATH}; Max-Age=${STATE_MAX_AGE_SECONDS}`);
        return res.status(200).json({ authorizeUrl: service.authorizeUrl({ redirectUri, state }) });
      }
      throw new AmazonAdsError("Unsupported Amazon Ads action.", { statusCode: 400 });
    } catch (error) {
      if (error?.statusCode && error?.expose) return res.status(error.statusCode).json({ error: error.message });
      console.error("Amazon Ads API error", error?.name || "Error", ...databaseErrorLogArgs(error));
      return res.status(500).json({ error: "Unable to load Amazon Ads. Try again." });
    }
  };
}

// Amazon sends the operator here after they approve or cancel the connection.
export function createAmazonAdsCallbackHandler({ env = process.env, createService = createAmazonAdsService, readKey = readEtsyTokenEncryptionKey, now = () => Date.now() } = {}) {
  return async (req, res) => {
    const finish = (result) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly; SameSite=Lax; Path=${CALLBACK_PATH}; Max-Age=0`);
      res.status(302).redirect(`/amazon-ads?connection=${result}`);
    };
    if (req.method !== "GET") return finish("failed");
    if (req.query?.error === "access_denied") return finish("cancelled");
    try {
      const cookie = String(req.headers?.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
      const { code, state } = req.query || {};
      if (!cookie || typeof code !== "string" || typeof state !== "string") return finish("failed");
      const context = openEtsyOAuthState(cookie, readKey(env));
      const age = now() - context.issuedAt;
      if (context.purpose !== COOKIE || context.state !== state || !(age >= 0 && age <= STATE_MAX_AGE_SECONDS * 1000)) return finish("failed");
      const service = createService();
      const { accountId } = await service.connect({ ...context, code });
      // The page shows why if this first request fails; the connection itself is saved.
      if (accountId) await service.start(context).catch((error) => console.error("Amazon Ads first report error", error?.name || "Error", ...databaseErrorLogArgs(error)));
      return finish("connected");
    } catch (error) {
      console.error("Amazon Ads callback error", error?.name || "Error", ...(error instanceof AmazonAdsError ? [error.message] : databaseErrorLogArgs(error)));
      return finish(error?.statusCode === 409 && !error.reconnect ? "no-account" : "failed");
    }
  };
}

export default async function amazonAdsHandler(req, res) { return createAmazonAdsHandler()(req, res); }
export async function amazonAdsCallbackHandler(req, res) { return createAmazonAdsCallbackHandler()(req, res); }
