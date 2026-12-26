// Finds which attributes an Amazon product schema requires for one listing. Amazon puts most
// requirements in conditions, for example "unless this groups variations", so the conditions are
// checked against what the listing would send. Only the JSON Schema words Amazon uses are known here.

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const MAX_DEPTH = 40;

function follow(schema, node) {
  const name = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(node.$ref || "")?.[1];
  return name ? schema.$defs?.[name] : null;
}
const TYPES = {
  array: Array.isArray, object: isObject, string: (value) => typeof value === "string", boolean: (value) => typeof value === "boolean",
  number: (value) => typeof value === "number", integer: Number.isInteger, null: (value) => value === null,
};

/** Whether `value` satisfies a condition. Words this doesn't know are ignored, as JSON Schema does. */
function matches(schema, node, value, depth = 0) {
  if (typeof node === "boolean") return node;
  if (!isObject(node) || depth > MAX_DEPTH) return true;
  const check = (child, target) => matches(schema, child, target, depth + 1);
  if (node.$ref && !check(follow(schema, node), value)) return false;
  if (node.type && ![node.type].flat().some((type) => TYPES[type]?.(value) ?? true)) return false;
  if ("const" in node && !same(node.const, value)) return false;
  if (Array.isArray(node.enum) && !node.enum.some((entry) => same(entry, value))) return false;
  if (isObject(value)) {
    if (list(node.required).some((name) => !(name in value))) return false;
    if (Object.entries(node.properties || {}).some(([name, child]) => name in value && !check(child, value[name]))) return false;
  }
  if (Array.isArray(value)) {
    if (value.length < (node.minItems ?? 0) || value.length > (node.maxItems ?? Infinity)) return false;
    if (node.items && value.some((entry) => !check(node.items, entry))) return false;
    if (node.contains && !value.some((entry) => check(node.contains, entry))) return false;
  }
  if (node.not !== undefined && check(node.not, value)) return false;
  if (list(node.allOf).some((child) => !check(child, value))) return false;
  if (node.anyOf && !list(node.anyOf).some((child) => check(child, value))) return false;
  if (node.oneOf && list(node.oneOf).filter((child) => check(child, value)).length !== 1) return false;
  if (node.if !== undefined) {
    const branch = check(node.if, value) ? node.then : node.else;
    if (branch !== undefined && !check(branch, value)) return false;
  }
  return true;
}

/**
 * Names of the attributes required for a listing with these attributes. A rule that is met by any
 * one of several attributes is left to Amazon's own check, because it does not name one.
 */
export function requiredAttributes(schema, attributes) {
  const names = new Set();
  const collect = (node, depth = 0) => {
    if (!isObject(node) || depth > MAX_DEPTH) return;
    if (node.$ref) collect(follow(schema, node), depth + 1);
    for (const name of list(node.required)) names.add(name);
    for (const [name, needed] of Object.entries(node.dependentRequired || {})) if (name in attributes) for (const other of list(needed)) names.add(other);
    for (const child of list(node.allOf)) collect(child, depth + 1);
    for (const options of [node.anyOf, node.oneOf]) if (list(options).length === 1) collect(options[0], depth + 1);
    if (node.if !== undefined) collect(matches(schema, node.if, attributes) ? node.then : node.else, depth + 1);
  };
  collect(schema);
  return names;
}
