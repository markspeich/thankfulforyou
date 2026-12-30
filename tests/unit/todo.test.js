import { describe, expect, it, vi } from "vitest";
import { createTodoAuth, createTodoService, hashTodoKey } from "../../api/_lib/todo-service.js";
import { createTodoHandler } from "../../api/_lib/todo-handler.js";
import { filterTodoItems, namePastedFiles, sortTodoItems, todoStatusLabels } from "../../src/todo-page.js";
import { linkTodoText } from "../../src/todo-links.js";

const mark = { id: "mark", name: "Mark", kind: "person", canApprove: true, handlesType: null };
const partner = { id: "partner", name: "Partner", kind: "person", canApprove: false, handlesType: null };
const assistant = { id: "assistant", name: "Assistant", kind: "claude", canApprove: false, handlesType: "new_design" };
const developer = { id: "developer", name: "Developer", kind: "claude", canApprove: false, handlesType: "app_change" };
const people = [mark, partner, assistant, developer];
const workspaceId = "w";
const ID = "11111111-1111-4111-8111-111111111111";
const FIELDS = { owner_id: "ownerId", worker_id: "workerId", approved_by: "approvedBy", approved_at: "approvedAt", closed_by: "closedBy" };

/** Keeps one item in memory the way the database function saves it. */
function setup(values = {}) {
  let item = { id: ID, number: 1, type: "app_change", title: "Filter orders", details: "By design", status: "new", priority: "normal", ownerId: "developer", createdBy: "mark", workerId: null, plan: null, approvedBy: null, approvedAt: null, revision: 1, ...values };
  const events = [], files = [];
  const store = {
    listPeople: async () => people, getItem: async ({ id }) => (id === ID ? { ...item } : null), listEvents: async () => events, listItems: async () => [item],
    listFiles: async () => files.filter((file) => file.ready), links: async (paths) => new Map(paths.map((path) => [path, `/object/sign/${path}`])),
    createItem: vi.fn(async ({ item: next }) => { item = { ...item, ...next }; return ID; }),
    saveItem: vi.fn(async ({ values: next, events: added, personId }) => {
      item = { ...item, ...Object.fromEntries(Object.entries(next).map(([key, value]) => [FIELDS[key] || key, value])), revision: item.revision + 1 };
      events.push(...added.map((event) => ({ ...event, personId })));
      return true;
    }),
    addEvent: async (event) => { events.push(event); },
    addComment: vi.fn(async ({ personId, text, files: kept }) => { events.push({ id: events.length + 1, kind: "note", text, personId }); for (const file of kept) Object.assign(files.find((entry) => entry.id === file.id), { ready: true, thumbPath: file.thumbPath, commentId: events.length }); }),
    addFile: async ({ personId, itemId, name, mimeType, size }) => { const file = { id: ID, personId, itemId, name, mimeType, size, path: `p/${name}`, ready: false }; files.push(file); return { id: file.id, path: file.path }; },
    getFile: async () => files[0] || null, createUpload: async (path) => `/object/upload/sign/${path}`, storedSize: vi.fn(async () => 10), read: async () => Buffer.from("x"), write: vi.fn(async () => {}),
    finishFile: async ({ thumbPath }) => { Object.assign(files[0], { ready: true, thumbPath }); }, deleteFile: vi.fn(async () => { files.length = 0; }),
  };
  const service = createTodoService({ store, now: () => "2026-12-24T12:00:00Z", makeThumb: async () => Buffer.from("t") });
  const as = (me) => new Proxy(service, { get: (target, action) => (payload = {}) => target[action]({ workspaceId, me, id: ID, revision: item.revision, ...payload }) });
  return { store, as, events, get item() { return item; } };
}
const setStatus = (status) => ({ changes: { status } });

