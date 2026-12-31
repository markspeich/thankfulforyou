import { databaseErrorLogArgs } from "./database-error-log.js";
import { findMissingBasicCharacters, findMissingCharacters, hasFontSignature, listCharacters, readFont } from "./font-file-check.js";
import { listWorkspaceFontAliases } from "./font-alias-store.js";
import { findFontNameCollision } from "./font-names.js";
import * as fontStore from "./font-store.js";
import { loadPresetSnapshot } from "./preset-store.js";
import { readBearerToken, resolveProductionBatchAuth } from "./production-batch-auth.js";
import { sendDownload } from "./send-download.js";
import { createSupabaseAdminClient } from "./supabase-admin.js";
import { hashTodoKey, MAX_INLINE_BYTES, TODO_KEY_PREFIX } from "./todo-service.js";
import { presetUsesFont } from "../../src/preset-fonts.js";

// What a Claude project can do with fonts: read them, add one, upload a new version of
// one, and go back to an earlier version. Archiving and settings stay with people.

const fail = fontStore.createFontStoreError;
const MAX_NAME = 100;

async function findAgent({ keyHash }) {
  const { data, error } = await createSupabaseAdminClient().from("todo_people").select("id, workspace_id, can_manage_fonts").eq("key_hash", keyHash).eq("kind", "claude").maybeSingle();
  if (error) throw error;
  return data && { agentId: data.id, workspaceId: data.workspace_id, canManage: data.can_manage_fonts };
}

/** People sign in as usual. A Claude uses its To-Do key, once it has access to the fonts. */
export function createFontAuth({ find = findAgent, resolveAuth = resolveProductionBatchAuth } = {}) {
  return async (req) => {
    const token = readBearerToken(req);
    if (!token?.startsWith(TODO_KEY_PREFIX)) return resolveAuth(req);
    const agent = await find({ keyHash: hashTodoKey(token) });
    if (!agent) throw fail(401, "This key is not valid.");
    if (!agent.canManage) throw fail(403, "This key has no access to fonts.");
    return { workspaceId: agent.workspaceId, userId: null, agentId: agent.agentId };
  };
}

const toVersion = (row) => ({ version: row.version, name: row.display_name, fileName: row.file_name, uploadedBy: row.uploaded_by, uploadedAt: row.uploaded_at, restoredBy: row.restored_by, restoredAt: row.restored_at });

async function listFonts(store, { workspaceId }) {
  const [fonts, presets] = await Promise.all([store.listWorkspaceFonts({ workspaceId, includeArchived: true }), store.loadPresetSnapshot(workspaceId)]);
  return fonts.map((font) => ({
    id: font.id, name: font.display_name, version: font.version, fileName: font.file_name, archived: Boolean(font.archived_at), updatedAt: font.updated_at,
    presets: (presets?.snapshot.presets || []).filter((preset) => presetUsesFont(preset, font.id)).map(({ id, name }) => ({ id, name })),
    versions: (font.versions || []).map(toVersion),
  }));
}

