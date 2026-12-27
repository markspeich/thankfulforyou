// The parts of a live Amazon listing this app can change, how each is read from Amazon,
// and the smallest update that changes only that part.
import { normalizeAmazonListing, saleState } from "./listing-catalog.js";
import { listingError } from "./listing-store.js";

const MARKETPLACE = "ATVPDKIKX0DER";
const LANGUAGE = "en_US";
const MAX_BULLETS = 10;
const MAX_DETAIL_VALUES = 20;

// Plain text attributes. `language` says whether Amazon stores a language with a new value.
const DETAILS = [
  ["material", "Material", true], ["color", "Color", true], ["style", "Style", true], ["pattern", "Pattern", true], ["theme", "Theme", true],
  ["special_feature", "Special feature", true], ["occasion_type", "Occasion", true], ["target_audience_keyword", "Target audience", true],
  ["recommended_uses_for_product", "Recommended uses", true], ["subject_character", "Subject character", true],
  ["generic_keyword", "Search terms", true], ["manufacturer", "Manufacturer", true], ["model_name", "Model name", true], ["part_number", "Part number", false],
].map(([attribute, label, language]) => ({ id: attribute, attribute, label, language, kind: "list", maxLength: 500, maxItems: MAX_DETAIL_VALUES, group: "details" }));

const TEXT_FIELDS = [
  { id: "title", attribute: "item_name", label: "Title", language: true, kind: "text", maxLength: 200, required: true, group: "copy" },
  { id: "bullets", attribute: "bullet_point", label: "Bullet points", language: true, kind: "list", maxLength: 1000, maxItems: MAX_BULLETS, required: true, group: "copy" },
  { id: "description", attribute: "product_description", label: "Description", language: true, kind: "longText", maxLength: 10_000, required: true, group: "copy" },
  ...DETAILS,
];
const PRICE = { id: "price", attribute: "purchasable_offer", label: "Regular price", kind: "money", group: "offer" };
// Amazon's "List Price", a separate amount that it can show crossed out beside the price.
const LIST_PRICE = { id: "listPrice", attribute: "list_price", label: "List price", kind: "money", group: "offer" };
const SALE_PRICE = { id: "salePrice", attribute: "purchasable_offer", label: "Sale price", kind: "money", group: "offer" };
const SALE_START = { id: "saleStart", attribute: "purchasable_offer", label: "Sale starts", kind: "date", group: "offer" };
const SALE_END = { id: "saleEnd", attribute: "purchasable_offer", label: "Sale ends", kind: "date", group: "offer" };
const SALE_FIELDS = [SALE_PRICE, SALE_START, SALE_END];
const QUANTITY = { id: "quantity", attribute: "fulfillment_availability", label: "Quantity", kind: "integer", group: "offer" };
const FIELDS = new Map([...TEXT_FIELDS, PRICE, LIST_PRICE, ...SALE_FIELDS, QUANTITY].map((field) => [field.id, field]));
// Amazon tells variations of one product apart by attributes like these.
const VARIATION_FIELDS = new Set(["color", "style", "pattern"]);

const list = (value) => (Array.isArray(value) ? value.filter((entry) => entry && typeof entry === "object") : []);
const entriesOf = (item, attribute) => list(item.attributes?.[attribute]).filter((entry) => !entry.marketplace_id || entry.marketplace_id === MARKETPLACE);
const isEnglish = (entry) => !entry.language_tag || entry.language_tag === LANGUAGE;
const isPlainText = (entry) => typeof entry.value === "string" && Object.keys(entry).every((key) => ["value", "language_tag", "marketplace_id"].includes(key));
const dollars = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const compact = (value) => value.normalize("NFC").replace(/\s+/g, " ").trim();
const comparable = (value) => (Array.isArray(value) ? value.map(compact) : typeof value === "string" ? compact(value) : value);
export const sameValue = (left, right) => JSON.stringify(comparable(left) ?? null) === JSON.stringify(comparable(right) ?? null);