describe("To-Do approvals", () => {
  it("takes an app change from a plan to done, handing it to the right person each time", async () => {
    const todo = setup();
    await todo.as(developer).sendPlan({ plan: { what: "Add a filter", notAdvised: "", risks: "None" } });
    expect(todo.item).toMatchObject({ status: "needs_ok", ownerId: "mark", workerId: "developer", plan: { what: "Add a filter", by: "developer" } });
    await todo.as(mark).approve();
    expect(todo.item).toMatchObject({ status: "approved", ownerId: "developer", approvedBy: "mark" });
    await todo.as(developer).update(setStatus("in_progress"));
    await todo.as(developer).update(setStatus("ready_to_check"));
    expect(todo.item).toMatchObject({ status: "ready_to_check", ownerId: "mark" });
    await todo.as(mark).update(setStatus("done"));
    expect(todo.item.status).toBe("done");
    expect(todo.events.map((event) => event.personId)).toEqual(["developer", "developer", "mark", "mark", "developer", "developer", "developer", "mark"]);
    expect(todo.events.map((event) => event.text)).toEqual(["Sent a plan for approval.", "Handed this to Mark.", "Approved the plan.", "Handed this to Developer.", "Changed the status to In progress.", "Changed the status to Ready to check.", "Handed this to Mark.", "Changed the status to Done."]);
  });
  it.each([["a Claude", developer], ["a person who cannot approve", partner]])("never lets %s approve, or start work that was not approved", async (_label, me) => {
    const todo = setup({ status: "needs_ok", plan: { what: "x" }, ownerId: "mark" });
    await expect(todo.as(me).approve()).rejects.toMatchObject({ statusCode: 403 });
    for (const status of ["approved", "in_progress", "ready_to_check"]) await expect(todo.as(me).update(setStatus(status))).rejects.toMatchObject({ statusCode: 403 });
    await expect(todo.as(me).sendBack({ note: "no" })).rejects.toMatchObject({ statusCode: 403 });
    await todo.as(me).update(setStatus("new"));
    await expect(todo.as(me).update(setStatus("in_progress"))).rejects.toMatchObject({ statusCode: 403 });
    await expect(todo.as(me).update({ changes: { type: "other", status: "in_progress" } })).rejects.toMatchObject({ statusCode: 403 });
    expect(todo.item.approvedBy).toBeNull();
  });
  it("holds other work to its plan once one was sent, but lets research start without one", async () => {
    const research = setup({ type: "new_design", ownerId: "assistant" });
    await research.as(assistant).update(setStatus("in_progress"));
    expect(research.item).toMatchObject({ status: "in_progress", ownerId: "assistant" });
    const planned = setup({ type: "new_design", plan: { what: "Buy ads" } });
    await expect(planned.as(assistant).update(setStatus("in_progress"))).rejects.toMatchObject({ statusCode: 403 });
  });
  it("keeps what was approved from changing without a new OK", async () => {
    const approved = { status: "in_progress", approvedBy: "mark", approvedAt: "2026-12-24T11:00:00Z", plan: { what: "x" } };
    const todo = setup(approved);
    await expect(todo.as(developer).update({ changes: { details: "Something else" } })).rejects.toMatchObject({ statusCode: 409 });
    await expect(todo.as(partner).update({ changes: { title: "Something else" } })).rejects.toMatchObject({ statusCode: 409 });
    await todo.as(developer).sendPlan({ plan: { what: "A different way" } });
    expect(todo.item).toMatchObject({ status: "needs_ok", approvedBy: null, approvedAt: null });
  });
  it("sends a plan back to New and finished work back to In progress, with the note", async () => {
    const plan = setup({ status: "needs_ok", workerId: "developer", ownerId: "mark", plan: { what: "x" } });
    await expect(plan.as(mark).sendBack({ note: " " })).rejects.toMatchObject({ statusCode: 400 });
    await plan.as(mark).sendBack({ note: "Smaller, please" });
    expect(plan.item).toMatchObject({ status: "new", ownerId: "developer" });
    expect(plan.events.at(-1)).toMatchObject({ kind: "note", text: "Smaller, please", personId: "mark" });
    const work = setup({ type: "new_design", status: "ready_to_check", workerId: "assistant", createdBy: "partner", ownerId: "partner" });
    await work.as(partner).sendBack({ note: "In green too" });
    expect(work.item).toMatchObject({ status: "in_progress", ownerId: "assistant" });
  });
  it("leaves marking done to people, unless the Claude added the item itself", async () => {
    const todo = setup({ type: "new_design", status: "in_progress" });
    await expect(todo.as(assistant).update(setStatus("done"))).rejects.toMatchObject({ statusCode: 403 });
    const own = setup({ type: "other", status: "in_progress", createdBy: "assistant" });
    await own.as(assistant).update(setStatus("done"));
    expect(own.item.status).toBe("done");
  });
  it("closes an item from any open status, with an optional reason, and reopens it to New without its OK", async () => {
    const approved = { approvedBy: "mark", approvedAt: "2026-12-24T11:00:00Z" };
    for (const values of [{}, { status: "needs_ok", ownerId: "mark" }, { status: "approved", ...approved }, { status: "in_progress", ...approved }, { status: "ready_to_check", ownerId: "mark", ...approved }]) {
      const todo = setup({ workerId: "developer", plan: { what: "x" }, ...values });
      await todo.as(partner).close();
      expect(todo.item).toMatchObject({ status: "done", closedBy: "partner", plan: { what: "x" } });
      expect(todo.events).toMatchObject([{ kind: "change", personId: "partner" }]);
      await expect(todo.as(mark).close()).rejects.toMatchObject({ statusCode: 409 });
      await expect(todo.as(mark).update(setStatus("in_progress"))).rejects.toMatchObject({ statusCode: 409 });
      await expect(todo.as(developer).sendPlan({ plan: { what: "y" } })).rejects.toMatchObject({ statusCode: 409 });
      await todo.as(mark).reopen();
      expect(todo.item).toMatchObject({ status: "new", closedBy: null, approvedBy: null, approvedAt: null, ownerId: "developer" });
      await expect(todo.as(developer).update(setStatus("in_progress"))).rejects.toMatchObject({ statusCode: 403 });
    }
    const todo = setup();
    await todo.as(mark).close({ note: " Not selling these " });
    expect(todo.events.at(-1)).toMatchObject({ kind: "note", text: "Not selling these", personId: "mark" });
    const done = setup({ status: "done" });
    await expect(done.as(mark).close()).rejects.toMatchObject({ statusCode: 409 });
    await expect(done.as(mark).reopen()).rejects.toMatchObject({ statusCode: 409 });
  });
  it("lets a Claude close only an item it added, and never reopen one a person closed", async () => {
    await expect(setup().as(developer).close()).rejects.toMatchObject({ statusCode: 403 });
    const own = setup({ createdBy: "developer" });
    await own.as(developer).close();
    await expect(own.as(assistant).reopen()).rejects.toMatchObject({ statusCode: 403 });
    await own.as(developer).reopen();
    await own.as(partner).close();
    await expect(own.as(developer).reopen()).rejects.toMatchObject({ statusCode: 403 });
    await expect(own.as(developer).update(setStatus("new"))).rejects.toMatchObject({ statusCode: 409 });
    expect(own.item.closedBy).toBe("partner");
  });
  it("refuses a change made from an old copy of the item", async () => {
    const todo = setup({ revision: 4 });
    await expect(todo.as(mark).update({ revision: 3, changes: { priority: "high" } })).rejects.toMatchObject({ statusCode: 409 });
    expect(todo.store.saveItem).not.toHaveBeenCalled();
  });
  it("gives new items to whoever handles that type", async () => {
    const todo = setup();
    await todo.as(partner).create({ type: "new_design", title: " Sunflower ", details: "" });
    expect(todo.store.createItem).toHaveBeenCalledWith(expect.objectContaining({ personId: "partner", item: { type: "new_design", title: "Sunflower", details: "", priority: "normal", ownerId: "assistant" } }));
    await todo.as(partner).create({ type: "other", title: "Order acrylic" });
    expect(todo.store.createItem.mock.lastCall[0].item.ownerId).toBe("partner");
    const helper = { ...assistant, id: "helper", handlesType: "general_task" };
    todo.store.listPeople = async () => [mark, partner, assistant, developer, helper];
    await todo.as(partner).create({ type: "general_task", title: "Call the supplier" });
    expect(todo.store.createItem.mock.lastCall[0].item).toMatchObject({ type: "general_task", ownerId: "helper" });
    await todo.as(partner).create({ type: "general_task", title: "Call the bank", ownerId: "mark" });
    expect(todo.store.createItem.mock.lastCall[0].item.ownerId).toBe("mark");
  });
});

