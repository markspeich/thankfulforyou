import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import zlib from "node:zlib";

import { createSupabaseAdminClient } from "./supabase-admin.js";
import { buildWorkspaceFontFamily } from "../../src/font-identity.js";

export const FONT_STORAGE_BUCKET = "workspace-fonts";
const FONT_STORAGE_BUCKET_OPTIONS = Object.freeze({
  public: true,
  fileSizeLimit: 5 * 1024 * 1024,
  allowedMimeTypes: [
    "font/otf",
    "font/ttf",
    "font/woff",
    "font/woff2",
    "application/font-sfnt",
    "application/octet-stream",
  ],
});
const SUPPORTED_FONT_EXTENSIONS = new Set(["otf", "ttf", "woff", "woff2"]);
const CONTENT_TYPE_BY_FORMAT = {
  otf: "font/otf",
  ttf: "font/ttf",
  woff: "font/woff",
  woff2: "font/woff2",
};

export function createFontStoreError(statusCode, message) {
  return Object.assign(new Error(message), {
    statusCode,
    expose: true,
  });
}

const nameTaken = (name) => createFontStoreError(409, `Another font is already named "${name}", so nothing was changed. Fonts need different names, also when one is archived.`);
export const fontChanged = (version) => createFontStoreError(409, `This font is now on version ${version}, so nothing was changed. Check the latest version, then try again.`);

function cleanPathPart(value) {
  return String(value || "")
    .trim()
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
}

function readUploadedFontBodySync(file) {
  if (Array.isArray(file?.buffer)) {
    return Buffer.from(file.buffer);
  }
  if (Buffer.isBuffer(file?.buffer)) {
    return file.buffer;
  }
  if (file?.buffer instanceof ArrayBuffer) {
    return Buffer.from(file.buffer);
  }
  if (ArrayBuffer.isView(file?.buffer)) {
    return Buffer.from(file.buffer.buffer, file.buffer.byteOffset, file.buffer.byteLength);
  }
  return null;
}

async function readUploadedFontBody(file) {
  const body = readUploadedFontBodySync(file);
  if (body) {
    return body;
  }
  if (file?.arrayBuffer) {
    return Buffer.from(await file.arrayBuffer());
  }
  return null;
}

function decodeFontName(bytes, platformId) {
  if (platformId === 0 || platformId === 3) {
    return new TextDecoder("utf-16be").decode(bytes).replace(/\0/g, "").trim();
  }
  return new TextDecoder("latin1").decode(bytes).replace(/\0/g, "").trim();
}

function getSfntTable(fontBuffer, tableTag) {
  if (!Buffer.isBuffer(fontBuffer) || fontBuffer.length < 12) {
    return null;
  }

  const signature = fontBuffer.toString("ascii", 0, 4);
  if (signature === "wOFF") {
    const tableCount = fontBuffer.readUInt16BE(12);
    for (let index = 0; index < tableCount; index += 1) {
      const recordOffset = 44 + index * 20;
      if (recordOffset + 20 > fontBuffer.length) {
        return null;
      }
      const tag = fontBuffer.toString("ascii", recordOffset, recordOffset + 4);
      if (tag !== tableTag) {
        continue;
      }
      const offset = fontBuffer.readUInt32BE(recordOffset + 4);
      const compressedLength = fontBuffer.readUInt32BE(recordOffset + 8);
      const originalLength = fontBuffer.readUInt32BE(recordOffset + 12);
      if (offset + compressedLength > fontBuffer.length) {
        return null;
      }
      const table = fontBuffer.subarray(offset, offset + compressedLength);
      return compressedLength === originalLength ? table : zlib.inflateSync(table);
    }
    return null;
  }

  const tableCount = fontBuffer.readUInt16BE(4);
  for (let index = 0; index < tableCount; index += 1) {
    const recordOffset = 12 + index * 16;
    if (recordOffset + 16 > fontBuffer.length) {
      return null;
    }
    const tag = fontBuffer.toString("ascii", recordOffset, recordOffset + 4);
    if (tag !== tableTag) {
      continue;
    }
    const offset = fontBuffer.readUInt32BE(recordOffset + 8);
    const length = fontBuffer.readUInt32BE(recordOffset + 12);
    if (offset + length > fontBuffer.length) {
      return null;
    }
    return fontBuffer.subarray(offset, offset + length);
  }
  return null;
}

