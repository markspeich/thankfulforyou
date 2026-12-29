// Options of an Etsy listing, such as Color: their names, their choices, which are on, and the photo of each choice.
// Etsy keeps them in the listing's inventory, one product for each combination, and a save replaces all of it.
import { optionMeaning } from "./etsy-import-normalizer.js";
import { cleanPrice, isPriceField, toInventoryUpdate } from "./etsy-listing-prices.js";
import { PHOTOS } from "./etsy-listing-photos.js";
import { normalizeImportedText } from "../../src/etsy-import.js";
import { resolveBadgeReelTypeId } from "../../src/badge-reel-types.js";
import { listingError } from "./listing-store.js";

export const OPTIONS = { id: "options", label: "Options", kind: "options", group: "options" };
// Etsy's numbers for options with a name of one's own.
const CUSTOM_IDS = [513, 514, 516];
const MAX_CHOICES = 70;
const MAX_NAME = 100;
const MAX_PRODUCTS = { 1: 70, 2: 4900, 3: 2500 };
const MAX_PRODUCTS_THREE_SETTING = 400;
const ON_PROPERTY = ["price_on_property", "quantity_on_property", "sku_on_property", "readiness_state_on_property"];

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const cleanName = (value) => normalizeImportedText(value).replace(/\s+/g, " ").trim();
const choiceName = (property) => property.values.join("/");
const propertyOf = (product, propertyId) => product.property_values.find((property) => Number(property.property_id) === propertyId);
export const hasOptions = (changes) => changes.some((change) => change.kind === OPTIONS.kind);

/**
 * The options and choices as Etsy has them. `links` says which photo belongs to which choice and is null when
 * unknown. A choice is on, off, or on in only some combinations (null).
 */
export function readOptions(inventory, links = null, photos = []) {
  const { products, ...settings } = toInventoryUpdate(inventory, []);
  const options = new Map();
  for (const product of products) {
    for (const property of product.property_values) {
      const propertyId = Number(property.property_id);
      if (!options.has(propertyId)) options.set(propertyId, { propertyId, name: property.property_name, isCustom: CUSTOM_IDS.includes(propertyId), setsPrice: settings.price_on_property.map(Number).includes(propertyId), choices: new Map() });
      const { choices } = options.get(propertyId);
      const name = choiceName(property);
      if (!choices.has(name)) {
        const link = links?.find((entry) => Number(entry.property_id) === propertyId && property.value_ids.map(String).includes(String(entry.value_id)));
        const photoId = links ? (link ? String(link.image_id) : null) : undefined;
        choices.set(name, { name, states: new Set(), ...(links ? { photoId, photoUrl: photos.find((photo) => photo.id === photoId)?.url || null } : {}) });
      }
      choices.get(name).states.add(product.offerings.some((offering) => offering.is_enabled));
    }
  }
  return [...options.values()].map((option) => ({ ...option, choices: [...option.choices.values()].map(({ states, ...choice }) => ({ ...choice, isOn: states.size > 1 ? null : states.has(true) })) }));
}

/** Whether two sets of options are the same. Their order doesn't count, nor photos when one side doesn't know them. */
export function sameOptions(a, b) {
  const knowsPhotos = [a, b].every((options) => options.every((option) => option.choices.every((choice) => choice.photoId !== undefined)));
  const plain = (options) => JSON.stringify(options.map((option) => [option.propertyId, option.isCustom ? option.name : "", option.choices.map((choice) => [choice.name, choice.isOn, knowsPhotos ? choice.photoId : null]).sort((x, y) => (x[0] < y[0] ? -1 : 1))]).sort((x, y) => x[0] - y[0]));
  return plain(a) === plain(b);
}

