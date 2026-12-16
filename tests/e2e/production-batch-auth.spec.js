import { expect, test } from "playwright/test";
import { installSeededFontRoute } from "./font-test-routes.js";

function installSupabaseSession(page, session) {
  return page.addInitScript(({ providedSession }) => {
    window.__APP_CONFIG__ = {
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
    };
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => ({
          data: { session: providedSession },
          error: null,
        }),
        signInWithPassword: async ({ email }) => ({
          data: {
            session: {
              access_token: "token-1",
              user: {
                id: "user-1",
                email,
              },
            },
          },
          error: null,
        }),
        signOut: async () => ({ error: null }),
        onAuthStateChange: () => ({
          data: {
            subscription: {
              unsubscribe() {},
            },
          },
        }),
      },
    };
  }, { providedSession: session });
}

function installSupabaseSessionWithLogoutTracking(page, session) {
  return page.addInitScript(({ providedSession }) => {
    window.__APP_CONFIG__ = {
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
    };
    const readSignOutCalls = () => Number(window.sessionStorage.getItem("__TFU_SIGN_OUT_CALLS__") || "0");
    const writeSignOutCalls = (count) => {
      window.sessionStorage.setItem("__TFU_SIGN_OUT_CALLS__", String(count));
      window.__TFU_SIGN_OUT_CALLS__ = count;
    };
    writeSignOutCalls(readSignOutCalls());
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => {
          const hasSignedOut = readSignOutCalls() > 0;
          return {
            data: { session: hasSignedOut ? null : providedSession },
            error: null,
          };
        },
        signInWithPassword: async ({ email }) => ({
          data: {
            session: {
              access_token: "token-1",
              user: {
                id: "user-1",
                email,
              },
            },
          },
          error: null,
        }),
        signOut: async () => {
          writeSignOutCalls(readSignOutCalls() + 1);
          return { error: null };
        },
        onAuthStateChange: () => ({
          data: {
            subscription: {
              unsubscribe() {},
            },
          },
        }),
      },
    };
  }, { providedSession: session });
}

function installRefreshableSupabaseSession(page) {
  return page.addInitScript(() => {
    window.__APP_CONFIG__ = { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "anon-key" };
    let session = {
      access_token: "expired-token",
      refresh_token: "refresh-token",
      user: { id: "user-1", email: "mark@example.com" },
    };
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => ({ data: { session }, error: null }),
        refreshSession: async () => {
          session = { ...session, access_token: "refreshed-token" };
          return { data: { session }, error: null };
        },
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
    };
  });
}

test("shows an operator sign-in screen when no batch session exists", async ({ page }) => {
  await installSupabaseSession(page, null);

  await page.goto("/production-batch");

  await expect(page.getByRole("heading", { name: "Sign in to production batch" })).toBeVisible();
  await expect(page.locator("#productionBatchSignInForm")).toBeVisible();
});

test("shows a blocked configuration error when Supabase config is missing", async ({ page }) => {
  await page.addInitScript(() => {
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => {
          throw new Error(
            "Supabase browser config is missing. Set window.__APP_CONFIG__.supabaseUrl and window.__APP_CONFIG__.supabaseAnonKey before loading batch sessions.",
          );
        },
      },
    };
  });

  await page.goto("/production-batch");

  await expect(page.locator("#productionBatchSignInForm")).toBeHidden();
  await expect(page.locator("#productionBatchAuthError")).toContainText("Supabase browser config is missing.");
});

test("silently refreshes an expired JWT and retries production batch startup", async ({ page }) => {
  await installRefreshableSupabaseSession(page);

  await page.route("**/api/batch-session", async (route) => {
    if (route.request().headers().authorization === "Bearer expired-token") {
      await route.fulfill({
        status: 401,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ error: "JWT has expired" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "remote-order-1",
        orderItems: [
          {
            id: "remote-order-1",
            revision: 1,
            text: "Refreshed Session Design",
            status: "in-progress",
            settings: {
              text: "Refreshed Session Design",
              presetId: "preset-oval",
              backingMm: 2.2,
              weldExportedDesign: true,
              lines: [
                {
                  fontId: "candlepin",
                  bridgeMm: 0.5,
                  lineBridgeMm: 0.5,
                  offsetXMm: 0,
                  fontSizeMm: 34,
                  horizontalScale: 1,
                  verticalScale: 1,
                  lockTextHeight: false,
                },
              ],
            },
          },
        ],
      }),
    });
  });

  await page.goto("/production-batch");

  await expect(page.locator("#productionBatchAuthGate")).toBeHidden();
  await expect(page.locator("#importStatus")).not.toContainText("Supabase sync unavailable");
  await expect(page.locator("#textInput")).toHaveValue("Refreshed Session Design");
  await expect(page.locator("#initialBatchLoading")).toBeHidden();
});

