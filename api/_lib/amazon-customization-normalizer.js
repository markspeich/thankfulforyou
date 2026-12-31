import { findBadgeReelTypeCandidate, resolveBadgeReelTypeId } from "../../src/badge-reel-types.js";

const MAX_NOTES_LENGTH = 1000;
const URL_PATTERN = /^(?:https?:)?\/\//i;
const DATA_URL_PATTERN = /^data:/i;
const ASSET_VALUE_PATTERN = /(?:^|[\\/])[^\s]+\.(?:avif|gif|jpe?g|png|svg|webp)(?:[?#].*)?$/i;
const SVG_PATTERN = /<svg\b|<path\b|<g\b/i;
const EXCLUDED_LABEL_PATTERN = /(?:\b(?:url|preview|layout|placement|position|asset|image|svg|filename|filepath|file path)\b|\bid\b|identifier|uuid|guid)/i;
const METADATA_NODE_TYPE_PATTERN = /(?:preview|render(?:ed)?|layout|asset|image|svg|thumbnail|placement)/i;
const NOTE_CONTROL_PATTERN = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g;
const ITEM_ID_CONTROL_PATTERN = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/;

function normalizedString(value) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function noteText(value) {
  return normalizedString(value).replace(NOTE_CONTROL_PATTERN, " ").replace(/ {2,}/g, " ").trim();
}

function normalizedItemId(value) {
  const itemId = normalizedString(value);
  if (!itemId || ITEM_ID_CONTROL_PATTERN.test(itemId)) {
    throw new TypeError("Amazon order item ID is required and cannot contain control characters");
  }
  return itemId;
}

function firstNonBlank(...values) {
  return values.find((value) => normalizedString(value));
}

function decodedValue(value) {
  let decoded = value;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return decoded;
}


function classifyField(name, value) {
  const normalizedName = normalizedString(name);
  const normalizedValue = normalizedString(value);
  const decoded = decodedValue(normalizedValue);
  if (!normalizedName || !normalizedValue) return { response: null, rejected: "blank" };
  if (normalizedName.startsWith("^")) return { response: null, rejected: "internal" };
  if (EXCLUDED_LABEL_PATTERN.test(normalizedName)) return { response: null, rejected: "metadata_label" };
  if (URL_PATTERN.test(normalizedValue) || DATA_URL_PATTERN.test(normalizedValue) || DATA_URL_PATTERN.test(decoded)) {
    return { response: null, rejected: "url" };
  }
  if (ASSET_VALUE_PATTERN.test(decoded)) return { response: null, rejected: "asset" };
  if (SVG_PATTERN.test(decoded)) return { response: null, rejected: "markup" };
  return { response: { name: normalizedName, value: normalizedValue }, rejected: null };
}

function field(name, value) {
  return classifyField(name, value).response;
}

function configurationCandidate(name, value) {
  return {
    kind: "configuration",
    rawName: normalizedString(name),
    rawValue: normalizedString(value),
    ...classifyField(name, value),
  };
}

function documentRoot(document) {
  return document?.customizationData && typeof document.customizationData === "object"
    ? document.customizationData
    : document;
}

function v3Surfaces(document) {
  const embedded = document?.customizationData;
  const version = document?.["version3.0"] ?? document?.version3
    ?? embedded?.["version3.0"] ?? embedded?.version3;
  const surfaces = version?.customizationInfo?.surfaces;
  return Array.isArray(surfaces) ? surfaces : [];
}

function v3Areas(document) {
  return v3Surfaces(document).flatMap((surface) => Array.isArray(surface?.areas) ? surface.areas : []);
}

function v3Candidates(document) {
  return v3Areas(document).map((area) => {
    const type = normalizedString(area?.customizationType).toLowerCase();
    if (type.includes("text")) {
      return {
        kind: "text",
        fontName: normalizedString(area?.fontFamily),
        ...classifyField(area?.label, firstNonBlank(area?.text, area?.displayValue)),
      };
    }
    if (type.includes("option") || area?.optionValue != null) {
      return configurationCandidate(area?.label, firstNonBlank(area?.optionValue, area?.displayValue));
    }
    return { kind: "unsupported", response: null, rejected: "unsupported" };
  });
}

function legacyNodes(document) {
  const root = documentRoot(document);
  const containers = [
    root?.nodes,
    root?.customizationNodes,
    root?.customizations,
    root?.customizationInfo?.nodes,
    root?.customizationInfo?.customizations,
  ];
  const nodes = [];
  const seen = new Set();
  function visit(children) {
    for (const node of Array.isArray(children) ? children : []) {
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);
      if (METADATA_NODE_TYPE_PATTERN.test(normalizedString(node.type))) continue;
      if (typeof node.type === "string") nodes.push(node);
      for (const nested of [node.children, node.nodes, node.areas]) visit(nested);
    }
  }
  for (const container of containers) visit(container);
  return nodes;
}

function legacyCandidates(document) {
  const root = documentRoot(document);
  return legacyNodes(root).map((node) => {
    const type = normalizedString(node.type).toLowerCase();
    if (type.includes("text")) {
      return { kind: "text", ...classifyField(node.label, firstNonBlank(node.text, node.value, node.displayValue)) };
    }
    if (type.includes("option")) {
      return configurationCandidate(node.label, firstNonBlank(node.optionSelection?.label, node.optionValue, node.displayValue));
    }
    return { kind: "unsupported", response: null, rejected: "unsupported" };
  });
}

function deduplicateAcceptedCandidates(candidates) {
  const seen = new Set();
  return candidates.filter((candidate) => {
    if (!candidate.response) return true;
    const key = `${candidate.kind}\u0000${candidate.response.name}\u0000${candidate.response.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function hasV3SurfaceContainer(document) {
  const embedded = document?.customizationData;
  const version = document?.["version3.0"] ?? document?.version3
    ?? embedded?.["version3.0"] ?? embedded?.version3;
  return Array.isArray(version?.customizationInfo?.surfaces);
}

function classifiedCustomization(document) {
  const surfaces = v3Surfaces(document);
  const areas = v3Areas(document);
  if (areas.length) {
    return {
      format: "v3",
      surfaceCount: surfaces.length,
      areaCount: areas.length,
      candidates: v3Candidates(document),
    };
  }

  const legacy = deduplicateAcceptedCandidates(legacyCandidates(document));
  if (legacy.length) {
    return { format: "legacy", surfaceCount: 0, areaCount: 0, candidates: legacy };
  }
  if (hasV3SurfaceContainer(document)) {
    return { format: "v3", surfaceCount: surfaces.length, areaCount: 0, candidates: [] };
  }
  return {
    format: isEmptyCustomizationDocument(document) ? "empty" : "unknown",
    surfaceCount: 0,
    areaCount: 0,
    candidates: [],
  };
}

function fieldsFromCandidates(candidates) {
  const freeTextFields = [];
  const configurationFields = [];
  for (const candidate of candidates) {
    if (candidate.kind === "text" && candidate.response) freeTextFields.push(candidate.response);
    if (candidate.kind === "configuration" && candidate.response) configurationFields.push(candidate.response);
  }
  return { freeTextFields, configurationFields };
}

export function extractAmazonCustomizationFields(document) {
  return fieldsFromCandidates(classifiedCustomization(document).candidates);
}

function summaryLabel(name) {
  return normalizedString(name)
    .replace(NOTE_CONTROL_PATTERN, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function emptySummary(format) {
  return {
    format,
    surfaceCount: 0,
    areaCount: 0,
    candidateNodeCount: 0,
    acceptedTextCount: 0,
    acceptedConfigurationCount: 0,
    acceptedLabels: [],
    rejectedCounts: {},
  };
}

function isEmptyCustomizationDocument(document) {
  const seen = new Set();
  let current = document;
  for (let depth = 0; depth < 256; depth += 1) {
    if (current == null) return true;
    if (typeof current !== "object" || Array.isArray(current) || seen.has(current)) return false;
    seen.add(current);
    const keys = Object.keys(current);
    if (keys.length === 0) return true;
    if (keys.length !== 1 || keys[0] !== "customizationData") return false;
    current = current.customizationData;
  }
  return false;
}

export function summarizeAmazonCustomization(document) {
  const classified = classifiedCustomization(document);
  const summary = emptySummary(classified.format);
  summary.surfaceCount = classified.surfaceCount;
  summary.areaCount = classified.areaCount;
  const candidates = classified.candidates;
  summary.candidateNodeCount = candidates.length;
  for (const candidate of candidates) {
    if (candidate.kind === "text" && candidate.response) summary.acceptedTextCount += 1;
    if (candidate.kind === "configuration" && candidate.response) summary.acceptedConfigurationCount += 1;
    if (candidate.response) {
      const label = summaryLabel(candidate.response.name);
      if (label && summary.acceptedLabels.length < 40) summary.acceptedLabels.push(label);
    } else if (candidate.rejected) {
      summary.rejectedCounts[candidate.rejected] = (summary.rejectedCounts[candidate.rejected] ?? 0) + 1;
    }
  }
  return summary;
}

function fontFieldBase(name) {
  const match = normalizedString(name).match(/^(.*?)(?:\s+font)$/i);
  return match ? match[1].trim().toLowerCase() : null;
}

function customerFontData(freeTextFields, configurationFields, candidates = []) {
  const textFields = freeTextFields.filter((response) => fontFieldBase(response.name) == null);
  const textCandidates = candidates.filter(
    (candidate) => candidate.kind === "text"
      && candidate.response
      && fontFieldBase(candidate.response.name) == null,
  );
  const fontFields = [...freeTextFields, ...configurationFields]
    .map((response) => ({ response, base: fontFieldBase(response.name) }))
    .filter(({ base }) => base != null);
  const customerFontSelections = textFields.flatMap((response, lineIndex) => {
    const base = response.name.trim().toLowerCase();
    const selection = textCandidates[lineIndex]?.fontName
      || fontFields.find((candidate) => candidate.base === base)?.response.value;
    return selection ? [{ lineIndex, name: selection }] : [];
  });
  return { textFields, customerFontSelections };
}

/** Customer choices that normalizeShipStationItem reads into no field: not text, color, badge reel or a line's font. */
function unmatchedFields(freeTextFields, configurationFields) {
  const label = (response) => response.name.trim().toLowerCase();
  const textLabels = new Set(freeTextFields.filter((response) => fontFieldBase(response.name) == null).map(label));
  const color = configurationFields.find((response) => label(response) === "color");
  const badgeReel = configurationFields.find((response) => ["badge reel", "badge reel type"].includes(label(response)));
  return [...freeTextFields, ...configurationFields].filter((response) => {
    const fontBase = fontFieldBase(response.name);
    if (fontBase != null) return !textLabels.has(fontBase);
    if (freeTextFields.includes(response) || response === color) return false;
    return !(response === badgeReel && resolveBadgeReelTypeId(response.value));
  });
}

const TITLE_PREFIX = "Amazon Customization -- ";
const ALL_ITEMS_HEADER = `${TITLE_PREFIX}All Items`;
const LEGACY_ITEM_MARKER_PATTERN = /^Amazon Order Item: /;

// Notes already written by an earlier import start a line with the customization
// title (or, for notes written before Dec 2026, an item marker line).
function hasAmazonCustomizationNotes(notes) {
  return String(notes).split(/\r?\n/).some((line) => (
    line.startsWith(TITLE_PREFIX) || LEGACY_ITEM_MARKER_PATTERN.test(line)
  ));
}

function noteLines(fields) {
  return fields
    .map((response) => field(response?.name, response?.value))
    .filter(Boolean)
    .map((response) => ({ name: noteText(response.name), value: noteText(response.value) }))
    .filter((response) => response.name && response.value)
    .map((response) => `${response.name}: ${response.value}`);
}

function titleLine(productTitle) {
  const title = noteText(productTitle);
  if (!title) throw new TypeError("Amazon product title is required");
  return `${TITLE_PREFIX}${title}`;
}

export function buildAmazonNoteBlock({ productTitle, fields = [] }) {
  return [titleLine(productTitle), ...noteLines(fields)].join("\n");
}

// Compact form, used only when the full per-item blocks do not fit: the product
// title and every note line shared by all customized items are written once in
// a header instead of being repeated in each item block.
export function buildCompactAmazonNoteBlocks(items = []) {
  const titles = items.map((item) => titleLine(item.productTitle));
  const linesByItem = items.map((item) => noteLines(item.fields ?? []));
  const sharedTitle = titles.every((title) => title === titles[0]);
  const sharedLines = (linesByItem[0] ?? []).filter((line, index, lines) => (
    lines.indexOf(line) === index && linesByItem.every((itemLines) => itemLines.includes(line))
  ));
  if (items.length < 2 || (!sharedTitle && sharedLines.length === 0)) {
    return items.map((item) => buildAmazonNoteBlock(item));
  }
  const shared = new Set(sharedLines);
  return [
    [sharedTitle ? titles[0] : ALL_ITEMS_HEADER, ...sharedLines].join("\n"),
    ...items.map((item, index) => [
      ...(sharedTitle ? [] : [titles[index]]),
      ...linesByItem[index].filter((line) => !shared.has(line)),
    ].join("\n")).filter(Boolean),
  ];
}

// Appends one block per customized item, each with all of that item's
// customization lines. Only when that would exceed the ShipStation limit are
// shared lines consolidated. Notes that already hold Amazon customization are
// left unchanged so retries do not duplicate content.
export function appendAmazonNoteBlocks({ existingNotes = "", items = [], maxLength = MAX_NOTES_LENGTH }) {
  const notes = typeof existingNotes === "string" ? existingNotes : "";
  if (!items.length || hasAmazonCustomizationNotes(notes)) return { notes, appended: false };
  const combine = (blocks) => {
    const appended = blocks.join("\n\n");
    return notes ? `${notes}\n\n${appended}` : appended;
  };
  const full = combine(items.map((item) => buildAmazonNoteBlock(item)));
  if (full.length <= maxLength) return { notes: full, appended: true };
  const compact = combine(buildCompactAmazonNoteBlocks(items));
  if (compact.length > maxLength) throw new RangeError(`ShipStation notes exceed ${maxLength} characters`);
  return { notes: compact, appended: true };
}

const CUSTOMIZED_URL_OPTION = "CustomizedURL";

// Customization fields as ShipStation item options ({ name, value }), so the
// packing slip prints them under the line item they belong to.
export function buildAmazonItemOptions(fields = []) {
  return fields
    .map((response) => field(response?.name, response?.value))
    .filter(Boolean)
    .map((response) => ({ name: noteText(response.name), value: noteText(response.value) }))
    .filter((response) => response.name && response.value);
}

// Returns a copy of the shipment items in which each customized item carries
// its customization fields as options. Options with the same name are replaced,
// so a repeat run does not duplicate them. When removeCustomizedUrl is true the
// CustomizedURL option is dropped too, so the download link is not printed.
// `changed` is false when the items already hold exactly these options.
export function applyAmazonItemOptions({ items = [], optionsByIndex = new Map(), removeCustomizedUrl = false }) {
  let changed = false;
  const updated = items.map((item, index) => {
    const additions = optionsByIndex.get(index);
    if (!additions?.length || !item || typeof item !== "object") return item;
    const existing = Array.isArray(item.options) ? item.options : [];
    const added = new Set(additions.map((option) => option.name.toLowerCase()));
    const kept = existing.filter((option) => {
      const name = String(option?.name ?? "");
      if (removeCustomizedUrl && name === CUSTOMIZED_URL_OPTION) return false;
      return !added.has(name.toLowerCase());
    });
    const options = [...kept, ...additions.map((option) => ({ name: option.name, value: option.value }))];
    const same = options.length === existing.length && options.every((option, position) => (
      option?.name === existing[position]?.name && option?.value === existing[position]?.value
    ));
    if (same) return item;
    changed = true;
    return { ...item, options };
  });
  return { items: updated, changed };
}

function sourceString(value) { return value == null ? "" : String(value).trim(); }

function structuredUnitPrice(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const amount = typeof value.amount === "number"
    ? (Number.isFinite(value.amount) ? String(value.amount) : "")
    : (typeof value.amount === "string" ? value.amount.trim() : "");
  const currency = typeof value.currency === "string" ? value.currency.trim() : "";
  if (!amount && !currency) return null;
  return {
    ...(amount ? { amount } : {}),
    ...(currency ? { currency } : {}),
  };
}

function orderNumber(shipment) {
  return sourceString(
    shipment?.amazon_order_id
      ?? shipment?.shipment_number
      ?? shipment?.external_shipment_id
      ?? shipment?.external_order_id
      ?? shipment?.order_number,
  );
}

export function normalizeShipStationItem({ shipment = {}, item = {}, customization = {} }) {
  const classified = classifiedCustomization(customization);
  const { freeTextFields, configurationFields } = fieldsFromCandidates(classified.candidates);
  const { textFields, customerFontSelections } = customerFontData(
    freeTextFields,
    configurationFields,
    classified.candidates,
  );
  const color = configurationFields.find(
    (response) => response.name.toLowerCase() === "color",
  );
  const badgeReelType = findBadgeReelTypeCandidate(
    classified.candidates.filter(
      (candidate) => candidate.kind === "configuration" && !candidate.rawName.startsWith("^"),
    ),
    { label: "rawName", value: "rawValue" },
  );
  const unmatchedOptions = unmatchedFields(freeTextFields, configurationFields);
  const orderItemId = normalizedItemId(item.external_order_item_id);
  const text = textFields.map((response) => response.value).join("\n");
  const price = structuredUnitPrice(item.unit_price);
  return {
    id: `amazon-order-item:${orderItemId}`,
    text,
    source: {
      marketplace: "amazon",
      orderNumber: orderNumber(shipment),
      buyerName: sourceString(shipment?.ship_to?.name),
      transactionId: orderItemId,
      amazonOrderItemId: orderItemId,
      shipStationShipmentId: sourceString(shipment.shipment_id),
      listingId: sourceString(item.asin) || sourceString(item.sku),
      sku: sourceString(item.sku),
      listingTitle: sourceString(item.name),
      listingImageUrl75x75: sourceString(item.image_url),
      quantity: sourceString(item.quantity || 1),
      colorName: sourceString(color?.value),
      ...(badgeReelType?.id ? { badgeReelTypeId: badgeReelType.id } : {}),
      badgeReelTypeCandidate: { present: Boolean(badgeReelType), id: badgeReelType?.id ?? null },
      shipByDate: sourceString(shipment.ship_by_date),
      ...(sourceString(shipment.payment_date ?? shipment.created_at)
        ? { orderDate: sourceString(shipment.payment_date ?? shipment.created_at) }
        : {}),
      ...(price ? { price } : {}),
      personalizationResponses: [...freeTextFields, ...configurationFields],
      ...(unmatchedOptions.length ? { unmatchedOptions } : {}),
      ...(customerFontSelections.length ? { customerFontSelections } : {}),
      customizationNeeded: textFields.length === 0,
    },
  };
}
