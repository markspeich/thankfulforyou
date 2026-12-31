// Talks to the small helper program that runs beside LightBurn on the operator's
// computer (tools/lightburn_helper). Pages can't call LightBurn's own API.
export const LIGHTBURN_HELPER_URL = "http://localhost:47613";
export const LIGHTBURN_HELPER_DOWNLOAD_URL = "/public/downloads/LightBurn-Helper-Setup.exe";

// Long enough for the LightBurn approval pop-up (30 s) plus a large import (45 s).
const SEND_TIMEOUT_MS = 100000;

// mode "add" imports into the open project. "replace" opens the file as the project,
// which a .lbrn2 file with pages needs; LightBurn asks about unsaved changes first.
// Errors carry `notReceived` when it is certain that LightBurn did not open the file.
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
    // A missing helper and a browser that blocks device access look the same from here.
    throw Object.assign(
      new Error("The app couldn't reach the LightBurn Helper on this computer. Open LightBurn Helper from the Start menu, and if your browser asks to let this site access apps on this device, choose Allow. Then try again."),
      { helperMissing: true, notReceived: true },
    );
  }

  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw Object.assign(
      new Error(result?.error || "The LightBurn Helper refused the designs. Quit it from its icon by the clock, open it again, then retry."),
      { notReceived: true },
    );
  }
  // "sent" means LightBurn took the file but did not report the import result in time.
  return { confirmed: result?.status === "imported" };
}
