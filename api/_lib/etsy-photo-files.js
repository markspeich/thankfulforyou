// New photos wait in the private listing bucket between the edit form and Confirm.
import { randomUUID } from "node:crypto";
import { LISTING_ASSET_BUCKET, validateRasterBytes } from "./listing-assets.js";
import { listingError } from "./listing-store.js";
import { createSupabaseAdminClient } from "./supabase-admin.js";

const TYPES = { "image/jpeg": "jpg", "image/png": "png" };
const MAX_BYTES = 10 * 1024 * 1024;

export const etsyPhotoFolder = ({ workspaceId, listingId }) => `workspaces/${String(workspaceId).replace(/[^a-z0-9-]/gi, "")}/etsy-photos/${String(listingId).replace(/\D/g, "")}`;

export function createEtsyPhotoFiles({ supabase = createSupabaseAdminClient() } = {}) {
  const bucket = () => supabase.storage.from(LISTING_ASSET_BUCKET);
  return {
    /** A one-time upload link, as a path on the storage service, so the browser can use its own address for it. */
    async start({ workspaceId, listingId, type, size }) {
      if (!TYPES[type]) throw listingError(422, "Add JPEG or PNG photos.");
      if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES) throw listingError(422, "A photo can be at most 10 MB.");
      const path = `${etsyPhotoFolder({ workspaceId, listingId })}/${randomUUID()}.${TYPES[type]}`;
      const { data, error } = await bucket().createSignedUploadUrl(path);
      if (error) throw error;
      return { path, upload: `/object/upload/sign/${LISTING_ASSET_BUCKET}/${path}?token=${encodeURIComponent(data.token)}` };
    },
    async read(path) {
      const { data, error } = await bucket().download(path);
      if (error || !data) throw listingError(409, "A new photo is not available any more. Discard this change and add the photo again.");
      const mimeType = path.endsWith(".png") ? "image/png" : "image/jpeg";
      try { return validateRasterBytes({ bytes: Buffer.from(await data.arrayBuffer()), mimeType, maxBytes: MAX_BYTES }); } catch { throw listingError(422, "A new photo is not a readable JPEG or PNG. Save it again as a JPEG, then add it."); }
    },
    async link(path) {
      const { data } = await bucket().createSignedUrl(path, 3600);
      return data?.signedUrl || "";
    },
    async remove(paths) { if (paths.length) await bucket().remove(paths); },
  };
}
