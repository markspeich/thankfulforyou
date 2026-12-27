import { comparison, FIRST_UNIT_WARNING, issueList } from "./amazon-listing-editor.js";
import { canSendOffer } from "./amazon-offer-panel.js";
import { MAX_COLORS, photosFor, titleFor } from "./amazon-colors.js";
import { TITLE_LIMIT, customizationCheckText, titleLength, titleWarning } from "./amazon-ready-checklist.js";
import { photoButtonMarkup } from "./photo-viewer.js";

// The variations of an Amazon draft, which are colors so far: the list to fill in, what Amazon said about each one, and
// offering them for sale. amazon-color-actions.js owns the state; this file only turns it into markup.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const units = (quantity) => Number(quantity).toLocaleString("en-US");
const pill = (tone, text) => `<span class="catalog-pill is-${tone}">${escapeHtml(text)}</span>`;
const isError = (issue) => String(issue.severity).toUpperCase() === "ERROR";

/** What a price or quantity field shows. Anything that is not valid stays as it was typed. */
export const priceText = (cents) => (cents === null ? "" : Number.isInteger(cents) ? (cents / 100).toFixed(2) : String(cents));

/** What stands under a variation's title box. A sent title can't change here, so it gets no advice. */
export function titleNote({ draft, color, isSent }) {
  const length = titleLength(titleFor(draft, color));
  const isLong = length > TITLE_LIMIT;
  if (!color.title) return { isLong, text: `Uses the draft's title: ${length} of ${TITLE_LIMIT} characters.` };
  return { isLong, text: (!isSent && titleWarning(color.title)) || `${length} of ${TITLE_LIMIT} characters.` };
}
function titleField({ draft, color, index, isSent }) {
  const { text, isLong } = titleNote({ draft, color, isSent });
  return `<div class="color-title"><label>Title<input data-color-index="${index}" data-color-field="title" value="${escapeHtml(color.title || "")}" placeholder="${escapeHtml(draft.title)}" maxlength="200" aria-describedby="color-title-note-${index}" ${isSent ? "disabled" : ""} /></label><span id="color-title-note-${index}" class="color-title-note ${isLong ? "is-long" : ""}" data-color-title-note="${index}">${escapeHtml(text)}</span></div>`;
}

/** A dropdown of the draft's photos. A photo another variation has says so. */
function photoPicker({ draft, color, index, name }) {
  const image = draft.images.find((entry) => entry.id === color.imageId);
  const errorId = `color-error-${index}-imageId`;
  const owners = new Map(draft.amazonProductionDetails.colors.items.map((item, position) => [item.imageId, position === index ? "" : item.name || `Variation ${position + 1}`]));
  const options = draft.images.map((entry, position) => {
    const owner = owners.get(entry.id);
    return `<button type="button" data-action="color-photo-choose" data-color-index="${index}" data-color-photo="${escapeHtml(entry.id)}" aria-pressed="${entry.id === color.imageId}" aria-label="Photo ${position + 1}${entry.main ? ", the draft's main photo" : ""}${owner ? `, used by ${escapeHtml(owner)}` : ""}"><img src="${escapeHtml(entry.url)}" alt="" loading="lazy" />${owner ? `<span>Used by ${escapeHtml(owner)}</span>` : ""}</button>`;
  }).join("");
  return `<div class="photo-picker-field"><span id="color-photo-label-${index}">Main photo</span>
    <div class="photo-picker"><button type="button" class="photo-picker-button" data-action="color-photo" data-color-index="${index}" data-color-field="imageId" aria-expanded="false" aria-controls="color-photos-${index}" aria-label="${image ? "Change" : "Choose"} the main photo of ${escapeHtml(name)}" aria-describedby="${errorId}">${image ? `<img src="${escapeHtml(image.url)}" alt="" />` : "<span>Choose a photo</span>"}</button>
    <div class="photo-picker-options" id="color-photos-${index}" data-photo-options role="group" aria-label="Photos for ${escapeHtml(name)}" hidden>${options || "<p>This draft has no photos yet.</p>"}</div></div>
    <span class="production-detail-error" data-color-error="${index}:imageId" id="${errorId}" hidden></span></div>`;
}

