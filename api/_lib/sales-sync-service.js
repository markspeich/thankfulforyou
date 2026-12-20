import { randomUUID as uuid } from "node:crypto";
import * as connectionStore from "./etsy-connection-store.js";
import { refreshEtsyAuthorization } from "./etsy-oauth.js";
import { createEtsyClient } from "./etsy-client.js";
import {
  createShipStationV1Client,
  findAmazonStoreIds,
  readShipStationV1Config,
  ShipStationV1Error,
} from "./shipstation-v1-client.js";
import {
  normalizeEtsyReceiptForSales,
  normalizeShipStationOrderForSales,
} from "./sales-normalizer.js";
import {
  acquireSalesSyncLock,
  getSalesSyncState,
  loadProductionMethodResolver,
  releaseSalesSyncLock,
  renewSalesSyncLock,
  updateSalesSyncCursors,
  upsertSalesOrders,
} from "./sales-metrics-store.js";
import { recordBackgroundJobRun } from "./background-job-run-store.js";
import { closeFinishedOrderItems } from "./close-finished-order-items.js";
import { databaseErrorLogFields } from "./database-error-log.js";

export const SCHEDULED_SALES_SYNC_JOB_NAME = "scheduled_sales_metrics_sync";
export const DEFAULT_INCREMENTAL_LOOKBACK_DAYS = 14;
export const DEFAULT_BACKFILL_SINCE = "2026-01-01T00:00:00.000Z";

const TOKEN_REFRESH_OVERLAP_MS = 5 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 4 * 60 * 1000;
const FLUSH_BATCH_SIZE = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

const SAFE_ETSY_CODES = new Set([
  "etsy_not_connected",
  "reconnect_required",
  "reauthorize",
  "rate_limited",
  "temporary",
  "invalid_response",
]);

const SAFE_SHIPSTATION_CODES = new Set([
  "configuration",
  "invalid_response",
  "aborted",
  "temporary",
  "rate_limited",
  "request_failed",
]);

function isReauthError(error) {
  return error?.category === "reauthorize" || error?.code === "reauthorize";
}

function safeEtsyCode(error) {
  const code = error?.code || error?.category;
  return typeof code === "string" && SAFE_ETSY_CODES.has(code) ? code : "etsy_sales_sync_failed";
}

function safeAmazonCode(error) {
  const code = error?.code;
  return typeof code === "string" && SAFE_SHIPSTATION_CODES.has(code) ? code : "amazon_sales_sync_failed";
}