function scoreNameRecord(record) {
  let score = 0;
  if (record.nameId === 4) {
    score += 40;
  } else if (record.nameId === 16) {
    score += 35;
  } else if (record.nameId === 1) {
    score += 30;
  }
  if (record.platformId === 3) {
    score += 8;
  } else if (record.platformId === 0) {
    score += 6;
  } else if (record.platformId === 1) {
    score += 4;
  }
  if (record.languageId === 0x0409 || record.languageId === 0) {
    score += 3;
  }
  return score;
}

export function readFontDisplayName(file) {
  try {
    const fontBuffer = readUploadedFontBodySync(file);
    const nameTable = getSfntTable(fontBuffer, "name");
    if (!nameTable || nameTable.length < 6) {
      return "";
    }

    const count = nameTable.readUInt16BE(2);
    const storageOffset = nameTable.readUInt16BE(4);
    const candidates = [];
    for (let index = 0; index < count; index += 1) {
      const recordOffset = 6 + index * 12;
      if (recordOffset + 12 > nameTable.length) {
        break;
      }
      const platformId = nameTable.readUInt16BE(recordOffset);
      const languageId = nameTable.readUInt16BE(recordOffset + 4);
      const nameId = nameTable.readUInt16BE(recordOffset + 6);
      const length = nameTable.readUInt16BE(recordOffset + 8);
      const offset = nameTable.readUInt16BE(recordOffset + 10);
      if (![1, 4, 16].includes(nameId)) {
        continue;
      }
      const start = storageOffset + offset;
      const end = start + length;
      if (start < storageOffset || end > nameTable.length) {
        continue;
      }
      const text = decodeFontName(nameTable.subarray(start, end), platformId);
      if (text) {
        candidates.push({ text, nameId, platformId, languageId });
      }
    }

    candidates.sort((left, right) => scoreNameRecord(right) - scoreNameRecord(left));
    return candidates[0]?.text || "";
  } catch {
    return "";
  }
}

export function resolveUploadedFontDisplayName({ file, fallbackDisplayName = "" }) {
  const fontDisplayName = readFontDisplayName(file);
  const fileName = typeof file?.name === "string" ? file.name.replace(/\.[^.]+$/, "") : "";
  return String(fontDisplayName || fallbackDisplayName || fileName).trim();
}

export function buildFontStoragePath({ workspaceId, fontId, version, fileName }) {
  const safeFileName = cleanPathPart(basename(fileName)) || `font.${extname(fileName).replace(".", "") || "otf"}`;
  return `workspaces/${cleanPathPart(workspaceId)}/fonts/${cleanPathPart(fontId)}/v${Number(version) || 1}/${safeFileName}`;
}

export function normalizeUploadedFontFile(file) {
  const fileName = typeof file?.name === "string" ? file.name.trim() : "";
  const fileFormat = extname(fileName).replace(".", "").toLowerCase();

  if (!fileName || !SUPPORTED_FONT_EXTENSIONS.has(fileFormat)) {
    throw createFontStoreError(400, "Unsupported font file type. Upload an OTF, TTF, WOFF, or WOFF2 file.");
  }

  return {
    fileName,
    fileFormat,
    contentType: CONTENT_TYPE_BY_FORMAT[fileFormat],
    size: Number(file?.size) || 0,
  };
}

export function rejectMissingFontReplacement(font) {
  if (!font) {
    throw createFontStoreError(404, "Font not found.");
  }
}

export function normalizeFontRow(row) {
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    display_name: row.display_name,
    family_name: row.family_name,
    storage_bucket: row.storage_bucket,
    storage_path: row.storage_path,
    public_url: row.public_url,
    file_name: row.file_name,
    file_format: row.file_format,
    version: row.version,
    bridging_enabled: typeof row.bridging_enabled === "boolean" ? row.bridging_enabled : true,
    archived_at: row.archived_at ?? row.deleted_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ...(row.versions ? { versions: row.versions.map(normalizeVersionRow).sort((a, b) => b.version - a.version) } : {}),
  };
}

function normalizeVersionRow(row) {
  return {
    version: row.version,
    display_name: row.display_name ?? null,
    file_name: row.file_name,
    file_format: row.file_format,
    uploaded_by: row.uploader?.name ?? null,
    uploaded_at: row.uploaded_at,
    restored_by: row.restorer?.name ?? null,
    restored_at: row.restored_at ?? null,
  };
}

