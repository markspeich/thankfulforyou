import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { computeWorktreePort } from "./dev_port.mjs";
import {
  clearDevServerPid,
  DEV_SERVER_IDENTITY_PATH,
  readDevServerState,
} from "./dev_server_state.mjs";

const execFileAsync = promisify(execFile);
const IDENTITY_TIMEOUT_MS = 1500;

function normalizePathText(value) {
  return String(value || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function normalizeRole(role) {
  return role === "test" ? "test" : "user";
}

function toPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

function selectServerState(state, role) {
  if (state?.servers?.[role]) {
    return state.servers[role];
  }

  return state;
}

function isDevServerCommand(processInfo) {
  return normalizePathText(processInfo?.commandLine).includes("tools/dev_server.mjs");
}

function isWatchedDevServerCommand(processInfo) {
  return isDevServerCommand(processInfo) && /(^|\s)--watch(\s|=|$)/.test(String(processInfo?.commandLine || ""));
}

function processMatchesWorktreeServer({ cwd, processInfo }) {
  const commandLine = normalizePathText(processInfo?.commandLine);
  if (!isDevServerCommand(processInfo)) {
    return false;
  }

  const normalizedRoot = normalizePathText(resolve(cwd));
  return commandLine.includes(normalizedRoot);
}

export function planDevServerStop({ cwd = process.cwd(), candidatePid, processInfo } = {}) {
  if (!candidatePid) {
    return { ok: false, reason: "missing-pid" };
  }

  if (!processMatchesWorktreeServer({ cwd, processInfo })) {
    return { ok: false, reason: "process-mismatch" };
  }

  return { ok: true, pid: candidatePid };
}

// Ports to probe, most specific first: the recorded role port, the legacy
// top-level port, then the port this worktree is assigned by path. The last
// one still finds the server when the recorded state is stale or missing.
export function listCandidatePorts({ cwd, role, state }) {
  const ports = [
    toPort(state?.servers?.[role]?.port),
    role === "user" ? toPort(state?.port) : null,
    toPort(computeWorktreePort(cwd, { role })),
  ].filter(Boolean);
  return [...new Set(ports)];
}

export function identityMatchesWorktree({ cwd, identity }) {
  return Boolean(identity?.worktreeRoot)
    && normalizePathText(resolve(identity.worktreeRoot)) === normalizePathText(resolve(cwd))
    && Number.isInteger(identity.pid)
    && identity.pid > 0;
}

async function defaultProbeServer(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${DEV_SERVER_IDENTITY_PATH}`, {
      signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }
    const identity = await response.json();
    return identity && typeof identity === "object" ? identity : null;
  } catch {
    return null;
  }
}

async function defaultGetProcessInfo({ pid }) {
  if (!pid) {
    return null;
  }

  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync("powershell.exe", [
        "-NoProfile",
        "-Command",
        `Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(pid)}" | Select-Object CommandLine, ParentProcessId | ConvertTo-Json -Compress`,
      ]);
      const parsed = stdout.trim() ? JSON.parse(stdout) : null;
      const commandLine = typeof parsed?.CommandLine === "string" ? parsed.CommandLine.trim() : "";
      return commandLine ? { pid, commandLine, parentPid: Number(parsed.ParentProcessId) || null } : null;
    } catch {
      return null;
    }
  }

  try {
    const { stdout } = await execFileAsync("ps", ["-p", String(pid), "-o", "ppid=,command="]);
    const match = stdout.trim().match(/^(\d+)\s+(.*)$/s);
    return match ? { pid, commandLine: match[2].trim(), parentPid: Number(match[1]) || null } : null;
  } catch {
    return null;
  }
}

