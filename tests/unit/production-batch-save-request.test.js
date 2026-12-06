import { describe, expect, it } from "vitest";
import {
  buildProductionBatchSaveRequestSnapshot,
  restoreOmittedBuildFields,
} from "../../src/production-batch-save-request.js";

const batch = { id: "batch-1", workspaceId: "workspace-1" };
const bigBuild = (label) => ({ signature: `sig-${label}`, layout: { paths: [label.repeat(1000)] } });

describe("production batch save request snapshot", () => {
  it("sends only the changed orders on a scoped save", () => {
    const snapshot = {
      batch,
      activeOrderItemId: "order-2",
      orderItems: [
        { id: "order-1", revision: 1, cachedBuild: bigBuild("a") },
        { id: "order-2", revision: 4, cachedBuild: null },
      ],
    };

    const request = buildProductionBatchSaveRequestSnapshot(snapshot, { changedOrderItemIds: ["order-2"] });

    expect(request.orderItems.map((order) => order.id)).toEqual(["order-2"]);
    expect(request.batch).toBe(batch);
    expect(request.activeOrderItemId).toBe("order-2");
    expect(snapshot.orderItems).toHaveLength(2);
  });

  it("keeps every order on a full save but leaves out builds the server already has", () => {
    const publishedBuild = bigBuild("a");
    const snapshot = {
      batch,
      orderItems: [
        { id: "order-1", revision: 1, cachedBuild: structuredClone(publishedBuild), previousCompletedBuild: null },
        { id: "order-2", revision: 2, cachedBuild: bigBuild("new"), previousCompletedBuild: structuredClone(publishedBuild) },
        { id: "order-new", revision: null, cachedBuild: bigBuild("n") },
      ],
    };
    const publishedOrdersById = new Map([
      ["order-1", { id: "order-1", cachedBuild: publishedBuild, previousCompletedBuild: null }],
      ["order-2", { id: "order-2", cachedBuild: bigBuild("old"), previousCompletedBuild: publishedBuild }],
    ]);

    const request = buildProductionBatchSaveRequestSnapshot(snapshot, { changedOrderItemIds: null, publishedOrdersById });

    expect(request.orderItems.map((order) => order.id)).toEqual(["order-1", "order-2", "order-new"]);
    expect(request.orderItems[0]).not.toHaveProperty("cachedBuild");
    expect(request.orderItems[0]).toHaveProperty("previousCompletedBuild", null);
    expect(request.orderItems[1].cachedBuild).toEqual(bigBuild("new"));
    expect(request.orderItems[1]).not.toHaveProperty("previousCompletedBuild");
    expect(request.orderItems[2].cachedBuild).toEqual(bigBuild("n"));
    expect(snapshot.orderItems[0].cachedBuild).toEqual(publishedBuild);
  });

  it("treats a build as unchanged when only its key order differs, as after a jsonb round trip", () => {
    const published = { id: "order-1", cachedBuild: { layout: { b: 1, a: [1, { y: 2, x: 1 }] }, signature: "sig" } };
    const snapshot = { batch, orderItems: [{ id: "order-1", cachedBuild: { signature: "sig", layout: { a: [1, { x: 1, y: 2 }], b: 1 } } }] };
    const changed = { batch, orderItems: [{ id: "order-1", cachedBuild: { signature: "sig", layout: { a: [1, { x: 1, y: 3 }], b: 1 } } }] };
    const publishedOrdersById = new Map([["order-1", published]]);

    expect(buildProductionBatchSaveRequestSnapshot(snapshot, { publishedOrdersById }).orderItems[0]).not.toHaveProperty("cachedBuild");
    expect(buildProductionBatchSaveRequestSnapshot(changed, { publishedOrdersById }).orderItems[0]).toHaveProperty("cachedBuild");
  });

  it("restores left-out builds from the stored batch on the server", () => {
    const storedBuild = bigBuild("stored");
    const incoming = {
      batch,
      orderItems: [
        { id: "order-1", revision: 1 },
        { id: "order-2", revision: 2, cachedBuild: null, previousCompletedBuild: null },
        { id: "order-new", revision: null },
      ],
    };
    const current = {
      batch,
      orderItems: [
        { id: "order-1", cachedBuild: storedBuild, previousCompletedBuild: null },
        { id: "order-2", cachedBuild: storedBuild, previousCompletedBuild: storedBuild },
      ],
    };

    const restored = restoreOmittedBuildFields(incoming, current);

    expect(restored.orderItems[0]).toEqual({ id: "order-1", revision: 1, cachedBuild: storedBuild });
    expect(restored.orderItems[1]).toEqual({ id: "order-2", revision: 2, cachedBuild: null, previousCompletedBuild: null });
    expect(restored.orderItems[2]).toEqual({ id: "order-new", revision: null });
  });

  it("round-trips a full save without losing stored builds", () => {
    const storedBuild = bigBuild("stored");
    const published = { id: "order-1", revision: 3, cachedBuild: storedBuild, previousCompletedBuild: storedBuild };
    const snapshot = { batch, orderItems: [structuredClone(published)] };

    const request = buildProductionBatchSaveRequestSnapshot(snapshot, {
      publishedOrdersById: new Map([["order-1", published]]),
    });
    const wire = JSON.parse(JSON.stringify(request));
    const restored = restoreOmittedBuildFields(wire, { batch, orderItems: [published] });

    expect(JSON.stringify(wire).length).toBeLessThan(JSON.stringify(snapshot).length / 10);
    expect(restored.orderItems[0]).toEqual(published);
  });
});
