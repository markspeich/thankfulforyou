import { customizationCheckText } from "./amazon-ready-checklist.js";
import { comparison, CUSTOMIZATION_CHECK, FIRST_UNIT_WARNING, issueList } from "./amazon-listing-editor.js";

// The last steps of a draft: offering 1 unit at the draft's price, then raising the
// quantity once the customization is set up, which Amazon allows only after the first
// step. The drafts workspace owns the state; this file only turns it into markup.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const isProcessing = (offer) => ["sending", "accepted"].includes(offer.change?.status);

/** Whether the draft's next price and quantity step can be sent now. */
export const canSendOffer = (state) => Boolean(state?.offer?.found && state.offer.step && !isProcessing(state.offer));
const units = (quantity) => Number(quantity).toLocaleString("en-US");

function statusMarkup(offer) {
  if (!offer.found) return "<p>Amazon is still creating this listing. Check again in a few minutes.</p>";
  const note = offer.missing.length && isProcessing(offer) ? "Amazon accepted the price and quantity but does not show them yet. This can take a while."
    : offer.step && offer.change?.status === "unknown" ? "It is not clear whether Amazon got the last change. Check again before you send it a second time."
      : offer.missing.length ? "Customers can't order this until it has a price and a quantity."
        : isProcessing(offer) ? "Amazon accepted the last price or quantity change but does not show it yet. This can take a while."
        : offer.buyable ? "Customers can buy this listing."
          : offer.problems.length ? "Amazon has the price and quantity, but customers can't buy this yet. Amazon reports:"
            : "Amazon has the price and quantity, but customers can't buy this yet. Amazon gives no reason. It can take a while after sending.";
  return `<p><span class="catalog-pill is-${offer.buyable ? "good" : "draft"}">${offer.buyable ? "For sale" : "Not for sale yet"}</span></p>
    <dl class="amazon-offer-facts"><div><dt>Price on Amazon</dt><dd>${offer.priceCents == null ? "Not set" : money(offer.priceCents)}</dd></div><div><dt>Quantity on Amazon</dt><dd>${offer.quantity ?? "Not set"}</dd></div></dl>
    <p>${note}</p>${offer.missing.length ? "" : offer.buyable ? "" : issueList(offer.problems.map((message) => ({ message })))}
    <p><a href="/listings/${encodeURIComponent(`amazon:${offer.sku}`)}" data-route="${escapeHtml(`amazon:${offer.sku}`)}">Open the Amazon listing</a></p>`;
}

/** `state` is { loading, error, offer }; the price and the customization tick are the draft's saved values. */
export function offerPanelMarkup({ state, dirty, priceCents, customizationCheck = null }) {
  const { loading = false, error = "", offer = null } = state || {};
  const ready = canSendOffer(state);
  const raises = ready && offer.step === "raise";
  const sends = ready ? [offer.missing.includes("price") && `the price ${money(priceCents)}`, offer.sendsListPrice && "the same amount as the list price", (raises || offer.missing.includes("quantity")) && `a quantity of ${units(offer.sendQuantity)}`].filter(Boolean) : [];
  const steps = !ready || !offer.needsCustomization ? ""
    : !raises ? "<p>Amazon takes customization only after a listing is offered for sale, so it starts with 1 unit. You raise the quantity after the customization is set up.</p>"
      : customizationCheck ? `<p>Customization in Seller Central: ${escapeHtml(customizationCheckText(customizationCheck))} You can raise the quantity now.</p>`
        : `<p class="amazon-first-unit"><strong>Set up the customization now.</strong> ${offer.quantity ? FIRST_UNIT_WARNING : "The first unit is gone, and the app does not add another by itself."} <a href="https://sellercentral.amazon.com/inventory" target="_blank" rel="noopener">Open Seller Central</a>, then raise the quantity here.</p>`;
  return `<h4>Offer for sale</h4>${loading ? '<p role="status">Reading the listing from Amazon...</p>' : error ? `<p class="amazon-offer-error" role="alert">${escapeHtml(error)}</p>` : offer ? statusMarkup(offer) : ""}${steps}
    ${ready ? `<p>${dirty ? raises ? "Save the draft before you raise the quantity." : "Save the draft before you offer it for sale." : `This sends ${new Intl.ListFormat("en-US").format(sends)}. You review it before anything is sent.`}</p>` : ""}
    <div class="amazon-sandbox-actions">${ready ? `<button type="button" class="batch-primary-action" data-action="offer-prepare" ${dirty ? "disabled" : ""}>${raises ? `Raise the quantity to ${units(offer.sendQuantity)}` : "Offer for sale"}</button>` : ""}<button type="button" data-action="offer-check" ${loading ? "disabled" : ""}>Check price and stock</button></div>`;
}

/** `check` is the draft's saved customization tick. With it, the review does not ask again. */
export function offerReviewMarkup({ sku, step, change }, check = null) {
  const needsTick = change.needsCustomizationCheck && !check;
  return `<dialog class="listings-error-dialog listings-confirm-dialog amazon-edit-dialog amazon-review-dialog" aria-labelledby="amazon-offer-title"><form class="listings-error-dialog-card" method="dialog" novalidate><header><h2 id="amazon-offer-title">${step === "raise" ? "Raise the quantity?" : "Offer this listing for sale?"}</h2><button type="button" class="listings-error-dialog-close" data-offer-cancel aria-label="Close">&#215;</button></header>
    <p>SKU ${escapeHtml(sku)}. This changes the live listing. Only the fields below are sent.</p>
    <div class="amazon-review-body">${comparison(change)}${change.issues.length ? `<p><strong>Amazon also says</strong></p>${issueList(change.issues)}` : ""}</div>
    ${needsTick ? CUSTOMIZATION_CHECK : change.needsCustomizationCheck ? `<p>Customization in Seller Central: ${escapeHtml(customizationCheckText(check))}</p>` : change.isFirstUnit ? `<p class="amazon-first-unit">${FIRST_UNIT_WARNING}</p>` : ""}
    <div class="listings-error-dialog-actions"><button type="button" class="catalog-button" data-offer-cancel autofocus>Not now</button><button type="submit" class="catalog-button is-primary" data-offer-send ${needsTick ? "disabled" : ""}>Confirm and send</button></div></form></dialog>`;
}
