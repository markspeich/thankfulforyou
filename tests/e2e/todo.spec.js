import { expect, test } from "playwright/test";

const time = "2026-12-24T12:00:00Z";
const people = [
  { id: "mark", name: "Mark", kind: "person", canApprove: true, handlesType: null },
  { id: "partner", name: "Partner", kind: "person", canApprove: false, handlesType: null },
  { id: "developer", name: "Developer", kind: "claude", canApprove: false, handlesType: "app_change" },
  { id: "designer", name: "Graphic Designer", kind: "claude", canApprove: false, handlesType: "new_design" },
];
const item = (number, values = {}) => ({ id: `item-${number}`, number, type: "app_change", title: `Item ${number}`, details: "", status: "new", priority: "normal", ownerId: "developer", createdBy: "mark", workerId: null, plan: null, approvedBy: null, approvedAt: null, doneAt: null, closedBy: null, revision: 1, files: [], events: [{ id: "e1", personId: "mark", kind: "change", text: "Added this.", createdAt: time }], ...values });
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
    if (body.action === "startUpload") return route.fulfill({ json: { fileId: `file-${(state.started = (state.started || 0) + 1)}`, upload: "/object/upload/sign/todo-files/x?token=t" } });
    if (body.action === "finishUpload") target.files.push({ id: "file-1", name: "sketch.txt", type: "text/plain", size: 5, thumb: null, view: null });
    if (body.action === "approve") Object.assign(target, { status: "approved", ownerId: "developer", approvedBy: "mark", approvedAt: time });
    if (body.action === "sendBack") Object.assign(target, { status: "new", ownerId: "developer" });
    if (body.action === "close") Object.assign(target, { status: "done", closedBy: me, doneAt: time });
    if (body.action === "reopen") Object.assign(target, { status: "new", closedBy: null, doneAt: null, approvedBy: null, approvedAt: null });
    if (body.action === "update") Object.assign(target, body.changes);
    if (body.note) target.events.push({ id: `e${target.events.length + 1}`, personId: me, kind: "note", text: body.note, createdAt: time });
    for (const id of body.fileIds || []) target.files.push({ id, name: "sketch.txt", mimeType: "text/plain", size: 5, thumb: null, view: null, commentId: `e${target.events.length}` });
    target.revision += 1;
    return route.fulfill({ json: { item: target } });
  });
  await page.goto(path);
  return state;
}
const menu = (page, key) => page.locator(`[data-todo-menu="${key}"]`);
/** Ticks or clears one box of a filter dropdown, and closes the dropdown. */
async function pick(page, key, name) {
  await menu(page, key).locator("summary").click();
  await menu(page, key).getByLabel(name, { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(menu(page, key)).not.toHaveAttribute("open");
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

for (const [device, viewport] of [["computer", { width: 1500, height: 1200 }], ["phone", { width: 390, height: 844 }]]) {
  test(`shows who handed an item to whom among the comments, on a ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const event = (id, personId, kind, text) => ({ id, personId, kind, text, createdAt: time });
    await openApp(page, "/to-do/3", { items: [
      item(3, { events: [
        event("e1", "mark", "change", "Added this."),
        event("e2", "developer", "change", "Sent a plan for approval."),
        event("e3", "developer", "change", "Handed this to Mark."),
        event("e4", "partner", "note", "Handed this to the wrong person?"),
        event("e5", "mark", "change", "Changed the priority to High."),
        event("e6", "mark", "change", "Handed this to Developer."),
      ] }),
      item(4, { events: [event("e1", "mark", "change", "Handed this to Developer.")] }),
    ] });
    const comments = page.locator(".todo-comments");
    await expect(comments.getByRole("heading", { name: "Comments 1", exact: true })).toBeVisible();
    await expect(comments.locator(".todo-events > li")).toContainText([/^Developer: Handed this to Mark\. December 24 at /, "wrong person?", /^You: Handed this to Developer\. /]);
    await expect(comments.locator(".todo-events > li")).toHaveCount(3);
    await expect(comments.locator(".todo-event")).toHaveCount(1);
    expect(await comments.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await detail(page).getByText("History", { exact: true }).click();
    await expect(page.locator(".todo-history .todo-event").filter({ hasText: "Handed this to" })).toHaveCount(2);
    await page.goto("/to-do/4");
    await expect(comments.getByRole("heading", { name: "Comments", exact: true })).toBeVisible();
    await expect(comments.locator(".todo-handover")).toHaveCount(1);
  });
}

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

test("adds a general task", async ({ page }) => {
  const state = await openApp(page, "/to-do");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByLabel("Type", { exact: true })).toHaveValue("new_design");
  await page.getByLabel("What is it?").fill("Call the supplier");
  await page.getByLabel("Type", { exact: true }).selectOption({ label: "General Task" });
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect.poll(() => state.posts[0]).toMatchObject({ action: "create", type: "general_task", title: "Call the supplier" });
  await expect(row(page, "Call the supplier")).toContainText("General Task, from you");
});

test("adds a marketing item", async ({ page }) => {
  const state = await openApp(page, "/to-do");
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByLabel("What is it?").fill("Try a spring campaign");
  await page.getByLabel("Type", { exact: true }).selectOption({ label: "Marketing" });
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect.poll(() => state.posts[0]).toMatchObject({ action: "create", type: "marketing" });
  await expect(row(page, "Try a spring campaign")).toContainText("Marketing, from you");
});

test("filters, searches, and remembers the board", async ({ page }) => {
  await openApp(page, "/to-do");
  await pick(page, "owners", "Developer 1");
  await expect(page.locator(".todo-row")).toHaveCount(1);
  await pick(page, "owners", "Everyone 3");
  await expect(page.locator(".todo-row")).toHaveCount(3);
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

test("filters by who has it and by status, with several picks in each", async ({ page }) => {
  const items = [...startingItems(), item(4, { title: "Finish listing", type: "other", status: "in_progress", ownerId: "designer" }), item(5, { title: "Spring flyer", status: "done", ownerId: "designer", doneAt: time })];
  await openApp(page, "/to-do", { items });
  const owners = menu(page, "owners"), statuses = menu(page, "statuses");
  await expect(owners.locator("summary")).toHaveText("Who has it: Everyone");
  await owners.locator("summary").click();
  await expect(owners.locator("label")).toHaveText(["Everyone 4", "Mark (you) 2", "Partner 0", "Developer 1", "Graphic Designer 1"]);
  await owners.getByLabel("Graphic Designer 1").check();
  await expect(owners.getByLabel("Graphic Designer 1")).toBeFocused();
  await expect(owners.getByLabel("Everyone 4")).not.toBeChecked();
  await expect(page.locator(".todo-row")).toHaveCount(1);
  await owners.getByLabel("Developer 1").check();
  await expect(owners).toHaveAttribute("open");
  await expect(page.locator(".todo-row")).toHaveCount(2);
  await expect(owners.locator("summary")).toHaveText("Who has it: Developer, Graphic Designer");
  // Opening one closes the other, and a click beside them closes both.
  await statuses.locator("summary").click();
  await expect(owners).not.toHaveAttribute("open");
  await expect(statuses.locator("label")).toHaveText(["Any status 2", "New 1", "Needs your OK 0", "Approved 0", "In progress 1", "Ready to check 0", "Done 1"]);
  await statuses.getByLabel("In progress 1").check();
  await expect(page.locator(".todo-row")).toHaveCount(1);
  await statuses.getByLabel("Done 1").check();
  await expect(row(page, "Spring flyer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show done items" })).toHaveCount(0);
  await page.getByRole("heading", { name: "To-Do", exact: true }).click();
  await expect(statuses).not.toHaveAttribute("open");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.locator(".todo-board section")).toHaveCount(2);
  await page.getByRole("button", { name: "List", exact: true }).click();
  await pick(page, "statuses", "Any status 2");
  await pick(page, "owners", "Everyone 4");
  await expect(page.locator(".todo-row")).toHaveCount(4);
  await pick(page, "owners", "Partner 0");
  await expect(page.getByText("No items match.")).toBeVisible();
  await pick(page, "owners", "Everyone 4");
  await page.getByLabel("Search the list").fill("flyer");
  await expect(page.getByText("No open items match.")).toBeVisible();
});

test("closes an item that is not needed, and reopens it", async ({ page }) => {
  const items = [...startingItems(), item(4, { title: "Old label fix", status: "in_progress", ownerId: "developer", workerId: "developer", approvedBy: "mark", approvedAt: time })];
  const state = await openApp(page, "/to-do/4", { items });
  const open = detail(page).getByRole("button", { name: "Close, not needed" });
  await open.click();
  await expect(detail(page).getByLabel("Why is this not needed?")).toBeFocused();
  await expect(detail(page)).toContainText("Tell the Developer project to stop, too.");
  await detail(page).getByRole("button", { name: "Cancel" }).click();
  await expect(open).toBeFocused();
  await open.click();
  await detail(page).getByLabel("Why is this not needed?").fill("Labels are gone");
  await detail(page).getByRole("button", { name: "Close item" }).click();
  await expect(detail(page).locator(".todo-closed")).toContainText("You closed this");
  await expect(detail(page).getByLabel("Status")).toBeDisabled();
  await expect(open).toHaveCount(0);
  await expect(detail(page).locator(".todo-comments")).toContainText("Labels are gone");
  await expect(row(page, "Old label fix")).toHaveCount(0);
  await page.getByRole("button", { name: "Show done items" }).click();
  await expect(row(page, "Old label fix")).toContainText("Closed, not needed");
  await detail(page).getByRole("button", { name: "Reopen" }).click();
  await expect(detail(page).getByLabel("Status")).toHaveValue("new");
  expect(state.posts).toEqual([{ action: "close", id: "item-4", revision: 1, note: "Labels are gone" }, { action: "reopen", id: "item-4", revision: 2 }]);
});

test("keeps the reason when closing fails, and closes without one", async ({ page }) => {
  let failing = true;
  const state = await openApp(page, "/to-do/1", { respond: { close: (route, body) => {
    if (failing) return route.fulfill({ status: 500, json: { error: "Unable to use the To-Do list right now." } });
    const target = state.items.find((entry) => entry.id === body.id);
    Object.assign(target, { status: "done", closedBy: "mark", doneAt: time, revision: 2 });
    return route.fulfill({ json: { item: target } });
  } } });
  await detail(page).getByRole("button", { name: "Close, not needed" }).click();
  await expect(detail(page)).not.toContainText("already started");
  await detail(page).getByLabel("Why is this not needed?").fill("Changed my mind");
  await detail(page).getByRole("button", { name: "Close item" }).click();
  await expect(page.getByRole("dialog")).toContainText("Unable to use the To-Do list right now.");
  await page.getByRole("dialog").getByRole("button").last().click();
  await expect(detail(page).getByLabel("Why is this not needed?")).toHaveValue("Changed my mind");
  failing = false;
  await detail(page).getByLabel("Why is this not needed?").fill("");
  await detail(page).getByRole("button", { name: "Close item" }).click();
  await expect(detail(page).locator(".todo-closed")).toBeVisible();
  await expect(nav(page, "To-Do, 1 for you")).toBeVisible();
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

test("fits the top into three rows on a phone, with both filters side by side", async ({ page }) => {
  const owners = menu(page, "owners"), statuses = menu(page, "statuses");
  for (const width of [320, 390, 820]) {
    await page.setViewportSize({ width, height: 844 });
    if (width === 320) await openApp(page, "/to-do");
    await expect(owners).toBeVisible();
    await expect(page.getByText("in one list.")).toBeHidden();
    const middle = async (locator) => { const box = await locator.boundingBox(); return box.y + box.height / 2; };
    const rows = [
      [page.getByRole("heading", { name: "To-Do", exact: true }), page.getByRole("button", { name: "Refresh the list" }), page.getByRole("button", { name: "Add item" })],
      [owners.locator("summary"), statuses.locator("summary")],
      [page.getByLabel("Search the list"), page.getByRole("button", { name: "List", exact: true }), page.getByRole("button", { name: "Board", exact: true })],
    ];
    const middles = [];
    for (const row of rows) {
      const found = [];
      for (const locator of row) found.push(await middle(locator));
      expect(Math.max(...found) - Math.min(...found)).toBeLessThan(4);
      middles.push(found[0]);
    }
    expect(middles[1] - middles[0]).toBeGreaterThan(30);
    expect(middles[2] - middles[1]).toBeGreaterThan(30);
    for (const filter of [owners, statuses]) {
      await filter.locator("summary").click();
      const box = await filter.locator(".ads-campaign-list").boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.keyboard.press("Escape");
    }
  }
  await pick(page, "owners", "Mark (you) 2");
  await expect(page.locator(".todo-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.locator(".todo-board-card")).toHaveCount(2);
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

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
/** Pastes into, or drops on, whatever the locator finds. */
const give = (locator, type, { files = [], text = "" }) => locator.evaluate((node, given) => {
  const data = new DataTransfer();
  for (const [name, mime] of given.files) data.items.add(new File([Uint8Array.from(atob(given.png), (letter) => letter.charCodeAt(0))], name, { type: mime }));
  if (given.text) data.setData("text/plain", given.text);
  const options = { bubbles: true, cancelable: true };
  const event = given.type === "paste" ? new ClipboardEvent("paste", { ...options, clipboardData: data }) : new DragEvent(given.type, { ...options, dataTransfer: data });
  node.dispatchEvent(event);
  return event.defaultPrevented;
}, { type, files, text, png: PNG });
const capture = ["image.png", "image/png"];

test("sends back with pasted, dropped, and chosen files, after showing them", async ({ page }) => {
  const state = await openApp(page, "/to-do/2");
  await detail(page).getByRole("button", { name: "Send back" }).click();
  const form = page.locator('[data-todo-form="send-back"]');
  const box = form.getByLabel("What should change?");
  await box.fill("Move the petal");
  await give(box, "paste", { files: [capture] });
  await give(box, "paste", { files: [capture] });
  await give(box, "dragover", { files: [["notes.pdf", "application/pdf"]] });
  await expect(form).toHaveClass(/is-dropping/);
  await give(box, "drop", { files: [["notes.pdf", "application/pdf"]] });
  await expect(form).not.toHaveClass(/is-dropping/);
  await form.getByLabel("Attach files").setInputFiles({ name: "extra.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(form.locator(".todo-new-files li")).toContainText(["Screenshot 1.png", "Screenshot 2.png", "notes.pdf", "extra.txt"]);
  await expect.poll(() => form.locator("img").first().evaluate((image) => image.naturalWidth)).toBe(1);
  await expect(box).toHaveValue("Move the petal");
  await form.getByRole("button", { name: "Leave out extra.txt" }).click();
  await row(page, "Order acrylic").click();
  await row(page, "Sunflower reel").click();
  await expect(form.locator(".todo-new-files li")).toHaveCount(3);
  await form.getByRole("button", { name: "Send back" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator(".todo-comments .todo-event").last()).toContainText("Move the petal");
  await expect(page.locator(".todo-comments .todo-files li")).toHaveCount(3);
  expect(state.posts.map((post) => post.action)).toEqual(["startUpload", "startUpload", "startUpload", "addNote", "sendBack"]);
  expect(state.posts.at(-1)).toEqual({ action: "sendBack", id: "item-2", revision: 1, commentId: "e2" });
});

test("asks for words even when a file is attached to Send back", async ({ page }) => {
  const state = await openApp(page, "/to-do/1");
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await give(page.getByLabel("What should change?"), "paste", { files: [capture] });
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await expect(detail(page).getByRole("alert")).toContainText("Write what should change");
  await expect(detail(page)).toContainText("Screenshot 1.png");
  expect(state.posts).toEqual([]);
});

test("keeps the comment and files when the item changed, and does not add them twice", async ({ page }) => {
  let refuse = true;
  const state = await openApp(page, "/to-do/2", { respond: { sendBack: (route) => {
    const target = state.items[1];
    if (refuse) { refuse = false; target.revision = 7; return route.fulfill({ status: 409, json: { error: "This item changed while you had it open." } }); }
    Object.assign(target, { status: "in_progress", ownerId: "developer", revision: 8 });
    return route.fulfill({ json: { item: target } });
  } } });
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await page.getByLabel("What should change?").fill("Move the petal");
  await give(page.getByLabel("What should change?"), "paste", { files: [capture] });
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await expect(page.getByRole("dialog")).toContainText("Your comment and files are saved, but this is not sent back yet. This item changed");
  await page.getByRole("dialog").getByRole("button").last().click();
  await expect(page.locator(".todo-check")).toContainText("this is not sent back yet");
  await expect(page.locator(".todo-comments .todo-event")).toHaveCount(1);
  await detail(page).getByRole("button", { name: "Not now" }).click();
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await expect(detail(page).getByLabel("Status")).toHaveValue("in_progress");
  await expect(page.locator(".todo-comments .todo-event")).toHaveCount(1);
  expect(state.posts.map((post) => post.action)).toEqual(["startUpload", "addNote", "sendBack", "sendBack"]);
  expect(state.posts.at(-1)).toMatchObject({ revision: 7, commentId: "e2" });
});

test("keeps the words and files when a Send back upload fails", async ({ page }) => {
  const state = await openApp(page, "/to-do/2", { respond: { upload: (route) => route.abort() } });
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await page.getByLabel("What should change?").fill("Move the petal");
  await give(page.getByLabel("What should change?"), "paste", { files: [capture] });
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await expect(page.getByRole("dialog")).toContainText("Screenshot 1.png did not upload.");
  await page.getByRole("dialog").getByRole("button").last().click();
  await expect(page.getByLabel("What should change?")).toHaveValue("Move the petal");
  await expect(page.locator('[data-todo-form="send-back"] img')).toHaveCount(1);
  expect(state.posts.map((post) => post.action)).toEqual(["startUpload", "removeFile"]);
});

test("pastes text as text, and never lets a stray drop replace the page", async ({ page }) => {
  await openApp(page, "/to-do/3");
  const box = page.getByLabel("Write a comment");
  expect(await give(box, "paste", { files: [capture], text: "A1\tB1" })).toBe(false);
  expect(await give(box, "paste", { text: "Plain words" })).toBe(false);
  expect(await give(page.locator(".todo-list"), "drop", { files: [capture] })).toBe(true);
  expect(await give(page.locator("#todoAddFiles"), "drop", { files: [capture] })).toBe(false);
  await expect(page.locator(".todo-new-files")).toHaveCount(0);
  expect(await give(box, "paste", { files: [capture] })).toBe(true);
  await expect(page.locator(".todo-new-files img")).toHaveCount(1);
});

test("shows a pasted capture in a new item, on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await openApp(page, "/to-do");
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByLabel("What is it?").fill("Heart reel");
  await give(page.locator("#todoNewDetails"), "paste", { files: [capture] });
  await expect(page.locator(".todo-new-files")).toContainText("Screenshot 1.png");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect(page).toHaveURL(/\/to-do\/4$/);
  await expect.poll(() => state.posts.map((post) => post.action)).toEqual(["create", "startUpload", "finishUpload"]);
});

test("refreshes the list and the open item, and keeps everything that is not sent yet", async ({ page }) => {
  const state = await openApp(page, "/to-do/2");
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await pick(page, "owners", "Mark (you) 2");
  await pick(page, "statuses", "Ready to check 1");
  await page.getByLabel("Search the list").fill("reel");
  await page.getByRole("button", { name: "Add item" }).click();
  await page.locator("#todoNewTitle").fill("Half an item");
  await give(page.locator("#todoNewTitle"), "paste", { files: [capture] });
  await detail(page).getByRole("button", { name: "Send back" }).click();
  await page.getByLabel("What should change?").fill("Half a reason");
  await give(page.getByLabel("What should change?"), "paste", { files: [capture] });
  await page.getByLabel("Write a comment").fill("Half a comment");
  await give(page.getByLabel("Write a comment"), "paste", { files: [capture] });
  state.items.push(item(5, { title: "Tulip reel", type: "new_design", status: "ready_to_check", ownerId: "mark" }));
  state.items[1].events.push({ id: "n9", personId: "developer", kind: "note", text: "Just added", createdAt: time });
  let release;
  let reads = 0;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/todo**", async (route) => { reads += 1; await held; await route.fallback(); });
  const refresh = page.getByRole("button", { name: "Refresh the list" });
  await refresh.click();
  await expect(refresh).toBeDisabled();
  await expect(refresh).toHaveAttribute("aria-busy", "true");
  await page.getByLabel("Write a comment").press("Control+End");
  await page.getByLabel("Write a comment").pressSequentially(", still typing");
  release();
  await expect(refresh).toBeEnabled();
  expect(reads).toBe(2);
  await expect(row(page, "Tulip reel")).toBeVisible();
  await expect(page.locator(".todo-comments .todo-event")).toContainText("Just added");
  await expect(page).toHaveURL(/\/to-do\/2$/);
  await expect(page.getByRole("button", { name: "Board", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(menu(page, "owners").locator("summary")).toHaveText("Who has it: Mark");
  await expect(menu(page, "statuses").locator("summary")).toHaveText("Status: Ready to check");
  await expect(page.getByLabel("Search the list")).toHaveValue("reel");
  await expect(page.locator("#todoNewTitle")).toHaveValue("Half an item");
  await expect(page.getByLabel("What should change?")).toHaveValue("Half a reason");
  await expect(page.getByLabel("Write a comment")).toHaveValue("Half a comment, still typing");
  await expect(page.getByLabel("Write a comment")).toBeFocused();
  await expect(page.locator(".todo-new-files img")).toHaveCount(3);
  expect(state.posts).toEqual([]);
});

const says = (id, text) => ({ id, personId: "developer", kind: "note", text, createdAt: time });
/** Holds back or fails the answers for one item's comments. */
async function holdItem(page, id) {
  const gate = { reads: 0, broken: false, release: () => {} };
  let held = Promise.resolve();
  gate.hold = () => { held = new Promise((resolve) => { gate.release = resolve; }); };
  await page.route(`**/api/todo?id=${id}`, async (route) => {
    gate.reads += 1;
    await held;
    return gate.broken ? route.fulfill({ status: 500, json: { error: "Unable to use the To-Do list right now." } }) : route.fallback();
  });
  return gate;
}
for (const [device, viewport] of [["computer", { width: 1500, height: 1000 }], ["phone", { width: 390, height: 844 }]]) {
  const openItem = async (page, name) => {
    if (device === "phone" && await detail(page).count()) await page.getByRole("button", { name: "Back to the list" }).first().click();
    await row(page, name).click();
  };

  test(`opening an item again shows new comments without Refresh, on a ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const state = await openApp(page, "/to-do/3");
    const comments = detail(page).locator(".todo-comments");
    await expect(comments).toContainText("No comments yet.");
    const box = page.getByLabel("Write a comment");
    await box.fill("Half a comment");
    await give(box, "paste", { files: [capture] });
    await openItem(page, "Sunflower reel");
    await expect(comments).toContainText("No comments yet.");
    // The revision stays the same, as it does for a real comment.
    state.items[2].events.push(says("n1", "White is sold out"));
    const gate = await holdItem(page, "item-3");
    gate.hold();
    await openItem(page, "Order acrylic");
    await expect(comments.getByRole("status")).toHaveText("Getting the newest comments...");
    await expect(box).toHaveValue("Half a comment");
    await box.press("Control+End");
    await box.pressSequentially(", still typing");
    gate.release();
    await expect(comments.locator(".todo-event")).toContainText("White is sold out");
    await expect(comments.getByRole("status")).toHaveCount(0);
    await expect(box).toHaveValue("Half a comment, still typing");
    await expect(box).toBeFocused();
    await expect(comments.locator(".todo-new-files img")).toHaveCount(1);
    expect(gate.reads).toBe(1);
    expect(state.posts).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  });

  test(`says so when the newest comments cannot be loaded, on a ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const state = await openApp(page, "/to-do/3", { items: [item(2, { title: "Sunflower reel" }), item(3, { title: "Order acrylic", events: [says("n1", "First")] })] });
    const comments = detail(page).locator(".todo-comments");
    await expect(comments).toContainText("First");
    await openItem(page, "Sunflower reel");
    await expect(comments).toContainText("No comments yet.");
    state.items[1].events.push(says("n2", "Second"));
    const gate = await holdItem(page, "item-3");
    gate.broken = true;
    await openItem(page, "Order acrylic");
    await expect(comments.getByRole("alert")).toContainText("Unable to use the To-Do list right now. These comments and files may be out of date.");
    await expect(comments).toContainText("First");
    gate.broken = false;
    await comments.getByRole("button", { name: "Try again" }).click();
    await expect(comments).toContainText("Second");
    await expect(comments.getByRole("alert")).toHaveCount(0);
  });
}

test("Refresh and Back never leave another item's old comments on screen", async ({ page }) => {
  const state = await openApp(page, "/to-do/3");
  const comments = detail(page).locator(".todo-comments");
  await expect(comments).toContainText("No comments yet.");
  await row(page, "Sunflower reel").click();
  await expect(comments).toContainText("No comments yet.");
  state.items[2].events.push(says("n1", "White is sold out"));
  await page.getByRole("button", { name: "Refresh the list" }).click();
  await expect(page.getByRole("button", { name: "Refresh the list" })).toBeEnabled();
  await row(page, "Order acrylic").click();
  await expect(comments).toContainText("White is sold out");
  state.items[1].events.push(says("n2", "Petals are done"));
  await page.goBack();
  await expect(page).toHaveURL(/\/to-do\/2$/);
  await expect(comments).toContainText("Petals are done");
});

test("a slow answer for one item does not hold up or replace the next one", async ({ page }) => {
  const state = await openApp(page, "/to-do");
  state.items[1].events.push(says("n1", "About the reel"));
  state.items[2].events.push(says("n2", "About the acrylic"));
  const reel = await holdItem(page, "item-2");
  const acrylic = await holdItem(page, "item-3");
  reel.hold();
  acrylic.hold();
  await row(page, "Sunflower reel").click();
  await row(page, "Order acrylic").click();
  reel.release();
  await page.waitForTimeout(200);
  acrylic.release();
  await expect(detail(page).locator(".todo-comments")).toContainText("About the acrylic");
  await expect(detail(page)).not.toContainText("About the reel");
});

test("keeps the approved plan open while the newest comments arrive", async ({ page }) => {
  await openApp(page, "/to-do", { items: [item(1, { title: "Filter orders", status: "in_progress", approvedAt: time, plan: { what: "Add a Design filter.", notAdvised: "", risks: "" } })] });
  const gate = await holdItem(page, "item-1");
  gate.hold();
  await row(page, "Filter orders").click();
  await page.getByText("The approved plan").click();
  await expect(page.getByText("Add a Design filter.")).toBeVisible();
  gate.release();
  await expect(detail(page)).toContainText("No comments yet.");
  await expect(page.getByText("Add a Design filter.")).toBeVisible();
});

for (const failing of ["list", "item"]) test(`keeps the list and says so when the ${failing} cannot be refreshed`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, failing === "list" ? "/to-do" : "/to-do/3");
  const refresh = page.getByRole("button", { name: "Refresh the list" });
  if (failing === "list") await expect(row(page, "Order acrylic")).toBeVisible(); else await expect(detail(page)).toContainText("No comments yet.");
  let broken = true;
  await page.route("**/api/todo**", (route) => (broken && route.request().url().includes("?id=") === (failing === "item") ? route.fulfill({ status: 500, json: { error: "Unable to use the To-Do list right now." } }) : route.fallback()));
  await refresh.click();
  await expect(page.locator(".todo-view > .catalog-notices")).toContainText("Unable to use the To-Do list right now. What you see below may be out of date.");
  await expect(refresh).toBeFocused();
  if (failing === "list") await expect(row(page, "Order acrylic")).toBeVisible(); else await expect(detail(page)).toContainText("No comments yet.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  broken = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".todo-view > .catalog-notices")).toHaveCount(0);
});

test("a long item scrolls by itself in a short window, and the side menu stays put", async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 640 });
  const events = Array.from({ length: 30 }, (_, index) => ({ id: `e${index}`, personId: "mark", kind: "note", text: `Comment ${index}`, createdAt: time }));
  await openApp(page, "/to-do/1", { items: [item(1, { title: "Long item", details: "One more line.\n".repeat(40), events })] });
  await expect(detail(page)).toContainText("Comment 29");
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(640);
  await detail(page).getByRole("heading", { name: "Long item" }).hover();
  await page.mouse.wheel(0, 20_000);
  await expect(detail(page).getByText("History", { exact: true })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await page.locator("#workspaceNav").evaluate((node) => node.getBoundingClientRect().top)).toBe(0);
});
