// The parts of an Etsy listing the app can change, and the rules Etsy documents for them.
// Etsy has no check-only request, so what can be known beforehand is checked here.
import { normalizeImportedText } from "../../src/etsy-import.js";
import { cleanPrice, isPriceField, readPriceFields } from "./etsy-listing-prices.js";
import { OPTIONS, buildOptionsChange, readOptions, refuseMixedOptions, sameOptions } from "./etsy-listing-options.js";
import { PHOTOS, cleanPhotos, readPhotos, samePhotos } from "./etsy-listing-photos.js";
import { listingError } from "./listing-store.js";

const TITLE = { id: "title", label: "Title", kind: "text", maxLength: 140 };
const DESCRIPTION = { id: "description", label: "Description", kind: "longText", maxLength: 50_000 };
const TAGS = { id: "tags", label: "Tags", kind: "list", maxItems: 13, maxItemLength: 20 };
const FIELDS = new Map([TITLE, DESCRIPTION, TAGS].map((field) => [field.id, field]));

// Line endings and spaces at the end of a line can come back differently from Etsy.
const plain = (value) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();
const tagKey = (tags) => [...tags].map((tag) => tag.toLowerCase()).sort().join("\n");
// The order of tags has no meaning on Etsy.
export const sameValue = (a, b, kind = null) => (kind === OPTIONS.kind ? sameOptions(a, b) : kind === PHOTOS.kind ? samePhotos(a, b) : Array.isArray(a) && Array.isArray(b) ? tagKey(a) === tagKey(b) : a === b);

function currentValue(listing, field) {
  if (field === TAGS) return (Array.isArray(listing.tags) ? listing.tags : []).map((tag) => normalizeImportedText(tag)).filter(Boolean);
  return plain(normalizeImportedText(listing[field.id]));
}
/**
 * `inventory` adds the listing's prices and options, `images` on the listing its photos, and `links` on it which photo
 * belongs to which choice. They are read apart, so they can be missing.
 */
export function readEditableFields(listing, inventory = null) {
  const photos = Array.isArray(listing.images) ? readPhotos(listing.images) : null;
  return [...[...FIELDS.values()].map((field) => ({ maxLength: null, maxItems: null, ...field, value: currentValue(listing, field) })), ...(inventory ? readPriceFields(inventory).fields : []), ...(photos ? [{ maxLength: null, maxItems: null, ...PHOTOS, value: photos }] : []),
    ...(inventory ? [{ maxLength: null, maxItems: null, ...OPTIONS, value: readOptions(inventory, listing.links ?? null, photos || []) }] : [])];
}
const findField = (listing, inventory, id) => readEditableFields(listing, inventory).find((field) => field.id === id) || null;

const characters = (value, allowed) => [...new Set([...value].filter((character) => !allowed.test(character)))];
function refuseCharacters(label, value, allowed) {
  const wrong = characters(value, allowed);
  if (wrong.length) throw listingError(422, `${label}: Etsy does not allow ${wrong.slice(0, 5).join(" ")} here.`);
}
function cleanText(field, value) {
  if (typeof value !== "string") throw listingError(400, `${field.label} must be text.`);
  const cleaned = field === TITLE ? value.replace(/\s+/g, " ").trim() : plain(value);
  if (!cleaned) throw listingError(422, `${field.label} can't be empty.`);
  if (cleaned.length > field.maxLength) throw listingError(422, `${field.label} is too long: ${cleaned.length.toLocaleString("en-US")} characters. Use at most ${field.maxLength.toLocaleString("en-US")}.`);
  if (field === TITLE) {
    refuseCharacters(field.label, cleaned, /[\p{L}\p{M}\p{Nd}\p{P}\p{Sm}\p{Zs}™©®]/u);
    const repeated = ["%", ":", "&", "+"].find((sign) => cleaned.split(sign).length > 2);
    if (repeated) throw listingError(422, `Title: Etsy allows ${repeated} only once.`);
  }
  return cleaned;
}
function cleanTags(value) {
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== "string")) throw listingError(400, "Tags must be a list of words.");
  const tags = new Map();
  for (const entry of value) {
    const tag = entry.replace(/\s+/g, " ").trim();
    if (!tag) continue;
    if (tag.length > TAGS.maxItemLength) throw listingError(422, `The tag "${tag.slice(0, 60)}" is too long. A tag can have at most ${TAGS.maxItemLength} characters.`);
    refuseCharacters(`The tag "${tag}"`, tag, /[\p{L}\p{M}\p{Nd}\p{Zs}\-'™©®]/u);
    if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  if (!tags.size) throw listingError(422, "Keep at least one tag.");
  if (tags.size > TAGS.maxItems) throw listingError(422, `Etsy allows ${TAGS.maxItems} tags. This has ${tags.size}.`);
  return [...tags.values()];
}

/** The submitted values that differ from what Etsy has, each with its old and new value. */
export function buildChanges(listing, submitted, inventory = null, { knownPhotos = new Map(), uploadFolder = "", undo = null } = {}) {
  if (!submitted || typeof submitted !== "object" || Array.isArray(submitted)) throw listingError(400, "Choose what to change.");
  refuseMixedOptions(Object.keys(submitted));
  return Object.entries(submitted).flatMap(([id, value]) => {
    const field = findField(listing, inventory, id);
    if (!field) throw isPriceField(id) ? listingError(409, "That option is not on this listing any more, or its price can't be changed here. Reload the listing.") : listingError(400, "That part of the listing can't be changed here.");
    if (id === OPTIONS.id) return buildOptionsChange({ inventory, links: listing.links, photos: readPhotos(listing.images), value, undo }) || [];
    const after = id === PHOTOS.id ? cleanPhotos(value, new Map([...knownPhotos, ...field.value.map((photo) => [photo.id, photo])]), uploadFolder) : isPriceField(id) ? cleanPrice(field.label, value) : id === TAGS.id ? cleanTags(value) : cleanText(FIELDS.get(id), value);
    const before = field.value;
    return sameValue(before, after, field.kind) ? [] : [{ field: id, label: field.label, kind: field.kind, before, after }];
  });
}
/** The same changes against what Etsy has now. `moved` means the old values someone reviewed are out of date. */
export function rebaseChanges(listing, changes, inventory = null) {
  const current = (change) => {
    const field = findField(listing, inventory, change.field);
    if (!field) throw listingError(409, `The options of this listing changed on Etsy, and "${change.label}" is not one of its prices any more. Nothing was sent. Discard this change and prepare a new one.`);
    return field.value;
  };
  // The choices that were not there during the review would be lost, so such a change can't just be updated.
  const options = changes.find((change) => change.kind === OPTIONS.kind);
  if (options && !sameValue(options.before, current(options), options.kind)) throw listingError(409, "The options of this listing changed on Etsy after the change was prepared, so nothing was sent. Discard this change and prepare a new one.");
  return {
    moved: changes.some((change) => !sameValue(change.before, current(change), change.kind)),
    changes: changes.map((change) => ({ ...change, before: current(change) })).filter((change) => !sameValue(change.before, change.after, change.kind)),
  };
}
/** The changes Etsy keeps on the listing itself. Prices and photos are sent apart. */
export const toListingUpdate = (changes) => Object.fromEntries(changes.filter((change) => FIELDS.has(change.field)).map((change) => [change.field, change.after]));
export function isApplied(listing, change, inventory = null) {
  const field = findField(listing, inventory, change.field);
  return Boolean(field) && sameValue(field.value, change.after, field.kind);
}
