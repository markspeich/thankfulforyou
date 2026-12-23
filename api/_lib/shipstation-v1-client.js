const BASE_URL = "https://ssapi.shipstation.com";
const TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;
const MAX_RETRY_AFTER_MS = 15_000;
const RETRY_BACKOFF_MS = 250;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_MAX_WAIT_MS = 45_000;
const DEFAULT_FALLBACK_WAIT_MS = 10_000;

const IN_PROGRESS_STATUS_PATTERN = /\b(?:updating|waiting|getting|loading|refreshing|pending|in[_\s-]?progress|queued|started|running)\b/i;

const ERROR_STATUS_PATTERN = /\b(?:error|failed|failure)\b/i;

export class ShipStationV1Error extends Error {
  constructor(code, { statusCode = null, retryable = false } = {}) {
    super("Unable to refresh ShipStation stores.");
    this.name = "ShipStationV1Error";
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

export function readShipStationV1Config(env = process.env) {
  const apiKey = typeof env?.SHIPSTATION_V1_API_KEY === "string" ? env.SHIPSTATION_V1_API_KEY.trim() : "";
  const apiSecret = typeof env?.SHIPSTATION_V1_API_SECRET === "string" ? env.SHIPSTATION_V1_API_SECRET.trim() : "";
  if (!apiKey || !apiSecret) {
    throw new ShipStationV1Error("configuration");
  }

  const rawStoreIds = typeof env?.SHIPSTATION_V1_STORE_IDS === "string" ? env.SHIPSTATION_V1_STORE_IDS.trim() : "";
  const storeIds = rawStoreIds
    ? [...new Set(rawStoreIds.split(",").map((part) => part.trim()).filter(Boolean))]
    : [];

  for (const storeId of storeIds) {
    if (!/^\d+$/.test(storeId)) {
      throw new ShipStationV1Error("configuration");
    }
  }

  return { apiKey, apiSecret, storeIds };
}

function combineSignals(callerSignal, timeoutSignal) {
  if (!callerSignal) return { signal: timeoutSignal, cleanup() {} };
  const controller = new AbortController();
  const abort = () => controller.abort();
  for (const signal of [callerSignal, timeoutSignal]) {
    if (signal?.aborted) abort();
    else signal?.addEventListener?.("abort", abort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup() {
      callerSignal.removeEventListener?.("abort", abort);
      timeoutSignal.removeEventListener?.("abort", abort);
    },
  };
}

function defaultSleep(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", abort);
    };
    const abort = () => {
      finish();
      reject(new ShipStationV1Error("aborted"));
    };
    const timer = setTimeout(() => {
      finish();
      resolve();
    }, milliseconds);
    signal?.addEventListener?.("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}

function retryAfterMilliseconds(headers, now) {
  const reset = headers?.get?.("x-rate-limit-reset") ?? headers?.get?.("retry-after");
  if (typeof reset !== "string" || !reset.trim()) return 1_000;
  const seconds = Number(reset);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(reset) - now();
  if (!Number.isFinite(delay)) return 1_000;
  return Math.min(Math.max(Math.round(delay), 0), MAX_RETRY_AFTER_MS);
}

function normalizeRefreshStatus(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isRefreshStatusInProgress(status, refreshStatusId = null) {
  const normalized = normalizeRefreshStatus(status);
  if (normalized) {
    return IN_PROGRESS_STATUS_PATTERN.test(normalized);
  }
  return refreshStatusId === 2;
}

export function isRefreshStatusError(status, refreshStatusId = null) {
  const normalized = normalizeRefreshStatus(status);
  if (normalized) {
    return ERROR_STATUS_PATTERN.test(normalized);
  }
  return refreshStatusId === 4;
}

export function createShipStationV1Client({
  apiKey,
  apiSecret,
  fetchImpl = fetch,
  sleep = defaultSleep,
  createTimeoutSignal = () => AbortSignal.timeout(TIMEOUT_MS),
  now = () => Date.now(),
} = {}) {
  if (typeof apiKey !== "string" || !apiKey.trim() || typeof apiSecret !== "string" || !apiSecret.trim()) {
    throw new ShipStationV1Error("configuration");
  }

  const authHeader = `Basic ${Buffer.from(`${apiKey.trim()}:${apiSecret.trim()}`, "utf8").toString("base64")}`;

  async function wait(milliseconds, signal) {
    if (signal?.aborted) throw new ShipStationV1Error("aborted");
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(new ShipStationV1Error("aborted"));
      signal?.addEventListener?.("abort", onAbort, { once: true });
    });
    try {
      await Promise.race([Promise.resolve(sleep(milliseconds, signal)), aborted]);
    } catch (error) {
      if (error instanceof ShipStationV1Error) throw error;
      throw new ShipStationV1Error("temporary", { retryable: true });
    } finally {
      signal?.removeEventListener?.("abort", onAbort);
    }
    if (signal?.aborted) throw new ShipStationV1Error("aborted");
  }

  async function request({ path, method = "GET", signal }) {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (signal?.aborted) throw new ShipStationV1Error("aborted");
      const combined = combineSignals(signal, createTimeoutSignal(TIMEOUT_MS));
      let response;
      try {
        response = await fetchImpl(`${BASE_URL}${path}`, {
          method,
          headers: {
            Authorization: authHeader,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          signal: combined.signal,
        });
      } catch {
        const wasAborted = signal?.aborted || combined.signal?.aborted;
        combined.cleanup();
        if (wasAborted) {
          throw new ShipStationV1Error(signal?.aborted ? "aborted" : "temporary", { retryable: !signal?.aborted });
        }
        if (attempt < MAX_ATTEMPTS - 1) {
          await wait(RETRY_BACKOFF_MS * (2 ** attempt), signal);
          continue;
        }
        throw new ShipStationV1Error("temporary", { retryable: true });
      }

      if (response.ok) {
        try {
          const payload = await response.json();
          combined.cleanup();
          return payload;
        } catch {
          combined.cleanup();
          throw new ShipStationV1Error("invalid_response");
        }
      }

      const statusCode = Number.isInteger(response?.status) ? response.status : null;
      const retryable = statusCode === 429 || (statusCode >= 500 && statusCode <= 599);
      if (!retryable || attempt === MAX_ATTEMPTS - 1) {
        combined.cleanup();
        throw new ShipStationV1Error(
          retryable ? (statusCode === 429 ? "rate_limited" : "temporary") : "request_failed",
          { statusCode, retryable },
        );
      }

      const delay = statusCode === 429
        ? retryAfterMilliseconds(response.headers, now)
        : RETRY_BACKOFF_MS * (2 ** attempt);
      combined.cleanup();
      await wait(delay, signal);
    }

    throw new ShipStationV1Error("temporary", { retryable: true });
  }

  async function listActiveStores({ signal } = {}) {
    const payload = await request({ path: "/stores?showInactive=false", method: "GET", signal });
    if (!Array.isArray(payload)) throw new ShipStationV1Error("invalid_response");
    return payload
      .filter((store) => store && typeof store === "object" && store.storeId != null && store.active !== false)
      .map((store) => ({
        storeId: String(store.storeId),
        storeName: typeof store.storeName === "string" ? store.storeName : null,
        marketplaceName: typeof store.marketplaceName === "string" ? store.marketplaceName : null,
        autoRefresh: store.autoRefresh === true,
      }));
  }

  async function* iterateOrders({
    storeId = null,
    orderDateStart = null,
    orderDateEnd = null,
    modifyDateStart = null,
    modifyDateEnd = null,
    orderStatus = null,
    pageSize = 500,
    maxPages = 500,
    signal,
  } = {}) {
    const normalizedPageSize = Math.min(Math.max(Math.trunc(Number(pageSize) || 500), 1), 500);
    for (let page = 1; page <= maxPages; page += 1) {
      const params = new URLSearchParams({
        pageSize: String(normalizedPageSize),
        page: String(page),
      });
      if (storeId != null && String(storeId).trim()) params.set("storeId", String(storeId).trim());
      if (typeof orderDateStart === "string" && orderDateStart.trim()) params.set("orderDateStart", orderDateStart.trim());
      if (typeof orderDateEnd === "string" && orderDateEnd.trim()) params.set("orderDateEnd", orderDateEnd.trim());
      if (typeof modifyDateStart === "string" && modifyDateStart.trim()) params.set("modifyDateStart", modifyDateStart.trim());
      if (typeof modifyDateEnd === "string" && modifyDateEnd.trim()) params.set("modifyDateEnd", modifyDateEnd.trim());
      if (typeof orderStatus === "string" && orderStatus.trim()) params.set("orderStatus", orderStatus.trim());

      const payload = await request({
        path: `/orders?${params.toString()}`,
        method: "GET",
        signal,
      });
      if (!payload || typeof payload !== "object" || !Array.isArray(payload.orders)) {
        throw new ShipStationV1Error("invalid_response");
      }
      for (const order of payload.orders) {
        if (order && typeof order === "object") yield order;
      }
      const totalPages = Number(payload.pages);
      if (!payload.orders.length || (Number.isInteger(totalPages) && page >= totalPages) || payload.orders.length < normalizedPageSize) {
        return;
      }
    }
  }

  // Active products only. ShipStation returns no store, image, or listing information here.
  async function listProducts({ pageSize = 500, maxPages = 100, signal } = {}) {
    const products = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const params = new URLSearchParams({ showInactive: "false", pageSize: String(pageSize), page: String(page) });
      const payload = await request({ path: `/products?${params.toString()}`, method: "GET", signal });
      if (!payload || typeof payload !== "object" || !Array.isArray(payload.products)) {
        throw new ShipStationV1Error("invalid_response");
      }
      for (const product of payload.products) {
        if (!product || typeof product !== "object" || product.productId == null || product.active === false) continue;
        products.push({
          productId: String(product.productId),
          sku: typeof product.sku === "string" ? product.sku.trim() : "",
          name: typeof product.name === "string" ? product.name.trim() : "",
        });
      }
      const totalPages = Number(payload.pages);
      if (!payload.products.length || (Number.isInteger(totalPages) ? page >= totalPages : payload.products.length < pageSize)) {
        return products;
      }
    }
    throw new ShipStationV1Error("invalid_response");
  }

  async function refreshStore({ storeId = null, refreshDate = null, signal } = {}) {
    const params = new URLSearchParams();
    if (storeId != null && String(storeId).trim()) {
      params.set("storeId", String(storeId).trim());
    }
    if (typeof refreshDate === "string" && refreshDate.trim()) {
      params.set("refreshDate", refreshDate.trim());
    }
    const query = params.toString();
    const payload = await request({
      path: `/stores/refreshstore${query ? `?${query}` : ""}`,
      method: "POST",
      signal,
    });
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new ShipStationV1Error("invalid_response");
    }
    const success = payload.success === true || String(payload.success).toLowerCase() === "true";
    if (!success) {
      throw new ShipStationV1Error("refresh_rejected");
    }
    return {
      success: true,
      message: typeof payload.message === "string" ? payload.message : null,
    };
  }

  async function getRefreshStatus({ storeId, signal } = {}) {
    if (storeId == null || !String(storeId).trim()) {
      throw new ShipStationV1Error("invalid_response");
    }
    const payload = await request({
      path: `/stores/getrefreshstatus?storeId=${encodeURIComponent(String(storeId).trim())}`,
      method: "GET",
      signal,
    });
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new ShipStationV1Error("invalid_response");
    }
    return {
      storeId: String(payload.storeId ?? storeId),
      refreshStatusId: Number.isInteger(payload.refreshStatusId) ? payload.refreshStatusId : null,
      refreshStatus: typeof payload.refreshStatus === "string" ? payload.refreshStatus : null,
      lastRefreshAttempt: typeof payload.lastRefreshAttempt === "string" ? payload.lastRefreshAttempt : null,
      refreshDate: typeof payload.refreshDate === "string" ? payload.refreshDate : null,
    };
  }

