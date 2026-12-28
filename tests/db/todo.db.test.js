import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTodoService, hashTodoKey } from "../../api/_lib/todo-service.js";
import { createTodoStore } from "../../api/_lib/todo-store.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";

let admin, store, todo, owner, developer;
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const must = (result) => { expect(result.error).toBeNull(); return result.data; };
const add = (values = {}) => todo.create({ workspaceId, me: owner, type: "app_change", title: "Filter orders", ...values }).then(({ item }) => item);

beforeAll(async () => {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL || "")) throw new Error("To-Do DB tests require local Supabase.");
  admin = createSupabaseAdminClient();
  store = createTodoStore({ supabase: admin });
  todo = createTodoService({ store });
  must(await admin.from("workspaces").insert([{ id: workspaceId, name: "To-Do test" }, { id: otherWorkspaceId, name: "Other To-Do test" }]));
  must(await admin.from("todo_people").insert({ workspace_id: workspaceId, name: "Owner", can_approve: true }));
  must(await admin.from("todo_people").insert({ workspace_id: workspaceId, name: "Developer", kind: "claude", handles_type: "app_change", key_hash: hashTodoKey(`tfy_todo_${workspaceId}`) }));
  const people = await store.listPeople({ workspaceId });
  owner = people.find((person) => person.canApprove);
  developer = people.find((person) => person.kind === "claude");
});
afterAll(async () => {
  if (!admin) return;
  for (const file of await store.listFiles({ workspaceId })) await store.deleteFile({ workspaceId, file });
  for (const table of ["todo_items", "todo_people"]) await admin.from(table).delete().eq("workspace_id", workspaceId);
  await admin.from("workspaces").delete().in("id", [workspaceId, otherWorkspaceId]);
});