function currentValue(item, listing, field) {
  if (field === PRICE) return listing.regularPriceCents;
  if (field === LIST_PRICE) return listing.listPriceCents;
  if (field === SALE_PRICE) return listing.salePriceCents;
  // Amazon can add a time to a sale date. The calendar day is what the page shows and edits.
  if (field === SALE_START) return listing.saleStartsAt?.slice(0, 10) ?? null;
  if (field === SALE_END) return listing.saleEndsAt?.slice(0, 10) ?? null;
  if (field === QUANTITY) return listing.quantity;
  const values = entriesOf(item, field.attribute).filter(isEnglish).map((entry) => entry.value).filter((value) => typeof value === "string");
  return field.kind === "list" ? values : values[0] ?? "";
}

function isEditable(item, listing, field) {
  if (field === PRICE || field === LIST_PRICE) return !listing.isVariationParent;
  // The form shows one sale, so a listing with several planned sales is left to Seller Central.
  if (SALE_FIELDS.includes(field)) return !listing.isVariationParent && entriesOf(item, "purchasable_offer").every((offer) => list(offer.discounted_price).flatMap((entry) => list(entry.schedule)).length <= 1);
  if (field === QUANTITY) return !listing.isVariationParent && !listing.fulfilledByAmazon;
  if (!entriesOf(item, field.attribute).every(isPlainText)) return false;
  const themes = JSON.stringify(item.attributes?.variation_theme ?? "").toLowerCase();
  const isVariation = entriesOf(item, "parentage_level").length > 0 || entriesOf(item, "child_parent_sku_relationship").length > 0;
  return field.group !== "details" || !((isVariation && VARIATION_FIELDS.has(field.id)) || themes.includes(field.attribute));
}

/** Every field that can be changed on this listing, with the exact value Amazon has now. */
export function readEditableFields(item) {
  const listing = normalizeAmazonListing(item);
  return [...FIELDS.values()].filter((field) => isEditable(item, listing, field)).map((field) => ({
    id: field.id, label: field.label, kind: field.kind, group: field.group, maxLength: field.maxLength ?? null, maxItems: field.maxItems ?? null,
    value: currentValue(item, listing, field),
  }));
}

function cleanText(field, value) {
  if (typeof value !== "string") throw listingError(400, `${field.label} must be text.`);
  const cleaned = value.replace(/\r\n?/g, "\n").trim();
  if (cleaned.length > field.maxLength) throw listingError(422, `${field.label} is too long. Use at most ${field.maxLength.toLocaleString("en-US")} characters.`);
  return cleaned;
}

function cleanValue(field, value) {
  if ((field === LIST_PRICE || SALE_FIELDS.includes(field)) && typeof value === "string" && !value.trim()) return null;
  if (field.kind === "date") {
    const time = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? Date.parse(value.trim()) : NaN;
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value.trim()) throw listingError(422, `${field.label}: enter a real date, for example 2027-01-15.`);
    return value.trim();
  }
  if (field.kind === "money") {
    const source = typeof value === "string" ? value.trim().replace(/^\$/, "") : "";
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(source) || Number(source) <= 0) throw listingError(422, `${field.label}: enter dollars, for example 19.99.`);
    return Math.round(Number(source) * 100);
  }
  if (field === QUANTITY) {
    const source = String(value ?? "").trim();
    if (!/^\d{1,5}$/.test(source)) throw listingError(422, "Enter the quantity as a whole number, 0 or more.");
    return Number(source);
  }
  let cleaned;
  if (field.kind === "list") {
    if (!Array.isArray(value)) throw listingError(400, `${field.label} must be a list.`);
    cleaned = value.map((entry) => cleanText(field, entry)).filter(Boolean);
    if (cleaned.length > field.maxItems) throw listingError(422, `${field.label}: use at most ${field.maxItems}.`);
  } else cleaned = cleanText(field, value);
  if (field.required && !cleaned.length) throw listingError(422, `${field.label} can't be empty.`);
  return cleaned;
}

