import { readFile } from "node:fs/promises";
import opentype from "opentype.js";
import { describe, expect, it, vi } from "vitest";

import { createFontAuth, handleFontAgentRequest } from "../../api/_lib/font-agent.js";
import { findMissingCharacters, hasFontSignature, listCharacters, readFont } from "../../api/_lib/font-file-check.js";
import { findFontNameCollision } from "../../api/_lib/font-names.js";
import { describeFontVersions } from "../../src/fonts.js";
import { presetUsesFont } from "../../src/preset-fonts.js";

/** A small real font. Letters in `empty` are in it, but have no shape. */
function makeFont(letters, empty = "") {
  const shape = () => { const path = new opentype.Path(); path.moveTo(0, 0); path.lineTo(300, 0); path.lineTo(150, 600); path.close(); return path; };
  const glyphs = [new opentype.Glyph({ name: ".notdef", unicode: 0, advanceWidth: 400, path: shape() })];
  for (const letter of letters + empty) glyphs.push(new opentype.Glyph({ name: `u${letter.codePointAt(0)}`, unicode: letter.codePointAt(0), advanceWidth: 400, path: empty.includes(letter) ? new opentype.Path() : shape() }));
  return Buffer.from(new opentype.Font({ familyName: "Test", styleName: "Regular", unitsPerEm: 1000, ascender: 800, descender: -200, glyphs }).toArrayBuffer());
}
const upload = (bytes, name = "New.otf") => ({ name, dataBase64: bytes.toString("base64") });

function setup(current = makeFont("AB")) {
  const row = { id: "f1", display_name: "Quincy Laser v3", version: 3, file_name: "Quincy v3.otf", storage_path: "x" };
  const store = {
    getWorkspaceFont: vi.fn(async () => row),
    getWorkspaceFontVersion: vi.fn(async ({ version }) => ({ ...row, version, file_name: "Quincy v2.otf" })),
    readFontFile: vi.fn(async () => current),
    replaceWorkspaceFont: vi.fn(async ({ displayName }) => ({ ...row, version: 4, display_name: displayName })),
    useWorkspaceFontVersion: vi.fn(async ({ version }) => ({ ...row, version })),
    listWorkspaceFonts: vi.fn(async () => [{ ...row, archived_at: null, versions: [{ version: 3, display_name: "Quincy Laser v3", uploaded_by: "Assistant" }] }]),
    createWorkspaceFont: vi.fn(async ({ displayName }) => ({ id: "f9", display_name: displayName, version: 1 })),
    listWorkspaceFontAliases: vi.fn(async () => [{ aliasName: "Lola", fontId: "f1" }]),
    listCustomerFontNames: vi.fn(async () => ["Super Boy"]),
    loadPresetSnapshot: vi.fn(async () => ({ snapshot: { presets: [{ id: "p1", name: "Names", lineRules: [{ settings: { fontId: "f1" } }] }, { id: "p2", name: "Other", lineDefaults: { fontId: "f2" } }] } })),
  };
  const call = async (method, { query = {}, body } = {}) => {
    const res = { statusCode: 200, headers: {}, chunks: [], status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, setHeader(name, value) { this.headers[name] = value; }, write(chunk) { this.chunks.push(chunk); }, end() { return this; } };
    await handleFontAgentRequest({ method, query, body }, res, { workspaceId: "w1", agentId: "assistant" }, store);
    return res;
  };
  return { store, call, post: (body) => call("POST", { body }) };
}

