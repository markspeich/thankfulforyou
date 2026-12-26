import { describe, expect, it } from "vitest";
import { buildCatalogRows, currentEtsySkus, isSaleActive, normalizeAmazonDetail, normalizeAmazonListing, normalizeEtsyListing, saleState } from "../../api/_lib/listing-catalog.js";
import { buildCatalogCsv, filterCatalogRows, rankEtsyListings, sortCatalogRows } from "../../src/listings-page.js";

const MARKETPLACE = "ATVPDKIKX0DER";
const etsy = (listingId, skus, title = `Etsy ${listingId}`) => ({ listingId, title, skus, imageUrl: null });
const amazon = (sku, values = {}) => ({ sku, asin: null, title: `Amazon ${sku}`, buyable: true, regularPriceCents: 1999, salePriceCents: null, saleStartsAt: null, saleEndsAt: null, quantity: 5, fulfilledByAmazon: false, issues: [], ...values });
const product = (sku, productId = `p-${sku}`) => ({ productId, sku, name: `Product ${sku}` });
const draft = (id, etsyListingId, values = {}) => ({ id, etsyListingId, title: `Draft ${id}`, amazonSkus: [], submitted: false, ...values });
const byKey = (rows) => Object.fromEntries(rows.map((row) => [row.key, row]));