/** `isUndo` lets an option that was removed come back with its own number. */
function cleanEdit(value, current, photos, isUndo) {
  if (!Array.isArray(value) || value.some((option) => !option || typeof option !== "object" || !Array.isArray(option.choices))) throw listingError(400, "Options must be a list.");
  if (value.length > 3) throw listingError(422, "Etsy allows 3 options for a listing.");
  const used = new Set(value.map((option) => Number(option.propertyId)).filter(Boolean));
  const photoIds = new Set(photos.map((photo) => photo.id));
  const checkName = (label, name, wasThere) => {
    const cleaned = typeof name === "string" ? cleanName(name) : "";
    if (!cleaned) throw listingError(422, `${label} needs a name.`);
    if (cleaned.length > MAX_NAME) throw listingError(422, `${label}: the name is too long.`);
    if (!wasThere && /[()]/.test(cleaned)) throw listingError(422, `${label}: Etsy does not allow ( or ) in "${cleaned}".`);
    return cleaned;
  };
  const unique = (names, message) => { const repeated = names.find((name, index) => names.some((other, place) => place < index && same(name, other))); if (repeated) throw listingError(422, `${message} "${repeated}" is there twice.`); };
  const edit = value.map((option, index) => {
    const known = option.propertyId == null ? null : current.find((entry) => entry.propertyId === Number(option.propertyId));
    if (option.propertyId != null && !known && !isUndo) throw listingError(409, "The options of this listing changed on Etsy. Reload the listing.");
    const name = known && !known.isCustom ? known.name : checkName(`Option ${index + 1}`, option.name, known && known.name === option.name);
    let propertyId = known?.propertyId ?? (isUndo ? option.propertyId : null);
    if (!propertyId) {
      propertyId = CUSTOM_IDS.find((id) => !used.has(id) && !current.some((entry) => entry.propertyId === id)) || CUSTOM_IDS.find((id) => !used.has(id));
      used.add(propertyId);
    }
    if (!option.choices.length) throw listingError(422, `"${name}" needs at least one choice. Remove the option if it is not needed.`);
    if (option.choices.length > MAX_CHOICES) throw listingError(422, `"${name}" has too many choices. Etsy allows ${MAX_CHOICES}.`);
    const choices = option.choices.map((choice, place) => {
      if (!choice || typeof choice !== "object" || ![true, false, null, undefined].includes(choice.isOn)) throw listingError(400, "A choice is not valid.");
      const from = choice.from == null ? null : known?.choices.find((entry) => entry.name === choice.from);
      if (from === undefined) throw listingError(409, "The options of this listing changed on Etsy. Reload the listing.");
      const cleaned = from && from.name === choice.name ? from.name : checkName(`${name}, choice ${place + 1}`, choice.name, false);
      const photoId = choice.photoId ? String(choice.photoId) : null;
      if (photoId && !photoIds.has(photoId)) throw listingError(409, `The photo for "${cleaned}" is not on this listing any more. Reload the listing.`);
      return { from: from?.name ?? null, name: cleaned, isOn: choice.isOn ?? (from ? from.isOn : true), photoId, ...(!from && known?.setsPrice && choice.price != null && String(choice.price).trim() ? { priceCents: cleanPrice(`The price of "${cleaned}"`, choice.price) } : {}) };
    });
    unique(choices.map((choice) => choice.name), `Choices of "${name}":`);
    if (new Set(choices.map((choice) => choice.from).filter(Boolean)).size !== choices.filter((choice) => choice.from).length) throw listingError(400, "A choice is there twice.");
    return { propertyId, isNew: !known, name, choices };
  });
  if (new Set(edit.map((option) => option.propertyId)).size !== edit.length) throw listingError(400, "An option is there twice.");
  unique(edit.map((option) => option.name), "Options:");
  if (edit.filter((option) => option.choices.some((choice) => choice.photoId)).length > 1) throw listingError(422, "Etsy can show photos for the choices of only one option.");
  return edit;
}

