import { createHash } from "node:crypto";
import { createTodoStore } from "./todo-store.js";
import { resolveProductionBatchAuth, readBearerToken } from "./production-batch-auth.js";

// The rules of the To-Do list. People sign in as usual; each Claude uses its own key,
// which opens this list and nothing else. Only a person with can_approve can approve.

export const TODO_KEY_PREFIX = "tfy_todo_";
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_INLINE_BYTES = 3 * 1024 * 1024;
const MAX_COMMENT_FILES = 10;
const MAX_THUMB_SOURCE_BYTES = 25 * 1024 * 1024;
const PICTURES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
export const TYPES = { new_design: "Graphic Design", app_change: "App change", general_task: "General Task", marketing: "Marketing", other: "Other" };
export const STATUSES = { new: "New", needs_ok: "Needs OK", approved: "Approved", in_progress: "In progress", ready_to_check: "Ready to check", done: "Done" };
export const PRIORITIES = { high: "High", normal: "Normal", low: "Low" };
const PLAN_PARTS = { what: "What will be done", notAdvised: "Not a good idea", risks: "Risks" };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function todoError(statusCode, message) { return Object.assign(new Error(message), { statusCode, expose: true }); }
export const hashTodoKey = (key) => createHash("sha256").update(key).digest("hex");

function text(value, label, { max, required = false }) {
  if (value == null && !required) return "";
  if (typeof value !== "string") throw todoError(400, `${label} must be text.`);
  const clean = value.trim();
  if (required && !clean) throw todoError(400, `${label} cannot be empty.`);
  if (clean.length > max) throw todoError(400, `${label} is too long. Use at most ${max.toLocaleString("en-US")} characters.`);
  return clean;
}
function choice(value, options, label) {
  if (typeof value !== "string" || !Object.hasOwn(options, value)) throw todoError(400, `${label} is not one of the choices.`);
  return value;
}

export function createTodoAuth({ store = null, resolveAuth = resolveProductionBatchAuth } = {}) {
  return async (req) => {
    const people = store || createTodoStore();
    const token = readBearerToken(req);
    if (token?.startsWith(TODO_KEY_PREFIX)) {
      const found = await people.findByKeyHash(hashTodoKey(token));
      if (!found) throw todoError(401, "This To-Do key is not valid.");
      return { workspaceId: found.workspaceId, me: found.person };
    }
    const { workspaceId, userId } = await resolveAuth(req);
    return { workspaceId, me: await people.getMember({ workspaceId, userId }) };
  };
}

