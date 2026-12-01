import { describe, expect, it } from "vitest";

import { computeWorktreePort } from "../../tools/dev_port.mjs";
import {
  listCandidatePorts,
  planDevServerStop,
  stopDevServer,
} from "../../tools/stop_dev_server.mjs";

describe("stop dev server", () => {
  const cwd = "C:/Users/Mark/.codex/worktrees/440a/thankfulforyou";

  it("does nothing when this worktree has no recorded server state", async () => {
    const result = await stopDevServer({
      cwd,
      readState: () => null,
      probeServer: async () => null,
      findListeningPid: async () => null,
      getProcessInfo: async () => null,
      killProcess: async () => {
        throw new Error("should not kill");
      },
    });

    expect(result.stopped).toBe(false);
    expect(result.reason).toBe("missing-state");
  });

  it("stops the recorded pid when it belongs to this worktree server", async () => {
    const killed = [];
    const result = await stopDevServer({
      cwd,
      readState: () => ({ pid: 123, port: 4668, worktreeRoot: cwd }),
      probeServer: async () => null,
      findListeningPid: async () => null,
      getProcessInfo: async () => ({
        pid: 123,
        commandLine: `node --watch ${cwd}/tools/dev_server.mjs`,
      }),
      killProcess: async (pid) => killed.push(pid),
      clearPid: () => {},
    });

    expect(result).toEqual({ stopped: true, pid: 123, source: "state-pid" });
    expect(killed).toEqual([123]);
  });

  it("stops the recorded pid with a relative command when it listens on this worktree port", async () => {
    const killed = [];
    const result = await stopDevServer({
      cwd,
      readState: () => ({ pid: 123, port: 4668, worktreeRoot: cwd }),
      probeServer: async () => null,
      findListeningPid: async (port) => (port === 4668 ? 123 : null),
      getProcessInfo: async () => ({
        pid: 123,
        commandLine: "node --watch tools/dev_server.mjs",
      }),
      killProcess: async (pid) => killed.push(pid),
      clearPid: () => {},
    });

    expect(result).toEqual({ stopped: true, pid: 123, source: "state-pid" });
    expect(killed).toEqual([123]);
  });


  it("stops the user role server when user and test servers are both recorded", async () => {
    const killed = [];
    const result = await stopDevServer({
      cwd,
      readState: () => ({
        servers: {
          user: { pid: 111, port: 4678, worktreeRoot: cwd },
          test: { pid: 222, port: 4679, worktreeRoot: cwd },
        },
      }),
      probeServer: async () => null,
      findListeningPid: async () => null,
      getProcessInfo: async ({ pid }) => ({
        pid,
        commandLine: `node --watch ${cwd}/tools/dev_server.mjs`,
      }),
      killProcess: async (pid) => killed.push(pid),
      clearPid: () => {},
    });

    expect(result).toEqual({ stopped: true, pid: 111, source: "state-pid" });
    expect(killed).toEqual([111]);
  });
  it("refuses to stop a pid whose command line belongs to another worktree", async () => {
    const result = await stopDevServer({
      cwd,
      readState: () => ({ pid: 123, port: 4668, worktreeRoot: cwd }),
      probeServer: async () => null,
      findListeningPid: async () => null,
      getProcessInfo: async () => ({
        pid: 123,
        commandLine: "node --watch C:/Users/Mark/.codex/worktrees/9999/thankfulforyou/tools/dev_server.mjs",
      }),
      killProcess: async () => {
        throw new Error("should not kill");
      },
    });

    expect(result.stopped).toBe(false);
    expect(result.reason).toBe("recorded-pid-mismatch");
  });

  it("falls back to the recorded port when the pid is stale", async () => {
    const killed = [];
    const result = await stopDevServer({
      cwd,
      readState: () => ({ pid: 123, port: 4668, worktreeRoot: cwd }),
      probeServer: async () => null,
      findListeningPid: async (port) => (port === 4668 ? 456 : null),
      getProcessInfo: async ({ pid }) => (pid === 123
        ? null
        : {
          pid,
          commandLine: `node --watch ${cwd}/tools/dev_server.mjs`,
        }),
      killProcess: async (pid) => killed.push(pid),
      clearPid: () => {},
    });

    expect(result).toEqual({ stopped: true, pid: 456, source: "state-port" });
    expect(killed).toEqual([456]);
  });

  it("does not plan a stop when the candidate process is unrelated", () => {
    expect(planDevServerStop({
      cwd,
      candidatePid: 456,
      processInfo: {
        pid: 456,
        commandLine: "node --watch C:/elsewhere/tools/dev_server.mjs",
      },
    })).toEqual({
      ok: false,
      reason: "process-mismatch",
    });
  });
  describe("identity probe", () => {
    const assignedPort = computeWorktreePort(cwd);
    const watcherInfo = (pid) => ({ pid, commandLine: "node  --watch tools/dev_server.mjs", parentPid: 1 });

    it("finds this worktree's server on its assigned port when the recorded port is stale", async () => {
      // Mirrors a real incident: a test server overwrote the state with another port and no pid.
      const killed = [];
      const probed = [];
      const result = await stopDevServer({
        cwd,
        readState: () => ({ port: 4570, servers: { user: { port: 4570, worktreeRoot: cwd } } }),
        probeServer: async (port) => {
          probed.push(port);
          return port === assignedPort ? { worktreeRoot: cwd, pid: 596628, parentPid: 609944 } : null;
        },
        getProcessInfo: async ({ pid }) => (pid === 609944 ? watcherInfo(pid) : null),
        findListeningPid: async () => null,
        killProcess: async (pid) => killed.push(pid),
        clearPid: () => {},
      });

      expect(probed).toEqual([4570, assignedPort]);
      expect(result).toMatchObject({ stopped: true, pid: 596628, port: assignedPort, source: "identity", watcherPid: 609944 });
      expect(killed[0]).toBe(609944);
    });

    it("stops the server even with no recorded state", async () => {
      const killed = [];
      const result = await stopDevServer({
        cwd,
        readState: () => null,
        probeServer: async (port) => (port === assignedPort ? { worktreeRoot: cwd.replace(/\//g, "\\").toUpperCase(), pid: 77 } : null),
        getProcessInfo: async () => null,
        findListeningPid: async () => null,
        killProcess: async (pid) => killed.push(pid),
        clearPid: () => {},
      });

      expect(result).toMatchObject({ stopped: true, pid: 77, source: "identity" });
      expect(killed).toEqual([77]);
    });

    it("never stops a server that reports another worktree", async () => {
      const result = await stopDevServer({
        cwd,
        readState: () => ({ port: assignedPort }),
        probeServer: async () => ({ worktreeRoot: "C:/Users/Mark/.codex/worktrees/9999/thankfulforyou", pid: 88 }),
        getProcessInfo: async ({ pid }) => ({ pid, commandLine: "node --watch tools/dev_server.mjs" }),
        findListeningPid: async () => 88,
        killProcess: async () => {
          throw new Error("should not kill");
        },
        clearPid: () => {},
      });

      expect(result).toEqual({ stopped: false, reason: "listening-pid-mismatch" });
    });

    it("stops only the server when its parent is not a watcher", async () => {
      const killed = [];
      const result = await stopDevServer({
        cwd,
        readState: () => null,
        probeServer: async (port) => (port === assignedPort ? { worktreeRoot: cwd, pid: 90, parentPid: 91 } : null),
        getProcessInfo: async ({ pid }) => ({ pid, commandLine: "C:/WINDOWS/system32/cmd.exe /d /s /c npm run start" }),
        findListeningPid: async () => null,
        killProcess: async (pid) => killed.push(pid),
        clearPid: () => {},
      });

      expect(result.watcherPid).toBeUndefined();
      expect(killed).toEqual([90]);
    });

    it("probes the recorded role port, the legacy port, then the assigned port without duplicates", () => {
      expect(listCandidatePorts({ cwd, role: "user", state: { port: assignedPort, servers: { user: { port: 4570 } } } }))
        .toEqual([4570, assignedPort]);
      expect(listCandidatePorts({ cwd, role: "test", state: { port: 4570 } }))
        .toEqual([computeWorktreePort(cwd, { role: "test" })]);
    });
  });
});
