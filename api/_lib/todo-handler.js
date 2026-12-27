import { databaseErrorLogArgs } from "./database-error-log.js";
import { createTodoAlerts } from "./todo-alerts.js";
import { createTodoStore } from "./todo-store.js";
import { createTodoAuth, createTodoService, todoError } from "./todo-service.js";

function readBody(req) {
  let payload = req.body ?? {};
  if (typeof payload === "string") {
    try { payload = JSON.parse(payload); } catch { throw todoError(400, "Invalid request body."); }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw todoError(400, "Invalid request body.");
  return payload;
}

const ACTIONS = new Set(["create", "update", "sendPlan", "approve", "sendBack", "close", "reopen", "addNote", "startUpload", "finishUpload", "uploadFile", "removeFile"]);

function defaultService() {
  const store = createTodoStore();
  return createTodoService({ store, alert: createTodoAlerts({ store }) });
}

export function createTodoHandler({ resolveActor = createTodoAuth(), service = null } = {}) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (!["GET", "POST"].includes(req.method)) {
        res.setHeader("Allow", "GET, POST");
        return res.status(405).json({ error: "Method not allowed." });
      }
      const { workspaceId, me } = await resolveActor(req);
      const todo = service || defaultService();
      if (req.method === "GET") {
        const { id, download, content } = req.query || {};
        if (typeof download === "string") return res.status(200).json(await todo.downloadLink({ workspaceId, fileId: download }));
        if (typeof content === "string") {
          const { file, bytes } = await todo.fileContent({ workspaceId, fileId: content });
          // Sent as a plain download, in pieces, so an uploaded page can never run on this address.
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`)}`);
          for (let from = 0; from < bytes.length; from += 256 * 1024) res.write(bytes.subarray(from, from + 256 * 1024));
          return res.end();
        }
        if (typeof id === "string") return res.status(200).json(await todo.detail({ workspaceId, id }));
        return res.status(200).json(await todo.describe({ workspaceId, me }));
      }
      const { action, ...payload } = readBody(req);
      if (!ACTIONS.has(action)) throw todoError(400, "Unsupported To-Do action.");
      return res.status(200).json(await todo[action]({ ...payload, workspaceId, me }));
    } catch (error) {
      if (error?.statusCode && error?.expose) return res.status(error.statusCode).json({ error: error.message });
      console.error("To-Do API error", error?.name || "Error", ...databaseErrorLogArgs(error));
      return res.status(500).json({ error: "Unable to use the To-Do list right now. Try again in a minute." });
    }
  };
}

export default createTodoHandler();
