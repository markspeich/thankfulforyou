// The three files of `Download all details` on the Listings page: every Etsy listing, every choice of their
// options, and every Amazon SKU. Each builder returns a header and plain rows; the page turns them into a CSV file.
import { normalizeImportedText } from "../../src/etsy-import.js";
import { amazonPhotoPositions, amazonProblems, normalizeAmazonDetail } from "./listing-catalog.js";

export const DETAIL_FILES = Object.freeze(["etsyListings", "etsyOptions", "amazonListings"]);

const list = (value) => (Array.isArray(value) ? value : []);
const present = (entries) => list(entries).filter((entry) => entry && typeof entry === "object" && !entry.is_deleted);
const text = (value) => normalizeImportedText(value).trim();
const joined = (values, separator = "; ") => list(values).map(text).filter(Boolean).join(separator);
const yesNo = (value) => (value ? "Yes" : "No");
const dollars = (cents) => (cents == null ? "" : (cents / 100).toFixed(2));
const toCents = (price) => (Number(price?.divisor) > 0 && Number.isFinite(Number(price.amount)) ? Math.round((Number(price.amount) / Number(price.divisor)) * 100) : null);
const etsyUrl = (listingId) => `https://www.etsy.com/listing/${listingId}`;
// The shop's own days, whatever time zone the server runs in.
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });
const etsyDay = (seconds) => (Number(seconds) > 0 ? day.format(new Date(Number(seconds) * 1000)) : "");

function question(entry) {
  const choices = list(entry.options).map((option) => text(option?.label)).filter(Boolean);
  const notes = [entry.required ? "required" : "optional", ...(entry.max_allowed_characters ? [`up to ${entry.max_allowed_characters} characters`] : []), ...(choices.length ? [`choices: ${choices.join(", ")}`] : [])];
  return `${[text(entry.question_text), text(entry.instructions)].filter(Boolean).join(" - ")} (${notes.join("; ")})`;
}

/** `details` has the photos and personalization of each listing, by ID. */
export function buildEtsyListings({ listings, details, unitsSold }) {
  return {
    header: ["Title", "Link", "Etsy listing ID", "SKUs", "Price", "Quantity", "Has options", "Tags", "Materials", "Description", "Personalization questions", "Photos", "Views", "Favorites", "Units sold in 90 days", "Created", "Last changed"],
    rows: listings.map((listing) => {
      const id = String(listing.listing_id);
      const extra = details.get(id);
      return [
        text(listing.title), etsyUrl(id), id, joined(listing.skus), dollars(toCents(listing.price)), listing.quantity ?? "", yesNo(listing.has_variations), joined(listing.tags, ", "), joined(listing.materials, ", "),
        text(listing.description), list(extra?.personalization?.personalization_questions).map(question).join("\n"), extra ? list(extra.images).length : "", listing.views ?? "", listing.num_favorers ?? "", unitsSold.get(id) || 0,
        etsyDay(listing.original_creation_timestamp ?? listing.created_timestamp), etsyDay(listing.last_modified_timestamp ?? listing.updated_timestamp),
      ];
    }),
  };
}

/** Each choice of each option. A choice is on when buyers can get it in at least one combination with the other options. */
function readChoices(inventory) {
  const options = new Map();
  for (const product of present(inventory.products)) {
    const offerings = present(product.offerings);
    const isOn = offerings.some((offering) => offering.is_enabled === true);
    const prices = offerings.map((offering) => toCents(offering.price)).filter((cents) => cents != null);
    for (const property of list(product.property_values)) {
      const id = Number(property.property_id);
      if (!options.has(id)) options.set(id, { name: text(property.property_name), choices: new Map() });
      const { choices } = options.get(id);
      const name = list(property.values).map(text).join("/");
      if (!choices.has(name)) choices.set(name, { name, combinations: 0, combinationsOn: 0, prices: [], pricesOn: [] });
      const choice = choices.get(name);
      choice.combinations += 1;
      if (isOn) choice.combinationsOn += 1;
      choice.prices.push(...prices);
      if (isOn) choice.pricesOn.push(...prices);
    }
  }
  return [...options.values()].flatMap((option) => [...option.choices.values()].map((choice) => ({ option: option.name, ...choice, prices: choice.pricesOn.length ? choice.pricesOn : choice.prices })));
}

export function buildEtsyOptions({ listings, inventories }) {
  return {
    header: ["Title", "Etsy listing ID", "Link", "Option", "Choice", "On", "Lowest price", "Highest price", "Combinations on", "Combinations in total"],
    rows: listings.flatMap((listing) => {
      const id = String(listing.listing_id);
      const inventory = inventories.get(id);
      return inventory ? readChoices(inventory).map((choice) => [
        text(listing.title), id, etsyUrl(id), choice.option, choice.name, yesNo(choice.combinationsOn),
        ...(choice.prices.length ? [dollars(Math.min(...choice.prices)), dollars(Math.max(...choice.prices))] : ["", ""]), choice.combinationsOn, choice.combinations,
      ]) : [];
    }),
  };
}

/** `catalogRows` are the rows of the Listings page, which know the matching Etsy listing. */
export function buildAmazonListings({ items, catalogRows }) {
  const rowBySku = new Map(catalogRows.filter((row) => row.amazon).map((row) => [row.amazon.sku, row]));
  return {
    header: ["Title", "Amazon SKU", "ASIN", "Status", "Etsy listing ID", "Etsy link", "Price", "Sale price", "Sale starts", "Sale ends", "Quantity", "Color", "Bullet points", "Description", "Photos", "Problems"],
    rows: items.map((item) => {
      const listing = normalizeAmazonDetail(item);
      const etsy = rowBySku.get(item.sku)?.etsy;
      return [
        listing.title, item.sku, listing.asin, listing.isVariationParent ? "Not sold by itself" : listing.buyable ? "For sale" : "Not buyable", etsy?.listingId, etsy?.url,
        dollars(listing.regularPriceCents), dollars(listing.salePriceCents), listing.saleStartsAt, listing.saleEndsAt, listing.fulfilledByAmazon && listing.quantity == null ? "At Amazon" : listing.quantity,
        listing.color, listing.bullets.join("\n"), listing.description, amazonPhotoPositions(item).length, amazonProblems(listing).join(" | "),
      ].map((value) => value ?? "");
    }).sort((a, b) => a[0].localeCompare(b[0], "en", { sensitivity: "base" })),
  };
}