async function getPublicUrl(supabase, storagePath) {
  const { data } = supabase.storage.from(FONT_STORAGE_BUCKET).getPublicUrl(storagePath);
  return data?.publicUrl || null;
}

function isMissingBucketError(error) {
  if (!error) {
    return false;
  }
  const message = typeof error.message === "string" ? error.message : "";
  return error.statusCode === 404
    || error.status === 404
    || /bucket not found|not found/i.test(message);
}

function isExistingBucketError(error) {
  if (!error) {
    return false;
  }
  const message = typeof error.message === "string" ? error.message : "";
  return error.statusCode === 409
    || error.status === 409
    || /already exists|duplicate/i.test(message);
}

export async function ensureFontStorageBucket(supabase) {
  const { error: getBucketError } = await supabase.storage.getBucket(FONT_STORAGE_BUCKET);
  if (!getBucketError) {
    return;
  }

  if (!isMissingBucketError(getBucketError)) {
    throw getBucketError;
  }

  const { error: createBucketError } = await supabase.storage.createBucket(
    FONT_STORAGE_BUCKET,
    FONT_STORAGE_BUCKET_OPTIONS,
  );
  if (createBucketError && !isExistingBucketError(createBucketError)) {
    throw createBucketError;
  }
}

async function uploadFontObject(supabase, storagePath, file, contentType) {
  const body = await readUploadedFontBody(file);
  if (!body || !body.length) {
    throw createFontStoreError(400, "Font upload must include a non-empty file.");
  }

  await ensureFontStorageBucket(supabase);

  const { error } = await supabase.storage
    .from(FONT_STORAGE_BUCKET)
    .upload(storagePath, body, {
      contentType,
      cacheControl: "31536000",
      upsert: false,
    });

  if (error) {
    throw error;
  }
}

/** Takes back a file whose version was refused, so the same upload can be tried again. */
async function removeUnusedFontObject(supabase, storagePath) {
  const { error } = await supabase.storage.from(FONT_STORAGE_BUCKET).remove([storagePath]);
  if (error) console.error("A font file that is not used could not be removed", storagePath, error.message);
}

async function rejectTakenName(supabase, { workspaceId, fontId, displayName }) {
  const { data, error } = await supabase.from("fonts").select("id").eq("workspace_id", workspaceId).eq("display_name", displayName).neq("id", fontId).limit(1);
  if (error) throw error;
  if (data?.length) throw nameTaken(displayName);
}

const FONT_COLUMNS = "id, workspace_id, display_name, family_name, storage_bucket, storage_path, public_url, file_name, file_format, version, bridging_enabled, archived_at, deleted_at, created_at, updated_at";
const VERSION_COLUMNS = "version, display_name, file_name, file_format, uploaded_at, restored_at, uploader:todo_people!font_versions_uploaded_by_fkey(name), restorer:todo_people!font_versions_restored_by_fkey(name)";

/** Points the font at a version, only while it is still on the version it was read with. */
async function setFontVersion(supabase, { workspaceId, fontId, existing, values, personId }) {
  const { data, error } = await supabase
    .from("fonts")
    .update({ ...values, version_saved_by: personId, updated_at: new Date().toISOString() })
    .eq("workspace_id", workspaceId)
    .eq("id", fontId)
    .eq("version", existing.version)
    .select(FONT_COLUMNS)
    .maybeSingle();
  if (error?.code === "23505" && /display_name/.test(error.message)) throw nameTaken(values.display_name);
  if (error) throw error;
  if (!data) throw createFontStoreError(409, "This font changed at the same moment, so nothing was changed. Check the latest version, then try again.");
  return normalizeFontRow(data);
}

export async function listWorkspaceFonts({ workspaceId, includeArchived = false }) {
  const supabase = createSupabaseAdminClient();
  let query = supabase
    .from("fonts")
    .select(`${FONT_COLUMNS}, versions:font_versions(${VERSION_COLUMNS})`)
    .eq("workspace_id", workspaceId)
    .order("display_name", { ascending: true });

  if (!includeArchived) {
    query = query
      .is("archived_at", null)
      .is("deleted_at", null);
  }

  const { data, error } = await query;
  if (error) {
    throw error;
  }

  return (data || []).map(normalizeFontRow);
}

