import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), get: vi.fn(), begin: vi.fn() }));
vi.mock("../../api/_lib/production-batch-auth.js", () => ({ resolveProductionBatchAuth: mocks.auth }));
vi.mock("../../api/_lib/etsy-connection-store.js", () => ({ getEtsyConnection: mocks.get }));
vi.mock("../../api/_lib/etsy-oauth.js", () => ({ OAUTH_STATE_MAX_AGE_SECONDS: 900, beginEtsyAuthorization: mocks.begin }));
import handler from "../../api/etsy-connection.js";
function response() { return { headers: {}, status(v) { this.statusCode = v; return this; }, setHeader(k, v) { this.headers[k] = v; }, json(v) { this.body = v; } }; }
beforeEach(() => { mocks.auth.mockReset().mockResolvedValue({ workspaceId: "w", userId: "u" }); mocks.get.mockReset(); mocks.begin.mockReset(); });
describe("Etsy connection API", () => {
  it("returns status without credentials", async () => { mocks.get.mockResolvedValue({ status: "connected", etsyShopName: "Badge Shop", accessToken: "no", refreshToken: "no", accessTokenEnvelope: "no" }); const res = response(); await handler({ method: "GET" }, res); expect(res.body).toEqual({ status: "connected", shopName: "Badge Shop", reconnectRequired: false }); expect(res.headers["Cache-Control"]).toBe("no-store"); expect(JSON.stringify(res.body)).not.toMatch(/access_token|refresh_token|envelope|shared_secret|ETSY_TOKEN_ENCRYPTION_KEY/i); });
  it("returns an uncached authorization error before reading connection state", async () => { mocks.auth.mockRejectedValue(Object.assign(new Error("Authentication required."), { statusCode: 401, expose: true })); const res = response(); await handler({ method: "GET" }, res); expect(res.statusCode).toBe(401); expect(res.headers["Cache-Control"]).toBe("no-store"); expect(mocks.get).not.toHaveBeenCalled(); });
  it("starts authorization with scoped cookie", async () => { mocks.begin.mockReturnValue({ authorizeUrl: "https://etsy.test", sealedContext: "sealed" }); const res = response(); await handler({ method: "POST", body: { action: "beginAuthorization" } }, res); expect(res.body).toEqual({ authorizeUrl: "https://etsy.test" }); expect(res.headers["Set-Cookie"]).toContain("HttpOnly"); expect(res.headers["Set-Cookie"]).toContain("Path=/api/etsy-callback"); expect(res.headers["Set-Cookie"]).toContain("Max-Age=900"); });
  it("passes on only a known return page", async () => {
    mocks.begin.mockReturnValue({ authorizeUrl: "https://etsy.test", sealedContext: "sealed" });
    for (const [returnTo, expected] of [["listings", "listings"], ["https://evil.test", null]]) {
      await handler({ method: "POST", body: { action: "beginAuthorization", returnTo } }, response());
      expect(mocks.begin.mock.lastCall[0].returnTo).toBe(expected);
    }
  });
  it("marks the authorization cookie Secure in production", async () => { const previous = process.env.NODE_ENV; process.env.NODE_ENV = "production"; mocks.begin.mockReturnValue({ authorizeUrl: "https://etsy.test", sealedContext: "sealed" }); const res = response(); await handler({ method: "POST", body: { action: "beginAuthorization" } }, res); expect(res.headers["Set-Cookie"]).toContain("; Secure;"); process.env.NODE_ENV = previous; });
  it("rejects unsupported action and method", async () => { let res = response(); await handler({ method: "POST", body: { action: "writeOrders" } }, res); expect(res.statusCode).toBe(400); res = response(); await handler({ method: "DELETE" }, res); expect(res.statusCode).toBe(405); });
});
