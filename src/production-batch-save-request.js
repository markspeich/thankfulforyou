// Shapes the body of a production batch save so it stays under the hosting platform's
// request size limit (Vercel rejects function request bodies over 4.5 MB with HTTP 413).
//
// Two reductions, both safe because the server fills the gaps from its own stored copy:
// - A partial save (changedOrderItemIds is an array) sends only the changed orders. The
//   server already ignores incoming data for every other order.
// - A stored build (cachedBuild / previousCompletedBuild) that still equals the order's last
//   published copy is left out. The server restores it from the stored design; the revision
//   check guarantees that copy is the one this client last saw.

export const OMITTABLE_BUILD_FIELDS = Object.freeze(["cachedBuild", "previousCompletedBuild"]);

// Deep equality that ignores object key order: builds round-trip through Postgres jsonb,
// which stores object keys in its own order.
function sameJsonValue(first, second) {
  if (first === second) {
    return true;
  }
  if (first === null || second === null || typeof first !== "object" || typeof second !== "object") {
    return false;
  }
  if (Array.isArray(first) !== Array.isArray(second)) {
    return false;
  }
  if (Array.isArray(first)) {
    return first.length === second.length && first.every((value, index) => sameJsonValue(value, second[index]));
  }
  const firstKeys = Object.keys(first).filter((key) => first[key] !== undefined);
  const secondKeys = Object.keys(second).filter((key) => second[key] !== undefined);
  return firstKeys.length === secondKeys.length
    && firstKeys.every((key) => Object.hasOwn(second, key) && sameJsonValue(first[key], second[key]));
}

export function buildProductionBatchSaveRequestSnapshot(snapshot, { changedOrderItemIds = null, publishedOrdersById = new Map() } = {}) {
  if (!snapshot || !Array.isArray(snapshot.orderItems)) {
    return snapshot;
  }

  const changedOrderItemIdSet = Array.isArray(changedOrderItemIds) ? new Set(changedOrderItemIds) : null;
  const orderItems = snapshot.orderItems
    .filter((orderItem) => !changedOrderItemIdSet || changedOrderItemIdSet.has(orderItem?.id))
    .map((orderItem) => {
      const published = orderItem?.id ? publishedOrdersById.get(orderItem.id) : null;
      if (!published) {
        return orderItem;
      }
      const trimmed = { ...orderItem };
      for (const field of OMITTABLE_BUILD_FIELDS) {
        if (trimmed[field] != null && sameJsonValue(trimmed[field], published[field])) {
          delete trimmed[field];
        }
      }
      return trimmed;
    });

  return { ...snapshot, orderItems };
}

// Server side: restore build fields the client left out, from the stored batch.
export function restoreOmittedBuildFields(snapshot, currentSnapshot) {
  if (!snapshot || !Array.isArray(snapshot.orderItems)) {
    return snapshot;
  }

  const currentById = new Map(
    (Array.isArray(currentSnapshot?.orderItems) ? currentSnapshot.orderItems : [])
      .filter((orderItem) => typeof orderItem?.id === "string")
      .map((orderItem) => [orderItem.id, orderItem]),
  );

  return {
    ...snapshot,
    orderItems: snapshot.orderItems.map((orderItem) => {
      const current = orderItem ? currentById.get(orderItem.id) : null;
      const restorable = OMITTABLE_BUILD_FIELDS.filter((field) => !Object.hasOwn(orderItem, field) && current?.[field] != null);
      if (!restorable.length) {
        return orderItem;
      }
      const restored = { ...orderItem };
      for (const field of restorable) {
        restored[field] = current[field];
      }
      return restored;
    }),
  };
}
