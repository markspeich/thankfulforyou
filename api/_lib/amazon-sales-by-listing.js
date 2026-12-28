// Total Amazon sales by listing beside what its ads cost and sold (To-Do item 52). It only reads: total
// sales from the sales ledger, ad results from the daily ads history, and which SKU is which product
// from the hourly copy of the Amazon listings.
import { AmazonAdsError } from "./amazon-ads-client.js";
import { addDays, isDay } from "./amazon-ads-report.js";
import { createSalesByListingStore } from "./amazon-sales-by-listing-store.js";

// The ledger was filled from this day on, so earlier days would look like days without sales.
export const SALES_START = "2026-01-01";
const DAY_MS = 86_400_000;
const MAX_DAYS = 400;
const MAX_ROWS = 5000;
const PERIODS = ["total", "week", "day"];

const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const emptySums = () => ({ orders: 0, units: 0, totalSalesCents: 0, adSpendCents: 0, adSalesCents: 0, adOrders: 0 });

/** An order's subtotal over its items, by their price. The cents always add up to the subtotal. */
function shareSubtotal({ subtotalCents, items }) {
  const gross = items.reduce((sum, item) => sum + item.lineTotalCents, 0);
  let left = subtotalCents;
  let grossLeft = gross || items.length;
  return items.map((item) => {
    const weight = gross ? item.lineTotalCents : 1;
    const share = grossLeft ? Math.round((left * weight) / grossLeft) : 0;
    left -= share;
    grossLeft -= weight;
    return share;
  });
}

/**
 * Total sales minus ad sales. Null when that says nothing: ad results are missing, or Amazon credits the ads
 * with more than the listing sold, because it also counts other listings bought after the click.
 */
function withoutAds(sums, hasAds) {
  return hasAds && sums.adSalesCents <= sums.totalSalesCents ? sums.totalSalesCents - sums.adSalesCents : null;
}

