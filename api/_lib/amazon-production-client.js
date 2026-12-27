import { isIP } from "node:net";
import { BADGE_HOLDER, isProductType } from "../../src/amazon-product-details.js";
import { isOfferAttribute } from "./amazon-product-requirements.js";

const LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";
const PRODUCTION_NA_URL = "https://sellingpartnerapi-na.amazon.com";
const LISTINGS_PATH = "/listings/2021-08-01/items";

const US_MARKETPLACE_ID = "ATVPDKIKX0DER";
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_READ_RESPONSE_BYTES = 12 * 1024 * 1024;
const READ_PAGE_SIZE = 20;
const MAX_READ_RATE_RETRIES = 3;
const READ_DATA = "summaries,attributes,issues,offers,fulfillmentAvailability";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_ISSUES = 50;
const MAX_SAFE_TEXT_LENGTH = 512;
const MAX_ISSUE_MESSAGE_LENGTH = 4000;
const SAFE_REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CONFIG_KEYS = ["AMAZON_PRODUCTION_CLIENT_ID", "AMAZON_PRODUCTION_CLIENT_SECRET", "AMAZON_PRODUCTION_REFRESH_TOKEN", "AMAZON_PRODUCTION_SELLER_ID"];

function configuredValue(env, key) {
  return typeof env?.[key] === "string" ? env[key].trim() : "";
}

export function hasAmazonProductionConfig(env = process.env) {
  return CONFIG_KEYS.every((key) => Boolean(configuredValue(env, key)));
}

export class AmazonProductionError extends Error {
  constructor({ statusCode = 502, uncertain = false, message } = {}) {
    super(message || (uncertain ? "Amazon submission outcome is uncertain. Check listing status before submitting again." : "Amazon production request failed. Check production credentials, permissions, and connection before trying again."));
    this.name = "AmazonProductionError";
    this.statusCode = statusCode;
    this.expose = true;
    this.uncertain = Boolean(uncertain);
  }
}

function safeText(value, maximum = MAX_SAFE_TEXT_LENGTH) {
  return typeof value === "string" && value.length <= maximum ? value : null;
}

function requestId(response, payload) {
  const headerValue = response?.headers?.get?.("x-amzn-requestid") || response?.headers?.get?.("x-amzn-RequestId");
  const value = headerValue || payload?.requestId || payload?.request_id;
  return typeof value === "string" && SAFE_REQUEST_ID.test(value) ? value : null;
}

async function boundedJson(response, maximumBytes = MAX_RESPONSE_BYTES) {
  let source = "";
  const reader = response?.body?.getReader?.();
  if (reader) {
    const chunks = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > maximumBytes) {
          await reader.cancel();
          return null;
        }
        chunks.push(Buffer.from(value));
      }
    } catch {
      return null;
    }
    source = Buffer.concat(chunks).toString("utf8");
  } else {
    try { source = await response.text(); } catch { return null; }
    if (typeof source !== "string" || Buffer.byteLength(source, "utf8") > maximumBytes) return null;
  }
  try {
    const value = JSON.parse(source);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// Why Amazon refused a request, in its words. Only for rejected input: other failures can be about credentials.
function rejectionReasons(body, env) {
  const secrets = CONFIG_KEYS.map((key) => configuredValue(env, key)).filter(Boolean);
  const reasons = (Array.isArray(body?.errors) ? body.errors : []).flatMap((error) => [error?.message, error?.details]).filter((value) => typeof value === "string" && value.trim())
    .map((value) => secrets.reduce((text, secret) => text.replaceAll(secret, "[hidden]"), value).replace(/Atz[a-z]\|\S+/g, "[hidden]").replace(/\s+/g, " ").trim().slice(0, 300));
  return [...new Set(reasons)].slice(0, 3);
}

function normalizedIssues(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ISSUES) return null;
  const issues = [];
  for (const issue of value) {
    if (!issue || typeof issue !== "object" || Array.isArray(issue)) return null;
    const code = safeText(issue.code);
    const message = safeText(issue.message, MAX_ISSUE_MESSAGE_LENGTH);
    const severity = safeText(issue.severity);
    const attributeNames = issue.attributeNames === undefined ? [] : issue.attributeNames;
    if (!code || !message || !severity || !Array.isArray(attributeNames)
      || attributeNames.some((name) => !safeText(name, 128))) return null;
    issues.push({ code, message, severity, attributeNames: [...attributeNames] });
  }
  return issues;
}

