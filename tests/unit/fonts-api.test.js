import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resolveProductionBatchAuthMock = vi.fn();
const listWorkspaceFontsMock = vi.fn();
const createWorkspaceFontMock = vi.fn();
const replaceWorkspaceFontMock = vi.fn();
const updateWorkspaceFontSettingsMock = vi.fn();
const archiveWorkspaceFontMock = vi.fn();
const restoreWorkspaceFontMock = vi.fn();

vi.mock("../../api/_lib/production-batch-auth.js", () => ({
  resolveProductionBatchAuth: resolveProductionBatchAuthMock,
  readBearerToken: () => "token-1",
}));

vi.mock("../../api/_lib/font-store.js", () => ({
  listWorkspaceFonts: listWorkspaceFontsMock,
  createWorkspaceFont: createWorkspaceFontMock,
  replaceWorkspaceFont: replaceWorkspaceFontMock,
  updateWorkspaceFontSettings: updateWorkspaceFontSettingsMock,
  archiveWorkspaceFont: archiveWorkspaceFontMock,
  restoreWorkspaceFont: restoreWorkspaceFontMock,
  createFontStoreError: (statusCode, message) => Object.assign(new Error(message), { statusCode, expose: true }),
}));

vi.mock("../../api/_lib/todo-store.js", () => ({
  createTodoStore: () => ({ getMember: async ({ userId }) => ({ id: `person-${userId}` }) }),
}));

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
  resolveProductionBatchAuthMock.mockReset();
  listWorkspaceFontsMock.mockReset();
  createWorkspaceFontMock.mockReset();
  replaceWorkspaceFontMock.mockReset();
  updateWorkspaceFontSettingsMock.mockReset();
  archiveWorkspaceFontMock.mockReset();
  restoreWorkspaceFontMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fonts api route", () => {
  it("lists workspace fonts for authenticated operators", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    listWorkspaceFontsMock.mockResolvedValue([{ id: "font-1", display_name: "Clinic Sans" }]);
    const { default: handler } = await import("../../api/fonts.js");
    const response = createResponseRecorder();

    await handler({
      method: "GET",
      headers: { authorization: "Bearer token-1" },
      query: { includeArchived: "true" },
    }, response);

    expect(listWorkspaceFontsMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      includeArchived: true,
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ fonts: [{ id: "font-1", display_name: "Clinic Sans" }] });
  });

  it("rejects create requests without upload data", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    const { default: handler } = await import("../../api/fonts.js");
    const response = createResponseRecorder();

    await handler({
      method: "POST",
      headers: { authorization: "Bearer token-1" },
      body: { displayName: "Clinic Sans" },
    }, response);

    expect(createWorkspaceFontMock).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual({ error: "Font upload must include a file." });
  });

  it("archives any font regardless of its stable id", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    archiveWorkspaceFontMock.mockResolvedValue({ id: "candlepin", archived_at: "2026-08-05T00:00:00Z" });
    const { default: handler } = await import("../../api/fonts.js");
    const response = createResponseRecorder();

    await handler({
      method: "PATCH",
      headers: { authorization: "Bearer token-1" },
      query: { fontId: "candlepin" }, body: { lifecycle: "archive" },
    }, response);

    expect(archiveWorkspaceFontMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      fontId: "candlepin",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.font.archived_at).toBeTruthy();
  });

  it("restores an archived font", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    restoreWorkspaceFontMock.mockResolvedValue({ id: "candlepin", archived_at: null });
    const { default: handler } = await import("../../api/fonts.js"); const response = createResponseRecorder();
    await handler({ method: "PATCH", headers: {}, query: { fontId: "candlepin" }, body: { lifecycle: "restore" } }, response);
    expect(restoreWorkspaceFontMock).toHaveBeenCalledWith({ workspaceId: "workspace-1", fontId: "candlepin" });
    expect(response.body).toEqual({ font: { id: "candlepin", archived_at: null } });
  });

  it("routes seeded font replacement requests to the store", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    replaceWorkspaceFontMock.mockResolvedValue({
      id: "candlepin",
      display_name: "Candlepin Shop Version",
      version: 2,
    });
    const { default: handler } = await import("../../api/fonts.js");
    const response = createResponseRecorder();
    const file = { name: "Candlepin-Shop.otf", size: 100, buffer: [1, 2, 3] };

    await handler({
      method: "PUT",
      headers: { authorization: "Bearer token-1" },
      query: { fontId: "candlepin" },
      body: { file },
    }, response);

    expect(replaceWorkspaceFontMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      fontId: "candlepin",
      file,
      personId: "person-user-1",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      font: {
        id: "candlepin",
        display_name: "Candlepin Shop Version",
        version: 2,
      },
    });
  });

  it("updates the font bridging setting without requiring a file upload", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    updateWorkspaceFontSettingsMock.mockResolvedValue({
      id: "connected-script",
      display_name: "Connected Script",
      bridging_enabled: false,
    });
    const { default: handler } = await import("../../api/fonts.js");
    const response = createResponseRecorder();

    await handler({
      method: "PATCH",
      headers: { authorization: "Bearer token-1" },
      query: { fontId: "connected-script" },
      body: { bridgingEnabled: false },
    }, response);

    expect(updateWorkspaceFontSettingsMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      fontId: "connected-script",
      bridgingEnabled: false,
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      font: {
        id: "connected-script",
        display_name: "Connected Script",
        bridging_enabled: false,
      },
    });
  });

  it("updates the font display name without requiring a file upload", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    updateWorkspaceFontSettingsMock.mockResolvedValue({
      id: "connected-script",
      display_name: "Connected Script Display",
      bridging_enabled: true,
    });
    const { default: handler } = await import("../../api/fonts.js");
    const response = createResponseRecorder();

    await handler({
      method: "PATCH",
      headers: { authorization: "Bearer token-1" },
      query: { fontId: "connected-script" },
      body: { displayName: " Connected Script Display ", bridgingEnabled: true },
    }, response);

    expect(updateWorkspaceFontSettingsMock).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      fontId: "connected-script",
      displayName: "Connected Script Display",
      bridgingEnabled: true,
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      font: {
        id: "connected-script",
        display_name: "Connected Script Display",
        bridging_enabled: true,
      },
    });
  });
  it("returns 405 for unsupported methods", async () => {
    resolveProductionBatchAuthMock.mockResolvedValue({ userId: "user-1", workspaceId: "workspace-1" });
    const { default: handler } = await import("../../api/fonts.js");
    const response = createResponseRecorder();

    await handler({ method: "OPTIONS", headers: {}, query: {} }, response);

    expect(response.statusCode).toBe(405);
    expect(response.headers.Allow).toBe("GET, POST, PUT, PATCH");
    expect(response.body).toEqual({ error: "Method not allowed." });
  });
});
