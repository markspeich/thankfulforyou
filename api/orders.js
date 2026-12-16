import { createServerTiming } from "./_lib/server-timing.js";
import { refreshOrderProductionTags } from "./_lib/production-tags.js";
import {
  listListingProductionMethods,
  setListingProductionMethod,
  setOrderItemKeychainName,
} from "./_lib/listing-production-methods.js";
import { resolveProductionBatchAuth } from "./_lib/production-batch-auth.js";
import { getAmazonCustomizationPreviewUrl } from "./_lib/amazon-customization-preview-store.js";
import { autoTagProductionBatchAdditions, autoTagProductionBatchRemovals } from "./_lib/production-batch-auto-tag.js";
import { handleAutoBatchPreview, runAutoBatch } from "./_lib/auto-batch.js";
import {
  addOrderGroupsToProductionBatch,
  addOrderItemsToProductionBatch,
  getWorkspaceOrderDetail,
  importWorkspaceOrderItems,
  listWorkspaceOrderSummaries,
  listWorkspaceOrders,
  updateOrderGroupStatus,
  updateOrderGroupsStatus,
  updateOrderItemStatus,
} from "./_lib/orders-store.js";

function readJsonBody(req) {
  if (req.body == null) {
    return {};
  }

  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      throw Object.assign(new Error("Invalid JSON request body."), {
        statusCode: 400,
        expose: true,
      });
    }
  }

  return req.body;
}

function normalizeString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeStatusFilter(value) {
  const normalized = normalizeString(value);
  return ["open", "skipped", "complete", "all"].includes(normalized) ? normalized : "open";
}

function parseCompactStatusFilter(value) {
  const normalized = normalizeString(value);
  if (!normalized) return { value: "open" };
  if (["open", "skipped", "complete", "all"].includes(normalized)) return { value: normalized };
  return { error: "status must be open, skipped, complete, or all." };
}

function parseCompactBatchFilter(value) {
  const normalized = normalizeString(value);
  if (!normalized) return { value: "all" };
  if (["all", "inBatch", "notInBatch"].includes(normalized)) return { value: normalized };
  return { error: "batch must be all, inBatch, or notInBatch." };
}

function parseCompactTypeFilter(value) {
  const normalized = normalizeString(value);
  if (!normalized) return { value: "all" };
  if (["all", "acrylic", "printed", "needsTag", "unknown"].includes(normalized)) return { value: normalized };
  return { error: "type must be all, acrylic, printed, needsTag, or unknown." };
}

function parseCompactLimit(value) {
  const normalized = normalizeString(value);
  if (!normalized) return { value: 50 };
  if (!/^\d+$/.test(normalized)) return { error: "limit must be an integer from 1 to 50." };
  const limit = Number(normalized);
  if (limit < 1 || limit > 50) return { error: "limit must be an integer from 1 to 50." };
  return { value: limit };
}

const COMPACT_SORT_FIELDS = new Set(["orderNumber", "orderDate", "shipByDate", "buyerName", "itemCount", "inBatch"]);

function parseCompactSortField(value) {
  const normalized = normalizeString(value);
  if (!normalized) return { value: "shipByDate" };
  return COMPACT_SORT_FIELDS.has(normalized) ? { value: normalized } : { error: "sort is invalid." };
}

function parseCompactSortDirection(value) {
  const normalized = normalizeString(value);
  if (!normalized) return { value: "asc" };
  return normalized === "asc" || normalized === "desc" ? { value: normalized } : { error: "direction is invalid." };
}

function parseCompactDate(value, name) {
  const normalized = normalizeString(value);
  if (!normalized) return { value: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || Number.isNaN(Date.parse(`${normalized}T00:00:00Z`))) {
    return { error: `${name} must be a valid YYYY-MM-DD date.` };
  }
  return { value: normalized };
}

function encodeCompactCursor({ sortKey, groupId }) {
  return Buffer.from(JSON.stringify({ version: 1, sortKey, groupId })).toString("base64url");
}

