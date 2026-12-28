import { waitUntil as vercelWaitUntil } from "@vercel/functions";
import { databaseErrorLogArgs } from "./database-error-log.js";

// Starts a Claude's To-Do check as soon as an item needs it, instead of at its next hourly
// check. The hourly checks still run, so an alert that is lost only costs time.

// The scheduled task to start for each Claude, and where its token is kept. A task's id is
// useless without its token. A Claude whose token is not set gets no alerts.
const TASKS = {
  Developer: { task: "trig_0146YGmnYPKNdPkoZWBfCX37", token: "TODO_ALERT_TOKEN_DEVELOPER" },
  Assistant: { task: "trig_01HviXabVKEoDFktup2irALn", token: "TODO_ALERT_TOKEN_ASSISTANT" },
  "Graphic Designer": { task: "trig_01VHrTwvWXJXi6pdapVFiKX2", token: "TODO_ALERT_TOKEN_GRAPHIC_DESIGNER" },
  Marketing: { task: "trig_01V3zzxGuh5MRrvQr2MkfHWT", token: "TODO_ALERT_TOKEN_MARKETING" },
};
// Edits made within this time of the first one share its alert.
export const ALERT_WAIT_MS = 60_000;
// Decisions about ad changes often come one by one, so they wait a little longer for each other.
export const AD_ALERT_WAIT_MS = 120_000;
const RETRY_WAIT_MS = 5_000;
const MAX_CLAUDE_TURNS = 4;

/** How often an item went from one Claude to the other since a person last touched it. */
export function claudeTurns(events, people) {
  const claudes = new Set(people.filter((person) => person.kind === "claude").map((person) => person.id));
  let turns = 0, last = null;
  for (const { personId } of events) {
    if (!claudes.has(personId)) { turns = 0; last = null; continue; }
    if (last && last !== personId) turns += 1;
    last = personId;
  }
  return turns;
}

/**
 * The Claude to alert about a saved change, or null. Whatever a person does to a Claude's
 * item counts. Another Claude only counts when it hands the item over, and only a few times
 * in a row, so Claudes can never keep each other busy.
 */
export function whoToAlert({ me, ownerBefore, item, people }) {
  const owner = people.find((person) => person.id === item.ownerId);
  if (owner?.kind !== "claude" || owner.id === me.id || item.status === "done") return null;
  if (me.kind === "claude" && (ownerBefore === owner.id || claudeTurns(item.events, people) > MAX_CLAUDE_TURNS)) return null;
  return owner;
}

/** Returns a function that starts a Claude's check in the background. It never throws or delays the save. */
function createAlerts({
  store, env = process.env, fetchImpl = fetch, waitUntil = vercelWaitUntil,
  sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), now = () => Date.now(),
}) {
  async function start({ task, token }) {
    return fetchImpl(`https://api.anthropic.com/v1/claude_code/routines/${task}/fire`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01" },
      signal: AbortSignal.timeout(20_000),
    });
  }
  async function send({ workspaceId, find, waitMs }) {
    const owner = find(await store.listPeople({ workspaceId }));
    const setup = owner && TASKS[owner.name];
    const token = setup && env[setup.token]?.trim();
    if (!token) return;
    const startedAt = now();
    const dueAt = new Date(startedAt + waitMs).toISOString();
    // An alert that is already waiting goes out after this change was saved, so it covers it.
    if (!await store.claimAlert({ personId: owner.id, dueAt, now: new Date(startedAt).toISOString() })) return;
    await sleep(waitMs);
    await store.clearAlert({ personId: owner.id, dueAt });
    let response = await start({ task: setup.task, token });
    if (response.status >= 500) {
      await sleep(RETRY_WAIT_MS);
      response = await start({ task: setup.task, token });
    }
    if (!response.ok) console.error("To-Do alert was not accepted", owner.name, response.status);
  }
  return (change) => {
    try {
      waitUntil(send(change).catch((error) => console.error("To-Do alert failed", error?.name || "Error", ...databaseErrorLogArgs(error))));
    } catch (error) {
      console.error("To-Do alert failed", error?.name || "Error");
    }
  };
}

/** Returns a function that takes a saved To-Do change and alerts the Claude who needs to know. */
export function createTodoAlerts(options) {
  const alert = createAlerts(options);
  return ({ workspaceId, ...change }) => alert({ workspaceId, waitMs: ALERT_WAIT_MS, find: (people) => whoToAlert({ ...change, people }) });
}

/** Returns a function that alerts the Claude whose ad change a person confirmed or discarded. A person's own changes alert nobody. */
export function createAdAlerts(options) {
  const alert = createAlerts(options);
  return ({ workspaceId, createdBy }) => alert({ workspaceId, waitMs: AD_ALERT_WAIT_MS, find: (people) => people.find(({ id, kind }) => id === createdBy && kind === "claude") });
}