/** The inventory with the edited options. `previous` is an older inventory that removed choices can come back from. */
export function applyOptions(inventory, edit, previous = null) {
  const { products, ...settings } = toInventoryUpdate(inventory, []);
  const currentOptions = readOptions(inventory);
  const editedIds = new Set(edit.map((option) => option.propertyId));
  const removed = currentOptions.filter((option) => !editedIds.has(option.propertyId));
  const changedFrom = (option, choice) => currentOptions.find((entry) => entry.propertyId === option.propertyId)?.choices.find((entry) => entry.name === choice.from)?.isOn;
  const matches = (product, wanted) => wanted.every(([propertyId, name]) => { const property = propertyOf(product, propertyId); return property && choiceName(property) === name; });
  const total = edit.reduce((count, option) => count * option.choices.length, 1);
  if (edit.length && total > MAX_PRODUCTS[edit.length]) throw listingError(422, `These options make ${total.toLocaleString("en-US")} combinations. Etsy allows ${MAX_PRODUCTS[edit.length].toLocaleString("en-US")}.`);
  const combinations = edit.reduce((list, option) => list.flatMap((chosen) => option.choices.map((choice) => [...chosen, { option, choice }])), [[]]);

  const next = combinations.map((chosen) => {
    const kept = chosen.filter(({ option }) => !option.isNew);
    // A new choice starts like the first one that was already there.
    const wanted = kept.map(({ option, choice }) => [option.propertyId, choice.from ?? option.choices.find((entry) => entry.from)?.from ?? currentOptions.find((entry) => entry.propertyId === option.propertyId).choices[0].name]);
    const isAdded = chosen.some(({ option, choice }) => !option.isNew && !choice.from);
    const old = previous?.products.find((product) => product.property_values.length === chosen.length && matches(product, chosen.map(({ option, choice }) => [option.propertyId, choice.name]))) || null;
    const returning = isAdded || removed.length || chosen.some(({ option }) => option.isNew) ? old : null;
    const candidates = products.filter((product) => matches(product, wanted));
    if (!candidates.length) throw listingError(409, "Etsy is missing some combinations of these options, so they can't be changed here. Change them on Etsy.");
    if (!returning && removed.length) {
      for (const [label, read] of [["prices", (product) => product.offerings.map((offering) => offering.price).join()], ["SKUs", (product) => product.sku], ["quantities", (product) => product.offerings.map((offering) => offering.quantity).join()]]) {
        if (new Set(candidates.map(read)).size > 1) throw listingError(422, `The choices of "${removed.map((option) => option.name).join('", "')}" have different ${label}, so the app can't tell which one to keep. Make them the same first, or remove the option on Etsy.`);
      }
    }
    const source = returning || candidates.find((product) => product.offerings.some((offering) => offering.is_enabled)) || candidates[0];
    const states = chosen.map(({ option, choice }) => ({ isOn: choice.isOn, isChanged: option.isNew || !choice.from || changedFrom(option, choice) !== choice.isOn }));
    const priceCents = chosen.map(({ choice }) => choice.priceCents).find((cents) => cents != null);
    const skuVaries = kept.some(({ option, choice }) => !choice.from && settings.sku_on_property.map(Number).includes(option.propertyId));
    return {
      // Two choices with one SKU would look like one product to ShipStation.
      sku: skuVaries && !returning ? "" : source.sku,
      property_values: chosen.map(({ option, choice }) => {
        const before = choice.from && products.map((product) => propertyOf(product, option.propertyId)).find((property) => property && choiceName(property) === choice.from);
        const returned = !before && old && propertyOf(old, option.propertyId);
        if (returned) return { ...returned, property_name: option.name };
        const sibling = products.map((product) => propertyOf(product, option.propertyId)).find(Boolean);
        const scale = (before || sibling)?.scale_id;
        // Etsy makes a number for a name it has not seen, and keeps the number of one that stays.
        return { property_id: option.propertyId, property_name: option.name, value_ids: before && choice.from === choice.name ? before.value_ids : [], values: before && choice.from === choice.name ? before.values : [choice.name], ...(scale == null ? {} : { scale_id: scale }) };
      }),
      offerings: source.offerings.map((offering) => ({
        ...offering, ...(priceCents == null ? {} : { price: priceCents / 100 }),
        is_enabled: old ? old.offerings.some((entry) => entry.is_enabled) : states.some((state) => state.isOn === false) ? false : states.some((state) => state.isChanged && state.isOn === true) ? true : offering.is_enabled,
      })),
    };
  });
  if (!next.some((product) => product.offerings.some((offering) => offering.is_enabled))) throw listingError(422, "Keep at least one combination on.");
  const known = currentOptions.map((option) => option.propertyId);
  const onProperty = Object.fromEntries(ON_PROPERTY.map((name) => {
    const setting = [...settings[name].map(Number), ...(previous?.[name] || []).map(Number).filter((id) => !known.includes(id))].filter((id) => editedIds.has(id));
    // With three options, Etsy takes a setting for none, one, or all of them.
    return [name, edit.length === 3 && setting.length === 2 ? edit.map((option) => option.propertyId) : setting];
  }));
  if (edit.length === 3 && next.length > MAX_PRODUCTS_THREE_SETTING && ON_PROPERTY.some((name) => onProperty[name].length === 3)) throw listingError(422, `These options make ${next.length} combinations. Etsy allows ${MAX_PRODUCTS_THREE_SETTING} when all three set the price, quantity, or SKU.`);
  return { products: next, ...onProperty };
}

/** An inventory in the form Etsy takes, read back as if Etsy had sent it. */
const asRecord = (update) => ({ ...update, products: update.products.map((product) => ({ ...product, offerings: product.offerings.map((offering) => ({ ...offering, price: { amount: Math.round(offering.price * 100), divisor: 100 } })) })) });

