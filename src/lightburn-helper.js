// Talks to the small helper program that runs beside LightBurn on the operator's
// computer (tools/lightburn_helper). Pages can't call LightBurn's own API.
export const LIGHTBURN_HELPER_URL = "http://localhost:47613";

// Long enough for the LightBurn approval pop-up (30 s) plus a large import (45 s).
const SEND_TIMEOUT_MS = 100000;

// mode "add" imports into the open project. "replace" opens the file as the project,
// which a .lbrn2 file with pages needs; LightBurn asks about unsaved changes first.
export async function sendFileToLightBurn({ content, filename, mode = "add", fetchImpl = fetch }) {
  let response;
  try {
    response = await fetchImpl(`${LIGHTBURN_HELPER_URL}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-Filename": filename, "X-Mode": mode },
      body: content,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    if (error?.name === "TimeoutError") {
      throw new Error("LightBurn took too long to answer. Check whether the designs appeared in LightBurn before you send them again.");
    }
    throw new Error("The app couldn't reach the LightBurn helper on this computer. Start the helper, and if your browser asks to let this site access apps on this device, choose Allow. Then try again.");
  }

  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(result?.error || "The LightBurn helper refused the designs. Restart the helper, then try again.");
  }
  // "sent" means LightBurn took the file but did not report the import result in time.
  return { confirmed: result?.status === "imported" };
}
