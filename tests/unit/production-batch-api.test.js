import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("production batch api client", () => {
  it("tags the whole saved batch with authentication and preserves partial results", async () => {
    const payload = { tagName: "Current Production Batch", taggedOrders: 2, removedTags: 1, unmatchedOrders: ["missing"], failures: [] };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => payload });
    vi.stubGlobal("fetch", fetchMock);
    const { tagProductionBatchInShipStation } = await import("../../src/production-batch-api.js");
    await expect(tagProductionBatchInShipStation("batch-1", { accessToken: "token" })).resolves.toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith("/api/production-batch", expect.objectContaining({
      method: "POST", body: JSON.stringify({ action: "tag-shipstation", batchId: "batch-1" }),
      headers: expect.objectContaining({ Authorization: "Bearer token" }),
    }));
  });
  it("preserves tag action authentication failures for session refresh", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: "Authentication required." }) }));
    const { tagProductionBatchInShipStation } = await import("../../src/production-batch-api.js");
    await expect(tagProductionBatchInShipStation("batch-1")).rejects.toMatchObject({ status: 401 });
  });
  it("sends only the selected item ids and operation and preserves conflict status", async () => {
    let sent;
    vi.stubGlobal("fetch", async (url, options) => {
      sent = { url, ...options };
      return { ok: false, status: 409, json: async () => ({ error: "Selection changed." }) };
    });
    const { mutateSelectedProductionBatchItems } = await import("../../src/production-batch-api.js");
    await expect(mutateSelectedProductionBatchItems("batch-1", "complete", ["item-2"], { accessToken: "token" }))
      .rejects.toMatchObject({ message: "Selection changed.", status: 409 });
    expect(JSON.parse(sent.body)).toEqual({ action: "selected-items", batchId: "batch-1", operation: "complete", orderItemIds: ["item-2"] });
    expect(sent.headers.Authorization).toBe("Bearer token");
  });
  it("preserves unauthorized response status for session recovery", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: "Access denied." }),
    }));
    const { fetchBatchSession } = await import("../../src/production-batch-api.js");

    await expect(fetchBatchSession("expired-token"))
      .rejects.toMatchObject({ message: "Access denied.", status: 401 });
  });

  it("loads the batch session payload", async () => {
    const payload = {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1", name: "Thankful For You" },
      batch: { id: "batch-1", workspaceId: "workspace-1" },
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => payload,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { fetchBatchSession } = await import("../../src/production-batch-api.js");

    await expect(fetchBatchSession()).resolves.toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith("/api/batch-session", {
      headers: { Accept: "application/json" },
    });
  });

  it("attaches the bearer token to shared-session requests", async () => {
    const payload = {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1", name: "Thankful For You" },
      batch: { id: "batch-1", workspaceId: "workspace-1" },
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => payload,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { fetchBatchSession } = await import("../../src/production-batch-api.js");

    await expect(fetchBatchSession("token-1")).resolves.toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith("/api/batch-session", {
      headers: {
        Accept: "application/json",
        Authorization: "Bearer token-1",
      },
    });
  });

  it("loads a batch and calls /api/production-batch with the batch id", async () => {
    const snapshot = {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "order-1",
      orderItems: [{ id: "order-1", revision: 1 }],
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => snapshot,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { fetchProductionBatchSnapshot } = await import("../../src/production-batch-api.js");

    await expect(fetchProductionBatchSnapshot("batch-1")).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith("/api/production-batch?batchId=batch-1", {
      headers: { Accept: "application/json" },
    });
  });

  it("throws ProductionBatchConflictError with details on a 409 save response", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: "Revision conflict",
        details: { orderItemId: "order-1", revision: 2 },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { ProductionBatchConflictError, saveProductionBatchSnapshot } = await import("../../src/production-batch-api.js");
    const snapshot = {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "order-1",
      orderItems: [{ id: "order-1", revision: 1 }],
    };

    const error = await saveProductionBatchSnapshot(snapshot).catch((caughtError) => caughtError);

    expect(error).toBeInstanceOf(ProductionBatchConflictError);
    expect(error).toMatchObject({
      name: "ProductionBatchConflictError",
      details: { orderItemId: "order-1", revision: 2 },
      message: "Revision conflict",
    });
  });

  it("explains a save rejected for being too large", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 413,
      json: async () => { throw new SyntaxError("Unexpected token"); },
    }));

    const { saveProductionBatchSnapshot, PRODUCTION_BATCH_SAVE_TOO_LARGE_MESSAGE } = await import("../../src/production-batch-api.js");
    const error = await saveProductionBatchSnapshot({ batch: { id: "batch-1", workspaceId: "workspace-1" }, orderItems: [] })
      .catch((caughtError) => caughtError);

    expect(error).toMatchObject({ status: 413, message: PRODUCTION_BATCH_SAVE_TOO_LARGE_MESSAGE });
    expect(error.message).toMatch(/too large/);
  });

  it("normalizes JSON string conflict details from Supabase", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: "Revision conflict",
        details: JSON.stringify({ orderItemId: "order-2", revision: 5 }),
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const { ProductionBatchConflictError, saveProductionBatchSnapshot } = await import("../../src/production-batch-api.js");
    const snapshot = {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "order-1",
      orderItems: [{ id: "order-1", revision: 1 }],
    };

    const error = await saveProductionBatchSnapshot(snapshot).catch((caughtError) => caughtError);

    expect(error).toBeInstanceOf(ProductionBatchConflictError);
    expect(error.details).toEqual({ orderItemId: "order-2", revision: 5 });
  });

  it("passes keepalive through for unload-safe shared saves", async () => {
    const snapshot = {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "order-1",
      orderItems: [{ id: "order-1", revision: 1 }],
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => snapshot,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { saveProductionBatchSnapshot } = await import("../../src/production-batch-api.js");

    await expect(saveProductionBatchSnapshot(snapshot, { keepalive: true, accessToken: "token-1" })).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith("/api/production-batch", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: "Bearer token-1",
      },
      keepalive: true,
      body: JSON.stringify({ snapshot }),
    });
  });

  it("passes changed order item ids through for scoped production batch saves", async () => {
    const snapshot = {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "order-2",
      orderItems: [{ id: "order-1", revision: 1 }, { id: "order-2", revision: 3 }],
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => snapshot,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { saveProductionBatchSnapshot } = await import("../../src/production-batch-api.js");

    await expect(saveProductionBatchSnapshot(snapshot, { changedOrderItemIds: ["order-2"] })).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith("/api/production-batch", expect.objectContaining({
      body: JSON.stringify({ snapshot, changedOrderItemIds: ["order-2"] }),
    }));
  });

  it("completes a production batch through the shared API route", async () => {
    const snapshot = {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: null,
      orderItems: [],
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => snapshot,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { completeProductionBatch } = await import("../../src/production-batch-api.js");

    await expect(completeProductionBatch("batch-1", { accessToken: "token-1" })).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith("/api/production-batch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: "Bearer token-1",
      },
      body: JSON.stringify({
        action: "complete",
        batchId: "batch-1",
      }),
    });
  });

  it("removes one production batch item through the shared API route", async () => {
    const snapshot = {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "order-2",
      orderItems: [{ id: "order-2", revision: 1 }],
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => snapshot,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { removeProductionBatchItem } = await import("../../src/production-batch-api.js");

    await expect(removeProductionBatchItem("batch-1", "order-1", { accessToken: "token-1" })).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith("/api/production-batch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: "Bearer token-1",
      },
      body: JSON.stringify({
        action: "remove-item",
        batchId: "batch-1",
        orderItemId: "order-1",
      }),
    });
  });
});