describe("catalog rows", () => {
  it("joins a product, Etsy listing, and Amazon listing that share a SKU into one row", () => {
    const rows = buildCatalogRows({ products: [product("A")], etsyListings: [etsy("1", ["A"])], amazonListings: [amazon("A")] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: "amazon:A", title: "Etsy 1", sku: "A", etsy: { listingId: "1", forSale: true }, matchState: "automatic", needsAttention: false });
  });
  it("shows listings that never had an order, and products that are on neither marketplace", () => {
    const rows = byKey(buildCatalogRows({ products: [product("OLD")], etsyListings: [etsy("1", [])], amazonListings: [amazon("Z")] }));
    expect(Object.keys(rows).sort()).toEqual(["amazon:Z", "etsy:1", "product:p-OLD"]);
    expect(rows["amazon:Z"].matchState).toBe("needed");
    expect(rows["product:p-OLD"]).toMatchObject({ etsy: null, amazon: null });
  });
  it("uses a saved match for different SKUs and folds both ShipStation products into that row", () => {
    const rows = buildCatalogRows({ products: [product("E"), product("AMZ")], etsyListings: [etsy("1", ["E"])], amazonListings: [amazon("AMZ")], matches: [{ amazonSku: "AMZ", etsyListingId: "1" }] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sku: "AMZ", otherSkus: ["E"], matchState: "saved" });
  });
  it("lets a saved match override an identical SKU, including Not on Etsy", () => {
    const input = { etsyListings: [etsy("1", ["A"]), etsy("2", [])], amazonListings: [amazon("A")] };
    const moved = byKey(buildCatalogRows({ ...input, matches: [{ amazonSku: "A", etsyListingId: "2" }] }));
    expect(moved["amazon:A"].etsy.listingId).toBe("2");
    expect(moved["etsy:1"].amazon).toBeNull();
    const separate = byKey(buildCatalogRows({ ...input, matches: [{ amazonSku: "A", etsyListingId: null }] }));
    expect(separate["amazon:A"]).toMatchObject({ etsy: null, matchState: "not_on_etsy" });
    expect(separate["etsy:1"].amazon).toBeNull();
  });
  it("joins a ShipStation product whose SKU is the Etsy listing ID, and uses that ID before a shared SKU", () => {
    const rows = buildCatalogRows({ products: [product("4540892669")], etsyListings: [etsy("4540892669", []), etsy("2", ["4540892669"])] });
    expect(rows.map((row) => row.key).sort()).toEqual(["etsy:2", "etsy:4540892669"]);
    expect(rows.find((row) => row.key === "etsy:4540892669")).toMatchObject({ sku: "4540892669", etsy: { forSale: true } });
  });
  it("hides private listings and their products unless they have an Amazon listing or draft", () => {
    const hidden = { ...etsy("11111111", []), isPrivate: true };
    const ended = { ...etsy("22222222", []), isPrivate: true, isEnded: true };
    const products = [product("11111111"), product("22222222"), product("33333333")];
    expect(buildCatalogRows({ products, etsyListings: [hidden, ended] }).map((row) => row.sku)).toEqual(["33333333"]);
    const kept = byKey(buildCatalogRows({ etsyListings: [hidden, ended], amazonListings: [amazon("A")], matches: [{ amazonSku: "A", etsyListingId: "22222222" }], drafts: [draft("d", "11111111")] }));
    expect(kept["amazon:A"].etsy.forSale).toBe(false);
    expect(kept["etsy:11111111"].draft.id).toBe("d");
  });
  it("does not guess when several Etsy listings share a SKU", () => {
    const rows = byKey(buildCatalogRows({ products: [product("A")], etsyListings: [etsy("1", ["A"]), etsy("2", ["A"])], amazonListings: [amazon("A")] }));
    expect(Object.keys(rows).sort()).toEqual(["amazon:A", "etsy:1", "etsy:2"]);
    expect(rows["amazon:A"]).toMatchObject({ matchState: "needed", etsy: null, needsAttention: true });
    expect(rows["amazon:A"].problems[0]).toContain("2 Etsy listings");
  });
  it("gives each Amazon SKU its own row when variations of one Etsy listing sell separately", () => {
    const rows = byKey(buildCatalogRows({ products: [product("S"), product("L"), product("XL")], etsyListings: [etsy("1", ["S", "L", "XL"])], amazonListings: [amazon("S"), amazon("L")] }));
    expect(Object.keys(rows).sort()).toEqual(["amazon:L", "amazon:S"]);
    expect(rows["amazon:S"].etsy.listingId).toBe("1");
    expect(rows["amazon:L"].etsy.listingId).toBe("1");
  });
  it("links app drafts to their Etsy listing and to the Amazon SKU they created", () => {
    const etsyListings = [etsy("1", ["E"]), etsy("2", [])];
    const rows = byKey(buildCatalogRows({ etsyListings, amazonListings: [amazon("TFY-d1")], drafts: [draft("d1", "1", { amazonSkus: ["TFY-d1"] }), draft("d2", "2", { submitted: true }), draft("d3", "999")] }));
    expect(rows["amazon:TFY-d1"]).toMatchObject({ etsy: { listingId: "1" }, draft: { id: "d1" }, matchState: "automatic" });
    expect(rows["etsy:2"].draft).toEqual({ id: "d2", submitted: true });
    // The Etsy listing ended, but the draft must stay reachable.
    expect(rows["draft:d3"]).toMatchObject({ etsy: { listingId: "999", forSale: false }, draft: { id: "d3" } });
  });
  it("keeps a saved match visible after its Etsy listing stops selling", () => {
    const [row] = buildCatalogRows({ amazonListings: [amazon("A")], matches: [{ amazonSku: "A", etsyListingId: "5" }] });
    expect(row).toMatchObject({ matchState: "saved", etsy: { listingId: "5", forSale: false } });
  });
  it("flags listings that cannot be bought, have Amazon problems, or are out of stock", () => {
    const rows = byKey(buildCatalogRows({ amazonListings: [amazon("OFF", { buyable: false }), amazon("BAD", { issues: [{ severity: "ERROR", message: "Missing image", code: "1", attributes: [] }] }), amazon("ZERO", { quantity: 0 }), amazon("NOTE", { issues: [{ severity: "INFO", message: "FYI", code: "2", attributes: [] }] })] }));
    expect(rows["amazon:OFF"].needsAttention).toBe(true);
    expect(rows["amazon:BAD"].problems).toEqual(["Missing image"]);
    expect(rows["amazon:ZERO"].problems).toEqual(["Amazon quantity is 0."]);
    expect(rows["amazon:NOTE"].needsAttention).toBe(false);
  });
  it("keeps Amazon's FBA forecast as a suggestion, and any other message with that code as a problem", () => {
    const forecast = { severity: "WARNING", code: "101265", message: "2238.0 USD sales forecast on FBA conversion for this offer in the next 90 days.", attributes: [] };
    const rows = byKey(buildCatalogRows({ amazonListings: [amazon("PROMO", { issues: [forecast] }), amazon("BOTH", { issues: [forecast, { severity: "ERROR", code: "20015", message: "Bad image", attributes: [] }] }), amazon("OTHER", { issues: [{ ...forecast, message: "Offer removed" }] })] }));
    expect(rows["amazon:PROMO"]).toMatchObject({ needsAttention: false, problems: [], suggestions: [forecast.message] });
    expect(rows["amazon:BOTH"]).toMatchObject({ needsAttention: true, problems: ["Bad image"], suggestions: [forecast.message] });
    expect(rows["amazon:OTHER"]).toMatchObject({ needsAttention: true, suggestions: [] });
  });
  it("does not flag a variation parent for having no stock or offer, but still shows its real problems", () => {
    const parent = { buyable: false, quantity: 0, isVariationParent: true };
    const rows = byKey(buildCatalogRows({ amazonListings: [amazon("P", parent), amazon("Q", { ...parent, issues: [{ severity: "ERROR", code: "1", message: "Bad", attributes: [] }] })] }));
    expect(rows["amazon:P"]).toMatchObject({ needsAttention: false, problems: [], amazon: { isVariationParent: true } });
    expect(rows["amazon:Q"].needsAttention).toBe(true);
  });
  it("marks add-on listings, which are not offered for Amazon, and carries Etsy units sold", () => {
    const rows = byKey(buildCatalogRows({ etsyListings: [etsy("1782171036", []), { ...etsy("2", []), unitsSold: 7 }] }));
    expect(rows["etsy:1782171036"]).toMatchObject({ isAddOn: true, etsyUnitsSold: null });
    expect(rows["etsy:2"]).toMatchObject({ isAddOn: false, etsyUnitsSold: 7 });
    expect(filterCatalogRows(Object.values(rows), { filter: "notOnAmazon" }).map((row) => row.key)).toEqual(["etsy:2"]);
  });
});

