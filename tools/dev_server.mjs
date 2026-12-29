import { createReadStream, existsSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, extname, join, normalize } from "node:path";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { buildPublicAppConfigScript } from "./app_config.mjs";
import { buildBrowserSupabaseUrl, isSupabaseProxyPath, proxySupabaseRequest, shouldProxySupabase } from "./dev_supabase_proxy.mjs";
import { allocateDevPort } from "./dev_port.mjs";
import { buildApiQuery } from "./dev_server_request.mjs";
import { clearDevServerPid, DEV_SERVER_IDENTITY_PATH, mergeDevServerState, readDevServerState } from "./dev_server_state.mjs";
import { attachRequestAbort } from "./dev_server_abort.mjs";
import { buildLocalServerInfo, formatLocalServerInfo } from "./local_server_info.mjs";

const serverRole = process.env.DEV_SERVER_PORT_ROLE === "test" ? "test" : "user";
const port = await allocateDevPort({ role: serverRole });
const root = process.cwd();
const productionBatchLogPath = process.env.PRODUCTION_BATCH_LOG_PATH
  || join(process.platform === "win32" ? "C:\\tmp" : "/tmp", "thankfulforyou-production-batch.log");
const pythonCommand = process.env.PYTHON || (process.platform === "win32" ? "py" : "python3");
const pythonScriptArgs = process.env.PYTHON
  ? ["tools/export_svg.py"]
  : process.platform === "win32"
    ? ["-3.11", "tools/export_svg.py"]
    : ["tools/export_svg.py"];

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".otf": "font/otf",
  ".step": "application/step",
  ".svg": "image/svg+xml; charset=utf-8",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
};
const presetSnapshots = new Map();
const appRouteRoots = new Set(["orders", "dashboard", "production-batch", "3d-printed-batch", "presets", "fonts", "fixed-designs", "size-guides", "listings", "alerts", "to-do", "amazon-ads"]);

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

async function appendProductionBatchLog(entry) {
  try {
    await mkdir(dirname(productionBatchLogPath), { recursive: true });
    await appendFile(productionBatchLogPath, `${JSON.stringify(entry)}\n`, "utf8");
  } catch (error) {
    console.error("Unable to write production batch log:", error instanceof Error ? error.message : error);
  }
}

function summarizeProductionBatchPayload(payload) {
  const snapshot = payload?.snapshot && typeof payload.snapshot === "object" ? payload.snapshot : null;
  const orderItems = Array.isArray(snapshot?.orderItems) ? snapshot.orderItems : [];

  return {
    changedOrderItemIds: Array.isArray(payload?.changedOrderItemIds) ? payload.changedOrderItemIds : null,
    batchId: snapshot?.batch?.id || null,
    workspaceId: snapshot?.batch?.workspaceId || null,
    activeOrderItemId: snapshot?.activeOrderItemId || null,
    orderCount: orderItems.length,
    orders: orderItems.map((order) => ({
      id: order?.id || null,
      revision: order?.revision ?? null,
      status: order?.status || null,
      textPreview: typeof order?.text === "string" ? order.text.replace(/\s+/g, " ").slice(0, 60) : "",
      savedSettingsSignature: typeof order?.savedSettingsSignature === "string" ? order.savedSettingsSignature.slice(0, 80) : null,
      completedSettingsSignature: typeof order?.completedSettingsSignature === "string" ? order.completedSettingsSignature.slice(0, 80) : null,
      pendingAnalysisSignature: typeof order?.pendingAnalysisSignature === "string" ? order.pendingAnalysisSignature.slice(0, 80) : null,
      cachedBuildSignature: typeof order?.cachedBuild?.signature === "string" ? order.cachedBuild.signature.slice(0, 80) : null,
    })),
  };
}

function readRequestBody(request) {
  return new Promise((resolve) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      resolve(body);
    });
  });
}

function runGeometryScript(input, { onSuccess, onError }) {
  const python = spawn(pythonCommand, pythonScriptArgs, { cwd: root });
  let stdout = "";
  let stderr = "";

  python.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  python.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  python.on("close", (code) => {
    if (code !== 0) {
      onError(stderr || "Geometry processing failed");
      return;
    }

    onSuccess(stdout);
  });
  python.stdin.end(input);
}

