import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { createScheduledListingsRefreshHandler } from "../../api/cron/refresh-listings.js";

const source = (name, error = null) => ({ source: name, error });

function setup({ refresh = async () => ({ rows: [{}], sources: [source("etsy")], endedListings: null }), ...overrides } = {}) {
  const service = { refresh: vi.fn(refresh) };
  const recordRun = vi.fn(async () => ({}));
  const handler = createScheduledListingsRefreshHandler({
    env: { CRON_SECRET: "s" }, listWorkspaces: async () => [{ id: "w1" }, { id: "w2" }], createService: () => service, recordRun, logError: vi.fn(), ...overrides,
  });
  const call = async (req = {}) => {
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
    await handler({ method: "GET", headers: { authorization: "Bearer s" }, ...req }, res);
    return res;
  };
  return { call, service, recordRun };
}

describe("scheduled listings refresh", () => {
  it("refreshes every workspace and records each run", async () => {
    const { call, service, recordRun } = setup();
    const res = await call();
    expect(res).toMatchObject({ statusCode: 200, body: { status: "completed" } });
    expect(service.refresh.mock.calls).toEqual([[{ workspaceId: "w1" }], [{ workspaceId: "w2" }]]);
    expect(recordRun).toHaveBeenCalledTimes(2);
    expect(recordRun.mock.calls[0][0]).toMatchObject({ jobName: "scheduled_listings_refresh", workspaceId: "w1", status: "completed" });
  });
  it("refuses callers without the secret and other methods", async () => {
    const { call, service } = setup();
    expect((await call({ headers: {} })).statusCode).toBe(401);
    expect((await call({ method: "DELETE" })).statusCode).toBe(405);
    expect(service.refresh).not.toHaveBeenCalled();
  });
  it("reports one failed service as issues and keeps going after a failed workspace", async () => {
    let calls = 0;
    const { call, recordRun } = setup({ refresh: async () => {
      if ((calls += 1) === 1) throw new Error("database");
      return { rows: [], sources: [source("etsy", "Etsy did not respond."), source("amazon")], endedListings: null };
    } });
    const res = await call();
    expect(res).toMatchObject({ statusCode: 200, body: { status: "completed_with_issues" } });
    expect(recordRun.mock.calls.map(([run]) => run.status)).toEqual(["failed", "completed_with_issues"]);
    expect(recordRun.mock.calls[1][0].summary.errors).toEqual({ etsy: "Etsy did not respond." });
  });
  it("answers 500 when everything failed, even if the run cannot be recorded", async () => {
    const { call } = setup({ refresh: async () => { throw new Error("database"); }, recordRun: async () => { throw new Error("database"); } });
    expect((await call()).statusCode).toBe(500);
  });
  it("runs hourly, away from the order import and sales sync", async () => {
    const config = JSON.parse(await readFile(new URL("../../vercel.json", import.meta.url), "utf8"));
    expect(config.crons.find((cron) => cron.path === "/api/cron/refresh-listings").schedule).toBe("25 * * * *");
    expect(config.functions["api/cron/refresh-listings.js"].maxDuration).toBe(300);
  });
});
