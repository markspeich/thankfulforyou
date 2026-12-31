import { normalizeImportedText } from "../../src/etsy-import.js";
import { findBadgeReelTypeCandidate } from "../../src/badge-reel-types.js";

const PERSONALIZATION_PROPERTY_ID = "54";
const URL_PATTERN = /^https?:\/\/\S+$/i;
const FONT_LABEL_PATTERN = /\bfont\b/i;
const FONT_LINE_LABEL_PATTERN = /\bline\s*(\d+)\b/i;
// "Font Color" is a color option, not a font choice.
const COLOR_WORD_PATTERN = /\bcolou?r\b/i;
// Some listings name the backing color "Pattern"; it means the same thing as Color.
const COLOR_LABEL_ALIASES = new Set(["color", "heart color", "pattern"]);
// Colors from any label containing "Pattern" are stored as "Pattern: <value>".
const PATTERN_LABEL_PATTERN = /pattern/i;
const PATTERN_COLOR_PREFIX = "Pattern: ";
// Listings name the text color option differently ("Text Color", "Name Color", "Font Color").
// The whole label must match, so backing options such as "Name Tag Color" are not text colors.
const TEXT_COLOR_LABEL_PATTERN = /^(?:text|name|font|letter(?:s|ing)?) colou?r$/;

function text(value) { return normalizeImportedText(value); }
function id(value) { return value == null ? "" : String(value).trim(); }
function nullableId(value) { const normalized = id(value); return normalized || null; }
function fontLineNumber(name) {
  const match = FONT_LINE_LABEL_PATTERN.exec(name);
  const number = Number(match?.[1]);
  return Number.isInteger(number) && number > 0 ? number : null;
}
function dateFromTimestamp(value) {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(timestamp * 1000));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function isoFromTimestamp(value) {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  return new Date(timestamp * 1000).toISOString();
}

function variationsOf(transaction) { return Array.isArray(transaction?.variations) ? transaction.variations.filter((v) => v && typeof v === "object") : []; }
function imageUrl(image) {
  if (!image || typeof image !== "object") return "";
  for (const key of ["url_75x75", "url_170x135", "url_570xN", "url_fullxfull"]) {
    if (typeof image[key] === "string" && image[key].trim()) return image[key].trim();
  }
  return "";
}

/** What order import reads from an option with this name, or null when it keeps it only as text. */
export function optionMeaning(name) {
  const label = text(name).toLowerCase();
  if (COLOR_LABEL_ALIASES.has(label) || PATTERN_LABEL_PATTERN.test(label)) return "color";
  if (TEXT_COLOR_LABEL_PATTERN.test(label)) return "text color";
  if (["badge reel", "badge reel type"].includes(label)) return "badge reel type";
  return FONT_LABEL_PATTERN.test(label) && !COLOR_WORD_PATTERN.test(label) ? "font" : null;
}

function classifyPersonalizationVariation(variation) {
  const propertyId = id(variation.property_id);
  const valueId = nullableId(variation.value_id);
  const name = text(variation.formatted_name);
  const value = text(variation.formatted_value);
  const isPersonalization = propertyId === PERSONALIZATION_PROPERTY_ID;
  const isFile = URL_PATTERN.test(value);
  const fontLabel = FONT_LABEL_PATTERN.test(name);
  const isPersonalizationFont = isPersonalization && Boolean(value) && !isFile && Boolean(valueId) && fontLabel;
  // Some listings offer the font as a regular listing option (e.g. property 514 "Font") instead of a personalization question.
  const isListingOptionFont = !isPersonalization && Boolean(value) && !isFile && fontLabel
    && !COLOR_WORD_PATTERN.test(name);
  const isFontSelection = isPersonalizationFont || isListingOptionFont;
  let classification = "ignored";
  let reason = "not_personalization_property";
  if (isListingOptionFont) {
    classification = "font_selection";
    reason = "font_listing_option";
  } else if (isPersonalization && !value) {
    reason = "empty_value";
  } else if (isPersonalization && isFile) {
    classification = "file";
    reason = "file_response";
  } else if (isFontSelection) {
    classification = "font_selection";
    reason = "font_dropdown";
  } else if (isPersonalization) {
    classification = "design_text";
    reason = fontLabel && !valueId ? "font_label_without_dropdown_value" : "text_personalization";
  }
  return {
    propertyId,
    questionId: nullableId(variation.question_id),
    valueId,
    name,
    value,
    classification,
    reason,
    isFontSelection,
  };
}

/** The listing options order import reads the color and the text color from. */
export function findEtsyColorVariations(variations) {
  const label = (variation) => text(variation.formatted_name).toLowerCase();
  return {
    color: variations.find((variation) => COLOR_LABEL_ALIASES.has(label(variation)))
      ?? variations.find((variation) => PATTERN_LABEL_PATTERN.test(label(variation))),
    textColor: variations.find((variation) => TEXT_COLOR_LABEL_PATTERN.test(label(variation))),
  };
}