describe("marketplace normalizers", () => {
  const item = {
    sku: "A B/1",
    summaries: [{ marketplaceId: "OTHER", status: [] }, { marketplaceId: MARKETPLACE, asin: "B0TEST", itemName: "Nurse Reel", productType: "BADGE_HOLDER", status: ["BUYABLE", "DISCOVERABLE"], mainImage: { link: "https://m.media-amazon.com/a.jpg" } }],
    attributes: {
      item_name: [{ value: "Nurse Reel", marketplace_id: MARKETPLACE }],
      bullet_point: [{ value: "One" }, { value: "Two" }],
      product_description: [{ value: "Line 1\nLine 2" }],
      purchasable_offer: [
        { audience: "B2B", our_price: [{ schedule: [{ value_with_tax: 5 }] }] },
        { audience: "ALL", our_price: [{ schedule: [{ value_with_tax: 19.99 }] }], discounted_price: [{ schedule: [{ value_with_tax: 16.99, start_at: "2026-12-01", end_at: "2026-12-31" }] }] },
      ],
      main_product_image_locator: [{ media_location: "https://m.media-amazon.com/main.jpg" }],
      other_product_image_locator_10: [{ media_location: "https://m.media-amazon.com/10.jpg" }],
      other_product_image_locator_2: [{ media_location: "https://m.media-amazon.com/2.jpg" }],
      other_product_image_locator_3: [{ media_location: "javascript:alert(1)" }],
      item_package_weight: [{ value: 1.1, unit: "ounces", marketplace_id: MARKETPLACE }],
      batteries_required: [{ value: false }],
      closure: [{ type: [{ value: "Clip", language_tag: "en_US" }], marketplace_id: MARKETPLACE }],
    },
    fulfillmentAvailability: [{ fulfillmentChannelCode: "DEFAULT", quantity: 0 }],
    issues: [{ code: "X", severity: "warning", message: "Check color", attributeNames: ["color"] }],
  };
  it("reads the US consumer price, sale dates, zero quantity, and problems", () => {
    expect(normalizeAmazonListing(item)).toMatchObject({ sku: "A B/1", asin: "B0TEST", buyable: true, regularPriceCents: 1999, salePriceCents: 1699, saleEndsAt: "2026-12-31", quantity: 0, fulfilledByAmazon: false, issues: [{ severity: "WARNING", message: "Check color", attributes: ["color"] }] });
  });
  it("shows live text, ordered HTTPS images, and readable attributes", () => {
    const detail = normalizeAmazonDetail(item);
    expect(detail).toMatchObject({ title: "Nurse Reel", bullets: ["One", "Two"], description: "Line 1\nLine 2" });
    expect(detail.images.map((url) => url.split("/").pop())).toEqual(["main.jpg", "2.jpg", "10.jpg"]);
    expect(detail.attributes).toEqual([{ name: "batteries required", value: "No" }, { name: "closure", value: "type: Clip" }, { name: "item package weight", value: "1.1 ounces" }]);
  });
  it("accepts a listing with no offer, stock, or attributes", () => {
    expect(normalizeAmazonListing({ sku: "BARE" })).toMatchObject({ buyable: false, regularPriceCents: null, quantity: null, issues: [] });
  });
  it("reads the color, and recognizes the entry that only groups variations", () => {
    const attributes = (values) => ({ sku: "V", attributes: values });
    expect(normalizeAmazonListing(attributes({ color: [{ value: "Mirror Gold", marketplace_id: MARKETPLACE }], parentage_level: [{ value: "child" }] }))).toMatchObject({ color: "Mirror Gold", isVariationParent: false });
    expect(normalizeAmazonListing(attributes({ parentage_level: [{ value: "parent" }] }))).toMatchObject({ color: null, isVariationParent: true });
  });
  it("tells ended, running, and future sales apart", () => {
    const sale = { salePriceCents: 1799, saleStartsAt: "2026-11-03T08:00:00.000Z", saleEndsAt: "2026-11-30T08:00:00.000Z" };
    const at = (time) => saleState(sale, new Date(time));
    expect([at("2026-11-01T00:00:00Z"), at("2026-11-10T00:00:00Z"), at("2026-12-23T00:00:00Z")]).toEqual(["scheduled", "active", "ended"]);
    expect(saleState({ salePriceCents: null })).toBeNull();
  });
  it("applies a sale only between its dates and through its last day", () => {
    const sale = { salePriceCents: 1699, saleStartsAt: "2026-12-01", saleEndsAt: "2026-12-31" };
    expect(isSaleActive(sale, new Date("2026-11-30T12:00:00Z"))).toBe(false);
    expect(isSaleActive(sale, new Date("2026-12-31T12:00:00Z"))).toBe(true);
    expect(isSaleActive(sale, new Date("2027-01-02T00:00:00Z"))).toBe(false);
  });
  it("shows quotation marks and apostrophes that Etsy sends as codes", () => {
    expect(normalizeEtsyListing({ listing_id: 1, title: "3.5&quot; I&#39;ve A &amp; B" }).title).toBe("3.5\" I've A & B");
  });
  it("takes a draft's Etsy SKUs from the newer of the last refresh and its import", () => {
    const imported = (retrievedAt) => ({ etsyListingId: "1", facts: { retrievedAt, etsySkus: ["IMPORTED"] } });
    const items = [{ listingId: "1", etsySkus: ["REFRESHED"] }];
    const fetchedAt = "2026-12-23T12:00:00Z";
    expect(currentEtsySkus({ draft: imported("2026-12-22T00:00:00Z"), items, fetchedAt })).toEqual(["REFRESHED"]);
    expect(currentEtsySkus({ draft: imported("2026-12-24T00:00:00Z"), items, fetchedAt })).toEqual(["IMPORTED"]);
    expect(currentEtsySkus({ draft: { etsyListingId: "ended" }, items, fetchedAt })).toEqual([]);
    expect(currentEtsySkus({ draft: { etsyListingId: "1" }, items: [{ listingId: "1", skus: [] }], fetchedAt })).toBeNull();
  });
  it("reads Etsy money, SKUs, and the first photo", () => {
    expect(normalizeEtsyListing({ listing_id: 7, title: "Reel", skus: [" A ", "A", ""], price: { amount: 1899, divisor: 100 }, quantity: 3 }, [{ url_170x135: "https://i.etsystatic.com/x.jpg" }]))
      .toMatchObject({ listingId: "7", skus: ["A"], priceCents: 1899, quantity: 3, imageUrl: "https://i.etsystatic.com/x.jpg" });
  });
});