/** The options after an edit, with the photos that were chosen for them. */
function resultOf(update, edit, photos) {
  // A new choice shows its price in the review, because nobody has seen it before.
  const priceOf = (propertyId, name) => { const prices = new Set(update.products.filter((product) => { const property = propertyOf(product, propertyId); return property && choiceName(property) === name; }).flatMap((product) => product.offerings.map((offering) => Math.round(offering.price * 100)))); return prices.size === 1 ? [...prices][0] : null; };
  return readOptions(asRecord(update)).map((option) => {
    const edited = edit.find((entry) => entry.propertyId === option.propertyId);
    return { ...option, choices: option.choices.map((choice) => { const entry = edited.choices.find(({ name }) => name === choice.name); const photoId = entry?.photoId ?? null; return { ...choice, ...(option.setsPrice && entry && !entry.from ? { priceCents: priceOf(option.propertyId, choice.name) } : {}), photoId, photoUrl: photos.find((photo) => photo.id === photoId)?.url || null }; }) };
  });
}

/** What to submit to undo a change: names go back, and what was removed comes from the inventory kept with the change. */
function undoOf(change, current) {
  return change.before.map((option) => {
    const known = current.find((entry) => entry.propertyId === option.propertyId);
    const edited = change.edit.find((entry) => entry.propertyId === option.propertyId);
    return {
      propertyId: option.propertyId, name: option.name,
      choices: option.choices.map((choice) => { const now = edited?.choices.find((entry) => entry.from === choice.name)?.name; return { from: known?.choices.some((entry) => entry.name === now) ? now : null, name: choice.name, isOn: choice.isOn ?? undefined, photoId: choice.photoId }; }),
    };
  });
}

/** One change to the options, or null when nothing differs. `undo` is the change to go back from. */
export function buildOptionsChange({ inventory, links, photos, value, undo = null }) {
  const before = readOptions(inventory, links, photos);
  const submitted = undo ? undoOf(undo, before).map((option) => ({ ...option, choices: option.choices.map((choice) => ({ ...choice, photoId: photos.some((photo) => photo.id === choice.photoId) ? choice.photoId : null })) })) : value;
  const edit = cleanEdit(submitted, before, photos, Boolean(undo));
  const previous = undo?.inventory || null;
  const after = resultOf(applyOptions(inventory, edit, previous), edit, photos);
  if (sameOptions(before, after)) return null;
  return { field: OPTIONS.id, label: OPTIONS.label, kind: OPTIONS.kind, before, after, edit, inventory: toInventoryUpdate(inventory, []), ...(previous ? { previous } : {}) };
}

/** What a reviewer should know: names that order import reads, and SKUs that new choices don't have. */
export function optionWarnings(change) {
  const warnings = [];
  const add = (code, message) => warnings.push({ code, message });
  for (const option of change.before) {
    const meaning = optionMeaning(option.name);
    const edited = change.edit.find((entry) => entry.propertyId === option.propertyId);
    if (meaning && !edited) add("IMPORT_NAME", `Order import reads the ${meaning} from "${option.name}". New orders will not have it.`);
    else if (meaning && optionMeaning(edited.name) !== meaning) add("IMPORT_NAME", `Order import reads the ${meaning} from "${option.name}". It does not recognize "${edited.name}" as the ${meaning}.`);
  }
  for (const option of change.edit) {
    if (optionMeaning(option.name) === "badge reel type") for (const choice of option.choices) if (choice.name !== choice.from && !resolveBadgeReelTypeId(choice.name)) add("IMPORT_REEL", `Order import does not know the badge reel type "${choice.name}".`);
    const added = option.isNew ? [] : option.choices.filter((choice) => !choice.from).map((choice) => `"${choice.name}"`);
    if (added.length && !change.previous && change.inventory.sku_on_property.map(Number).includes(option.propertyId)) add("NO_SKU", `${added.join(", ")} will have no SKU. Add one on Etsy afterward.`);
  }
  return warnings;
}

/** The links between choices and photos, with the numbers Etsy gave the choices. */
export function toPhotoLinks(change, inventory) {
  const { products } = toInventoryUpdate(inventory, []);
  return change.edit.flatMap((option) => option.choices.filter((choice) => choice.photoId).map((choice) => {
    const property = products.map((product) => propertyOf(product, option.propertyId)).find((entry) => entry && choiceName(entry) === choice.name);
    return property?.value_ids[0] == null ? null : { property_id: option.propertyId, value_id: Number(property.value_ids[0]), image_id: Number(choice.photoId) };
  })).filter(Boolean);
}
const linkKeys = (links) => links.map((link) => `${link.property_id}:${link.value_id}:${link.image_id}`).sort().join();
export const sameLinks = (a, b) => linkKeys(a) === linkKeys(b);

/** Options are sent alone: prices and photo links are named after them, so mixing them could hit the wrong one. */
export function refuseMixedOptions(fieldIds) {
  if (fieldIds.includes(OPTIONS.id) && fieldIds.some((id) => id === PHOTOS.id || isPriceField(id))) throw listingError(422, "Send option changes apart from price and photo changes. Undo one of them here, and make it after this change is on Etsy.");
}