describe("Who has a To-Do item once work starts", () => {
  const texts = (todo) => todo.events.map((event) => event.text);
  it.each([["the Claude who has it", "developer"], ["the person who set it", "mark"]])("keeps it with %s when a person starts it, also after a later Send back", async (_label, ownerId) => {
    const todo = setup({ type: "other", createdBy: "assistant", workerId: "partner", ownerId });
    await todo.as(mark).update(setStatus("in_progress"));
    expect(todo.item).toMatchObject({ status: "in_progress", ownerId, workerId: ownerId });
    expect(texts(todo)).toEqual(["Changed the status to In progress."]);
    await todo.as(mark).update(setStatus("ready_to_check"));
    expect(todo.item.ownerId).toBe("assistant");
    await todo.as(mark).sendBack({ note: "Again" });
    expect(todo.item).toMatchObject({ status: "in_progress", ownerId });
  });
  it.each(["needs_ok", "ready_to_check"])("gives it to whoever does the work when a person starts it from %s", async (status) => {
    const todo = setup({ type: "other", status, plan: { what: "x" }, approvedAt: status === "needs_ok" ? null : "2026-12-24T11:00:00Z", ownerId: "mark", workerId: "assistant", createdBy: "partner" });
    await todo.as(mark).update(setStatus("in_progress"));
    expect(todo.item).toMatchObject({ status: "in_progress", ownerId: "assistant", workerId: "assistant" });
    expect(texts(todo)).toEqual(["Changed the status to In progress.", "Handed this to Assistant."]);
  });
  it("gives an app change that gets its OK this way to whoever does the work", async () => {
    const todo = setup({ ownerId: "mark", createdBy: "assistant" });
    await todo.as(mark).update(setStatus("in_progress"));
    expect(todo.item).toMatchObject({ status: "in_progress", ownerId: "developer", workerId: "developer", approvedBy: "mark" });
    expect(texts(todo).at(-1)).toBe("Handed this to Developer.");
  });
  it("still lets a Claude claim an item by starting it", async () => {
    const todo = setup({ type: "other", ownerId: "mark" });
    await todo.as(assistant).update(setStatus("in_progress"));
    expect(todo.item).toMatchObject({ ownerId: "assistant", workerId: "assistant" });
    expect(texts(todo)).toEqual(["Changed the status to In progress.", "Handed this to Assistant."]);
  });
  it("follows an owner chosen in the same change, and names them once", async () => {
    const todo = setup({ type: "other", ownerId: "mark" });
    await todo.as(mark).update({ changes: { status: "in_progress", ownerId: "partner" } });
    expect(todo.item).toMatchObject({ ownerId: "partner", workerId: "partner" });
    expect(texts(todo)).toEqual(["Changed the status to In progress.", "Handed this to Partner."]);
    await todo.as(mark).update({ changes: { ownerId: "assistant" } });
    expect(texts(todo).at(-1)).toBe("Handed this to Assistant.");
  });
  it("shows the handover of a plan or work that is sent back before the comment", async () => {
    for (const status of ["needs_ok", "ready_to_check"]) {
      const todo = setup({ status, ownerId: "mark", workerId: "developer", plan: { what: "x" } });
      await todo.as(mark).sendBack({ note: "Smaller" });
      expect(texts(todo).slice(1)).toEqual(["Handed this to Developer.", "Smaller"]);
    }
  });
});

