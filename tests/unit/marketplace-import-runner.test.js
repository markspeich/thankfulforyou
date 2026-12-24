import { describe, expect, it, vi } from "vitest";
import { EtsyImportError } from "../../api/_lib/etsy-import-service.js";
import { AmazonImportError } from "../../api/_lib/amazon-import-service.js";
import { ShipStationError } from "../../api/_lib/shipstation-client.js";
import { ShipStationV1Error } from "../../api/_lib/shipstation-v1-client.js";
import {
  deriveScheduledImportStatus,
  runScheduledMarketplaceImportForWorkspace,
  SCHEDULED_ORDER_IMPORT_JOB_NAME,
} from "../../api/_lib/marketplace-import-runner.js";

function baseDependencies(overrides = {}) {
  return {
    loadPresetSnapshot: vi.fn().mockResolvedValue({
      snapshot: {
        defaultPresetId: "preset-default",
        presets: [
          {
            id: "preset-listing",
            listingAssignments: [{ listingId: "12345" }],
          },
        ],
      },
    }),
    listWorkspaceFonts: vi.fn().mockResolvedValue([
      { id: "font-skywalk", display_name: "Skywalk" },
    ]),
    listWorkspaceFontAliases: vi.fn().mockResolvedValue([
      { aliasName: "Lemonade", normalizedAlias: "lemonade", fontId: "font-skywalk" },
    ]),
    etsyStore: {
      getEtsyConnection: vi.fn().mockResolvedValue({ status: "connected" }),
    },
    amazonStore: {},
    checkOrderAlerts: vi.fn().mockResolvedValue({ raised: 1, cleared: 0 }),
    triggerShipStationStoreRefresh: vi.fn().mockResolvedValue({
      storeIds: ["10"],
      refreshedAllStores: true,
      waitForSettlement: vi.fn().mockResolvedValue({
        status: "completed",
        refreshedAllStores: true,
        storeStatuses: [{ storeId: "10", refreshStatus: "Completed" }],
        waitedMs: 1200,
      }),
    }),
    refreshOrderProductionTags: vi.fn().mockResolvedValue({
      checkedOrders: 2,
      taggedOrders: 1,
      untaggedOrders: 1,
    }),
    applyGlueNeededShipStationTags: vi.fn().mockResolvedValue({
      tagName: "Glue Needed",
      checkedShipments: 2,
      alreadyTaggedShipments: 1,
      taggedShipments: 1,
      failedShipments: 0,
    }),
    recordBackgroundJobRun: vi.fn().mockResolvedValue({ id: "run-1" }),
    ...overrides,
  };
}

