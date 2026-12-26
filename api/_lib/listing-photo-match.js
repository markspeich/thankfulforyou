// Tells which of a draft's photos an Amazon listing shows. Amazon gives photos links of its own and saves them
// again, so they can't be compared by link or byte for byte. Their content is compared instead.

const SIZE = 128;
// Average difference per color value, from 0 to 255. Copies that Amazon might make measured up to 6, different photos 29 and more.
const SAME = 10;
const DIFFERENT = 20;
const VISIBLE_STEP = 12;
const MIN_VISIBLE_VALUES = 12;

const AMAZON_IMAGE_HOST = /(^|\.)(media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com)$/;
const MAX_BYTES = 12 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

/** A small version of a photo to compare with. sharp is loaded only when needed, because few requests use it. */
export async function readPhotoPrint(bytes) {
  const { default: sharp } = await import("sharp");
  // fastShrinkOnLoad shrinks WebP and JPEG in different ways, which makes copies of a detailed photo look different.
  const { data } = await sharp(bytes).rotate().flatten({ background: "#ffffff" }).toColourspace("srgb")
    .resize(SIZE, SIZE, { fit: "fill", fastShrinkOnLoad: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return data;
}

function difference(a, b) {
  let sum = 0;
  for (let index = 0; index < a.length; index += 1) sum += (a[index] - b[index]) ** 2;
  return Math.sqrt(sum / a.length);
}

// Two edits of one photo can differ in a few letters only, so just the places where they differ are looked at.
function isCloser(shown, photo, other) {
  let visible = 0; let own = 0; let others = 0;
  for (let index = 0; index < shown.length; index += 1) {
    if (Math.abs(photo[index] - other[index]) < VISIBLE_STEP) continue;
    visible += 1;
    own += (shown[index] - photo[index]) ** 2;
    others += (shown[index] - other[index]) ** 2;
  }
  return visible >= MIN_VISIBLE_VALUES && own * 2 < others;
}

/**
 * Whether one photo on Amazon is the draft photo `id`: "yes", "no", or "unclear".
 * `photos` are the draft's photos as { id, print, wasSent }. `sentId` is the photo the app last sent to this position.
 */
export function comparePhoto({ shown, photos, id, sentId = null }) {
  if (!shown) return "unclear";
  const measured = photos.map((photo) => ({ ...photo, distance: difference(shown, photo.print) }));
  const same = measured.filter((photo) => photo.distance <= SAME);
  if (!same.length) return measured.find((photo) => photo.id === id).distance < DIFFERENT ? "unclear" : "no";
  let best = same.filter((photo) => !same.some((other) => other !== photo && isCloser(shown, other.print, photo.print)));
  if (!best.some((photo) => photo.id === id)) return best.length ? "no" : "unclear";
  // Photos that look alike: what the app sent there decides.
  if (best.length > 1 && best.some((photo) => photo.id === sentId)) best = best.filter((photo) => photo.id === sentId);
  if (best.length > 1 && best.some((photo) => photo.wasSent)) best = best.filter((photo) => photo.wasSent);
  if (!best.some((photo) => photo.id === id)) return "no";
  return best.length === 1 ? "yes" : "unclear";
}

/** Downloads a photo Amazon shows. Throws an error whose message says in a few words why it can't be read. */
export async function fetchAmazonPhoto(value, { fetchImpl = fetch } = {}) {
  let url;
  try { url = new URL(value); } catch { throw new Error("no usable link"); }
  if (url.protocol !== "https:" || url.port || url.username || !AMAZON_IMAGE_HOST.test(url.hostname)) throw new Error("unexpected link");
  let response; let bytes;
  try {
    response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "image/jpeg,image/png,image/*" } });
    if (response.ok && !(Number(response.headers.get("content-length")) > MAX_BYTES)) bytes = Buffer.from(await response.arrayBuffer());
    else await response.body?.cancel();
  } catch (error) { throw new Error(error?.name === "TimeoutError" ? "no answer in time" : "download failed", { cause: error }); }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!bytes || bytes.length > MAX_BYTES) throw new Error("file too large");
  if (!bytes.length) throw new Error("empty file");
  return bytes;
}
