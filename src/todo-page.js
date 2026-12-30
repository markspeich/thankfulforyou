import { fetchTodo, fetchTodoDownload, fetchTodoItem, runTodoAction, sendTodoFile, todoFileUrl } from "./todo-api.js";
import { isAuthenticationError, runAuthenticatedRequest } from "./authenticated-request.js";
import { linkTodoText } from "./todo-links.js";

// Items keep the saved name new_design from before the type was called Graphic Design.
export const TODO_TYPES = { new_design: "Graphic Design", app_change: "App change", general_task: "General Task", marketing: "Marketing", other: "Other" };
export const TODO_PRIORITIES = { high: "High", normal: "Normal", low: "Low" };
const STATUS_ORDER = ["new", "needs_ok", "approved", "in_progress", "ready_to_check", "done"];
const LIST_ORDER = ["needs_ok", "ready_to_check", "new", "in_progress", "approved", "done"];
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_COMMENT_FILES = 10;
const VIEW_KEY = "thankfulforyou.todo-view";
const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };
const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const options = (choices, selected) => choices.map(([value, label]) => `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");

export function todoStatusLabels({ me, people }) {
  const approvers = people.filter((person) => person.canApprove).map((person) => person.name);
  const waiting = me.canApprove ? "Needs your OK" : approvers.length === 1 ? `Needs ${approvers[0]}'s OK` : "Needs an OK";
  return { new: "New", needs_ok: waiting, approved: "Approved", in_progress: "In progress", ready_to_check: "Ready to check", done: "Done" };
}
/** The server saves this line, in these words, whenever an item goes to somebody else. */
const isHandover = (event) => event.kind === "change" && event.text.startsWith("Handed this to ");
export const needsMe = (item, me) => item.ownerId === me.id && item.status !== "done";
export function sortTodoItems(items) {
  return [...items].sort((a, b) => (a.status === "done" && b.status === "done" ? String(b.doneAt).localeCompare(String(a.doneAt)) : PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.number - b.number));
}
/** Nobody picked means everyone, and no status picked means any status. */
const isPicked = (picks, value) => !picks.size || picks.has(value);
export function filterTodoItems(items, { owners = new Set(), statuses = new Set(), search = "" }) {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (!isPicked(owners, item.ownerId) || !isPicked(statuses, item.status)) return false;
    const haystack = `#${item.number} ${item.title} ${item.details}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
function formatTime(value) {
  const date = new Date(value);
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? `Today at ${time}` : `${date.toLocaleDateString("en-US", { month: "long", day: "numeric" })} at ${time}`;
}
const extension = (name) => (name.includes(".") ? name.split(".").pop().slice(0, 5).toUpperCase() : "File");
// Pictures every browser can show. The server makes previews of the same kinds.
const PICTURE_EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const FILE_INPUTS = { new: "todoNewFiles", comment: "todoCommentFiles", "send-back": "todoSendBackFiles" };
/** Browsers call every pasted picture "image.png", so each one gets its own number. Copied files keep their names. */
export function namePastedFiles(files, takenNames = []) {
  const taken = new Set(takenNames.map((name) => name.toLowerCase().replace(/\.[^.]*$/, "")));
  return files.map((file) => {
    const ending = PICTURE_EXTENSIONS[file.type];
    if (!ending || !/^image\.\w+$/i.test(file.name)) return file;
    let number = 1;
    while (taken.has(`screenshot ${number}`)) number += 1;
    taken.add(`screenshot ${number}`);
    return new File([file], `Screenshot ${number}.${ending}`, { type: file.type, lastModified: file.lastModified });
  });
}
const CLOSED_PILL = '<span class="catalog-pill is-neutral">Closed, not needed</span>';
const blankDraft = () => ({ title: "", details: "", type: "new_design", priority: "normal", files: [] });

export function createTodoPage({ root, getAccessToken, onAccessToken, onAuthenticationRequired = () => {}, onChange = () => {}, onSelect = () => {}, dialogs = {} }) {
  let data = null;
  let error = "";
  let detailError = "";
  let loadedAt = 0;
  let busy = false;
  let epoch = 0;
  let version = 0;
  let loading = null;
  let refreshing = false; // the Refresh button is working
  let selected = null; // item number, as in the address
  let details = new Map();
  let unchecked = new Set(); // items whose saved comments and files were not read again since they were opened
  let detailRead = 0; // the newest read of an open item; older ones are dropped
  const picks = { owners: new Set(), statuses: new Set() };
  let openMenu = null; // The filter dropdown that is open, if any
  let search = "";
  let view = readView();
  let draft = null; // the open Add item form
  let edit = null; // the open Edit form
  let closing = null; // the open Close item form
  let sendBacks = new Map(); // Send back forms not sent yet, by item
  let comments = new Map(); // comments not added yet, by item
  let commentError = "";
  const previews = new Map(); // addresses of attached pictures that are not sent yet, by file
  let historyOpen = false;
  let planOpen = false;
  let showDone = false; // Done starts hidden on every visit

  function readView() { try { return localStorage.getItem(VIEW_KEY) === "board" ? "board" : "list"; } catch { return "list"; } }
  const send = (operation) => runAuthenticatedRequest((accessToken) => operation(accessToken), { accessToken: getAccessToken?.() || null, onAccessToken });
  const person = (id) => data.people.find((entry) => entry.id === id);
  const personName = (id) => (id === data.me.id ? "You" : person(id)?.name || "Someone");
  const commentDraft = (id) => { if (!comments.has(id)) comments.set(id, { text: "", files: [] }); return comments.get(id); };
  const sendBackDraft = () => sendBacks.get(current()?.id) || null;
  const current = () => data?.items.find((item) => item.number === selected) || null;

  function applyList(next) {
    version += 1;
    data = next;
    error = "";
    // A saved Send back comment only answers the wait it was written for.
    for (const [id, { commentId }] of sendBacks) if (commentId && !["needs_ok", "ready_to_check"].includes(data.items.find((item) => item.id === id)?.status)) sendBacks.delete(id);
    onChange(data.items.filter((item) => needsMe(item, data.me)).length);
  }
  function applyDetail(item) {
    details.set(item.id, item);
    unchecked.delete(item.id);
    if (item.id === current()?.id) detailError = "";
    if (!data) return;
    const { events: _events, files, ...summary } = item;
    const entry = { ...summary, fileCount: files.length, cover: files.find((file) => file.thumb)?.thumb || null };
    applyList({ ...data, items: [...data.items.filter((other) => other.id !== item.id), entry] });
  }

  // Runs in the background on every page, so a failure shows here and never interrupts other work.
  // Returns false when something was saved meanwhile, because the list it read is then already old.
  async function refresh({ maxAgeMs = 0, withDetail = true } = {}) {
    if (loading) return loading;
    if (maxAgeMs && Date.now() - loadedAt < maxAgeMs) return undefined;
    const requestEpoch = epoch;
    const requestVersion = version;
    loading = (async () => {
      try {
        const next = await send((accessToken) => fetchTodo({ accessToken }));
        if (requestEpoch !== epoch) return true;
        if (requestVersion !== version) return false;
        const before = current();
        applyList(next);
        loadedAt = Date.now();
        const after = current();
        if (before && after && before.revision !== after.revision) unchecked.add(after.id);
        render();
        if (withDetail && !root.hidden) void loadDetail();
        return true;
      } catch (failure) {
        if (requestEpoch !== epoch) return true;
        if (isAuthenticationError(failure) && !root.hidden) { onAuthenticationRequired(failure.message); return true; }
        error = failure.message;
        render();
        return true;
      } finally {
        if (requestEpoch === epoch) loading = null;
      }
    })();
    return loading;
  }
  /** The Refresh button: reads the list, then the open item. Forms and attached files are kept apart from both. */
  async function refreshAll() {
    if (refreshing) return;
    const requestEpoch = epoch;
    const focused = document.activeElement?.id;
    refreshing = true;
    render();
    try {
      await loading;
      if (!await refresh({ withDetail: false })) await refresh({ withDetail: false });
      if (requestEpoch === epoch && !error) await loadDetail({ report: true });
    } finally {
      if (requestEpoch === epoch) {
        refreshing = false;
        render();
        // A button that is turned off loses the focus.
        if (["todoRefresh", "todoReload"].includes(focused) && document.activeElement === document.body) root.querySelector("#todoRefresh")?.focus({ preventScroll: true });
      }
    }
  }
  /** Reads the newest comments and files of the open item. A copy saved earlier stays on screen meanwhile. */
  async function loadDetail({ report = false } = {}) {
    const item = current();
    if (!item) return;
    const requestEpoch = epoch;
    detailRead += 1;
    const read = detailRead;
    const dropped = () => requestEpoch !== epoch || read !== detailRead || current()?.id !== item.id;
    try {
      let requestVersion;
      let result;
      // Something saved meanwhile can be newer than this answer, so it is read again.
      do {
        requestVersion = version;
        result = await send((accessToken) => fetchTodoItem({ id: item.id, accessToken }));
        if (dropped()) return;
      } while (requestVersion !== version);
      applyDetail(result.item);
      render();
    } catch (failure) {
      if (dropped()) return;
      if (isAuthenticationError(failure)) { onAuthenticationRequired(failure.message); return; }
      if (report && details.has(item.id) && !unchecked.has(item.id)) { error = failure.message; return; }
      detailError = failure.message;
      render();
    }
  }
  async function reloadAfterFailure(id) {
    try {
      const requestEpoch = epoch;
      const result = await send((accessToken) => fetchTodoItem({ id, accessToken }));
      if (requestEpoch === epoch) { applyDetail(result.item); render(); }
    } catch { /* The dialog already explains the failure. */ }
  }

  async function run({ title, description, progressLabel = "Saving...", failure, itemId = null }, operation) {
    if (busy) return false;
    const requestEpoch = epoch;
    busy = true;
    dialogs.start?.({ title, description, progressLabel });
    try {
      await operation((payload) => send((accessToken) => runTodoAction({ ...payload, accessToken })), requestEpoch);
      if (requestEpoch !== epoch) return false;
      dialogs.close?.();
      render();
      return true;
    } catch (requestError) {
      if (requestEpoch !== epoch) return false;
      if (isAuthenticationError(requestError)) { dialogs.close?.(); onAuthenticationRequired(requestError.message); return false; }
      dialogs.error?.(requestError, failure);
      render();
      if (itemId) void reloadAfterFailure(itemId);
      return false;
    } finally {
      if (requestEpoch === epoch) busy = false;
    }
  }
  const act = (labels, payload, after = () => {}) => {
    const item = current();
    return run({ ...labels, itemId: item.id }, async (request, requestEpoch) => {
      const result = await request({ ...payload, id: item.id, revision: item.revision });
      if (requestEpoch !== epoch) return;
      after();
      applyDetail(result.item);
    });
  };

  const tooLarge = (files) => files.find((file) => file.size > MAX_FILE_BYTES);
  /** Sends one file to storage and returns its id. The item does not show it yet. */
  async function upload(request, id, file, label) {
    dialogs.start?.({ title: "Adding Files", description: file.name, progressLabel: label });
    const started = await request({ action: "startUpload", id, file: { name: file.name, type: file.type, size: file.size } });
    try {
      await sendTodoFile({ upload: started.upload, file });
    } catch (failure) {
      await request({ action: "removeFile", id, fileId: started.fileId }).catch(() => {});
      throw failure instanceof TypeError ? new Error(`${file.name} did not upload. Check your connection, then add it again.`) : failure;
    }
    return started.fileId;
  }
  async function uploadAll(request, requestEpoch, id, files) {
    for (const [index, file] of files.entries()) {
      const fileId = await upload(request, id, file, `Uploading ${index + 1} of ${files.length}...`);
      const result = await request({ action: "finishUpload", id, fileId });
      if (requestEpoch !== epoch) return;
      applyDetail(result.item);
    }
  }
  function addFiles(files) {
    const large = tooLarge(files);
    if (large) { dialogs.error?.(new Error(`${large.name} is too large. Files can be at most 50 MB.`)); return; }
    const item = current();
    if (files.length && item) void run({ title: "Adding Files", description: files[0].name, failure: "Unable to add the files.", itemId: item.id }, (request, requestEpoch) => uploadAll(request, requestEpoch, item.id, files));
  }
  /** The new item, comment, or Send back that a form is for. */
  const attachDraft = (form) => (form === "new" ? draft : form === "comment" ? commentDraft(current().id) : sendBackDraft());
  function setAttachError(form, message) { if (form === "comment") commentError = message; else attachDraft(form).error = message; }
  function attach(form, files) {
    if (!files.length) return;
    attachDraft(form).files.push(...files);
    setAttachError(form, "");
    render();
  }
  function previewUrl(file) {
    if (!previews.has(file)) previews.set(file, URL.createObjectURL(file));
    return previews.get(file);
  }
  function forgetPreviews(files) { for (const file of files) { if (previews.has(file)) URL.revokeObjectURL(previews.get(file)); previews.delete(file); } }
  function commentFilesError(files) {
    const large = tooLarge(files);
    if (files.length > MAX_COMMENT_FILES) return `A comment can have at most ${MAX_COMMENT_FILES} files.`;
    return large ? `${large.name} is too large. Files can be at most 50 MB.` : "";
  }
  /** Saves a comment with all its files or not at all, and returns the item and the uploaded files' ids. */
  async function postComment(request, id, { text, files }) {
    const fileIds = [];
    try {
      for (const [index, file] of files.entries()) fileIds.push(await upload(request, id, file, `Uploading ${index + 1} of ${files.length}...`));
      const { item } = await request({ action: "addNote", id, note: text, ...(fileIds.length ? { fileIds } : {}) });
      return { item, fileIds };
    } catch (failure) {
      if (!isAuthenticationError(failure)) await Promise.all(fileIds.map((fileId) => request({ action: "removeFile", id, fileId }).catch(() => {})));
      throw failure;
    }
  }
  // The comment stays in the box when it fails.
  async function addComment() {
    const { id, title } = current();
    const comment = commentDraft(id);
    commentError = !comment.text.trim() && !comment.files.length ? "Write a comment or attach a file first." : commentFilesError(comment.files);
    if (commentError) { render(); root.querySelector("#todoComment")?.focus(); return; }
    const saved = await run({ title: "Adding Comment", description: title, failure: "Unable to add the comment.", itemId: id }, async (request, requestEpoch) => {
      const { item } = await postComment(request, id, comment);
      if (requestEpoch !== epoch) return;
      comments.delete(id);
      forgetPreviews(comment.files);
      applyDetail(item);
    });
    if (saved) root.querySelector("#todoComment")?.focus({ preventScroll: true });
  }
  // Files need the comment saved first. If the item then cannot be sent back, the saved comment is used for the next try.
  async function sendItemBack() {
    const { id, title, revision } = current();
    const answer = sendBackDraft();
    if (!answer.commentId) {
      answer.error = answer.text.trim() ? commentFilesError(answer.files) : "Write what should change, so the next try can fix it.";
      if (answer.error) { render(); root.querySelector("#todoSendBack")?.focus(); return; }
    }
    const labels = { title: "Sending Back", description: title };
    const saved = await run({ ...labels, failure: "Unable to send this back.", itemId: id }, async (request, requestEpoch) => {
      if (answer.files.length) {
        const { item, fileIds } = await postComment(request, id, answer);
        if (requestEpoch !== epoch) return;
        answer.commentId = item.files.find((file) => file.id === fileIds[0]).commentId;
        forgetPreviews(answer.files);
        answer.files = [];
        applyDetail(item);
        dialogs.start?.({ ...labels, progressLabel: "Saving..." });
      }
      try {
        // The revision is the one on screen before the upload, so a change made meanwhile is seen before it is sent back.
        const result = await request({ action: "sendBack", id, revision, ...(answer.commentId ? { commentId: answer.commentId } : { note: answer.text }) });
        if (requestEpoch !== epoch) return;
        sendBacks.delete(id);
        applyDetail(result.item);
      } catch (failure) {
        if (!answer.commentId || isAuthenticationError(failure)) throw failure;
        throw new Error(`Your comment and files are saved, but this is not sent back yet. ${failure.message}`);
      }
    });
    if (saved) focusTitle();
  }
  async function createItem() {
    const { files, ...values } = draft;
    const large = tooLarge(files);
    if (!values.title.trim()) { root.querySelector("#todoNewTitle")?.focus(); draft.error = "Say what it is first."; render(); return; }
    if (large) { draft.error = `${large.name} is too large. Files can be at most 50 MB.`; render(); return; }
    await run({ title: "Adding Item", description: values.title.trim(), failure: "Unable to add the item." }, async (request, requestEpoch) => {
      const { item } = await request({ action: "create", title: values.title, details: values.details, type: values.type, priority: values.priority });
      if (requestEpoch !== epoch) return;
      // The item is saved from here on, so a file that fails must not add it a second time.
      draft = null;
      forgetPreviews(files);
      applyDetail(item);
      clearPicks(); search = "";
      select(item.number, { focus: false });
      try { await uploadAll(request, requestEpoch, item.id, files); } catch (failure) {
        if (isAuthenticationError(failure)) throw failure;
        throw new Error(`The item was added, but a file was not. ${failure.message}`);
      }
    });
  }
  async function download(fileId) {
    await run({ title: "Preparing Download", description: "Getting the file.", progressLabel: "Working...", failure: "Unable to download this file." }, async () => {
      const { link } = await send((accessToken) => fetchTodoDownload({ fileId, accessToken }));
      const anchor = document.createElement("a");
      anchor.href = todoFileUrl(link);
      anchor.download = "";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
    });
  }

  /** Comments do not change an item's revision, so what was saved from an earlier look is always read again. */
  function markUnchecked() { const item = current(); if (item) unchecked.add(item.id); }
  function show(number) {
    selected = number;
    edit = null; closing = null; detailError = ""; commentError = ""; historyOpen = false; planOpen = false;
  }
  function select(number, { focus = true, route = true } = {}) {
    show(number);
    markUnchecked();
    if (route) onSelect(number == null ? null : String(number));
    render();
    if (focus) (root.querySelector("#todoDetailTitle") || root.querySelector("h1"))?.focus({ preventScroll: number != null && window.innerWidth > 900 });
    void loadDetail();
  }

  const button = (action, label, tone = "", extra = "") => `<button type="button" class="catalog-button ${tone}" data-todo-action="${action}" ${extra}>${label}</button>`;
  const linked = (text) => linkTodoText(text, { items: data.items });
  const errorText = (message) => (message ? `<p class="catalog-error" role="alert">${escapeHtml(message)}</p>` : "");
  const picture = (path, className) => `<img class="${className}" src="${escapeHtml(todoFileUrl(path))}" alt="" loading="lazy">`;

  /** The files attached in a form and not sent yet. */
  function attachedMarkup(form) {
    const { files } = attachDraft(form);
    const face = (file) => (PICTURE_EXTENSIONS[file.type] ? `<img class="todo-new-face" src="${escapeHtml(previewUrl(file))}" alt="">` : `<span class="todo-new-face" aria-hidden="true">${escapeHtml(extension(file.name))}</span>`);
    return files.length ? `<ul class="todo-new-files">${files.map((file, index) => `<li>${face(file)}<span>${escapeHtml(file.name)}</span><button type="button" class="catalog-link-button" data-todo-action="leave-out" data-form="${form}" data-index="${index}" aria-label="Leave out ${escapeHtml(file.name)}">Remove</button></li>`).join("")}</ul>` : "";
  }
  const attachButton = (form) => `<label class="catalog-button todo-attach">Attach files<input type="file" multiple data-attach-files id="${FILE_INPUTS[form]}"></label>`;
  const attachHint = '<p class="todo-meta todo-attach-hint">You can also paste a screen capture or drop files here.</p>';

  function addForm() {
    return `<form class="catalog-card todo-form" data-todo-form="new" data-attach novalidate><h2>Add item</h2>
      <div class="todo-field"><label for="todoNewTitle">What is it?</label><input id="todoNewTitle" data-draft="title" maxlength="200" placeholder="Sunflower badge reel" value="${escapeHtml(draft.title)}"></div>
      <div class="todo-field"><label for="todoNewDetails">Details</label><textarea id="todoNewDetails" data-draft="details" rows="4" maxlength="20000" placeholder="Colors, wording, sizes, links">${escapeHtml(draft.details)}</textarea></div>
      <div class="todo-form-row"><div class="todo-field"><label for="todoNewType">Type</label><select id="todoNewType" data-draft="type">${options(Object.entries(TODO_TYPES), draft.type)}</select></div>
        <div class="todo-field"><label for="todoNewPriority">Priority</label><select id="todoNewPriority" data-draft="priority">${options(Object.entries(TODO_PRIORITIES), draft.priority)}</select></div></div>
      <div class="todo-field"><label for="todoNewFiles">Pictures or files</label><input id="todoNewFiles" type="file" multiple data-attach-files>${attachHint}${attachedMarkup("new")}</div>
      ${errorText(draft.error)}<div class="catalog-actions"><button type="submit" class="catalog-button is-primary">Add to the list</button>${button("cancel-new", "Cancel")}</div></form>`;
  }
  const metaLine = (item) => `${TODO_TYPES[item.type]}, from ${item.createdBy === data.me.id ? "you" : personName(item.createdBy)}${item.fileCount ? `, ${item.fileCount} ${item.fileCount === 1 ? "file" : "files"}` : ""}`;
  function row(item) {
    const high = item.priority === "high" && item.status !== "done";
    return `<li><button type="button" class="todo-row${item.number === selected ? " is-selected" : ""}" data-todo-open="${item.number}" id="todoRow${item.number}" ${item.number === selected ? 'aria-current="true"' : ""}>
      ${item.cover ? picture(item.cover, "todo-cover") : ""}<span class="todo-row-text"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(metaLine(item))}</span></span>
      ${item.closedBy ? CLOSED_PILL : ""}${high ? '<span class="catalog-pill is-bad">High</span>' : ""}<span class="todo-owner"><span class="catalog-visually-hidden">Who has it: </span>${escapeHtml(personName(item.ownerId))}</span></button></li>`;
  }
  function card(item) {
    return `<li><button type="button" class="todo-row todo-board-card${item.number === selected ? " is-selected" : ""}" data-todo-open="${item.number}" id="todoRow${item.number}" ${item.number === selected ? 'aria-current="true"' : ""}>
      ${item.cover ? picture(item.cover, "todo-board-cover") : ""}<strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(personName(item.ownerId))}${item.priority === "high" && item.status !== "done" ? ", high priority" : ""}</span>${item.closedBy ? CLOSED_PILL : ""}</button></li>`;
  }

  function planMarkup(item) {
    if (item.status !== "needs_ok" && !item.plan) return "";
    const waiting = item.status === "needs_ok";
    const part = (label, value) => (value ? `<div><h4>${label}</h4><p class="todo-text">${linked(value)}</p></div>` : "");
    const body = item.plan ? part("What will be done", item.plan.what) + part("Not a good idea", item.plan.notAdvised) + part("Risks", item.plan.risks) : "<p>No plan was written for this.</p>";
    if (!waiting) return `<details class="todo-plan" data-todo-plan${planOpen ? " open" : ""}><summary>${item.approvedAt ? `The approved plan` : "The last plan"}</summary>${body}</details>`;
    const actions = !data.me.canApprove ? "" : sendBackDraft()?.open ? sendBackForm() : `<div class="catalog-actions">${button("approve", "Approve", "is-primary")}${button("open-send-back", "Send back")}</div>`;
    return `<section class="todo-plan"><h3>${data.me.canApprove ? "The plan, for your OK" : "The plan"}</h3>${body}${actions}</section>`;
  }
  function sendBackForm() {
    const { text, error: problem, commentId } = sendBackDraft();
    if (commentId) return `<form class="todo-field" data-todo-form="send-back" novalidate><p>Your comment and files are saved under Comments, but this is not sent back yet. Check what changed, then choose Send back.</p><div class="catalog-actions"><button type="submit" class="catalog-button is-primary">Send back</button>${button("cancel-send-back", "Not now")}</div></form>`;
    return `<form class="todo-field" data-todo-form="send-back" data-attach novalidate><label for="todoSendBack">What should change?</label><textarea id="todoSendBack" rows="3" maxlength="6000" data-send-back>${escapeHtml(text)}</textarea>${attachHint}${attachedMarkup("send-back")}${errorText(problem)}<div class="catalog-actions"><button type="submit" class="catalog-button is-primary">Send back</button>${attachButton("send-back")}${button("cancel-send-back", "Cancel")}</div></form>`;
  }
  function fileMarkup(file) {
    const name = escapeHtml(file.name);
    const face = file.thumb || file.view ? picture(file.thumb || file.view, "todo-file-face") : `<span class="todo-file-face">${escapeHtml(extension(file.name))}</span>`;
    const open = file.view ? `<a href="${escapeHtml(todoFileUrl(file.view))}" target="_blank" rel="noopener" aria-label="Open ${name}">${face}</a>` : face;
    return `<li>${open}<span class="todo-file-name">${name}</span><span class="todo-file-actions"><button type="button" class="catalog-link-button" data-todo-action="download" data-file="${file.id}" aria-label="Download ${name}">Download</button><button type="button" class="catalog-link-button" data-todo-action="remove-file" data-file="${file.id}" data-name="${name}" aria-label="Remove ${name}">Remove</button></span></li>`;
  }
  function eventMarkup(event, files = []) {
    const attached = files.filter((file) => file.commentId === event.id);
    const who = person(event.personId);
    return `<li class="todo-event${event.kind === "change" ? " is-change" : ""}"><span class="todo-avatar" aria-hidden="true"${who?.kind === "claude" ? ' data-claude=""' : ""}>${escapeHtml((who?.name || "?")[0].toUpperCase())}</span><div><strong>${escapeHtml(personName(event.personId))}</strong> <time datetime="${escapeHtml(event.createdAt)}">${escapeHtml(formatTime(event.createdAt))}</time><p class="todo-text">${event.kind === "note" ? linked(event.text) : escapeHtml(event.text)}</p>${attached.length ? `<ul class="todo-files">${attached.map(fileMarkup).join("")}</ul>` : ""}</div></li>`;
  }
  /** A handover among the comments: one quiet line, so what people wrote stands out. */
  const handoverMarkup = (event) => `<li class="todo-handover"><span>${escapeHtml(personName(event.personId))}: ${escapeHtml(event.text)}</span> <time datetime="${escapeHtml(event.createdAt)}">${escapeHtml(formatTime(event.createdAt))}</time></li>`;

  function closeForm(item) {
    const worker = item.workerId && item.workerId !== data.me.id ? person(item.workerId) : null;
    const started = item.status !== "in_progress" ? "" : `<p class="todo-close-warning">Closing this doesn't stop work that has already started.${worker ? ` Tell ${escapeHtml(worker.kind === "claude" ? `the ${worker.name} project` : worker.name)} to stop, too.` : ""}</p>`;
    return `<form class="todo-field todo-close-form" data-todo-form="close" novalidate><label for="todoCloseReason">Why is this not needed? (optional)</label><textarea id="todoCloseReason" rows="3" maxlength="6000" data-close-reason>${escapeHtml(closing.text)}</textarea>${started}<div class="catalog-actions"><button type="submit" class="catalog-button is-primary">Close item</button>${button("cancel-close-item", "Cancel")}</div></form>`;
  }
  const closedMarkup = (item) => `<section class="todo-closed"><p><strong>Closed, not needed.</strong> ${escapeHtml(personName(item.closedBy))} closed this ${escapeHtml(formatTime(item.doneAt).replace(/^(Today)?/, (today) => (today ? "today" : "on ")))}.${item.approvedAt ? " If you reopen it, it needs approval again." : ""}</p><div class="catalog-actions">${button("reopen", "Reopen")}</div></section>`;

  function detailMarkup() {
    const item = current();
    const back = `<button type="button" class="catalog-button todo-back" data-todo-action="close">Back to the list</button>`;
    if (!item) return `<article class="catalog-card todo-detail">${back}<p>Item ${selected} was not found. It may be an older finished item.</p></article>`;
    const full = details.get(item.id);
    const said = full ? full.events.filter((event) => event.kind === "note") : [];
    const talk = full ? full.events.filter((event) => event.kind === "note" || isHandover(event)) : [];
    const writing = commentDraft(item.id);
    const labels = todoStatusLabels(data);
    const statuses = STATUS_ORDER.filter((status) => status !== "approved" || data.me.canApprove || item.status === "approved").map((status) => [status, labels[status]]);
    const header = edit
      ? `<form class="todo-form" data-todo-form="edit" novalidate><div class="todo-field"><label for="todoEditTitle">What is it?</label><input id="todoEditTitle" data-edit="title" maxlength="200" value="${escapeHtml(edit.title)}"></div><div class="todo-field"><label for="todoEditDetails">Details</label><textarea id="todoEditDetails" data-edit="details" rows="6" maxlength="20000">${escapeHtml(edit.details)}</textarea></div><div class="todo-field"><label for="todoEditType">Type</label><select id="todoEditType" data-edit="type">${options(Object.entries(TODO_TYPES), edit.type)}</select></div>${errorText(edit.error)}<div class="catalog-actions"><button type="submit" class="catalog-button is-primary">Save</button>${button("cancel-edit", "Cancel")}</div></form>`
      : `<div class="todo-detail-heading"><div><p class="todo-meta">#${item.number}, ${escapeHtml(metaLine({ ...item, fileCount: 0 }))}</p><h2 id="todoDetailTitle" tabindex="-1">${escapeHtml(item.title)}</h2></div><button type="button" class="listings-error-dialog-close todo-close" data-todo-action="close" aria-label="Back to the list">&#215;</button></div>`;
    const field = (id, label, choices, value, disabled = false) => `<div class="todo-field"><label for="${id}">${label}</label><select id="${id}"${disabled ? " disabled" : ""} data-todo-change="${id === "todoStatus" ? "status" : id === "todoPriority" ? "priority" : "ownerId"}">${options(choices, value)}</select></div>`;
    const check = item.status === "ready_to_check" ? `<div class="todo-check">${sendBackDraft()?.open ? sendBackForm() : `<div class="catalog-actions">${button("finish", "Looks good, mark done", "is-primary")}${button("open-send-back", "Send back")}</div>`}</div>` : "";
    const problem = (message) => `<div>${errorText(message)}${button("reload-detail", "Try again")}</div>`;
    const checking = unchecked.has(item.id) && !detailError && !error;
    const body = full
      ? `<section class="todo-comments"><div class="todo-comments-heading"><h3>Comments${said.length ? ` <span>${said.length}</span>` : ""}</h3>${checking ? '<p class="todo-meta" role="status">Getting the newest comments...</p>' : ""}</div>${detailError ? problem(`${detailError} These comments and files may be out of date.`) : ""}${talk.length ? `<ul class="todo-events">${talk.map((event) => (event.kind === "note" ? eventMarkup(event, full.files) : handoverMarkup(event))).join("")}</ul>` : '<p class="todo-meta">No comments yet.</p>'}
        <form class="todo-field" data-todo-form="comment" data-attach novalidate><label class="catalog-visually-hidden" for="todoComment">Write a comment</label><textarea id="todoComment" data-comment rows="3" maxlength="20000" placeholder="Write a comment">${escapeHtml(writing.text)}</textarea>${attachHint}${attachedMarkup("comment")}${errorText(commentError)}<div class="catalog-actions"><button type="submit" class="catalog-button is-primary">Add comment</button>${attachButton("comment")}</div></form></section>
        <section><h3>Files</h3><ul class="todo-files">${full.files.filter((file) => !file.commentId).map(fileMarkup).join("")}<li><label class="todo-add-files">Add files<input type="file" multiple data-todo-files id="todoAddFiles"></label></li></ul></section>
        <details class="todo-history" data-todo-history${historyOpen ? " open" : ""}><summary id="todoHistory">History</summary><ul class="todo-events">${full.events.filter((event) => event.kind !== "note").map((event) => eventMarkup(event)).join("")}</ul></details>`
      : detailError ? problem(detailError) : '<p class="todo-meta" role="status">Loading comments and files...</p>';
    return `<article class="catalog-card todo-detail" aria-labelledby="todoDetailTitle">${back}${header}
      <div class="todo-form-row">${item.closedBy ? field("todoStatus", "Status", [["done", "Closed, not needed"]], "done", true) : field("todoStatus", "Status", statuses, item.status)}${field("todoPriority", "Priority", Object.entries(TODO_PRIORITIES), item.priority)}${field("todoOwner", "Who has it", data.people.map((entry) => [entry.id, entry.id === data.me.id ? `${entry.name} (you)` : entry.name]), item.ownerId)}</div>
      ${edit ? "" : `<div class="todo-details">${item.details ? `<p class="todo-text">${linked(item.details)}</p>` : '<p class="todo-meta">No details yet.</p>'}<button type="button" class="catalog-link-button" data-todo-action="edit">Edit</button>${item.status === "done" || closing ? "" : '<button type="button" class="catalog-link-button" data-todo-action="close-item" id="todoCloseItem">Close, not needed</button>'}</div>`}
      ${item.closedBy ? closedMarkup(item) : closing && item.status !== "done" ? closeForm(item) : ""}
      ${planMarkup(item)}${check}${body}</article>`;
  }

  function clearPicks() { picks.owners.clear(); picks.statuses.clear(); openMenu = null; }
  /** Two dropdowns with checkboxes. Each count follows what is picked in the other one, and leaves out done items unless Done is picked. */
  function filterMenus() {
    const labels = todoStatusLabels(data);
    const count = (choice) => {
      const chosen = { ...picks, ...choice };
      return filterTodoItems(data.items, chosen).filter((item) => chosen.statuses.size || item.status !== "done").length;
    };
    const menu = (key, name, all, many, choices) => {
      const names = choices.filter(({ id }) => picks[key].has(id)).map(({ label }) => label);
      const box = (id, text, amount, checked) => `<label><input type="checkbox" id="todoPick-${key}-${escapeHtml(id || "all")}" data-todo-pick="${key}" value="${escapeHtml(id)}"${checked ? " checked" : ""}><span>${escapeHtml(text)} <span class="todo-pick-count">${amount}</span></span></label>`;
      return `<details class="ads-campaign-menu todo-filter${names.length ? " is-picked" : ""}" data-todo-menu="${key}"${openMenu === key ? " open" : ""}><summary class="catalog-button" id="todoMenu-${key}"><span><span class="catalog-visually-hidden">${name}: </span>${escapeHtml(!names.length ? all : names.length > 2 ? `${names.length} ${many}` : names.join(", "))}</span></summary>
          <div class="ads-campaign-list" role="group" aria-label="${name}">${box("", all, count({ [key]: new Set() }), !names.length)}${choices.map(({ id, label, note = "" }) => box(id, `${label}${note}`, count({ [key]: new Set([id]) }), picks[key].has(id))).join("")}</div></details>`;
    };
    return menu("owners", "Who has it", "Everyone", "people", data.people.map(({ id, name }) => ({ id, label: name, note: id === data.me.id ? " (you)" : "" })))
      + menu("statuses", "Status", "Any status", "statuses", STATUS_ORDER.map((id) => ({ id, label: labels[id] })));
  }

  function listMarkup() {
    const labels = todoStatusLabels(data);
    const heading = (status, count) => {
      const title = `<h2>${escapeHtml(labels[status])} <span>${count}</span></h2>`;
      if (status !== "done" || !count || picks.statuses.has("done")) return title;
      const label = showDone ? "Hide" : "Show";
      return `<div class="todo-done-heading">${title}<button type="button" class="catalog-link-button" id="todoDoneToggle" data-todo-action="toggle-done" aria-expanded="${showDone}" aria-label="${label} done items">${label}</button></div>`;
    };
    const entries = (status, items, markup) => (status === "done" && !showDone && !picks.statuses.has("done") ? "" : `<ul>${items.map(markup).join("")}</ul>`);
    const shown = sortTodoItems(filterTodoItems(data.items, { ...picks, search }));
    if (!data.items.length) return '<p class="catalog-empty">Nothing here yet. Choose Add item to start the list.</p>';
    if (!shown.length) return '<p class="catalog-empty">No items match.</p>';
    if (view === "board") return `<div class="todo-board" tabindex="0" role="group" aria-label="Board">${STATUS_ORDER.filter((status) => isPicked(picks.statuses, status)).map((status) => { const items = shown.filter((item) => item.status === status); return `<section>${heading(status, items.length)}${entries(status, items, card)}</section>`; }).join("")}</div>`;
    const nothingOpen = picks.statuses.has("done") || shown.some((item) => item.status !== "done") ? "" : `<p class="catalog-empty">${search.trim() || picks.owners.size ? "No open items match." : "Nothing open."}</p>`;
    return nothingOpen + LIST_ORDER.map((status) => { const items = shown.filter((item) => item.status === status); return items.length ? `<section class="todo-group">${heading(status, items.length)}${entries(status, items, row)}</section>` : ""; }).join("");
  }

  const refreshButton = () => `<button type="button" id="todoRefresh" class="orders-refresh-button" data-todo-action="reload" aria-label="Refresh the list" title="Refresh the list" aria-busy="${refreshing}"${refreshing ? " disabled" : ""}><svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></svg></button>`;

  function render() {
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    const focusId = focused?.id;
    const range = focused && "selectionStart" in focused && focused.selectionStart != null ? [focused.selectionStart, focused.selectionEnd] : null;
    const scrolls = [".todo-view", ".todo-board"].map((name) => { const node = root.querySelector(name); return [name, node?.scrollTop || 0, node?.scrollLeft || 0]; });
    root.innerHTML = `<div class="catalog-view todo-view" data-has-item="${selected != null && Boolean(data)}" data-view="${view}"><header class="catalog-header"><div><div class="todo-title"><h1 tabindex="-1">To-Do</h1>${refreshButton()}</div><p>Graphic design, app changes, and everything else, in one list.</p></div>${data ? button("new", "Add item", "is-primary", `id="todoAdd" ${draft ? "hidden" : ""}`) : ""}</header>
      ${error ? `<div class="catalog-notices" role="alert"><p>${escapeHtml(error)}${data ? " What you see below may be out of date." : ""}</p><p>${button("reload", "Try again", "", `id="todoReload"${refreshing ? " disabled" : ""}`)}</p></div>` : ""}
      ${!data ? (error ? "" : '<p class="catalog-empty" role="status">Loading the To-Do list...</p>') : `${draft ? addForm() : ""}
      <div class="todo-toolbar">${filterMenus()}
        <label><span class="catalog-visually-hidden">Search the list</span><input id="todoSearch" type="search" placeholder="Search" data-todo-search value="${escapeHtml(search)}"></label>
        <div class="catalog-filters todo-views" role="group" aria-label="View">${[["list", "List"], ["board", "Board"]].map(([id, label]) => `<button type="button" id="todoView-${id}" data-todo-view="${id}" aria-pressed="${view === id}">${label}</button>`).join("")}</div></div>
      <div class="todo-layout"><div class="todo-list">${listMarkup()}</div>${selected != null ? detailMarkup() : ""}</div>`}</div>`;
    for (const [name, top, left] of scrolls) { const node = root.querySelector(name); if (node) { node.scrollTop = top; node.scrollLeft = left; } }
    const again = focusId && root.querySelector(`#${CSS.escape(focusId)}`);
    if (again) { again.focus({ preventScroll: true }); if (range && again.setSelectionRange) try { again.setSelectionRange(...range); } catch { /* Not a text field. */ } }
  }

  const actions = {
    reload() { void refreshAll(); },
    "toggle-done"() { showDone = !showDone; render(); },
    "reload-detail"() { detailError = ""; render(); focusTitle(); void loadDetail(); },
    new() { draft = blankDraft(); render(); root.querySelector("#todoNewTitle")?.focus(); },
    "cancel-new"() { forgetPreviews(draft.files); draft = null; render(); root.querySelector("#todoAdd")?.focus(); },
    "leave-out"({ form, index }) { forgetPreviews(attachDraft(form).files.splice(Number(index), 1)); setAttachError(form, ""); render(); root.querySelector(`#${FILE_INPUTS[form]}`)?.focus(); },
    close() { const row = selected; select(null, { focus: false }); (root.querySelector(`#todoRow${row}`) || root.querySelector("h1"))?.focus(); },
    edit() { const { title, details: text, type } = current(); edit = { title, details: text, type }; render(); root.querySelector("#todoEditTitle")?.focus(); },
    "cancel-edit"() { edit = null; render(); root.querySelector("#todoDetailTitle")?.focus(); },
    approve() { void act({ title: "Approving Plan", description: current().title, failure: "Unable to approve this." }, { action: "approve" }).then(focusTitle); },
    "open-send-back"() { sendBacks.set(current().id, { text: "", files: [], ...sendBackDraft(), open: true }); render(); root.querySelector("#todoSendBack")?.focus(); },
    "cancel-send-back"() {
      const answer = sendBackDraft();
      if (answer.commentId) answer.open = false; else dropSendBack(current().id);
      render(); root.querySelector("#todoDetailTitle")?.focus();
    },
    "close-item"() { closing = { text: "" }; render(); root.querySelector("#todoCloseReason")?.focus(); },
    "cancel-close-item"() { closing = null; render(); (root.querySelector("#todoCloseItem") || root.querySelector("#todoDetailTitle"))?.focus(); },
    reopen() { void act({ title: "Reopening Item", description: current().title, failure: "Unable to reopen this." }, { action: "reopen" }).then(focusTitle); },
    finish() { void act({ title: "Marking Done", description: current().title, failure: "Unable to mark this done." }, { action: "update", changes: { status: "done" } }).then(focusTitle); },
    download({ file }) { void download(file); },
    "remove-file"({ file, name }) {
      if (!window.confirm(`Remove ${name}? This deletes the file.`)) return;
      void act({ title: "Removing File", description: name, failure: "Unable to remove the file." }, { action: "removeFile", fileId: file }).then(focusTitle);
    },
  };
  function dropSendBack(id) { forgetPreviews(sendBacks.get(id)?.files || []); sendBacks.delete(id); }
  function focusTitle() { if (!document.querySelector("dialog[open]")) root.querySelector("#todoDetailTitle")?.focus({ preventScroll: true }); }

  root.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-todo-link]");
    // Ctrl, Command, and Shift keep opening the item in a new tab or window.
    if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      if (busy) return;
      select(Number(link.dataset.todoLink));
      root.querySelector(".todo-detail")?.scrollIntoView({ block: "start" });
      return;
    }
    const target = event.target.closest("button");
    if (!target || busy) return;
    const { todoAction, todoOpen, todoView } = target.dataset;
    if (todoAction) actions[todoAction](target.dataset);
    else if (todoOpen) select(Number(todoOpen));
    else if (todoView) { view = todoView; try { localStorage.setItem(VIEW_KEY, view); } catch { /* The choice just is not remembered. */ } render(); }
  });
  root.addEventListener("input", (event) => {
    const { target } = event;
    if (target.dataset.draft) draft[target.dataset.draft] = target.value;
    else if (target.dataset.edit) edit[target.dataset.edit] = target.value;
    else if (target.dataset.comment !== undefined) commentDraft(current().id).text = target.value;
    else if (target.dataset.closeReason !== undefined) closing.text = target.value;
    else if (target.dataset.sendBack !== undefined) sendBackDraft().text = target.value;
    else if (target.dataset.todoSearch !== undefined) { search = target.value; render(); }
  });
  root.addEventListener("change", (event) => {
    const { target } = event;
    if (target.dataset.attachFiles !== undefined) attach(target.form.dataset.todoForm, [...target.files]);
    else if (target.dataset.todoPick) {
      const chosen = picks[target.dataset.todoPick];
      if (!target.value) chosen.clear(); else if (target.checked) chosen.add(target.value); else chosen.delete(target.value);
      render();
    }
    else if (target.dataset.todoFiles !== undefined) addFiles([...target.files]);
    else if (target.dataset.todoChange) {
      const { id } = current();
      const label = { status: "Status", priority: "Priority", ownerId: "Who Has It" }[target.dataset.todoChange];
      void act({ title: `Saving ${label}`, description: current().title, failure: "Unable to save the change." }, { action: "update", changes: { [target.dataset.todoChange]: target.value } }, () => { if (target.dataset.todoChange === "status") dropSendBack(id); });
    }
  });
  root.addEventListener("toggle", ({ target }) => {
    if (!target.isConnected) return;
    if (target.dataset?.todoHistory !== undefined) historyOpen = target.open;
    if (target.dataset?.todoPlan !== undefined) planOpen = target.open;
    const menu = target.dataset?.todoMenu;
    if (menu && target.open) { openMenu = menu; for (const other of root.querySelectorAll("[data-todo-menu][open]")) if (other !== target) other.open = false; }
    else if (menu && openMenu === menu) openMenu = null;
  }, true);
  // The filter dropdowns close like other menus: with Escape, or a click beside them.
  root.addEventListener("keydown", (event) => {
    const menu = event.target.closest("[data-todo-menu][open]");
    if (event.key !== "Escape" || !menu) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest?.("[data-todo-menu]")) return;
    openMenu = null;
    for (const menu of root.querySelectorAll("[data-todo-menu][open]")) menu.open = false;
  });
  root.addEventListener("paste", (event) => {
    const form = event.target.closest?.("[data-attach]")?.dataset.todoForm;
    const files = [...(event.clipboardData?.files || [])];
    // Text copied from Excel or Word comes with a picture of itself. It is still text.
    if (!form || busy || !files.length || event.clipboardData.getData("text/plain")) return;
    event.preventDefault();
    const taken = [...attachDraft(form).files, ...(form === "new" ? [] : details.get(current().id)?.files || [])].map((file) => file.name);
    attach(form, namePastedFiles(files, taken));
  });
  let dropForm = null;
  function markDrop(form) {
    if (form === dropForm) return;
    dropForm?.classList.remove("is-dropping");
    dropForm = form;
    dropForm?.classList.add("is-dropping");
  }
  // A file dropped beside a box would replace the page and lose what was typed. Other file buttons take their own drops.
  const holdsFiles = (event) => event.dataTransfer?.types.includes("Files");
  const takesDrop = (event) => event.target.closest?.("[data-attach]") || null;
  const ownDrop = (event) => !takesDrop(event) && event.target.matches?.('input[type="file"]');
  root.addEventListener("dragover", (event) => {
    if (!holdsFiles(event)) return;
    markDrop(takesDrop(event));
    if (ownDrop(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = dropForm && !busy ? "copy" : "none";
  });
  root.addEventListener("dragleave", (event) => { if (!root.contains(event.relatedTarget)) markDrop(null); });
  root.addEventListener("drop", (event) => {
    const form = takesDrop(event)?.dataset.todoForm;
    markDrop(null);
    if (!holdsFiles(event) || ownDrop(event)) return;
    event.preventDefault();
    if (form && !busy) attach(form, [...event.dataTransfer.files]);
  });
  root.addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy) return;
    const form = event.target.dataset.todoForm;
    if (form === "new") void createItem();
    if (form === "edit") {
      if (!edit.title.trim()) { edit.error = "Say what it is first."; render(); return; }
      const { title, details: text, type } = edit;
      void act({ title: "Saving Item", description: title, failure: "Unable to save the item." }, { action: "update", changes: { title: title.trim(), details: text.trim(), type } }, () => { edit = null; }).then((saved) => { if (saved) focusTitle(); });
    }
    if (form === "send-back") void sendItemBack();
    if (form === "close") {
      const { id, title } = current();
      void act({ title: "Closing Item", description: title, failure: "Unable to close this." }, { action: "close", note: closing.text }, () => { closing = null; dropSendBack(id); }).then((saved) => { if (saved) focusTitle(); });
    }
    if (form === "comment") void addComment();
  });

  return {
    refresh,
    async open(itemId = null) {
      const number = /^\d{1,9}$/.test(itemId || "") ? Number(itemId) : null;
      if (number !== selected) show(number);
      markUnchecked();
      render();
      // The list reads the open item too, unless the list could not be used.
      if (await refresh() === false || error) void loadDetail();
    },
    reset() {
      epoch += 1;
      data = null; error = ""; detailError = ""; loadedAt = 0; busy = false; loading = null; refreshing = false; selected = null; draft = null; edit = null; closing = null; sendBacks = new Map(); forgetPreviews([...previews.keys()]); clearPicks(); search = "";
      details = new Map(); unchecked = new Set(); comments = new Map(); commentError = ""; historyOpen = false; planOpen = false; showDone = false;
      root.innerHTML = "";
      onChange(0);
    },
  };
}