describe("Scheduled marketplace import runner", () => {
  it("runs Etsy import, Amazon import, and ShipStation production-tag refresh in order using shared enrichment context", async () => {
    const order = [];
    const etsyRelease = vi.fn(async () => { order.push("etsy:release"); });
    const amazonRelease = vi.fn(async () => { order.push("amazon:release"); });
    let capturedLookup;

    const etsyServiceFactory = vi.fn(({ getPresetIdForListingId, enrichItem }) => {
      capturedLookup = getPresetIdForListingId;
      expect(typeof enrichItem).toBe("function");
      return {
        prepare: vi.fn(async ({ workspaceId, userId }) => {
          expect(workspaceId).toBe("ws-1");
          expect(userId).toBeNull();
          order.push("etsy:prepare");
          return {
            run: async () => {
              order.push("etsy:run");
              return { type: "complete", imported: 3, existing: 1, customizationNeeded: 0, failed: 0 };
            },
            release: etsyRelease,
          };
        }),
      };
    });

    const amazonServiceFactory = vi.fn(({ enrichItem }) => {
      expect(typeof enrichItem).toBe("function");
      return {
        prepare: vi.fn(async ({ workspaceId, userId }) => {
          expect(workspaceId).toBe("ws-1");
          expect(userId).toBeNull();
          order.push("amazon:prepare");
          return {
            run: async () => {
              order.push("amazon:run");
              return {
                type: "complete",
                processedShipments: 2,
                importedItems: 2,
                existingItems: 0,
                alreadyProcessedShipments: 0,
                customizationNeeded: 1,
                warnings: 0,
                failed: 0,
              };
            },
            release: amazonRelease,
          };
        }),
      };
    });

    const dependencies = baseDependencies({
      triggerShipStationStoreRefresh: vi.fn(async () => {
        order.push("shipstation:refresh:trigger");
        return {
          storeIds: ["10"],
          refreshedAllStores: true,
          waitForSettlement: vi.fn(async () => {
            order.push("shipstation:refresh:settle");
            return {
              status: "completed",
              refreshedAllStores: true,
              storeStatuses: [{ storeId: "10", refreshStatus: "Completed" }],
              waitedMs: 1200,
            };
          }),
        };
      }),
      refreshOrderProductionTags: vi.fn(async ({ workspaceId }) => {
        expect(workspaceId).toBe("ws-1");
        order.push("tags:refresh");
        return { checkedOrders: 4, taggedOrders: 3, untaggedOrders: 1 };
      }),
      applyGlueNeededShipStationTags: vi.fn(async ({ workspaceId }) => {
        expect(workspaceId).toBe("ws-1");
        order.push("tags:glue-needed");
        return {
          tagName: "Glue Needed",
          checkedShipments: 5,
          alreadyTaggedShipments: 2,
          taggedShipments: 2,
          failedShipments: 0,
        };
      }),
    });

    const timestamps = [
      new Date("2026-12-16T19:00:00.000Z"),
      new Date("2026-12-16T19:00:05.500Z"),
    ];
    let clockIndex = 0;

    const result = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      etsyServiceFactory,
      amazonServiceFactory,
      itemEnricherFactory: vi.fn(() => (item) => item),
      dependencies,
      clock: () => timestamps[Math.min(clockIndex++, timestamps.length - 1)],
      waitUntil: vi.fn(),
    });

    expect(order).toEqual([
      "shipstation:refresh:trigger",
      "etsy:prepare",
      "etsy:run",
      "shipstation:refresh:settle",
      "amazon:prepare",
      "amazon:run",
      "amazon:release",
      "tags:refresh",
      "tags:glue-needed",
    ]);
    expect(capturedLookup("12345")).toBe("preset-listing");
    expect(capturedLookup("99999")).toBe("preset-default");
    expect(dependencies.loadPresetSnapshot).toHaveBeenCalledTimes(1);
    expect(dependencies.listWorkspaceFonts).toHaveBeenCalledTimes(1);
    expect(dependencies.listWorkspaceFontAliases).toHaveBeenCalledTimes(1);

    expect(result).toEqual({
      workspaceId: "ws-1",
      jobRunId: "run-1",
      status: "completed",
      startedAt: "2026-12-16T19:00:00.000Z",
      finishedAt: "2026-12-16T19:00:05.500Z",
      durationMs: 5500,
      shipStationRefresh: {
        status: "completed",
        refreshedAllStores: true,
        storeStatuses: [{ storeId: "10", refreshStatus: "Completed" }],
        waitedMs: 1200,
      },
      etsy: { status: "completed", imported: 3, existing: 1, customizationNeeded: 0, failed: 0 },
      amazon: {
        status: "completed",
        processedShipments: 2,
        importedItems: 2,
        existingItems: 0,
        alreadyProcessedShipments: 0,
        customizationNeeded: 1,
        warnings: 0,
        failed: 0,
      },
      orderAlerts: { status: "completed", raised: 1, cleared: 0 },
      productionTags: { status: "completed", checkedOrders: 4, taggedOrders: 3, untaggedOrders: 1 },
      glueNeededTags: {
        status: "completed",
        checkedShipments: 5,
        alreadyTaggedShipments: 2,
        taggedShipments: 2,
        failedShipments: 0,
      },
    });

    expect(dependencies.recordBackgroundJobRun).toHaveBeenCalledWith(expect.objectContaining({
      jobName: SCHEDULED_ORDER_IMPORT_JOB_NAME,
      workspaceId: "ws-1",
      status: "completed",
      durationMs: 5500,
    }));
  });

  it("reports a failed personalization check without failing the import", async () => {
    const result = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      dependencies: baseDependencies({ checkOrderAlerts: vi.fn().mockRejectedValue(new Error("database")) }),
      etsyServiceFactory: () => ({ prepare: async () => ({ run: async () => ({}), release: async () => {} }) }),
      amazonServiceFactory: () => ({ prepare: async () => ({ run: async () => ({}), release: async () => {} }) }),
      waitUntil: vi.fn(),
      logError: vi.fn(),
    });
    expect(result.status).toBe("completed_with_issues");
    expect(result.amazon.status).toBe("completed");
    expect(result.orderAlerts).toEqual({ status: "failed", code: "order_alerts_failed" });
  });

  it("isolates Etsy reconnect_required and still runs Amazon import and ShipStation tag refresh", async () => {
    const etsyServiceFactory = vi.fn();
    const amazonServiceFactory = vi.fn(() => ({
      prepare: async () => ({
        run: async () => ({ processedShipments: 1, importedItems: 1, existingItems: 0, alreadyProcessedShipments: 0, customizationNeeded: 0, warnings: 0, failed: 0 }),
        release: vi.fn(),
      }),
    }));
    const dependencies = baseDependencies({
      etsyStore: {
        getEtsyConnection: vi.fn().mockResolvedValue({ status: "reconnect_required" }),
      },
    });

    const result = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      etsyServiceFactory,
      amazonServiceFactory,
      itemEnricherFactory: vi.fn(() => (item) => item),
      dependencies,
      waitUntil: vi.fn(),
    });

    expect(etsyServiceFactory).not.toHaveBeenCalled();
    expect(result.status).toBe("completed_with_issues");
    expect(result.etsy).toEqual({ status: "skipped", reason: "reconnect_required" });
    expect(result.amazon.status).toBe("completed");
    expect(result.productionTags.status).toBe("completed");
    expect(result.glueNeededTags.status).toBe("completed");
  });

  it("treats concurrent import locks as clean skips and releases locks on errors", async () => {
    const etsyRelease = vi.fn();
    const amazonRelease = vi.fn();
    const etsyServiceFactory = vi.fn(() => ({
      prepare: async () => {
        throw new EtsyImportError("import_in_progress", "An Etsy import is already in progress.", 409);
      },
    }));
    const amazonServiceFactory = vi.fn(() => ({
      prepare: async () => {
        throw new AmazonImportError("import_in_progress", "An Amazon import is already in progress.", 409);
      },
    }));

    const skipped = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      etsyServiceFactory,
      amazonServiceFactory,
      itemEnricherFactory: vi.fn(() => (item) => item),
      dependencies: baseDependencies(),
      waitUntil: vi.fn(),
    });

    expect(skipped.status).toBe("completed");
    expect(skipped.etsy).toEqual({ status: "skipped", reason: "import_in_progress" });
    expect(skipped.amazon).toEqual({ status: "skipped", reason: "import_in_progress" });
    expect(skipped.productionTags.status).toBe("completed");
    expect(skipped.glueNeededTags.status).toBe("completed");

    const logError = vi.fn();
    const failing = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      etsyServiceFactory: vi.fn(() => ({
        prepare: async () => ({
          run: async () => { throw Object.assign(new Error("raw-secret-etsy"), { code: "temporary" }); },
          release: etsyRelease,
        }),
      })),
      amazonServiceFactory: vi.fn(() => ({
        prepare: async () => ({
          run: async () => { throw new ShipStationError("rate_limited", { statusCode: 429 }); },
          release: amazonRelease,
        }),
      })),
      itemEnricherFactory: vi.fn(() => (item) => item),
      dependencies: baseDependencies({
        refreshOrderProductionTags: vi.fn().mockRejectedValue(Object.assign(new Error("shipstation-502"), { statusCode: 502 })),
        applyGlueNeededShipStationTags: vi.fn().mockRejectedValue(Object.assign(new Error("raw-secret-glue"), { statusCode: 502 })),
        recordBackgroundJobRun: vi.fn().mockRejectedValue(new Error("db-log-down")),
      }),
      waitUntil: vi.fn(),
      logError,
    });

    expect(etsyRelease).toHaveBeenCalledTimes(1);
    expect(amazonRelease).toHaveBeenCalledTimes(1);
    expect(failing.status).toBe("failed");
    expect(failing.etsy).toEqual({ status: "failed", code: "temporary" });
    expect(failing.amazon).toEqual({ status: "failed", code: "rate_limited" });
    expect(failing.productionTags).toEqual({ status: "failed", code: "shipstation_unavailable" });
    expect(failing.glueNeededTags).toEqual({ status: "failed", code: "shipstation_unavailable" });
    expect(failing.jobRunId).toBeNull();
    expect(JSON.stringify(failing)).not.toContain("raw-secret-etsy");
    expect(JSON.stringify(failing)).not.toContain("raw-secret-glue");
  });

  it("handles skipped and partial glueNeededTags outcomes cleanly", async () => {
    const etsyServiceFactory = vi.fn(() => ({
      prepare: async () => ({
        run: async () => ({ imported: 0, existing: 0, customizationNeeded: 0, failed: 0 }),
        release: vi.fn(),
      }),
    }));
    const amazonServiceFactory = vi.fn(() => ({
      prepare: async () => ({
        run: async () => ({ processedShipments: 0, importedItems: 0, existingItems: 0, alreadyProcessedShipments: 0, customizationNeeded: 0, warnings: 0, failed: 0 }),
        release: vi.fn(),
      }),
    }));

    const unconfigured = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      etsyServiceFactory,
      amazonServiceFactory,
      itemEnricherFactory: vi.fn(() => (item) => item),
      dependencies: baseDependencies({
        applyGlueNeededShipStationTags: vi.fn().mockRejectedValue(Object.assign(new Error("missing key"), { statusCode: 503 })),
      }),
      waitUntil: vi.fn(),
    });
    expect(unconfigured.status).toBe("completed");
    expect(unconfigured.glueNeededTags).toEqual({
      status: "skipped",
      reason: "shipstation_not_configured",
    });

    const partial = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      etsyServiceFactory,
      amazonServiceFactory,
      itemEnricherFactory: vi.fn(() => (item) => item),
      dependencies: baseDependencies({
        applyGlueNeededShipStationTags: vi.fn().mockResolvedValue({
          tagName: "Glue Needed",
          checkedShipments: 3,
          alreadyTaggedShipments: 1,
          taggedShipments: 1,
          failedShipments: 1,
        }),
      }),
      waitUntil: vi.fn(),
    });
    expect(partial.status).toBe("completed_with_issues");
    expect(partial.glueNeededTags).toEqual({
      status: "completed_with_issues",
      checkedShipments: 3,
      alreadyTaggedShipments: 1,
      taggedShipments: 1,
      failedShipments: 1,
    });
  });

  it("skips ShipStation v1 refresh cleanly when unconfigured and isolates refresh errors without blocking imports", async () => {
    const etsyServiceFactory = vi.fn(() => ({
      prepare: async () => ({
        run: async () => ({ imported: 1, existing: 0, customizationNeeded: 0, failed: 0 }),
        release: vi.fn(),
      }),
    }));
    const amazonServiceFactory = vi.fn(() => ({
      prepare: async () => ({
        run: async () => ({ processedShipments: 1, importedItems: 1, existingItems: 0, alreadyProcessedShipments: 0, customizationNeeded: 0, warnings: 0, failed: 0 }),
        release: vi.fn(),
      }),
    }));

    const unconfigured = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      etsyServiceFactory,
      amazonServiceFactory,
      itemEnricherFactory: vi.fn(() => (item) => item),
      dependencies: baseDependencies({
        triggerShipStationStoreRefresh: vi.fn().mockRejectedValue(new ShipStationV1Error("configuration")),
      }),
      waitUntil: vi.fn(),
    });
    expect(unconfigured.status).toBe("completed");
    expect(unconfigured.shipStationRefresh).toEqual({
      status: "skipped",
      reason: "shipstation_v1_not_configured",
    });

    const refreshFailed = await runScheduledMarketplaceImportForWorkspace({
      workspaceId: "ws-1",
      etsyServiceFactory,
      amazonServiceFactory,
      itemEnricherFactory: vi.fn(() => (item) => item),
      dependencies: baseDependencies({
        triggerShipStationStoreRefresh: vi.fn().mockRejectedValue(new ShipStationV1Error("request_failed", { statusCode: 401 })),
      }),
      waitUntil: vi.fn(),
      logError: vi.fn(),
    });
    expect(refreshFailed.status).toBe("completed_with_issues");
    expect(refreshFailed.shipStationRefresh).toEqual({
      status: "failed",
      code: "request_failed",
    });
    expect(refreshFailed.etsy.status).toBe("completed");
    expect(refreshFailed.amazon.status).toBe("completed");
    expect(refreshFailed.productionTags.status).toBe("completed");
  });

  it("derives overall status accurately across mixed outcomes", () => {
    expect(deriveScheduledImportStatus({
      etsy: { status: "skipped", reason: "etsy_not_connected" },
      amazon: { status: "skipped", reason: "shipstation_not_configured" },
      productionTags: { status: "skipped", reason: "shipstation_not_configured" },
      glueNeededTags: { status: "skipped", reason: "shipstation_not_configured" },
    })).toBe("completed");

    expect(deriveScheduledImportStatus({
      etsy: { status: "failed", code: "temporary" },
      amazon: { status: "completed" },
      productionTags: { status: "completed" },
      glueNeededTags: { status: "completed" },
    })).toBe("completed_with_issues");

    expect(deriveScheduledImportStatus({
      etsy: { status: "completed" },
      amazon: { status: "completed" },
      productionTags: { status: "completed" },
      glueNeededTags: { status: "completed_with_issues" },
    })).toBe("completed_with_issues");

    expect(deriveScheduledImportStatus({
      etsy: { status: "failed", code: "temporary" },
      amazon: { status: "failed", code: "temporary" },
      productionTags: { status: "failed", code: "production_tags_failed" },
    })).toBe("failed");

    expect(deriveScheduledImportStatus({
      etsy: { status: "failed", code: "temporary" },
      amazon: { status: "failed", code: "temporary" },
      productionTags: { status: "failed", code: "production_tags_failed" },
      glueNeededTags: { status: "failed", code: "glue_needed_tags_failed" },
    })).toBe("failed");
  });
});
