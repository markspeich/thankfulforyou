import { expect, test } from "playwright/test";

const time = "2026-12-24T12:00:00Z";
const people = [
  { id: "mark", name: "Mark", kind: "person", canApprove: true, handlesType: null },
  { id: "partner", name: "Partner", kind: "person", canApprove: false, handlesType: null },
  { id: "developer", name: "Developer", kind: "claude", canApprove: false, handlesType: "app_change" },
];
const item = (number, values = {}) => ({ id: `item-${number}`, number, type: "app_change", title: `Item ${number}`, details: "", status: "new", priority: "normal", ownerId: "developer", createdBy: "mark", workerId: null, plan: null, approvedBy: null, approvedAt: null, doneAt: null, revision: 1, files: [], events: [{ id: "e1", personId: "mark", kind: "change", text: "Added this.", createdAt: time }], ...values });
const startingItems = () => [
  item(1, { title: "Filter <b>orders</b>", status: "needs_ok", ownerId: "mark", workerId: "developer", plan: { what: "Add a Design filter.", notAdvised: "", risks: "None known." } }),
  item(2, { title: "Sunflower reel", type: "new_design", status: "ready_to_check", ownerId: "mark", priority: "high" }),
  item(3, { title: "Order acrylic", type: "other" }),
];
const summary = ({ events: _events, files, ...rest }) => ({ ...rest, fileCount: files.length, cover: null });

