// Applies a PUT /api/production-batch request body to a mocked stored batch the way the real
// route does (api/production-batch.js): a scoped save replaces only the changed orders, and
// builds the client left out of the request are restored from the stored copy.
import { restoreOmittedBuildFields } from "../../src/production-batch-save-request.js";

export function applyProductionBatchSaveRequest(currentSnapshot, body) {
  const incoming = body?.snapshot;
  if (!incoming) {
    return currentSnapshot;
  }
  const current = currentSnapshot && Array.isArray(currentSnapshot.orderItems) ? currentSnapshot : null;
  const changedOrderItemIds = Array.isArray(body.changedOrderItemIds) ? new Set(body.changedOrderItemIds) : null;
  const incomingOrderItems = Array.isArray(incoming.orderItems) ? incoming.orderItems : [];

  let orderItems = incomingOrderItems;
  if (changedOrderItemIds && current) {
    const incomingById = new Map(incomingOrderItems.map((order) => [order.id, order]));
    orderItems = current.orderItems.map((order) => (
      changedOrderItemIds.has(order.id) && incomingById.has(order.id) ? incomingById.get(order.id) : order
    ));
    for (const order of incomingOrderItems) {
      if (changedOrderItemIds.has(order.id) && !current.orderItems.some((currentOrder) => currentOrder.id === order.id)) {
        orderItems.push(order);
      }
    }
  }

  return restoreOmittedBuildFields({ ...incoming, orderItems }, current);
}