/** The font takes the name inside the file, unless keepName says to use displayName as it is. */
export async function createWorkspaceFont({ workspaceId, displayName, file, keepName = false, personId = null }) {
  const supabase = createSupabaseAdminClient();
  const upload = normalizeUploadedFontFile(file);
  const fontId = `font-${crypto.randomUUID()}`;
  const version = 1;
  const resolvedDisplayName = keepName ? displayName : resolveUploadedFontDisplayName({
    file,
    fallbackDisplayName: displayName || upload.fileName.replace(/\.[^.]+$/, ""),
  });
  if (!resolvedDisplayName) {
    throw createFontStoreError(400, "Font display name is required.");
  }

  await rejectTakenName(supabase, { workspaceId, fontId, displayName: resolvedDisplayName });
  const storagePath = buildFontStoragePath({
    workspaceId,
    fontId,
    version,
    fileName: upload.fileName,
  });
  await uploadFontObject(supabase, storagePath, file, upload.contentType);
  const publicUrl = await getPublicUrl(supabase, storagePath);

  const row = {
    id: fontId,
    workspace_id: workspaceId,
    display_name: resolvedDisplayName,
    family_name: buildWorkspaceFontFamily(fontId),
    storage_bucket: FONT_STORAGE_BUCKET,
    storage_path: storagePath,
    public_url: publicUrl,
    file_name: upload.fileName,
    file_format: upload.fileFormat,
    version,
    bridging_enabled: true,
    archived_at: null,
    deleted_at: null,
    version_saved_by: personId,
  };

  const { data, error } = await supabase
    .from("fonts")
    .insert(row)
    .select()
    .single();

  if (error) {
    // Only an answer from the database says that it did not save the font.
    if (error.code) await removeUnusedFontObject(supabase, storagePath);
    if (error.code === "23505" && /display_name/.test(error.message)) throw nameTaken(resolvedDisplayName);
    throw error;
  }

  return normalizeFontRow(data);
}

async function getWorkspaceFontOrThrow(supabase, { workspaceId, fontId }) {
  const { data, error } = await supabase
    .from("fonts")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", fontId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  if (!data) {
    rejectMissingFontReplacement(data);
  }
  return data;
}

/** Without a displayName the font takes the name inside the file, as the Fonts page does. */
export async function replaceWorkspaceFont({ workspaceId, fontId, file, displayName = null, existing = null, personId = null }) {
  const supabase = createSupabaseAdminClient();
  const current = existing || await getWorkspaceFontOrThrow(supabase, { workspaceId, fontId });

  const upload = normalizeUploadedFontFile(file);
  const resolvedDisplayName = displayName || resolveUploadedFontDisplayName({
    file,
    fallbackDisplayName: current.display_name,
  });
  await rejectTakenName(supabase, { workspaceId, fontId, displayName: resolvedDisplayName });

  // After going back, the version in use is not the newest one.
  const { data: newest, error } = await supabase.from("font_versions").select("version").eq("font_id", fontId).order("version", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  const version = Math.max(Number(current.version || 1), newest?.version || 0) + 1;
  // Its own folder, so a file left by an upload that failed is never in the way.
  const folder = crypto.randomUUID().slice(0, 8);
  const storagePath = buildFontStoragePath({ workspaceId, fontId, version, fileName: upload.fileName }).replace(/([^/]+)$/, `${folder}/$1`);
  await uploadFontObject(supabase, storagePath, file, upload.contentType);

  try {
    return await setFontVersion(supabase, {
      workspaceId,
      fontId,
      existing: current,
      personId,
      values: {
        display_name: resolvedDisplayName,
        family_name: buildWorkspaceFontFamily(fontId),
        storage_bucket: FONT_STORAGE_BUCKET,
        storage_path: storagePath,
        public_url: await getPublicUrl(supabase, storagePath),
        file_name: upload.fileName,
        file_format: upload.fileFormat,
        version,
      },
    });
  } catch (error) {
    // Only an answer from the database says that it did not save the version.
    if (error?.expose || error?.code) await removeUnusedFontObject(supabase, storagePath);
    throw error;
  }
}

/** Every font name that customers picked on an imported order, as the order says it. */
export async function listCustomerFontNames({ workspaceId }) {
  const supabase = createSupabaseAdminClient();
  const names = new Set();
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("order_items")
      .select("selections:source_json->customerFontSelections")
      .eq("workspace_id", workspaceId)
      .not("source_json->customerFontSelections", "is", null)
      .order("id")
      .range(from, from + pageSize - 1);
    if (error) throw error;
    for (const { selections } of data) {
      for (const selection of Array.isArray(selections) ? selections : []) if (typeof selection?.name === "string") names.add(selection.name);
    }
    if (data.length < pageSize) return [...names];
  }
}