export function createSalesByListing({ store = createSalesByListingStore(), readAds }) {
  return {
    async read({ workspaceId, from, to, by = "total", listing = null, offset = 0 }) {
      const refuse = (message) => { throw new AmazonAdsError(message, { statusCode: 400 }); };
      if (!isDay(from) || !isDay(to) || from > to) refuse("Give from and to as dates such as 2026-12-01, from first.");
      if (from < SALES_START) refuse(`Total sales are saved from ${SALES_START} on.`);
      const length = daysBetween(from, to) + 1;
      if (length > MAX_DAYS) refuse(`Ask for at most ${MAX_DAYS} days at a time.`);
      if (!PERIODS.includes(by)) refuse(`Give by as ${PERIODS.join(", ")}.`);
      if (listing !== null && (typeof listing !== "string" || !listing)) refuse("Give listing as the key of a listing, or leave it out.");
      if (!Number.isInteger(offset) || offset < 0) refuse("Give offset as a whole number from 0.");

      const previousFrom = addDays(from, -length);
      const previous = by === "total" && previousFrom >= SALES_START ? { from: previousFrom, to: addDays(from, -1) } : null;
      const [orders, { amazonListings, listingsReadAt }, sales, ads] = await Promise.all([
        store.listOrders({ workspaceId, from: previous?.from || from, to }),
        store.getListings({ workspaceId }),
        store.getSyncTime({ workspaceId }),
        readAds({ workspaceId, from, to, totals: by === "total" }),
      ]);

      // A listing goes by its ASIN, so two SKUs of one product are one row. A SKU Amazon no longer lists goes by itself.
      const known = new Map();
      const keyBySku = new Map();
      for (const entry of amazonListings) {
        if (entry.isVariationParent) continue;
        const key = entry.asin || entry.sku;
        keyBySku.set(entry.sku, key);
        const found = known.get(key);
        if (found) { found.skus.push(entry.sku); found.imageUrl ||= entry.imageUrl || null; found.fulfilledByAmazon ||= Boolean(entry.fulfilledByAmazon); }
        else known.set(key, { key, asin: entry.asin || null, skus: [entry.sku], title: entry.title || entry.sku, imageUrl: entry.imageUrl || null, isListed: true, fulfilledByAmazon: Boolean(entry.fulfilledByAmazon) });
      }
      const describe = (key, values) => { if (!known.has(key)) known.set(key, { key, asin: null, skus: [], title: key, imageUrl: null, isListed: false, fulfilledByAmazon: false, ...values }); return key; };

      // Weeks are counted back from the last day, so the newest one is always complete.
      const startOf = (day) => (by === "total" ? from : by === "day" ? day : addDays(to, -7 * Math.floor(daysBetween(day, to) / 7) - 6));
      const firstStart = by === "week" && startOf(from) < from ? addDays(startOf(from), 7) : from;
      const rows = new Map();
      const all = new Map();
      const sumsOf = (map, id, start) => { if (!map.has(id)) map.set(id, { start, ...emptySums() }); return map.get(id); };
      const add = (key, day, values) => {
        const start = startOf(day);
        if (start < firstStart) return;
        const sums = sumsOf(rows, JSON.stringify([start, key]), start);
        sums.key = key;
        for (const [name, value] of Object.entries(values)) sums[name] += value;
      };
      const addToAll = (day, values) => {
        const start = startOf(day);
        if (start < firstStart) return;
        const sums = sumsOf(all, start, start);
        for (const [name, value] of Object.entries(values)) sums[name] += value;
      };
      const before = new Map();
      let allBefore = 0;

      for (const order of orders) {
        const isBefore = order.day < from;
        const lines = order.items.length ? order.items : [{ sku: null, title: "", quantity: order.unitCount, lineTotalCents: order.subtotalCents }];
        const shares = shareSubtotal({ subtotalCents: order.subtotalCents, items: lines });
        const byKey = new Map();
        lines.forEach((line, index) => {
          const key = line.sku ? keyBySku.get(line.sku) || describe(line.sku, { skus: [line.sku], title: line.title || line.sku }) : describe("no-sku", { title: "Orders without a SKU" });
          const sums = byKey.get(key) || { orders: 1, units: 0, totalSalesCents: 0 };
          sums.units += line.quantity;
          sums.totalSalesCents += shares[index];
          byKey.set(key, sums);
        });
        for (const [key, sums] of byKey) {
          if (isBefore) before.set(key, (before.get(key) || 0) + sums.totalSalesCents);
          else add(key, order.day, sums);
        }
        if (isBefore) allBefore += order.subtotalCents;
        else addToAll(order.day, { orders: 1, units: lines.reduce((sum, line) => sum + line.quantity, 0), totalSalesCents: order.subtotalCents });
      }
      for (const row of ads.rows) {
        // Amazon names the advertised product by its ASIN, or by its SKU.
        const key = known.has(row.itemId) ? row.itemId : keyBySku.get(row.itemId) || describe(row.itemId || "no-product", { title: row.itemId ? `Advertised product ${row.itemId}` : "Ads without a product" });
        const values = { adSpendCents: row.spendCents, adSalesCents: row.salesCents, adOrders: row.orders };
        add(key, row.day || from, values);
        addToAll(row.day || from, values);
      }
      if (listing !== null && !known.has(listing)) refuse("There is no listing with that key in these days.");

      // Ad results are known from the first saved day on. Earlier ones are missing, not zero.
      const hasAdsFrom = (start) => Boolean(ads.firstDay) && (by === "total" ? ads.reachesBackTo <= from : start >= ads.firstDay);
      const finish = ({ key, start, ...sums }, previousCents) => {
        const hasAds = hasAdsFrom(start);
        return {
          ...(by === "total" ? {} : { from: start, to: by === "week" ? addDays(start, 6) : start }),
          ...sums, ...(hasAds ? {} : { adSpendCents: null, adSalesCents: null, adOrders: null }),
          withoutAdsCents: withoutAds(sums, hasAds),
          ...(by === "total" ? { previousSalesCents: previous ? previousCents : null } : {}),
        };
      };
      const starts = [];
      if (by !== "total") for (let start = firstStart; start <= to; start = addDays(start, by === "week" ? 7 : 1)) starts.push(start);

      if (by === "total") for (const key of [...known.keys()]) if (listing === null || key === listing) sumsOf(rows, JSON.stringify([from, key]), from).key = key;
      // One listing gets every week or day, also those without sales.
      if (listing !== null) for (const start of starts) sumsOf(rows, JSON.stringify([start, listing]), start).key = listing;
      const found = [...rows.values()].filter(({ key }) => listing === null || key === listing)
        .sort((a, b) => (listing === null ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)) || b.totalSalesCents - a.totalSalesCents || b.adSpendCents - a.adSpendCents || known.get(a.key).title.localeCompare(known.get(b.key).title));
      const page = found.slice(offset, offset + MAX_ROWS);
      return {
        from: firstStart, to, by, previous, currency: "USD", timeZone: "America/Los_Angeles", attributionDays: 7,
        rows: page.map((row) => ({ ...known.get(row.key), ...finish(row, before.get(row.key) || 0) })),
        count: found.length,
        nextOffset: offset + page.length < found.length ? offset + page.length : null,
        all: by === "total" ? finish(all.get(from) || { start: from, ...emptySums() }, allBefore) : starts.map((start) => finish(all.get(start) || { start, ...emptySums() })),
        sales: { firstDay: SALES_START, updatedAt: sales }, listingsReadAt,
        ads: { firstDay: ads.firstDay, lastDay: ads.lastDay, updatedAt: ads.updatedAt, problem: ads.problem },
      };
    },
  };
}