/** Turns the submitted fields into old and new values, leaving out what is already the same. */
export function buildChanges(item, submitted) {
  if (!submitted || typeof submitted !== "object" || Array.isArray(submitted)) throw listingError(400, "Choose what to change.");
  const editable = new Map(readEditableFields(item).map((field) => [field.id, field]));
  const changes = [];
  const values = { ...submitted };
  // A sale without a price is no sale, so removing the price removes its dates.
  if (typeof values.salePrice === "string" && !values.salePrice.trim() && editable.get("salePrice")?.value != null) {
    if (values.saleStart || values.saleEnd) throw listingError(422, "Enter a sale price, or clear the sale dates too.");
    Object.assign(values, { saleStart: "", saleEnd: "" });
  }
  for (const [id, value] of Object.entries(values)) {
    const field = FIELDS.get(id);
    if (!field) throw listingError(400, "That part of the listing can't be changed here.");
    if (!editable.has(id)) throw listingError(422, `${field.label} can't be changed here for this listing. Change it in Seller Central.`);
    const after = cleanValue(field, value);
    const before = editable.get(id).value;
    if (!sameValue(before, after)) changes.push({ field: id, label: field.label, kind: field.kind, before, after });
  }
  // Amazon needs a condition before a listing can have its first price.
  if (changes.some((change) => change.field === "price") && !entriesOf(item, "condition_type").length) {
    changes.push({ field: "condition", label: "Condition", kind: "text", before: "", after: "New" });
  }
  return changes;
}

/** How many units a listing starts with while its customization is still to be added. */
export const FIRST_QUANTITY = 1;

// A first price brings the condition with it, so it belongs to the offer too.
const OFFER_CHANGES = new Set(["price", "listPrice", "quantity", "condition"]);
export const isOfferChange = ({ changes }) => changes.every((change) => OFFER_CHANGES.has(change.field)) && changes.some((change) => ["price", "quantity"].includes(change.field));

/** Which of price and quantity Amazon does not have yet. A price or stock that is set, even to 0 to stop sales, is left alone. */
export function missingOffer(item) {
  const values = new Map(readEditableFields(item).map((field) => [field.id, field.value]));
  const hasPrice = values.get("price") != null;
  // Amazon can report 0 for a new listing that never had any stock.
  const hasQuantity = values.get("quantity") != null && (values.get("quantity") !== 0 || hasPrice);
  return [values.has("price") && !hasPrice && "price", values.has("quantity") && !hasQuantity && "quantity"].filter(Boolean);
}

/** What a draft's first offer sends: the missing price and quantity, and a list price with a first price if Amazon has none. */
export function firstOfferFields(item) {
  const hasListPrice = readEditableFields(item).some((field) => field.id === "listPrice" && field.value != null);
  return missingOffer(item).flatMap((id) => (id === "price" && !hasListPrice ? ["price", "listPrice"] : [id]));
}

/** Whether Amazon still has to show a sent price or quantity. A list price it never shows must not hold up the next step. */
export const isOfferPending = (item, { status, changes }) => status === "sending" || (status === "accepted" && changes.some((change) => change.field !== "listPrice" && !isApplied(item, change)));

/** The same changes against what Amazon has now, and whether any old value moved. */
export function rebaseChanges(item, changes) {
  const current = new Map(readEditableFields(item).map((field) => [field.id, field.value]));
  current.set("condition", entriesOf(item, "condition_type").length ? "New" : "");
  const missing = changes.find((change) => !current.has(change.field));
  if (missing) throw listingError(409, `${missing.label} can no longer be changed here for this listing. Discard this change.`);
  const moved = changes.some((change) => !sameValue(change.before, current.get(change.field)));
  return { moved, changes: changes.map((change) => ({ ...change, before: current.get(change.field) })).filter((change) => !sameValue(change.before, change.after)) };
}

