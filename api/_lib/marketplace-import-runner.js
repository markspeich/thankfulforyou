import { randomUUID as uuid } from "node:crypto";
import { waitUntil as vercelWaitUntil } from "@vercel/functions";
import * as connectionStore from "./etsy-connection-store.js";
import { refreshEtsyAuthorization } from "./etsy-oauth.js";
import { createEtsyClient } from "./etsy-client.js";
import { normalizeEtsyTransaction } from "./etsy-import-normalizer.js";
import { importWorkspaceOrderItems } from "./orders-store.js";
import { appendEtsyImportAttempt } from "./etsy-import-attempt-store.js";
import { createEtsyImportService, EtsyImportError } from "./etsy-import-service.js";
import * as amazonImportStore from "./amazon-import-store.js";
import { createShipStationClient, ShipStationError } from "./shipstation-client.js";
import { fetchAmazonCustomizationJson } from "./amazon-customization-archive.js";
import { saveAmazonCustomizationPreview } from "./amazon-customization-preview-store.js";
import { appendAmazonNoteBlocks, normalizeShipStationItem } from "./amazon-customization-normalizer.js";
import { AmazonImportError, createAmazonImportService } from "./amazon-import-service.js";
import { createAmazonImportDiagnostics } from "./amazon-import-diagnostics.js";
import { createAmazonItemEnricher } from "./amazon-import-enrichment.js";
import {
  ShipStationV1Error,
  triggerShipStationStoreRefresh,
} from "./shipstation-v1-client.js";
import { loadPresetSnapshot } from "./preset-store.js";
import { listWorkspaceFonts } from "./font-store.js";
import { listWorkspaceFontAliases } from "./font-alias-store.js";
import { refreshOrderProductionTags } from "./production-tags.js";
import { applyGlueNeededShipStationTags } from "./glue-needed-tags.js";
import { recordBackgroundJobRun } from "./background-job-run-store.js";
import { createAmazonAlertService } from "./amazon-alerts.js";
import { databaseErrorLogFields } from "./database-error-log.js";

export const SCHEDULED_ORDER_IMPORT_JOB_NAME = "scheduled_order_import";

const SAFE_ETSY_ERROR_CODES = new Set([
  "etsy_not_connected",
  "reconnect_required",
  "import_in_progress",
  "import_lock_lost",
  "import_too_large",
  "reauthorize",
  "rate_limited",
  "temporary",
  "invalid_response",
]);

const SAFE_AMAZON_ERROR_CODES = new Set([
  "import_in_progress",
  "import_lock_lost",
  "import_not_active",
  "import_already_started",
  "configuration",
  "invalid_response",
  "aborted",
  "temporary",
  "rate_limited",
  "request_failed",
  "amazon_import_store_error",
]);

function normalizeCount(value) {
  return Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0;
}

function lookupPresetIdForListingId(presetRecord) {
  const snapshot = presetRecord?.snapshot ?? presetRecord;
  const map = new Map(
    (snapshot?.presets || []).flatMap((preset) => (
      (preset?.listingAssignments || []).map((assignment) => [String(assignment.listingId), preset.id])
    )),
  );
  return (listingId) => map.get(String(listingId)) || snapshot?.defaultPresetId || null;
}

function safeEtsyErrorCode(error) {
  const code = error?.code || error?.category;
  if (typeof code === "string" && SAFE_ETSY_ERROR_CODES.has(code)) return code;
  return "etsy_import_failed";
}

function safeAmazonErrorCode(error) {
  const code = error?.code;
  if (typeof code === "string" && SAFE_AMAZON_ERROR_CODES.has(code)) return code;
  return "amazon_import_failed";
}

function safeTagErrorCode(error) {
  if (error?.statusCode === 503) return "shipstation_not_configured";
  if (error?.statusCode === 502) return "shipstation_unavailable";
  return "production_tags_failed";
}

function safeGlueTagErrorCode(error) {
  if (error?.statusCode === 503) return "shipstation_not_configured";
  if (error?.statusCode === 502) return "shipstation_unavailable";
  if (error?.code === "aborted") return "aborted";
  return "glue_needed_tags_failed";
}

