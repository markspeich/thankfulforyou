async function readJsonOrFallback(response, fallback) {
  try {
    return await response.json();
  } catch {
    return fallback;
  }
}

function buildAuthHeaders(accessToken, headers) {
  return {
    ...headers,
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
}

function normalizeString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function buildOrdersUrl(batchId, statusFilter = null, {
  view = null,
  orderId = null,
  batchFilter = null,
  typeFilter = null,
  searchTerm = null,
  limit = null,
  cursor = null,
  sortField = null,
  sortDirection = null,
  shipByFrom = null,
  shipByTo = null,
} = {}) {
  const normalizedBatchId = normalizeString(batchId);
  const normalizedStatusFilter = normalizeString(statusFilter);
  const params = new URLSearchParams();
  if (normalizedBatchId) {
    params.set("batchId", normalizedBatchId);
  }
  if (normalizedStatusFilter) {
    params.set("status", normalizedStatusFilter);
  }
  if (normalizeString(view)) {
    params.set("view", normalizeString(view));
  }
  if (normalizeString(orderId)) {
    params.set("orderId", normalizeString(orderId));
  }
  if (normalizeString(batchFilter)) {
    params.set("batch", normalizeString(batchFilter));
  }
  if (normalizeString(typeFilter) && normalizeString(typeFilter) !== "all") {
    params.set("type", normalizeString(typeFilter));
  }
  if (normalizeString(searchTerm)) {
    params.set("search", normalizeString(searchTerm));
  }
  if (Number.isInteger(limit)) {
    params.set("limit", String(limit));
  }
  if (normalizeString(cursor)) {
    params.set("cursor", normalizeString(cursor));
  }
  if (normalizeString(sortField)) {
    params.set("sort", normalizeString(sortField));
  }
  if (normalizeString(sortDirection)) {
    params.set("direction", normalizeString(sortDirection));
  }
  if (normalizeString(shipByFrom)) {
    params.set("shipByFrom", normalizeString(shipByFrom));
  }
  if (normalizeString(shipByTo)) {
    params.set("shipByTo", normalizeString(shipByTo));
  }
  const query = params.toString();
  return query ? `/api/orders?${query}` : "/api/orders";
}

async function readOrdersResponse(response, fallbackError) {
  const payload = await readJsonOrFallback(response, {});

  if (!response.ok) {
    throw Object.assign(new Error(payload.error || fallbackError), { status: response.status });
  }

  return payload;
}

export async function fetchWorkspaceOrders({ batchId = null, statusFilter = null, accessToken = null } = {}) {
  const response = await fetch(buildOrdersUrl(batchId, statusFilter), {
    headers: buildAuthHeaders(accessToken, {
      Accept: "application/json",
    }),
  });

  return readOrdersResponse(response, "Unable to load workspace orders.");
}

/** Short-lived URL of the customer's Amazon preview picture, or null when none was saved. */
export async function fetchAmazonCustomizationPreviewUrl({ orderId, accessToken = null } = {}) {
  const response = await fetch(buildOrdersUrl(null, null, { view: "amazonPreview", orderId }), {
    headers: buildAuthHeaders(accessToken, {
      Accept: "application/json",
    }),
  });
  const payload = await readOrdersResponse(response, "Unable to load the Amazon preview.");
  return typeof payload?.url === "string" && payload.url ? payload.url : null;
}

export async function fetchWorkspaceOrderSummaries({
  batchId = null,
  statusFilter = null,
  batchFilter = null,
  typeFilter = null,
  searchTerm = null,
  limit = null,
  cursor = null,
  sortField = null,
  sortDirection = null,
  shipByFrom = null,
  shipByTo = null,
  accessToken = null,
  signal = null,
} = {}) {
  const response = await fetch(buildOrdersUrl(batchId, statusFilter, {
    view: "compact",
    batchFilter,
    typeFilter,
    searchTerm,
    limit,
    cursor,
    sortField,
    sortDirection,
    shipByFrom,
    shipByTo,
  }), {
    headers: buildAuthHeaders(accessToken, { Accept: "application/json" }),
    ...(signal ? { signal } : {}),
  });
  return readOrdersResponse(response, "Unable to load workspace order summaries.");
}

export async function fetchWorkspaceOrderDetail({ orderId, batchId = null, accessToken = null } = {}) {
  const response = await fetch(buildOrdersUrl(batchId, null, { view: "detail", orderId }), {
    headers: buildAuthHeaders(accessToken, { Accept: "application/json" }),
  });
  return readOrdersResponse(response, "Unable to load workspace order detail.");
}

export async function importWorkspaceOrders({
  target,
  items,
  batchId = null,
  accessToken = null,
}) {
  const normalizedBatchId = normalizeString(batchId);
  const response = await fetch("/api/orders", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify({
      action: "importClipboardItems",
      target,
      items,
      ...(normalizedBatchId ? { batchId: normalizedBatchId } : {}),
    }),
  });

  return readOrdersResponse(response, "Unable to import workspace orders.");
}