function isCanonicalCursorTimestamp(value) {
  if (!/^\d{20}$/.test(value)) return false;

  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const hour = Number(value.slice(8, 10));
  const minute = Number(value.slice(10, 12));
  const second = Number(value.slice(12, 14));
  const millisecond = Number(value.slice(14, 17));

  if (year < 1 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }

  const timestamp = new Date(0);
  timestamp.setUTCFullYear(year, month - 1, day);
  timestamp.setUTCHours(hour, minute, second, millisecond);
  return timestamp.getUTCFullYear() === year
    && timestamp.getUTCMonth() === month - 1
    && timestamp.getUTCDate() === day
    && timestamp.getUTCHours() === hour
    && timestamp.getUTCMinutes() === minute
    && timestamp.getUTCSeconds() === second
    && timestamp.getUTCMilliseconds() === millisecond;
}

function isCanonicalCompactCursor({ sortKey, groupId }) {
  if (/^[01]:[^\u0000-\u001f]{0,512}$/.test(sortKey)) {
    return /^(order|item):.+$/.test(groupId);
  }
  const separatorIndex = sortKey.indexOf(":");
  if (separatorIndex !== 20 || !isCanonicalCursorTimestamp(sortKey.slice(0, separatorIndex))) return false;

  const normalizedKey = sortKey.slice(separatorIndex + 1);
  const isValidNormalizedKey = normalizedKey === "1:"
    || /^3:\d{64}$/.test(normalizedKey)
    || (/^2:.+$/.test(normalizedKey)
      && normalizedKey.slice(2) === normalizedKey.slice(2).trim().toLowerCase());
  if (!isValidNormalizedKey) return false;
  return normalizedKey === "1:"
    ? /^item:.+$/.test(groupId)
    : /^order:.+$/.test(groupId);
}

function decodeCompactCursor(value) {
  const normalized = normalizeString(value);
  if (!normalized) return { value: null };

  try {
    const json = Buffer.from(normalized, "base64url").toString("utf8");
    if (Buffer.from(json, "utf8").toString("base64url") !== normalized) {
      throw new Error("Invalid cursor encoding.");
    }
    const cursor = JSON.parse(json);
    const expectedKeys = ["groupId", "sortKey", "version"];
    if (!isJsonObject(cursor)
      || Object.keys(cursor).sort().join(",") !== expectedKeys.join(",")
      || cursor.version !== 1
      || typeof cursor.sortKey !== "string"
      || typeof cursor.groupId !== "string"
      || !isCanonicalCompactCursor(cursor)) {
      throw new Error("Invalid cursor values.");
    }
    return { value: cursor };
  } catch {
    return { error: "cursor is invalid." };
  }
}

function parseCompactQuery(query) {
  for (const [name, value] of Object.entries({
    batchId: query?.batchId,
    status: query?.status,
    batch: query?.batch,
    type: query?.type,
    search: query?.search,
    limit: query?.limit,
    cursor: query?.cursor,
    sort: query?.sort,
    direction: query?.direction,
    shipByFrom: query?.shipByFrom,
    shipByTo: query?.shipByTo,
  })) {
    if (value != null && typeof value !== "string") {
      return { error: `${name} must be a single query value.` };
    }
  }
  const statusFilter = parseCompactStatusFilter(query?.status);
  if (statusFilter.error) return statusFilter;
  const batchFilter = parseCompactBatchFilter(query?.batch);
  if (batchFilter.error) return batchFilter;
  const typeFilter = parseCompactTypeFilter(query?.type);
  if (typeFilter.error) return typeFilter;
  const limit = parseCompactLimit(query?.limit);
  if (limit.error) return limit;
  const cursor = decodeCompactCursor(query?.cursor);
  if (cursor.error) return cursor;
  const sortField = parseCompactSortField(query?.sort);
  if (sortField.error) return sortField;
  const sortDirection = parseCompactSortDirection(query?.direction);
  if (sortDirection.error) return sortDirection;
  const shipByFrom = parseCompactDate(query?.shipByFrom, "shipByFrom");
  if (shipByFrom.error) return shipByFrom;
  const shipByTo = parseCompactDate(query?.shipByTo, "shipByTo");
  if (shipByTo.error) return shipByTo;
  if (shipByFrom.value && shipByTo.value && shipByFrom.value > shipByTo.value) {
    return { error: "shipByFrom must be on or before shipByTo." };
  }
  return {
    value: {
      statusFilter: statusFilter.value,
      batchFilter: batchFilter.value,
      typeFilter: typeFilter.value,
      searchTerm: normalizeString(query?.search),
      limit: limit.value,
      cursor: cursor.value,
      sortField: sortField.value,
      sortDirection: sortDirection.value,
      shipByFrom: shipByFrom.value,
      shipByTo: shipByTo.value,
    },
  };
}

function isJsonObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeStringArray(value) {
  return Array.isArray(value)
    ? value.map((item) => normalizeString(item)).filter(Boolean)
    : [];
}

function normalizeItems(value) {
  return Array.isArray(value) ? value : null;
}

function countIds(value, fallback = 0) {
  return Array.isArray(value) ? value.length : fallback;
}

function normalizeCount(value, fallback = 0) {
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? count : fallback;
}

function sendBadRequest(res, error) {
  res.status(400).json({ error });
}

async function loadOrdersResponse({ workspaceId, batchId, statusFilter = "open" }) {
  return listWorkspaceOrders({
    workspaceId,
    activeBatchId: batchId || null,
    statusFilter,
  });
}

async function handleImportClipboardItems({ res, auth, body }) {
  const target = normalizeString(body.target) || "orders";
  const batchId = normalizeString(body.batchId);
  const items = normalizeItems(body.items);

  if (target !== "orders" && target !== "productionBatch") {
    sendBadRequest(res, "target must be orders or productionBatch.");
    return;
  }

  if (!items) {
    sendBadRequest(res, "items must be an array.");
    return;
  }

  if (target === "productionBatch" && !batchId) {
    sendBadRequest(res, "batchId is required when importing to a production batch.");
    return;
  }

  const mutationResult = await importWorkspaceOrderItems({
    workspaceId: auth.workspaceId,
    userId: auth.userId,
    items,
    target,
    batchId: batchId || null,
  });
  const ordersPayload = Array.isArray(mutationResult?.orders)
    ? { orders: mutationResult.orders }
    : await loadOrdersResponse({
      workspaceId: auth.workspaceId,
      batchId: batchId || null,
    });
  const importedOrderItemCount = normalizeCount(
    mutationResult?.importedCount,
    countIds(mutationResult?.importedOrderItemIds, items.length),
  );
  const addedOrderItemCount = normalizeCount(
    mutationResult?.addedToBatchCount,
    countIds(mutationResult?.addedOrderItemIds),
  );
  const skippedOrderItemCount = Math.max(0, items.length - importedOrderItemCount);
  const shipStationTagging = target === "productionBatch" && addedOrderItemCount > 0
    ? await autoTagProductionBatchAdditions({ batchId, workspaceId: auth.workspaceId })
    : null;

  res.status(200).json({
    importedOrderItemCount,
    addedOrderItemCount: target === "productionBatch" ? addedOrderItemCount : 0,
    skippedOrderItemCount,
    ...ordersPayload,
    ...(shipStationTagging ? { shipStationTagging } : {}),
  });
}

async function handleAddOrderItemToProductionBatch({ res, auth, body }) {
  const batchId = normalizeString(body.batchId);
  const orderItemId = normalizeString(body.orderItemId);
  const statusFilter = normalizeStatusFilter(body.statusFilter);

  if (!batchId) {
    sendBadRequest(res, "batchId is required.");
    return;
  }

  if (!orderItemId) {
    sendBadRequest(res, "orderItemId is required.");
    return;
  }

  const mutationResult = await addOrderItemsToProductionBatch({
    workspaceId: auth.workspaceId,
    userId: auth.userId,
    batchId,
    orderItemIds: [orderItemId],
  });
  const addedOrderItemCount = countIds(mutationResult?.addedOrderItemIds);
  const shipStationTagging = addedOrderItemCount > 0
    ? await autoTagProductionBatchAdditions({ batchId, workspaceId: auth.workspaceId })
    : null;
  res.status(200).json({
    importedOrderItemCount: 0,
    addedOrderItemCount,
    addedOrderItemIds: mutationResult?.addedOrderItemIds || [],
    ...(shipStationTagging ? { shipStationTagging } : {}),
  });
}

