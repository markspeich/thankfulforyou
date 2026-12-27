import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "./supabase-admin.js";

export const TODO_BUCKET = "todo-files";
const LINK_SECONDS = 60 * 60 * 6;
const DONE_LIMIT = 100;
const PAGE_SIZE = 1000;

function check({ data, error }) { if (error) throw error; return data; }

const ITEM_COLUMNS = "id, number, type, title, details, status, priority, owner_id, created_by, worker_id, plan, approved_by, approved_at, revision, created_at, updated_at, done_at, closed_by";
const FILE_COLUMNS = "id, item_id, person_id, name, mime_type, size_bytes, path, thumb_path, ready, comment_id, created_at";
const toPerson = (row) => ({ id: row.id, name: row.name, kind: row.kind, canApprove: row.can_approve, handlesType: row.handles_type });
const toItem = (row) => ({
  id: row.id, number: row.number, type: row.type, title: row.title, details: row.details, status: row.status, priority: row.priority,
  ownerId: row.owner_id, createdBy: row.created_by, workerId: row.worker_id, plan: row.plan, approvedBy: row.approved_by, approvedAt: row.approved_at,
  revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at, doneAt: row.done_at, closedBy: row.closed_by,
});
const toFile = (row) => ({ id: row.id, itemId: row.item_id, personId: row.person_id, name: row.name, mimeType: row.mime_type, size: row.size_bytes, path: row.path, thumbPath: row.thumb_path, ready: row.ready, commentId: row.comment_id, createdAt: row.created_at });