function retryDelay(response) {
  const parsed = Number(response?.headers?.get?.("retry-after"));
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(Math.max(Math.ceil(parsed * 1000), 0), 2000);
}

function listingUrl(sellerId, sku, { preview = false, get = false } = {}) {
  const encodedSku = encodeURIComponent(sku);
  const query = new URLSearchParams({ marketplaceIds: US_MARKETPLACE_ID, issueLocale: "en_US" });
  if (preview) {
    query.set("mode", "VALIDATION_PREVIEW");
    query.set("includedData", "identifiers,issues");
  } else if (get) {
    query.set("includedData", "summaries,issues,attributes");
  } else {
    query.set("includedData", "issues");
  }
  return `${PRODUCTION_NA_URL}${LISTINGS_PATH}/${encodeURIComponent(sellerId)}/${encodedSku}?${query}`;
}

// "." and ".." would be resolved as path segments rather than sent as a SKU.
const isReadableSku = (sku) => typeof sku === "string" && Boolean(sku.trim()) && sku.length <= 100 && !/^\.{1,2}$/.test(sku);

function assertRequest({ sku, payload, method }) {
  // SKUs made outside this app can hold spaces and symbols, so updates accept them. New ones can't.
  if (method === "PATCH" ? !isReadableSku(sku) : typeof sku !== "string" || !sku.trim() || sku.length > 40 || !/^[A-Za-z0-9._-]+$/.test(sku)) {
    throw new AmazonProductionError({ statusCode: 422 });
  }
  if (method === "PUT" && (!payload || typeof payload !== "object" || Array.isArray(payload)
    || !isProductType(payload.productType) || payload.requirements !== "LISTING_PRODUCT_ONLY"
    || !payload.attributes || typeof payload.attributes !== "object" || Array.isArray(payload.attributes)
    || Object.keys(payload).some((key) => !["productType", "requirements", "attributes"].includes(key))
    || Object.keys(payload.attributes).some(isOfferAttribute)
    || Buffer.byteLength(JSON.stringify(payload), "utf8") > MAX_RESPONSE_BYTES)) {
    throw new AmazonProductionError({ statusCode: 422 });
  }
}