async function handleAddOrdersToProductionBatch({ res, auth, body }) {
  const batchId = normalizeString(body.batchId);
  const orderIds = normalizeStringArray(body.orderIds);
  const statusFilter = normalizeStatusFilter(body.statusFilter);

  if (!batchId) {
    sendBadRequest(res, "batchId is required.");
    return;
  }

  if (!orderIds.length) {
    sendBadRequest(res, "orderIds must include at least one order id.");
    return;
  }

  const mutationResult = await addOrderGroupsToProductionBatch({
    workspaceId: auth.workspaceId,
    userId: auth.userId,
    batchId,
    orderIds,
  });
  const addedOrderItemCount = countIds(mutationResult?.addedOrderItemIds);
  const shipStationTagging = addedOrderItemCount > 0
    ? await autoTagProductionBatchAdditions({ batchId, workspaceId: auth.workspaceId })
    : null;
  res.status(200).json({
    importedOrderItemCount: 0,
    addedOrderItemCount,
    addedOrderItemIds: mutationResult?.addedOrderItemIds || [],
    ...(shipStationTagging ? { shipStationTagging } : {}),
  });
}

async function handleAutoBatch({ res, auth, body, execute }) {
  const acrylicBatchId = normalizeString(body.acrylicBatchId);
  const printedBatchId = normalizeString(body.printedBatchId);
  const orderIds = normalizeStringArray(body.orderIds);
  if (!acrylicBatchId && !printedBatchId) {
    sendBadRequest(res, "acrylicBatchId or printedBatchId is required.");
    return;
  }
  if (!orderIds.length) {
    sendBadRequest(res, "orderIds must include at least one order id.");
    return;
  }
  if (!execute) {
    res.status(200).json(await handleAutoBatchPreview({ workspaceId: auth.workspaceId, acrylicBatchId, printedBatchId, orderIds }));
    return;
  }
  const { batchIds, added, ...summary } = await runAutoBatch({
    workspaceId: auth.workspaceId,
    userId: auth.userId,
    acrylicBatchId,
    printedBatchId,
    orderIds,
  });
  // Membership is saved; tag each batch that gained items. Tag failures are
  // reported in the summary and never undo the additions.
  const shipStationTagging = {};
  for (const method of ["acrylic", "printed"]) {
    if (added[method].length) {
      shipStationTagging[method] = await autoTagProductionBatchAdditions({ batchId: batchIds[method], workspaceId: auth.workspaceId });
    }
  }
  res.status(200).json({
    ...summary,
    addedOrderItemCount: added.acrylic.length + added.printed.length,
    addedAcrylicItemCount: added.acrylic.length,
    addedPrintedItemCount: added.printed.length,
    addedOrderItemIds: [...added.acrylic, ...added.printed],
    shipStationTagging,
  });
}

async function handleUpdateOrderItemStatus({ res, auth, body, status, responseStatusFilter }) {
  const batchId = normalizeString(body.batchId);
  const orderItemId = normalizeString(body.orderItemId);

  if (!orderItemId) {
    sendBadRequest(res, "orderItemId is required.");
    return;
  }

  await updateOrderItemStatus({
    workspaceId: auth.workspaceId,
    userId: auth.userId,
    orderItemId,
    status,
  });
  const shipStationTagging = status === "skipped"
    ? await autoTagProductionBatchRemovals({ batchId, workspaceId: auth.workspaceId }) : null;
  const ordersPayload = await loadOrdersResponse({
    workspaceId: auth.workspaceId,
    batchId: batchId || null,
    statusFilter: responseStatusFilter,
  });

  res.status(200).json({
    importedOrderItemCount: 0,
    addedOrderItemCount: 0,
    ...ordersPayload,
    ...(shipStationTagging ? { shipStationTagging } : {}),
  });
}

