function headers(accessToken, extra = {}) {
  return { Accept: "application/json", ...extra, ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) };
}
async function responseJson(response, fallback) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || fallback), { status: response.status });
  return payload;
}
const appConfig = () => (typeof window !== "undefined" && window.__APP_CONFIG__) || {};

/** File links arrive as paths, because the browser may reach the storage service at its own address. */
export function todoFileUrl(path) {
  return path ? `${String(appConfig().supabaseUrl || "").replace(/\/$/, "")}/storage/v1${path}` : "";
}
export async function fetchTodo({ accessToken = null } = {}) {
  return responseJson(await fetch("/api/todo", { headers: headers(accessToken) }), "Unable to load the To-Do list.");
}
export async function fetchTodoItem({ id, accessToken = null }) {
  return responseJson(await fetch(`/api/todo?id=${encodeURIComponent(id)}`, { headers: headers(accessToken) }), "Unable to load this item.");
}
export async function fetchTodoDownload({ fileId, accessToken = null }) {
  return responseJson(await fetch(`/api/todo?download=${encodeURIComponent(fileId)}`, { headers: headers(accessToken) }), "Unable to download this file.");
}
export async function runTodoAction({ accessToken = null, ...payload }) {
  return responseJson(await fetch("/api/todo", { method: "POST", headers: headers(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify(payload) }), "Unable to save the To-Do list.");
}
/** Sends the file straight to storage, so its size is not limited by the app's own server. */
export async function sendTodoFile({ upload, file }) {
  const key = appConfig().supabaseAnonKey;
  const response = await fetch(todoFileUrl(upload), { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream", ...(key ? { apikey: key } : {}) }, body: file });
  if (!response.ok) throw new Error(`${file.name} did not upload. Check your connection, then add it again.`);
}