describe("To-Do files", () => {
  it("keeps a file only once it has arrived, with a preview for a picture", async () => {
    const todo = setup();
    const { fileId, upload } = await todo.as(partner).startUpload({ file: { name: "sketch.png", type: "image/png", size: 10 } });
    expect(upload).toBe("/object/upload/sign/p/sketch.png");
    const { item } = await todo.as(partner).finishUpload({ fileId });
    expect(item.files).toEqual([expect.objectContaining({ name: "sketch.png", thumb: "/object/sign/p/sketch.png-thumb" })]);
  });
  it("forgets an upload that never arrived, and refuses files that are too large", async () => {
    const todo = setup();
    todo.store.storedSize.mockResolvedValue(0);
    const { fileId } = await todo.as(partner).startUpload({ file: { name: "a.step", type: "", size: 10 } });
    await expect(todo.as(partner).finishUpload({ fileId })).rejects.toMatchObject({ statusCode: 400 });
    expect(todo.store.deleteFile).toHaveBeenCalled();
    await expect(todo.as(partner).startUpload({ file: { name: "b", size: 51 * 1024 * 1024 } })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("To-Do comments", () => {
  const picture = { name: "sketch.png", type: "image/png", dataBase64: Buffer.from("x").toString("base64") };
  it("keeps an uploaded file with its comment", async () => {
    const todo = setup();
    const { fileId } = await todo.as(partner).startUpload({ file: { name: "sketch.png", type: "image/png", size: 10 } });
    const { item } = await todo.as(partner).addNote({ note: "Like this", fileIds: [fileId] });
    expect(item.events.at(-1)).toMatchObject({ kind: "note", text: "Like this", personId: "partner" });
    expect(item.files).toEqual([expect.objectContaining({ name: "sketch.png", commentId: item.events.at(-1).id, thumb: expect.any(String) })]);
    await expect(todo.as(partner).addNote({ note: "Again", fileIds: [fileId] })).rejects.toMatchObject({ statusCode: 409 });
  });
  it("needs words or a file, and never takes somebody else's upload", async () => {
    const todo = setup();
    await expect(todo.as(partner).addNote({ note: " " })).rejects.toMatchObject({ statusCode: 400 });
    const { item } = await todo.as(assistant).addNote({ files: [picture] });
    expect(item.events.at(-1).text).toBe("Attached sketch.png.");
    const other = setup();
    const { fileId } = await other.as(partner).startUpload({ file: { name: "a.txt", size: 1 } });
    await expect(other.as(mark).addNote({ note: "Mine", fileIds: [fileId] })).rejects.toMatchObject({ statusCode: 409 });
    expect(other.store.addComment).not.toHaveBeenCalled();
  });
});

describe("Sending back with files", () => {
  it("uses the comment that was saved with its files, and adds no second one", async () => {
    const todo = setup({ status: "ready_to_check", type: "new_design", workerId: "assistant", ownerId: "mark" });
    const { fileId } = await todo.as(mark).startUpload({ file: { name: "shot.png", type: "image/png", size: 10 } });
    const { item } = await todo.as(mark).addNote({ note: "Move this", fileIds: [fileId] });
    const commentId = item.files[0].commentId;
    await expect(todo.as(mark).sendBack({ commentId, revision: 0 })).rejects.toMatchObject({ statusCode: 409 });
    expect(todo.item.status).toBe("ready_to_check");
    await todo.as(mark).sendBack({ commentId });
    expect(todo.item).toMatchObject({ status: "in_progress", ownerId: "assistant" });
    expect(todo.events.filter((event) => event.kind === "note")).toHaveLength(1);
  });
  it("refuses a comment that is missing or somebody else's", async () => {
    const todo = setup({ status: "ready_to_check" });
    const { item } = await todo.as(partner).addNote({ note: "Mine" });
    for (const commentId of [item.events.at(-1).id, 99, ""]) await expect(todo.as(mark).sendBack({ commentId })).rejects.toMatchObject({ statusCode: 404 });
    expect(todo.store.saveItem).not.toHaveBeenCalled();
  });
  it("numbers pasted captures and leaves copied files alone", () => {
    const file = (name, type) => new File(["x"], name, { type });
    const named = namePastedFiles([file("image.png", "image/png"), file("logo.png", "image/png"), file("image.png", "image/jpeg"), file("image.svg", "image/svg+xml")], ["screenshot 1.PNG", "Screenshot 3.jpg"]);
    expect(named.map((entry) => entry.name)).toEqual(["Screenshot 2.png", "logo.png", "Screenshot 4.jpg", "image.svg"]);
  });
});

describe("To-Do access", () => {
  const request = (token) => ({ headers: { authorization: `Bearer ${token}` } });
  it("opens the list with a Claude's key, and refuses an unknown one without trying a sign-in", async () => {
    const resolveAuth = vi.fn();
    const store = { findByKeyHash: async (hash) => (hash === hashTodoKey("tfy_todo_good") ? { workspaceId, person: developer } : null) };
    const auth = createTodoAuth({ store, resolveAuth });
    expect(await auth(request("tfy_todo_good"))).toEqual({ workspaceId, me: developer });
    await expect(auth(request("tfy_todo_bad"))).rejects.toMatchObject({ statusCode: 401 });
    expect(resolveAuth).not.toHaveBeenCalled();
  });
  it("uses the signed-in person, whatever the request claims", async () => {
    const service = { approve: vi.fn(async () => ({})) };
    const handler = createTodoHandler({ resolveActor: async () => ({ workspaceId, me: partner }), service });
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await handler({ method: "POST", body: { action: "approve", id: ID, me: mark, workspaceId: "other" } }, res);
    expect(service.approve).toHaveBeenCalledWith({ id: ID, me: partner, workspaceId });
    await handler({ method: "POST", body: { action: "describe" } }, res);
    expect(res.code).toBe(400);
  });
  it("sends a file's content as a download that cannot run as a page", async () => {
    const headers = {}, parts = [];
    const service = { fileContent: async () => ({ file: { name: "a'b\r\n.html" }, bytes: Buffer.from("<script>") }) };
    const handler = createTodoHandler({ resolveActor: async () => ({ workspaceId, me: assistant }), service });
    await handler({ method: "GET", query: { content: ID } }, { setHeader(name, value) { headers[name] = value; }, write(part) { parts.push(part); }, end() {} });
    expect(headers).toMatchObject({ "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Disposition": "attachment; filename*=UTF-8''a%27b%0D%0A.html" });
    expect(Buffer.concat(parts).toString()).toBe("<script>");
  });
});

describe("To-Do list view", () => {
  const items = [{ number: 1, title: "Reel", details: "", type: "other", status: "new", priority: "low", ownerId: "mark" }, { number: 2, title: "Filter", details: "orders", type: "app_change", status: "new", priority: "high", ownerId: "developer" }, { number: 3, title: "Old", details: "", type: "other", status: "done", priority: "high", ownerId: "mark" }];
  const numbers = (list) => list.map((item) => item.number);
  it("filters, searches, and sorts", () => {
    expect(numbers(filterTodoItems(items, { owners: new Set(["mark"]) }))).toEqual([1, 3]);
    expect(numbers(filterTodoItems(items, { owners: new Set(["mark", "developer"]), statuses: new Set(["new"]) }))).toEqual([1, 2]);
    expect(numbers(filterTodoItems(items, { search: "filter ORDERS" }))).toEqual([2]);
    expect(numbers(sortTodoItems(items.slice(0, 2)))).toEqual([2, 1]);
  });
  it("names who has to approve", () => {
    expect(todoStatusLabels({ me: mark, people }).needs_ok).toBe("Needs your OK");
    expect(todoStatusLabels({ me: partner, people }).needs_ok).toBe("Needs Mark's OK");
  });
});

describe("To-Do links", () => {
  const items = [{ number: 2, title: "Show <the> type" }, { number: 3, title: `${"word ".repeat(11)}longer words` }];
  const link = (text) => linkTodoText(text, { items, origin: "http://127.0.0.1:4380" });
  const names = (text) => [...link(text).matchAll(/<a [^>]*>(.*?)<\/a>/g)].map((match) => match[1]);
  const hrefs = (text) => [...link(text).matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
  const app = "https://app.thankfulforyou.net";
  it("links other sites with their full address, in a new tab", () => {
    expect(link("See https://www.etsy.com/listing/1?a=1&b=2.")).toBe('See <a href="https://www.etsy.com/listing/1?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https://www.etsy.com/listing/1?a=1&amp;b=2</a>.');
    expect(hrefs("www.etsy.com/shop")).toEqual(["https://www.etsy.com/shop"]);
  });
  it("leaves sentence punctuation out of the address", () => {
    expect(names("(https://a.com/b), **https://a.com/c**! https://a.com/d_(e) [x](https://a.com/f).")).toEqual(["https://a.com/b", "https://a.com/c", "https://a.com/d_(e)", "https://a.com/f"]);
  });
  it("names links to this app", () => {
    expect(names([`${app}/to-do/2`, `${app}/to-do/3`, `${app}/to-do/77`, `${app}/listings/amazon%3ANURSE%201`, `${app}/listings/amazon:4540915572`, `${app}/listings/d87e4dbd`, `${app}/orders/9`, `${app}/alerts`, `${app}/`, "http://127.0.0.1:4380/listings", "app.thankfulforyou.net/fonts/skywalk"].join("\n"))).toEqual(["#2 Show &lt;the&gt; type", `#3 ${"word ".repeat(11).trim()}...`, "To-Do item #77", "Amazon listing NURSE 1", "Amazon listing 4540915572", "Listing draft", "Order", "Alerts", "Dashboard", "Listings", "Font"]);
    expect(names(`${app}/privacy`)).toEqual([`${app}/privacy`]);
  });
  it("never gives another site one of this app's names", () => {
    for (const address of ["https://app.thankfulforyou.net@evil.com/to-do/2", "https://app.thankfulforyou.net.evil.com/to-do/2", "http://app.thankfulforyou.net/to-do/2"]) expect(names(address)).toEqual([address]);
  });
  it("links # numbers only for items on the list", () => {
    expect(link("See #2.")).toBe('See <a href="/to-do/2" data-todo-link="2" title="Show &lt;the&gt; type">#2</a>.');
    for (const text of ["#9", "#2.5 mm", "#2-56 screws", "#22", "a#2", "##2", "#2nd", "https://"]) expect(link(text)).toBe(text);
    expect(hrefs("https://a.com/#2")).toEqual(["https://a.com/#2"]);
  });
  it("keeps code as text", () => {
    expect(link('<img src=x onerror="a()"> javascript:alert(1)')).toBe("&lt;img src=x onerror=&quot;a()&quot;&gt; javascript:alert(1)");
    expect(link(`https://a.com/'onclick='x"><b>`)).not.toMatch(/['"]onclick|<b>/);
  });
});