describe("auth session helpers", () => {
  it("creates a browser supabase client from app config and loads the signed-in session", async () => {
    const session = {
      access_token: "token-1",
      user: { id: "user-1", email: "mark@example.com" },
    };
    const getSessionMock = vi.fn().mockResolvedValue({
      data: { session },
      error: null,
    });
    vi.stubGlobal("window", {
      __APP_CONFIG__: {
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "anon-key",
      },
    });
    vi.stubGlobal("__TFU_TEST_SUPABASE_CLIENT__", {
      auth: {
        getSession: getSessionMock,
      },
    });

    const { getBrowserSupabaseClient, getSignedInSession } = await import("../../src/auth-session.js");

    const client = getBrowserSupabaseClient();

    expect(client.auth.getSession).toBe(getSessionMock);
    await expect(getSignedInSession()).resolves.toEqual(session);
    expect(getSessionMock).toHaveBeenCalledTimes(1);
  });

  it("throws a clear error when the browser supabase config is missing", async () => {
    vi.stubGlobal("window", {});

    const { getBrowserSupabaseClient } = await import("../../src/auth-session.js");

    expect(() => getBrowserSupabaseClient()).toThrow(
      "Supabase browser config is missing. Set window.__APP_CONFIG__.supabaseUrl and window.__APP_CONFIG__.supabaseAnonKey before loading batch sessions.",
    );
  });

  it("signs in with email and password through the browser supabase client", async () => {
    const session = {
      access_token: "token-1",
      user: { id: "user-1", email: "mark@example.com" },
    };
    const signInWithPasswordMock = vi.fn().mockResolvedValue({
      data: { session },
      error: null,
    });
    vi.stubGlobal("window", {
      __APP_CONFIG__: {
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "anon-key",
      },
    });
    vi.stubGlobal("__TFU_TEST_SUPABASE_CLIENT__", {
      auth: {
        signInWithPassword: signInWithPasswordMock,
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      },
    });

    const { signInWithPassword } = await import("../../src/auth-session.js");

    await expect(signInWithPassword("mark@example.com", "secret-pass")).resolves.toEqual(session);
    expect(signInWithPasswordMock).toHaveBeenCalledWith({
      email: "mark@example.com",
      password: "secret-pass",
    });
  });

  it("signs out through the browser supabase client", async () => {
    const signOutMock = vi.fn().mockResolvedValue({
      error: null,
    });
    vi.stubGlobal("window", {
      __APP_CONFIG__: {
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "anon-key",
      },
    });
    vi.stubGlobal("__TFU_TEST_SUPABASE_CLIENT__", {
      auth: {
        signOut: signOutMock,
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      },
    });

    const { signOutBrowserSession } = await import("../../src/auth-session.js");

    await expect(signOutBrowserSession()).resolves.toBeUndefined();
    expect(signOutMock).toHaveBeenCalledTimes(1);
  });

  it("returns the current access token when a session exists", async () => {
    const getSessionMock = vi.fn().mockResolvedValue({
      data: {
        session: {
          access_token: "token-1",
          user: { id: "user-1", email: "mark@example.com" },
        },
      },
      error: null,
    });
    vi.stubGlobal("window", {
      __APP_CONFIG__: {
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "anon-key",
      },
    });
    vi.stubGlobal("__TFU_TEST_SUPABASE_CLIENT__", {
      auth: {
        getSession: getSessionMock,
      },
    });

    const { getAccessToken } = await import("../../src/auth-session.js");

    await expect(getAccessToken()).resolves.toBe("token-1");
  });
});

it("sends request-scoped explicit color intent separately from the snapshot", async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  const { saveProductionBatchSnapshot } = await import("../../src/production-batch-api.js");
  const snapshot = { orderItems: [{ id: "item", source: { colorName: "Stale" } }] };
  const colorUpdates = [{ orderItemId: "item", action: "clear" }];
  await saveProductionBatchSnapshot(snapshot, { colorUpdates });
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ snapshot, colorUpdates });
  await saveProductionBatchSnapshot(snapshot);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty("colorUpdates");
});

it("sends request-scoped explicit text color intent separately from the snapshot", async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
  const { saveProductionBatchSnapshot } = await import("../../src/production-batch-api.js");
  const snapshot = { orderItems: [{ id: "item", source: { textColorName: "Stale" } }] };
  const textColorUpdates = [{ orderItemId: "item", action: "set", textColorName: "Gold" }];
  await saveProductionBatchSnapshot(snapshot, { textColorUpdates });
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ snapshot, textColorUpdates });
  await saveProductionBatchSnapshot(snapshot);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty("textColorUpdates");
});
