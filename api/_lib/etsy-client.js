const BASE_URL = "https://openapi.etsy.com/v3/application";
const TIMEOUT_MS = 15000;
const UPLOAD_TIMEOUT_MS = 45000;
const MAX_RETRY_AFTER_MS = 30000;
const MAX_RECEIPT_PAGES = 1000;

export class EtsyApiError extends Error {
  // `detail` is for server logs only: which response was rejected and why.
  constructor(code, detail = null) { super("Unable to retrieve Etsy orders."); this.name = "EtsyApiError"; this.code = code; this.category = code; this.detail = detail; }
}
/** A change Etsy did not take, or may not have taken (`uncertain`). `reason` is Etsy's own explanation, for the operator. */
export class EtsyWriteError extends EtsyApiError {
  constructor(code, { uncertain = false, reason = "", detail = null } = {}) { super(code, detail); this.name = "EtsyWriteError"; this.message = "Unable to change the Etsy listing."; this.uncertain = uncertain; this.reason = reason; }
}
async function readRejection(response) {
  try { return String((await response.json())?.error ?? "").replace(/[^\x20-\x7E]/g, " ").trim(); } catch { return ""; /* Etsy sent no readable error. */ }
}
async function rejectedResponseDetail(response) {
  const message = await readRejection(response);
  return `HTTP ${response.status}${message ? `: ${message.slice(0, 200)}` : ""}`;
}
function retryDelay(value, now) { if (typeof value !== "string" || !value.trim()) return 0; const seconds = Number(value); if (Number.isFinite(seconds)) return Math.min(Math.max(seconds * 1000, 0), MAX_RETRY_AFTER_MS); const date = Date.parse(value); return Number.isFinite(date) ? Math.min(Math.max(date - now(), 0), MAX_RETRY_AFTER_MS) : 0; }
function apiKey(env) { const key = env.ETSY_API_KEY_KEYSTRING, secret = env.ETSY_API_SHARED_SECRET; if (!key || !secret) throw new EtsyApiError("invalid_response"); return `${key}:${secret}`; }
function assertObject(value) { if (!value || typeof value !== "object" || Array.isArray(value)) throw new EtsyApiError("invalid_response"); return value; }
function usableId(value) { return (typeof value === "string" || typeof value === "number") && String(value).trim() !== ""; }
function optionalType(object, key, type) { return object[key] == null || typeof object[key] === type; }
function assertReceipt(value) { assertObject(value); if (!usableId(value.receipt_id) || !["is_paid", "is_shipped", "is_gift"].every((key) => optionalType(value, key, "boolean")) || !optionalType(value, "status", "string")) throw new EtsyApiError("invalid_response"); return value; }
function assertTransaction(value) { assertObject(value); if (!usableId(value.transaction_id) || !usableId(value.listing_id) || !usableId(value.quantity) || !Array.isArray(value.variations) || value.variations.some((item) => !item || typeof item !== "object" || Array.isArray(item))) throw new EtsyApiError("invalid_response"); return value; }
function assertListing(value) { assertObject(value); if (!usableId(value.listing_id) || typeof value.title !== "string") throw new EtsyApiError("invalid_response"); return value; }
function assertInventory(value) { assertObject(value); if (!Array.isArray(value.products)) throw new EtsyApiError("invalid_response"); return value; }
function assertImage(value) { assertObject(value); if (!["url_75x75", "url_170x135", "url_570xN", "url_fullxfull"].some((key) => typeof value[key] === "string" && value[key].trim())) throw new EtsyApiError("invalid_response"); return value; }

function combinedSignal(callerSignal, timeoutSignal) {
  if (!callerSignal) return { signal: timeoutSignal, cleanup() {} };
  const controller = new AbortController();
  const abort = () => controller.abort();
  for (const signal of [callerSignal, timeoutSignal]) { if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true }); }
  return { signal: controller.signal, cleanup() { callerSignal.removeEventListener("abort", abort); timeoutSignal.removeEventListener("abort", abort); } };
}

function defaultSleep(ms, signal) { return new Promise((resolve, reject) => { const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); }; const abort = () => { finish(); reject(new EtsyApiError("temporary")); }; const timer = setTimeout(() => { finish(); resolve(); }, ms); signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort(); }); }

