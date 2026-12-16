import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

// The local app talks to Supabase on a second port (e.g. 127.0.0.1:56960).
// Some embedded browsers (the Claude app's browser pane) block a page's
// requests to any origin other than its own, so sign-in fails there. The dev
// server therefore relays Supabase under its own origin at this path prefix
// and tells the browser to use it. Server-side code keeps the real URL.
export const SUPABASE_PROXY_PREFIX = "/supabase";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1", "0.0.0.0"]);

export function isLoopbackSupabaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    return LOOPBACK_HOSTS.has(new URL(value.trim()).hostname);
  } catch {
    return false;
  }
}

// Same-origin proxying is on for a loopback Supabase unless SUPABASE_BROWSER_PROXY=0.
export function shouldProxySupabase(env = process.env) {
  if (String(env.SUPABASE_BROWSER_PROXY || "").trim() === "0") return false;
  return isLoopbackSupabaseUrl(env.SUPABASE_URL);
}

// The browser-facing Supabase URL: the page's own origin plus the proxy prefix.
export function buildBrowserSupabaseUrl(hostHeader, fallbackHost) {
  const host = typeof hostHeader === "string" && /^[A-Za-z0-9.\-[\]:]+$/.test(hostHeader) ? hostHeader : fallbackHost;
  return `http://${host}${SUPABASE_PROXY_PREFIX}`;
}

export function isSupabaseProxyPath(pathname) {
  return pathname === SUPABASE_PROXY_PREFIX || pathname.startsWith(`${SUPABASE_PROXY_PREFIX}/`);
}

export function buildSupabaseTargetUrl(supabaseUrl, requestUrl) {
  const target = new URL(supabaseUrl);
  const rest = requestUrl.pathname.slice(SUPABASE_PROXY_PREFIX.length) || "/";
  target.pathname = `${target.pathname.replace(/\/$/, "")}${rest}`;
  target.search = requestUrl.search;
  return target;
}

const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer", "host"]);

export function proxySupabaseRequest(request, response, requestUrl, supabaseUrl) {
  const target = buildSupabaseTargetUrl(supabaseUrl, requestUrl);
  const headers = {};
  for (const [key, value] of Object.entries(request.headers)) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers[key] = value;
  }
  headers.host = target.host;
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  const upstream = send(target, { method: request.method, headers }, (upstreamResponse) => {
    const responseHeaders = {};
    for (const [key, value] of Object.entries(upstreamResponse.headers)) {
      if (!HOP_BY_HOP.has(key.toLowerCase())) responseHeaders[key] = value;
    }
    response.writeHead(upstreamResponse.statusCode || 502, responseHeaders);
    upstreamResponse.pipe(response);
  });
  upstream.on("error", (error) => {
    if (!response.headersSent) {
      response.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    }
    response.end(JSON.stringify({ error: `Local Supabase is unreachable: ${error.message}` }));
  });
  request.pipe(upstream);
}