describe("To-Do persistence", () => {
  it("numbers items one by one, even when several are added at once", async () => {
    const items = await Promise.all(Array.from({ length: 5 }, () => add()));
    const numbers = items.map((item) => item.number).sort((a, b) => a - b);
    expect(new Set(numbers).size).toBe(5);
    expect(numbers.at(-1) - numbers[0]).toBe(4);
    expect(items[0]).toMatchObject({ ownerId: developer.id, status: "new", events: [{ kind: "change", text: "Added this." }] });
  });
  it("gives a general task to the Claude that handles them", async () => {
    const assistant = must(await admin.from("todo_people").insert({ workspace_id: workspaceId, name: "Assistant", kind: "claude", handles_type: "general_task" }).select("id").single());
    expect(await add({ type: "general_task" })).toMatchObject({ type: "general_task", ownerId: assistant.id, status: "new" });
  });
  it("gives a marketing item to Marketing", async () => {
    const marketing = must(await admin.from("todo_people").insert({ workspace_id: workspaceId, name: "Marketing", kind: "claude", handles_type: "marketing" }).select("id").single());
    expect(await add({ type: "marketing" })).toMatchObject({ type: "marketing", ownerId: marketing.id, status: "new" });
  });
  it("saves a whole round: plan, approval, work, check, done", async () => {
    let item = await add();
    const step = async (action, me, payload = {}) => { ({ item } = await todo[action]({ workspaceId, me, id: item.id, revision: item.revision, ...payload })); };
    await step("sendPlan", developer, { plan: { what: "Add a filter", risks: "None" } });
    expect(item).toMatchObject({ status: "needs_ok", ownerId: owner.id, plan: { what: "Add a filter" } });
    await step("approve", owner);
    await step("update", developer, { changes: { status: "in_progress" } });
    await step("update", developer, { changes: { status: "ready_to_check" } });
    await step("update", owner, { changes: { status: "done" } });
    expect(item).toMatchObject({ status: "done", approvedBy: owner.id, doneAt: expect.any(String), revision: 6 });
    expect(item.events).toHaveLength(9);
  });
  it("closes an item with its reason, and clears the mark when it is reopened", async () => {
    let item = await add();
    ({ item } = await todo.close({ workspaceId, me: owner, id: item.id, revision: item.revision, note: "Not selling these" }));
    expect(item).toMatchObject({ status: "done", closedBy: owner.id, doneAt: expect.any(String) });
    expect(item.events.at(-1)).toMatchObject({ kind: "note", text: "Not selling these" });
    ({ item } = await todo.reopen({ workspaceId, me: owner, id: item.id, revision: item.revision }));
    expect(item).toMatchObject({ status: "new", closedBy: null, doneAt: null });
    expect((await admin.from("todo_items").update({ closed_by: owner.id }).eq("id", item.id)).error?.code).toBe("23514");
  });
  it("books one alert at a time for a Claude", async () => {
    const at = (seconds) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
    const claim = (from) => store.claimAlert({ personId: developer.id, dueAt: at(from + 60), now: at(from) });
    expect((await Promise.all([claim(0), claim(0), claim(0)])).filter(Boolean)).toHaveLength(1);
    expect(await claim(30)).toBe(false);
    await store.clearAlert({ personId: developer.id, dueAt: at(59) });
    expect(await claim(31)).toBe(false);
    await store.clearAlert({ personId: developer.id, dueAt: at(60) });
    expect(await claim(32)).toBe(true);
    // One that never went out does not block the next.
    expect(await claim(93)).toBe(true);
    await store.clearAlert({ personId: developer.id, dueAt: at(153) });
  });
  it("has the database itself refuse an approval by a Claude and unapproved app work", async () => {
    const item = await add();
    const save = (personId, values) => admin.rpc("todo_save_item", { p_workspace_id: workspaceId, p_item_id: item.id, p_person_id: personId, p_revision: item.revision, p_values: values, p_events: [] });
    const approved_at = new Date().toISOString();
    expect((await save(developer.id, { status: "approved", approved_by: developer.id, approved_at })).error?.code).toBe("42501");
    expect((await save(developer.id, { status: "approved", approved_by: owner.id, approved_at })).error?.code).toBe("42501");
    expect((await save(developer.id, { status: "in_progress" })).error?.code).toBe("23514");
    expect((await admin.from("todo_people").update({ can_approve: true }).eq("id", developer.id)).error?.code).toBe("23514");
    expect((await store.getItem({ workspaceId, id: item.id })).revision).toBe(1);
  });
  it("saves only one of two changes made from the same copy", async () => {
    const item = await add();
    const change = (priority) => todo.update({ workspaceId, me: owner, id: item.id, revision: item.revision, changes: { priority } });
    const results = await Promise.allSettled([change("high"), change("low")]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await todo.detail({ workspaceId, id: item.id })).item.events).toHaveLength(2);
  });
  it("stores files privately, uploaded by link or inside the request", async () => {
    const item = await add();
    const bytes = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#c43c3c" } }).png().toBuffer();
    const { fileId, upload } = await todo.startUpload({ workspaceId, me: owner, id: item.id, file: { name: "sketch.png", type: "image/png", size: bytes.length } });
    const storage = `${process.env.SUPABASE_URL}/storage/v1`;
    expect((await fetch(storage + upload, { method: "PUT", headers: { "Content-Type": "image/png" }, body: bytes })).ok).toBe(true);
    const { item: withPicture } = await todo.finishUpload({ workspaceId, me: owner, id: item.id, fileId });
    expect(withPicture.files[0]).toMatchObject({ name: "sketch.png", size: bytes.length });
    const thumb = await fetch(storage + withPicture.files[0].thumb);
    expect(await sharp(Buffer.from(await thumb.arrayBuffer())).metadata()).toMatchObject({ width: 480, height: 320, format: "webp" });
    expect((await fetch(`${storage}/object/public/todo-files/${workspaceId}/${item.id}/${fileId}`)).ok).toBe(false);

    await todo.uploadFile({ workspaceId, me: developer, id: item.id, file: { name: "notes.txt", type: "text/plain", dataBase64: Buffer.from("hello").toString("base64") } });
    const notes = (await todo.detail({ workspaceId, id: item.id })).item.files.find((file) => file.name === "notes.txt");
    expect((await todo.fileContent({ workspaceId, fileId: notes.id })).bytes.toString()).toBe("hello");
    const { link } = await todo.downloadLink({ workspaceId, fileId: notes.id });
    expect((await fetch(storage + link)).headers.get("content-disposition")).toContain("notes.txt");
    await expect(todo.fileContent({ workspaceId: otherWorkspaceId, fileId: notes.id })).rejects.toMatchObject({ statusCode: 404 });
    expect((await todo.describe({ workspaceId, me: owner })).items.find((entry) => entry.id === item.id)).toMatchObject({ fileCount: 2, cover: expect.stringContaining("/object/sign/") });
    await todo.removeFile({ workspaceId, me: owner, id: item.id, fileId });
    expect((await fetch(storage + withPicture.files[0].view)).ok).toBe(false);
  });
  it("saves a comment with its files, or neither", async () => {
    const item = await add();
    const { fileId, upload } = await todo.startUpload({ workspaceId, me: owner, id: item.id, file: { name: "size.txt", type: "text/plain", size: 5 } });
    expect((await fetch(`${process.env.SUPABASE_URL}/storage/v1${upload}`, { method: "PUT", headers: { "Content-Type": "text/plain" }, body: "hello" })).ok).toBe(true);
    const missing = await admin.rpc("todo_add_comment", { p_workspace_id: workspaceId, p_item_id: item.id, p_person_id: developer.id, p_text: "Not my file", p_files: [{ id: fileId, size: 5, thumb_path: null }] });
    expect(missing.error?.code).toBe("P0002");
    expect((await todo.detail({ workspaceId, id: item.id })).item).toMatchObject({ events: [{ kind: "change" }], files: [] });
    await todo.addNote({ workspaceId, me: owner, id: item.id, note: "This size", fileIds: [fileId] });
    const { item: after } = await todo.addNote({ workspaceId, me: developer, id: item.id, note: "Thanks", files: [{ name: "b.txt", type: "text/plain", dataBase64: "aGk=" }] });
    const notes = after.events.filter((event) => event.kind === "note");
    expect(notes).toMatchObject([{ text: "This size", personId: owner.id, createdAt: expect.any(String) }, { text: "Thanks", personId: developer.id }]);
    expect(after.files).toMatchObject([{ name: "size.txt", size: 5, commentId: notes[0].id }, { name: "b.txt", size: 2, commentId: notes[1].id }]);
  });
  it("finds a Claude by its key, and nothing with the browser key", async () => {
    expect(await store.findByKeyHash(hashTodoKey(`tfy_todo_${workspaceId}`))).toMatchObject({ workspaceId, person: { name: "Developer" } });
    const browser = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
    for (const table of ["todo_people", "todo_items", "todo_events", "todo_files"]) expect((await browser.from(table).select("*")).error).not.toBeNull();
    expect((await browser.rpc("todo_create_item", { p_workspace_id: workspaceId, p_person_id: owner.id, p_type: "other", p_title: "x", p_details: "", p_priority: "low", p_owner_id: owner.id })).error).not.toBeNull();
  });
});