export function createTodoService({ store = createTodoStore(), now = () => new Date().toISOString(), makeThumb = defaultThumb, alert = () => {} } = {}) {
  async function requireItem(workspaceId, id) {
    const item = typeof id === "string" && UUID.test(id) ? await store.getItem({ workspaceId, id }) : null;
    if (!item) throw todoError(404, "This item was not found. Reload the list.");
    return item;
  }
  const requirePerson = (people, id) => {
    const person = people.find((entry) => entry.id === id);
    if (!person) throw todoError(400, "Choose who has this item from the list.");
    return person;
  };

  async function filesWithLinks(files) {
    const isPicture = (file) => PICTURES.has(file.mimeType);
    const pictures = await store.links(files.flatMap((file) => (isPicture(file) ? [file.path, file.thumbPath].filter(Boolean) : [])));
    return files.map((file) => ({ id: file.id, itemId: file.itemId, commentId: file.commentId ?? null, personId: file.personId, name: file.name, mimeType: file.mimeType, size: file.size, createdAt: file.createdAt, view: isPicture(file) ? pictures.get(file.path) || null : null, thumb: pictures.get(file.thumbPath) || null }));
  }

  async function describe({ workspaceId, me }) {
    const [people, items, files] = await Promise.all([store.listPeople({ workspaceId }), store.listItems({ workspaceId }), store.listFiles({ workspaceId })]);
    const shown = new Set(items.map((item) => item.id));
    const counts = new Map(), covers = new Map();
    for (const file of files) {
      if (!shown.has(file.itemId)) continue;
      counts.set(file.itemId, (counts.get(file.itemId) || 0) + 1);
      if (file.thumbPath && !covers.has(file.itemId)) covers.set(file.itemId, file.thumbPath);
    }
    const links = await store.links([...covers.values()]);
    return { me, people, items: items.map((item) => ({ ...item, fileCount: counts.get(item.id) || 0, cover: links.get(covers.get(item.id)) || null })) };
  }
  async function detail({ workspaceId, id }) {
    const item = await requireItem(workspaceId, id);
    const [events, files] = await Promise.all([store.listEvents({ workspaceId, itemId: id }), store.listFiles({ workspaceId, itemId: id })]);
    return { item: { ...item, events, files: await filesWithLinks(files) } };
  }

  /** A move to somebody else always shows in the history, right after the change that caused it. */
  function withHandover({ item, values, events, people }) {
    if (!values.owner_id || values.owner_id === item.ownerId) return events;
    const line = { kind: "change", text: `Handed this to ${requirePerson(people, values.owner_id).name}.` };
    return [...events.filter((event) => event.kind === "change"), line, ...events.filter((event) => event.kind !== "change")];
  }

  async function save({ workspaceId, me, item, people, revision, values, events }) {
    const changed = "This item changed while you had it open. Check the latest version, then try again.";
    if (Number(revision) !== item.revision) throw todoError(409, changed);
    const saved = await store.saveItem({ workspaceId, personId: me.id, id: item.id, revision: item.revision, values, events: withHandover({ item, values, events, people }) });
    if (!saved) throw todoError(409, changed);
    const result = await detail({ workspaceId, id: item.id });
    if (Object.keys(values).some((key) => key !== "priority")) alert({ workspaceId, me, ownerBefore: item.ownerId, item: result.item });
    return result;
  }
  /** The item after something was added to it, which may need its owner's attention. */
  async function added({ workspaceId, me, id, ownerBefore }) {
    const result = await detail({ workspaceId, id });
    alert({ workspaceId, me, ownerBefore: ownerBefore === undefined ? result.item.ownerId : ownerBefore, item: result.item });
    return result;
  }

  const approval = (me) => ({ approved_by: me.id, approved_at: now() });
  const noApproval = { approved_by: null, approved_at: null };
  const firstApprover = (people) => {
    const approver = people.find((entry) => entry.canApprove);
    if (!approver) throw todoError(409, "Nobody can approve items yet.");
    return approver;
  };
  const workerFor = (item, people) => item.workerId || people.find((entry) => entry.handlesType === item.type)?.id || item.createdBy;

  /** The values a move to another status needs, or a refusal. */
  function moveTo(status, { item, type, me, people }) {
    if (status === "approved") {
      if (!me.canApprove) throw todoError(403, "Your sign-in can't approve items.");
      return { status, ...approval(me), owner_id: workerFor(item, people) };
    }
    if (status === "new") return { status, ...noApproval };
    if (status === "needs_ok") return { status, ...noApproval, owner_id: firstApprover(people).id };
    if (status === "done") {
      if (me.kind === "claude" && item.createdBy !== me.id) throw todoError(403, "Whoever added this item marks it done. Move it to Ready to check.");
      return { status };
    }
    // An app change always needs an OK. So does anything a plan was written for.
    const needsOk = (type === "app_change" || Boolean(item.plan)) && !item.approvedAt;
    if (needsOk && !me.canApprove) throw todoError(403, "This needs an OK first. Write a plan and send it for approval.");
    if (item.status === "needs_ok" && !me.canApprove) throw todoError(403, "This item is waiting for an OK.");
    const approved = needsOk ? approval(me) : {};
    if (status === "in_progress") {
      // A Claude claims work this way. For a person the item stays where it is, unless whoever has it was only checking it.
      const checking = ["needs_ok", "ready_to_check"].includes(item.status) || (needsOk && type === "app_change");
      const worker = me.kind === "claude" ? me.id : checking ? workerFor(item, people) : item.ownerId;
      return { status, ...approved, worker_id: worker, owner_id: worker };
    }
    return { status, ...approved, owner_id: item.createdBy };
  }

  return {
    describe,
    detail,
    async create({ workspaceId, me, type, title, details, priority = "normal", ownerId = null }) {
      const people = await store.listPeople({ workspaceId });
      const kind = choice(type, TYPES, "Type");
      const item = {
        type: kind,
        title: text(title, "The title", { max: 200, required: true }),
        details: text(details, "Details", { max: 20000 }),
        priority: choice(priority, PRIORITIES, "Priority"),
        ownerId: ownerId ? requirePerson(people, ownerId).id : people.find((entry) => entry.handlesType === kind)?.id || me.id,
      };
      return added({ workspaceId, me, id: await store.createItem({ workspaceId, personId: me.id, item }), ownerBefore: null });
    },
    async update({ workspaceId, me, id, revision, changes }) {
      if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw todoError(400, "Nothing to change.");
      const [item, people] = await Promise.all([requireItem(workspaceId, id), store.listPeople({ workspaceId })]);
      const values = {};
      const history = [];
      const differs = (key) => Object.hasOwn(changes, key) && changes[key] !== item[key];
      if (differs("title")) { values.title = text(changes.title, "The title", { max: 200, required: true }); history.push(`Renamed this from "${item.title}".`); }
      if (differs("details")) { values.details = text(changes.details, "Details", { max: 20000 }); history.push("Changed the details."); }
      if (differs("type")) {
        values.type = choice(changes.type, TYPES, "Type");
        if (item.type === "app_change" && !me.canApprove) throw todoError(403, "Only someone who can approve can turn an app change into something else.");
        history.push(`Changed the type to ${TYPES[values.type]}.`);
      }
      // What was approved is what gets built. Anyone else's edit needs a new plan and a new OK.
      if ((values.title || Object.hasOwn(values, "details") || values.type) && item.approvedAt && item.status !== "done" && !me.canApprove) throw todoError(409, "This was already approved as written. Add a comment, or send a new plan for approval.");
      if (values.type === "app_change" && !item.approvedAt && !me.canApprove && ["in_progress", "ready_to_check"].includes(item.status)) throw todoError(403, "An app change needs an OK first. Move this back to New, then change the type.");
      if (values.type === "app_change" && !item.approvedAt && me.canApprove && ["in_progress", "ready_to_check"].includes(item.status)) Object.assign(values, approval(me));
      if (differs("priority")) { values.priority = choice(changes.priority, PRIORITIES, "Priority"); history.push(`Changed the priority to ${PRIORITIES[values.priority]}.`); }
      if (differs("status")) {
        if (item.closedBy) throw todoError(409, "This item is closed. Reopen it first.");
        const status = choice(changes.status, STATUSES, "Status");
        Object.assign(values, moveTo(status, { item, type: values.type || item.type, me, people }));
        history.push(status === "approved" ? "Approved this." : `Changed the status to ${STATUSES[status]}.`);
      }
      if (differs("ownerId")) {
        const owner = requirePerson(people, changes.ownerId);
        values.owner_id = owner.id;
        if (values.status === "in_progress" && me.kind !== "claude") values.worker_id = owner.id;
      }
      if (!Object.keys(values).length) return detail({ workspaceId, id });
      return save({ workspaceId, me, item, people, revision, values, events: history.map((line) => ({ kind: "change", text: line })) });
    },
    /** Sends a plan for approval. A new plan always needs a new OK. */
    async sendPlan({ workspaceId, me, id, revision, plan }) {
      const [item, people] = await Promise.all([requireItem(workspaceId, id), store.listPeople({ workspaceId })]);
      if (item.status === "done") throw todoError(409, item.closedBy ? "This item is closed. Reopen it first." : "This item is done. Move it back to New first.");
      const clean = Object.fromEntries(Object.entries(PLAN_PARTS).map(([key, label]) => [key, text(plan?.[key], label, { max: 6000, required: key === "what" })]));
      const values = { ...noApproval, status: "needs_ok", owner_id: firstApprover(people).id, worker_id: me.id, plan: { ...clean, by: me.id, at: now() } };
      return save({ workspaceId, me, item, people, revision, values, events: [{ kind: "change", text: item.plan ? "Sent a new plan for approval." : "Sent a plan for approval." }] });
    },
    async approve({ workspaceId, me, id, revision }) {
      if (!me.canApprove) throw todoError(403, "Your sign-in can't approve items.");
      const [item, people] = await Promise.all([requireItem(workspaceId, id), store.listPeople({ workspaceId })]);
      if (item.status !== "needs_ok") throw todoError(409, "This item is not waiting for an OK any more.");
      return save({ workspaceId, me, item, people, revision, values: moveTo("approved", { item, type: item.type, me, people }), events: [{ kind: "change", text: item.plan ? "Approved the plan." : "Approved this." }] });
    },
    /** Needs a comment: either its text, or one of the sender's own that was saved just before because it has files. */
    async sendBack({ workspaceId, me, id, revision, note, commentId = null }) {
      const [item, people] = await Promise.all([requireItem(workspaceId, id), store.listPeople({ workspaceId })]);
      const comment = commentId == null ? text(note, "The comment", { max: 6000, required: true }) : "";
      if (!["needs_ok", "ready_to_check"].includes(item.status)) throw todoError(409, "This item is not waiting for an answer any more.");
      if (item.status === "needs_ok" && !me.canApprove) throw todoError(403, "Your sign-in can't answer this plan.");
      if (me.kind === "claude" && item.createdBy !== me.id) throw todoError(403, "Whoever added this item checks it.");
      if (commentId != null && !(await store.listEvents({ workspaceId, itemId: id })).some((event) => event.id === commentId && event.kind === "note" && event.personId === me.id)) throw todoError(404, "The comment for this was not found. Write it again.");
      const worker = workerFor(item, people);
      const values = item.status === "needs_ok" ? { status: "new", ...noApproval, owner_id: worker } : { status: "in_progress", owner_id: worker, worker_id: worker };
      // Work that got this far without an OK, such as a research task, just goes on.
      return save({ workspaceId, me, item, people, revision, values, events: [{ kind: "change", text: item.status === "needs_ok" ? "Sent the plan back." : "Sent this back for changes." }, ...(comment ? [{ kind: "note", text: comment }] : [])] });
    },
    /** Takes an item that is not needed any more off the open list. It counts as done, but shows that it was closed. */
    async close({ workspaceId, me, id, revision, note }) {
      const [item, people] = await Promise.all([requireItem(workspaceId, id), store.listPeople({ workspaceId })]);
      const reason = text(note, "The reason", { max: 6000 });
      if (item.status === "done") throw todoError(409, item.closedBy ? "This item is already closed." : "This item is already done.");
      if (me.kind === "claude" && item.createdBy !== me.id) throw todoError(403, "Only a person or whoever added this item can close it.");
      return save({ workspaceId, me, item, people, revision, values: { status: "done", closed_by: me.id }, events: [{ kind: "change", text: "Closed this, not needed." }, ...(reason ? [{ kind: "note", text: reason }] : [])] });
    },
    /** Puts a closed item back to New, with whoever was working on it. It needs a new OK. */
    async reopen({ workspaceId, me, id, revision }) {
      const [item, people] = await Promise.all([requireItem(workspaceId, id), store.listPeople({ workspaceId })]);
      if (!item.closedBy) throw todoError(409, "This item is not closed.");
      if (me.kind === "claude" && (item.createdBy !== me.id || people.find((entry) => entry.id === item.closedBy)?.kind !== "claude")) throw todoError(403, "Only a person can reopen this item.");
      return save({ workspaceId, me, item, people, revision, values: { status: "new", ...noApproval, closed_by: null, owner_id: item.workerId || item.ownerId }, events: [{ kind: "change", text: "Reopened this." }] });
    },
    /**
     * Adds a comment. Its files are either uploaded first with startUpload (fileIds), or sent
     * inside the request (files), for a Claude that can only reach this app.
     */
    async addNote({ workspaceId, me, id, note, fileIds = [], files = [] }) {
      await requireItem(workspaceId, id);
      if (!Array.isArray(fileIds) || !Array.isArray(files)) throw todoError(400, "The files could not be read.");
      const ids = [...new Set(fileIds)];
      if (ids.length + files.length > MAX_COMMENT_FILES) throw todoError(400, `A comment can have at most ${MAX_COMMENT_FILES} files.`);
      const written = text(note, "The comment", { max: 20000, required: !ids.length && !files.length });
      const sent = files.map(readInlineFile);
      const kept = [];
      for (const fileId of ids) {
        const file = await requireFile(workspaceId, fileId, id);
        if (file.personId !== me.id || file.ready) throw todoError(409, `${file.name} can't be added to this comment. Attach it again.`);
        const size = await arrivedSize(workspaceId, file);
        kept.push({ id: file.id, name: file.name, size, thumbPath: await savePreview(file, size) });
      }
      for (const { info, bytes } of sent) {
        const saved = await store.addFile({ workspaceId, personId: me.id, itemId: id, ...info });
        await store.write(saved.path, bytes, info.mimeType);
        kept.push({ id: saved.id, name: info.name, size: info.size, thumbPath: await savePreview({ ...info, ...saved }, info.size, bytes) });
      }
      await store.addComment({ workspaceId, personId: me.id, itemId: id, text: written || `Attached ${kept.map((file) => file.name).join(", ")}.`, files: kept });
      return added({ workspaceId, me, id });
    },
    async startUpload({ workspaceId, me, id, file }) {
      await requireItem(workspaceId, id);
      const { name, mimeType, size } = checkFile(file);
      const saved = await store.addFile({ workspaceId, personId: me.id, itemId: id, name, mimeType, size });
      return { fileId: saved.id, upload: await store.createUpload(saved.path) };
    },
    async finishUpload({ workspaceId, me, id, fileId }) {
      const file = await requireFile(workspaceId, fileId, id);
      if (file.personId !== me.id) throw todoError(403, "Only the person who started this upload can finish it.");
      if (file.ready) return detail({ workspaceId, id });
      const size = await arrivedSize(workspaceId, file);
      return keepFile({ workspaceId, me, id, file, size });
    },
    /** A small file sent inside the request, for a Claude that can only reach this app. */
    async uploadFile({ workspaceId, me, id, file }) {
      await requireItem(workspaceId, id);
      const { info, bytes } = readInlineFile(file);
      const saved = await store.addFile({ workspaceId, personId: me.id, itemId: id, ...info });
      await store.write(saved.path, bytes, info.mimeType);
      return keepFile({ workspaceId, me, id, file: { ...info, ...saved, itemId: id, personId: me.id }, size: bytes.length, bytes });
    },
    async removeFile({ workspaceId, me, id, fileId }) {
      const file = await requireFile(workspaceId, fileId, id);
      if (me.kind === "claude" && file.personId !== me.id) throw todoError(403, "Only a person can remove somebody else's file.");
      await store.deleteFile({ workspaceId, file });
      if (file.ready) await store.addEvent({ workspaceId, personId: me.id, itemId: id, kind: "change", text: `Removed ${file.name}.` });
      return detail({ workspaceId, id });
    },
    async downloadLink({ workspaceId, fileId }) {
      const file = await requireFile(workspaceId, fileId);
      return { link: (await store.links([file.path], file.name)).get(file.path) };
    },
    async fileContent({ workspaceId, fileId }) {
      const file = await requireFile(workspaceId, fileId);
      return { file, bytes: await store.read(file.path) };
    },
  };

  async function requireFile(workspaceId, fileId, itemId = null) {
    const file = typeof fileId === "string" && UUID.test(fileId) ? await store.getFile({ workspaceId, id: fileId }) : null;
    if (!file || (itemId && file.itemId !== itemId)) throw todoError(404, "This file was not found.");
    return file;
  }
  function checkFile(file) {
    const name = text(file?.name, "The file name", { max: 200, required: true });
    const size = Number(file?.size);
    if (!Number.isInteger(size) || size <= 0) throw todoError(400, `${name} is empty.`);
    if (size > MAX_FILE_BYTES) throw todoError(400, `${name} is too large. Files can be at most 50 MB.`);
    const mimeType = typeof file.type === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type.toLowerCase() : "application/octet-stream";
    return { name, size, mimeType };
  }
  function readInlineFile(file) {
    const encoded = typeof file?.dataBase64 === "string" ? file.dataBase64 : "";
    const bytes = Buffer.from(encoded, "base64");
    if (!bytes.length || bytes.toString("base64") !== encoded) throw todoError(400, "The file could not be read.");
    if (bytes.length > MAX_INLINE_BYTES) throw todoError(400, "Files sent this way can be at most 3 MB.");
    return { info: checkFile({ ...file, size: bytes.length }), bytes };
  }
  /** How large an upload really is. One that never arrived is forgotten. */
  async function arrivedSize(workspaceId, file) {
    const size = await store.storedSize(file.path);
    if (size && size <= MAX_FILE_BYTES) return size;
    await store.deleteFile({ workspaceId, file });
    throw todoError(400, `${file.name} did not upload. Add it again.`);
  }
  // A picture that cannot be read still counts as a file; it only gets no preview.
  async function savePreview(file, size, bytes = null) {
    if (!PICTURES.has(file.mimeType) || size > MAX_THUMB_SOURCE_BYTES) return null;
    try {
      const thumb = await makeThumb(bytes || await store.read(file.path));
      await store.write(`${file.path}-thumb`, thumb, "image/webp");
      return `${file.path}-thumb`;
    } catch (error) {
      console.error("To-Do picture preview failed", error?.name || "Error");
      return null;
    }
  }
  async function keepFile({ workspaceId, me, id, file, size, bytes = null }) {
    const thumbPath = await savePreview(file, size, bytes);
    await store.finishFile({ workspaceId, id: file.id, size, thumbPath });
    await store.addEvent({ workspaceId, personId: me.id, itemId: id, kind: "change", text: `Added ${file.name}.` });
    return added({ workspaceId, me, id });
  }
}

async function defaultThumb(bytes) {
  const { default: sharp } = await import("sharp");
  return sharp(bytes, { limitInputPixels: 80_000_000 }).rotate().resize(480, 480, { fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
}