const SAFE_SHIPSTATION_V1_ERROR_CODES = new Set([
  "configuration",
  "invalid_response",
  "aborted",
  "temporary",
  "rate_limited",
  "request_failed",
  "refresh_rejected",
]);

function safeShipStationV1ErrorCode(error) {
  if (error instanceof ShipStationV1Error && SAFE_SHIPSTATION_V1_ERROR_CODES.has(error.code)) {
    return error.code;
  }
  return "shipstation_refresh_failed";
}

function safeOrderNumbers(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter((value) => typeof value === "string" && /^\d+$/.test(value)))];
}

function protectLifecycle(waitUntil, promise) {
  if (typeof waitUntil !== "function") return;
  try {
    waitUntil(Promise.resolve(promise).catch(() => {}));
  } catch {
    // Local development has no Vercel request lifecycle context.
  }
}

async function loadWorkspaceImportContext({
  workspaceId,
  dependencies = {},
}) {
  const [presetRecord, fonts, fontAliases] = await Promise.all([
    (dependencies.loadPresetSnapshot || loadPresetSnapshot)(workspaceId),
    (dependencies.listWorkspaceFonts || listWorkspaceFonts)({ workspaceId }),
    (dependencies.listWorkspaceFontAliases || listWorkspaceFontAliases)({ workspaceId }),
  ]);
  const presetSnapshot = presetRecord?.snapshot ?? presetRecord;
  const fontOptions = (fonts || []).map((font) => ({
    id: font?.id,
    displayName: font?.displayName ?? font?.display_name,
    label: font?.label,
  }));
  return {
    presetRecord,
    presetSnapshot,
    fontOptions,
    fontAliases: fontAliases || [],
    getPresetIdForListingId: lookupPresetIdForListingId(presetRecord),
  };
}

async function runEtsyStep({
  workspaceId,
  context,
  signal,
  etsyServiceFactory = createEtsyImportService,
  itemEnricherFactory = createAmazonItemEnricher,
  dependencies = {},
  clock = () => new Date(),
  randomUUID = uuid,
  logError = console.error,
}) {
  const etsyStore = dependencies.etsyStore || {
    ...connectionStore,
    importWorkspaceOrderItems,
    appendEtsyImportAttempt,
  };

  if (typeof etsyStore.getEtsyConnection === "function") {
    try {
      const connection = await etsyStore.getEtsyConnection({ workspaceId });
      if (!connection) {
        return { status: "skipped", reason: "etsy_not_connected" };
      }
      if (connection.status === "reconnect_required") {
        return { status: "skipped", reason: "reconnect_required" };
      }
    } catch (error) {
      logError("Scheduled Etsy connection lookup failed", {
        workspaceId,
        code: safeEtsyErrorCode(error),
        ...databaseErrorLogFields(error),
      });
      return { status: "failed", code: safeEtsyErrorCode(error) };
    }
  }

  let prepared;
  try {
    const enrichItem = dependencies.etsyEnrichItem || itemEnricherFactory({
      presetSnapshot: context.presetSnapshot,
      fontOptions: context.fontOptions,
      fontAliases: context.fontAliases,
    });
    const service = etsyServiceFactory({
      store: etsyStore,
      refreshAccess: dependencies.refreshEtsyAccess || refreshEtsyAuthorization,
      createClient: dependencies.createEtsyClient || createEtsyClient,
      normalizeTransaction: dependencies.normalizeEtsyTransaction || normalizeEtsyTransaction,
      getPresetIdForListingId: context.getPresetIdForListingId,
      clock,
      randomUUID,
      enrichItem,
    });

    prepared = await service.prepare({
      workspaceId,
      userId: null,
      signal,
      onProgress() {},
    });
    const result = await prepared.run();
    const failed = normalizeCount(result?.failed);
    const failedOrderNumbers = safeOrderNumbers(result?.failedOrderNumbers);
    return {
      status: failed > 0 ? "completed_with_issues" : "completed",
      imported: normalizeCount(result?.imported),
      existing: normalizeCount(result?.existing),
      customizationNeeded: normalizeCount(result?.customizationNeeded),
      failed,
      ...(failedOrderNumbers.length ? { failedOrderNumbers } : {}),
    };
  } catch (error) {
    try { await prepared?.release?.(); } catch {}
    if (error instanceof EtsyImportError || error?.code) {
      if (error.code === "import_in_progress") {
        return { status: "skipped", reason: "import_in_progress" };
      }
      if (error.code === "etsy_not_connected") {
        return { status: "skipped", reason: "etsy_not_connected" };
      }
    }
    const code = safeEtsyErrorCode(error);
    logError("Scheduled Etsy import failed", {
      workspaceId,
      code,
      ...databaseErrorLogFields(error),
    });
    return { status: "failed", code };
  }
}

