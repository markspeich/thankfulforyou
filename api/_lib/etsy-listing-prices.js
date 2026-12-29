// Prices of an Etsy listing. Etsy keeps them in the listing's inventory: every combination of its options with a
// price, quantity and SKU. A save replaces all of it, so everything that is not being changed is sent back as it was.
import { normalizeImportedText } from "../../src/etsy-import.js";
import { listingError } from "./listing-store.js";

const PREFIX = "price";
const MIN_CENTS = 20;
const MAX_CENTS = 5_000_000;
const ON_PROPERTY = ["price_on_property", "quantity_on_property", "sku_on_property", "readiness_state_on_property"];

const list = (value) => (Array.isArray(value) ? value : []);
const present = (entries) => list(entries).filter((entry) => entry && typeof entry === "object" && !entry.is_deleted);
const toCents = (price) => (Number(price?.divisor) > 0 && Number.isFinite(Number(price.amount)) ? Math.round((Number(price.amount) / Number(price.divisor)) * 100) : null);
const words = (property) => list(property.values).map((value) => normalizeImportedText(value));
const dollars = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

export const isPriceField = (id) => id === PREFIX || id.startsWith(`${PREFIX}:`);
export const hasPrices = (changes) => changes.some((change) => isPriceField(change.field));

/** The options that set a product's price, as a field ID. One price for the whole listing is just `price`. */
function priceKey(inventory, product) {
  const pricing = list(inventory.price_on_property).map(Number);
  const properties = list(product.property_values).filter((property) => pricing.includes(Number(property.property_id)));
  const names = properties.map((property) => `${property.property_id}=${words(property).join("/")}`).sort();
  return { id: [PREFIX, ...(names.length ? [names.join("|")] : [])].join(":"), label: ["Price", ...(properties.length ? [properties.map((property) => words(property).join("/")).join(", ")] : [])].join(": ") };
}

/** One field for each price of the listing, or `note` with the reason why its prices can't be changed here. */
export function readPriceFields(inventory) {
  if (!inventory) return { fields: [], note: "Etsy did not share this listing's prices, so they can't be changed here right now." };
  const fields = new Map();
  for (const product of present(inventory.products)) {
    const key = priceKey(inventory, product);
    for (const offering of present(product.offerings)) {
      const value = toCents(offering.price);
      if (value == null || (offering.price.currency_code && offering.price.currency_code !== "USD")) return { fields: [], note: "This listing has a price that is not in US dollars. Change its prices on Etsy." };
      const known = fields.get(key.id);
      if (known && known.value !== value) return { fields: [], note: "Etsy gives one option of this listing several prices. Change its prices on Etsy." };
      if (!known) fields.set(key.id, { id: key.id, label: key.label, kind: "money", group: "price", maxLength: null, maxItems: null, value });
    }
  }
  return fields.size ? { fields: [...fields.values()], note: null } : { fields: [], note: "Etsy has no prices for this listing yet. Set them on Etsy first." };
}

export function cleanPrice(label, value) {
  const match = typeof value === "string" ? /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(value.trim()) : null;
  // `Change back` sends the old price as the change log keeps it.
  const cents = Number.isInteger(value) ? value : match ? Number(match[1].replace(/,/g, "")) * 100 + Number((match[2] || "").padEnd(2, "0")) : null;
  if (cents == null) throw listingError(422, `${label}: enter a price such as 24.99.`);
  if (cents < MIN_CENTS || cents > MAX_CENTS) throw listingError(422, `${label}: Etsy allows prices from ${dollars(MIN_CENTS)} to ${dollars(MAX_CENTS)}.`);
  return cents;
}

/** The listing's whole inventory in the form Etsy takes it, with only the changed prices replaced. */
export function toInventoryUpdate(inventory, changes) {
  const prices = new Map(changes.filter((change) => isPriceField(change.field)).map((change) => [change.field, change.after]));
  return {
    products: present(inventory.products).map((product) => {
      const { id } = priceKey(inventory, product);
      return {
        sku: normalizeImportedText(product.sku),
        property_values: list(product.property_values).map((property) => ({
          property_id: property.property_id, property_name: normalizeImportedText(property.property_name), value_ids: list(property.value_ids), values: words(property),
          ...(property.scale_id == null ? {} : { scale_id: property.scale_id }),
        })),
        offerings: present(product.offerings).map((offering) => ({
          price: (prices.get(id) ?? toCents(offering.price)) / 100, quantity: offering.quantity, is_enabled: offering.is_enabled === true, readiness_state_id: offering.readiness_state_id ?? null,
        })),
      };
    }),
    ...Object.fromEntries(ON_PROPERTY.map((name) => [name, list(inventory[name])])),
  };
}
/** Etsy needs to be told when a listing has a third variation. */
export const variationCount = (inventory) => Math.max(0, ...present(inventory.products).map((product) => list(product.property_values).length));

function describe(update, ignorePrices) {
  const products = update.products.map((product) => {
    const properties = [...product.property_values].sort((a, b) => a.property_id - b.property_id);
    const options = properties.map((property) => `${property.property_name}: ${property.values.join("/")}`).join(", ") || "the listing";
    // Etsy may word the name of its own options differently, but keeps their numbers.
    return [properties.map((property) => `${property.property_id}=${property.values.join("/")}`).join("|"), options, product];
  });
  return new Map(products.map(([key, options, { sku, offerings }]) => [key, { options, values: {
    SKU: sku, quantity: offerings.map((offering) => offering.quantity).join("/"), visibility: offerings.map((offering) => offering.is_enabled).join("/"),
    "processing time": offerings.map((offering) => offering.readiness_state_id).join("/"), ...(ignorePrices ? {} : { price: offerings.map((offering) => offering.price).join("/") }),
  } }]));
}
/** What Etsy has now that differs from what was sent, in words. Empty when it kept everything. */
export function unexpectedDifferences(sent, inventory, { ignorePrices = false } = {}) {
  const before = describe(sent, ignorePrices);
  const after = describe(toInventoryUpdate(inventory, []), ignorePrices);
  const differences = [];
  for (const [key, { options, values }] of before) {
    const now = after.get(key)?.values;
    if (!now) { differences.push(`${options} is missing`); continue; }
    // Etsy may fill in a processing time that it did not share before.
    for (const [name, value] of Object.entries(values)) if (value !== now[name] && !(name === "processing time" && !value.replace(/\//g, ""))) differences.push(`${options} has ${name} ${now[name] || "none"} instead of ${value || "none"}`);
  }
  for (const [key, { options }] of after) if (!before.has(key)) differences.push(`${options} is new`);
  return differences;
}
