import { createSupabaseAdminClient } from "./supabase-admin.js";

/**
 * The picture Amazon showed the customer for an Amazon Custom order, saved
 * from the customization archive during import. The bucket is private: the
 * browser only ever gets a short-lived signed URL.
 */
export const AMAZON_PREVIEW_BUCKET = "amazon-customization-previews";
const SIGNED_URL_SECONDS = 60 * 60;
const STORED_EXTENSIONS = ["jpg", "png"];
const CONTENT_TYPES = Object.freeze({ "image/jpeg": "jpg", "image/png": "png" });

function pathPart(value, name) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(text) || text.includes("..")) {
    throw Object.assign(new Error(`${name} is invalid.`), { statusCode: 400, expose: true });
  }
  return text;
}

/** Storage-safe file stem: order item ids look like `amazon-order-item:123`. */
function fileStem(orderItemId) {
  return pathPart(orderItemId, "orderItemId").replace(/:/g, "_");
}

export function amazonPreviewPath({ workspaceId, orderItemId, extension }) {
  return `${pathPart(workspaceId, "workspaceId")}/${fileStem(orderItemId)}.${extension}`;
}

export async function saveAmazonCustomizationPreview({
  workspaceId,
  orderItemId,
  preview,
  supabase = createSupabaseAdminClient(),
}) {
  const extension = CONTENT_TYPES[preview?.contentType];
  if (!extension || !Buffer.isBuffer(preview?.bytes) || !preview.bytes.length) return null;
  const bucket = supabase.storage.from(AMAZON_PREVIEW_BUCKET);
  const path = amazonPreviewPath({ workspaceId, orderItemId, extension });
  const { error } = await bucket.upload(path, preview.bytes, {
    contentType: preview.contentType,
    cacheControl: "3600",
    upsert: true,
  });
  if (error) throw error;
  // A re-import may change the picture's format; drop the other one.
  const stale = STORED_EXTENSIONS.filter((candidate) => candidate !== extension)
    .map((candidate) => amazonPreviewPath({ workspaceId, orderItemId, extension: candidate }));
  try { await bucket.remove(stale); } catch { /* A leftover file is harmless. */ }
  return path;
}

/** Signed URL for an order item's saved preview, or null when it has none. */
export async function getAmazonCustomizationPreviewUrl({
  workspaceId,
  orderItemId,
  supabase = createSupabaseAdminClient(),
}) {
  const folder = pathPart(workspaceId, "workspaceId");
  const id = fileStem(orderItemId);
  const bucket = supabase.storage.from(AMAZON_PREVIEW_BUCKET);
  const { data: files, error } = await bucket.list(folder, { search: id, limit: 10 });
  if (error) throw error;
  const names = new Set((files || []).map((file) => file?.name));
  const extension = STORED_EXTENSIONS.find((candidate) => names.has(`${id}.${candidate}`));
  if (!extension) return null;
  const { data, error: signError } = await bucket.createSignedUrl(`${folder}/${id}.${extension}`, SIGNED_URL_SECONDS);
  if (signError) throw signError;
  return data?.signedUrl || null;
}