async function runAmazonStep({
  workspaceId,
  context,
  signal,
  waitUntil = vercelWaitUntil,
  amazonServiceFactory = createAmazonImportService,
  diagnosticsFactory = createAmazonImportDiagnostics,
  itemEnricherFactory = createAmazonItemEnricher,
  dependencies = {},
  clock = () => new Date(),
  randomUUID = uuid,
  logError = console.error,
}) {
  let diagnostics;
  try {
    diagnostics = diagnosticsFactory({
      logger: console,
      runId: randomUUID(),
      workspaceId,
    });
  } catch {
    diagnostics = { info() {}, error() {} };
  }

  let prepared;
  let releasePromise;
  const release = () => {
    if (!prepared) return Promise.resolve();
    if (!releasePromise) {
      releasePromise = Promise.resolve().then(() => prepared.release());
      protectLifecycle(waitUntil, releasePromise);
    }
    return releasePromise;
  };

  try {
    const enrichItem = dependencies.amazonEnrichItem || itemEnricherFactory({
      presetSnapshot: context.presetSnapshot,
      fontOptions: context.fontOptions,
      fontAliases: context.fontAliases,
      diagnostics,
    });
    const service = amazonServiceFactory({
      store: dependencies.amazonStore || amazonImportStore,
      createShipStationClient: dependencies.createShipStationClient || createShipStationClient,
      fetchCustomizationJson: dependencies.fetchCustomizationJson || fetchAmazonCustomizationJson,
      savePreviewImage: dependencies.savePreviewImage
        || (dependencies.fetchCustomizationJson ? null : saveAmazonCustomizationPreview),
      normalizeItem: dependencies.normalizeAmazonItem || normalizeShipStationItem,
      appendNoteBlocks: dependencies.appendAmazonNoteBlocks || appendAmazonNoteBlocks,
      diagnostics,
      clock,
      randomUUID,
      enrichItem,
    });

    prepared = await service.prepare({
      workspaceId,
      userId: null,
      signal,
      onProgress() {},
    });
    const result = await prepared.run();
    await release();

    const failed = normalizeCount(result?.failed);
    const warnings = normalizeCount(result?.warnings);
    return {
      status: failed > 0 || warnings > 0 ? "completed_with_issues" : "completed",
      processedShipments: normalizeCount(result?.processedShipments),
      importedItems: normalizeCount(result?.importedItems),
      existingItems: normalizeCount(result?.existingItems),
      alreadyProcessedShipments: normalizeCount(result?.alreadyProcessedShipments),
      customizationNeeded: normalizeCount(result?.customizationNeeded),
      warnings,
      failed,
    };
  } catch (error) {
    try { await release(); } catch {}
    if (error instanceof AmazonImportError && error.code === "import_in_progress") {
      return { status: "skipped", reason: "import_in_progress" };
    }
    if (error instanceof ShipStationError && error.code === "configuration") {
      return { status: "skipped", reason: "shipstation_not_configured" };
    }
    const code = safeAmazonErrorCode(error);
    logError("Scheduled Amazon import failed", {
      workspaceId,
      code,
      statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
      ...databaseErrorLogFields(error),
    });
    return { status: "failed", code };
  }
}

