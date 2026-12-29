const PRESET_SNAPSHOT_URL = "/api/preset-snapshot";

// When the saved presets never loaded, the app shows the bundled ones. Saving those
// would overwrite the workspace's presets, so saves are refused until a load works.
let remoteSnapshotLoad = "pending";

function buildHeaders(accessToken, headers = {}) {
  return {
    ...headers,
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
}

async function readError(response, fallback) {
  const payload = await response.json().catch(() => ({}));
  return Object.assign(new Error(payload.error || fallback), { status: response.status });
}

export async function fetchRemotePresetSnapshot({ accessToken = null } = {}) {
  try {
    const response = await fetch(PRESET_SNAPSHOT_URL, {
      cache: "no-store",
      headers: buildHeaders(accessToken, { Accept: "application/json" }),
    });

    if (!response.ok && response.status !== 404) {
      throw await readError(response, "Unable to load the saved preset snapshot.");
    }

    const payload = response.status === 404 ? null : await response.json();
    remoteSnapshotLoad = "loaded";
    return payload?.snapshot ?? null;
  } catch (error) {
    if (remoteSnapshotLoad !== "loaded") {
      remoteSnapshotLoad = "failed";
    }
    throw error;
  }
}

function assertRemoteSnapshotLoaded(action) {
  if (remoteSnapshotLoad === "failed") {
    throw new Error(`Your saved presets and size guides did not load, so nothing was ${action}. Refresh the app and try again.`);
  }
}

export async function savePresetSnapshot(snapshot, { accessToken = null } = {}) {
  assertRemoteSnapshotLoaded("saved");

  const response = await fetch(PRESET_SNAPSHOT_URL, {
    method: "PUT",
    headers: buildHeaders(accessToken, { "Content-Type": "application/json" }),
    body: JSON.stringify({ snapshot }),
  });

  if (!response.ok) {
    throw await readError(response, "Unable to save preset snapshot.");
  }

  return response.json();
}

async function deleteFromSnapshot(param, id, accessToken, fallback) {
  assertRemoteSnapshotLoaded("deleted");

  const response = await fetch(`${PRESET_SNAPSHOT_URL}?${param}=${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: buildHeaders(accessToken, { Accept: "application/json" }),
  });

  if (!response.ok) {
    throw await readError(response, fallback);
  }
}

export function deleteSizeGuide(sizeGuideId, { accessToken = null } = {}) {
  return deleteFromSnapshot("sizeGuideId", sizeGuideId, accessToken, "Unable to delete size guide.");
}

export function deletePreset(presetId, { accessToken = null } = {}) {
  return deleteFromSnapshot("presetId", presetId, accessToken, "Unable to delete preset.");
}