test("returns to the sign-in state when a production batch save gets a 401", async ({ page }) => {
  await installSupabaseSession(page, {
    access_token: "token-1",
    user: {
      id: "user-1",
      email: "mark@example.com",
    },
  });
  await installSeededFontRoute(page);

  await page.route("**/api/batch-session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "remote-order-1",
        orderItems: [
          {
            id: "remote-order-1",
            revision: 1,
            text: "Remote Shared",
            status: "in-progress",
            settings: {
              text: "Remote Shared",
              presetId: "preset-oval",
              backingMm: 2.2,
              weldExportedDesign: true,
              lines: [
                {
                  fontId: "candlepin",
                  bridgeMm: 0.5,
                  lineBridgeMm: 0.5,
                  offsetXMm: 0,
                  fontSizeMm: 34,
                  horizontalScale: 1,
                  verticalScale: 1,
                  lockTextHeight: false,
                },
              ],
            },
          },
        ],
      }),
    });
  });
  await page.route("**/api/production-batch", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.fallback();
      return;
    }

    await route.fulfill({
      status: 401,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        error: "Authentication required.",
      }),
    });
  });
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        isConnected: true,
        connectedComponentCount: 1,
        facePath: "M0 0 L10 0 L10 10 L0 10 Z",
        exportFacePath: "M0 0 L10 0 L10 10 L0 10 Z",
        backingPath: "M-1 -1 L11 -1 L11 11 L-1 11 Z",
        faceBoundsMm: {
          x: 0,
          y: 0,
          width: 10,
          height: 10,
        },
      }),
    });
  });

  await page.goto("/production-batch");
  await expect(page.locator("#textInput")).toHaveValue("Remote Shared");

  await page.locator("#textInput").fill("Expired Session");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Sign in to production batch" })).toBeVisible();
  await expect(page.locator("#productionBatchAuthError")).toContainText("Production batch session expired");
});

test("logs out from the left nav and returns to the sign-in gate", async ({ page }) => {
  await installSupabaseSessionWithLogoutTracking(page, {
    access_token: "token-1",
    user: {
      id: "user-1",
      email: "mark@example.com",
    },
  });

  await page.route("**/api/batch-session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "remote-order-1",
        orderItems: [
          {
            id: "remote-order-1",
            revision: 1,
            text: "Remote Shared",
            status: "in-progress",
            settings: {
              text: "Remote Shared",
              presetId: "preset-oval",
              backingMm: 2.2,
              weldExportedDesign: true,
              lines: [
                {
                  fontId: "candlepin",
                  bridgeMm: 0.5,
                  lineBridgeMm: 0.5,
                  offsetXMm: 0,
                  fontSizeMm: 34,
                  horizontalScale: 1,
                  verticalScale: 1,
                  lockTextHeight: false,
                },
              ],
            },
          },
        ],
      }),
    });
  });

  await page.goto("/production-batch");
  await expect(page.locator("#productionBatchLogoutButton")).toBeVisible();

  await page.locator("#productionBatchLogoutButton").click();

  await expect(page.getByRole("heading", { name: "Sign in to production batch" })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => window.__TFU_SIGN_OUT_CALLS__)).toBe(1);
});

test("switches to the presets workspace from the left nav", async ({ page }) => {
  await installSupabaseSession(page, {
    access_token: "token-1",
    user: {
      id: "user-1",
      email: "mark@example.com",
    },
  });

  await page.route("**/api/batch-session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "remote-order-1",
        orderItems: [],
      }),
    });
  });

  await page.goto("/production-batch");
  await expect(page.locator("#ordersWorkspace")).toBeVisible();

  await page.locator("#presetWorkspaceButton").click();

  await expect(page.locator("#presetWorkspaceButton")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#presetsWorkspace")).toBeVisible();

  await page.locator("#sizeGuideWorkspaceButton").click();

  await expect(page.locator("#sizeGuideWorkspaceButton")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#sizeGuideWorkspace")).toBeVisible();
});

