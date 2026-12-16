import { describe, expect, it, vi } from "vitest";
import {
  AMAZON_PREVIEW_BUCKET,
  getAmazonCustomizationPreviewUrl,
  saveAmazonCustomizationPreview,
} from "../../api/_lib/amazon-customization-preview-store.js";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";

function fakeSupabase({ files = [], uploadError = null } = {}) {
  const bucket = {
    upload: vi.fn(async () => ({ error: uploadError })),
    remove: vi.fn(async () => ({ error: null })),
    list: vi.fn(async () => ({ data: files, error: null })),
    createSignedUrl: vi.fn(async (path) => ({ data: { signedUrl: `https://signed.example/${path}` }, error: null })),
  };
  return { bucket, supabase: { storage: { from: vi.fn(() => bucket) } } };
}

describe("Amazon customization preview store", () => {
  it("saves the preview under the workspace with a storage-safe name", async () => {
    const { bucket, supabase } = fakeSupabase();
    const bytes = Buffer.from([0xff, 0xd8, 0xff]);
    const path = await saveAmazonCustomizationPreview({
      workspaceId: WORKSPACE,
      orderItemId: "amazon-order-item:166136048232641",
      preview: { bytes, contentType: "image/jpeg" },
      supabase,
    });
    expect(supabase.storage.from).toHaveBeenCalledWith(AMAZON_PREVIEW_BUCKET);
    expect(path).toBe(`${WORKSPACE}/amazon-order-item_166136048232641.jpg`);
    expect(bucket.upload).toHaveBeenCalledWith(path, bytes, expect.objectContaining({ contentType: "image/jpeg", upsert: true }));
    expect(bucket.remove).toHaveBeenCalledWith([`${WORKSPACE}/amazon-order-item_166136048232641.png`]);
  });

  it("ignores previews of an unsupported type", async () => {
    const { bucket, supabase } = fakeSupabase();
    await expect(saveAmazonCustomizationPreview({
      workspaceId: WORKSPACE, orderItemId: "amazon-order-item:1", preview: { bytes: Buffer.from("<svg/>"), contentType: "image/svg+xml" }, supabase,
    })).resolves.toBeNull();
    expect(bucket.upload).not.toHaveBeenCalled();
  });

  it("throws when the upload fails so the importer can log it", async () => {
    const { supabase } = fakeSupabase({ uploadError: new Error("nope") });
    await expect(saveAmazonCustomizationPreview({
      workspaceId: WORKSPACE, orderItemId: "amazon-order-item:1", preview: { bytes: Buffer.from([1]), contentType: "image/png" }, supabase,
    })).rejects.toThrow("nope");
  });

  it("signs the saved preview, or returns null when there is none", async () => {
    const saved = fakeSupabase({ files: [{ name: "amazon-order-item_1.png" }] });
    await expect(getAmazonCustomizationPreviewUrl({ workspaceId: WORKSPACE, orderItemId: "amazon-order-item:1", supabase: saved.supabase }))
      .resolves.toBe(`https://signed.example/${WORKSPACE}/amazon-order-item_1.png`);
    const missing = fakeSupabase({ files: [{ name: "amazon-order-item_12.jpg" }] });
    await expect(getAmazonCustomizationPreviewUrl({ workspaceId: WORKSPACE, orderItemId: "amazon-order-item:1", supabase: missing.supabase }))
      .resolves.toBeNull();
    expect(missing.bucket.createSignedUrl).not.toHaveBeenCalled();
  });

  it("rejects order ids that could escape the workspace folder", async () => {
    const { supabase } = fakeSupabase();
    await expect(getAmazonCustomizationPreviewUrl({ workspaceId: WORKSPACE, orderItemId: "../other/x", supabase }))
      .rejects.toMatchObject({ statusCode: 400 });
  });
});
