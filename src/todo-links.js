import { AMAZON_ADS_PAGES, NOT_FOUND_WORKSPACE, readAmazonAdsPage, readAppRouteFromPathname } from "./app-routes.js";

const APP_ORIGIN = "https://app.thankfulforyou.net";
const TITLE_LENGTH = 60;
// A web address, or # and an item number. "#2.5 mm" and "#2-56" are sizes, not items.
const LINKS = /(?:https?:\/\/|www\.|app\.thankfulforyou\.net\/)[^\s<>"]+|#[1-9]\d{0,8}(?!\w|[.,-]\d)/gi;
const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const PAGE_NAMES = { dashboard: "Dashboard", databaseOrders: "Orders", alerts: "Alerts", todo: "To-Do list", orders: "Acrylic Batch", printedBatch: "3D Printed Batch", presets: "Presets", fonts: "Fonts", fixedDesigns: "Fixed Designs", sizeGuides: "Size Guides", listings: "Listings", amazonAds: "Amazon Ads" };
// Pages that are not here have no address for one thing on them, so a link opens the whole page.
const RECORD_NAMES = { databaseOrders: "Order", orders: "Acrylic Batch design", printedBatch: "3D Printed Batch item", presets: "Preset", fonts: "Font", fixedDesigns: "Fixed design", sizeGuides: "Size guide" };

function itemName(number, items) {
  const title = items.find((item) => item.number === number)?.title;
  if (!title) return `To-Do item #${number}`;
  return `#${number} ${title.length > TITLE_LENGTH ? `${title.slice(0, TITLE_LENGTH).replace(/\s+\S*$/, "")}...` : title}`;
}
/** A short name for an address in this app, or "" when the address should be shown as it is. */
function appLinkName(url, items) {
  const { workspace, itemId } = readAppRouteFromPathname(url.pathname);
  if (workspace === NOT_FOUND_WORKSPACE) return "";
  if (!itemId) return PAGE_NAMES[workspace] || "";
  if (workspace === "todo" && /^[1-9]\d{0,8}$/.test(itemId)) return itemName(Number(itemId), items);
  if (workspace === "listings" && itemId.startsWith("amazon:")) return `Amazon listing ${itemId.slice("amazon:".length)}`;
  if (workspace === "listings" && itemId !== "drafts") return "Listing draft";
  if (workspace === "amazonAds" && readAmazonAdsPage(itemId)) return `Amazon Ads: ${AMAZON_ADS_PAGES[itemId]}`;
  return RECORD_NAMES[workspace] || PAGE_NAMES[workspace] || "";
}
/** Leaves out punctuation that ends the sentence. A closing bracket stays when the address opened it. */
function trimAddress(text) {
  let address = text;
  for (;;) {
    const last = address.at(-1);
    const opening = { ")": "(", "]": "[", "}": "{" }[last];
    if (opening ? address.split(last).length <= address.split(opening).length : !/[.,;:!?'*`’”]/.test(last || "")) return address;
    address = address.slice(0, -1);
  }
}
function parseAddress(address) {
  try {
    const url = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`);
    return ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch { return null; }
}

/** Escapes text for the page and turns web addresses and #numbers of listed items into links. */
export function linkTodoText(value, { items = [], origin = globalThis.location?.origin } = {}) {
  const text = String(value ?? "");
  let html = "";
  let end = 0;
  for (const match of text.matchAll(LINKS)) {
    if (/[\w#&/@.]/.test(text[match.index - 1] || "")) continue;
    let shown = match[0];
    let link = "";
    if (shown.startsWith("#")) {
      const number = Number(shown.slice(1));
      const item = items.find((entry) => entry.number === number);
      if (!item) continue;
      link = `<a href="/to-do/${number}" data-todo-link="${number}" title="${escapeHtml(item.title)}">${shown}</a>`;
    } else {
      shown = trimAddress(shown);
      const url = parseAddress(shown);
      if (!url) continue;
      const name = [APP_ORIGIN, origin].includes(url.origin) ? appLinkName(url, items) : "";
      link = `<a href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer"${name ? ` title="${escapeHtml(shown)}"` : ""}>${escapeHtml(name || shown)}</a>`;
    }
    html += escapeHtml(text.slice(end, match.index)) + link;
    end = match.index + shown.length;
  }
  return html + escapeHtml(text.slice(end));
}