export function createTodoStore({ supabase = createSupabaseAdminClient() } = {}) {
  const bucket = () => supabase.storage.from(TODO_BUCKET);
  const people = () => supabase.from("todo_people");
  const PERSON = "id, workspace_id, name, kind, can_approve, handles_type";
  async function readAll(query) {
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const page = check(await query().range(from, from + PAGE_SIZE - 1)) || [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  }
  return {
    async findByKeyHash(keyHash) {
      const row = check(await people().select(PERSON).eq("key_hash", keyHash).eq("kind", "claude").maybeSingle());
      return row ? { workspaceId: row.workspace_id, person: toPerson(row) } : null;
    },
    /** The signed-in member's entry. The first visit adds one, without the right to approve. */
    async getMember({ workspaceId, userId }) {
      const find = async () => check(await people().select(PERSON).eq("workspace_id", workspaceId).eq("user_id", userId).maybeSingle());
      let row = await find();
      if (!row) {
        const { data } = await supabase.auth.admin.getUserById(userId);
        const name = String(data?.user?.user_metadata?.name || data?.user?.email?.split("@")[0] || "New member").trim().slice(0, 60) || "New member";
        check(await people().upsert({ workspace_id: workspaceId, user_id: userId, name }, { onConflict: "workspace_id,user_id", ignoreDuplicates: true }));
        row = await find();
      }
      return toPerson(row);
    },
    async listPeople({ workspaceId }) {
      return check(await people().select(PERSON).eq("workspace_id", workspaceId).order("created_at").order("name")).map(toPerson);
    },
    /** Books the next alert for a Claude. False when one is already waiting to go out. */
    async claimAlert({ personId, dueAt, now }) {
      return check(await people().update({ alert_due_at: dueAt }).eq("id", personId).or(`alert_due_at.is.null,alert_due_at.lt.${now}`).select("id")).length > 0;
    },
    async clearAlert({ personId, dueAt }) {
      check(await people().update({ alert_due_at: null }).eq("id", personId).eq("alert_due_at", dueAt));
    },
    async listItems({ workspaceId }) {
      const items = () => supabase.from("todo_items").select(ITEM_COLUMNS).eq("workspace_id", workspaceId);
      const [open, done] = await Promise.all([
        readAll(() => items().neq("status", "done").order("number")),
        items().eq("status", "done").order("done_at", { ascending: false }).order("number").limit(DONE_LIMIT).then(check),
      ]);
      return [...open, ...done].map(toItem);
    },
    async getItem({ workspaceId, id }) {
      const row = check(await supabase.from("todo_items").select(ITEM_COLUMNS).eq("workspace_id", workspaceId).eq("id", id).maybeSingle());
      return row ? toItem(row) : null;
    },
    async listEvents({ workspaceId, itemId }) {
      const rows = await readAll(() => supabase.from("todo_events").select("id, person_id, kind, text, created_at").eq("workspace_id", workspaceId).eq("item_id", itemId).order("id"));
      return rows.map((row) => ({ id: row.id, personId: row.person_id, kind: row.kind, text: row.text, createdAt: row.created_at }));
    },
    async listFiles({ workspaceId, itemId = null }) {
      return (await readAll(() => {
        const query = supabase.from("todo_files").select(FILE_COLUMNS).eq("workspace_id", workspaceId).eq("ready", true);
        return (itemId ? query.eq("item_id", itemId) : query).order("created_at").order("id");
      })).map(toFile);
    },
    async getFile({ workspaceId, id }) {
      const row = check(await supabase.from("todo_files").select(FILE_COLUMNS).eq("workspace_id", workspaceId).eq("id", id).maybeSingle());
      return row ? toFile(row) : null;
    },
    async createItem({ workspaceId, personId, item }) {
      return check(await supabase.rpc("todo_create_item", { p_workspace_id: workspaceId, p_person_id: personId, p_type: item.type, p_title: item.title, p_details: item.details, p_priority: item.priority, p_owner_id: item.ownerId }));
    },
    async saveItem({ workspaceId, personId, id, revision, values, events }) {
      return check(await supabase.rpc("todo_save_item", { p_workspace_id: workspaceId, p_item_id: id, p_person_id: personId, p_revision: revision, p_values: values, p_events: events }));
    },
    async addEvent({ workspaceId, personId, itemId, kind, text }) {
      check(await supabase.from("todo_events").insert({ workspace_id: workspaceId, item_id: itemId, person_id: personId, kind, text }));
    },
    /** Saves a comment and its uploaded files together. */
    async addComment({ workspaceId, personId, itemId, text, files }) {
      check(await supabase.rpc("todo_add_comment", { p_workspace_id: workspaceId, p_item_id: itemId, p_person_id: personId, p_text: text, p_files: files.map((file) => ({ id: file.id, size: file.size, thumb_path: file.thumbPath })) }));
    },
    async addFile({ workspaceId, personId, itemId, name, mimeType, size }) {
      const id = randomUUID();
      const path = `${workspaceId}/${itemId}/${id}`;
      check(await supabase.from("todo_files").insert({ id, workspace_id: workspaceId, item_id: itemId, person_id: personId, name, mime_type: mimeType, size_bytes: size, path }));
      return { id, path };
    },
    async finishFile({ workspaceId, id, size, thumbPath }) {
      check(await supabase.from("todo_files").update({ ready: true, size_bytes: size, thumb_path: thumbPath }).eq("workspace_id", workspaceId).eq("id", id));
    },
    async deleteFile({ workspaceId, file }) {
      check(await bucket().remove([file.path, file.thumbPath].filter(Boolean)));
      check(await supabase.from("todo_files").delete().eq("workspace_id", workspaceId).eq("id", file.id));
    },
    /** A one-time upload link, as a path on the storage service, so the browser can use its own address for it. */
    async createUpload(path) {
      const { token } = check(await bucket().createSignedUploadUrl(path));
      return `/object/upload/sign/${TODO_BUCKET}/${path}?token=${encodeURIComponent(token)}`;
    },
    async storedSize(path) {
      const { data } = await bucket().info(path);
      return Number(data?.size ?? data?.metadata?.size) || 0;
    },
    async read(path) { return Buffer.from(await check(await bucket().download(path)).arrayBuffer()); },
    async write(path, bytes, contentType) { check(await bucket().upload(path, bytes, { contentType })); },
    /** Links that work for a few hours, as paths on the storage service. */
    async links(paths, downloadName = null) {
      if (!paths.length) return new Map();
      const rows = check(await bucket().createSignedUrls(paths, LINK_SECONDS, downloadName ? { download: downloadName } : {}));
      return new Map(rows.filter((row) => row.signedUrl).map((row) => [row.path, row.signedUrl.slice(row.signedUrl.indexOf("/object/sign/"))]));
    },
  };
}