test("shows a loading skeleton while the initial production batch loads", async ({ page }) => {
  await installSupabaseSession(page, {
    access_token: "token-1",
    user: {
      id: "user-1",
      email: "mark@example.com",
    },
  });

  let releaseSharedSession;
  const batchSessionReady = new Promise((resolve) => {
    releaseSharedSession = resolve;
  });

  await page.route("**/api/batch-session", async (route) => {
    await batchSessionReady;
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        batch: { id: "batch-1", workspaceId: "workspace-1" },
        activeOrderItemId: "remote-order-1",
        orderItems: [],
      }),
    });
  });

  await page.goto("/production-batch");

  await expect(page.locator("#initialBatchLoading")).toBeVisible();
  await expect(page.locator("#initialBatchLoading")).toContainText("Loading production batch");
  await expect(page.locator(".initial-batch-loading .order-skeleton-row")).toHaveCount(4);

  releaseSharedSession();

  await expect(page.locator("#initialBatchLoading")).toBeHidden();
});

function installInviteLinkClient(page, { verifyError = null } = {}) {
  return page.addInitScript(({ failVerify }) => {
    window.__APP_CONFIG__ = {
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
    };
    const invitedSession = { access_token: "invite-token", user: { id: "user-9", email: "new.operator@example.com" } };
    window.__TFU_AUTH_CALLS__ = [];
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => ({ data: { session: null }, error: null }),
        verifyOtp: async (params) => {
          window.__TFU_AUTH_CALLS__.push({ verifyOtp: params });
          return failVerify
            ? { data: { session: null }, error: new Error(failVerify) }
            : { data: { session: invitedSession }, error: null };
        },
        setSession: async (params) => {
          window.__TFU_AUTH_CALLS__.push({ setSession: params });
          return { data: { session: invitedSession }, error: null };
        },
        updateUser: async (params) => {
          window.__TFU_AUTH_CALLS__.push({ updateUser: params });
          window.sessionStorage.setItem("__TFU_UPDATED_PASSWORD__", params.password);
          return { data: { user: invitedSession.user }, error: null };
        },
        signOut: async () => ({ error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
    };
  }, { failVerify: verifyError });
}

test("lets an invited operator choose a password from the invite link", async ({ page }) => {
  await installInviteLinkClient(page);

  await page.goto("/?token_hash=abc123&type=invite");

  await expect(page.getByRole("heading", { name: "Welcome to Thankful For You" })).toBeVisible();
  await expect(page.locator("#productionBatchAuthMessage")).toContainText("new.operator@example.com");
  await expect(page.locator("#productionBatchSignInForm")).toBeHidden();
  expect(new URL(page.url()).search).toBe("");

  await page.locator("#productionBatchNewPassword").fill("short");
  await page.locator("#productionBatchConfirmPassword").fill("short");
  await page.locator("#productionBatchSetPasswordButton").click();
  await expect(page.locator("#productionBatchAuthError")).toContainText("at least 8 characters");

  await page.locator("#productionBatchNewPassword").fill("long-enough-1");
  await page.locator("#productionBatchConfirmPassword").fill("long-enough-2");
  await page.locator("#productionBatchSetPasswordButton").click();
  await expect(page.locator("#productionBatchAuthError")).toContainText("don't match");

  expect(await page.evaluate(() => window.__TFU_AUTH_CALLS__)).toContainEqual({
    verifyOtp: { token_hash: "abc123", type: "invite" },
  });

  await page.locator("#productionBatchConfirmPassword").fill("long-enough-1");
  await page.locator("#productionBatchSetPasswordButton").click();
  await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem("__TFU_UPDATED_PASSWORD__"))).toBe("long-enough-1");
});

test("accepts the default Supabase invite link format with tokens in the hash", async ({ page }) => {
  await installInviteLinkClient(page);

  await page.goto("/#access_token=at-1&refresh_token=rt-1&expires_in=3600&token_type=bearer&type=invite");

  await expect(page.getByRole("heading", { name: "Welcome to Thankful For You" })).toBeVisible();
  await expect(page.locator("#productionBatchSetPasswordForm")).toBeVisible();
  expect(await page.evaluate(() => window.__TFU_AUTH_CALLS__)).toContainEqual({
    setSession: { access_token: "at-1", refresh_token: "rt-1" },
  });
});

test("explains an expired invite link instead of showing a blank sign-in", async ({ page }) => {
  await installInviteLinkClient(page);

  await page.goto("/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");

  await expect(page.locator("#productionBatchAuthError")).toContainText("expired or was already used");
  await expect(page.locator("#productionBatchSignInForm")).toBeVisible();
});
