// The product facts of an Amazon draft: its product type, the facts every type shares, and the
// answers to whatever else Amazon requires for that type. The browser and the server share these rules.

export const BADGE_HOLDER = "BADGE_HOLDER";
export const NUMBER_KEYS = ["packageLengthInches", "packageWidthInches", "packageHeightInches", "packageWeightOunces"];
export const TEXT_KEYS = ["manufacturer", "partNumber", "specialFeature", "closureType"];
export const DETAIL_LABELS = {
  packageLengthInches: "Package length", packageWidthInches: "Package width", packageHeightInches: "Package height", packageWeightOunces: "Package weight",
  manufacturer: "Manufacturer", partNumber: "Part number", specialFeature: "Special feature", closureType: "Closure type", quantity: "Quantity",
};
/** The Amazon attribute each shared fact fills in. */
export const DETAIL_KEYS_BY_ATTRIBUTE = {
  item_package_dimensions: ["packageLengthInches", "packageWidthInches", "packageHeightInches"], item_package_weight: ["packageWeightOunces"],
  manufacturer: ["manufacturer"], part_number: ["partNumber"], special_feature: ["specialFeature"], closure: ["closureType"],
};
// The same starting values the database gives a new draft.
const REEL_DETAILS = {
  packageLengthInches: 2, packageWidthInches: 3, packageHeightInches: 1, packageWeightOunces: 1.1,
  manufacturer: "Thankful For You", partNumber: "TFY-010", specialFeature: "Personalized", closureType: "Clip",
};
const DIMENSION_KEYS = NUMBER_KEYS.slice(0, 3);

export const isProductType = (value) => typeof value === "string" && /^[A-Z][A-Z0-9_]{0,99}$/.test(value);
export const isAttributeName = (value) => typeof value === "string" && /^[a-z][a-z0-9_]{0,127}$/.test(value);
/** Drafts saved before types could be chosen have none; they are badge reels. */
export const productTypeOf = (details) => details?.productType || BADGE_HOLDER;
export const productTypeLabel = (type) => type.charAt(0) + type.slice(1).toLowerCase().replaceAll("_", " ");
export const answerKey = (attribute, path) => `${attribute}.${path}`;
export const isBlank = (value) => value == null || String(value).trim() === "";

/** Switches the type without keeping a badge reel's facts on another product. Edited values stay. */
export function changeProductType(details, type, etsyListingId) {
  const { productType: _previous, ...next } = details;
  const listingPartNumber = etsyListingId ? `TFY-${etsyListingId}` : "";
  for (const [key, reelValue] of Object.entries(REEL_DETAILS)) {
    if (type === BADGE_HOLDER) {
      if (isBlank(next[key]) || (key === "partNumber" && next[key] === listingPartNumber)) next[key] = reelValue;
    } else if (productTypeOf(details) === BADGE_HOLDER && key !== "manufacturer" && next[key] === reelValue) next[key] = key === "partNumber" ? listingPartNumber : "";
  }
  return type === BADGE_HOLDER ? next : { ...next, productType: type };
}

function valueIssue(value, { required, options = [], isClosed = false, kind = "text", maxLength = 200 }) {
  if (isBlank(value)) return required ? "This field is required." : null;
  if (isClosed) return options.some((option) => option.value === String(value)) ? null : "Choose one of Amazon's answers.";
  if (kind === "text") return String(value).length > maxLength ? `Use ${maxLength} characters or fewer.` : null;
  const number = Number(value);
  if (kind === "integer") return Number.isInteger(number) && number >= 0 ? null : "Enter a whole number.";
  return Number.isFinite(number) && number > 0 ? null : "Enter a positive number.";
}

/**
 * What still has to be filled in, by field key. `requirements` is what Amazon asks for this type.
 * Badge reels need all shared facts whether or not it could be read.
 */
export function detailIssues(details, requirements = null) {
  const issues = {};
  const add = (key, issue) => { if (issue) issues[key] = issue; };
  const isReel = productTypeOf(details) === BADGE_HOLDER;
  const specs = isReel ? Object.fromEntries([...NUMBER_KEYS, ...TEXT_KEYS].map((key) => [key, { required: true }])) : requirements?.details || {};
  const hasDimension = DIMENSION_KEYS.some((key) => !isBlank(details[key]));
  for (const [key, spec] of Object.entries(specs)) {
    const required = spec.required || (hasDimension && DIMENSION_KEYS.includes(key));
    add(key, valueIssue(details[key], { ...spec, required, kind: NUMBER_KEYS.includes(key) ? "number" : "text" }));
  }
  for (const field of requirements?.fields || []) {
    const answers = details.attributes?.[field.attribute] || {};
    const isAnswered = field.inputs.some((input) => !isBlank(answers[input.path]));
    if (field.required || isAnswered) for (const input of field.inputs) add(answerKey(field.attribute, input.path), valueIssue(answers[input.path], { ...input, required: true }));
  }
  return issues;
}

/** Every reason the product facts can't be sent, in words. */
export function detailProblems(details, requirements) {
  const labels = { ...DETAIL_LABELS };
  for (const field of requirements?.fields || []) for (const input of field.inputs) labels[answerKey(field.attribute, input.path)] = input.label;
  return [
    ...(requirements?.unsupported || []).map(({ label }) => `Amazon requires "${label}" for this product type, and this page can't show that field. Finish this product in Seller Central.`),
    ...Object.entries(detailIssues(details, requirements)).map(([key, issue]) => `${labels[key] || key}: ${issue}`),
  ];
}