function formatShipStationDateParam(date) {
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

function resolveSinceDate({ mode, since, now }) {
  if (since) {
    const parsed = since instanceof Date ? since : new Date(since);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (mode === "backfill") {
    return new Date(DEFAULT_BACKFILL_SINCE);
  }
  return new Date(now.getTime() - DEFAULT_INCREMENTAL_LOOKBACK_DAYS * DAY_MS);
}

export function deriveSalesSyncStatus({ etsy, amazon, closeFinishedItems }) {
  const steps = [etsy, amazon];
  const failed = steps.filter((step) => step?.status === "failed").length;
  if (failed === steps.length) return "failed";
  const hasIssues = failed > 0
    || steps.some((step) => step?.status === "completed_with_issues")
    || closeFinishedItems?.status === "failed"
    || etsy?.reason === "reconnect_required";
  return hasIssues ? "completed_with_issues" : "completed";
}

async function syncEtsySales({
  workspaceId,
  mode,
  sinceDate,
  startedAt,
  signal,
  renewIfDue,
  resolveProductionMethod,
  dependencies = {},
  logError = console.error,
}) {
  const etsyStore = dependencies.etsyStore || connectionStore;
  const refreshAccess = dependencies.refreshEtsyAccess || refreshEtsyAuthorization;
  const createClient = dependencies.createEtsyClient || createEtsyClient;
  const upsertOrders = dependencies.upsertSalesOrders || upsertSalesOrders;

  let connection;
  try {
    connection = await etsyStore.getEtsyConnectionCredentials({ workspaceId });
  } catch (error) {
    const code = safeEtsyCode(error);
    logError("Sales sync Etsy connection lookup failed", { workspaceId, code, ...databaseErrorLogFields(error) });
    return { status: "failed", code };
  }

  if (!connection) {
    return { status: "skipped", reason: "etsy_not_connected" };
  }
  if (connection.status === "reconnect_required") {
    return { status: "skipped", reason: "reconnect_required" };
  }

  let token = connection.accessToken;
  if (Date.parse(connection.accessTokenExpiresAt) <= startedAt.getTime() + TOKEN_REFRESH_OVERLAP_MS) {
    try {
      token = (await refreshAccess({
        workspaceId,
        refreshToken: connection.refreshToken,
        now: startedAt,
      })).accessToken;
    } catch (error) {
      if (isReauthError(error)) {
        await etsyStore.markEtsyConnectionReconnectRequired?.({ workspaceId });
      }
      const code = safeEtsyCode(error);
      logError("Sales sync Etsy token refresh failed", { workspaceId, code });
      return { status: "failed", code };
    }
  }

  const client = createClient({ getAccessToken: async () => token });
  const sinceSeconds = Math.floor(sinceDate.getTime() / 1000);
  const filters = mode === "backfill"
    ? { min_created: sinceSeconds }
    : { min_last_modified: sinceSeconds };

  let receiptsScanned = 0;
  let ordersUpserted = 0;
  let itemsUpserted = 0;
  const buffer = [];

  const flush = async () => {
    if (!buffer.length) return;
    const batch = buffer.splice(0, buffer.length);
    const saved = await upsertOrders({ workspaceId, orders: batch, now: startedAt });
    ordersUpserted += saved.ordersUpserted;
    itemsUpserted += saved.itemsUpserted;
  };

  try {
    for await (const page of client.iterateReceiptPages({ shopId: connection.etsyShopId, signal, ...filters })) {
      await renewIfDue();
      for (const receipt of page.results || []) {
        receiptsScanned += 1;
        const normalized = normalizeEtsyReceiptForSales(receipt, { resolveProductionMethod });
        if (!normalized) continue;
        buffer.push(normalized);
        if (buffer.length >= FLUSH_BATCH_SIZE) {
          await flush();
        }
      }
    }
    await flush();
    return {
      status: "completed",
      receiptsScanned,
      ordersUpserted,
      itemsUpserted,
    };
  } catch (error) {
    if (isReauthError(error)) {
      try { await etsyStore.markEtsyConnectionReconnectRequired?.({ workspaceId }); } catch {}
    }
    const code = safeEtsyCode(error);
    logError("Sales sync Etsy receipts failed", {
      workspaceId,
      code,
      ...databaseErrorLogFields(error),
    });
    return { status: "failed", code, receiptsScanned, ordersUpserted, itemsUpserted };
  }
}

async function syncAmazonSales({
  workspaceId,
  mode,
  sinceDate,
  startedAt,
  signal,
  env = process.env,
  renewIfDue,
  resolveProductionMethod,
  dependencies = {},
  logError = console.error,
}) {
  const upsertOrders = dependencies.upsertSalesOrders || upsertSalesOrders;

  let client = dependencies.shipStationV1Client || null;
  if (!client) {
    let config;
    try {
      config = readShipStationV1Config(env);
    } catch (error) {
      if (error instanceof ShipStationV1Error && error.code === "configuration") {
        return { status: "skipped", reason: "shipstation_v1_not_configured" };
      }
      return { status: "failed", code: safeAmazonCode(error) };
    }
    client = createShipStationV1Client({
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
    });
  }

  let amazonStoreIds;
  try {
    const stores = await client.listActiveStores({ signal });
    amazonStoreIds = findAmazonStoreIds(stores, env);
  } catch (error) {
    const code = safeAmazonCode(error);
    logError("Sales sync ShipStation store lookup failed", {
      workspaceId,
      code,
      statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
    });
    return { status: "failed", code };
  }

  if (!amazonStoreIds.length) {
    return { status: "skipped", reason: "amazon_store_not_found" };
  }

  const sinceParam = formatShipStationDateParam(sinceDate);
  const dateFilter = mode === "backfill"
    ? { orderDateStart: sinceParam }
    : { modifyDateStart: sinceParam };

  let ordersScanned = 0;
  let ordersUpserted = 0;
  let itemsUpserted = 0;
  const buffer = [];

  const flush = async () => {
    if (!buffer.length) return;
    const batch = buffer.splice(0, buffer.length);
    const saved = await upsertOrders({ workspaceId, orders: batch, now: startedAt });
    ordersUpserted += saved.ordersUpserted;
    itemsUpserted += saved.itemsUpserted;
  };

  try {
    for (const storeId of amazonStoreIds) {
      for await (const order of client.iterateOrders({ storeId, ...dateFilter, pageSize: 500, signal })) {
        await renewIfDue();
        ordersScanned += 1;
        const normalized = normalizeShipStationOrderForSales(order, { resolveProductionMethod });
        if (!normalized) continue;
        buffer.push(normalized);
        if (buffer.length >= FLUSH_BATCH_SIZE) {
          await flush();
        }
      }
    }
    await flush();
    return {
      status: "completed",
      storeIds: amazonStoreIds,
      ordersScanned,
      ordersUpserted,
      itemsUpserted,
    };
  } catch (error) {
    const code = safeAmazonCode(error);
    logError("Sales sync Amazon ShipStation orders failed", {
      workspaceId,
      code,
      statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
      ...databaseErrorLogFields(error),
    });
    return { status: "failed", code, storeIds: amazonStoreIds, ordersScanned, ordersUpserted, itemsUpserted };
  }
}

async function runCloseFinishedItemsStep({ workspaceId, dependencies = {}, clock, logError = console.error }) {
  try {
    const close = dependencies.closeFinishedOrderItems || closeFinishedOrderItems;
    const result = await close({ workspaceId, now: clock });
    return { status: "completed", ...result };
  } catch (error) {
    logError("Sales sync could not close finished order items", {
      workspaceId,
      ...databaseErrorLogFields(error),
    });
    return { status: "failed", code: "close_finished_items_failed" };
  }
}

export async function syncSalesMetricsForWorkspace({
  workspaceId,
  mode = "incremental",
  since = null,
  signal,
  env = process.env,
  dependencies = {},
  clock = () => new Date(),
  randomUUID = uuid,
  logError = console.error,
} = {}) {
  const startedAt = clock();
  const normalizedMode = mode === "backfill" ? "backfill" : "incremental";
  const sinceDate = resolveSinceDate({ mode: normalizedMode, since, now: startedAt });
  const lockToken = randomUUID();

  const acquireLock = dependencies.acquireSalesSyncLock || acquireSalesSyncLock;
  const renewLock = dependencies.renewSalesSyncLock || renewSalesSyncLock;
  const releaseLock = dependencies.releaseSalesSyncLock || releaseSalesSyncLock;
  const updateCursors = dependencies.updateSalesSyncCursors || updateSalesSyncCursors;
  const loadResolver = dependencies.loadProductionMethodResolver || loadProductionMethodResolver;
  const recordRun = dependencies.recordBackgroundJobRun || recordBackgroundJobRun;
  const readSyncState = dependencies.getSalesSyncState || getSalesSyncState;

  const acquired = await acquireLock({ workspaceId, lockToken, now: startedAt });
  if (!acquired) {
    return {
      workspaceId,
      mode: normalizedMode,
      status: "skipped",
      reason: "sync_in_progress",
      startedAt: startedAt.toISOString(),
      finishedAt: clock().toISOString(),
      durationMs: 0,
    };
  }

  let lastRenewedAt = startedAt.getTime();
  const renewIfDue = async () => {
    const now = clock();
    if (now.getTime() - lastRenewedAt < HEARTBEAT_INTERVAL_MS) return;
    await renewLock({ workspaceId, lockToken, now });
    lastRenewedAt = now.getTime();
  };

  let etsy;
  let amazon;
  let closeFinishedItems;
  try {
    let resolveProductionMethod = () => null;
    try {
      resolveProductionMethod = await loadResolver({ workspaceId });
    } catch (error) {
      logError("Sales sync production method lookup failed", {
        workspaceId,
        ...databaseErrorLogFields(error),
      });
    }

    // If incremental mode runs before any backfill has ever completed, keep using
    // the rolling lookback window (explicit backfill runs via mode=backfill).
    try { await readSyncState({ workspaceId }); } catch {}

    etsy = await syncEtsySales({
      workspaceId,
      mode: normalizedMode,
      sinceDate,
      startedAt,
      signal,
      renewIfDue,
      resolveProductionMethod,
      dependencies,
      logError,
    });

    amazon = await syncAmazonSales({
      workspaceId,
      mode: normalizedMode,
      sinceDate,
      startedAt,
      signal,
      env,
      renewIfDue,
      resolveProductionMethod,
      dependencies,
      logError,
    });

    const cursorPatch = {};
    const finishedIso = clock().toISOString();
    if (etsy.status === "completed") cursorPatch.etsyLastSyncedAt = finishedIso;
    if (amazon.status === "completed") cursorPatch.amazonLastSyncedAt = finishedIso;
    if (normalizedMode === "backfill" && etsy.status !== "failed" && amazon.status !== "failed") {
      cursorPatch.backfillCompletedThrough = finishedIso;
    }
    if (Object.keys(cursorPatch).length) {
      try {
        await updateCursors({ workspaceId, ...cursorPatch });
      } catch (error) {
        logError("Unable to update sales_sync_state cursors", {
          workspaceId,
          ...databaseErrorLogFields(error),
        });
      }
    }

    // With the ledger current, close open app items whose order has shipped
    // or was cancelled, so the open counts match ShipStation.
    closeFinishedItems = await runCloseFinishedItemsStep({ workspaceId, dependencies, clock, logError });
  } finally {
    try {
      await releaseLock({ workspaceId, lockToken });
    } catch (error) {
      logError("Unable to release sales sync lock", {
        workspaceId,
        ...databaseErrorLogFields(error),
      });
    }
  }

  const finishedAt = clock();
  const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
  const status = deriveSalesSyncStatus({ etsy, amazon, closeFinishedItems });
  const summary = {
    mode: normalizedMode,
    since: sinceDate.toISOString(),
    etsy,
    amazon,
    closeFinishedItems,
  };

  let jobRunId = null;
  try {
    const recorded = await recordRun({
      jobName: SCHEDULED_SALES_SYNC_JOB_NAME,
      workspaceId,
      status,
      startedAt,
      finishedAt,
      durationMs,
      summary,
    });
    jobRunId = recorded?.id ?? null;
  } catch (error) {
    logError("Unable to record scheduled sales sync job run", {
      workspaceId,
      jobName: SCHEDULED_SALES_SYNC_JOB_NAME,
      ...databaseErrorLogFields(error),
    });
  }

  return {
    workspaceId,
    jobRunId,
    status,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs,
    ...summary,
  };
}