describe("font access for a Claude", () => {
  it("needs a valid key with the permission, and leaves people to the usual sign-in", async () => {
    const req = (token) => ({ headers: { authorization: `Bearer ${token}` } });
    const auth = (found) => createFontAuth({ find: async () => found, resolveAuth: async () => ({ userId: "u1", workspaceId: "w1" }) });
    await expect(auth(null)(req("tfy_todo_x"))).rejects.toMatchObject({ statusCode: 401 });
    await expect(auth({ agentId: "a", workspaceId: "w1", canManage: false })(req("tfy_todo_x"))).rejects.toMatchObject({ statusCode: 403 });
    expect(await auth({ agentId: "a", workspaceId: "w1", canManage: true })(req("tfy_todo_x"))).toEqual({ agentId: "a", workspaceId: "w1", userId: null });
    expect(await auth(null)(req("person"))).toEqual({ userId: "u1", workspaceId: "w1" });
  });
  it("lists fonts with their presets and versions", async () => {
    const { body } = await setup().call("GET");
    expect(body.fonts).toEqual([expect.objectContaining({ id: "f1", name: "Quincy Laser v3", version: 3, archived: false, presets: [{ id: "p1", name: "Names" }], versions: [expect.objectContaining({ version: 3, uploadedBy: "Assistant" })] })]);
  });
  it("downloads the current file and an earlier one", async () => {
    const { store, call } = setup();
    const current = await call("GET", { query: { fontId: "f1", content: "current" } });
    expect(Buffer.concat(current.chunks).equals(makeFont("AB"))).toBe(true);
    expect(current.headers["Content-Disposition"]).toContain("Quincy%20v3.otf");
    expect((await call("GET", { query: { fontId: "f1", content: "2" } })).headers["Content-Disposition"]).toContain("v2.otf");
    expect(store.getWorkspaceFontVersion).toHaveBeenCalledWith({ workspaceId: "w1", fontId: "f1", version: 2 });
    expect((await call("GET", { query: { fontId: "f1", content: "2x" } })).statusCode).toBe(400);
  });
  it("uploads a version and keeps the name unless one is sent", async () => {
    const { store, post } = setup();
    const body = { action: "uploadVersion", fontId: "f1", replacesVersion: 3, file: upload(makeFont("ABC")) };
    expect((await post(body)).body.font).toMatchObject({ version: 4, name: "Quincy Laser v3" });
    expect(store.replaceWorkspaceFont.mock.calls[0][0]).toMatchObject({ displayName: "Quincy Laser v3", personId: "assistant", existing: { version: 3 } });
    expect((await post({ ...body, displayName: " Quincy Laser v4 " })).body.font.name).toBe("Quincy Laser v4");
  });
  it("refuses an upload that is out of date, broken, of another type, or missing letters", async () => {
    const { store, post } = setup();
    const good = { action: "uploadVersion", fontId: "f1", replacesVersion: 3, file: upload(makeFont("AB")) };
    const status = async (change) => (await post({ ...good, ...change })).statusCode;
    expect(await status({ replacesVersion: 2 })).toBe(409);
    expect(await status({ replacesVersion: undefined })).toBe(400);
    expect(await status({ displayName: " " })).toBe(400);
    expect(await status({ file: upload(Buffer.from("not a font at all")) })).toBe(400);
    expect(await status({ file: upload(makeFont("AB").subarray(0, 300)) })).toBe(400);
    expect(await status({ file: upload(makeFont("AB"), "New.woff") })).toBe(400);
    expect(await status({ file: { name: "New.otf", dataBase64: "@@@@" } })).toBe(400);
    expect(await status({ file: upload(Buffer.alloc(3 * 1024 * 1024 + 1)) })).toBe(413);
    const missing = await post({ ...good, file: upload(makeFont("A", "B")) });
    expect(missing).toMatchObject({ statusCode: 422, body: { error: expect.stringContaining("version 3 has: B.") } });
    expect(store.replaceWorkspaceFont).not.toHaveBeenCalled();
  });
  it("adds a font under the name that was sent, without colliding with a known name", async () => {
    const { store, post } = setup();
    const basic = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const body = { action: "addFont", displayName: "Daisy Laser", file: upload(makeFont(basic)) };
    expect((await post(body)).body.font).toMatchObject({ id: "f9", name: "Daisy Laser", version: 1 });
    expect(store.createWorkspaceFont.mock.calls[0][0]).toMatchObject({ displayName: "Daisy Laser", keepName: true, personId: "assistant" });
    store.createWorkspaceFont.mockClear();
    for (const displayName of ["quincy  laser V3", "Lola", "Super Boy Laser"]) expect((await post({ ...body, displayName })).statusCode).toBe(409);
    expect((await post({ ...body, displayName: undefined })).statusCode).toBe(400);
    expect((await post({ ...body, fontId: "f1" })).statusCode).toBe(400);
    expect(await post({ ...body, file: upload(makeFont(basic.slice(1))) })).toMatchObject({ statusCode: 422, body: { error: expect.stringContaining("no shape for: A.") } });
    expect(store.createWorkspaceFont).not.toHaveBeenCalled();
  });
  it("checks the name when a version renames the font", async () => {
    const { store, post } = setup();
    expect((await post({ action: "uploadVersion", fontId: "f1", replacesVersion: 3, displayName: "Super Boy", file: upload(makeFont("AB")) })).statusCode).toBe(409);
    expect((await post({ action: "goBack", fontId: "f1", replacesVersion: 3, version: 2, displayName: "Super Boy" })).statusCode).toBe(409);
    expect([store.replaceWorkspaceFont, store.useWorkspaceFontVersion].flatMap((save) => save.mock.calls)).toEqual([]);
  });
  it("goes back to an earlier version, but not to the one in use", async () => {
    const { store, post } = setup();
    const body = { action: "goBack", fontId: "f1", replacesVersion: 3, version: 2 };
    expect((await post(body)).body.font).toMatchObject({ version: 2 });
    expect(store.useWorkspaceFontVersion.mock.calls[0][0]).toMatchObject({ version: 2, displayName: null, personId: "assistant" });
    expect((await post({ ...body, version: 3 })).statusCode).toBe(400);
    expect((await post({ ...body, replacesVersion: 1 })).statusCode).toBe(409);
  });
  it("refuses everything else", async () => {
    const { call, post } = setup();
    for (const action of ["archive", "delete", "constructor", undefined]) expect((await post({ action, fontId: "f1" })).statusCode).toBe(400);
    for (const method of ["PUT", "PATCH", "DELETE"]) expect((await call(method, { query: { fontId: "f1" }, body: { lifecycle: "archive" } })).statusCode).toBe(405);
  });
  it("does not show a database error", async () => {
    const { store, call } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.listWorkspaceFonts.mockRejectedValue(new Error("secret detail"));
    const { statusCode, body } = await call("GET");
    expect([statusCode, JSON.stringify(body).includes("secret")]).toEqual([500, false]);
  });
});