/** The regular price and sale as they will be after the changes. */
function offerAfter(item, changes) {
  const listing = normalizeAmazonListing(item);
  const next = (field) => { const change = changes.find((entry) => entry.field === field.id); return change ? change.after : currentValue(item, listing, field); };
  return { priceCents: next(PRICE), salePriceCents: next(SALE_PRICE), saleStart: next(SALE_START), saleEnd: next(SALE_END), listing };
}

// Amazon takes one update per attribute, so the regular price and the sale go together.
function offerPatch(item, changes) {
  const has = (field) => changes.some((change) => change.field === field.id);
  const { priceCents, salePriceCents, saleStart, saleEnd, listing } = offerAfter(item, changes);
  const value = { marketplace_id: MARKETPLACE, currency: "USD", audience: "ALL" };
  if (has(PRICE)) value.our_price = [{ schedule: [{ value_with_tax: priceCents / 100 }] }];
  // Null removes the sale. A date that is not changing is sent back exactly as Amazon had it.
  if (SALE_FIELDS.some(has)) value.discounted_price = salePriceCents == null ? null : [{ schedule: [{ start_at: has(SALE_START) ? saleStart : listing.saleStartsAt, end_at: has(SALE_END) ? saleEnd : listing.saleEndsAt, value_with_tax: salePriceCents / 100 }] }];
  return { op: "merge", path: `/attributes/${PRICE.attribute}`, value: [value] };
}

/** Amazon patch operations. Price, sale, and quantity are merged, so business prices and handling time stay. */
export function buildPatches(item, changes) {
  const isOffer = (change) => FIELDS.get(change.field)?.attribute === PRICE.attribute;
  const firstOffer = changes.find(isOffer);
  return changes.filter((change) => !isOffer(change) || change === firstOffer).map((change) => {
    if (change === firstOffer) return offerPatch(item, changes);
    const { field: id, after } = change;
    if (id === "condition") return { op: "replace", path: "/attributes/condition_type", value: [{ value: "new_new", marketplace_id: MARKETPLACE }] };
    const field = FIELDS.get(id);
    const path = `/attributes/${field.attribute}`;
    if (field === QUANTITY) return { op: "merge", path, value: [{ fulfillment_channel_code: "DEFAULT", quantity: after }] };
    if (field === LIST_PRICE) {
      const selector = { marketplace_id: MARKETPLACE, currency: "USD" };
      return after == null ? { op: "delete", path, value: [selector] } : { op: "replace", path, value: [{ ...selector, value: after / 100 }] };
    }
    const existing = entriesOf(item, field.attribute);
    const usesLanguage = existing.length ? existing.some((entry) => entry.language_tag) : field.language;
    const selector = { ...(usesLanguage ? { language_tag: LANGUAGE } : {}), marketplace_id: MARKETPLACE };
    // Text in other languages is sent back unchanged, or the update would remove it.
    const others = existing.filter((entry) => !isEnglish(entry));
    const value = [...others, ...[after].flat().map((text) => ({ value: text, ...selector }))];
    return value.length ? { op: "replace", path, value } : { op: "delete", path, value: [selector] };
  });
}

const SELECTORS = ["marketplace_id", "audience", "currency", "fulfillment_channel_code"];
/**
 * The same patches for Amazon's check-only mode, which refuses a merge (HTTP 400, InvalidInput).
 * Each merge becomes the whole attribute as it will be afterward. Never send these for real:
 * replacing would undo anything that changed on Amazon in between.
 */
export function toPreviewPatches(item, patches) {
  return patches.map((patch) => {
    if (patch.op !== "merge") return patch;
    const entries = structuredClone(list(item.attributes?.[patch.path.split("/").at(-1)]));
    for (const update of patch.value) {
      const index = entries.findIndex((entry) => SELECTORS.every((key) => entry[key] === undefined || update[key] === undefined || entry[key] === update[key]));
      const merged = Object.fromEntries(Object.entries({ ...entries[index], ...update }).filter(([, value]) => value !== null));
      if (index < 0) entries.push(merged); else entries[index] = merged;
    }
    return { ...patch, op: "replace", value: entries };
  });
}

