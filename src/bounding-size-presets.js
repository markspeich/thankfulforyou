const MM_PER_INCH = 25.4;
export const MAX_SIZE_GUIDE_NAME_LENGTH = 80;

export const DEFAULT_BOUNDING_SIZE_PRESET_ID = "size-2-2x1-5";
// Pseudo size guide for listings with no personalized text (e.g. a fixed design only).
// It has no geometry: the preview draws no guide and the design text is ignored.
// It is never stored in size_guides; the database keeps it as a separate flag.
export const NO_SIZE_GUIDE_ID = "none";
export const NO_SIZE_GUIDE_LABEL = "None";

const BUILT_IN_BOUNDING_SIZE_PRESETS = Object.freeze([
  {
    id: DEFAULT_BOUNDING_SIZE_PRESET_ID,
    label: "2.2 x 1.5 in",
    max: { widthIn: 2.2, heightIn: 1.5 },
    min: { widthIn: 1.6, heightIn: 1.1 },
    circleDiameterIn: 1.25,
  },
]);
const BUILT_IN_BOUNDING_SIZE_PRESET_IDS = new Set(BUILT_IN_BOUNDING_SIZE_PRESETS.map((preset) => preset.id));

let boundingSizePresets = normalizeBoundingSizePresetDefinitions();

function toMm(inches) {
  return Number(inches) * MM_PER_INCH;
}

function cloneDefinition(definition) {
  const clone = {
    id: definition.id,
    label: definition.label,
    max: { ...definition.max },
    min: { ...definition.min },
  };

  if (definition.name) {
    clone.name = definition.name;
  }

  if (Number.isFinite(definition.circleDiameterIn)) {
    clone.circleDiameterIn = definition.circleDiameterIn;
  }

  return clone;
}

function assertPositiveNumber(value, fieldName) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new Error(`${fieldName} must be greater than 0.`);
  }

  return numeric;
}

function isBlankValue(value) {
  return value === undefined || value === null || value === "";
}

function assertOptionalPositiveNumber(value, fallback, fieldName) {
  if (isBlankValue(value)) {
    return fallback;
  }

  return assertPositiveNumber(value, fieldName);
}

