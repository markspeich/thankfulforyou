import { beginEtsyAuthorization } from "./etsy-api.js";
import { CUSTOMIZATION_TYPES } from "./customization-types.js";
import { fetchAmazonListing, fetchDraftCustomization, fetchEtsyListing, fetchListingCatalog, fetchListingDetails, importEtsyListing, runCatalogAction } from "./listings-api.js";
import { createAmazonListingEditor } from "./amazon-listing-editor.js";
import { createEtsyListingEditor } from "./etsy-listing-editor.js";
import { formatSaleDate } from "./amazon-ready-checklist.js";
import { createListingsWorkspace } from "./listings-workspace.js";
import { createPhotoViewer, photoButtonMarkup, photoGalleryMarkup } from "./photo-viewer.js";
import { isAuthenticationError, runAuthenticatedRequest } from "./authenticated-request.js";

const AMAZON_ROUTE_PREFIX = "amazon:";
const ETSY_ROUTE_PREFIX = "etsy:";
// The import form used to live here; old bookmarks open the Listings table.
const RETIRED_DRAFTS_ROUTE = "drafts";
const ETSY_RETURN_KEY = "listings-etsy-reconnect";
const SOURCE_NAMES = { shipstation: "ShipStation", etsy: "Etsy", amazon: "Amazon" };

// Color and text is the usual case, so the table names only the other two.
const TABLE_TYPE_LABELS = { none: "No customization", choices: "Choices only" };

export const CATALOG_FILTERS = Object.freeze([
  { id: "all", label: "All", test: (row) => !row.isInactive },
  { id: "onAmazon", label: "On Amazon", test: (row) => Boolean(row.amazon) },
  { id: "notOnAmazon", label: "Not on Amazon", test: (row) => !row.amazon && !row.draft && !row.isInactive && !row.isAddOn },
  { id: "drafts", label: "Drafts", test: (row) => !row.amazon && Boolean(row.draft) },
  { id: "attention", label: "Needs attention", test: (row) => row.needsAttention },
  { id: "confirm", label: "Changes to confirm", test: (row) => Boolean(row.changesToConfirm || row.etsyChangesToConfirm) },
  { id: "matching", label: "Needs matching", test: (row) => row.matchState === "needed" },
  { id: "inactive", label: "Not for sale", test: (row) => row.isInactive },
]);

// `Download all details`: each file is read from the marketplace when it is asked for.
const DETAIL_FILES = Object.freeze([
  { id: "etsyListings", label: "Etsy listings", note: "One row for each listing", name: "etsy-listings", from: "Etsy" },
  { id: "etsyOptions", label: "Etsy options", note: "One row for each choice, such as a reel type", name: "etsy-options", from: "Etsy" },
  { id: "amazonListings", label: "Amazon listings", note: "One row for each SKU", name: "amazon-listings", from: "Amazon" },
]);

const CATALOG_SORTS = Object.freeze([{ id: "name", label: "Name" }, { id: "etsySold", label: "Most sold on Etsy" }]);

const words = (value) => new Set(String(value).toLowerCase().match(/[a-z0-9]+/g) || []);
const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents == null ? "" : (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }));