async function runProductionTagsStep({
  workspaceId,
  env = process.env,
  dependencies = {},
  logError = console.error,
}) {
  try {
    const refreshTags = dependencies.refreshOrderProductionTags || refreshOrderProductionTags;
    const result = await refreshTags({ workspaceId, env });
    return {
      status: "completed",
      checkedOrders: normalizeCount(result?.checkedOrders),
      taggedOrders: normalizeCount(result?.taggedOrders),
      untaggedOrders: normalizeCount(result?.untaggedOrders),
    };
  } catch (error) {
    const code = safeTagErrorCode(error);
    if (code === "shipstation_not_configured") {
      return { status: "skipped", reason: "shipstation_not_configured" };
    }
    logError("Scheduled ShipStation production tag refresh failed", {
      workspaceId,
      code,
      statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
      ...databaseErrorLogFields(error),
    });
    return { status: "failed", code };
  }
}

async function runGlueNeededTagsStep({
  workspaceId,
  signal,
  env = process.env,
  dependencies = {},
  logError = console.error,
}) {
  try {
    const applyTags = dependencies.applyGlueNeededShipStationTags || applyGlueNeededShipStationTags;
    const result = await applyTags({ workspaceId, signal, env, logError });
    const failedShipments = normalizeCount(result?.failedShipments);
    return {
      status: failedShipments > 0 ? "completed_with_issues" : "completed",
      checkedShipments: normalizeCount(result?.checkedShipments),
      alreadyTaggedShipments: normalizeCount(result?.alreadyTaggedShipments),
      taggedShipments: normalizeCount(result?.taggedShipments),
      failedShipments,
    };
  } catch (error) {
    const code = safeGlueTagErrorCode(error);
    if (code === "shipstation_not_configured") {
      return { status: "skipped", reason: "shipstation_not_configured" };
    }
    logError("Scheduled ShipStation Glue Needed tagging failed", {
      workspaceId,
      code,
      statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
      ...databaseErrorLogFields(error),
    });
    return { status: "failed", code };
  }
}

// Works from the saved orders, so it is right even when this run's import failed.
async function runOrderAlertsStep({ workspaceId, dependencies = {}, logError = console.error }) {
  try {
    const checkOrders = dependencies.checkOrderAlerts || createAmazonAlertService().checkOrders;
    const result = await checkOrders({ workspaceId });
    return { status: "completed", raised: normalizeCount(result?.raised), cleared: normalizeCount(result?.cleared) };
  } catch (error) {
    logError("Scheduled missing personalization check failed", { workspaceId, ...databaseErrorLogFields(error) });
    return { status: "failed", code: "order_alerts_failed" };
  }
}

export function deriveScheduledImportStatus({ shipStationRefresh, etsy, amazon, productionTags, glueNeededTags, orderAlerts }) {
  const coreSteps = [etsy, amazon, productionTags, ...(glueNeededTags ? [glueNeededTags] : [])];
  const allSteps = [shipStationRefresh, ...coreSteps, orderAlerts].filter(Boolean);
  const failedCoreCount = coreSteps.filter((step) => step?.status === "failed").length;
  if (failedCoreCount === coreSteps.length) {
    return "failed";
  }

  const hasIssues = allSteps.some((step) => step?.status === "failed" || step?.status === "completed_with_issues")
    || etsy?.reason === "reconnect_required";
  return hasIssues ? "completed_with_issues" : "completed";
}

async function startShipStationRefreshStep({
  workspaceId,
  signal,
  env = process.env,
  dependencies = {},
  clock = () => new Date(),
  logError = console.error,
}) {
  const triggerRefresh = dependencies.triggerShipStationStoreRefresh || triggerShipStationStoreRefresh;
  try {
    const handle = await triggerRefresh({
      env,
      signal,
      now: () => clock().getTime(),
    });
    return { handle, result: null };
  } catch (error) {
    if (error instanceof ShipStationV1Error && error.code === "configuration") {
      return {
        handle: null,
        result: { status: "skipped", reason: "shipstation_v1_not_configured" },
      };
    }
    const code = safeShipStationV1ErrorCode(error);
    logError("Scheduled ShipStation store refresh trigger failed", {
      workspaceId,
      code,
      statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
    });
    return { handle: null, result: { status: "failed", code } };
  }
}