  return Object.freeze({
    listActiveStores,
    iterateOrders,
    listProducts,
    refreshStore,
    getRefreshStatus,
    wait,
  });
}

export function findAmazonStoreIds(stores = [], env = process.env) {
  const explicitRaw = typeof env?.SHIPSTATION_V1_AMAZON_STORE_IDS === "string"
    ? env.SHIPSTATION_V1_AMAZON_STORE_IDS.trim()
    : "";
  if (explicitRaw) {
    const ids = [...new Set(explicitRaw.split(",").map((part) => part.trim()).filter(Boolean))];
    if (ids.some((id) => !/^\d+$/.test(id))) {
      throw new ShipStationV1Error("configuration");
    }
    return ids;
  }

  return (Array.isArray(stores) ? stores : [])
    .filter((store) => /amazon/i.test(`${store?.marketplaceName || ""} ${store?.storeName || ""}`))
    .map((store) => String(store.storeId))
    .filter(Boolean);
}

export async function triggerShipStationStoreRefresh({
  env = process.env,
  client = null,
  signal,
  now = () => Date.now(),
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  maxWaitMs = DEFAULT_MAX_WAIT_MS,
  fallbackWaitMs = DEFAULT_FALLBACK_WAIT_MS,
} = {}) {
  let config = null;
  let activeClient = client;
  if (!activeClient) {
    config = readShipStationV1Config(env);
    activeClient = createShipStationV1Client({
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      now,
    });
  } else {
    const rawStoreIds = typeof env?.SHIPSTATION_V1_STORE_IDS === "string" ? env.SHIPSTATION_V1_STORE_IDS.trim() : "";
    config = {
      storeIds: rawStoreIds
        ? [...new Set(rawStoreIds.split(",").map((part) => part.trim()).filter(Boolean))]
        : [],
    };
  }

  const triggeredAt = now();
  let polledStoreIds = [...config.storeIds];

  if (polledStoreIds.length) {
    for (const storeId of polledStoreIds) {
      await activeClient.refreshStore({ storeId, signal });
    }
  } else {
    await activeClient.refreshStore({ signal });
    try {
      const stores = await activeClient.listActiveStores({ signal });
      polledStoreIds = stores.map((store) => store.storeId);
    } catch {
      polledStoreIds = [];
    }
  }

  async function waitForSettlement() {
    if (!polledStoreIds.length) {
      const elapsed = now() - triggeredAt;
      const remaining = Math.max(0, fallbackWaitMs - elapsed);
      if (remaining > 0) {
        await activeClient.wait(remaining, signal);
      }
      return {
        status: "completed",
        refreshedAllStores: true,
        storeStatuses: [],
        waitedMs: Math.max(0, now() - triggeredAt),
      };
    }

    const latestByStore = new Map();
    const deadline = triggeredAt + maxWaitMs;

    for (;;) {
      for (const storeId of polledStoreIds) {
        const previous = latestByStore.get(storeId);
        if (previous && !isRefreshStatusInProgress(previous.refreshStatus, previous.refreshStatusId)) continue;
        try {
          const status = await activeClient.getRefreshStatus({ storeId, signal });
          latestByStore.set(storeId, status);
        } catch (error) {
          if (error instanceof ShipStationV1Error && error.code === "aborted") throw error;
          latestByStore.set(storeId, { storeId, refreshStatusId: null, refreshStatus: "unknown" });
        }
      }

      const pending = polledStoreIds.filter((storeId) => {
        const entry = latestByStore.get(storeId);
        return isRefreshStatusInProgress(entry?.refreshStatus, entry?.refreshStatusId);
      });
      if (!pending.length) {
        break;
      }

      const remaining = deadline - now();
      if (remaining <= 0) {
        break;
      }
      await activeClient.wait(Math.min(pollIntervalMs, remaining), signal);
    }

    const storeStatuses = polledStoreIds.map((storeId) => ({
      storeId,
      refreshStatus: latestByStore.get(storeId)?.refreshStatus ?? "unknown",
    }));
    const hasError = polledStoreIds.some((storeId) => {
      const entry = latestByStore.get(storeId);
      return isRefreshStatusError(entry?.refreshStatus, entry?.refreshStatusId);
    });
    const timedOut = polledStoreIds.some((storeId) => {
      const entry = latestByStore.get(storeId);
      return isRefreshStatusInProgress(entry?.refreshStatus, entry?.refreshStatusId);
    });

    return {
      status: hasError ? "completed_with_issues" : "completed",
      refreshedAllStores: config.storeIds.length === 0,
      storeStatuses,
      ...(timedOut ? { timedOut: true } : {}),
      waitedMs: Math.max(0, now() - triggeredAt),
    };
  }

  return {
    storeIds: polledStoreIds,
    refreshedAllStores: config.storeIds.length === 0,
    waitForSettlement,
  };
}