export async function getWorkspaceFont({ workspaceId, fontId }) {
  return getWorkspaceFontOrThrow(createSupabaseAdminClient(), { workspaceId, fontId });
}

export async function getWorkspaceFontVersion({ workspaceId, fontId, version }) {
  const { data, error } = await createSupabaseAdminClient().from("font_versions").select("*").eq("workspace_id", workspaceId).eq("font_id", fontId).eq("version", version).maybeSingle();
  if (error) throw error;
  if (!data) throw createFontStoreError(404, `This font has no saved version ${version}.`);
  return data;
}

/** The bytes of a fonts or font_versions row. The three first fonts come with the app itself. */
export async function readFontFile(row) {
  if (row.storage_path.startsWith("public/fonts/")) {
    return readFile(new URL(`../../public/fonts/${basename(row.storage_path)}`, import.meta.url));
  }
  const { data, error } = await createSupabaseAdminClient().storage.from(row.storage_bucket).download(row.storage_path);
  if (error) throw error;
  return Buffer.from(await data.arrayBuffer());
}

/** Uses an earlier version again. Every version stays, so this can be undone the same way. */
export async function useWorkspaceFontVersion({ workspaceId, fontId, existing, version, displayName = null, personId = null }) {
  const supabase = createSupabaseAdminClient();
  const target = await getWorkspaceFontVersion({ workspaceId, fontId, version });
  if (displayName) await rejectTakenName(supabase, { workspaceId, fontId, displayName });
  return setFontVersion(supabase, {
    workspaceId,
    fontId,
    existing,
    personId,
    values: {
      ...(displayName ? { display_name: displayName } : {}),
      storage_bucket: target.storage_bucket,
      storage_path: target.storage_path,
      public_url: target.public_url || await getPublicUrl(supabase, target.storage_path),
      file_name: target.file_name,
      file_format: target.file_format,
      version: target.version,
    },
  });
}

export async function updateWorkspaceFontSettings({ workspaceId, fontId, displayName, bridgingEnabled }) {
  const supabase = createSupabaseAdminClient();
  await getWorkspaceFontOrThrow(supabase, { workspaceId, fontId });

  const trimmedDisplayName = typeof displayName === "string" ? displayName.trim() : "";
  const updates = {
    bridging_enabled: Boolean(bridgingEnabled),
    updated_at: new Date().toISOString(),
  };
  if (trimmedDisplayName) {
    updates.display_name = trimmedDisplayName;
  }

  const { data, error } = await supabase
    .from("fonts")
    .update(updates)
    .eq("workspace_id", workspaceId)
    .eq("id", fontId)
    .select()
    .single();

  if (error) {
    throw error;
  }

  return normalizeFontRow(data);
}

export async function archiveWorkspaceFont({ workspaceId, fontId }) {
  const supabase = createSupabaseAdminClient();
  await getWorkspaceFontOrThrow(supabase, { workspaceId, fontId });
  const archivedAt = new Date().toISOString();

  const { data, error } = await supabase
    .from("fonts")
    .update({
      archived_at: archivedAt,
      deleted_at: archivedAt,
      updated_at: archivedAt,
    })
    .eq("workspace_id", workspaceId)
    .eq("id", fontId)
    .select()
    .single();

  if (error) {
    throw error;
  }

  return normalizeFontRow(data);
}

export async function restoreWorkspaceFont({ workspaceId, fontId }) {
  const supabase = createSupabaseAdminClient();
  await getWorkspaceFontOrThrow(supabase, { workspaceId, fontId });
  const { data, error } = await supabase
    .from("fonts")
    .update({
      archived_at: null,
      deleted_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("workspace_id", workspaceId)
    .eq("id", fontId)
    .select()
    .single();
  if (error) {
    throw error;
  }
  return normalizeFontRow(data);
}