export function filterCatalogRows(rows, { filter = "all", search = "" } = {}) {
  const test = CATALOG_FILTERS.find((entry) => entry.id === filter)?.test || (() => true);
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (!test(row)) return false;
    const haystack = [row.title, row.sku, ...row.otherSkus, row.amazon?.asin, row.amazon?.color, row.etsy?.listingId].filter(Boolean).join(" ").toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/** Rows arrive sorted by name, which also orders rows that sold equally well. */
export function sortCatalogRows(rows, sort) {
  return sort === "etsySold" ? [...rows].sort((a, b) => (b.etsyUnitsSold ?? -1) - (a.etsyUnitsSold ?? -1)) : rows;
}

export function rankEtsyListings(etsyListings, title, search = "") {
  const wanted = words(title);
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const score = (listing) => [...words(listing.title)].filter((word) => wanted.has(word)).length;
  return etsyListings
    .filter((listing) => { const haystack = `${listing.title} ${listing.skus.join(" ")} ${listing.listingId}`.toLowerCase(); return terms.every((term) => haystack.includes(term)); })
    .map((listing) => ({ listing, score: score(listing) }))
    .sort((a, b) => b.score - a.score || a.listing.title.localeCompare(b.listing.title))
    .map(({ listing }) => listing);
}

function etsyLabel(row) {
  if (row.etsy) return row.etsy.forSale ? "For sale" : "Not for sale";
  return row.matchState === "needed" ? "Not matched" : row.matchState === "not_on_etsy" ? "Not on Etsy" : "Not for sale";
}
function draftLabel(draft) { return draft.submitted ? "Sent, not on Amazon yet" : "Draft, not sent"; }
function amazonLabel(row) {
  if (row.amazon?.isVariationParent) return "Not sold by itself";
  if (row.amazon) return row.amazon.buyable ? "For sale" : "Not buyable";
  return row.draft ? draftLabel(row.draft) : "Not on Amazon";
}

function csvCell(value) {
  // A leading = + - or @ would run as a formula when the file opens in a spreadsheet.
  const cell = String(value ?? "").replace(/^([=+\-@\t\r])/, "'$1");
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}
export const toCsv = (lines) => lines.map((line) => line.map(csvCell).join(",")).join("\r\n");
export function buildCatalogCsv(rows) {
  const dollars = (cents) => (cents == null ? "" : (cents / 100).toFixed(2));
  const lines = rows.map((row) => [
    row.title, row.sku, row.otherSkus.join("; "), etsyLabel(row), row.etsy?.listingId, amazonLabel(row), row.amazon?.sku, row.amazon?.asin, row.amazon?.color,
    dollars(row.amazon?.priceCents), dollars(row.amazon?.regularPriceCents), row.amazon?.quantity, row.etsyUnitsSold, row.problems.join(" | "),
  ]);
  return toCsv([["Product", "SKU", "Other SKUs", "Etsy", "Etsy listing ID", "Amazon", "Amazon SKU", "ASIN", "Amazon color", "Amazon price", "Regular price (when on sale)", "Amazon quantity", "Etsy units sold in 90 days", "Problems"], ...lines]);
}

function formatTime(value) {
  const date = new Date(value);
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? `today at ${time}` : `${date.toLocaleDateString("en-US", { month: "long", day: "numeric" })} at ${time}`;
}

const pill = (label, tone) => `<span class="catalog-pill is-${tone}">${escapeHtml(label)}</span>`;
// Etsy's list has small pictures. The same address with this name is the full-size file.
const largePhoto = (url) => url.replace(/^(https:\/\/i\.etsystatic\.com\/.*\/il)_\d+x[\dN]+\./, "$1_fullxfull.");
const photo = (url, title) => (url ? photoButtonMarkup(url, `Photo of ${title}`, { large: largePhoto(url), className: "catalog-photo" }) : '<span class="catalog-photo is-empty" aria-hidden="true"></span>');

export function createListingsPage({ root, getAccessToken, onAccessToken, onAuthenticationRequired = () => {}, onSelect = () => {}, onAlerts = () => {}, onRefreshed = () => {}, dialogs = {}, createEditor = createListingsWorkspace }) {
  root.innerHTML = `
    <section class="catalog-view catalog-list" data-view="catalog" aria-label="Listings"></section>
    <section class="catalog-view" data-view="amazon" aria-label="Live Amazon listing" hidden></section>
    <section class="catalog-view" data-view="etsy" aria-label="Live Etsy listing" hidden></section>
    <div class="catalog-draft-view" data-view="draft" hidden><h1 class="catalog-visually-hidden">Amazon draft</h1><div class="catalog-back"><a href="/listings" data-route="">Back to Listings</a><div data-draft-customization></div></div><div data-editor></div></div>`;
  const views = Object.fromEntries([...root.querySelectorAll("[data-view]")].map((node) => [node.dataset.view, node]));
  const editor = createEditor({ root: root.querySelector("[data-editor]"), getAccessToken, onAccessToken, onAuthenticationRequired, onDeleted: showDeletedDraft });

  let itemId = null;
  let catalog = null;
  let catalogError = "";
  let detailsWarning = ""; // what the last downloaded file is missing
  let listing = null;
  let listingError = "";
  let etsyListing = null;
  let etsyListingError = "";
  // The open draft's setting: undefined while loading.
  let draftCustomization;
  let draftCustomizationError = "";
  let filter = "all";
  let search = "";
  let sort = "name";
  let tableScroll = 0;
  let busy = false;
  let epoch = 0;
  let loadingCatalog = null;
  let catalogVersion = 0; // goes up when an action returns a newer list than one still being read
  let reloading = false; // the round-arrow button is working

  const isEtsyRoute = (id) => typeof id === "string" && id.startsWith(ETSY_ROUTE_PREFIX);
  const isAmazonRoute = (id) => typeof id === "string" && id.startsWith(AMAZON_ROUTE_PREFIX);
  const send = (operation) => runAuthenticatedRequest((accessToken) => operation(accessToken), { accessToken: getAccessToken?.() || null, onAccessToken });

  // Shows the shared working dialog, then either closes it or replaces it with the error.
  async function runAction({ title, description, progressLabel, failure, focus = null, onFailure = null }, operation) {
    if (busy) return null;
    const requestEpoch = epoch;
    busy = true;
    dialogs.start?.({ title, description, progressLabel });
    try {
      const result = await send(operation);
      if (requestEpoch !== epoch) return null;
      dialogs.close?.();
      return result;
    } catch (error) {
      if (requestEpoch !== epoch) return null;
      if (isAuthenticationError(error)) { dialogs.close?.(); onAuthenticationRequired(error.message); return null; }
      onFailure?.(error);
      dialogs.error?.(error, failure);
      if (focus) dialogs.onClose?.(() => root.querySelector(focus)?.focus());
      return null;
    } finally {
      if (requestEpoch === epoch) busy = false;
    }
  }

  function navigate(id) { itemId = id; onSelect(id); show(); }

  function show() {
    photoViewer.close();
    const view = !itemId ? "catalog" : isAmazonRoute(itemId) ? "amazon" : isEtsyRoute(itemId) ? "etsy" : "draft";
    for (const [name, node] of Object.entries(views)) node.hidden = name !== view;
    if (view === "catalog") { renderCatalog(); void loadCatalog(); }
    if (view === "amazon") void loadAmazonListing(itemId.slice(AMAZON_ROUTE_PREFIX.length));
    if (view === "etsy") void loadEtsyListing(itemId.slice(ETSY_ROUTE_PREFIX.length));
    if (view === "draft") { void editor.open(itemId); void loadDraftCustomization(itemId); }
  }

  function setCatalog(payload) { catalog = payload; catalogVersion += 1; }

  // Reads the app's database. Only opening the page may go on to read the marketplaces.
  async function loadCatalog({ canCheckServices = true } = {}) {
    if (loadingCatalog) return loadingCatalog;
    const requestEpoch = epoch;
    const requestVersion = catalogVersion;
    loadingCatalog = (async () => {
      try {
        const payload = await send((accessToken) => fetchListingCatalog({ accessToken }));
        if (requestEpoch !== epoch || requestVersion !== catalogVersion) return;
        catalog = payload;
        const returnedFromEtsy = !itemId && sessionStorage.getItem(ETSY_RETURN_KEY) !== null;
        if (returnedFromEtsy) sessionStorage.removeItem(ETSY_RETURN_KEY);
        catalogError = returnedFromEtsy && payload.etsyReconnect ? "Etsy did not finish connecting. Try again." : "";
        renderCatalog();
        // First visit: nothing has been read from the marketplaces yet.
        const firstVisit = payload.sources.every((source) => !source.fetchedAt && !source.error);
        if (canCheckServices && !itemId && !root.hidden && (firstVisit || (returnedFromEtsy && !payload.etsyReconnect))) void refreshCatalog();
      } catch (error) {
        if (requestEpoch !== epoch) return;
        if (isAuthenticationError(error)) { onAuthenticationRequired(error.message); return; }
        if (requestVersion !== catalogVersion) return;
        catalogError = catalog ? `${error.message} What you see below may be out of date.` : error.message;
        renderCatalog();
      } finally {
        if (requestEpoch === epoch) loadingCatalog = null;
      }
    })();
    return loadingCatalog;
  }

  /** The round-arrow button: reads the database again, without contacting ShipStation, Etsy, or Amazon. */
  async function reloadCatalog() {
    if (reloading) return;
    const requestEpoch = epoch;
    reloading = true;
    renderCatalog();
    // A read that is already running may have started before the latest change.
    await loadingCatalog;
    if (requestEpoch === epoch) await loadCatalog({ canCheckServices: false });
    if (requestEpoch !== epoch) return;
    reloading = false;
    renderCatalog();
    // A button that is turned off loses the focus.
    if (!views.catalog.hidden && document.activeElement === document.body) views.catalog.querySelector('[data-action="reload"]').focus({ preventScroll: true });
  }

  async function refreshCatalog() {
    const payload = await runAction({ title: "Refreshing Listings", description: "Reading products from ShipStation and listings from Etsy and Amazon. This can take a minute.", progressLabel: "Checking all three services...", failure: "Unable to refresh listings.", focus: '[data-action="refresh"]' },
      (accessToken) => runCatalogAction({ action: "refreshCatalog", accessToken }));
    if (!payload) return;
    setCatalog(payload);
    catalogError = "";
    renderCatalog();
    onRefreshed();
    root.querySelector('[data-action="refresh"]')?.focus({ preventScroll: true });
  }

  async function reconnectEtsy() {
    const authorizeUrl = await runAction({ title: "Opening Etsy", description: "Etsy will ask you to let this app read and edit your listings, then bring you back to Listings.", progressLabel: "Opening Etsy...", failure: "Unable to open Etsy.", focus: '.catalog-view:not([hidden]) :is([data-action="reconnect-etsy"], [data-etsy-action="reconnect"])' },
      (accessToken) => beginEtsyAuthorization({ accessToken, returnTo: "listings" }));
    if (!authorizeUrl) return;
    sessionStorage.setItem(ETSY_RETURN_KEY, "1");
    window.location.assign(authorizeUrl);
  }

  function notices() {
    const messages = [
      ...(catalogError ? [catalogError] : []),
      ...(detailsWarning ? [detailsWarning] : []),
      ...(catalog?.sources || []).filter((source) => source.error).map((source) => `${SOURCE_NAMES[source.source]} could not be checked. ${source.error}${source.fetchedAt ? ` Showing what it reported ${formatTime(source.fetchedAt)}.` : ""}`),
      ...(catalog?.warnings || []),
    ];
    const reconnect = catalog?.etsyReconnect ? `<p>${escapeHtml(catalog.etsyReconnect)}</p><p><button type="button" class="catalog-button" data-action="reconnect-etsy">Reconnect Etsy</button></p>` : "";
    return messages.length || reconnect ? `<div class="catalog-notices" role="alert">${messages.map((message) => `<p>${escapeHtml(message)}</p>`).join("")}${reconnect}</div>` : "";
  }

  function lastChecked() {
    const times = (catalog?.sources || []).map((source) => source.fetchedAt).filter(Boolean).sort();
    return times.length ? ` Last checked ${formatTime(times[0])}.` : "";
  }

  function etsyCell(row) {
    if (row.matchState === "needed") return `<button type="button" class="catalog-button" data-match="${escapeHtml(row.amazon.sku)}">Match to Etsy</button>`;
    const label = etsyLabel(row);
    const status = row.etsy
      ? `<a href="${escapeHtml(row.etsy.url)}" target="_blank" rel="noopener noreferrer" aria-label="Etsy: ${label}. Opens the Etsy listing in a new tab">${pill(label, row.etsy.forSale ? "good" : "neutral")}</a>`
      : pill(label, "neutral");
    const change = ["saved", "not_on_etsy"].includes(row.matchState) ? `<button type="button" class="catalog-link-button" data-match="${escapeHtml(row.amazon.sku)}">Change match</button>` : "";
    const waiting = row.etsyChangesToConfirm;
    const edit = row.etsy && (row.etsy.forSale || waiting) ? `<a class="catalog-link-button" href="/listings/${encodeURIComponent(ETSY_ROUTE_PREFIX + row.etsy.listingId)}" data-route="${escapeHtml(ETSY_ROUTE_PREFIX + row.etsy.listingId)}" aria-label="Edit Etsy listing: ${escapeHtml(row.title)}">Edit Etsy listing</a>${waiting ? `<span class="catalog-sku">${waiting === 1 ? "1 change" : `${waiting} changes`} to confirm</span>` : ""}` : "";
    return status + edit + change;
  }
  function amazonCell(row) {
    if (row.amazon) return `<a href="/listings/${encodeURIComponent(AMAZON_ROUTE_PREFIX + row.amazon.sku)}" data-route="${escapeHtml(AMAZON_ROUTE_PREFIX + row.amazon.sku)}" aria-label="Amazon: ${amazonLabel(row)}. View the live listing">${pill(amazonLabel(row), row.amazon.buyable ? "good" : row.amazon.isVariationParent ? "neutral" : "bad")}</a>${row.changesToConfirm ? `<span class="catalog-sku">${row.changesToConfirm === 1 ? "1 change" : `${row.changesToConfirm} changes`} to confirm</span>` : ""}${TABLE_TYPE_LABELS[row.customizationType] ? `<span class="catalog-sku">${TABLE_TYPE_LABELS[row.customizationType]}</span>` : ""}`;
    if (row.draft) return `<a href="/listings/${encodeURIComponent(row.draft.id)}" data-route="${escapeHtml(row.draft.id)}">${pill(draftLabel(row.draft), "draft")}</a>`;
    if (row.isAddOn) return '<span class="catalog-muted">Add-on, not for Amazon</span>';
    if (row.etsy) return `<button type="button" class="catalog-button is-accent" data-create="${escapeHtml(row.etsy.listingId)}">Create Amazon Listing</button>`;
    return '<span class="catalog-muted">Needs an Etsy listing first</span>';
  }
  function problemsCell(row) {
    const suggestions = row.suggestions || [];
    const details = (summary, items, className = "") => `<details class="catalog-problems${className}"><summary>${summary}</summary><ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></details>`;
    const problems = row.problems.length ? details(row.problems.length, row.problems) : row.amazon ? '<span class="catalog-muted">None</span>' : "";
    return problems + (suggestions.length ? details("Amazon suggestion", suggestions, " is-suggestion") : "");
  }
  function quantityText(entry) { return entry.fulfilledByAmazon && entry.quantity == null ? "At Amazon" : entry.quantity ?? ""; }

  function renderRows() {
    const body = views.catalog.querySelector("tbody");
    if (!body) return;
    const rows = sortCatalogRows(filterCatalogRows(catalog.rows, { filter, search }), sort);
    body.innerHTML = rows.map((row) => `<tr role="row">
      <th scope="row" role="rowheader"><div class="catalog-product">${photo(row.imageUrl, row.title)}<div><span class="catalog-title">${escapeHtml(row.title)}</span><span class="catalog-sku">${row.sku ? `SKU ${escapeHtml(row.sku)}` : "No SKU"}${row.otherSkus.length ? ` <span title="${escapeHtml(row.otherSkus.join(", "))}">+${row.otherSkus.length} more</span>` : ""}</span>${row.amazon?.color ? `<span class="catalog-sku">Amazon color: <strong>${escapeHtml(row.amazon.color)}</strong></span>` : ""}</div></div></th>
      <td role="cell" data-label="Etsy">${etsyCell(row)}</td><td role="cell" data-label="Etsy sold, 90 days" class="is-num">${row.etsyUnitsSold == null ? "" : row.etsyUnitsSold.toLocaleString("en-US")}</td><td role="cell" data-label="Amazon">${amazonCell(row)}</td>
      <td role="cell" data-label="Amazon price" class="is-num">${row.amazon?.priceCents != null ? `<strong>${money(row.amazon.priceCents)}</strong>` : ""}${row.amazon?.regularPriceCents != null ? `<s><span class="catalog-visually-hidden">Regular price </span>${money(row.amazon.regularPriceCents)}</s>` : ""}</td>
      <td role="cell" data-label="Quantity" class="is-num${row.amazon?.quantity === 0 ? " is-bad" : ""}">${row.amazon && !row.amazon.isVariationParent ? quantityText(row.amazon) : ""}</td><td role="cell" data-label="Problems">${problemsCell(row)}</td></tr>`).join("");
    views.catalog.querySelector("[data-empty]").hidden = rows.length > 0;
    views.catalog.querySelector("[data-empty]").textContent = catalog.rows.length ? "No products match. Clear the search, or choose All or Not for sale." : "No products yet. Use Refresh to read them from ShipStation, Etsy, and Amazon.";
    views.catalog.querySelector("[data-count]").textContent = `Showing ${rows.length.toLocaleString("en-US")} of ${catalog.rows.length.toLocaleString("en-US")} products`;
    views.catalog.querySelectorAll("[data-filter]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.filter === filter)));
    views.catalog.querySelector('[data-action="csv"]').disabled = !rows.length;
  }

  function showRowsFromTop() { renderRows(); views.catalog.querySelector("[data-table-scroll]").scrollTop = 0; }

  function renderCatalog() {
    const table = catalog ? `<div class="catalog-card"><div class="catalog-toolbar"><label><span class="catalog-visually-hidden">Search product or SKU</span><input type="search" data-search placeholder="Search product or SKU" value="${escapeHtml(search)}" /></label>
      <div class="catalog-filters" role="group" aria-label="Filter products">${CATALOG_FILTERS.map(({ id, label, test }) => `<button type="button" data-filter="${id}" aria-pressed="${id === filter}">${label} ${catalog.rows.filter(test).length.toLocaleString("en-US")}</button>`).join("")}</div>
      <label class="catalog-sort">Sort by <select data-sort>${CATALOG_SORTS.map(({ id, label }) => `<option value="${id}"${id === sort ? " selected" : ""}>${label}</option>`).join("")}</select></label></div>
      <div class="catalog-table-wrap" data-table-scroll tabindex="0" role="region" aria-label="Products"><table class="catalog-table" role="table"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Product</th><th scope="col" role="columnheader">Etsy</th><th scope="col" role="columnheader" class="is-num">Etsy sold, 90 days</th><th scope="col" role="columnheader">Amazon</th><th scope="col" role="columnheader" class="is-num">Amazon price</th><th scope="col" role="columnheader" class="is-num">Qty</th><th scope="col" role="columnheader">Problems</th></tr></thead><tbody role="rowgroup"></tbody></table></div>
      <p class="catalog-empty" data-empty hidden></p><p class="catalog-count" data-count role="status"></p></div>` : catalogError ? "" : '<p class="catalog-empty" role="status">Loading listings...</p>';
    const focused = views.catalog.contains(document.activeElement) ? document.activeElement : null;
    const focusName = ["search", "sort", "filter", "action", "match", "create", "route"].find((name) => focused?.dataset[name] !== undefined);
    const selection = focusName === "search" ? [focused.selectionStart, focused.selectionEnd] : null;
    const tableLeft = views.catalog.querySelector("[data-table-scroll]")?.scrollLeft || 0;
    views.catalog.innerHTML = `<header class="catalog-header"><div><div class="catalog-heading"><h1>Listings</h1><button type="button" class="orders-refresh-button" data-action="reload" aria-label="Reload from the database" title="Reload from the database" aria-busy="${reloading}"${reloading ? " disabled" : ""}><svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></svg></button></div><p>Products from ShipStation, plus Etsy and Amazon listings with no orders yet.${lastChecked()}</p></div>
      <div class="catalog-actions"><button type="button" class="catalog-button" data-action="csv" disabled>Download CSV</button><details class="ads-campaign-menu" data-details-menu><summary class="catalog-button" title="Read everything about your listings from Etsy or Amazon">Download all details</summary><div class="ads-campaign-list catalog-download-list" role="group" aria-label="Files">${DETAIL_FILES.map(({ id, label, note }) => `<button type="button" data-download="${id}"><strong>${label}</strong><span>${note}</span></button>`).join("")}</div></details><button type="button" class="catalog-button is-primary" data-action="refresh" title="Check ShipStation, Etsy and Amazon again">Refresh</button></div></header>${notices()}${table}`;
    if (catalog) renderRows();
    const scroller = views.catalog.querySelector("[data-table-scroll]");
    if (scroller) { scroller.scrollTop = tableScroll; scroller.scrollLeft = tableLeft; }
    if (focusName) {
      const next = views.catalog.querySelector(`[data-${focusName}="${CSS.escape(focused.dataset[focusName])}"]`);
      next?.focus({ preventScroll: true });
      if (selection) next?.setSelectionRange(...selection);
    }
  }

  // One answer per design: a draft and every Amazon SKU matched to the same Etsy listing share it.
  function customizationControl(value) {
    const option = (choice, label) => `<option value="${choice}"${(value ?? "") === choice ? " selected" : ""}>${label}</option>`;
    return `<label class="customization-setting">Customization type <select data-customization>${option("", "Not set")}${CUSTOMIZATION_TYPES.map((type) => option(type.value, type.label)).join("")}</select></label>`;
  }
  const CUSTOMIZATION_NOTE = "An Amazon order missing any of this raises an alert. Not set works like Color and text.";

  function renderDraftCustomization() {
    // The draft's checklist needs to know whether this product has customization at all.
    if (itemId) editor.setCustomizationType?.(itemId, draftCustomization);
    views.draft.querySelector("[data-draft-customization]").innerHTML = draftCustomizationError
      ? `<span class="customization-error" role="alert">${escapeHtml(draftCustomizationError)}</span> <button type="button" class="catalog-link-button" data-action="reload-customization">Try again</button>`
      : draftCustomization === undefined ? "" : `${customizationControl(draftCustomization)}<span class="catalog-muted">${CUSTOMIZATION_NOTE}</span>`;
  }

  async function loadDraftCustomization(draftId) {
    const requestEpoch = epoch;
    const current = () => requestEpoch === epoch && itemId === draftId;
    draftCustomization = undefined;
    draftCustomizationError = "";
    renderDraftCustomization();
    try {
      const { customizationType = null } = await send((accessToken) => fetchDraftCustomization({ draftId, accessToken }));
      if (current()) draftCustomization = customizationType;
    } catch (error) {
      if (!current()) return;
      if (isAuthenticationError(error)) { onAuthenticationRequired(error.message); return; }
      draftCustomizationError = error.message;
    }
    if (current()) renderDraftCustomization();
  }

  async function saveCustomization(value) {
    const openedId = itemId;
    const target = isAmazonRoute(openedId) ? { amazonSku: openedId.slice(AMAZON_ROUTE_PREFIX.length) } : { draftId: openedId };
    const payload = await runAction({ title: "Saving Product Setting", description: "Saving what buyers fill in for this product. Nothing changes on Etsy or Amazon.", progressLabel: "Saving...", failure: "Unable to save the product setting.", focus: ".catalog-view:not([hidden]) [data-customization], .catalog-draft-view:not([hidden]) [data-customization]" },
      (accessToken) => runCatalogAction({ action: "saveCustomization", ...target, customizationType: value, accessToken }));
    if (payload) onAlerts(payload.alerts);
    if (itemId !== openedId) return;
    // Rendering again also puts the old choice back after a failure.
    if (target.draftId) { if (payload) draftCustomization = value; renderDraftCustomization(); }
    else if (listing) { if (payload) listing.customizationType = value; renderAmazonListing(); }
    if (payload) root.querySelector(".catalog-view:not([hidden]) [data-customization], .catalog-draft-view:not([hidden]) [data-customization]")?.focus({ preventScroll: true });
  }

  async function loadAmazonListing(sku) {
    const requestEpoch = epoch;
    const current = () => requestEpoch === epoch && itemId === AMAZON_ROUTE_PREFIX + sku;
    if (listing?.sku !== sku) listing = null;
    amazonEditor.clearMessage();
    listingError = "";
    renderAmazonListing();
    try {
      const payload = await send((accessToken) => fetchAmazonListing({ sku, accessToken }));
      if (!current()) return;
      listing = payload.listing;
    } catch (error) {
      if (!current()) return;
      if (isAuthenticationError(error)) { onAuthenticationRequired(error.message); return; }
      listingError = error.message;
    }
    renderAmazonListing();
  }

  // Reads the open listing again after an edit. Quiet when an error dialog is already showing.
  async function reloadAmazonListing({ quiet = false } = {}) {
    const openedId = itemId;
    if (!isAmazonRoute(openedId)) return false;
    const read = (accessToken) => fetchAmazonListing({ sku: openedId.slice(AMAZON_ROUTE_PREFIX.length), accessToken });
    const requestEpoch = epoch;
    const payload = quiet ? await send(read).catch(() => null) : await runAction({ title: "Reading Listing", description: "Reading the live listing from Amazon.", progressLabel: "Reading from Amazon...", failure: "Unable to read the listing.", focus: '[data-edit-action="start"]' }, read);
    if (!payload || requestEpoch !== epoch || itemId !== openedId) return false;
    listing = payload.listing;
    listingError = "";
    renderAmazonListing();
    return true;
  }
  const amazonEditor = createAmazonListingEditor({ root, view: views.amazon, getListing: () => listing, runAction, reload: reloadAmazonListing, render: () => renderAmazonListing(), dialogs });
  const photoViewer = createPhotoViewer({ root });

  async function loadEtsyListing(listingId) {
    const requestEpoch = epoch;
    const current = () => requestEpoch === epoch && itemId === ETSY_ROUTE_PREFIX + listingId;
    if (etsyListing?.listingId !== listingId) etsyListing = null;
    etsyEditor.clearMessage();
    etsyListingError = "";
    renderEtsyListing();
    try {
      const payload = await send((accessToken) => fetchEtsyListing({ listingId, accessToken }));
      if (!current()) return;
      etsyListing = payload.listing;
    } catch (error) {
      if (!current()) return;
      if (isAuthenticationError(error)) { onAuthenticationRequired(error.message); return; }
      etsyListingError = error.message;
    }
    renderEtsyListing();
  }
  // Reads the open listing again after an edit. Quiet when another dialog is already showing.
  async function reloadEtsyListing({ quiet = false } = {}) {
    const openedId = itemId;
    if (!isEtsyRoute(openedId)) return false;
    const read = (accessToken) => fetchEtsyListing({ listingId: openedId.slice(ETSY_ROUTE_PREFIX.length), accessToken });
    const requestEpoch = epoch;
    const payload = quiet ? await send(read).catch(() => null) : await runAction({ title: "Reading Listing", description: "Reading the live listing from Etsy.", progressLabel: "Reading from Etsy...", failure: "Unable to read the listing.", focus: '[data-etsy-action="start"]' }, read);
    if (!payload || requestEpoch !== epoch || itemId !== openedId) return false;
    etsyListing = payload.listing;
    etsyListingError = "";
    renderEtsyListing();
    return true;
  }
  const etsyEditor = createEtsyListingEditor({ root, view: views.etsy, getListing: () => etsyListing, runAction, reload: reloadEtsyListing, render: () => renderEtsyListing(), reconnect: reconnectEtsy, dialogs });

  function renderEtsyListing() {
    const back = '<div class="catalog-back"><a href="/listings" data-route="">Back to Listings</a></div>';
    if (!etsyListing) {
      views.etsy.innerHTML = back + (etsyListingError
        ? `<div class="catalog-notices" role="alert"><p>${escapeHtml(etsyListingError)}</p></div><button type="button" class="catalog-button" data-action="reload-etsy">Try again</button>`
        : '<p class="catalog-empty" role="status">Loading the live listing from Etsy...</p>');
      return;
    }
    const live = etsyListing;
    const isActive = live.state === "active";
    const section = (title, content) => `<section class="catalog-card catalog-section"><h2>${title}</h2>${content}</section>`;
    const none = (message) => `<p class="catalog-muted">${message}</p>`;
    const edit = etsyEditor.parts();
    const prices = (live.editing?.fields || []).filter((field) => field.group === "price");
    const options = (live.editing?.fields || []).find((field) => field.id === "options")?.value || [];
    const facts = [...(prices.length > 1 ? prices.map((field) => [field.label, money(field.value)]) : [["Price", live.priceCents == null ? "Not given" : `${live.hasVariations ? "From " : ""}${money(live.priceCents)}`]]), ["Quantity", live.quantity ?? "Not given"], ["SKU", live.skus.join(", ") || "None"], ...options.map((option) => [option.name, option.choices.map((choice) => `${choice.name}${choice.isOn === false ? " (off)" : ""}`).join(", ")]), ["Listing number", live.listingId]];
    views.etsy.innerHTML = `${back}<header class="catalog-header"><div><p class="eyebrow">${isActive ? "Live on Etsy" : "On Etsy, not for sale"}</p><h1>${escapeHtml(live.title || "Untitled listing")}</h1><p>${pill(isActive ? "For sale" : "Not for sale", isActive ? "good" : "neutral")} Read from Etsy ${escapeHtml(formatTime(live.checkedAt))}.</p></div>
      <div class="catalog-actions">${edit.actions}<a class="catalog-button" href="${escapeHtml(live.url)}" target="_blank" rel="noopener noreferrer">View on Etsy</a></div></header>
      ${etsyListingError ? `<div class="catalog-notices" role="alert"><p>${escapeHtml(etsyListingError)}</p></div>` : ""}
      ${edit.banner}
      ${edit.form || `<div class="catalog-detail"><div>
        ${section("Description", live.description ? `<p class="catalog-description">${escapeHtml(live.description)}</p>` : none("None on this listing."))}
        ${section("Photos", live.images === null ? none("Etsy did not share the photos right now.") : live.images.length ? photoGalleryMarkup(live.images) : none("None on this listing."))}
        ${edit.history}
      </div><div>
        ${section("Tags", live.tags.length ? `<ul>${live.tags.map((tag) => `<li>${escapeHtml(tag)}</li>`).join("")}</ul>` : none("None on this listing."))}
        ${section("Price and stock", `<dl class="catalog-facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`)}
      </div></div>`}`;
  }

  function renderAmazonListing() {
    const back = '<div class="catalog-back"><a href="/listings" data-route="">Back to Listings</a></div>';
    if (!listing) {
      views.amazon.innerHTML = back + (listingError
        ? `<div class="catalog-notices" role="alert"><p>${escapeHtml(listingError)}</p></div><button type="button" class="catalog-button" data-action="reload-amazon">Try again</button>`
        : '<p class="catalog-empty" role="status">Loading the live listing from Amazon...</p>');
      return;
    }
    const facts = [
      ["Price", money(listing.saleState === "active" ? listing.salePriceCents : listing.regularPriceCents) || "Not set"],
      ...(listing.salePriceCents != null ? [["Regular price", money(listing.regularPriceCents) || "Not set"]] : []),
      // The entry that groups variations is never sold, so it has no list price to fill in.
      ...(listing.isVariationParent && listing.listPriceCents == null ? [] : [["List price", money(listing.listPriceCents) || "Not set"]]),
      ...(listing.salePriceCents != null ? [["Sale price", `${money(listing.salePriceCents)}${{ ended: " (sale ended)", scheduled: " (not started yet)" }[listing.saleState] || ""}`], ["Sale starts", listing.saleStartsAt ? formatSaleDate(listing.saleStartsAt) : "Not set"], [listing.saleState === "ended" ? "Sale ended" : "Sale ends", listing.saleEndsAt ? formatSaleDate(listing.saleEndsAt) : "Not set"]] : []),
      ["Quantity", quantityText(listing) === "" ? "Not set" : quantityText(listing)], ["SKU", listing.sku], ...(listing.color ? [["Color", listing.color]] : []), ["ASIN", listing.asin || "Not assigned"], ["Product type", listing.productType || "Not given"],
    ];
    const section = (title, content) => `<section class="catalog-card catalog-section"><h2>${title}</h2>${content}</section>`;
    const edit = amazonEditor.parts();
    const none = (message) => `<p class="catalog-muted">${message}</p>`;
    views.amazon.innerHTML = `${back}<header class="catalog-header"><div><p class="eyebrow">Live on Amazon</p><h1>${escapeHtml(listing.title || "Untitled listing")}</h1><p>${pill(amazonLabel({ amazon: listing }), listing.buyable ? "good" : listing.isVariationParent ? "neutral" : "bad")} Read from Amazon ${escapeHtml(formatTime(listing.checkedAt))}.</p></div>
      <div class="catalog-actions">${edit.actions}${listing.etsy ? `<a class="catalog-button" href="${escapeHtml(listing.etsy.url)}" target="_blank" rel="noopener noreferrer">View on Etsy</a>` : ""}${listing.asin ? `<a class="catalog-button" href="https://www.amazon.com/dp/${encodeURIComponent(listing.asin)}" target="_blank" rel="noopener noreferrer">View on Amazon</a>` : ""}</div></header>
      ${listing.draftId ? `<p class="catalog-note">This app also has a saved draft of this product. Its text can differ from what is live here. <a href="/listings/${encodeURIComponent(listing.draftId)}" data-route="${escapeHtml(listing.draftId)}">Open the draft</a></p>` : ""}
      ${listingError ? `<div class="catalog-notices" role="alert"><p>${escapeHtml(listingError)}</p></div>` : ""}
      ${edit.banner}
      ${edit.form || `<div class="catalog-detail"><div>
        ${section("Problems", listing.issues.length ? `<ul class="catalog-issues">${listing.issues.map((issue) => `<li><strong>${escapeHtml(issue.severity === "ERROR" ? "Error" : issue.severity === "WARNING" ? "Warning" : "Note")}</strong> ${escapeHtml(issue.message || issue.code)}${issue.attributes.length ? ` <span class="catalog-muted">(${escapeHtml(issue.attributes.map((name) => name.replace(/_/g, " ")).join(", "))})</span>` : ""}</li>`).join("")}</ul>` : none("Amazon reports no problems."))}
        ${listing.suggestions?.length ? section("Amazon suggestions", `<ul>${listing.suggestions.map((message) => `<li>${escapeHtml(message)}</li>`).join("")}</ul>`) : ""}
        ${section("Bullet points", listing.bullets.length ? `<ul>${listing.bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join("")}</ul>` : none("None on this listing."))}
        ${section("Description", listing.description ? `<p class="catalog-description">${escapeHtml(listing.description)}</p>` : none("None on this listing."))}
        ${section("Images", listing.images.length ? photoGalleryMarkup(listing.images) : none("None on this listing."))}
        ${edit.history}
      </div><div>
        ${section("Price and stock", `<dl class="catalog-facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`)}
        ${section("Customization", `${customizationControl(listing.customizationType ?? null)}<p class="catalog-muted">${CUSTOMIZATION_NOTE}</p>` + none("Amazon does not share customization settings with this app. Check or change them in Seller Central."))}
        ${section("Other attributes", listing.attributes.length ? `<dl class="catalog-facts">${listing.attributes.map(({ name, value }) => `<div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>` : none("None on this listing."))}
      </div></div>`}`;
  }

  function openMatchDialog(sku) {
    const row = catalog?.rows.find((entry) => entry.amazon?.sku === sku);
    if (!row || busy) return;
    root.insertAdjacentHTML("beforeend", `<dialog class="listings-error-dialog listings-confirm-dialog catalog-match-dialog" aria-labelledby="catalog-match-title"><form class="listings-error-dialog-card" method="dialog"><header><h2 id="catalog-match-title">Match to Etsy</h2><button type="button" class="listings-error-dialog-close" data-cancel aria-label="Close">&#215;</button></header>
      <p>Which Etsy listing is the same product as <strong>${escapeHtml(row.amazon.sku)}</strong>, ${escapeHtml(row.title)}? This is saved in this app only. Nothing changes on Etsy or Amazon.</p>
      <label class="catalog-match-search"><span class="catalog-visually-hidden">Search Etsy listings</span><input type="search" data-match-search placeholder="Search Etsy listings" /></label>
      <fieldset class="catalog-match-options"><legend class="catalog-visually-hidden">Etsy listing</legend>
        <label><input type="radio" name="match" value="notOnEtsy" ${row.matchState === "not_on_etsy" ? "checked" : ""} /><span class="catalog-photo is-empty" aria-hidden="true"></span><span>Not on Etsy</span></label>
        ${row.matchState === "needed" ? "" : '<label><input type="radio" name="match" value="automatic" /><span class="catalog-photo is-empty" aria-hidden="true"></span><span>Match automatically by SKU</span></label>'}
        <div data-match-list></div></fieldset>
      <div class="listings-error-dialog-actions"><button type="button" class="catalog-button" data-cancel>Cancel</button><button type="submit" class="catalog-button is-primary" data-save disabled>Save match</button></div></form></dialog>`);
    const dialog = root.querySelector(".catalog-match-dialog");
    const results = dialog.querySelector("[data-match-list]");
    let chosen = row.matchState === "not_on_etsy" ? "notOnEtsy" : row.etsy?.listingId || "";
    const update = () => { dialog.querySelector("[data-save]").disabled = !chosen; };
    const renderResults = () => {
      const ranked = rankEtsyListings(catalog.etsyListings, row.title, dialog.querySelector("[data-match-search]").value);
      results.innerHTML = ranked.map((entry) => `<div class="catalog-match-row"><label><input type="radio" name="match" aria-label="${escapeHtml(entry.title)}" value="${escapeHtml(entry.listingId)}" ${entry.listingId === chosen ? "checked" : ""} />${photo(entry.imageUrl, entry.title)}<span>${escapeHtml(entry.title)}<span class="catalog-sku">${escapeHtml([`Etsy ${entry.listingId}`, money(entry.priceCents), entry.skus.length ? `SKU ${entry.skus.join(", ")}` : ""].filter(Boolean).join(", "))}</span></span></label><a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer" aria-label="View Etsy listing ${escapeHtml(entry.listingId)} in a new tab">View</a></div>`).join("") || '<p class="catalog-muted">No Etsy listings match that search.</p>';
    };
    const close = () => { dialog.close(); dialog.remove(); views.catalog.querySelector(`[data-match="${CSS.escape(sku)}"]`)?.focus({ preventScroll: true }); };
    dialog.addEventListener("input", (event) => { event.stopPropagation(); if (event.target.matches("[data-match-search]")) renderResults(); });
    dialog.addEventListener("change", (event) => { if (event.target.name === "match") { chosen = event.target.value; update(); } });
    dialog.querySelectorAll("[data-cancel]").forEach((button) => button.addEventListener("click", close));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
    dialog.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!chosen || busy) return;
      const choice = ["notOnEtsy", "automatic"].includes(chosen) ? { choice: chosen } : { choice: "listing", etsyListingId: chosen };
      // The match dialog stays open behind the working dialog, so a failed save keeps the choice.
      const payload = await runAction({ title: "Saving Match", description: "Saving which Etsy listing this Amazon product belongs to.", progressLabel: "Saving...", failure: "Unable to save the match.", focus: ".catalog-match-dialog [data-save]" },
        (accessToken) => runCatalogAction({ action: "saveMatch", amazonSku: sku, ...choice, accessToken }));
      if (!payload) return;
      setCatalog(payload);
      renderCatalog();
      close();
    });
    renderResults();
    update();
    dialog.showModal();
    dialog.querySelector("[data-match-search]").focus();
  }

  async function createDraft(etsyListingId) {
    const payload = await runAction({ title: "Creating Amazon Draft", description: "Copying the text and photos from Etsy into a draft. Nothing is sent to Amazon.", progressLabel: "Reading the Etsy listing...", failure: "Unable to start the Amazon draft.", focus: `[data-create="${etsyListingId}"]` },
      (accessToken) => importEtsyListing({ source: etsyListingId, accessToken }));
    if (payload) navigate(payload.draft.id);
  }

  // The list from before the delete still has the draft, so it is read again. A read that is under way may be older.
  async function showDeletedDraft({ etsyListingId }) {
    const requestEpoch = epoch;
    catalog = null;
    catalogVersion += 1;
    await loadingCatalog;
    if (requestEpoch !== epoch) return;
    navigate(null);
    await loadingCatalog;
    if (requestEpoch !== epoch || itemId) return;
    (views.catalog.querySelector(`[data-create="${CSS.escape(etsyListingId)}"]`) || views.catalog.querySelector("[data-search]"))?.focus();
  }

  function saveCsv(name, csv) {
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `${name}-${new Date().toLocaleDateString("en-CA")}.csv` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function closeDetailsMenu({ focus = false } = {}) {
    const menu = views.catalog.querySelector("[data-details-menu][open]");
    if (!menu) return;
    menu.open = false;
    if (focus) menu.querySelector("summary").focus();
  }

  async function downloadDetails(id) {
    const { label, name, from } = DETAIL_FILES.find((entry) => entry.id === id);
    closeDetailsMenu();
    const payload = await runAction({ title: `Downloading ${label}`, description: `Reading everything about your listings from ${from}. This can take a minute.`, progressLabel: `Reading from ${from}...`, failure: `Unable to download ${label}.`, focus: "[data-details-menu] summary" },
      (accessToken) => fetchListingDetails({ file: id, accessToken }));
    if (!payload) return;
    saveCsv(name, toCsv([payload.header, ...payload.rows]));
    detailsWarning = payload.missing ? `${from} did not share everything about ${payload.missing === 1 ? "1 listing" : `${payload.missing.toLocaleString("en-US")} listings`}, so the ${label} file you downloaded is not complete. Try again in a few minutes.` : "";
    renderCatalog();
    views.catalog.querySelector("[data-details-menu] summary").focus({ preventScroll: true });
  }

  function downloadCsv() {
    const rows = sortCatalogRows(filterCatalogRows(catalog.rows, { filter, search }), sort);
    saveCsv("listings", buildCatalogCsv(rows));
  }

  root.addEventListener("scroll", (event) => { if (event.target.matches?.("[data-table-scroll]")) tableScroll = event.target.scrollTop; }, true);
  root.addEventListener("focusout", (event) => { const menu = event.target.closest("[data-details-menu]"); if (menu && event.relatedTarget && !menu.contains(event.relatedTarget)) closeDetailsMenu(); });
  root.addEventListener("keydown", (event) => { if (event.key === "Escape" && event.target.closest("[data-details-menu][open]")) closeDetailsMenu({ focus: true }); });
  document.addEventListener("click", (event) => { if (!event.target.closest?.("[data-details-menu]")) closeDetailsMenu(); });
  root.addEventListener("input", (event) => { if (event.target.matches("[data-search]")) { search = event.target.value; showRowsFromTop(); } });
  root.addEventListener("change", (event) => { if (event.target.matches("[data-customization]")) void saveCustomization(event.target.value || null); });
  root.addEventListener("change", (event) => { if (event.target.matches("[data-sort]")) { sort = event.target.value; showRowsFromTop(); } });
  root.addEventListener("click", (event) => {
    const route = event.target.closest("[data-route]");
    if (route) {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      navigate(route.dataset.route || null);
      return;
    }
    const control = event.target.closest("[data-filter], [data-match], [data-create], [data-download], [data-action]");
    if (control?.dataset.action === "reload-customization") { void loadDraftCustomization(itemId); return; }
    if (!control || views.draft.contains(control)) return;
    if (control.dataset.filter) { filter = control.dataset.filter; showRowsFromTop(); }
    else if (control.dataset.match) openMatchDialog(control.dataset.match);
    else if (control.dataset.create) void createDraft(control.dataset.create);
    else if (control.dataset.download) void downloadDetails(control.dataset.download);
    else if (control.dataset.action === "reload") void reloadCatalog();
    else if (control.dataset.action === "refresh") void refreshCatalog();
    else if (control.dataset.action === "csv") downloadCsv();
    else if (control.dataset.action === "reconnect-etsy") void reconnectEtsy();
    else if (["reload-amazon", "reload-etsy"].includes(control.dataset.action)) show();
  });

  return {
    get selectedId() { return itemId; },
    isLoaded: () => Boolean(catalog) || editor.isLoaded(),
    open(id = null) { itemId = id && id !== RETIRED_DRAFTS_ROUTE ? id : null; show(); },
    async refresh() { await Promise.all([catalog && !busy ? loadCatalog() : null, editor.refresh()]); },
    reset() {
      epoch += 1;
      itemId = null; catalog = null; catalogError = ""; detailsWarning = ""; listing = null; listingError = ""; etsyListing = null; etsyListingError = ""; draftCustomization = undefined; draftCustomizationError = ""; filter = "all"; search = ""; sort = "name"; tableScroll = 0; busy = false; loadingCatalog = null; reloading = false;
      root.querySelector(".catalog-match-dialog")?.remove();
      photoViewer.close();
      amazonEditor.reset();
      etsyEditor.reset();
      views.amazon.innerHTML = "";
      views.etsy.innerHTML = "";
      renderCatalog();
      editor.reset();
    },
  };
}