describe("catalog page helpers", () => {
  it("hides products sold nowhere from every filter but Not for sale, once all Etsy listings are read", () => {
    const input = { products: [product("OLD")], etsyListings: [etsy("1", [])], amazonListings: [amazon("A")], drafts: [draft("d", "999")] };
    const all = buildCatalogRows(input);
    expect(filterCatalogRows(all).map((row) => row.key).sort()).toEqual(["amazon:A", "draft:d", "etsy:1"]);
    expect(filterCatalogRows(all, { filter: "onAmazon" }).map((row) => row.key)).toEqual(["amazon:A"]);
    expect(filterCatalogRows(all, { filter: "notOnAmazon" }).map((row) => row.key)).toEqual(["etsy:1"]);
    expect(filterCatalogRows(all, { filter: "inactive" }).map((row) => row.key)).toEqual(["product:p-OLD"]);
    expect(filterCatalogRows(buildCatalogRows({ ...input, etsyComplete: false }))).toHaveLength(4);
  });
  const rows = buildCatalogRows({ etsyListings: [etsy("1", ["NURSE"], "Nurse Reel"), etsy("2", [], "=Teacher, \"Reel\"")], amazonListings: [amazon("NURSE"), amazon("LONE")], drafts: [] });
  it("filters by status and by every search word", () => {
    expect(filterCatalogRows(rows, { filter: "matching" }).map((row) => row.key)).toEqual(["amazon:LONE"]);
    expect(filterCatalogRows(rows, { filter: "notOnAmazon" }).map((row) => row.key)).toEqual(["etsy:2"]);
    expect(filterCatalogRows(rows, { search: "reel nurse" }).map((row) => row.key)).toEqual(["amazon:NURSE"]);
  });
  it("sorts by Etsy units sold, with unknown counts last, and searches by Amazon color", () => {
    const input = [{ key: "a", etsyUnitsSold: null }, { key: "b", etsyUnitsSold: 0 }, { key: "c", etsyUnitsSold: 12 }];
    expect(sortCatalogRows(input, "etsySold").map((row) => row.key)).toEqual(["c", "b", "a"]);
    expect(sortCatalogRows(input, "name")).toBe(input);
    expect(filterCatalogRows(buildCatalogRows({ amazonListings: [amazon("G", { color: "Mirror Gold" }), amazon("S")] }), { search: "gold" })).toHaveLength(1);
  });
  it("quotes CSV cells and stops titles from running as formulas", () => {
    const csv = buildCatalogCsv(filterCatalogRows(rows, { search: "teacher" }));
    expect(csv.split("\r\n")[1]).toMatch(/^"'=Teacher, ""Reel"""/);
  });
  it("lists the most similar Etsy titles first", () => {
    const listings = [etsy("1", [], "Doctor Badge"), etsy("2", ["T-1"], "Teacher Badge Reel")];
    expect(rankEtsyListings(listings, "Teacher Reel").map((entry) => entry.listingId)).toEqual(["2", "1"]);
    expect(rankEtsyListings(listings, "", "t-1").map((entry) => entry.listingId)).toEqual(["2"]);
  });
});