async function settleShipStationRefreshStep({
  workspaceId,
  refreshStart,
  logError = console.error,
}) {
  if (refreshStart.result) return refreshStart.result;
  try {
    return await refreshStart.handle.waitForSettlement();
  } catch (error) {
    const code = safeShipStationV1ErrorCode(error);
    logError("Scheduled ShipStation store refresh settlement failed", {
      workspaceId,
      code,
      statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
    });
    return { status: "failed", code };
  }
}

export async function runScheduledMarketplaceImportForWorkspace({
  workspaceId,
  signal,
  env = process.env,
  waitUntil = vercelWaitUntil,
  etsyServiceFactory = createEtsyImportService,
  amazonServiceFactory = createAmazonImportService,
  diagnosticsFactory = createAmazonImportDiagnostics,
  itemEnricherFactory = createAmazonItemEnricher,
  dependencies = {},
  clock = () => new Date(),
  randomUUID = uuid,
  logError = console.error,
} = {}) {
  const startedAt = clock();
  let shipStationRefresh;
  let etsy;
  let amazon;

  // Trigger ShipStation store refresh first so it runs asynchronously while
  // Etsy orders are imported, then wait for settlement before querying
  // ShipStation for Amazon orders and production tags.
  const refreshStart = await startShipStationRefreshStep({
    workspaceId,
    signal,
    env,
    dependencies,
    clock,
    logError,
  });

  let context = null;
  let contextError = null;
  try {
    context = await loadWorkspaceImportContext({ workspaceId, dependencies });
  } catch (error) {
    contextError = error;
    logError("Scheduled import workspace context failed", {
      workspaceId,
      ...databaseErrorLogFields(error),
    });
  }

  if (contextError) {
    etsy = { status: "failed", code: "context_load_failed" };
  } else {
    etsy = await runEtsyStep({
      workspaceId,
      context,
      signal,
      etsyServiceFactory,
      itemEnricherFactory,
      dependencies,
      clock,
      randomUUID,
      logError,
    });
  }

  shipStationRefresh = await settleShipStationRefreshStep({
    workspaceId,
    refreshStart,
    logError,
  });

  if (contextError) {
    amazon = { status: "failed", code: "context_load_failed" };
  } else {
    amazon = await runAmazonStep({
      workspaceId,
      context,
      signal,
      waitUntil,
      amazonServiceFactory,
      diagnosticsFactory,
      itemEnricherFactory,
      dependencies,
      clock,
      randomUUID,
      logError,
    });
  }

  const productionTags = await runProductionTagsStep({
    workspaceId,
    env,
    dependencies,
    logError,
  });

  const glueNeededTags = await runGlueNeededTagsStep({
    workspaceId,
    signal,
    env,
    dependencies,
    logError,
  });

  const orderAlerts = await runOrderAlertsStep({ workspaceId, dependencies, logError });

  const finishedAt = clock();
  const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
  const status = deriveScheduledImportStatus({ shipStationRefresh, etsy, amazon, productionTags, glueNeededTags, orderAlerts });
  const summary = { shipStationRefresh, etsy, amazon, productionTags, glueNeededTags, orderAlerts };

  const recordRun = dependencies.recordBackgroundJobRun || recordBackgroundJobRun;
  let jobRunId = null;
  try {
    const recorded = await recordRun({
      jobName: SCHEDULED_ORDER_IMPORT_JOB_NAME,
      workspaceId,
      status,
      startedAt,
      finishedAt,
      durationMs,
      summary,
    });
    jobRunId = recorded?.id ?? null;
  } catch (error) {
    logError("Unable to record scheduled import job run", {
      workspaceId,
      jobName: SCHEDULED_ORDER_IMPORT_JOB_NAME,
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
