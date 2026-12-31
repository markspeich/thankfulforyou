import { resolveBadgeReelTypeId } from "../../src/badge-reel-types.js";
import { findEtsyColorVariations, isUsedEtsyPersonalization, optionMeaning } from "./etsy-import-normalizer.js";

const text = (value) => (value == null ? "" : String(value).trim());

function unmatchedEtsyVariations(variations) {
  const { color, textColor } = findEtsyColorVariations(variations);
  const badgeReel = variations.find((variation) => optionMeaning(variation.formatted_name) === "badge reel type");
  return variations
    .filter((variation) => variation !== color && variation !== textColor
      && !(variation === badgeReel && resolveBadgeReelTypeId(variation.formatted_value))
      && !isUsedEtsyPersonalization(variation))
    .map((variation) => ({ name: variation.formatted_name, value: variation.formatted_value }));
}

/**
 * What the customer chose or typed that order import does not read into any field, as
 * [{ name, value }] in the marketplace's order. Batch saves drop the Etsy variations from
 * source_json, so the import's own column is read first.
 */
export function unmatchedOptionsForRow(row) {
  const source = row?.source_json && typeof row.source_json === "object" ? row.source_json : {};
  const diagnostics = row?.etsy_import_diagnostics?.variations;
  let options = [];
  if (Array.isArray(diagnostics) && diagnostics.length) {
    options = unmatchedEtsyVariations(diagnostics.filter(Boolean).map((variation) => ({
      property_id: variation.propertyId,
      value_id: variation.valueId,
      formatted_name: variation.name,
      formatted_value: variation.value,
    })));
  } else if (Array.isArray(source.variations)) {
    options = unmatchedEtsyVariations(source.variations.filter((variation) => variation && typeof variation === "object"));
  } else if (Array.isArray(source.unmatchedOptions)) {
    // Amazon import saves the list, because order queries must not read its raw customization file.
    options = source.unmatchedOptions.filter(Boolean);
  }
  return options
    .map(({ name, value }) => ({ name: text(name), value: text(value) }))
    .filter((option) => option.name && option.value);
}
