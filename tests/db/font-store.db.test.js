import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import {
  archiveWorkspaceFont,
  listWorkspaceFonts,
  replaceWorkspaceFont,
  restoreWorkspaceFont,
  updateWorkspaceFontSettings,
} from "../../api/_lib/font-store.js";
import { createFontAuth, handleFontAgentRequest } from "../../api/_lib/font-agent.js";
import { hashTodoKey } from "../../api/_lib/todo-service.js";
import { createSupabaseAdminClient } from "../../api/_lib/supabase-admin.js";
import { loadEnvFile } from "../../tools/env_file.mjs";

const PRIMARY_WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

beforeAll(() => {
  loadEnvFile();

  const supabaseUrl = process.env.SUPABASE_URL || "";
  const allowRemote = process.env.TFY_ALLOW_REMOTE_DB_TESTS === "1";
  if (!allowRemote && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(supabaseUrl)) {
    throw new Error(`Refusing to run DB tests against non-local SUPABASE_URL: ${supabaseUrl || "<missing>"}.`);
  }
});

describe("font lifecycle database integration", () => {
  it("keeps a font family stable when its display name changes", async () => {
    const supabase = createSupabaseAdminClient();
    const { data: original, error: originalError } = await supabase
      .from("fonts")
      .select("display_name, family_name")
      .eq("id", "somekind")
      .single();
    expect(originalError).toBeNull();

    try {
      const renamed = await updateWorkspaceFontSettings({
        workspaceId: PRIMARY_WORKSPACE_ID,
        fontId: "somekind",
        displayName: "Somekind Renamed",
        bridgingEnabled: true,
      });
      expect(renamed.family_name).toBe(original.family_name);
    } finally {
      await updateWorkspaceFontSettings({
        workspaceId: PRIMARY_WORKSPACE_ID,
        fontId: "somekind",
        displayName: original?.display_name || "Somekind",
        bridgingEnabled: true,
      });
    }
  });

  it("enforces a distinct browser family for every workspace font", async () => {
    const suffix = randomUUID().slice(0, 8);
    const commonFamily = `WorkspaceFont_collision_${suffix}`;
    const supabase = createSupabaseAdminClient();
    const baseRow = {
      workspace_id: PRIMARY_WORKSPACE_ID,
      family_name: commonFamily,
      storage_bucket: "workspace-fonts",
      storage_path: `public/fonts/collision-${suffix}.otf`,
      public_url: `public/fonts/collision-${suffix}.otf`,
      file_name: `collision-${suffix}.otf`,
      file_format: "otf",
      version: 1,
      is_builtin: false,
    };
    const firstId = `font-collision-${suffix}-one`;
    const secondId = `font-collision-${suffix}-two`;

    const { error: firstError } = await supabase.from("fonts").insert({
      ...baseRow,
      id: firstId,
      display_name: `Collision One ${suffix}`,
    });
    expect(firstError).toBeNull();

    try {
      const { error: secondError } = await supabase.from("fonts").insert({
        ...baseRow,
        id: secondId,
        display_name: `Collision Two ${suffix}`,
      });
      expect(secondError).toMatchObject({ code: "23505" });
    } finally {
      await supabase.from("fonts").delete().eq("id", firstId);
    }
  });

  it("seeds ordinary stable font rows and dual-writes archive and restore state", async () => {
    const supabase = createSupabaseAdminClient();
    const { data: seededRows, error: seedError } = await supabase
      .from("fonts")
      .select("id, family_name, is_builtin, archived_at, deleted_at")
      .in("id", ["candlepin", "skywalk", "somekind"])
      .order("id");

    expect(seedError).toBeNull();
    expect(seededRows).toEqual([
      { id: "candlepin", family_name: "WorkspaceFont_63616e646c6570696e", is_builtin: false, archived_at: null, deleted_at: null },
      { id: "skywalk", family_name: "WorkspaceFont_736b7977616c6b", is_builtin: false, archived_at: null, deleted_at: null },
      { id: "somekind", family_name: "WorkspaceFont_736f6d656b696e64", is_builtin: false, archived_at: null, deleted_at: null },
    ]);

    await archiveWorkspaceFont({ workspaceId: PRIMARY_WORKSPACE_ID, fontId: "candlepin" });
    const { data: archivedRow, error: archivedError } = await supabase
      .from("fonts")
      .select("archived_at, deleted_at")
      .eq("id", "candlepin")
      .single();
    expect(archivedError).toBeNull();
    expect(archivedRow.archived_at).toBeTruthy();
    expect(archivedRow.deleted_at).toBe(archivedRow.archived_at);
    expect((await listWorkspaceFonts({ workspaceId: PRIMARY_WORKSPACE_ID })).map((font) => font.id))
      .not.toContain("candlepin");
    expect((await listWorkspaceFonts({ workspaceId: PRIMARY_WORKSPACE_ID, includeArchived: true })).map((font) => font.id))
      .toContain("candlepin");

    await restoreWorkspaceFont({ workspaceId: PRIMARY_WORKSPACE_ID, fontId: "candlepin" });
    const { data: restoredRow, error: restoredError } = await supabase
      .from("fonts")
      .select("archived_at, deleted_at")
      .eq("id", "candlepin")
      .single();
    expect(restoredError).toBeNull();
    expect(restoredRow).toEqual({ archived_at: null, deleted_at: null });
  });

  it("keeps an archived font archived when loading a new version", async () => {
    const suffix = randomUUID().slice(0, 8);
    const fontId = `font-lifecycle-${suffix}`;
    const archivedAt = "2026-08-05T20:00:00.000Z";
    const supabase = createSupabaseAdminClient();
    const { error: insertError } = await supabase.from("fonts").insert({
      id: fontId,
      workspace_id: PRIMARY_WORKSPACE_ID,
      display_name: `Lifecycle ${suffix}`,
      family_name: `Lifecycle_${suffix}`,
      storage_bucket: "workspace-fonts",
      storage_path: `public/fonts/lifecycle-${suffix}.otf`,
      public_url: `public/fonts/lifecycle-${suffix}.otf`,
      file_name: `lifecycle-${suffix}.otf`,
      file_format: "otf",
      version: 1,
      is_builtin: false,
      archived_at: archivedAt,
      deleted_at: archivedAt,
    });
    expect(insertError).toBeNull();

    try {
      const buffer = await readFile(new URL("../../public/fonts/Candlepin-Laser.otf", import.meta.url));
      const replaced = await replaceWorkspaceFont({
        workspaceId: PRIMARY_WORKSPACE_ID,
        fontId,
        file: {
          name: "Lifecycle Replacement.otf",
          type: "font/otf",
          size: buffer.length,
          buffer,
        },
      });

      expect(replaced).toMatchObject({
        id: fontId,
        version: 2,
      });
      expect(new Date(replaced.archived_at).getTime()).toBe(new Date(archivedAt).getTime());
      const { data: replacedRow, error: replacedError } = await supabase
        .from("fonts")
        .select("version, storage_path, archived_at, deleted_at")
        .eq("id", fontId)
        .single();
      expect(replacedError).toBeNull();
      expect(replacedRow.version).toBe(2);
      expect(new Date(replacedRow.archived_at).getTime()).toBe(new Date(archivedAt).getTime());
      expect(new Date(replacedRow.deleted_at).getTime()).toBe(new Date(archivedAt).getTime());
      expect(replacedRow.storage_path).toContain(`/fonts/${fontId}/v2/`);
    } finally {
      await supabase.from("fonts").delete().eq("id", fontId);
    }
  });

  it("lets a Claude with the permission upload a version, go back, and upload again", async () => {
    const suffix = randomUUID().slice(0, 8);
    const supabase = createSupabaseAdminClient();
    const must = ({ data, error }) => { if (error) throw error; return data; };
    const key = `tfy_todo_${randomUUID()}`;
    const fontId = `font-agent-${suffix}`;
    const name = `Agent ${suffix}`;
    const agent = must(await supabase.from("todo_people").insert({ workspace_id: PRIMARY_WORKSPACE_ID, name: `Helper ${suffix}`, kind: "claude", key_hash: hashTodoKey(key) }).select("id").single());
    const call = async (method, { query = {}, body } = {}) => {
      const req = { method, query, body, headers: { authorization: `Bearer ${key}` } };
      const res = { statusCode: 200, chunks: [], setHeader() {}, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, write(chunk) { this.chunks.push(chunk); }, end() { return this; } };
      await handleFontAgentRequest(req, res, await createFontAuth()(req));
      return res;
    };
    const listed = async () => (await call("GET")).body.fonts.find((font) => font.id === fontId);
    const files = async () => (await Promise.all([2, 3].map(async (version) => must(await supabase.storage.from("workspace-fonts").list(`workspaces/${PRIMARY_WORKSPACE_ID}/fonts/${fontId}/v${version}`))))).map((found) => found.length);

    try {
      await expect(call("GET")).rejects.toMatchObject({ statusCode: 403 });
      must(await supabase.from("todo_people").update({ can_manage_fonts: true }).eq("id", agent.id).select("id"));
      expect((await supabase.from("todo_people").insert({ workspace_id: PRIMARY_WORKSPACE_ID, name: "Person", can_manage_fonts: true })).error.code).toBe("23514");
      must(await supabase.from("fonts").insert({ id: fontId, workspace_id: PRIMARY_WORKSPACE_ID, display_name: name, family_name: `Agent_${suffix}`, storage_path: "public/fonts/Candlepin-Laser.otf", public_url: "public/fonts/Candlepin-Laser.otf", file_name: "Candlepin-Laser.otf", file_format: "otf" }).select("id"));

      const original = await readFile(new URL("../../public/fonts/Candlepin-Laser.otf", import.meta.url));
      const file = { name: "Agent v2.otf", dataBase64: original.toString("base64") };
      const upload = (values) => call("POST", { body: { action: "uploadVersion", fontId, file, ...values } });

      expect((await upload({ replacesVersion: 1, displayName: "Somekind" })).statusCode).toBe(409);
      expect((await upload({ replacesVersion: 1 })).body.font).toMatchObject({ version: 2, name });
      expect((await upload({ replacesVersion: 1 })).statusCode).toBe(409);

      expect((await call("POST", { body: { action: "goBack", fontId, replacesVersion: 2, version: 1 } })).body.font).toMatchObject({ version: 1 });
      const font = await listed();
      expect(font.versions).toEqual([
        expect.objectContaining({ version: 2, name, uploadedBy: `Helper ${suffix}`, restoredAt: null }),
        expect.objectContaining({ version: 1, uploadedBy: null, restoredBy: `Helper ${suffix}`, restoredAt: expect.any(String) }),
      ]);
      const row = must(await supabase.from("fonts").select("public_url").eq("id", fontId).single());
      expect(row.public_url).toBe("public/fonts/Candlepin-Laser.otf");

      // Numbers are never used twice, and only saved versions leave a file.
      expect((await upload({ replacesVersion: 1, displayName: `${name} v3` })).body.font).toMatchObject({ version: 3, name: `${name} v3` });
      expect(await files()).toEqual([1, 1]);
      for (const content of ["current", "2", "1"]) expect(Buffer.concat((await call("GET", { query: { fontId, content } })).chunks).equals(original)).toBe(true);

      // A save based on an old read must not win, also when both pass the first check.
      const stale = { id: fontId, version: 1, display_name: name };
      await expect(replaceWorkspaceFont({ workspaceId: PRIMARY_WORKSPACE_ID, fontId, existing: stale, displayName: name, file: { name: "Late.otf", buffer: original } })).rejects.toMatchObject({ statusCode: 409 });
      expect((await listed()).version).toBe(3);
      expect(must(await supabase.storage.from("workspace-fonts").list(`workspaces/${PRIMARY_WORKSPACE_ID}/fonts/${fontId}/v4`))).toEqual([]);

      // A new font, unless its name is one that customers pick on an order.
      must(await supabase.from("order_items").insert({ id: `order-${suffix}`, workspace_id: PRIMARY_WORKSPACE_ID, source_json: { customerFontSelections: [{ lineIndex: 0, name: `Picked ${suffix}` }] } }).select("id"));
      const add = (displayName) => call("POST", { body: { action: "addFont", displayName, file } });
      expect(await add(`picked ${suffix} Laser`)).toMatchObject({ statusCode: 409, body: { error: expect.stringContaining(`Picked ${suffix}`) } });
      const added = (await add(`Fresh ${suffix}`)).body.font;
      expect(added).toMatchObject({ version: 1, name: `Fresh ${suffix}` });
      expect((await call("GET")).body.fonts.find((entry) => entry.id === added.id).versions).toEqual([expect.objectContaining({ version: 1, uploadedBy: `Helper ${suffix}` })]);
      expect((await add(`Fresh ${suffix}`)).statusCode).toBe(409);
    } finally {
      await supabase.from("order_items").delete().eq("id", `order-${suffix}`);
      await supabase.from("fonts").delete().eq("display_name", `Fresh ${suffix}`);
      await supabase.from("fonts").delete().eq("id", fontId);
      await supabase.from("todo_people").delete().eq("id", agent.id);
    }
  });
});