function colorCard({ draft, color, index, isSent }) {
  const image = draft.images.find((entry) => entry.id === color.imageId);
  const name = color.name || `Variation ${index + 1}`;
  const field = (key, label, control) => `<label>${label}${control}<span class="production-detail-error" data-color-error="${index}:${key}" id="color-error-${index}-${key}" hidden></span></label>`;
  const attributes = (key) => `data-color-index="${index}" data-color-field="${key}" aria-describedby="color-error-${index}-${key}"`;
  return `<li><div class="color-card" role="group" aria-label="${escapeHtml(name)}">
    <div class="color-photo">${image ? photoButtonMarkup(image.url, `Main photo of ${name}`) : "<span>No photo yet</span>"}</div>
    <div class="color-fields">
      ${field("name", "Variation", `<input ${attributes("name")} value="${escapeHtml(color.name)}" maxlength="100" ${isSent ? "disabled" : ""} />`)}
      ${field("sku", "SKU", `<input ${attributes("sku")} value="${escapeHtml(color.sku)}" maxlength="40" ${isSent ? "disabled" : ""} />`)}
      ${titleField({ draft, color, index, isSent })}
      ${photoPicker({ draft, color, index, name })}
      ${field("priceCents", "Price (USD)", `<input ${attributes("priceCents")} value="${escapeHtml(priceText(color.priceCents))}" placeholder="${(draft.basePriceCents / 100).toFixed(2)}" inputmode="decimal" />`)}
      ${field("quantity", "Quantity", `<input ${attributes("quantity")} value="${escapeHtml(color.quantity ?? "")}" placeholder="${escapeHtml(draft.amazonProductionDetails.quantity)}" inputmode="numeric" />`)}
    </div>
    ${isSent ? "<p>Already sent to Amazon, so its name, SKU, and title stay. Change the title with Edit listing on the Amazon listing.</p>" : `<button type="button" class="catalog-link-button" data-action="color-remove" data-color-remove="${index}" aria-label="Remove ${escapeHtml(name)}">Remove</button>`}
  </div></li>`;
}

/** `options` are the Etsy options to choose from, when it is not clear which one is the color. */
export function colorEditorMarkup({ draft, entries, submitted, options = null }) {
  const colors = draft.amazonProductionDetails.colors;
  const sent = new Set(entries.filter((entry) => entry.sent).map((entry) => entry.sku));
  const toggle = `<label class="listings-check"><input type="checkbox" data-action="color-toggle" ${colors ? "checked" : ""} ${submitted ? "disabled" : ""} /> This product has variations</label>`;
  if (!colors) return `<h3 id="colors-title">Variations</h3>${toggle}<p>${submitted ? "This listing was sent to Amazon by itself, so it can't get variations here." : "Amazon gets one page where shoppers choose a variation, for now a color. Each variation is its own listing with its own SKU, photo, price, and quantity."}</p>`;
  return `<h3 id="colors-title">Variations</h3>${toggle}
    <p>The description, bullets, product details, and other photos are shared. A variation's main photo is not shown on the others. Leave a title, price, or quantity empty to use the draft's. The main entry always has the draft's title.</p>
    <label class="color-parent">Main entry SKU<input data-color-parent value="${escapeHtml(colors.parentSku)}" maxlength="40" aria-describedby="color-parent-note color-error-parent" ${sent.has(colors.parentSku) ? "disabled" : ""} /><span id="color-parent-note">The main entry groups the variations. Nobody can buy it, so it has no price or stock.</span><span class="production-detail-error" data-color-error="parentSku" id="color-error-parent" hidden></span></label>
    <ol class="color-list">${colors.items.map((color, index) => colorCard({ draft, color, index, isSent: sent.has(color.sku) })).join("")}</ol>
    ${options ? `<div class="color-options" role="group" aria-label="Etsy options"><p>${options.length ? "Which Etsy option has the variations?" : "This Etsy listing has no options. Type the variations instead."}</p>${options.map((option, index) => `<button type="button" data-action="color-option" data-color-option="${index}">${escapeHtml(option.name)} (${option.values.length})</button>`).join("")}</div>` : ""}
    <span class="production-detail-error" data-color-error="items" hidden></span>
    <div class="amazon-sandbox-actions"><button type="button" data-action="color-add" ${colors.items.length >= MAX_COLORS ? "disabled" : ""}>Add a variation</button><button type="button" data-action="color-load" ${colors.items.length >= MAX_COLORS ? "disabled" : ""}>Load variations from Etsy</button></div>`;
}

/** Where one entry stands, in a word or two. */
export function entryStatus({ sent, onAmazon, checked, answer }) {
  const hasErrors = (answer?.issues || []).some(isError);
  if (onAmazon) return hasErrors ? { tone: "draft", label: "On Amazon, with problems" } : { tone: "good", label: "On Amazon" };
  if (sent) return answer?.status === "unknown" ? { tone: "draft", label: "Not clear" } : answer?.status === "unconfirmed" ? { tone: "neutral", label: "Not on Amazon yet" } : { tone: "neutral", label: "Sent" };
  if (answer?.action === "submit" && ["invalid", "failed"].includes(answer.status)) return { tone: "draft", label: "Not created" };
  if (checked) return { tone: "good", label: "Check passed" };
  return answer?.action === "validate" && ["invalid", "failed"].includes(answer.status) ? { tone: "draft", label: "Has a problem" } : { tone: "neutral", label: "Not checked yet" };
}