function readVersion(value, label) {
  const version = typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(version) || version < 1) throw fail(400, `${label} must be a version number.`);
  return version;
}
function readFontId(value) {
  if (typeof value !== "string" || !value.trim()) throw fail(400, "fontId is required.");
  return value.trim();
}
function readName(value) {
  if (value == null) return null;
  if (typeof value !== "string" || !value.trim()) throw fail(400, "displayName cannot be empty. Leave it out to keep the font's name.");
  if (value.trim().length > MAX_NAME) throw fail(400, `displayName is too long. Use at most ${MAX_NAME} characters.`);
  return value.trim();
}
function readFile(file) {
  const name = typeof file?.name === "string" ? file.name.trim() : "";
  const format = name.toLowerCase().match(/\.(ttf|otf)$/)?.[1];
  if (!format) throw fail(400, "file.name must end in .ttf or .otf.");
  const data = typeof file.dataBase64 === "string" ? file.dataBase64.replace(/\s/g, "") : "";
  if (!data || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw fail(400, "file.dataBase64 must be the file as base64.");
  const buffer = Buffer.from(data, "base64");
  if (buffer.length > MAX_INLINE_BYTES) throw fail(413, "This font file is too large. Use at most 3 MB.");
  const font = hasFontSignature(buffer, format) ? readFont(buffer) : null;
  if (!font) throw fail(400, `This is not a font file that the app can read, so nothing was changed. Check that it is a complete .${format} file.`);
  return { font, file: { name, size: buffer.length, buffer } };
}

/** The font, when it is still on the version that the caller says it replaces. */
async function readCurrent(store, { workspaceId, fontId, replacesVersion }) {
  const expected = readVersion(replacesVersion, "replacesVersion");
  const existing = await store.getWorkspaceFont({ workspaceId, fontId: readFontId(fontId) });
  if (existing.version !== expected) throw fontStore.fontChanged(existing.version);
  return existing;
}

/** Refuses a name that belongs to another font, or that customers pick and that would then use this font. */
async function rejectCollidingName(store, { workspaceId, fontId = null, displayName }) {
  const [fonts, aliases, customerNames] = await Promise.all([
    store.listWorkspaceFonts({ workspaceId, includeArchived: true }), store.listWorkspaceFontAliases({ workspaceId }), store.listCustomerFontNames({ workspaceId }),
  ]);
  const problem = findFontNameCollision({ displayName, fontId, fonts, aliases, customerNames });
  if (problem) throw fail(409, `${problem} Nothing was changed. Use another name.`);
}

const ACTIONS = {
  async addFont(store, { workspaceId, agentId }, body) {
    if (body.fontId != null) throw fail(400, "A new font has no fontId yet. To replace a font, use uploadVersion.");
    const displayName = readName(body.displayName);
    if (!displayName) throw fail(400, "displayName is required for a new font.");
    const { font, file } = readFile(body.file);
    const missing = findMissingBasicCharacters(font);
    if (missing.length) throw fail(422, `This font has no shape for: ${listCharacters(missing)}. A new font needs A to Z, a to z and 0 to 9. Nothing was changed.`);
    await rejectCollidingName(store, { workspaceId, displayName });
    return store.createWorkspaceFont({ workspaceId, displayName, keepName: true, file, personId: agentId });
  },
  async uploadVersion(store, { workspaceId, agentId }, body) {
    const displayName = readName(body.displayName);
    const { font, file } = readFile(body.file);
    const existing = await readCurrent(store, { ...body, workspaceId });
    const current = readFont(await store.readFontFile(existing));
    if (!current) throw fail(409, "The app can't read the current version, so it can't check the new one for missing letters. Nothing was changed. A person can upload it on the Fonts page.");
    const missing = findMissingCharacters(current, font);
    if (missing.length) throw fail(422, `The new file has no shape for characters that version ${existing.version} has: ${listCharacters(missing)}. Nothing was changed.`);
    if (displayName && displayName !== existing.display_name) await rejectCollidingName(store, { workspaceId, fontId: existing.id, displayName });
    return store.replaceWorkspaceFont({ workspaceId, fontId: existing.id, file, displayName: displayName || existing.display_name, existing, personId: agentId });
  },
  async goBack(store, { workspaceId, agentId }, body) {
    const displayName = readName(body.displayName);
    const version = readVersion(body.version, "version");
    const existing = await readCurrent(store, { ...body, workspaceId });
    if (version === existing.version) throw fail(400, `This font already uses version ${version}.`);
    if (displayName && displayName !== existing.display_name) await rejectCollidingName(store, { workspaceId, fontId: existing.id, displayName });
    return store.useWorkspaceFontVersion({ workspaceId, fontId: existing.id, existing, version, displayName, personId: agentId });
  },
};

function readBody(req) {
  let body = req.body ?? {};
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw fail(400, "Invalid request body.");
  return body;
}

export async function handleFontAgentRequest(req, res, auth, store = { ...fontStore, listWorkspaceFontAliases, loadPresetSnapshot }) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const { fontId, content } = req.query || {};
      if (content == null) return res.status(200).json({ fonts: await listFonts(store, auth) });
      const { workspaceId } = auth;
      const id = readFontId(fontId);
      const row = content === "current"
        ? await store.getWorkspaceFont({ workspaceId, fontId: id })
        : await store.getWorkspaceFontVersion({ workspaceId, fontId: id, version: readVersion(content, "content") });
      return sendDownload(res, { name: row.file_name, bytes: await store.readFontFile(row) });
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "This key can only read fonts, add one, upload a new version, and go back to an earlier one." });
    }
    const { action, ...body } = readBody(req);
    if (!Object.hasOwn(ACTIONS, action)) throw fail(400, "Use the action addFont, uploadVersion or goBack. This key can't archive or delete fonts, or change their settings.");
    const saved = await ACTIONS[action](store, auth, body);
    return res.status(200).json({ font: { id: saved.id, name: saved.display_name, version: saved.version, fileName: saved.file_name, updatedAt: saved.updated_at } });
  } catch (error) {
    if (error?.statusCode && error?.expose) return res.status(error.statusCode).json({ error: error.message });
    console.error("Font API error", error?.name || "Error", ...databaseErrorLogArgs(error));
    return res.status(500).json({ error: "Unable to manage fonts right now. Read the font list to see whether anything changed, then try again." });
  }
}
