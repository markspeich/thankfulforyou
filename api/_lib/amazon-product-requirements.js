// Reads Amazon's schema for a product type: which fields it requires, how to ask for them,
// and how to turn the answers back into the structure Amazon expects.
import { requiredAttributes } from "./amazon-schema-rules.js";
import { BADGE_HOLDER, DETAIL_KEYS_BY_ATTRIBUTE, isBlank, productTypeOf } from "../../src/amazon-product-details.js";

const AUTOMATIC = { marketplace_id: "ATVPDKIKX0DER", language_tag: "en_US" };
const MAX_DEPTH = 8;
const MAX_INPUTS = 12;
// Filled in from the rest of the draft, or the same for every product. An exemption replaces the barcode.
const APP_FILLED = new Set([
  "item_name", "product_description", "bullet_point", "brand", "country_of_origin", "batteries_required", "supplier_declared_dg_hz_regulation",
  "supplier_declared_has_product_identifier_exemption", "externally_assigned_product_identifier", "merchant_suggested_asin",
]);
// Not every type has these, and the ones that don't have nothing to declare.
const DROP_WHEN_UNKNOWN = ["country_of_origin", "batteries_required", "supplier_declared_dg_hz_regulation"];
const OFFER_ATTRIBUTE = /offer|fulfillment|inventory|quantity|price|availability|condition_type|merchant_shipping_group/i;
/** Whether an attribute belongs to the offer, which a new listing never sends. A pack's size is a product fact. */
export const isOfferAttribute = (name) => name !== "item_package_quantity" && OFFER_ATTRIBUTE.test(name);

// Which shared fact answers each part of an attribute. Anything in quotes is always sent as is.
const DETAIL_PATHS = {
  item_package_dimensions: Object.fromEntries(["length", "width", "height"].flatMap((side, index) => [[`${side}.value`, DETAIL_KEYS_BY_ATTRIBUTE.item_package_dimensions[index]], [`${side}.unit`, "'inches'"]])),
  item_package_weight: { value: "packageWeightOunces", unit: "'ounces'" },
  manufacturer: { value: "manufacturer" }, part_number: { value: "partNumber" }, special_feature: { value: "specialFeature" }, closure: { "type.value": "closureType" },
};

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
class UnsupportedField extends Error {}

function resolve(schema, node, depth = 0) {
  if (!isObject(node) || depth > MAX_DEPTH) throw new UnsupportedField();
  if (typeof node.$ref !== "string") return node;
  const name = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(node.$ref)?.[1];
  const { $ref: _ref, ...rest } = node;
  return { ...resolve(schema, schema.$defs?.[name], depth + 1), ...rest };
}
const typeOf = (node) => [node.type].flat().find((type) => type && type !== "null");

/** A single value. Amazon lists known answers in `enum`, and often allows free text beside them. */
function scalarOf(schema, node) {
  const alternatives = [...(node.anyOf || []), ...(node.oneOf || [])].map((entry) => resolve(schema, entry));
  const branches = [node, ...alternatives, ...(node.allOf || []).map((entry) => resolve(schema, entry))];
  const type = branches.map(typeOf).find(Boolean) || (branches.some((branch) => branch.enum) ? "string" : null);
  if (!["string", "number", "integer", "boolean"].includes(type)) return null;
  const options = new Map();
  for (const branch of branches) for (const [index, value] of (branch.enum || []).entries()) options.set(String(value), { value: String(value), label: String(branch.enumNames?.[index] ?? value), raw: value });
  if (type === "boolean" && !options.size) for (const [raw, label] of [[true, "Yes"], [false, "No"]]) options.set(String(raw), { value: String(raw), label, raw });
  const isFree = !node.enum && type !== "boolean" && (alternatives.length ? alternatives.some((branch) => !branch.enum) : !branches.some((branch) => branch.enum));
  const lengths = branches.map((branch) => branch.maxLength).filter(Number.isInteger);
  return { kind: type === "string" || type === "boolean" ? "text" : type, options: [...options.values()], isClosed: !isFree, maxLength: Math.min(2000, ...(lengths.length ? [Math.max(...lengths)] : [])) };
}

/** The parts of an object that need an answer. */
function partsOf(node) {
  const properties = isObject(node.properties) ? node.properties : {};
  const required = (node.required || []).filter((name) => !(name in AUTOMATIC));
  const known = Object.keys(properties).filter((name) => !(name in AUTOMATIC));
  // When Amazon marks no part as required, the main one is asked for: closure has a type, most others a value.
  const main = known.length === 1 ? known[0] : ["value", "type"].find((name) => known.includes(name));
  const names = required.length ? required : main ? [main] : [];
  if (!names.length || names.some((name) => !properties[name])) throw new UnsupportedField();
  return names.map((name) => [name, properties[name]]);
}

/** Visits every single value inside an attribute and rebuilds the structure around the results. */
function mapValues(schema, source, visit, path = [], titles = []) {
  if (path.length > MAX_DEPTH) throw new UnsupportedField();
  const node = resolve(schema, source);
  const type = typeOf(node);
  if (type === "array") {
    if (Math.max(node.minItems || 0, node.minUniqueItems || 0) > 1) throw new UnsupportedField();
    return [mapValues(schema, node.items, visit, path, titles)];
  }
  if (type === "object") {
    const result = Object.fromEntries(partsOf(node).map(([name, child]) => [name, mapValues(schema, child, visit, [...path, name], [...titles, resolve(schema, child).title || name.replaceAll("_", " ")])]));
    for (const [name, value] of Object.entries(AUTOMATIC)) if (node.properties[name]) result[name] = value;
    return result;
  }
  const scalar = path.length ? scalarOf(schema, node) : null;
  if (!scalar) throw new UnsupportedField();
  return visit(path.join("."), scalar, titles);
}