function entryMarkup(entry, dirty) {
  const { tone, label } = entryStatus(entry);
  const issues = (entry.answer?.issues || []).filter((issue) => issue.message && String(issue.severity).toUpperCase() !== "INFO");
  return `<li class="color-status"><div><strong>${escapeHtml(entry.name)}</strong> <span>${escapeHtml(entry.sku || "No SKU yet")}</span></div>${pill(tone, label)}
    ${issues.length ? issueList(issues) : ""}
    ${entry.sent ? `<div class="color-links"><a href="/listings/${encodeURIComponent(`amazon:${entry.sku}`)}" data-route="${escapeHtml(`amazon:${entry.sku}`)}" aria-label="Open the Amazon listing of ${escapeHtml(entry.name)}">Open the Amazon listing</a><button type="button" class="catalog-link-button" data-action="production-photos" data-color-photos="${escapeHtml(entry.sku)}" aria-label="Preview new photos for ${escapeHtml(entry.name)}" ${dirty ? "disabled" : ""}>Preview new photos</button></div>` : ""}</li>`;
}

export const createLabel = (entries) => (entries.some((entry) => entry.sent) ? "Send the rest" : "Review and create on Amazon");

export function colorProductionMarkup({ entries, dirty, canCreate, submitted }) {
  if (!entries.length) return "<h4>Main entry and variations</h4><p>Save the draft to check its variations with Amazon.</p>";
  return `<h4>Main entry and variations</h4><ul class="color-statuses">${entries.map((entry) => entryMarkup(entry, dirty)).join("")}</ul>
    <div class="amazon-sandbox-actions"><button type="button" data-action="production-validate" ${dirty ? "disabled" : ""}>Validate with Amazon</button><button type="button" data-action="production-submit" ${dirty || !canCreate ? "disabled" : ""}>${createLabel(entries)}</button><button type="button" data-action="production-status" ${dirty || !submitted ? "disabled" : ""}>Check Amazon status</button></div>`;
}

/** The step a color can take now: "first" offers it for sale, "raise" brings it to its full quantity. */
export function nextOfferStep(state, check) {
  if (!canSendOffer(state)) return null;
  return state.offer.step === "raise" && state.offer.needsCustomization && !check ? null : state.offer.step;
}

function offerRow({ entry, state, check, needsTick }) {
  const offer = state?.offer;
  const status = state?.loading || !state ? pill("neutral", "Reading...") : state.error ? `<p class="amazon-offer-error" role="alert">${escapeHtml(state.error)}</p>`
    : !offer.found ? pill("neutral", "Amazon is still creating it") : pill(offer.buyable ? "good" : "draft", offer.buyable ? "For sale" : "Not for sale yet");
  const canTick = Boolean(check) || Boolean(offer?.found && !offer.missing.length);
  const isWaiting = ["sending", "accepted"].includes(offer?.change?.status);
  return `<li class="color-status"><div><strong>${escapeHtml(entry.name)}</strong></div>${status}
    ${offer?.found ? `<p>Price on Amazon: ${offer.priceCents == null ? "not set" : money(offer.priceCents)}. Quantity: ${offer.quantity ?? "not set"}.${isWaiting ? " Amazon accepted the last change but does not show it yet." : ""}</p>${!offer.missing.length && offer.problems.length ? issueList(offer.problems.map((message) => ({ message }))) : ""}` : ""}
    ${needsTick ? `<label class="ready-tick"><input type="checkbox" data-action="color-check" data-color-check="${escapeHtml(entry.sku)}" ${check ? "checked" : ""} ${canTick ? "" : "disabled"} /> <span>Customization of ${escapeHtml(entry.name)} done in Seller Central${check ? `. ${escapeHtml(customizationCheckText(check))}` : canTick ? "" : " (offer 1 unit first)"}</span></label>` : ""}</li>`;
}

