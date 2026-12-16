import { describe, expect, it, vi } from "vitest";
import {
  createShipStationV1Client,
  readShipStationV1Config,
  ShipStationV1Error,
  triggerShipStationStoreRefresh,
} from "../../api/_lib/shipstation-v1-client.js";

function jsonResponse(payload, { status = 200, headers = {} } = {}) {
  const normalized = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => normalized.get(String(name).toLowerCase()) ?? null,
    },
    async json() {
      return payload;
    },
  };
}

describe("ShipStation v1 store refresh client", () => {
  it("validates configuration and parses optional comma-separated store IDs", () => {
    expect(() => readShipStationV1Config({})).toThrow(ShipStationV1Error);
    expect(() => readShipStationV1Config({
      SHIPSTATION_V1_API_KEY: "k",
      SHIPSTATION_V1_API_SECRET: "s",
      SHIPSTATION_V1_STORE_IDS: "abc",
    })).toThrow(ShipStationV1Error);

    expect(readShipStationV1Config({
      SHIPSTATION_V1_API_KEY: " my-key ",
      SHIPSTATION_V1_API_SECRET: " my-secret ",
      SHIPSTATION_V1_STORE_IDS: "101, 202, 101",
    })).toEqual({
      apiKey: "my-key",
      apiSecret: "my-secret",
      storeIds: ["101", "202"],
    });
  });

  it("sends Basic Auth, triggers store refresh, and retries 429 rate limits", async () => {
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return jsonResponse({}, { status: 429, headers: { "X-Rate-Limit-Reset": "1" } });
      }
      return jsonResponse({ success: "true", message: "Refresh initiated" });
    });
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client = createShipStationV1Client({
      apiKey: "v1key",
      apiSecret: "v1secret",
      fetchImpl,
      sleep,
    });

    const result = await client.refreshStore({ storeId: "12345" });
    expect(result).toEqual({ success: true, message: "Refresh initiated" });
    expect(sleep).toHaveBeenCalledWith(1000, undefined);
    expect(calls[0].url).toBe("https://ssapi.shipstation.com/stores/refreshstore?storeId=12345");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.Authorization).toBe(
      `Basic ${Buffer.from("v1key:v1secret", "utf8").toString("base64")}`,
    );
  });

  it("triggers all-store refresh, lists active stores, and polls until refresh settles", async () => {
    let time = 1_000;
    const now = () => time;
    let pollCount = 0;

    const client = {
      refreshStore: vi.fn().mockResolvedValue({ success: true, message: "Refresh initiated" }),
      listActiveStores: vi.fn().mockResolvedValue([
        { storeId: "10", storeName: "Etsy", active: true },
        { storeId: "20", storeName: "Amazon", active: true },
      ]),
      getRefreshStatus: vi.fn(async ({ storeId }) => {
        pollCount += 1;
        if (storeId === "10") return { storeId: "10", refreshStatus: "Completed" };
        if (pollCount <= 2) return { storeId: "20", refreshStatus: "InProgress" };
        return { storeId: "20", refreshStatus: "Completed" };
      }),
      wait: vi.fn(async (ms) => { time += ms; }),
    };

    const handle = await triggerShipStationStoreRefresh({
      env: {},
      client,
      now,
      pollIntervalMs: 5_000,
      maxWaitMs: 30_000,
    });

    expect(client.refreshStore).toHaveBeenCalledWith({ signal: undefined });
    expect(handle.storeIds).toEqual(["10", "20"]);

    const settled = await handle.waitForSettlement();
    expect(settled).toEqual({
      status: "completed",
      refreshedAllStores: true,
      storeStatuses: [
        { storeId: "10", refreshStatus: "Completed" },
        { storeId: "20", refreshStatus: "Completed" },
      ],
      waitedMs: 5_000,
    });
    expect(client.wait).toHaveBeenCalledWith(5_000, undefined);
  });

  it("caps settlement polling cleanly when a store remains in progress", async () => {
    let time = 0;
    const client = {
      refreshStore: vi.fn().mockResolvedValue({ success: true, message: "ok" }),
      listActiveStores: vi.fn(),
      getRefreshStatus: vi.fn().mockResolvedValue({ storeId: "55", refreshStatus: "Pending" }),
      wait: vi.fn(async (ms) => { time += ms; }),
    };

    const handle = await triggerShipStationStoreRefresh({
      env: { SHIPSTATION_V1_STORE_IDS: "55" },
      client,
      now: () => time,
      pollIntervalMs: 5_000,
      maxWaitMs: 10_000,
    });
    const settled = await handle.waitForSettlement();

    expect(client.refreshStore).toHaveBeenCalledWith({ storeId: "55", signal: undefined });
    expect(client.listActiveStores).not.toHaveBeenCalled();
    expect(settled).toEqual({
      status: "completed",
      refreshedAllStores: false,
      storeStatuses: [{ storeId: "55", refreshStatus: "Pending" }],
      timedOut: true,
      waitedMs: 10_000,
    });
  });
});