async function handleUpdateOrderGroupStatus({ res, auth, body, status, responseStatusFilter }) {
  const batchId = normalizeString(body.batchId);
  const orderId = normalizeString(body.orderId);

  if (!orderId) {
    sendBadRequest(res, "orderId is required.");
    return;
  }

  await updateOrderGroupStatus({
    workspaceId: auth.workspaceId,
    userId: auth.userId,
    orderId,
    status,
  });
  const shipStationTagging = status === "skipped"
    ? await autoTagProductionBatchRemovals({ batchId, workspaceId: auth.workspaceId }) : null;
  const ordersPayload = await loadOrdersResponse({
    workspaceId: auth.workspaceId,
    batchId: batchId || null,
    statusFilter: responseStatusFilter,
  });

  res.status(200).json({
    importedOrderItemCount: 0,
    addedOrderItemCount: 0,
    ...ordersPayload,
    ...(shipStationTagging ? { shipStationTagging } : {}),
  });
}

async function handleUpdateOrderGroupsStatus({ res, auth, body, status }) {
  const batchId = normalizeString(body.batchId);
  const orderIds = normalizeStringArray(body.orderIds);

  if (!orderIds.length) {
    sendBadRequest(res, "orderIds must include at least one order id.");
    return;
  }

  const mutationResult = await updateOrderGroupsStatus({
    workspaceId: auth.workspaceId,
    userId: auth.userId,
    orderIds,
    status,
  });

  const shipStationTagging = status === "skipped"
    ? await autoTagProductionBatchRemovals({ batchId, workspaceId: auth.workspaceId }) : null;
  res.status(200).json({ ...mutationResult, ...(shipStationTagging ? { shipStationTagging } : {}) });
}