export function colorOfferMarkup({ entries, offers, checks, dirty, needsTick }) {
  const sent = entries.filter((entry) => entry.sent && entry.role === "color");
  if (!sent.length) return "";
  const count = (step) => sent.filter((entry) => nextOfferStep(offers.get(entry.sku), checks[entry.sku]) === step).length;
  const plural = (value) => `${value} variation${value === 1 ? "" : "s"}`;
  const first = count("first"); const raise = count("raise");
  const isLoading = sent.some((entry) => offers.get(entry.sku)?.loading);
  return `<h4>Offer for sale</h4><p>${needsTick ? "Amazon takes customization only after a variation is offered for sale, so each starts with 1 unit. Set up the customization of each variation in Seller Central, tick it here, then raise its quantity." : "Send the price and quantity of each variation. You review them before anything is sent."}</p>
    ${needsTick ? '<p><a href="https://sellercentral.amazon.com/inventory" target="_blank" rel="noopener">Open Seller Central</a></p>' : ""}
    <ul class="color-statuses">${sent.map((entry) => offerRow({ entry, state: offers.get(entry.sku), check: checks[entry.sku], needsTick })).join("")}</ul>
    <div class="amazon-sandbox-actions">${first ? `<button type="button" class="batch-primary-action" data-action="color-offer" data-step="first" ${dirty ? "disabled" : ""}>Offer ${plural(first)} for sale</button>` : ""}${raise ? `<button type="button" class="batch-primary-action" data-action="color-offer" data-step="raise" ${dirty ? "disabled" : ""}>Raise the quantity of ${plural(raise)}</button>` : ""}<button type="button" data-action="color-offer-check" ${isLoading ? "disabled" : ""}>Check price and stock</button></div>`;
}

const dialog = ({ id, title, body, action }) => `<dialog class="listings-error-dialog listings-confirm-dialog amazon-edit-dialog amazon-review-dialog color-dialog" aria-labelledby="${id}"><form class="listings-error-dialog-card" method="dialog" novalidate><header><h2 id="${id}">${title}</h2><button type="button" class="listings-error-dialog-close" data-dialog-cancel aria-label="Close">&#215;</button></header>${body}
  <div class="listings-error-dialog-actions"><button type="button" class="catalog-button" data-dialog-cancel autofocus>Not now</button><button type="submit" class="catalog-button is-primary">${action}</button></div></form></dialog>`;

/** Everything about to be created, before anything is sent. */
export function createReviewMarkup({ draft, entries }) {
  const colors = draft.amazonProductionDetails.colors;
  const pending = entries.filter((entry) => entry.canSend);
  const row = (entry) => {
    const color = entry.role === "color" ? colors.items[entry.index] : null;
    const photos = photosFor(draft, color ? color.imageId : draft.images.find((image) => image.main)?.id);
    return `<li class="color-review">${photos[0] ? photoButtonMarkup(photos[0].url, `Main photo of ${entry.name}`) : "<span></span>"}<div><strong>${escapeHtml(entry.name)}</strong><span class="color-review-title">${escapeHtml(titleFor(draft, color))}</span><span>SKU ${escapeHtml(entry.sku)}</span><span>${photos.length} photo${photos.length === 1 ? "" : "s"}</span><span>${color ? `${money(color.priceCents ?? draft.basePriceCents)}, ${units(color.quantity ?? draft.amazonProductionDetails.quantity)} units later` : "No price or stock. Nobody can buy it."}</span></div></li>`;
  };
  return dialog({ id: "color-create-title", title: `Create ${pending.length} Amazon listing${pending.length === 1 ? "" : "s"}?`, action: "Confirm and create",
    body: `<p>This creates real listings in your Amazon account, one after the other. If Amazon refuses one, the app stops there. SKUs can't be changed afterward, and the app can't delete a listing.</p><div class="amazon-review-body"><ul class="color-reviews">${pending.map(row).join("")}</ul></div><p>No price or quantity is sent now. That is the next step, with its own review.</p>` });
}

/** The price and quantity of several colors in one review. */
export function colorOfferReviewMarkup({ step, prepared }) {
  return dialog({ id: "color-offer-title", title: step === "raise" ? "Raise the quantity of these variations?" : "Offer these variations for sale?", action: "Confirm and send",
    body: `<p>This changes the live listings. Only the fields below are sent.</p><div class="amazon-review-body">${prepared.map(({ entry, offer }) => `<section><h3>${escapeHtml(entry.name)}</h3><p>SKU ${escapeHtml(entry.sku)}</p>${comparison(offer.change)}${offer.change.issues.length ? `<p><strong>Amazon also says</strong></p>${issueList(offer.change.issues)}` : ""}</section>`).join("")}</div>${prepared.some(({ offer }) => offer.change.isFirstUnit) ? `<p class="amazon-first-unit">${FIRST_UNIT_WARNING}</p>` : ""}` });
}
