import { describe, expect, it, vi } from "vitest";
import {
  createScheduledOrderImportHandler,
  isAuthorizedCronRequest,
} from "../../api/cron/import-orders.js";

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    json(payload) {
      this.body = payload;
    },
  };
}

describe("Scheduled order import cron API (/api/cron/import-orders)", () => {
  it("fails closed when CRON_SECRET is missing or Authorization does not match", () => {
    expect(isAuthorizedCronRequest({ headers: {} }, {})).toEqual({
      ok: false,
      statusCode: 503,
      error: "Scheduled order import is not configured.",
    });
    expect(isAuthorizedCronRequest({ headers: { authorization: "Bearer wrong" } }, { CRON_SECRET: "super-secret-value" })).toEqual({
      ok: false,
      statusCode: 401,
      error: "Unauthorized.",
    });
    expect(isAuthorizedCronRequest({ headers: { authorization: "Bearer super-secret-value" } }, { CRON_SECRET: "super-secret-value" })).toEqual({
      ok: true,
    });
  });

  it("rejects unsupported HTTP methods with 405 and no-store caching", async () => {
    const handler = createScheduledOrderImportHandler({
      env: { CRON_SECRET: "secret-1234567890" },
    });
    const res = createResponse();
    await handler({ method: "DELETE", headers: {} }, res);

    expect(res.statusCode).toBe(405);
    expect(res.headers.Allow).toBe("GET, POST");
    expect(res.headers["Cache-Control"]).toBe("no-store");
  });

  it("returns 503 when CRON_SECRET is not configured and 401 on invalid token without calling workspaces", async () => {
    const listWorkspaces = vi.fn();

    const unconfiguredRes = createResponse();
    await createScheduledOrderImportHandler({
      env: {},
      listWorkspaces,
    })({ method: "GET", headers: { authorization: "Bearer undefined" } }, unconfiguredRes);
    expect(unconfiguredRes.statusCode).toBe(503);
    expect(listWorkspaces).not.toHaveBeenCalled();

    const unauthorizedRes = createResponse();
    await createScheduledOrderImportHandler({
      env: { CRON_SECRET: "real-secret-token" },
      listWorkspaces,
    })({ method: "GET", headers: { authorization: "Bearer bad-token" } }, unauthorizedRes);
    expect(unauthorizedRes.statusCode).toBe(401);
    expect(listWorkspaces).not.toHaveBeenCalled();
  });

  it("runs scheduled import across every workspace for GET and POST with valid CRON_SECRET", async () => {
    const listWorkspaces = vi.fn().mockResolvedValue([
      { id: "ws-1", name: "Primary Workspace" },
      { id: "ws-2", name: "Second Workspace" },
    ]);
    const runWorkspaceImport = vi.fn(async ({ workspaceId }) => ({
      workspaceId,
      jobRunId: `run-${workspaceId}`,
      status: workspaceId === "ws-2" ? "completed_with_issues" : "completed",
      etsy: { status: "completed", imported: 1, existing: 0, customizationNeeded: 0, failed: 0 },
      amazon: { status: "completed", processedShipments: 0, importedItems: 0, existingItems: 0, alreadyProcessedShipments: 0, customizationNeeded: 0, warnings: 0, failed: 0 },
      productionTags: { status: "completed", checkedOrders: 0, taggedOrders: 0, untaggedOrders: 0 },
    }));

    const handler = createScheduledOrderImportHandler({
      env: { CRON_SECRET: "cron-secret-value-123" },
      listWorkspaces,
      runWorkspaceImport,
    });

    for (const method of ["GET", "POST"]) {
      const res = createResponse();
      await handler({ method, headers: { authorization: "Bearer cron-secret-value-123" } }, res);
      expect(res.statusCode).toBe(200);
      expect(res.headers["Cache-Control"]).toBe("no-store");
      expect(res.body).toMatchObject({
        job: "scheduled_order_import",
        status: "completed_with_issues",
        workspaces: [
          expect.objectContaining({ workspaceId: "ws-1", status: "completed" }),
          expect.objectContaining({ workspaceId: "ws-2", status: "completed_with_issues" }),
        ],
      });
    }
  });

  it("returns 500 when every workspace fails or workspace lookup throws without leaking secrets", async () => {
    const secretError = "postgresql://secret-password@host/db";
    const logError = vi.fn();

    const failedRes = createResponse();
    await createScheduledOrderImportHandler({
      env: { CRON_SECRET: "cron-secret-value-123" },
      listWorkspaces: vi.fn().mockResolvedValue([{ id: "ws-1" }]),
      runWorkspaceImport: vi.fn().mockResolvedValue({
        workspaceId: "ws-1",
        status: "failed",
        etsy: { status: "failed", code: "temporary" },
        amazon: { status: "failed", code: "temporary" },
        productionTags: { status: "failed", code: "production_tags_failed" },
      }),
    })({ method: "GET", headers: { authorization: "Bearer cron-secret-value-123" } }, failedRes);
    expect(failedRes.statusCode).toBe(500);
    expect(failedRes.body.status).toBe("failed");

    const crashRes = createResponse();
    await createScheduledOrderImportHandler({
      env: { CRON_SECRET: "cron-secret-value-123" },
      listWorkspaces: vi.fn().mockRejectedValue(new Error(secretError)),
      logError,
    })({ method: "GET", headers: { authorization: "Bearer cron-secret-value-123" } }, crashRes);
    expect(crashRes.statusCode).toBe(500);
    expect(crashRes.body).toEqual({ error: "Unable to run scheduled order import." });
    expect(JSON.stringify(crashRes.body)).not.toContain(secretError);
  });
});
