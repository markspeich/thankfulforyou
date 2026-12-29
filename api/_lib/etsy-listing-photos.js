// Photos of an Etsy listing: which ones, in what order, and their alt text. Etsy changes them one request at a time.
import { normalizeImportedText } from "../../src/etsy-import.js";
import { listingError } from "./listing-store.js";

export const PHOTOS = { id: "photos", label: "Photos", kind: "photos", group: "photos" };
export const MAX_PHOTOS = 20;
export const MAX_NEW_PHOTOS = 10;
const MAX_ALT = 500;

export const hasPhotos = (changes) => changes.some((change) => change.field === PHOTOS.id);
const altText = (value) => normalizeImportedText(value).replace(/\s+/g, " ").trim();
const imageUrl = (image) => [image.url_fullxfull, image.url_570xN].find((url) => typeof url === "string" && url.startsWith("https://")) || "";
const key = (photo) => `${photo.id || photo.upload}\n${photo.alt || ""}`;
export const samePhotos = (a, b) => a.length === b.length && a.every((photo, index) => key(photo) === key(b[index]));

/** The photos in the order shoppers see them. */
export function readPhotos(images) {
  return images.filter((image) => image?.listing_image_id != null).map((image, index) => ({ image, rank: Number(image.rank) || index + 1 })).sort((a, b) => a.rank - b.rank)
    .map(({ image }) => ({ id: String(image.listing_image_id), url: imageUrl(image), alt: altText(image.alt_text) }));
}

/** `known` holds every photo that may be used: the listing's own and the ones its change log can put back. */
export function cleanPhotos(value, known, uploadFolder) {
  if (!Array.isArray(value) || value.some((photo) => !photo || typeof photo !== "object")) throw listingError(400, "Photos must be a list.");
  if (!value.length) throw listingError(422, "Keep at least one photo.");
  if (value.length > MAX_PHOTOS) throw listingError(422, `Etsy allows ${MAX_PHOTOS} photos. This has ${value.length}.`);
  const seen = new Set();
  const photos = value.map((photo, index) => {
    const alt = photo.alt == null ? "" : typeof photo.alt === "string" ? altText(photo.alt) : null;
    if (alt === null) throw listingError(400, "Alt text must be text.");
    if (alt.length > MAX_ALT) throw listingError(422, `The alt text of photo ${index + 1} is too long: ${alt.length} characters. Use at most ${MAX_ALT}.`);
    const isUpload = photo.id == null;
    const source = isUpload ? photo.upload : String(photo.id);
    const isAllowed = isUpload ? typeof source === "string" && source.startsWith(`${uploadFolder}/`) && /^[0-9a-f-]{36}\.(?:jpg|png)$/.test(source.slice(uploadFolder.length + 1)) : known.has(source);
    if (!isAllowed) throw listingError(409, `Photo ${index + 1} is not available any more. Reload the listing.`);
    if (seen.has(source)) throw listingError(400, "A photo can be used only once.");
    seen.add(source);
    return isUpload ? { upload: source, alt } : { id: source, url: known.get(source).url, alt };
  });
  if (photos.filter((photo) => photo.upload).length > MAX_NEW_PHOTOS) throw listingError(422, `Add at most ${MAX_NEW_PHOTOS} new photos in one change.`);
  return photos;
}

/** What a reviewer should know about photos that shoppers see when they pick an option. */
export function photoWarnings(links, before, after) {
  const kept = new Set(after.map((photo) => photo.id));
  const options = links.filter((link) => !kept.has(String(link.image_id)) && before.some((photo) => photo.id === String(link.image_id))).map((link) => normalizeImportedText(link.value)).filter(Boolean);
  return options.length ? [{ code: "OPTION_PHOTO", message: `A photo you remove is the one shown for ${options.map((option) => `"${option}"`).join(", ")}. Link another photo to it on Etsy afterward.` }] : [];
}

/**
 * Makes the listing's photos match `after` and returns them with the IDs Etsy gave the new ones.
 * `onProgress` is called after each request Etsy accepted, `download` reads an uploaded file.
 */
export async function sendPhotos({ client, shopId, listingId, before, after, download, onProgress }) {
  const setPhotos = async (ids) => { await client.updateListing({ shopId, listingId, values: { image_ids: ids } }); onProgress(); };
  // Every file is read first, so a missing one stops the change before Etsy gets anything.
  const files = new Map();
  for (const photo of after) if (photo.upload) files.set(photo.upload, await download(photo.upload));
  const links = await client.getVariationImages({ shopId, listingId }).catch(() => { throw listingError(502, "Etsy did not share which photo belongs to which option, so no photo was changed. Try again in a few minutes."); });
  const current = new Map(before.map((photo) => [photo.id, photo]));
  const kept = new Set(after.map((photo) => photo.id));
  const onListing = before.map((photo) => photo.id);
  const excess = onListing.length + after.filter((photo) => !current.has(photo.id)).length - MAX_PHOTOS;
  if (excess > 0) {
    // A full listing has no room for new photos until some of the removed ones are gone.
    const dropped = new Set(onListing.filter((id) => !kept.has(id)).slice(0, excess));
    onListing.splice(0, onListing.length, ...onListing.filter((id) => !dropped.has(id)));
    await setPhotos(onListing);
  }
  const replaced = new Map();
  const result = [];
  for (const photo of after) {
    const existing = current.get(photo.id);
    if (existing && existing.alt === photo.alt) { result.push(photo); continue; }
    const rank = existing ? onListing.indexOf(photo.id) + 1 : onListing.length + 1;
    const image = await client.uploadListingImage({ shopId, listingId, rank, alt: photo.alt, ...(photo.upload ? { file: files.get(photo.upload) } : { imageId: photo.id }) });
    onProgress();
    const id = String(image.listing_image_id);
    if (photo.id && photo.id !== id) replaced.set(photo.id, id);
    if (!onListing.includes(id)) onListing.push(id);
    result.push({ id, url: imageUrl(image) || photo.url || "", alt: photo.alt });
  }
  await setPhotos(result.map((photo) => photo.id));
  // Etsy may drop which photo belongs to which option while the photos change, so the links are put back.
  const ids = new Set(result.map((photo) => photo.id));
  const wanted = links.map((link) => ({ property_id: link.property_id, value_id: link.value_id, image_id: Number(replaced.get(String(link.image_id)) || link.image_id) })).filter((link) => ids.has(String(link.image_id)));
  if (wanted.length) {
    const linkKey = (link) => `${link.property_id}:${link.value_id}:${link.image_id}`;
    const now = new Set((await client.getVariationImages({ shopId, listingId })).map(linkKey));
    if (wanted.some((link) => !now.has(linkKey(link)))) await client.updateVariationImages({ shopId, listingId, links: wanted });
  }
  return result;
}
