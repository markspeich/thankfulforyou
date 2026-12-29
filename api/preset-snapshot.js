import { deletePreset, deleteSizeGuide, loadPresetSnapshot, savePresetSnapshot } from "./_lib/preset-store.js";
import { resolveProductionBatchAuth } from "./_lib/production-batch-auth.js";

function readJsonBody(req) {
  if (req.body == null) {
    return {};
  }

  if (typeof req.body === "string") {
    return JSON.parse(req.body);
  }

  return req.body;
}

function isValidPresetSnapshot(snapshot) {
  return Boolean(
    snapshot
    && typeof snapshot === "object"
    && Number.isInteger(snapshot.version)
    && typeof snapshot.defaultPresetId === "string"
    && snapshot.defaultPresetId.trim()
    && Array.isArray(snapshot.presets),
  );
}

export default async function handler(req, res) {
  try {
    const { workspaceId } = await resolveProductionBatchAuth(req);

    if (req.method === "GET") {
      const record = await loadPresetSnapshot(workspaceId);

      if (!record) {
        res.status(404).json({ error: "Preset snapshot not found." });
        return;
      }

      res.status(200).json(record);
      return;
    }

    if (req.method === "PUT") {
      const { snapshot } = readJsonBody(req);

      if (!isValidPresetSnapshot(snapshot)) {
        res.status(400).json({ error: "snapshot.version, snapshot.defaultPresetId, and snapshot.presets are required." });
        return;
      }

      const record = await savePresetSnapshot(workspaceId, snapshot);
      res.status(200).json(record);
      return;
    }

    if (req.method === "DELETE") {
      const presetId = typeof req.query?.presetId === "string" ? req.query.presetId.trim() : "";
      if (presetId) {
        await deletePreset(workspaceId, presetId);
        res.status(200).json({ deletedPresetId: presetId });
        return;
      }

      const sizeGuideId = typeof req.query?.sizeGuideId === "string" ? req.query.sizeGuideId.trim() : "";
      if (!sizeGuideId) {
        res.status(400).json({ error: "presetId or sizeGuideId is required." });
        return;
      }

      await deleteSizeGuide(workspaceId, sizeGuideId);
      res.status(200).json({ deletedSizeGuideId: sizeGuideId });
      return;
    }

    res.setHeader("Allow", "GET, PUT, DELETE");
    res.status(405).json({ error: "Method not allowed." });
  } catch (error) {
    if (error?.statusCode && error?.expose) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }

    // Supabase errors are plain objects, not Error instances.
    console.error("Preset snapshot request failed", { method: req.method, code: error?.code, message: error?.message });
    res.status(500).json({
      error: error?.message || "Unexpected preset snapshot error.",
    });
  }
}
