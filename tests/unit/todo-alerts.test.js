import { afterEach, describe, expect, it, vi } from "vitest";
import { AD_ALERT_WAIT_MS, ALERT_WAIT_MS, claudeTurns, createAdAlerts, createTodoAlerts, whoToAlert } from "../../api/_lib/todo-alerts.js";
import { createTodoService } from "../../api/_lib/todo-service.js";

const mark = { id: "mark", name: "Mark", kind: "person", canApprove: true, handlesType: null };
const assistant = { id: "assistant", name: "Assistant", kind: "claude", canApprove: false, handlesType: null };
const developer = { id: "developer", name: "Developer", kind: "claude", canApprove: false, handlesType: "app_change" };
const designer = { id: "designer", name: "Graphic Designer", kind: "claude", canApprove: false, handlesType: "new_design" };
const marketing = { id: "marketing", name: "Marketing", kind: "claude", canApprove: false, handlesType: "marketing" };
const people = [mark, assistant, developer, designer, marketing];
const by = (...ids) => ids.map((personId) => ({ personId, kind: "change", text: "x" }));
const item = (values = {}) => ({ id: "1", ownerId: "developer", status: "new", events: [], ...values });
const change = (values = {}) => ({ workspaceId: "w", me: mark, ownerBefore: "developer", item: item(), ...values });

describe("who a To-Do change alerts", () => {
  it("alerts the Claude who has the item about anything a person does", () => {
    expect(whoToAlert({ ...change(), people })).toBe(developer);
    expect(whoToAlert({ ...change({ item: item({ ownerId: "mark" }) }), people })).toBeNull();
    expect(whoToAlert({ ...change({ item: item({ status: "done" }) }), people })).toBeNull();
  });
  it("lets a Claude alert the other only by handing an item over, never itself", () => {
    expect(whoToAlert({ ...change({ me: assistant, ownerBefore: null }), people })).toBe(developer);
    expect(whoToAlert({ ...change({ me: assistant, ownerBefore: "assistant" }), people })).toBe(developer);
    expect(whoToAlert({ ...change({ me: assistant }), people })).toBeNull();
    expect(whoToAlert({ ...change({ me: developer, ownerBefore: "mark" }), people })).toBeNull();
  });
  it("stops when the two keep handing an item back and forth, until a person steps in", () => {
    const events = by("mark", "developer", "assistant", "developer", "assistant", "developer", "assistant");
    expect(claudeTurns(events, people)).toBe(5);
    const handOver = change({ me: assistant, ownerBefore: "assistant" });
    expect(whoToAlert({ ...handOver, item: item({ events }), people })).toBeNull();
    expect(whoToAlert({ ...handOver, item: item({ events: events.slice(0, -1) }), people })).toBe(developer);
    expect(whoToAlert({ ...handOver, item: item({ events: [...events, ...by("mark", "assistant")] }), people })).toBe(developer);
  });
});

