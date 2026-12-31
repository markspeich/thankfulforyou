import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { LIGHTBURN_HELPER_DOWNLOAD_URL, LIGHTBURN_HELPER_URL, sendFileToLightBurn } from "../../src/lightburn-helper.js";

const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const send = (fetchImpl) => sendFileToLightBurn({ content: "<svg/>", filename: "batch.svg", fetchImpl });

describe("sendFileToLightBurn", () => {
  it("posts the file to the local helper and reports a confirmed import", async () => {
    const fetchImpl = vi.fn(async () => reply(200, { status: "imported" }));
    await expect(send(fetchImpl)).resolves.toEqual({ confirmed: true });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${LIGHTBURN_HELPER_URL}/send`);
    expect(options).toMatchObject({ method: "POST", body: "<svg/>", headers: { "X-Filename": "batch.svg", "X-Mode": "add" } });
  });

  it("can open a project file in place of the current project", async () => {
    const fetchImpl = vi.fn(async () => reply(200, { status: "imported" }));
    await sendFileToLightBurn({ content: "x", filename: "batch.lbrn2", mode: "replace", fetchImpl });
    expect(fetchImpl.mock.calls[0][1].headers["X-Mode"]).toBe("replace");
  });

  it("does not claim an import that LightBurn has not confirmed", async () => {
    await expect(send(async () => reply(200, { status: "sent" }))).resolves.toEqual({ confirmed: false });
  });

  it("shows the helper's own explanation", async () => {
    await expect(send(async () => reply(503, { error: "Open LightBurn." }))).rejects.toMatchObject({ message: "Open LightBurn.", notReceived: true });
  });

  it("explains a missing helper and a timeout differently", async () => {
    await expect(send(async () => { throw new TypeError("Failed to fetch"); })).rejects.toMatchObject({ helperMissing: true, notReceived: true });
    await expect(send(async () => { throw new DOMException("late", "TimeoutError"); })).rejects.toSatisfy((error) => /before you send them again/.test(error.message) && !error.notReceived);
  });

  it("offers an installer that ships with the app", () => {
    expect(existsSync(new URL(`../..${LIGHTBURN_HELPER_DOWNLOAD_URL}`, import.meta.url))).toBe(true);
  });
});