// Replaces the photos of an existing listing. listingPatch makes every other update. Unused positions are emptied,
// because a rejected photo left in one keeps its error on the listing and Amazon does not report it.
function imagePatch({ productType, images }) {
  if (typeof productType !== "string" || !/^[A-Z][A-Z0-9_]{0,99}$/.test(productType) || !Array.isArray(images) || !images.length || images.length > 9
    || images.some((url) => typeof url !== "string" || !/^https:\/\//.test(url))) throw new AmazonProductionError({ statusCode: 422 });
  const patches = Array.from({ length: 9 }, (_, index) => {
    const path = `/attributes/${index ? `other_product_image_locator_${index}` : "main_product_image_locator"}`;
    return index < images.length
      ? { op: "replace", path, value: [{ media_location: images[index], marketplace_id: US_MARKETPLACE_ID }] }
      : { op: "delete", path, value: [{ marketplace_id: US_MARKETPLACE_ID }] };
  });
  return { productType, patches };
}

// Empties photo positions of an existing listing, and replaces its main photo when that is one of them.
function photoRemovalPatch({ productType, mainUrl = null, clearedPositions }) {
  if (typeof productType !== "string" || !/^[A-Z][A-Z0-9_]{0,99}$/.test(productType) || !Array.isArray(clearedPositions) || (!mainUrl && !clearedPositions.length)
    || clearedPositions.some((position) => !Number.isInteger(position) || position < 1 || position > 8) || new Set(clearedPositions).size !== clearedPositions.length
    || (mainUrl !== null && !/^https:\/\//.test(mainUrl))) throw new AmazonProductionError({ statusCode: 422 });
  return { productType, patches: [
    ...(mainUrl ? [{ op: "replace", path: "/attributes/main_product_image_locator", value: [{ media_location: mainUrl, marketplace_id: US_MARKETPLACE_ID }] }] : []),
    ...clearedPositions.map((position) => ({ op: "delete", path: `/attributes/other_product_image_locator_${position}`, value: [{ marketplace_id: US_MARKETPLACE_ID }] })),
  ] };
}

// Attributes a reviewed change may touch, and the only operations it may use on each.
const WHOLE_PATCH_OPS = ["replace", "delete"];
const PATCH_OPS = new Map(Object.entries({
  ...Object.fromEntries(["item_name", "bullet_point", "product_description", "material", "color", "style", "pattern", "theme", "special_feature", "occasion_type", "target_audience_keyword", "recommended_uses_for_product", "subject_character", "generic_keyword", "manufacturer", "model_name", "part_number"].map((name) => [name, WHOLE_PATCH_OPS])),
  condition_type: ["replace"],
  list_price: WHOLE_PATCH_OPS,
  // A merge leaves the parts that are not sent as they are: sale price, business price, handling time.
  purchasable_offer: ["merge"],
  fulfillment_availability: ["merge"],
}));
// Amazon's check-only mode refuses a merge, so a check sends the whole attribute instead.
const PREVIEW_PATCH_OPS = new Map([...PATCH_OPS].map(([name, ops]) => [name, ops.map((op) => (op === "merge" ? "replace" : op))]));
function listingPatch({ productType, patches }, allowedOps = PATCH_OPS) {
  if (typeof productType !== "string" || !/^[A-Z][A-Z0-9_]{0,99}$/.test(productType) || !Array.isArray(patches) || !patches.length
    || new Set(patches.map((patch) => patch?.path)).size !== patches.length
    || patches.some((patch) => !allowedOps.get(/^\/attributes\/([a-z_]+)$/.exec(patch?.path || "")?.[1])?.includes(patch.op) || !Array.isArray(patch.value) || !patch.value.length)) throw new AmazonProductionError({ statusCode: 422 });
  return { productType, patches: patches.map(({ op, path, value }) => ({ op, path, value })) };
}

function normalizePut(payload, response, sku) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const issues = normalizedIssues(payload.issues);
  if (typeof payload.status !== "string" || !safeText(payload.status) || issues === null
    || (payload.submissionId !== undefined && !safeText(payload.submissionId))) return null;
  return {
    status: payload.status,
    sku,
    submissionId: typeof payload.submissionId === "string" ? payload.submissionId : null,
    issues,
    requestId: requestId(response, payload),
  };
}

function normalizeGet(payload, response, requestedSku) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const issues = normalizedIssues(payload.issues);
  if (issues === null || (payload.sku !== undefined && !safeText(payload.sku))) return null;
  const result = {
    status: typeof payload.status === "string" && safeText(payload.status) ? payload.status : null,
    sku: typeof payload.sku === "string" ? payload.sku : requestedSku,
    submissionId: typeof payload.submissionId === "string" && safeText(payload.submissionId) ? payload.submissionId : null,
    issues,
    requestId: requestId(response, payload),
  };
  if (Array.isArray(payload.summaries)) result.summaries = payload.summaries;
  if (payload.attributes && typeof payload.attributes === "object" && !Array.isArray(payload.attributes)) result.attributes = payload.attributes;
  return result;
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function definitionSchemaUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")
      || isIP(host) || !host.includes(".") || /(^|\.)(localhost|local|internal|test|ts\.net)$/.test(host)) return null;
    return url.toString();
  } catch { return null; }
}

function definitionAttributeNames(schema) {
  const names = schema?.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties) ? Object.keys(schema.properties) : null;
  if (!names || names.length > 2000 || names.some(name => !/^[a-z][a-z0-9_]{0,127}$/.test(name))) return null;
  return names;
}