function inputsOf(schema, attribute, label) {
  const inputs = [];
  mapValues(schema, schema.properties[attribute], (path, { options, ...scalar }, titles) => { inputs.push({ path, titles, options: options.map(({ value, label: name }) => ({ value, label: name })), ...scalar }); });
  if (!inputs.length || inputs.length > MAX_INPUTS) throw new UnsupportedField();
  return inputs.map(({ titles, ...input }) => ({ ...input, label: inputs.length === 1 ? label : `${label}: ${titles.join(", ")}` }));
}
function attempt(read) {
  try { return read(); } catch (error) { if (error instanceof UnsupportedField) return null; throw error; }
}

/** The shared facts an attribute can take, or null when its structure for this type is different. */
function sharedDetails(attribute, inputs) {
  const paths = DETAIL_PATHS[attribute];
  if (!paths || !inputs) return null;
  const details = {};
  for (const input of inputs) {
    const key = paths[input.path];
    if (!key) return null;
    if (key.startsWith("'")) { if (input.isClosed && !input.options.some((option) => option.value === key.slice(1, -1))) return null; }
    else details[key] = { options: input.options, isClosed: input.isClosed, maxLength: Math.min(200, input.maxLength) };
  }
  return Object.keys(details).length ? details : null;
}

const MAX_ROUNDS = 5;
/**
 * What the draft page has to ask for this type. `include` names optional fields to show as well.
 * `payload` and `details` are the draft so far: one answer can make Amazon require another field.
 */
export function describeRequirements(definitions, { include = [], payload = { attributes: {} }, details = { productType: definitions.productType } } = {}) {
  let requirements;
  let current = payload.attributes;
  let before = "";
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const required = requiredAttributes(definitions.schema, current);
    const names = [...required].sort().join();
    if (requirements && names === before) break;
    before = names;
    requirements = describeFields(definitions, required, include);
    current = applyRequirements({ payload, details: { ...details, productType: definitions.productType }, definitions, requirements }).attributes;
  }
  return requirements;
}

function describeFields(definitions, required, include) {
  const { schema, productType } = definitions;
  const isReel = productType === BADGE_HOLDER;
  const details = {}; const fields = []; const unsupported = [];
  for (const attribute of new Set([...Object.keys(DETAIL_PATHS), ...required, ...include])) {
    const property = schema.properties[attribute];
    const isRequired = required.has(attribute);
    if (APP_FILLED.has(attribute) || /image_locator/.test(attribute) || (!property && !isRequired)) continue;
    // Badge reels ask for all shared facts and send them the way Amazon has always accepted.
    if (isReel && DETAIL_PATHS[attribute]) continue;
    const label = property?.title || attribute.replaceAll("_", " ");
    const inputs = property && !isOfferAttribute(attribute) ? attempt(() => inputsOf(schema, attribute, label)) : null;
    const shared = sharedDetails(attribute, inputs);
    if (shared) for (const [key, spec] of Object.entries(shared)) details[key] = { ...spec, required: isRequired };
    else if (inputs && (isRequired || include.includes(attribute))) fields.push({ attribute, label, help: typeof property.description === "string" ? property.description.slice(0, 500) : "", required: isRequired && !isReel, inputs });
    // Amazon's own check decides for badge reels, so a new rule never blocks them here.
    else if (isRequired && !inputs && !isReel) unsupported.push({ attribute, label });
  }
  return { productType, details, fields, unsupported };
}

/** Adds the product facts to a payload in the structure Amazon's schema asks for. */
export function applyRequirements({ payload, details, definitions, requirements }) {
  const { schema } = definitions;
  const attributes = { ...payload.attributes };
  const build = (attribute, answer) => mapValues(schema, schema.properties[attribute], (path, { kind, options }) => {
    const value = String(answer(path) ?? "").trim();
    const option = options.find((entry) => entry.value === value);
    return option ? option.raw : kind === "text" ? value : Number(value);
  });
  if (productTypeOf(details) !== BADGE_HOLDER) {
    for (const name of DROP_WHEN_UNKNOWN) if (!schema.properties[name]) delete attributes[name];
    for (const [attribute, paths] of Object.entries(DETAIL_PATHS)) {
      const keys = DETAIL_KEYS_BY_ATTRIBUTE[attribute];
      if (keys.every((key) => requirements.details[key] && !isBlank(details[key]))) attributes[attribute] = build(attribute, (path) => (paths[path].startsWith("'") ? paths[path].slice(1, -1) : details[paths[path]]));
    }
  }
  for (const { attribute, inputs } of requirements.fields) {
    const answers = details.attributes?.[attribute] || {};
    if (inputs.every(({ path }) => !isBlank(answers[path]))) attributes[attribute] = build(attribute, (path) => answers[path]);
  }
  return { ...payload, attributes };
}