export function createEtsyClient({ fetchImpl = fetch, getAccessToken, sleep = defaultSleep, env = process.env, baseUrl = BASE_URL, createTimeoutSignal = () => AbortSignal.timeout(TIMEOUT_MS), now = () => Date.now(), maxReceiptPages = MAX_RECEIPT_PAGES } = {}) {
  if (typeof getAccessToken !== "function") throw new TypeError("getAccessToken is required");
  async function wait(ms, signal) {
    if (signal?.aborted) throw new EtsyApiError("temporary");
    let onAbort;
    const aborted = new Promise((_, reject) => { onAbort = () => reject(new EtsyApiError("temporary")); signal?.addEventListener("abort", onAbort, { once: true }); });
    try { await Promise.race([Promise.resolve(signal ? sleep(ms, signal) : sleep(ms)), aborted]); } finally { signal?.removeEventListener("abort", onAbort); }
    if (signal?.aborted) throw new EtsyApiError("temporary");
  }
  async function request(path, validate, callerSignal, attempt = 0) {
    if (callerSignal?.aborted) throw new EtsyApiError("temporary");
    const combined = combinedSignal(callerSignal, createTimeoutSignal(TIMEOUT_MS));
    try {
      let response;
      try {
        const token = await getAccessToken();
        if (callerSignal?.aborted) throw new EtsyApiError("temporary");
        response = await fetchImpl(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}`, "x-api-key": apiKey(env), Accept: "application/json" }, signal: combined.signal });
      } catch {
        if (!callerSignal?.aborted && !combined.signal.aborted && attempt === 0) {
          combined.cleanup();
          return request(path, validate, callerSignal, 1);
        }
        throw new EtsyApiError("temporary");
      }
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) throw new EtsyApiError("reauthorize");
        if (response.status === 429) { if (attempt === 0) { combined.cleanup(); await wait(retryDelay(response.headers?.get?.("retry-after"), now), callerSignal); return request(path, validate, callerSignal, 1); } throw new EtsyApiError("rate_limited"); }
        if (response.status >= 500 && attempt === 0) { combined.cleanup(); await wait(0, callerSignal); return request(path, validate, callerSignal, 1); }
        throw new EtsyApiError(response.status >= 500 ? "temporary" : "invalid_response", await rejectedResponseDetail(response));
      }
      let payload;
      try { payload = await response.json(); } catch { throw new EtsyApiError(combined.signal.aborted ? "temporary" : "invalid_response", `HTTP ${response.status}: body was not JSON`); }
      if (combined.signal.aborted) throw new EtsyApiError("temporary");
      try { return validate(payload); } catch (error) { if (error instanceof EtsyApiError) throw error; throw new EtsyApiError("invalid_response"); }
    } finally {
      combined.cleanup();
    }
  }
  // A change is sent once. When the answer is lost, Etsy may still have made it, so it is never repeated here.
  async function send(method, path, { type, body, timeoutMs = TIMEOUT_MS }, validate) {
    const token = await getAccessToken().catch(() => { throw new EtsyWriteError("reauthorize"); });
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "x-api-key": apiKey(env), Accept: "application/json", ...(type ? { "Content-Type": type } : {}) }, body, signal: createTimeoutSignal(timeoutMs) });
    } catch { throw new EtsyWriteError("temporary", { uncertain: true }); }
    if (!response.ok) {
      const reason = (await readRejection(response)).slice(0, 500);
      const code = [401, 403].includes(response.status) ? "reauthorize" : response.status === 429 ? "rate_limited" : response.status >= 500 ? "temporary" : "refused";
      throw new EtsyWriteError(code, { uncertain: response.status >= 500, reason, detail: `HTTP ${response.status}` });
    }
    try { return validate(await response.json()); } catch { throw new EtsyWriteError("invalid_response", { uncertain: true }); }
  }
  const sendForm = (method, path, values, validate) => send(method, path, { type: "application/x-www-form-urlencoded; charset=utf-8", body: new URLSearchParams(values).toString() }, validate);
  const sendJson = (method, path, value, validate) => send(method, path, { type: "application/json", body: JSON.stringify(value) }, validate);
  // The form sets its own content type, with the boundary between its parts.
  const sendFile = (method, path, body, validate) => send(method, path, { type: null, body, timeoutMs: UPLOAD_TIMEOUT_MS }, validate);
  async function* iterateReceiptPages({ shopId, signal, ...filters }) {
    const pageSignatures = new Set(); let offset = 0;
    for (let pageNumber = 0; pageNumber < maxReceiptPages; pageNumber += 1) {
      const query = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value != null)), limit: "100", offset: String(offset) });
      const page = await request(`/shops/${encodeURIComponent(shopId)}/receipts?${query}`, (payload) => { assertObject(payload); if (!Array.isArray(payload.results)) throw new EtsyApiError("invalid_response"); payload.results.forEach(assertReceipt); return payload; }, signal);
      const signature = page.results.map((receipt) => String(receipt.receipt_id)).join("|");
      if (page.results.length === 100 && pageSignatures.has(signature)) throw new EtsyApiError("invalid_response");
      pageSignatures.add(signature);
      yield page; offset += page.results.length;
      if (page.results.length < 100 || (Number.isFinite(Number(page.count)) && offset >= Number(page.count))) return;
    }
    throw new EtsyApiError("invalid_response");
  }
  const listReceiptTransactions = ({ shopId, receiptId, signal }) => request(`/shops/${encodeURIComponent(shopId)}/receipts/${encodeURIComponent(receiptId)}/transactions`, (payload) => { assertObject(payload); if (!Array.isArray(payload.results)) throw new EtsyApiError("invalid_response"); payload.results.forEach(assertTransaction); return payload.results; }, signal);
  async function listReceipts({ maxResults, maxReceipts, ...params }) {
    const configuredLimit = maxResults ?? maxReceipts;
    const resultLimit = configuredLimit == null ? Number.POSITIVE_INFINITY : Number(configuredLimit);
    if (!(resultLimit === Number.POSITIVE_INFINITY || (Number.isInteger(resultLimit) && resultLimit >= 0))) throw new EtsyApiError("invalid_response");
    const results = [];
    for await (const page of iterateReceiptPages(params)) {
      if (page.results.length > resultLimit - results.length) throw new EtsyApiError("import_too_large");
      results.push(...page.results);
      if (results.length >= resultLimit) {
        const count = Number(page.count);
        if (page.results.length < 100 || (Number.isFinite(count) && results.length >= count)) return results;
        throw new EtsyApiError("import_too_large");
      }
    }
    return results;
  }
  const getListing = ({ listingId, signal }) => request(`/listings/${encodeURIComponent(listingId)}`, assertListing, signal);
  /** Changes only the given values. Lists go as comma-separated text, which no tag can contain. */
  const updateListing = ({ shopId, listingId, values }) => sendForm("PATCH", `/shops/${encodeURIComponent(shopId)}/listings/${encodeURIComponent(listingId)}`, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, Array.isArray(value) ? value.join(",") : value])), assertListing);
  const getListingImages = ({ listingId, signal }) => request(`/listings/${encodeURIComponent(listingId)}/images`, (payload) => { assertObject(payload); if (!Array.isArray(payload.results)) throw new EtsyApiError("invalid_response"); payload.results.forEach(assertImage); return payload.results; }, signal);
  /** Adds a new photo (`file`), or puts back or updates one Etsy already has (`imageId`). */
  const uploadListingImage = ({ shopId, listingId, rank, alt = "", file = null, imageId = null }) => {
    const form = new FormData();
    if (file) form.set("image", new Blob([file.bytes], { type: file.mimeType }), `photo.${file.extension}`);
    else form.set("listing_image_id", String(imageId));
    form.set("rank", String(rank));
    form.set("alt_text", alt);
    return sendFile("POST", `/shops/${encodeURIComponent(shopId)}/listings/${encodeURIComponent(listingId)}/images`, form, (payload) => { assertObject(payload); if (!usableId(payload.listing_image_id)) throw new EtsyApiError("invalid_response"); return payload; });
  };
  const linkResults = (payload) => { assertObject(payload); if (!Array.isArray(payload.results)) throw new EtsyApiError("invalid_response"); return payload.results; };
  /** Which photo is shown for which option. Saving replaces all of these links. */
  const getVariationImages = ({ shopId, listingId, signal }) => request(`/shops/${encodeURIComponent(shopId)}/listings/${encodeURIComponent(listingId)}/variation-images`, linkResults, signal);
  const updateVariationImages = ({ shopId, listingId, links }) => sendJson("POST", `/shops/${encodeURIComponent(shopId)}/listings/${encodeURIComponent(listingId)}/variation-images`, { variation_images: links }, linkResults);
  /** Every combination of a listing's options, each with its values and SKU. */
  const getListingInventory = async ({ listingId, signal }) => (await getInventoryRecord({ listingId, signal })).products.filter((product) => product && typeof product === "object" && !product.is_deleted);
  /** The same, as Etsy sends it, with which options set the price, quantity and SKU. */
  const getInventoryRecord = ({ listingId, signal }) => request(`/listings/${encodeURIComponent(listingId)}/inventory`, assertInventory, signal);
  /** Replaces every option, price, quantity and SKU of a listing. `inventory` has to be complete. */
  const updateInventory = ({ listingId, inventory, variations = 0 }) => sendJson("PUT", `/listings/${encodeURIComponent(listingId)}/inventory${variations > 2 ? "?max_variations_supported=3" : ""}`, inventory, assertInventory);
  // One incomplete listing must not hide the rest of the shop, so unusable entries are skipped.
  const listingResults = (payload) => {
    if (!payload || !Array.isArray(payload.results)) throw new EtsyApiError("invalid_response", "HTTP 200: no results list");
    return { count: Number(payload.count), received: payload.results.length, listings: payload.results.filter((listing) => usableId(listing?.listing_id)) };
  };
  // The owner endpoint needs the listings_r scope and includes SKUs. Without it, Etsy's public
  // endpoint shares only the first 100 listings and refuses any later page. Other states than
  // `active` exist only on the owner endpoint.
  async function listShopListings({ shopId, ownerAccess = false, state = "active", signal, maxPages = 100 }) {
    const listings = new Map();
    let total = null;
    let offset = 0;
    for (let page = 0; page < maxPages; page += 1) {
      const query = new URLSearchParams({ ...(ownerAccess ? { state } : {}), limit: "100", offset: String(offset) });
      let result;
      try {
        result = await request(`/shops/${encodeURIComponent(shopId)}/listings${ownerAccess ? "" : "/active"}?${query}`, listingResults, signal);
      } catch (error) {
        if (error instanceof EtsyApiError) error.detail = `${state} listings at offset ${offset}, ${error.detail || error.code}`;
        // Etsy refused a later page. Return what it did share; the caller reports the shortfall.
        if (offset > 0 && error?.code === "invalid_response") {
          console.warn("Etsy listings incomplete", error.detail);
          return { listings: [...listings.values()], total };
        }
        throw error;
      }
      result.listings.forEach((listing) => listings.set(String(listing.listing_id), listing));
      offset += result.received;
      if (Number.isFinite(result.count)) total = result.count;
      if (!result.received || (total == null ? result.received < 100 : offset >= total)) return { listings: [...listings.values()], total: total ?? listings.size };
    }
    throw new EtsyApiError("invalid_response", `${state} listings never ended`);
  }
  const listActiveListings = ({ shopId, ownerAccess, signal, maxPages }) => listShopListings({ shopId, ownerAccess, signal, maxPages });
  const listEndedListings = ({ shopId, state, signal }) => listShopListings({ shopId, ownerAccess: true, state, signal });
  const getListingsWithImages = async ({ listingIds, signal }) => (await request(`/listings/batch?${new URLSearchParams({ listing_ids: listingIds.join(","), includes: "Images" })}`, listingResults, signal)).listings;
  /** Photos and personalization questions of up to 100 listings. */
  const getListingDetails = async ({ listingIds, signal }) => (await request(`/listings/batch?${new URLSearchParams({ listing_ids: listingIds.join(","), includes: "Images,Personalization" })}`, listingResults, signal)).listings;
  /** Up to 100 listings, each with its `inventory`. Etsy answers 404 when it doesn't have one of them any more. */
  const getListingInventories = async ({ listingIds, signal }) => (await request(`/listings/batch/inventory?${new URLSearchParams({ listing_ids: listingIds.join(",") })}`, listingResults, signal)).listings;
  return Object.freeze({ iterateReceiptPages, listReceipts, listReceiptTransactions, getListing, updateListing, getListingImages, uploadListingImage, getVariationImages, updateVariationImages, getListingInventory, getInventoryRecord, updateInventory, listActiveListings, listEndedListings, getListingsWithImages, getListingDetails, getListingInventories });
}