export class ProductionBatchConflictError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = "ProductionBatchConflictError";
    this.details = details;
  }
}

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

function normalizeConflictDetails(details) {
  if (typeof details !== "string") {
    return details || null;
  }

  try {
    const parsed = JSON.parse(details);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export async function fetchBatchSession(accessToken = null) {
  const response = await fetch("/api/batch-session", {
    headers: buildAuthHeaders(accessToken, {
      Accept: "application/json",
    }),
  });
  const payload = await readJsonOrFallback(response, {});

  if (!response.ok) {
    throw Object.assign(new Error(payload.error || "Unable to load the production batch session."), { status: response.status });
  }

  return payload;
}

/** Units in the workspace's acrylic and 3D printed batches: { acrylic, printed }. */
export async function fetchBatchUnitCounts(accessToken = null) {
  const response = await fetch("/api/batch-session?view=unitCounts", {
    headers: buildAuthHeaders(accessToken, { Accept: "application/json" }),
  });
  const payload = await readJsonOrFallback(response, {});
  if (!response.ok) {
    throw Object.assign(new Error(payload.error || "Unable to count the units in the batches."), { status: response.status });
  }
  return payload;
}

export async function fetchProductionBatchSnapshot(batchId, accessToken = null) {
  const response = await fetch(`/api/production-batch?batchId=${encodeURIComponent(batchId)}`, {
    headers: buildAuthHeaders(accessToken, {
      Accept: "application/json",
    }),
  });
  const payload = await readJsonOrFallback(response, {});

  if (!response.ok) {
    throw Object.assign(new Error(payload.error || "Unable to load the production batch."), { status: response.status });
  }

  return payload;
}

export async function saveProductionBatchSnapshot(snapshot, options = {}) {
  const { keepalive = false, accessToken = null, changedOrderItemIds = null, colorUpdates = [], textColorUpdates = [] } = options;
  const response = await fetch("/api/production-batch", {
    method: "PUT",
    headers: buildAuthHeaders(accessToken, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    keepalive,
    body: JSON.stringify({
      snapshot,
      ...(colorUpdates.length ? { colorUpdates } : {}),
      ...(textColorUpdates.length ? { textColorUpdates } : {}),
      ...(Array.isArray(changedOrderItemIds) ? { changedOrderItemIds } : {}),
    }),
  });
  const payload = await readJsonOrFallback(response, {});

  if (response.status === 409) {
    throw new ProductionBatchConflictError(
      payload.error || "Revision conflict",
      normalizeConflictDetails(payload.details),
    );
  }

  if (response.status === 413) {
    throw Object.assign(new Error(PRODUCTION_BATCH_SAVE_TOO_LARGE_MESSAGE), { status: response.status });
  }

  if (!response.ok) {
    throw Object.assign(new Error(payload.error || "Unable to save the production batch."), { status: response.status });
  }

  return payload;
}

export const PRODUCTION_BATCH_SAVE_TOO_LARGE_MESSAGE = "Error: this save is too large for the server to accept. "
  + "Your changes are still in this browser. Complete or remove some finished orders from the batch, then save again.";

export async function completeProductionBatch(batchId, options = {}) {
  const { accessToken = null } = options;
  const response = await fetch("/api/production-batch", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify({
      action: "complete",
      batchId,
    }),
  });
  const payload = await readJsonOrFallback(response, {});

  if (!response.ok) {
    throw Object.assign(new Error(payload.error || "Unable to complete the production batch."), { status: response.status });
  }

  return payload;
}

export async function mutateSelectedProductionBatchItems(batchId, operation, orderItemIds, { accessToken = null } = {}) {
  const response = await fetch("/api/production-batch", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, { "Content-Type": "application/json", Accept: "application/json" }),
    body: JSON.stringify({ action: "selected-items", batchId, operation, orderItemIds }),
  });
  const payload = await readJsonOrFallback(response, {});
  if (!response.ok) {
    throw Object.assign(new Error(payload.error || "Unable to update selected batch items. Refresh the batch and try again."), { status: response.status });
  }
  return payload;
}

export async function tagProductionBatchInShipStation(batchId, { accessToken = null } = {}) {
  const response = await fetch("/api/production-batch", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, { "Content-Type": "application/json", Accept: "application/json" }),
    body: JSON.stringify({ action: "tag-shipstation", batchId }),
  });
  const payload = await readJsonOrFallback(response, {});
  if (!response.ok) {
    throw Object.assign(new Error(payload.error || "Unable to tag the batch in ShipStation. Try again before printing packing slips."), { status: response.status });
  }
  return payload;
}

export async function removeProductionBatchItem(batchId, orderItemId, options = {}) {
  const { accessToken = null, activeOrderItemId = null } = options;
  const response = await fetch("/api/production-batch", {
    method: "POST",
    headers: buildAuthHeaders(accessToken, {
      "Content-Type": "application/json",
      Accept: "application/json",
    }),
    body: JSON.stringify({
      action: "remove-item",
      batchId,
      orderItemId,
      ...(typeof activeOrderItemId === "string" ? { activeOrderItemId } : {}),
    }),
  });
  const payload = await readJsonOrFallback(response, {});

  if (!response.ok) {
    throw Object.assign(new Error(payload.error || "Unable to remove the production batch item."), { status: response.status });
  }

  return payload;
}