async function openApp(page, path, { me = "mark", items = startingItems(), respond = {} } = {}) {
  const state = { items, posts: [], uploads: 0 };
  await page.addInitScript(() => { window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token"; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/batch-session", (route) => route.fulfill({ json: { workspace: { id: "w" }, batch: { id: "b", workspaceId: "w" } } }));
  await page.route("**/api/production-batch**", (route) => route.fulfill({ json: { batch: { id: "b", workspaceId: "w" }, orderItems: [] } }));
  await page.route("**/storage/v1/**", (route) => { state.uploads += 1; return respond.upload ? respond.upload(route) : route.fulfill({ json: {} }); });
  await page.route("**/api/todo**", async (route) => {
    if (route.request().method() === "GET") {
      const id = new URL(route.request().url()).searchParams.get("id");
      if (id) return route.fulfill({ json: { item: state.items.find((entry) => entry.id === id) } });
      return route.fulfill({ json: { me: people.find((entry) => entry.id === me), people, items: state.items.map(summary) } });
    }
    const body = route.request().postDataJSON();
    state.posts.push(body);
    if (respond[body.action]) return respond[body.action](route, body);
    if (body.action === "create") state.items.push(item(4, { title: body.title, details: body.details, type: body.type, priority: body.priority, ownerId: me }));
    const target = body.action === "create" ? state.items.at(-1) : state.items.find((entry) => entry.id === body.id);
    if (body.action === "startUpload") return route.fulfill({ json: { fileId: "file-1", upload: "/object/upload/sign/todo-files/x?token=t" } });
    if (body.action === "finishUpload") target.files.push({ id: "file-1", name: "sketch.txt", type: "text/plain", size: 5, thumb: null, view: null });
    if (body.action === "approve") Object.assign(target, { status: "approved", ownerId: "developer", approvedBy: "mark", approvedAt: time });
    if (body.action === "sendBack") Object.assign(target, { status: "new", ownerId: "developer" });
    if (body.action === "update") Object.assign(target, body.changes);
    if (body.note) target.events.push({ id: `e${target.events.length + 1}`, personId: me, kind: "note", text: body.note, createdAt: time });
    for (const id of body.fileIds || []) target.files.push({ id, name: "sketch.txt", mimeType: "text/plain", size: 5, thumb: null, view: null, commentId: `e${target.events.length}` });
    target.revision += 1;
    return route.fulfill({ json: { item: target } });
  });
  await page.goto(path);
  return state;
}
const nav = (page, name) => page.locator("#todoWorkspaceButton").and(page.getByRole("button", { name, exact: true }));
const detail = (page) => page.locator(".todo-detail");
const row = (page, name) => page.locator(".todo-row").filter({ hasText: name });

test("counts what the person has, and approves a plan from its own address", async ({ page }) => {
  const state = await openApp(page, "/to-do/1");
  await expect(nav(page, "To-Do, 2 for you")).toBeVisible();
  await expect(detail(page).getByRole("heading", { name: "Filter <b>orders</b>" })).toBeVisible();
  await expect(detail(page)).toContainText("Add a Design filter.");
  await detail(page).getByRole("button", { name: "Approve" }).click();
  await expect(detail(page).getByLabel("Status")).toHaveValue("approved");
  expect(state.posts).toEqual([{ action: "approve", id: "item-1", revision: 1 }]);
  await expect(nav(page, "To-Do, 1 for you")).toBeVisible();
});

test("asks what should change before sending a plan back", async ({ page }) => {
  const state = await openApp(page, "/to-do/1");
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await expect(detail(page).getByRole("alert")).toContainText("Write what should change");
  expect(state.posts).toEqual([]);
  await detail(page).getByLabel("What should change?").fill("Make it smaller");
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await expect(detail(page).getByLabel("Status")).toHaveValue("new");
  await expect(page.locator(".todo-comments .todo-event").last()).toContainText("Make it smaller");
});

test("shows someone who cannot approve who has to", async ({ page }) => {
  await openApp(page, "/to-do/1", { me: "partner" });
  await expect(page.getByRole("heading", { name: "Needs Mark's OK 1" })).toBeVisible();
  await expect(detail(page).getByRole("heading", { name: "The plan" })).toBeVisible();
  await expect(detail(page).getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(detail(page).getByLabel("Status").locator("option", { hasText: "Approved" })).toHaveCount(0);
});

test("adds an item with a file", async ({ page }) => {
  const state = await openApp(page, "/to-do");
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect(page.getByRole("alert")).toContainText("Say what it is first.");
  await page.getByLabel("What is it?").fill("Heart reel");
  await page.getByLabel("Pictures or files").setInputFiles({ name: "sketch.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect(page).toHaveURL(/\/to-do\/4$/);
  await expect(detail(page)).toContainText("sketch.txt");
  expect(state.posts.map((post) => post.action)).toEqual(["create", "startUpload", "finishUpload"]);
});

test("adds the item once when its file does not upload", async ({ page }) => {
  const state = await openApp(page, "/to-do", { respond: { upload: (route) => route.abort() } });
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByLabel("What is it?").fill("Heart reel");
  await page.getByLabel("Pictures or files").setInputFiles({ name: "sketch.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect(page.getByRole("dialog")).toContainText("The item was added, but a file was not.");
  await expect(detail(page).getByRole("heading", { name: "Heart reel" })).toBeAttached();
  await expect(page.getByLabel("What is it?")).toHaveCount(0);
  expect(state.posts.map((post) => post.action)).toEqual(["create", "startUpload", "removeFile"]);
});

test("adds a comment, and keeps changes in a separate history", async ({ page }) => {
  const state = await openApp(page, "/to-do/3", { me: "partner" });
  const comments = detail(page).locator(".todo-comments");
  await expect(comments).toContainText("No comments yet.");
  await comments.getByRole("button", { name: "Add comment" }).click();
  await expect(comments.getByRole("alert")).toContainText("Write a comment or attach a file first.");
  expect(state.posts).toEqual([]);
  await comments.getByLabel("Write a comment").fill("Two sheets of <b>white</b>");
  await comments.getByRole("button", { name: "Add comment" }).click();
  await expect(comments.getByRole("heading", { name: "Comments 1" })).toBeVisible();
  await expect(comments.locator(".todo-event")).toContainText("Two sheets of <b>white</b>");
  await expect(comments.getByLabel("Write a comment")).toHaveValue("");
  await expect(comments).not.toContainText("Added this.");
  await detail(page).getByText("History", { exact: true }).click();
  await expect(detail(page).locator(".todo-history")).toContainText("Added this.");
});

test("attaches a file to a comment and shows it there, with who and when", async ({ page }) => {
  const state = await openApp(page, "/to-do/3");
  const comments = detail(page).locator(".todo-comments");
  await comments.getByLabel("Write a comment").fill("Like this one");
  await comments.getByLabel("Attach files").setInputFiles({ name: "sketch.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(comments.getByLabel("Write a comment")).toHaveValue("Like this one");
  await comments.getByRole("button", { name: "Add comment" }).click();
  const comment = comments.locator(".todo-event");
  await expect(comment).toContainText("Like this one");
  await expect(comment.getByRole("button", { name: "Download sketch.txt" })).toBeVisible();
  await expect(comment.locator("strong")).toHaveText("You");
  await expect(comment.locator("time")).toContainText(/ at \d/);
  await expect(page.getByRole("button", { name: "Download sketch.txt" })).toHaveCount(1);
  expect(state.posts.map((post) => post.action)).toEqual(["startUpload", "addNote"]);
  expect(state.posts[1]).toMatchObject({ note: "Like this one", fileIds: ["file-1"] });
});

test("keeps the comment and its file when the upload fails", async ({ page }) => {
  const state = await openApp(page, "/to-do/3", { respond: { upload: (route) => route.abort() } });
  const comments = detail(page).locator(".todo-comments");
  await comments.getByLabel("Write a comment").fill("Like this one");
  await comments.getByLabel("Attach files").setInputFiles({ name: "sketch.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await comments.getByRole("button", { name: "Add comment" }).click();
  await expect(page.getByRole("dialog")).toContainText("sketch.txt did not upload.");
  await page.getByRole("dialog").getByRole("button").last().click();
  await expect(comments.getByLabel("Write a comment")).toHaveValue("Like this one");
  await expect(comments.getByRole("button", { name: "Leave out sketch.txt" })).toBeVisible();
  expect(state.posts.map((post) => post.action)).toEqual(["startUpload", "removeFile"]);
});

test("keeps an unsent comment when adding it fails", async ({ page }) => {
  await openApp(page, "/to-do/3", { respond: { addNote: (route) => route.fulfill({ status: 500, json: { error: "Unable to use the To-Do list right now." } }) } });
  await detail(page).getByLabel("Write a comment").fill("Two sheets of white");
  await detail(page).getByRole("button", { name: "Add comment" }).click();
  await expect(page.getByRole("dialog")).toContainText("Unable to use the To-Do list right now.");
  await page.getByRole("dialog").getByRole("button").last().click();
  await expect(detail(page).getByLabel("Write a comment")).toHaveValue("Two sheets of white");
});

test("filters, searches, and remembers the board", async ({ page }) => {
  await openApp(page, "/to-do");
  await page.getByRole("button", { name: "New designs 1" }).click();
  await expect(page.locator(".todo-row")).toHaveCount(1);
  await page.getByRole("button", { name: "All 3" }).click();
  await page.getByLabel("Search the list").pressSequentially("acrylic");
  await expect(page.locator(".todo-row")).toHaveCount(1);
  await expect(page.getByLabel("Search the list")).toBeFocused();
  await page.getByLabel("Search the list").fill("");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.locator(".todo-board section")).toHaveCount(6);
  await page.reload();
  await expect(page.locator(".todo-board section")).toHaveCount(6);
});

test("hides done items until asked, in the list and on the board", async ({ page }) => {
  const items = [...startingItems(), item(4, { title: "Old label fix", status: "done", doneAt: time })];
  await openApp(page, "/to-do", { items });
  const toggle = (name) => page.getByRole("button", { name: `${name} done items` });
  await expect(page.getByRole("heading", { name: "Done 1" })).toBeVisible();
  await expect(row(page, "Order acrylic")).toBeVisible();
  await expect(row(page, "Old label fix")).toHaveCount(0);
  await toggle("Show").click();
  await expect(row(page, "Old label fix")).toBeVisible();
  await expect(toggle("Hide")).toBeFocused();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(row(page, "Old label fix")).toBeVisible();
  await toggle("Hide").click();
  await expect(row(page, "Old label fix")).toHaveCount(0);
  await toggle("Show").click();
  await page.reload();
  await expect(toggle("Show")).toBeVisible();
  await expect(row(page, "Old label fix")).toHaveCount(0);
});

test("shows one thing at a time on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, "/to-do");
  await row(page, "Sunflower reel").click();
  await expect(row(page, "Order acrylic")).toBeHidden();
  await expect(detail(page).getByRole("button", { name: "Looks good, mark done" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(row(page, "Order acrylic")).toBeVisible();
  await expect(page).toHaveURL(/\/to-do$/);
});

test("says so when the list cannot load, and tries again", async ({ page }) => {
  let failing = true;
  await openApp(page, "/to-do");
  await page.route("**/api/todo**", (route) => (failing ? route.fulfill({ status: 500, json: { error: "The To-Do list did not load." } }) : route.fallback()));
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("The To-Do list did not load.");
  failing = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".todo-row")).toHaveCount(3);
});

test("opens # links on the same page and pasted links in a new tab, and keeps an unsent comment", async ({ page, context }) => {
  const note = (id, text) => ({ id, personId: "developer", kind: "note", text, createdAt: time });
  await openApp(page, "/to-do/3", { items: [item(1, { title: "Filter orders" }), item(2), item(3, { details: "Goes with #1.", events: [note("n1", "Listing: https://app.thankfulforyou.net/listings/amazon%3ANURSE"), note("n2", "Like https://app.thankfulforyou.net/to-do/1")] })] });
  await context.route("https://app.thankfulforyou.net/**", (route) => route.fulfill({ contentType: "text/html", body: "opened" }));
  await detail(page).getByLabel("Write a comment").fill("Half written");
  const popup = page.waitForEvent("popup");
  await detail(page).getByRole("link", { name: "Amazon listing NURSE" }).click();
  await expect(await popup).toHaveURL("https://app.thankfulforyou.net/listings/amazon%3ANURSE");
  await expect(detail(page).getByLabel("Write a comment")).toHaveValue("Half written");
  await expect(detail(page).getByRole("link", { name: "#1 Filter orders" })).toHaveAttribute("target", "_blank");
  await detail(page).getByRole("link", { name: "#1", exact: true }).click();
  await expect(page).toHaveURL(/\/to-do\/1$/);
  await expect(detail(page).getByRole("heading", { name: "Filter orders" })).toBeInViewport();
  await page.goBack();
  await expect(detail(page).getByLabel("Write a comment")).toHaveValue("Half written");
});
