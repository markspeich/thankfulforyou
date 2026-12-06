import { afterEach, describe, expect, it, vi } from "vitest";
import { createServerTiming } from "../../api/_lib/server-timing.js";

function createResponse() {
  return {
    headersSent: false,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    json: vi.fn(),
  };
}

describe("server timing", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs each step and the request details when a request is slow", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const now = vi.spyOn(performance, "now");
    now.mockReturnValueOnce(0);
    const res = createResponse();
    const timing = createServerTiming(res, "production-batch");

    now.mockReturnValueOnce(40);
    timing.mark("auth");
    timing.annotate({ scoped: true, changedOrderItems: 1 });
    now.mockReturnValueOnce(940);
    timing.mark("save.orderItems");
    now.mockReturnValueOnce(1200).mockReturnValueOnce(1200);
    res.json({ ok: true });

    expect(res.headers["Server-Timing"]).toBe("auth;dur=40.0, save.orderItems;dur=900.0, handler;dur=260.0, total;dur=1200.0");
    expect(JSON.parse(info.mock.calls[0][0])).toEqual({
      type: "slow-api-request",
      operation: "production-batch",
      durationMs: 1200,
      phases: { auth: 40, "save.orderItems": 900, handler: 260, total: 1200 },
      details: { scoped: true, changedOrderItems: 1 },
    });
  });

  it("does not log a fast request", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const now = vi.spyOn(performance, "now");
    now.mockReturnValueOnce(0);
    const res = createResponse();
    const timing = createServerTiming(res, "production-batch");
    timing.annotate({ scoped: false });
    now.mockReturnValue(300);
    res.json({ ok: true });

    expect(info).not.toHaveBeenCalled();
    expect(res.headers["Server-Timing"]).toContain("total;dur=300.0");
  });
});