export async function addOrderItemToProductionBatch({
  batchId,
  orderItemId,
  statusFilter = null,
  accessToken = null,
}) {
  const response = await fetch("/api/orders", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify({
      action: "addOrderItemToProductionBatch",
      batchId,
      orderItemId,
      ...(normalizeString(statusFilter) ? { statusFilter: normalizeString(statusFilter) } : {}),
    }),
  });

  return readOrdersResponse(response, "Unable to add the order item to the production batch.");
}

export async function addOrdersToProductionBatch({
  batchId,
  orderIds,
  statusFilter = null,
  accessToken = null,
}) {
  const response = await fetch("/api/orders", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify({
      action: "addOrdersToProductionBatch",
      batchId,
      orderIds,
      ...(normalizeString(statusFilter) ? { statusFilter: normalizeString(statusFilter) } : {}),
    }),
  });

  return readOrdersResponse(response, "Unable to add orders to the production batch.");
}

/** Auto Batch. execute=false only plans (reads); execute=true adds the items. */
export async function autoBatchOrders({ acrylicBatchId = "", printedBatchId = "", orderIds = [], execute = false, accessToken = null } = {}) {
  const response = await fetch("/api/orders", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify({
      action: execute ? "autoBatch" : "autoBatchPreview",
      acrylicBatchId: normalizeString(acrylicBatchId),
      printedBatchId: normalizeString(printedBatchId),
      orderIds,
    }),
  });

  return readOrdersResponse(response, execute ? "Unable to auto batch orders." : "Unable to check orders for Auto Batch.");
}

export async function updateOrderItemLifecycleStatus({
  action,
  batchId = null,
  orderItemId,
  orderId,
  orderIds,
  accessToken = null,
}) {
  const normalizedBatchId = normalizeString(batchId);
  const response = await fetch("/api/orders", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify({
      action,
      ...(orderItemId ? { orderItemId } : {}),
      ...(orderId ? { orderId } : {}),
      ...(Array.isArray(orderIds) ? { orderIds } : {}),
      ...(normalizedBatchId ? { batchId: normalizedBatchId } : {}),
    }),
  });

  return readOrdersResponse(response, "Unable to update the order status.");
}


async function postOrdersAction(action, body, { accessToken = null, fallbackError }) {
  const response = await fetch("/api/orders", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, { "Content-Type": "application/json", Accept: "application/json" }),
    body: JSON.stringify({ action, ...body }),
  });
  return readOrdersResponse(response, fallbackError);
}

/** Reads production tags from ShipStation onto open orders that lack one. */
export function refreshOrderProductionTags({ accessToken = null } = {}) {
  return postOrdersAction("refreshProductionTags", {}, {
    accessToken,
    fallbackError: "Unable to read production tags from ShipStation. Import again to retry.",
  });
}

export async function fetchListingProductionMethods({ accessToken = null } = {}) {
  const response = await fetch("/api/orders?view=listingMethods", {
    headers: buildAuthHeaders(accessToken, { Accept: "application/json" }),
  });
  const payload = await readOrdersResponse(response, "Unable to load saved listing production methods.");
  return Array.isArray(payload.methods) ? payload.methods : [];
}

export async function saveListingProductionMethod({ listingKey, productionMethod, keychainDesign = null, accessToken = null }) {
  const payload = await postOrdersAction("setListingProductionMethod", { listingKey, productionMethod, keychainDesign }, {
    accessToken,
    fallbackError: "Unable to save the listing's production method.",
  });
  return payload.method;
}

export async function saveOrderItemKeychainName({ orderItemId, keychainName, accessToken = null }) {
  const payload = await postOrdersAction("setKeychainName", { orderItemId, keychainName }, {
    accessToken,
    fallbackError: "Unable to save the keychain name.",
  });
  return payload.orderItem;
}