export function normalizeSizeGuideName(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

// Operator-facing label: "Name (W x H)" when the guide has a name, otherwise just the dimensions.
export function formatBoundingSizePresetDisplayLabel(definition = {}) {
  const dimensions = String(definition.label ?? "").trim();
  const name = normalizeSizeGuideName(definition.name);
  if (!name) {
    return dimensions;
  }

  return dimensions ? `${name} (${dimensions})` : name;
}

function resolveDefinition(definition) {
  const circleDiameterIn = Number.isFinite(definition.circleDiameterIn) ? definition.circleDiameterIn : null;

  return {
    id: definition.id,
    label: definition.label,
    name: definition.name || "",
    displayLabel: formatBoundingSizePresetDisplayLabel(definition),
    maxWidthMm: toMm(definition.max.widthIn),
    maxHeightMm: toMm(definition.max.heightIn),
    minWidthMm: toMm(definition.min.widthIn),
    minHeightMm: toMm(definition.min.heightIn),
    maxWidthIn: definition.max.widthIn,
    maxHeightIn: definition.max.heightIn,
    minWidthIn: definition.min.widthIn,
    minHeightIn: definition.min.heightIn,
    circleDiameterIn,
    circleDiameterMm: circleDiameterIn === null ? null : toMm(circleDiameterIn),
  };
}

export function buildBoundingSizePresetFingerprint(presetId) {
  if (isNoSizeGuideId(presetId)) {
    return NO_SIZE_GUIDE_ID;
  }

  const guide = resolveBoundingSizePreset(presetId);
  return [
    guide.id,
    guide.maxWidthIn,
    guide.maxHeightIn,
    guide.minWidthIn,
    guide.minHeightIn,
    guide.circleDiameterIn ?? "",
  ].join("|");
}

export function normalizeBoundingSizePresetDefinition(definition = {}) {
  const id = String(definition.id ?? "").trim();
  const label = String(definition.label ?? "").trim();
  const name = normalizeSizeGuideName(definition.name);
  const maxWidthIn = assertPositiveNumber(definition.max?.widthIn, "Maximum width");
  const maxHeightIn = assertPositiveNumber(definition.max?.heightIn, "Maximum height");
  const minWidthIn = assertOptionalPositiveNumber(definition.min?.widthIn, maxWidthIn, "Minimum width");
  const minHeightIn = assertOptionalPositiveNumber(definition.min?.heightIn, maxHeightIn, "Minimum height");

  if (!/^size-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error("Size guide id must start with size- and contain only lowercase letters, numbers, and hyphens.");
  }
  if (!label) {
    throw new Error("Size guide name is required.");
  }
  if (name.length > MAX_SIZE_GUIDE_NAME_LENGTH) {
    throw new Error(`Size guide name must be ${MAX_SIZE_GUIDE_NAME_LENGTH} characters or fewer.`);
  }
  if (minWidthIn > maxWidthIn) {
    throw new Error("Minimum width cannot be larger than maximum width.");
  }
  if (minHeightIn > maxHeightIn) {
    throw new Error("Minimum height cannot be larger than maximum height.");
  }

  const normalized = {
    id,
    label,
    max: { widthIn: maxWidthIn, heightIn: maxHeightIn },
    min: { widthIn: minWidthIn, heightIn: minHeightIn },
  };

  if (name) {
    normalized.name = name;
  }

  if (definition.circleDiameterIn !== undefined && definition.circleDiameterIn !== null && definition.circleDiameterIn !== "") {
    normalized.circleDiameterIn = assertPositiveNumber(definition.circleDiameterIn, "Circle diameter");
  }

  return normalized;
}

export function normalizeBoundingSizePresetDefinitions(definitions = []) {
  const normalizedById = new Map(
    BUILT_IN_BOUNDING_SIZE_PRESETS.map((preset) => [preset.id, normalizeBoundingSizePresetDefinition(preset)]),
  );

  definitions.forEach((definition) => {
    const normalized = normalizeBoundingSizePresetDefinition(definition);
    normalizedById.set(normalized.id, normalized);
  });

  return [...normalizedById.values()];
}

export function setBoundingSizePresetDefinitions(definitions = []) {
  boundingSizePresets = normalizeBoundingSizePresetDefinitions(definitions);
}

export function setBoundingSizePresetDefinitionsForTests(definitions = []) {
  setBoundingSizePresetDefinitions(definitions);
}

export function getBoundingSizePresetDefinitions() {
  return boundingSizePresets.map((preset) => cloneDefinition(preset));
}

export function getBoundingSizePresetOptions() {
  return [
    ...boundingSizePresets.map((preset) => ({
      id: preset.id,
      label: formatBoundingSizePresetDisplayLabel(preset),
    })),
    { id: NO_SIZE_GUIDE_ID, label: NO_SIZE_GUIDE_LABEL },
  ];
}

export function isNoSizeGuideId(presetId) {
  return presetId === NO_SIZE_GUIDE_ID;
}

export function isValidBoundingSizePresetId(presetId) {
  return isNoSizeGuideId(presetId) || boundingSizePresets.some((preset) => preset.id === presetId);
}

export function isBuiltInBoundingSizePresetId(presetId) {
  return BUILT_IN_BOUNDING_SIZE_PRESET_IDS.has(presetId);
}

function resolveNoSizeGuide() {
  return {
    id: NO_SIZE_GUIDE_ID,
    label: NO_SIZE_GUIDE_LABEL,
    name: "",
    displayLabel: NO_SIZE_GUIDE_LABEL,
    isNone: true,
    maxWidthMm: 0,
    maxHeightMm: 0,
    minWidthMm: 0,
    minHeightMm: 0,
    maxWidthIn: 0,
    maxHeightIn: 0,
    minWidthIn: 0,
    minHeightIn: 0,
    circleDiameterIn: null,
    circleDiameterMm: null,
  };
}

export function resolveBoundingSizePreset(presetId) {
  if (isNoSizeGuideId(presetId)) {
    return resolveNoSizeGuide();
  }

  const definition = boundingSizePresets.find((preset) => preset.id === presetId)
    || boundingSizePresets.find((preset) => preset.id === DEFAULT_BOUNDING_SIZE_PRESET_ID);

  return resolveDefinition(definition);
}