export const attributeNames = (changes) => changes.map((change) => (change.field === "condition" ? "condition_type" : FIELDS.get(change.field)?.attribute)).filter(Boolean);

/** Whether Amazon now has the new value. */
export function isApplied(item, change) {
  if (change.field === "condition") return entriesOf(item, "condition_type").length > 0;
  const current = readEditableFields(item).find((field) => field.id === change.field)?.value;
  if (sameValue(current, change.after)) return true;
  // Orders lower the quantity as soon as the new one is in place.
  return change.field === "quantity" && Number.isInteger(current) && current < change.after && current !== change.before;
}

/**
 * What a price or quantity edit puts up for sale. Amazon takes customization only for a listing that is offered
 * for sale, so a new one starts with 1 unit ("firstUnit"). More than that ("stock") has to wait for the customization.
 */
export function startsSelling(item, changes) {
  const listing = normalizeAmazonListing(item);
  if (listing.isVariationParent || !changes.some((change) => ["price", "quantity"].includes(change.field))) return null;
  const next = (id, current) => changes.find((change) => change.field === id)?.after ?? current;
  const quantity = next("price", listing.regularPriceCents) > 0 ? next("quantity", listing.quantity) : 0;
  if (quantity > FIRST_QUANTITY) return listing.buyable && listing.quantity > FIRST_QUANTITY ? null : "stock";
  return quantity > 0 && !listing.buyable ? "firstUnit" : null;
}

/** Whether the listing still has only its first unit, or sold it. `changes` is its change log, newest first. */
export function hasOnlyFirstUnit(item, changes) {
  const quantity = readEditableFields(item).find((field) => field.id === "quantity")?.value;
  if (quantity == null || quantity > FIRST_QUANTITY || missingOffer(item).length) return false;
  const sent = changes.filter((change) => ["sending", "accepted", "applied"].includes(change.status)).flatMap((change) => change.changes).find((change) => change.field === "quantity");
  // Without a change from this app, 1 unit was set in Seller Central, but 0 can mean that sales were stopped.
  return sent ? sent.after === FIRST_QUANTITY : quantity === FIRST_QUANTITY;
}

/** Problems with the new price, list price, or sale that Amazon might not refuse. */
export function priceProblem(item, changes, now) {
  const listPriceCents = changes.find((change) => change.field === "listPrice")?.after;
  if (listPriceCents != null) {
    const { priceCents } = offerAfter(item, changes);
    if (priceCents != null && listPriceCents < priceCents) return `The list price can't be lower than the regular price, ${dollars(priceCents)}.`;
  }
  const changesSale = changes.some((change) => SALE_FIELDS.some((field) => field.id === change.field));
  if (!changesSale && !changes.some((change) => change.field === "price")) return null;
  const { priceCents, salePriceCents, saleStart, saleEnd } = offerAfter(item, changes);
  if (changesSale) {
    if (salePriceCents == null) return saleStart || saleEnd ? "Enter a sale price to go with the sale dates." : null;
    if (!saleStart || !saleEnd) return "Enter the day the sale starts and the day it ends.";
    if (saleEnd < saleStart) return "The sale can't end before it starts.";
    // Amazon's US store runs on Pacific time.
    if (saleEnd < now.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })) return "The sale's end date has passed. Choose a later one, or clear the sale price to remove the sale.";
    if (priceCents == null) return "Set a regular price before adding a sale.";
  }
  const saleCounts = changesSale || ["active", "scheduled"].includes(saleState({ salePriceCents, saleStartsAt: saleStart, saleEndsAt: saleEnd }, now));
  if (saleCounts && salePriceCents != null && priceCents <= salePriceCents) return `The sale price, ${dollars(salePriceCents)}, must be lower than the regular price.`;
  return null;
}