function resolvePath(url) {
  const requested = new URL(url, `http://localhost:${port}`).pathname;
  const filePath = requested === "/" ? "/index.html" : requested === "/privacy" ? "/privacy.html" : requested;
  const normalized = normalize(join(root, filePath));

  if (!normalized.startsWith(root)) {
    return null;
  }

  if (!existsSync(normalized)) {
    const withJsExtension = `${normalized}.js`;
    if (existsSync(withJsExtension)) {
      return withJsExtension;
    }
  }

  const routeRoot = requested.split("/").filter(Boolean)[0] || "";
  if (!existsSync(normalized) && !extname(requested) && appRouteRoots.has(routeRoot)) {
    return join(root, "index.html");
  }

  return normalized;
}

async function loadBundledPresetSnapshot() {
  const manifest = JSON.parse(await readFile(join(root, "public", "presets", "manifest.json"), "utf8"));
  const presetDefinitions = await Promise.all(
    (manifest.presets || []).map(async (entry) => {
      const presetPath = join(root, entry.path);
      return JSON.parse(await readFile(presetPath, "utf8"));
    }),
  );

  return {
    version: 1,
    defaultPresetId: manifest.defaultPresetId,
    presets: presetDefinitions,
  };
}

const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url || "/", `http://localhost:${port}`);

  // Lets `npm run stop:local` confirm which worktree owns this server before
  // stopping it, even when the recorded state is stale.
  if (requestUrl.pathname === DEV_SERVER_IDENTITY_PATH) {
    response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    response.end(JSON.stringify({ worktreeRoot: root, pid: process.pid, parentPid: process.ppid, role: serverRole, port }));
    return;
  }

  const proxySupabase = shouldProxySupabase();

  if (proxySupabase && isSupabaseProxyPath(requestUrl.pathname)) {
    proxySupabaseRequest(request, response, requestUrl, process.env.SUPABASE_URL.trim());
    return;
  }

  if (requestUrl.pathname === "/app-config.js") {
    response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
    response.end(buildPublicAppConfigScript(
      proxySupabase ? { supabaseUrl: buildBrowserSupabaseUrl(request.headers.host, `localhost:${port}`) } : {},
    ));
    return;
  }

  if (
    requestUrl.pathname === "/api/batch-session"
    || requestUrl.pathname === "/api/etsy-import"
    || requestUrl.pathname === "/api/amazon-import"
    || requestUrl.pathname === "/api/orders"
    || requestUrl.pathname === "/api/production-batch"
    || requestUrl.pathname === "/api/fonts"
    || requestUrl.pathname === "/api/font-aliases"
    || requestUrl.pathname === "/api/fixed-designs"
    || requestUrl.pathname === "/api/listings"
    || requestUrl.pathname === "/api/todo"
    || requestUrl.pathname === "/api/amazon-ads"
    || requestUrl.pathname === "/api/amazon-ads-callback"
    || requestUrl.pathname === "/api/etsy-connection"
    || requestUrl.pathname === "/api/etsy-callback"
    || requestUrl.pathname === "/api/cron/import-orders"
    || requestUrl.pathname === "/api/cron/sync-sales-metrics"
    || requestUrl.pathname === "/api/cron/refresh-listings"
    || requestUrl.pathname === "/api/cron/refresh-amazon-ads"
    || requestUrl.pathname === "/api/cron/check-search-positions"
    || requestUrl.pathname === "/api/dashboard-metrics"
  ) {
    const requestId = randomUUID();
    const startedAt = Date.now();
    const bodyText = request.method === "PUT" || request.method === "POST" || request.method === "PATCH"
      ? await readRequestBody(request)
      : "";
    let payload = undefined;

    if (bodyText) {
      try {
        payload = JSON.parse(bodyText);
      } catch {
        sendJson(response, 400, { error: "API payload must be valid JSON." });
        return;
      }
    }

    try {
      const modulePathByPathname = {
        "/api/etsy-import": "../api/etsy-import.js",
        "/api/amazon-import": "../api/amazon-import.js",
        "/api/batch-session": "../api/batch-session.js",
        "/api/orders": "../api/orders.js",
        "/api/production-batch": "../api/production-batch.js",
        "/api/fonts": "../api/fonts.js",
        "/api/font-aliases": "../api/fonts.js",
        "/api/fixed-designs": "../api/fixed-designs.js",
        "/api/listings": "../api/_lib/listing-handler.js",
        "/api/todo": "../api/_lib/todo-handler.js",
        "/api/amazon-ads": "../api/etsy-connection.js",
        "/api/amazon-ads-callback": "../api/etsy-connection.js",
        "/api/etsy-connection": "../api/etsy-connection.js",
        "/api/etsy-callback": "../api/etsy-callback.js",
        "/api/cron/import-orders": "../api/cron/import-orders.js",
        "/api/cron/sync-sales-metrics": "../api/cron/sync-sales-metrics.js",
        "/api/cron/refresh-listings": "../api/cron/refresh-listings.js",
        "/api/cron/refresh-amazon-ads": "../api/cron/refresh-amazon-ads.js",
        "/api/cron/check-search-positions": "../api/cron/check-search-positions.js",
        "/api/dashboard-metrics": "../api/dashboard-metrics.js",
      };
      const modulePath = modulePathByPathname[requestUrl.pathname];
      const { default: handler } = await import(modulePath);
      const shouldLogProductionBatch = requestUrl.pathname === "/api/production-batch";
      const requestAbortController = new AbortController();
      const cleanupRequestAbort = attachRequestAbort({ request, response, controller: requestAbortController });
      const req = {
        signal: requestAbortController.signal,
        method: request.method,
        headers: Object.fromEntries(
          Object.entries(request.headers).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]),
        ),
        query: {
          ...buildApiQuery(requestUrl),
          ...(requestUrl.pathname === "/api/font-aliases" ? { resource: "aliases" } : {}),
          ...(requestUrl.pathname.startsWith("/api/amazon-ads") ? { resource: requestUrl.pathname.slice("/api/".length) } : {}),
        },
        body: payload,
      };
      const res = {
        statusCode: 200,
        get destroyed() { return response.destroyed; },
        get writableEnded() { return response.writableEnded; },
        get writableFinished() { return response.writableFinished; },
        status(code) {
          this.statusCode = code;
          return this;
        },
        setHeader(name, value) {
          response.setHeader(name, value);
        },
        json(jsonPayload) {
          const statusCode = this.statusCode || 200;
          if (shouldLogProductionBatch) {
            void appendProductionBatchLog({
              at: new Date().toISOString(),
              requestId,
              method: request.method,
              path: requestUrl.pathname,
              query: Object.fromEntries(requestUrl.searchParams.entries()),
              durationMs: Date.now() - startedAt,
              statusCode,
              request: request.method === "PUT" ? summarizeProductionBatchPayload(payload) : null,
              response: {
                error: typeof jsonPayload?.error === "string" ? jsonPayload.error : null,
                details: jsonPayload?.details ?? null,
                orderCount: Array.isArray(jsonPayload?.orderItems) ? jsonPayload.orderItems.length : null,
                activeOrderItemId: jsonPayload?.activeOrderItemId ?? null,
              },
            });
          }
          sendJson(response, statusCode, jsonPayload);
        },
        redirect(location) { response.writeHead(this.statusCode || 302, { Location: location }); response.end(); },
        end() { response.end(); },
        write(chunk) { return response.write(chunk); },
        flushHeaders() { response.flushHeaders(); },
        once(...args) { return response.once(...args); },
        off(...args) { return response.off(...args); },
      };

      try { await handler(req, res); }
      finally { cleanupRequestAbort(); }
    } catch (error) {
      if (requestUrl.pathname === "/api/production-batch") {
        void appendProductionBatchLog({
          at: new Date().toISOString(),
          requestId,
          method: request.method,
          path: requestUrl.pathname,
          query: Object.fromEntries(requestUrl.searchParams.entries()),
          durationMs: Date.now() - startedAt,
          statusCode: 500,
          request: request.method === "PUT" ? summarizeProductionBatchPayload(payload) : null,
          response: {
            error: error instanceof Error ? error.message : "Unable to process production batch request.",
            stack: error instanceof Error ? error.stack : null,
          },
        });
      }
      sendJson(response, 500, {
        error: error instanceof Error ? error.message : "Unable to process production batch request.",
      });
    }
    return;
  }

  if (requestUrl.pathname === "/api/preset-snapshot") {
    const workspaceKey = requestUrl.searchParams.get("workspaceKey") || "primary";

    if (request.method === "GET") {
      const snapshot = presetSnapshots.get(workspaceKey);
      if (!snapshot) {
        sendJson(response, 404, { error: "Preset snapshot not found." });
        return;
      }

      sendJson(response, 200, { workspaceKey, snapshot });
      return;
    }

    if (request.method === "PUT") {
      readRequestBody(request).then((body) => {
        let payload = null;

        try {
          payload = JSON.parse(body);
        } catch {
          sendJson(response, 400, { error: "Preset snapshot payload must be valid JSON." });
          return;
        }

        if (
          !payload
          || typeof payload !== "object"
          || !payload.snapshot
          || typeof payload.snapshot !== "object"
        ) {
          sendJson(response, 400, { error: "Preset snapshot payload must include a snapshot." });
          return;
        }

        presetSnapshots.set(workspaceKey, payload.snapshot);
        sendJson(response, 200, {
          workspaceKey,
          snapshot: payload.snapshot,
        });
      });
      return;
    }

    if (request.method === "DELETE") {
      const snapshot = presetSnapshots.get(workspaceKey);
      const sizeGuideId = requestUrl.searchParams.get("sizeGuideId");
      const presetId = requestUrl.searchParams.get("presetId");
      if (snapshot && presetId) {
        snapshot.presets = (snapshot.presets || []).filter((preset) => preset.id !== presetId);
        if (snapshot.defaultPresetId === presetId) {
          snapshot.defaultPresetId = snapshot.presets[0]?.id || "";
        }
      }
      if (snapshot && sizeGuideId) {
        snapshot.sizePresets = (snapshot.sizePresets || []).filter((guide) => guide.id !== sizeGuideId);
      }
      sendJson(response, 200, { deletedPresetId: presetId, deletedSizeGuideId: sizeGuideId });
      return;
    }

    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }

  if (
    request.method === "POST"
    && (request.url === "/api/export-svg" || request.url === "/api/layout-analyze")
  ) {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const isAnalyzeRequest = request.url === "/api/layout-analyze";
      runGeometryScript(body, {
        onSuccess: (stdout) => {
          const headers = isAnalyzeRequest
            ? { "Content-Type": "application/json; charset=utf-8" }
            : {
                "Content-Type": "image/svg+xml; charset=utf-8",
                "Content-Disposition": "attachment; filename=\"badge-reel-layout.svg\"",
              };

          response.writeHead(200, headers);
          response.end(stdout);
        },
        onError: (message) => {
          response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          response.end(message);
        },
      });
    });
    return;
  }

  if (requestUrl.pathname === "/api/presets" && (request.method === "POST" || request.method === "PUT")) {
    readRequestBody(request).then(async (body) => {
      let payload = {};

      try {
        payload = body ? JSON.parse(body) : {};
      } catch {
        sendJson(response, 400, { error: "Preset payload must be valid JSON." });
        return;
      }

      try {
        const { default: handler } = await import("../api/presets.js");
        const req = { method: request.method, body: payload };
        const res = {
          status(code) {
            this.statusCode = code;
            return this;
          },
          setHeader(name, value) {
            response.setHeader(name, value);
          },
          json(payload) {
            sendJson(response, this.statusCode || 200, payload);
          },
        };
        await handler(req, res);
      } catch (error) {
        sendJson(response, 500, { error: error instanceof Error ? error.message : "Unable to save preset." });
      }
    });
    return;
  }

  const filePath = resolvePath(request.url || "/");

  if (!filePath || !existsSync(filePath)) {
    const notFoundPath = join(root, "404.html");
    if (existsSync(notFoundPath)) {
      response.writeHead(404, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      createReadStream(notFoundPath).pipe(response);
      return;
    }

    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Page not found");
    return;
  }

  response.writeHead(200, {
    "Content-Type": contentTypes[extname(filePath)] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  createReadStream(filePath).pipe(response);
});

server.listen(port, async () => {
  try {
    const startedAt = new Date().toISOString();
    const currentState = readDevServerState({ cwd: root }) || {};
    mergeDevServerState({
      worktreeRoot: root,
      port,
      pid: process.pid,
      startedAt,
      ports: {
        ...(currentState.ports && typeof currentState.ports === "object" ? currentState.ports : {}),
        [serverRole]: port,
      },
      servers: {
        ...(currentState.servers && typeof currentState.servers === "object" ? currentState.servers : {}),
        [serverRole]: {
          worktreeRoot: root,
          port,
          pid: process.pid,
          startedAt,
        },
      },
    }, { cwd: root });
    presetSnapshots.set("primary", await loadBundledPresetSnapshot());
    console.log(`Badge reel layout tool: http://localhost:${port}`);
    for (const line of formatLocalServerInfo(buildLocalServerInfo())) {
      console.log(line);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    server.close();
  }
});

function shutdown() {
  clearDevServerPid({ cwd: root, role: serverRole });
}

process.once("exit", shutdown);
process.once("SIGINT", () => {
  shutdown();
  process.exit(130);
});
process.once("SIGTERM", () => {
  shutdown();
  process.exit(143);
});