/** Whether order import turns this answer into design text or a font. */
export function isUsedEtsyPersonalization(variation) {
  return ["design_text", "font_selection"].includes(classifyPersonalizationVariation(variation).classification);
}

export function normalizeEtsyTransaction({ receipt = {}, transaction = {}, listing = {}, image = {}, getPresetIdForListingId = () => null }) {
  const variations = variationsOf(transaction);
  const variationDiagnostics = variations.map(classifyPersonalizationVariation);
  const personalizationResponses = variationDiagnostics
    .filter((variation) => variation.propertyId === PERSONALIZATION_PROPERTY_ID)
    .map((variation) => {
      const kind = variation.classification === "file" ? "file" : "text";
      return {
        kind,
        name: variation.name,
        value: variation.value,
        isFontSelection: variation.isFontSelection,
      };
    })
    .filter((response) => response.value);
  const designResponses = personalizationResponses.filter((response) => !response.isFontSelection);
  const designLines = designResponses
    .filter((response) => response.kind === "text")
    .flatMap((response) => response.value.split(/\r?\n/).map(text).filter(Boolean));
  const fontSelections = variationDiagnostics
    .filter((variation) => variation.isFontSelection)
    .flatMap((response, selectionIndex) => {
      const labelLineNumber = fontLineNumber(response.name);
      const lineIndexes = labelLineNumber === null
        ? designLines.map((_, lineIndex) => lineIndex)
        : [labelLineNumber - 1];
      if (!lineIndexes.length) {
        return [{ selectionIndex, name: response.value, lineIndex: null,
          outcome: "unmatched_design_line", mappingSource: "general" }];
      }
      return lineIndexes.map((lineIndex) => ({
        selectionIndex,
        name: response.value,
        lineIndex,
        outcome: designLines[lineIndex] ? "paired" : "stored_without_design_line",
        mappingSource: labelLineNumber === null ? "general" : "label_line_number",
        ...(labelLineNumber === null ? {} : { labelLineNumber }),
      }));
    });
  // Apply general choices first so numbered choices always win, regardless of source order.
  const fontByLine = new Map();
  for (const mappingSource of ["general", "label_line_number"]) {
    for (const selection of fontSelections) {
      if (selection.lineIndex !== null && selection.mappingSource === mappingSource) {
        fontByLine.set(selection.lineIndex, { lineIndex: selection.lineIndex, name: selection.name });
      }
    }
  }
  const customerFontSelections = [...fontByLine.values()]
    .sort((left, right) => left.lineIndex - right.lineIndex);
  const listingId = id(transaction.listing_id ?? listing.listing_id);
  const transactionId = id(transaction.transaction_id);
  const variationLabel = (variation) => text(variation.formatted_name).toLowerCase();
  const { color, textColor } = findEtsyColorVariations(variations);
  const rawColorName = text(color?.formatted_value);
  const colorName = rawColorName && color && PATTERN_LABEL_PATTERN.test(variationLabel(color))
    && !rawColorName.toLowerCase().startsWith(PATTERN_COLOR_PREFIX.toLowerCase())
    ? `${PATTERN_COLOR_PREFIX}${rawColorName}`
    : rawColorName;
  // Raw listing value; the order store resolves the White/Black default when it is blank.
  const textColorName = text(textColor?.formatted_value);
  const badgeReelType = findBadgeReelTypeCandidate(variations, { label: "formatted_name", value: "formatted_value" });
  const buyerName = text(receipt.name ?? receipt.buyer_name);
  const orderNumber = id(receipt.receipt_id);
  const listingTitle = text(transaction.title ?? listing.title);
  const quantity = id(transaction.quantity);
  const textValue = designLines.join("\n");
  return {
    id: `transaction:${transactionId}`,
    text: textValue,
    presetId: getPresetIdForListingId(listingId),
    etsyImportDiagnostics: {
      schemaVersion: 1,
      variations: variationDiagnostics.map(({ isFontSelection, ...variation }) => variation),
      fontSelections,
    },
    source: {
      orderNumber, transactionId, listingId, buyerName,
      colorName, textColorName, quantity, listingTitle,
      ...(badgeReelType?.id ? { badgeReelTypeId: badgeReelType.id } : {}),
      listingImageUrl75x75: imageUrl(image),
      personalizationResponses: designResponses.map(({ kind, name, value }) => ({ kind, name, value })),
      ...(customerFontSelections.length ? { customerFontSelections } : {}),
      expected_ship_date: transaction.expected_ship_date ?? null,
      shipByDate: dateFromTimestamp(transaction.expected_ship_date),
      orderDate: isoFromTimestamp(receipt.create_timestamp),
      variations: variations.map(({ property_id, value_id, formatted_name, formatted_value }) => ({ property_id, value_id, formatted_name, formatted_value })),
      createdTimestamp: receipt.create_timestamp ?? null,
      updatedTimestamp: receipt.update_timestamp ?? null,
      paidTimestamp: receipt.paid_timestamp ?? null,
    },
  };
}