export function createAmazonProductionClient({ env = process.env, fetchImpl = fetch, sleep = defaultSleep } = {}) {
  if (!hasAmazonProductionConfig(env) || typeof fetchImpl !== "function") throw new AmazonProductionError({ statusCode: 503 });
  let token = null;
  let tokenExpiresAt = 0;

  async function accessToken({ forceRefresh = false } = {}) {
    if (!forceRefresh && token && Date.now() < tokenExpiresAt) return token;
    let response;
    try {
      response = await fetchImpl(LWA_TOKEN_URL, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: configuredValue(env, "AMAZON_PRODUCTION_CLIENT_ID"),
          client_secret: configuredValue(env, "AMAZON_PRODUCTION_CLIENT_SECRET"),
          refresh_token: configuredValue(env, "AMAZON_PRODUCTION_REFRESH_TOKEN"),
        }),
      });
    } catch {
      throw new AmazonProductionError({ statusCode: 502 });
    }
    const payload = await boundedJson(response);
    if (!response?.ok || !payload || !safeText(payload.access_token, 8192) || !Number.isFinite(payload.expires_in)) {
      throw new AmazonProductionError({ statusCode: response?.status === 429 ? 429 : 502 });
    }
    token = payload.access_token;
    tokenExpiresAt = Date.now() + Math.max(0, payload.expires_in * 1000 - 30_000);
    return token;
  }

  async function listingsRequest({ sku, payload, method, preview = false, get = false, submission = false }) {
    assertRequest({ sku, payload, method });
    let refreshed = false;
    let rateRetry = false;
    while (true) {
      const currentToken = await accessToken({ forceRefresh: refreshed });
      let response;
      try {
        response = await fetchImpl(listingUrl(configuredValue(env, "AMAZON_PRODUCTION_SELLER_ID"), sku, { preview, get }), {
          method,
          redirect: "error",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: { "x-amz-access-token": currentToken, Accept: "application/json", ...(payload ? { "Content-Type": "application/json" } : {}) },
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        });
      } catch {
        throw new AmazonProductionError({ statusCode: 502, uncertain: submission });
      }
      if (!response || typeof response.status !== "number" || typeof response.ok !== "boolean") {
        throw new AmazonProductionError({ statusCode: 502, uncertain: submission });
      }
      if (response.status === 401 && !refreshed && !submission) {
        token = null;
        tokenExpiresAt = 0;
        refreshed = true;
        continue;
      }
      if (response.status === 429 && !rateRetry && !submission) {
        rateRetry = true;
        await sleep(retryDelay(response));
        continue;
      }
      if (get && response.status === 404) return null;
      const body = await boundedJson(response);
      if (!response.ok) {
        const codes = (Array.isArray(body?.errors) ? body.errors : []).map(error => error?.code).filter(code => typeof code === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(code)).slice(0,5);
        const reasons = [400, 413, 415, 422].includes(response.status) ? rejectionReasons(body, env).map((reason) => (/[.!?]$/.test(reason) ? reason : `${reason}.`)) : [];
        const operation = get ? 'SKU lookup' : preview ? 'validation' : 'submission';
        const uncertain = submission && response.status >= 500;
        const nextStep = uncertain ? 'Check listing status before submitting again.' : response.status === 403 || response.status === 401 ? 'Check the production app authorization and Product Listing role.' : response.status === 429 ? 'Wait briefly before trying again.' : 'Review the request and Amazon requirements before trying again.';
        throw new AmazonProductionError({ statusCode: response.status === 429 ? 429 : response.status >= 500 ? 502 : response.status, uncertain, message: `Amazon ${operation} failed (HTTP ${response.status}${codes.length ? '; '+codes.join(', ') : ''}). ${reasons.length ? `Amazon says: ${reasons.join(' ')} ` : ''}${nextStep}` });
      }
      const result = get ? normalizeGet(body, response, sku) : normalizePut(body, response, sku);
      if (!result) throw new AmazonProductionError({ statusCode: 502, uncertain: submission });
      return result;
    }
  }

  // Read-only requests for any SKU on the account, including ones this app did not create.
  async function readListings(path, params, { allowMissing = false } = {}) {
    const query = new URLSearchParams({ marketplaceIds: US_MARKETPLACE_ID, issueLocale: "en_US", includedData: READ_DATA, ...params });
    const sellerId = encodeURIComponent(configuredValue(env, "AMAZON_PRODUCTION_SELLER_ID"));
    let refreshed = false;
    let rateRetries = 0;
    while (true) {
      const currentToken = await accessToken();
      let response;
      try {
        response = await fetchImpl(`${PRODUCTION_NA_URL}${LISTINGS_PATH}/${sellerId}${path}?${query}`, {
          method: "GET", redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: { "x-amz-access-token": currentToken, Accept: "application/json" },
        });
      } catch { throw new AmazonProductionError({ message: "Unable to reach Amazon. Check the connection and try again." }); }
      if (response.status === 401 && !refreshed) {
        tokenExpiresAt = 0;
        refreshed = true;
        continue;
      }
      if (response.status === 429 && rateRetries < MAX_READ_RATE_RETRIES) {
        rateRetries += 1;
        await sleep(Math.max(retryDelay(response), 1000 * rateRetries));
        continue;
      }
      if (allowMissing && response.status === 404) return null;
      if (!response.ok) {
        const nextStep = [401, 403].includes(response.status) ? "Check the app's Amazon authorization and Product Listing role."
          : response.status === 429 ? "Amazon is limiting requests. Wait a minute and try again." : "Try again in a few minutes.";
        throw new AmazonProductionError({ statusCode: response.status === 429 ? 429 : 502, message: `Amazon could not return listings (HTTP ${response.status}). ${nextStep}` });
      }
      const body = await boundedJson(response, MAX_READ_RESPONSE_BYTES);
      if (!body) throw new AmazonProductionError({ message: "Amazon returned listing data the app could not read. Try again in a few minutes." });
      return body;
    }
  }

  // Amazon returns at most 1,000 SKUs from this search; `total` reports how many exist.
  async function searchAll() {
    const items = new Map();
    const seenTokens = new Set();
    let total = null;
    let pageToken = null;
    do {
      const body = await readListings("", { pageSize: String(READ_PAGE_SIZE), ...(pageToken ? { pageToken } : {}) });
      if (!Array.isArray(body.items)) throw new AmazonProductionError({ message: "Amazon returned listing data the app could not read. Try again in a few minutes." });
      for (const item of body.items) if (typeof item?.sku === "string" && item.sku) items.set(item.sku, item);
      if (Number.isInteger(body.numberOfResults)) total = body.numberOfResults;
      pageToken = typeof body.pagination?.nextToken === "string" && body.pagination.nextToken ? body.pagination.nextToken : null;
      if (pageToken && seenTokens.has(pageToken)) throw new AmazonProductionError({ message: "Amazon repeated a page of listings. Try again in a few minutes." });
      seenTokens.add(pageToken);
    } while (pageToken);
    return { items: [...items.values()], total: total ?? items.size };
  }

  function read({ sku }) {
    if (!isReadableSku(sku)) throw new AmazonProductionError({ statusCode: 400, message: "That Amazon SKU is not valid." });
    return readListings(`/${encodeURIComponent(sku)}`, {}, { allowMissing: true });
  }

  /** Product types whose items look like this title, best match first. */
  async function searchProductTypes({ itemName }) {
    const query = new URLSearchParams({ marketplaceIds: US_MARKETPLACE_ID, itemName, locale: "en_US", searchLocale: "en_US" });
    const currentToken = await accessToken();
    let response;
    try {
      response = await fetchImpl(`${PRODUCTION_NA_URL}/definitions/2020-09-01/productTypes?${query}`, {
        method: "GET", redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { "x-amz-access-token": currentToken, Accept: "application/json" },
      });
    } catch { throw new AmazonProductionError({ message: "Unable to reach Amazon. Check the connection and try again." }); }
    const body = await boundedJson(response);
    if (!response?.ok || !Array.isArray(body?.productTypes)) throw new AmazonProductionError({ statusCode: response?.status === 429 ? 429 : 502, message: `Amazon could not suggest product types (HTTP ${response.status}). Try again in a few minutes.` });
    return body.productTypes.filter((type) => isProductType(type?.name)).slice(0, 20).map(({ name, displayName }) => ({ name, label: safeText(displayName) || null }));
  }

  async function definitions({ productType = BADGE_HOLDER } = {}) {
    if (!isProductType(productType)) throw new AmazonProductionError({ statusCode: 400, message: "Choose an Amazon product type." });
    const query = new URLSearchParams({ marketplaceIds: US_MARKETPLACE_ID, sellerId: configuredValue(env, "AMAZON_PRODUCTION_SELLER_ID"), requirements: "LISTING_PRODUCT_ONLY", requirementsEnforced: "ENFORCED", productTypeVersion: "LATEST", locale: "en_US" });
    const currentToken = await accessToken();
    let response;
    try {
      response = await fetchImpl(`${PRODUCTION_NA_URL}/definitions/2020-09-01/productTypes/${productType}?${query}`, {
        method: "GET", redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { "x-amz-access-token": currentToken, Accept: "application/json" },
      });
    } catch { throw new AmazonProductionError(); }
    const body = await boundedJson(response);
    const schemaUrl = definitionSchemaUrl(body?.schema?.link?.resource);
    if (!response?.ok || !body || body.productType !== productType || body.requirements !== "LISTING_PRODUCT_ONLY" || !schemaUrl) throw new AmazonProductionError({ statusCode: response?.status === 429 ? 429 : 502 });
    let schemaResponse;
    try {
      schemaResponse = await fetchImpl(schemaUrl, { method: "GET", redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { Accept: "application/json" } });
    } catch { throw new AmazonProductionError(); }
    const schema = await boundedJson(schemaResponse, MAX_READ_RESPONSE_BYTES);
    const attributeNames = definitionAttributeNames(schema);
    if (!schemaResponse?.ok || !attributeNames) throw new AmazonProductionError({ statusCode: schemaResponse?.status === 429 ? 429 : 502 });
    return { productType: body.productType, requirements: body.requirements, attributeNames, schema };
  }

  return Object.freeze({
    definitions,
    searchProductTypes,
    searchAll,
    read,
    preview: ({ sku, payload }) => listingsRequest({ sku, payload, method: "PUT", preview: true }),
    submit: ({ sku, payload }) => listingsRequest({ sku, payload, method: "PUT", submission: true }),
    previewImages: ({ sku, productType, images }) => listingsRequest({ sku, payload: imagePatch({ productType, images }), method: "PATCH", preview: true }),
    submitImages: ({ sku, productType, images }) => listingsRequest({ sku, payload: imagePatch({ productType, images }), method: "PATCH", submission: true }),
    previewPhotoRemoval: ({ sku, ...removal }) => listingsRequest({ sku, payload: photoRemovalPatch(removal), method: "PATCH", preview: true }),
    submitPhotoRemoval: ({ sku, ...removal }) => listingsRequest({ sku, payload: photoRemovalPatch(removal), method: "PATCH", submission: true }),
    previewPatches: ({ sku, productType, patches }) => listingsRequest({ sku, payload: listingPatch({ productType, patches }, PREVIEW_PATCH_OPS), method: "PATCH", preview: true }),
    submitPatches: ({ sku, productType, patches }) => listingsRequest({ sku, payload: listingPatch({ productType, patches }), method: "PATCH", submission: true }),
    get: ({ sku }) => listingsRequest({ sku, method: "GET", get: true }),
  });
}

export const AMAZON_PRODUCTION_ENDPOINTS = Object.freeze({ LWA_TOKEN_URL, PRODUCTION_NA_URL, US_MARKETPLACE_ID });
