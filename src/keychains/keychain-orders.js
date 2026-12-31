// 3D printed batch rules: which name, colors and file names each order item
// gets. Pure functions, shared by the page and tests.
import { listingKeyFor } from "../production-method.js";
import { KEYCHAIN_DESIGNS } from "./keychain-designs.js";

const NAME_COLOR_LABEL = /\b(name|text|letters?|lettering|font)\s*colou?r\b/i;
const BACKING_COLOR_LABEL = /\b(backing|background|border|base|outline)\s*colou?r\b/i;
// The buyer's title choice (RN, LVN, ...), which decides the 3D design.
const TITLE_LABEL = /\btitle\b/i;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

/** Label/value pairs from Etsy variations and Amazon customization fields. */
function choices(source = {}) {
  const variations = Array.isArray(source.variations)
    ? source.variations.map((v) => ({ label: clean(v?.formatted_name), value: clean(v?.formatted_value) }))
    : [];
  const responses = Array.isArray(source.personalizationResponses)
    ? source.personalizationResponses.map((r) => ({ label: clean(r?.name), value: clean(r?.value) }))
    : [];
  return [...variations, ...responses].filter((choice) => choice.label && choice.value);
}

/**
 * The name to print: the operator's correction, else the first line of the
 * order's design text, else the first text personalization answer.
 */
export function keychainNameFor(item = {}) {
  const corrected = clean(item.keychainName);
  if (corrected) return corrected;
  const firstLine = (value) => String(value ?? "").split(/\r?\n/).map(clean).find(Boolean) || "";
  const fromText = firstLine(item.text ?? item.settings?.text);
  if (fromText) return fromText;
  const response = (item.source?.personalizationResponses || []).find((r) => (r?.kind ?? "text") === "text"
    && clean(r?.value) && !TITLE_LABEL.test(clean(r?.name)));
  return firstLine(response?.value);
}

/**
 * Name and backing colors. When the listing names a name (text) color, the
 * other color is the backing. Otherwise the order's color is the backing and
 * the name is White.
 */
export function keychainColorsFor(item = {}) {
  const found = choices(item.source);
  const nameChoice = found.find((choice) => NAME_COLOR_LABEL.test(choice.label));
  const backingChoice = found.find((choice) => BACKING_COLOR_LABEL.test(choice.label));
  const orderColor = clean(item.source?.colorName).replace(/^Pattern:\s*/i, "");
  const backingColor = backingChoice?.value || orderColor;
  if (nameChoice) {
    return { nameColor: nameChoice.value, backingColor, nameColorSpecified: true };
  }
  return { nameColor: "White", backingColor, nameColorSpecified: false };
}

const fileSafe = (value) => clean(value).normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * e.g. 4241446592_bat_Raelynn_White-on-Black.step, with _copy-2-of-3 for
 * extra copies of the same item.
 */
export function keychainFileName({ orderNumber, designKey, name, nameColor, backingColor, copy = 1, copies = 1 }) {
  const colors = [fileSafe(nameColor), fileSafe(backingColor)].filter(Boolean).join("-on-");
  const parts = [fileSafe(orderNumber) || "order", fileSafe(designKey) || "keychain", fileSafe(name) || "name"];
  if (colors) parts.push(colors);
  if (copies > 1) parts.push(`copy-${copy}-of-${copies}`);
  return `${parts.join("_")}.step`;
}

/** The buyer's "Title" option (an Etsy variation or personalization field), or "". */
export function keychainTitleFor(item = {}) {
  return choices(item.source).find((choice) => TITLE_LABEL.test(choice.label))?.value || "";
}

/** Choices from order import's unmatched list that this page does not use either. */
export function unmatchedKeychainOptions(item = {}) {
  const used = [TITLE_LABEL, NAME_COLOR_LABEL, BACKING_COLOR_LABEL];
  return (Array.isArray(item.unmatchedOptions) ? item.unmatchedOptions : [])
    .filter((option) => !used.some((label) => label.test(clean(option?.name))));
}

/**
 * Where the design choice for this listing and title is saved. Titles share
 * a listing (RN and LVN orders, say) but need different designs.
 */
export function titledListingKey(listingKey, title) {
  const cleanTitle = clean(title).toLowerCase();
  return listingKey && cleanTitle ? `${listingKey}#title:${cleanTitle}` : null;
}

export function orderItemListingKey(item = {}) {
  return listingKeyFor({ sku: item.source?.sku, listingId: item.source?.listingId });
}

function positiveInteger(value) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) && number > 0 ? number : 1;
}

/**
 * One job per order item. `methods` maps listing key to the saved method row
 * ({ productionMethod, keychainDesign }). Jobs without a design or name carry
 * an `issue` the page shows instead of building.
 */
export function keychainJobFor(item, methods = new Map()) {
  const listingKey = orderItemListingKey(item);
  const title = keychainTitleFor(item);
  const titleKey = titledListingKey(listingKey, title);
  const designOf = (key) => {
    const method = key ? methods.get(key) : null;
    return method?.productionMethod === "printed" ? method.keychainDesign || null : null;
  };
  // A choice saved for this title wins over the listing-wide one.
  const designKey = designOf(titleKey) || designOf(listingKey);
  const name = keychainNameFor(item);
  const { nameColor, backingColor, nameColorSpecified } = keychainColorsFor(item);
  const copies = positiveInteger(item.source?.quantity);
  const orderNumber = clean(item.source?.orderNumber);
  let issue = null;
  if (!listingKey) issue = "This item has no listing id or SKU, so no design can be saved for it.";
  else if (!designKey || !KEYCHAIN_DESIGNS[designKey]) {
    issue = title ? `Choose the 3D design for this listing's "${title}" title.` : "Choose the 3D design for this listing.";
  }
  else if (!name) issue = "The order has no name. Enter the name to print.";
  const fileNames = Array.from({ length: copies }, (_, index) => keychainFileName({
    orderNumber, designKey, name, nameColor, backingColor, copy: index + 1, copies,
  }));
  return {
    itemId: item.id,
    orderNumber,
    listingKey,
    title,
    // Where choosing a design on this item saves it.
    designListingKey: titleKey || listingKey,
    designKey: designKey && KEYCHAIN_DESIGNS[designKey] ? designKey : null,
    name,
    nameColor,
    backingColor,
    nameColorSpecified,
    copies,
    fileNames,
    issue,
  };
}
