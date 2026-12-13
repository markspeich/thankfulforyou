import { createServerTiming } from "./_lib/server-timing.js";
import { autoTagProductionBatchRemovals } from "./_lib/production-batch-auto-tag.js";
import { resolveProductionBatchAuth } from "./_lib/production-batch-auth.js";
import { tagProductionBatchInShipStation, removeProductionBatchShipStationTags } from "./_lib/production-batch-shipstation.js";
import {
  completeProductionBatch,
  mutateSelectedProductionBatchItems,
  loadOtherBatchTagItems,
  loadProductionBatch,
  loadTaggingSnapshot,
  removeProductionBatchItem,
  saveProductionBatch,
} from "./_lib/production-batch-store.js";
import { restoreOmittedBuildFields } from "../src/production-batch-save-request.js";

function readJsonBody(req) {
  if (req.body == null) {
    return {};
  }

  if (typeof req.body === "string") {
    return JSON.parse(req.body);
  }

  return req.body;
}

function normalizeSnapshot(value) {
  if (!value) {
    return value;
  }

  return {
    batch: value.batch ?? null,
    activeOrderItemId: value.activeOrderItemId ?? null,
    orderItems: Array.isArray(value.orderItems) ? value.orderItems : [],
  };
}

function normalizeRevision(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeChangedOrderItemIds(value) {
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
    : null;
}

function normalizeCaughtError(error) {
  if (error instanceof Error) {
    return {
      message: error.message,
      code: error.code ?? null,
      details: error.details ?? null,
      hint: error.hint ?? null,
    };
  }

  if (error && typeof error === "object") {
    return {
      message: typeof error.message === "string" && error.message.trim()
        ? error.message.trim()
        : "Unexpected production batch error.",
      code: typeof error.code === "string" ? error.code : null,
      details: error.details ?? null,
      hint: error.hint ?? null,
    };
  }

  return {
    message: "Unexpected production batch error.",
    code: null,
    details: null,
    hint: null,
  };
}

function mergeSnapshotWithCurrentForUnchangedOrders(incomingSnapshot, currentSnapshot, changedOrderItemIds = null) {
  if (!changedOrderItemIds || !currentSnapshot || !Array.isArray(incomingSnapshot?.orderItems) || !Array.isArray(currentSnapshot?.orderItems)) {
    return incomingSnapshot;
  }

  const changedOrderItemIdSet = new Set(changedOrderItemIds);
  const incomingOrderItemsById = new Map(
    incomingSnapshot.orderItems
      .filter((orderItem) => typeof orderItem?.id === "string" && orderItem.id.trim())
      .map((orderItem) => [orderItem.id.trim(), orderItem]),
  );

  const mergedOrderItems = currentSnapshot.orderItems.map((currentOrderItem) => {
    const orderItemId = typeof currentOrderItem?.id === "string" ? currentOrderItem.id.trim() : "";
    return orderItemId && changedOrderItemIdSet.has(orderItemId) && incomingOrderItemsById.has(orderItemId)
      ? incomingOrderItemsById.get(orderItemId)
      : currentOrderItem;
  });

  for (const incomingOrderItem of incomingSnapshot.orderItems) {
    const orderItemId = typeof incomingOrderItem?.id === "string" ? incomingOrderItem.id.trim() : "";
    if (orderItemId && changedOrderItemIdSet.has(orderItemId) && !currentSnapshot.orderItems.some((currentOrderItem) => currentOrderItem?.id === orderItemId)) {
      mergedOrderItems.push(incomingOrderItem);
    }
  }

  return {
    ...incomingSnapshot,
    orderItems: mergedOrderItems,
  };
}

function findRevisionConflict(incomingSnapshot, currentSnapshot, changedOrderItemIds = null) {
  if (!incomingSnapshot || !currentSnapshot || !Array.isArray(incomingSnapshot.orderItems) || !Array.isArray(currentSnapshot.orderItems)) {
    return null;
  }

  const changedOrderItemIdSet = changedOrderItemIds ? new Set(changedOrderItemIds) : null;
  const currentOrderItemsById = new Map(
    currentSnapshot.orderItems
      .filter((orderItem) => typeof orderItem?.id === "string" && orderItem.id.trim())
      .map((orderItem) => [orderItem.id.trim(), orderItem]),
  );

  for (const incomingOrderItem of incomingSnapshot.orderItems) {
    const orderItemId = typeof incomingOrderItem?.id === "string" ? incomingOrderItem.id.trim() : "";
    if (changedOrderItemIdSet && !changedOrderItemIdSet.has(orderItemId)) {
      continue;
    }

    if (!orderItemId || !currentOrderItemsById.has(orderItemId)) {
      continue;
    }

    const currentOrderItem = currentOrderItemsById.get(orderItemId);
    const expectedRevision = normalizeRevision(incomingOrderItem.revision);
    const currentRevision = normalizeRevision(currentOrderItem.revision);

    if (expectedRevision !== currentRevision) {
      return {
        orderItemId,
        revision: currentRevision,
        updatedAt: currentOrderItem.updatedAt ?? null,
        updatedBy: currentOrderItem.updatedBy ?? null,
      };
    }
  }

  return null;
}

export default async function handler(req, res) {
  const timing = createServerTiming(res, "production-batch");
  try {
    req.auth = await resolveProductionBatchAuth(req);
    timing.mark("auth");

    if (req.method === "GET") {
      const batchId = typeof req.query?.batchId === "string" ? req.query.batchId.trim() : "";

      if (!batchId) {
        res.status(400).json({ error: "batchId is required." });
        return;
      }

      const snapshot = await loadProductionBatch({
        batchId,
        workspaceId: req.auth.workspaceId,
      });

      if (!snapshot) {
        res.status(404).json({ error: "Production batch not found." });
        return;
      }

      res.status(200).json(snapshot);
      return;
    }

    if (req.method === "PUT") {
      const { snapshot, colorUpdates, textColorUpdates, changedOrderItemIds: rawChangedOrderItemIds } = readJsonBody(req);
      const changedOrderItemIds = normalizeChangedOrderItemIds(rawChangedOrderItemIds);
      timing.annotate({
        scoped: Boolean(changedOrderItemIds),
        changedOrderItems: changedOrderItemIds ? changedOrderItemIds.length : null,
        snapshotOrderItems: Array.isArray(snapshot?.orderItems) ? snapshot.orderItems.length : null,
        requestBytes: Number(req.headers?.["content-length"]) || null,
      });
      timing.mark("parse");

      if (!snapshot?.batch?.id || !snapshot?.batch?.workspaceId) {
        res.status(400).json({ error: "snapshot.batch.id and snapshot.batch.workspaceId are required." });
        return;
      }

      if (snapshot.batch.workspaceId !== req.auth.workspaceId) {
        res.status(403).json({ error: "snapshot.batch.workspaceId must match the authenticated workspace." });
        return;
      }

      if (!Array.isArray(snapshot.orderItems)) {
        res.status(400).json({ error: "snapshot.orderItems must be an array." });
        return;
      }

      // A scoped save only needs the items it changes for the conflict check and merge.
      const currentSnapshot = await loadProductionBatch({
        batchId: snapshot.batch.id,
        workspaceId: req.auth.workspaceId,
        ...(changedOrderItemIds ? { orderItemIds: changedOrderItemIds } : {}),
      });

      timing.mark("conflictLoad");
      if (!currentSnapshot) {
        res.status(404).json({ error: "Production batch not found." });
        return;
      }

      const normalizedCurrentSnapshot = normalizeSnapshot(currentSnapshot);
      const revisionConflict = findRevisionConflict(snapshot, normalizedCurrentSnapshot, changedOrderItemIds);
      if (revisionConflict) {
        res.status(409).json({
          error: "Revision conflict",
          details: revisionConflict,
        });
        return;
      }

      const mergedSnapshot = restoreOmittedBuildFields(
        mergeSnapshotWithCurrentForUnchangedOrders(snapshot, normalizedCurrentSnapshot, changedOrderItemIds),
        normalizedCurrentSnapshot,
      );
      timing.mark("merge");
      const savedSnapshot = await saveProductionBatch({
        snapshot: mergedSnapshot,
        ...(colorUpdates !== undefined ? { colorUpdates } : {}),
        ...(textColorUpdates !== undefined ? { textColorUpdates } : {}),
        changedOrderItemIds,
        userId: req.auth.userId,
        mark: timing.mark,
      });

      res.status(200).json(normalizeSnapshot(savedSnapshot));
      return;
    }

    if (req.method === "POST") {
      const {
        action,
        activeOrderItemId: rawActiveOrderItemId,
        batchId: rawBatchId,
        orderItemId: rawOrderItemId,
        operation,
        orderItemIds,
      } = readJsonBody(req);
      const batchId = typeof rawBatchId === "string" ? rawBatchId.trim() : "";
      const orderItemId = typeof rawOrderItemId === "string" ? rawOrderItemId.trim() : "";
      const activeOrderItemId = typeof rawActiveOrderItemId === "string" ? rawActiveOrderItemId.trim() : null;

      if (action !== "complete" && action !== "remove-item" && action !== "selected-items" && action !== "tag-shipstation") {
        res.status(400).json({ error: "Unsupported production batch action." });
        return;
      }

      if (!batchId) {
        res.status(400).json({ error: "batchId is required." });
        return;
      }

      if (action === "tag-shipstation") {
        const snapshot = await loadTaggingSnapshot({ batchId, workspaceId: req.auth.workspaceId });
        if (!snapshot) {
          res.status(404).json({ error: "Production batch not found." });
          return;
        }
        res.status(200).json(await tagProductionBatchInShipStation({ snapshot }));
        return;
      }

      if (action === "complete") {
        const snapshot = await loadProductionBatch({ batchId, workspaceId: req.auth.workspaceId });
        if (!snapshot) {
          res.status(404).json({ error: "Production batch not found." });
          return;
        }
        // Keep the shared tag on orders that are still in the other batch.
        const keepItems = await loadOtherBatchTagItems({ workspaceId: req.auth.workspaceId, excludeBatchId: batchId });
        const shipStationCleanup = await removeProductionBatchShipStationTags({ keepItems });
        let completedSnapshot;
        try {
          completedSnapshot = await completeProductionBatch({ batchId, workspaceId: req.auth.workspaceId, userId: req.auth.userId });
          if (!completedSnapshot) throw new Error("Production batch not found after tag cleanup.");
        } catch {
          res.status(500).json({ error: "ShipStation batch tags were removed, but completion could not be confirmed. Refresh the batch to check its status before retrying." });
          return;
        }
        res.status(200).json({ ...normalizeSnapshot(completedSnapshot), shipStationCleanup });
        return;
      }

      if (action === "remove-item" && !orderItemId) {
        res.status(400).json({ error: "orderItemId is required." });
        return;
      }

      if (action === "selected-items") {
        if (!["complete", "skip", "remove"].includes(operation)
          || !Array.isArray(orderItemIds) || !orderItemIds.length
          || orderItemIds.some(id => typeof id !== "string" || !id.trim())
          || new Set(orderItemIds.map(id => id.trim())).size !== orderItemIds.length) {
          res.status(400).json({ error: "A supported operation and nonempty, unique orderItemIds are required." });
          return;
        }
        const selectedSnapshot = await mutateSelectedProductionBatchItems({
          batchId, operation, orderItemIds: orderItemIds.map(id => id.trim()),
          workspaceId: req.auth.workspaceId, userId: req.auth.userId,
        });
        if (!selectedSnapshot) {
          res.status(404).json({ error: "Production batch not found." });
          return;
        }
        const shipStationTagging = await autoTagProductionBatchRemovals({ batchId, workspaceId: req.auth.workspaceId });
        res.status(200).json({ ...normalizeSnapshot(selectedSnapshot), shipStationTagging });
        return;
      }

      const savedSnapshot = await removeProductionBatchItem({
          batchId,
          orderItemId,
          ...(typeof activeOrderItemId === "string" ? { activeOrderItemId } : {}),
          workspaceId: req.auth.workspaceId,
          userId: req.auth.userId,
        });

      if (!savedSnapshot) {
        res.status(404).json({ error: "Production batch not found." });
        return;
      }

      const shipStationTagging = await autoTagProductionBatchRemovals({ batchId, workspaceId: req.auth.workspaceId });
      res.status(200).json({ ...normalizeSnapshot(savedSnapshot), shipStationTagging });
      return;
    }

    res.setHeader("Allow", "GET, PUT, POST");
    res.status(405).json({ error: "Method not allowed." });
  } catch (error) {
    if (error?.statusCode && error?.expose) {
      res.status(error.statusCode).json({
        error: error.message,
      });
      return;
    }

    if (error?.code === "REVISION_CONFLICT") {
      res.status(409).json({
        error: error.message,
        details: error.details || null,
      });
      return;
    }

    const normalizedError = normalizeCaughtError(error);
    console.error("Production batch API error", normalizedError, error);
    res.status(500).json({
      error: normalizedError.message,
      ...(normalizedError.code ? { code: normalizedError.code } : {}),
      ...(normalizedError.details ? { details: normalizedError.details } : {}),
      ...(normalizedError.hint ? { hint: normalizedError.hint } : {}),
    });
  } finally {
    timing.finish();
  }
}