export default async function handler(req, res) {
  const timing = createServerTiming(res, "orders");
  try {
    const auth = await resolveProductionBatchAuth(req);
    timing.mark("auth");
    req.auth = auth;

    if (req.method === "GET") {
      const batchId = normalizeString(req.query?.batchId);
      const statusFilter = normalizeStatusFilter(req.query?.status);
      const view = normalizeString(req.query?.view);
      if (view === "amazonPreview") {
        const orderId = normalizeString(req.query?.orderId);
        if (!orderId) {
          sendBadRequest(res, "orderId is required for the Amazon preview view.");
          return;
        }
        const url = await getAmazonCustomizationPreviewUrl({ workspaceId: auth.workspaceId, orderItemId: orderId });
        res.setHeader("Cache-Control", "no-store");
        res.status(200).json({ url });
        return;
      }
      if (view === "listingMethods") {
        res.status(200).json({ methods: await listListingProductionMethods({ workspaceId: auth.workspaceId }) });
        return;
      }
      if (view === "compact") {
        const compactQuery = parseCompactQuery(req.query);
        if (compactQuery.error) {
          sendBadRequest(res, compactQuery.error);
          return;
        }
        // The first page also carries the saved listing production methods
        // the Production column resolves against.
        const [ordersPayload, listingMethods] = await Promise.all([
          listWorkspaceOrderSummaries({
            workspaceId: auth.workspaceId,
            activeBatchId: batchId || null,
            ...compactQuery.value,
          }),
          compactQuery.value.cursor ? null : listListingProductionMethods({ workspaceId: auth.workspaceId }),
        ]);
        const hasMore = Boolean(ordersPayload?.hasMore);
        res.status(200).json({
          orders: Array.isArray(ordersPayload?.orders) ? ordersPayload.orders : [],
          nextCursor: hasMore ? encodeCompactCursor(ordersPayload.nextCursorValues) : null,
          hasMore,
          ...(listingMethods ? { listingMethods } : {}),
        });
        return;
      }
      if (view === "detail") {
        const orderId = normalizeString(req.query?.orderId);
        if (!orderId) {
          sendBadRequest(res, "orderId is required for the detail view.");
          return;
        }
        const detailPayload = await getWorkspaceOrderDetail({
          workspaceId: auth.workspaceId,
          activeBatchId: batchId || null,
          orderId,
        });
        if (!detailPayload.order) {
          res.status(404).json({ error: "Order not found." });
          return;
        }
        res.status(200).json(detailPayload);
        return;
      }
      const ordersPayload = await loadOrdersResponse({
        workspaceId: auth.workspaceId,
        batchId,
        statusFilter,
      });

      res.status(200).json(ordersPayload);
      return;
    }

    if (req.method === "POST") {
      const body = readJsonBody(req);
      if (!isJsonObject(body)) {
        sendBadRequest(res, "Request body must be a JSON object.");
        return;
      }

      const action = normalizeString(body.action);

      if (action === "importClipboardItems") {
        await handleImportClipboardItems({ res, auth, body });
        return;
      }

      if (action === "addOrderItemToProductionBatch") {
        await handleAddOrderItemToProductionBatch({ res, auth, body });
        return;
      }

      if (action === "addOrdersToProductionBatch") {
        await handleAddOrdersToProductionBatch({ res, auth, body });
        return;
      }

      if (action === "autoBatchPreview" || action === "autoBatch") {
        await handleAutoBatch({ res, auth, body, execute: action === "autoBatch" });
        return;
      }

      if (action === "skipOrderItem") {
        await handleUpdateOrderItemStatus({
          res,
          auth,
          body,
          status: "skipped",
          responseStatusFilter: "skipped",
        });
        return;
      }

      if (action === "reopenOrderItem") {
        await handleUpdateOrderItemStatus({
          res,
          auth,
          body,
          status: "open",
          responseStatusFilter: "open",
        });
        return;
      }

      if (action === "skipOrder") {
        await handleUpdateOrderGroupStatus({
          res,
          auth,
          body,
          status: "skipped",
          responseStatusFilter: "skipped",
        });
        return;
      }

      if (action === "reopenOrder") {
        await handleUpdateOrderGroupStatus({
          res,
          auth,
          body,
          status: "open",
          responseStatusFilter: "open",
        });
        return;
      }

      if (action === "skipOrders") {
        await handleUpdateOrderGroupsStatus({
          res,
          auth,
          body,
          status: "skipped",
          responseStatusFilter: "skipped",
        });
        return;
      }

      if (action === "reopenOrders") {
        await handleUpdateOrderGroupsStatus({
          res,
          auth,
          body,
          status: "open",
          responseStatusFilter: "open",
        });
        return;
      }

      if (action === "refreshProductionTags") {
        res.status(200).json(await refreshOrderProductionTags({ workspaceId: auth.workspaceId }));
        return;
      }

      if (action === "setListingProductionMethod") {
        const method = await setListingProductionMethod({
          workspaceId: auth.workspaceId,
          userId: auth.userId,
          listingKey: body.listingKey,
          productionMethod: body.productionMethod,
          keychainDesign: body.keychainDesign,
        });
        res.status(200).json({ method });
        return;
      }

      if (action === "setKeychainName") {
        const orderItem = await setOrderItemKeychainName({
          workspaceId: auth.workspaceId,
          userId: auth.userId,
          orderItemId: body.orderItemId,
          keychainName: body.keychainName,
        });
        res.status(200).json({ orderItem });
        return;
      }

      sendBadRequest(res, "Unsupported orders action.");
      return;
    }

    res.setHeader("Allow", "GET, POST");
    res.status(405).json({ error: "Method not allowed." });
  } catch (error) {
    if (error?.statusCode && error?.expose) {
      res.status(error.statusCode).json({
        error: error.message,
      });
      return;
    }

    console.error("Orders API error", error);
    res.status(500).json({
      error: "Unable to process orders request.",
    });
  } finally {
    timing.finish();
  }
}

