import { describe, expect, it } from "vitest";
import {
  buildBrowserSupabaseUrl,
  buildSupabaseTargetUrl,
  isSupabaseProxyPath,
  shouldProxySupabase,
} from "../../tools/dev_supabase_proxy.mjs";
import { buildPublicAppConfigScript } from "../../tools/app_config.mjs";

describe("dev Supabase same-origin proxy", () => {
  it("is on only for a loopback Supabase and can be turned off", () => {
    expect(shouldProxySupabase({ SUPABASE_URL: "http://127.0.0.1:56960" })).toBe(true);
    expect(shouldProxySupabase({ SUPABASE_URL: "http://localhost:54321" })).toBe(true);
    expect(shouldProxySupabase({ SUPABASE_URL: "https://abc.supabase.co" })).toBe(false);
    expect(shouldProxySupabase({ SUPABASE_URL: "http://127.0.0.1:56960", SUPABASE_BROWSER_PROXY: "0" })).toBe(false);
    expect(shouldProxySupabase({})).toBe(false);
  });

  it("points the browser at its own origin", () => {
    expect(buildBrowserSupabaseUrl("localhost:4380", "localhost:1")).toBe("http://localhost:4380/supabase");
    expect(buildBrowserSupabaseUrl("evil.com/<x>", "localhost:4380")).toBe("http://localhost:4380/supabase");
  });

  it("maps proxied paths to the real Supabase URL", () => {
    expect(isSupabaseProxyPath("/supabase/auth/v1/token")).toBe(true);
    expect(isSupabaseProxyPath("/supabase-other")).toBe(false);
    const target = buildSupabaseTargetUrl("http://127.0.0.1:56960", new URL("http://localhost:4380/supabase/auth/v1/token?grant_type=password"));
    expect(target.href).toBe("http://127.0.0.1:56960/auth/v1/token?grant_type=password");
  });

  it("lets the dev server override the browser Supabase URL", () => {
    expect(buildPublicAppConfigScript({ supabaseUrl: "http://localhost:4380/supabase" })).toContain('"supabaseUrl":"http://localhost:4380/supabase"');
  });
});
