import { sendTodoFile } from "./todo-api.js";

function headers(accessToken, extra = {}) {
  return { Accept: "application/json", ...extra, ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) };
}

async function responseJson(response, fallback) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || fallback), { status: response.status });
  return payload;
}

export async function fetchListings({ id = null, accessToken = null } = {}) {
  const response = await fetch(id ? `/api/listings?id=${encodeURIComponent(id)}` : "/api/listings", { headers: headers(accessToken) });
  return responseJson(response, "Unable to load listing drafts.");
}

export async function importEtsyListing({ source, accessToken = null }) {
  const response = await fetch("/api/listings", { method: "POST", headers: headers(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify({ action: "import", source }) });
  return responseJson(response, "Unable to import the Etsy listing.");
}

export async function saveListingDraft({ id, revision, changes, accessToken = null }) {
  const response = await fetch("/api/listings", { method: "PATCH", headers: headers(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify({ id, revision, changes }) });
  return responseJson(response, "Unable to save the listing draft.");
}

export async function runListingAction({ action, id, revision, accessToken = null, ...values }) {
  const response = await fetch("/api/listings", { method: "POST", headers: headers(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify({ action, id, revision, ...values }) });
  return responseJson(response, "Unable to update the listing draft.");
}

export async function fetchListingCopyPrompt({ accessToken = null } = {}) {
  return responseJson(await fetch("/api/listings?setting=copyPrompt", { headers: headers(accessToken) }), "Unable to load the copy prompt.");
}
export async function saveListingCopyPrompt({ prompt, accessToken = null }) {
  return responseJson(await fetch("/api/listings", { method: "POST", headers: headers(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify({ action: "saveCopyPrompt", prompt }) }), "Unable to save the copy prompt.");
}

export async function fetchListingCatalog({ accessToken = null } = {}) {
  return responseJson(await fetch("/api/listings?view=catalog", { headers: headers(accessToken) }), "Unable to load listings.");
}
/** One file of `Download all details`: `{ header, rows, missing }`. */
export async function fetchListingDetails({ file, accessToken = null }) {
  return responseJson(await fetch(`/api/listings?view=details&file=${encodeURIComponent(file)}`, { headers: headers(accessToken) }), "Unable to read the listing details.");
}
export async function fetchAmazonListing({ sku, accessToken = null }) {
  return responseJson(await fetch(`/api/listings?amazonSku=${encodeURIComponent(sku)}`, { headers: headers(accessToken) }), "Unable to load the Amazon listing.");
}
export async function fetchAmazonConfirmers({ accessToken = null } = {}) {
  return responseJson(await fetch("/api/listings?view=amazonConfirmers", { headers: headers(accessToken) }), "Unable to load who can confirm Amazon changes.");
}
export async function fetchEtsyListing({ listingId, accessToken = null }) {
  return responseJson(await fetch(`/api/listings?etsyListing=${encodeURIComponent(listingId)}`, { headers: headers(accessToken) }), "Unable to load the Etsy listing.");
}
/** Sends a new photo straight to storage, where it waits until the change is confirmed. Returns its path there. */
export async function uploadEtsyPhoto({ listingId, file, accessToken = null }) {
  const { path, upload } = await runCatalogAction({ action: "startEtsyPhoto", etsyListingId: listingId, type: file.type, size: file.size, accessToken });
  await sendTodoFile({ upload, file });
  return path;
}
export async function fetchEtsyConfirmers({ accessToken = null } = {}) {
  return responseJson(await fetch("/api/listings?view=etsyConfirmers", { headers: headers(accessToken) }), "Unable to load who can confirm Etsy changes.");
}
export async function fetchAlerts({ accessToken = null } = {}) {
  return responseJson(await fetch("/api/listings?view=alerts", { headers: headers(accessToken) }), "Unable to load alerts.");
}
export async function fetchDraftCustomization({ draftId, accessToken = null }) {
  return responseJson(await fetch(`/api/listings?view=customization&draftId=${encodeURIComponent(draftId)}`, { headers: headers(accessToken) }), "Unable to load the customization type.");
}
export async function fetchAmazonOffer({ draftId, sku = null, accessToken = null }) {
  return responseJson(await fetch(`/api/listings?view=amazonOffer&draftId=${encodeURIComponent(draftId)}${sku ? `&sku=${encodeURIComponent(sku)}` : ""}`, { headers: headers(accessToken) }), "Unable to read the price and stock from Amazon.");
}
export async function fetchAmazonProductTypes({ title, accessToken = null }) {
  return responseJson(await fetch(`/api/listings?view=amazonProductTypes&title=${encodeURIComponent(title)}`, { headers: headers(accessToken) }), "Unable to read product types from Amazon.");
}
export async function fetchAmazonProductFields({ draftId, productType, fields = [], accessToken = null }) {
  const query = new URLSearchParams({ view: "amazonProductFields", draftId, productType, ...(fields.length ? { fields: fields.join(",") } : {}) });
  return responseJson(await fetch(`/api/listings?${query}`, { headers: headers(accessToken) }), "Unable to read the fields Amazon requires.");
}
export async function runCatalogAction({ accessToken = null, ...payload }) {
  return responseJson(await fetch("/api/listings", { method: "POST", headers: headers(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify(payload) }), "Unable to update listings.");
}