describe("font names", () => {
  const known = { fonts: [{ id: "f1", display_name: "Quincy Laser" }, { id: "f2", display_name: "Old One", archived_at: "2026-01-01" }], aliases: [{ aliasName: "Lola", fontId: "f2" }], customerNames: ["Quincy", "Super Boy"] };
  const check = (displayName, fontId = null) => findFontNameCollision({ ...known, displayName, fontId });
  it.each([["Quincy", "Quincy Laser"], ["QUINCY - Laser", "Quincy Laser"], ["old one", "Old One"], ["Lola", "Old One"], ["super boy laser", "Super Boy"]])("blocks %s", (name, blocker) => {
    expect(check(name)).toContain(blocker);
  });
  it("allows a free name, and a font to keep the names that are already its own", () => {
    expect(check("Daisy Laser")).toBeNull();
    expect(check("Quincy", "f1")).toBeNull();
    expect(check("Quincy Laser v4", "f1")).toBeNull();
    expect(check("Lola", "f2")).toBeNull();
    expect(check("Super Boy", "f1")).toContain("Super Boy");
  });
});

describe("font file checks", () => {
  it.each(["Candlepin-Laser.otf", "SkywalkLaserRegular.otf", "Somekind.ttf"])("reads %s", async (name) => {
    const bytes = await readFile(new URL(`../../public/fonts/${name}`, import.meta.url));
    const font = readFont(bytes);
    expect(hasFontSignature(bytes, name.slice(-3))).toBe(true);
    expect(findMissingCharacters(font, font)).toEqual([]);
    expect(findMissingCharacters(font, readFont(makeFont("A")))).toContain("B");
  });
  it("shortens a long list of characters", () => {
    expect(listCharacters([..."x".repeat(32)])).toMatch(/ and 2 more$/);
  });
});

describe("the Fonts page", () => {
  it("describes versions with who uploaded them and who brought one back", () => {
    const versions = [
      { version: 4, display_name: "Quincy v4", uploaded_by: "Assistant", uploaded_at: "2026-12-31T18:00:00Z" },
      { version: 3, display_name: null, file_name: "Quincy-v3.otf", uploaded_by: null, uploaded_at: "2026-11-01T18:00:00Z", restored_by: "Mark", restored_at: "2027-01-02T18:00:00Z" },
    ];
    expect(describeFontVersions({ version: 3, versions })).toEqual([
      { version: 4, isCurrent: false, name: "Quincy v4", detail: "Uploaded by Assistant, Dec 31, 2026" },
      { version: 3, isCurrent: true, name: "Quincy-v3.otf", detail: "Uploaded by unknown, Nov 1, 2026 · Brought back by Mark, Jan 2, 2027" },
    ]);
  });
  it("finds a font in a preset's defaults, rules and listings", () => {
    expect(presetUsesFont({ lineDefaults: { fontId: "f1" } }, "f1")).toBe(true);
    expect(presetUsesFont({ listingAssignments: [{ lineOverrides: [{ settings: { fontId: "f1" } }] }] }, "f1")).toBe(true);
    expect(presetUsesFont({ lineRules: [{ settings: { fontId: "f2" } }] }, "f1")).toBe(false);
  });
});