describe("sending To-Do alerts", () => {
  afterEach(() => vi.restoreAllMocks());
  function setup({ create = createTodoAlerts, env = { TODO_ALERT_TOKEN_DEVELOPER: "secret-token\n" }, statuses = [200], store = {} } = {}) {
    let due = null, clock = 0;
    const waiting = [], sleepers = [];
    const fetchImpl = vi.fn(async () => { const status = statuses.shift() ?? 200; return { ok: status < 400, status }; });
    const alert = create({
      env, fetchImpl, waitUntil: (promise) => waiting.push(promise), now: () => clock,
      sleep: (ms) => new Promise((resolve) => { sleepers.push({ at: clock + ms, resolve }); }),
      store: {
        listPeople: async () => people,
        claimAlert: async ({ dueAt, now }) => { if (due && due >= now) return false; due = dueAt; return true; },
        clearAlert: async ({ dueAt }) => { if (due === dueAt) due = null; },
        ...store,
      },
    });
    const settle = () => new Promise((resolve) => { setImmediate(resolve); });
    const pass = async (ms) => {
      await settle();
      clock += ms;
      for (const sleeper of sleepers.splice(0)) { if (sleeper.at <= clock) sleeper.resolve(); else sleepers.push(sleeper); }
      await settle();
    };
    return { alert, fetchImpl, waiting, pass };
  }

  it("sends one alert for edits made close together, and a new one for a later edit", async () => {
    const { alert, fetchImpl, pass } = setup();
    alert(change());
    await pass(20_000);
    alert(change());
    await pass(20_000);
    expect(fetchImpl).not.toHaveBeenCalled();
    await pass(20_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/claude_code/routines/trig_0146YGmnYPKNdPkoZWBfCX37/fire");
    expect(options).toMatchObject({ method: "POST", headers: { Authorization: "Bearer secret-token" } });
    expect(options.body).toBeUndefined();
    alert(change());
    await pass(ALERT_WAIT_MS);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it("starts Graphic Designer's own task with its own token", async () => {
    const { alert, fetchImpl, pass } = setup({ env: { TODO_ALERT_TOKEN_GRAPHIC_DESIGNER: "designer-token" } });
    alert(change({ item: item({ ownerId: "designer" }) }));
    await pass(ALERT_WAIT_MS);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/claude_code/routines/trig_01VHrTwvWXJXi6pdapVFiKX2/fire");
    expect(options.headers.Authorization).toBe("Bearer designer-token");
  });
  it("starts Marketing's own task with its own token", async () => {
    const { alert, fetchImpl, pass } = setup({ env: { TODO_ALERT_TOKEN_MARKETING: "marketing-token" } });
    alert(change({ item: item({ ownerId: "marketing" }) }));
    await pass(ALERT_WAIT_MS);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/claude_code/routines/trig_01V3zzxGuh5MRrvQr2MkfHWT/fire");
    expect(options.headers.Authorization).toBe("Bearer marketing-token");
  });
  it("starts Marketing's task once for the ad decisions of two minutes, and never for a person's own change", async () => {
    const { alert, fetchImpl, waiting, pass } = setup({ create: createAdAlerts, env: { TODO_ALERT_TOKEN_MARKETING: "marketing-token" } });
    alert({ workspaceId: "w", createdBy: "mark" });
    await Promise.all(waiting);
    alert({ workspaceId: "w", createdBy: "marketing" });
    await pass(ALERT_WAIT_MS);
    alert({ workspaceId: "w", createdBy: "marketing" });
    expect(fetchImpl).not.toHaveBeenCalled();
    await pass(AD_ALERT_WAIT_MS - ALERT_WAIT_MS);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toContain("trig_01V3zzxGuh5MRrvQr2MkfHWT");
  });
  it("does nothing without that Claude's token", async () => {
    const { alert, fetchImpl, waiting } = setup();
    alert(change({ item: item({ ownerId: "assistant" }) }));
    await Promise.all(waiting);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("tries once more when Claude's service is busy, and not when it says no", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const busy = setup({ statuses: [503, 200] });
    busy.alert(change());
    await busy.pass(ALERT_WAIT_MS);
    await busy.pass(5_000);
    expect(busy.fetchImpl).toHaveBeenCalledTimes(2);
    expect(console.error).not.toHaveBeenCalled();
    const refused = setup({ statuses: [429] });
    refused.alert(change());
    await refused.pass(ALERT_WAIT_MS);
    await refused.pass(5_000);
    expect(refused.fetchImpl).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith("To-Do alert was not accepted", "Developer", 429);
  });
  it("never lets a failed alert reach the save, or the token reach the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { alert, waiting } = setup({ store: { claimAlert: async () => { throw new Error("secret-token"); } } });
    expect(() => alert(change())).not.toThrow();
    await expect(Promise.all(waiting)).resolves.toBeDefined();
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-token");
    expect(() => createTodoAlerts({ store: {}, waitUntil: () => { throw new Error("no context"); } })(change())).not.toThrow();
  });
});

describe("which To-Do actions alert", () => {
  const ID = "11111111-1111-4111-8111-111111111111";
  function setup(values = {}) {
    let saved = { id: ID, number: 1, type: "app_change", title: "Filter", details: "", status: "new", priority: "normal", ownerId: "developer", createdBy: "mark", workerId: null, plan: null, approvedAt: null, revision: 1, ...values };
    const alert = vi.fn();
    const store = {
      listPeople: async () => people, getItem: async () => saved, listEvents: async () => [], listFiles: async () => [], links: async () => new Map(),
      createItem: async () => ID, addComment: async () => {},
      saveItem: async ({ values: next }) => { saved = { ...saved, ...next, ownerId: next.owner_id ?? saved.ownerId }; return true; },
    };
    const service = createTodoService({ store, alert });
    return { alert, run: (action, me, payload = {}) => service[action]({ workspaceId: "w", me, id: ID, revision: 1, ...payload }) };
  }
  it("reports new items, comments, approvals, and handovers with who had the item before", async () => {
    const added = setup();
    await added.run("create", mark, { type: "app_change", title: "Filter" });
    expect(added.alert).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceId: "w", me: mark, ownerBefore: null, item: expect.objectContaining({ ownerId: "developer", events: [] }) }));
    await added.run("addNote", mark, { note: "In blue" });
    expect(added.alert).toHaveBeenCalledTimes(2);
    const approved = setup({ status: "needs_ok", ownerId: "mark", workerId: "developer", plan: { what: "x" } });
    await approved.run("approve", mark);
    expect(approved.alert).toHaveBeenLastCalledWith(expect.objectContaining({ ownerBefore: "mark", item: expect.objectContaining({ ownerId: "developer", status: "approved" }) }));
  });
  it("stays quiet for a new priority or a refused change", async () => {
    const todo = setup();
    await todo.run("update", mark, { changes: { priority: "high" } });
    await expect(todo.run("update", mark, { revision: 0, changes: { title: "Other" } })).rejects.toMatchObject({ statusCode: 409 });
    expect(todo.alert).not.toHaveBeenCalled();
  });
});