async function defaultFindListeningPid(port) {
  if (!port) {
    return null;
  }

  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync("powershell.exe", [
        "-NoProfile",
        "-Command",
        `Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen | Select-Object -First 1 -ExpandProperty OwningProcess`,
      ]);
      const pid = Number(stdout.trim());
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }

  try {
    const { stdout } = await execFileAsync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"]);
    const pid = Number(stdout.trim().split(/\s+/)[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function defaultKillProcess(pid) {
  if (process.platform === "win32") {
    await execFileAsync("taskkill", ["/PID", String(pid), "/T", "/F"]);
    return;
  }

  process.kill(pid, "SIGTERM");
}

// `npm run start:local` runs the server under `node --watch`. Stopping only the
// server child leaves the watcher alive, and it restarts the server on the next
// file change, so stop the watcher too when the server's parent is one.
async function stopServerProcess({ pid, parentPid, getProcessInfo, killProcess }) {
  const resolvedParentPid = parentPid ?? (await getProcessInfo({ pid }))?.parentPid ?? null;
  const parentInfo = resolvedParentPid ? await getProcessInfo({ pid: resolvedParentPid }) : null;
  if (parentInfo && isWatchedDevServerCommand(parentInfo)) {
    await killProcess(resolvedParentPid);
    if (process.platform !== "win32") {
      try {
        await killProcess(pid);
      } catch {
        // The server usually exits with its watcher.
      }
    }
    return { watcherPid: resolvedParentPid };
  }

  await killProcess(pid);
  return {};
}

export async function stopDevServer({
  cwd = process.cwd(),
  env = process.env,
  role,
  readState = () => readDevServerState({ cwd }),
  probeServer = defaultProbeServer,
  findListeningPid = defaultFindListeningPid,
  getProcessInfo = defaultGetProcessInfo,
  killProcess = defaultKillProcess,
  clearPid = (resolvedRole) => clearDevServerPid({ cwd, role: resolvedRole }),
} = {}) {
  const resolvedRole = normalizeRole(role || env?.DEV_SERVER_PORT_ROLE);
  const rootState = readState();
  const state = selectServerState(rootState, resolvedRole);

  // Preferred: ask each candidate port's server which worktree it serves.
  for (const port of listCandidatePorts({ cwd, role: resolvedRole, state: rootState })) {
    const identity = await probeServer(port);
    if (!identityMatchesWorktree({ cwd, identity })) {
      continue;
    }

    const parentPid = Number.isInteger(identity.parentPid) && identity.parentPid > 0 ? identity.parentPid : null;
    const stopped = await stopServerProcess({ pid: identity.pid, parentPid, getProcessInfo, killProcess });
    clearPid(resolvedRole);
    return { stopped: true, pid: identity.pid, port, source: "identity", ...stopped };
  }

  // Fallback for servers started before the identity endpoint existed.
  if (!state?.port && !state?.pid) {
    return { stopped: false, reason: "missing-state" };
  }

  if (state?.pid) {
    const processInfo = await getProcessInfo({ pid: state.pid });
    if (processInfo) {
      const plan = planDevServerStop({ cwd, candidatePid: state.pid, processInfo });
      if (!plan.ok) {
        const listeningPid = await findListeningPid(state.port);
        if (listeningPid !== state.pid || !isDevServerCommand(processInfo)) {
          return { stopped: false, reason: "recorded-pid-mismatch" };
        }
      }

      const stopped = await stopServerProcess({
        pid: state.pid, parentPid: processInfo.parentPid ?? null, getProcessInfo, killProcess,
      });
      clearPid(resolvedRole);
      return { stopped: true, pid: state.pid, source: "state-pid", ...stopped };
    }
  }

  const listeningPid = await findListeningPid(state.port);
  if (!listeningPid) {
    clearPid(resolvedRole);
    return { stopped: false, reason: "not-running" };
  }

  const processInfo = await getProcessInfo({ pid: listeningPid });
  const plan = planDevServerStop({ cwd, candidatePid: listeningPid, processInfo });
  if (!plan.ok) {
    return { stopped: false, reason: "listening-pid-mismatch" };
  }

  const stopped = await stopServerProcess({
    pid: plan.pid, parentPid: processInfo?.parentPid ?? null, getProcessInfo, killProcess,
  });
  clearPid(resolvedRole);
  return { stopped: true, pid: plan.pid, source: "state-port", ...stopped };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await stopDevServer();
  if (result.stopped) {
    const watcher = result.watcherPid ? ` and its watcher ${result.watcherPid}` : "";
    const port = result.port ? ` on port ${result.port}` : "";
    console.log(`Stopped dev server process ${result.pid}${watcher}${port} (${result.source}).`);
  } else {
    console.log(`No dev server stopped (${result.reason}).`);
  }
}
