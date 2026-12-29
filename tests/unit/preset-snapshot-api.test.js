import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadPresetSnapshotMock = vi.fn();
const savePresetSnapshotMock = vi.fn();
const deleteSizeGuideMock = vi.fn();
const deletePresetMock = vi.fn();
const resolveAuthMock = vi.fn();
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

vi.mock("../../api/_lib/preset-store.js", () => ({
  loadPresetSnapshot: loadPresetSnapshotMock,
  savePresetSnapshot: savePresetSnapshotMock,
  deleteSizeGuide: deleteSizeGuideMock,
  deletePreset: deletePresetMock,
}));
vi.mock("../../api/_lib/production-batch-auth.js", () => ({ resolveProductionBatchAuth: resolveAuthMock }));

function createResponseRecorder() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  loadPresetSnapshotMock.mockReset();
  savePresetSnapshotMock.mockReset();
  deleteSizeGuideMock.mockReset();
  deletePresetMock.mockReset();
  resolveAuthMock.mockReset().mockResolvedValue({ userId: "user-1", workspaceId: WORKSPACE_ID });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("preset snapshot api", () => {
  it("returns 404 when no remote preset snapshot exists", async () => {
    loadPresetSnapshotMock.mockResolvedValue(null);
    const { default: handler } = await import("../../api/preset-snapshot.js");
    const response = createResponseRecorder();

    await handler({ method: "GET", query: { workspaceKey: "primary" } }, response);

    expect(response.statusCode).toBe(404);
    expect(response.body).toEqual({ error: "Preset snapshot not found." });
  });

  it("validates put payloads before saving", async () => {
    const { default: handler } = await import("../../api/preset-snapshot.js");
    const response = createResponseRecorder();

    await handler({
      method: "PUT",
      body: {
        workspaceKey: "primary",
        snapshot: { version: 1, presets: [] },
      },
    }, response);

    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({ error: "snapshot.version, snapshot.defaultPresetId, and snapshot.presets are required." });
  });

  it("saves valid preset snapshots", async () => {
    const snapshot = {
      version: 1,
      defaultPresetId: "preset-a1f4c8e2b601",
      presets: [{ id: "preset-a1f4c8e2b601", name: "All Candlepin" }],
    };
    savePresetSnapshotMock.mockResolvedValue({
      workspaceKey: "primary",
      snapshot,
      updatedAt: "2026-05-25T00:00:00.000Z",
    });
    const { default: handler } = await import("../../api/preset-snapshot.js");
    const response = createResponseRecorder();

    await handler({
      method: "PUT",
      body: {
        workspaceKey: "primary",
        snapshot,
      },
    }, response);

    expect(savePresetSnapshotMock).toHaveBeenCalledWith(WORKSPACE_ID, snapshot);
    expect(response.statusCode).toBe(200);
    expect(response.body.snapshot).toEqual(snapshot);
  });

  it("reports the database's message when a save fails with a plain error object", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    savePresetSnapshotMock.mockRejectedValue({ code: "23505", message: "duplicate key value" });
    const { default: handler } = await import("../../api/preset-snapshot.js");
    const response = createResponseRecorder();

    await handler({
      method: "PUT",
      body: { workspaceKey: "primary", snapshot: { version: 1, defaultPresetId: "preset-a", presets: [] } },
    }, response);

    expect(response.statusCode).toBe(500);
    expect(response.body).toEqual({ error: "duplicate key value" });
  });

  it.each([
    { method: "GET", query: { workspaceKey: "primary" } },
    { method: "PUT", body: { snapshot: { version: 1, defaultPresetId: "preset-a", presets: [] } } },
    { method: "DELETE", query: { sizeGuideId: "size-a" } },
    { method: "DELETE", query: { presetId: "preset-a" } },
  ])("refuses $method without a signed-in operator", async (request) => {
    resolveAuthMock.mockRejectedValue(Object.assign(new Error("Authentication required."), { statusCode: 401, expose: true }));
    const { default: handler } = await import("../../api/preset-snapshot.js");
    const response = createResponseRecorder();

    await handler(request, response);

    expect(response.statusCode).toBe(401);
    expect(loadPresetSnapshotMock).not.toHaveBeenCalled();
    expect(savePresetSnapshotMock).not.toHaveBeenCalled();
    expect(deleteSizeGuideMock).not.toHaveBeenCalled();
    expect(deletePresetMock).not.toHaveBeenCalled();
  });

  it("deletes a preset in the operator's workspace", async () => {
    const { default: handler } = await import("../../api/preset-snapshot.js");
    const response = createResponseRecorder();

    await handler({ method: "DELETE", query: { presetId: "preset-a" } }, response);

    expect(response.statusCode).toBe(200);
    expect(deletePresetMock).toHaveBeenCalledWith(WORKSPACE_ID, "preset-a");
    expect(deleteSizeGuideMock).not.toHaveBeenCalled();
  });

  it("deletes a size guide in the operator's workspace", async () => {
    const { default: handler } = await import("../../api/preset-snapshot.js");
    const response = createResponseRecorder();

    await handler({ method: "DELETE", query: { sizeGuideId: "size-a" } }, response);

    expect(response.statusCode).toBe(200);
    expect(deleteSizeGuideMock).toHaveBeenCalledWith(WORKSPACE_ID, "size-a");
  });
});
