import { customizationCheckText } from "./amazon-ready-checklist.js";
import { comparison, CUSTOMIZATION_CHECK, issueList } from "./amazon-listing-editor.js";

// The last step of a draft: giving the Amazon listing its price and quantity. The
// drafts workspace owns the state; this file only turns it into markup.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const isProcessing = (offer) => ["sending", "accepted"].includes(offer.change?.status);

/** Whether the draft's price and quantity can be sent now. */
export const canPutOnSale = (state) => Boolean(state?.offer?.found && state.offer.missing.length && !isProcessing(state.offer));

function statusMarkup(offer) {
  if (!offer.found) return "<p>Amazon is still creating this listing. Check again in a few minutes.</p>";
  const note = offer.missing.length && isProcessing(offer) ? "Amazon accepted the price and quantity but does not show them yet. This can take a while."
    : offer.missing.length && offer.change?.status === "unknown" ? "It is not clear whether Amazon got the last change. Check again before you send it a second time."
      : offer.missing.length ? "Customers can't order this until it has a price and a quantity."
        : offer.buyable ? "Customers can buy this listing."
          : offer.problems.length ? "Amazon has the price and quantity, but customers can't buy this yet. Amazon reports:"
            : "Amazon has the price and quantity, but customers can't buy this yet. Amazon gives no reason. It can take a while after sending.";
  return `<p><span class="catalog-pill is-${offer.buyable ? "good" : "draft"}">${offer.buyable ? "For sale" : "Not for sale yet"}</span></p>
    <dl class="amazon-offer-facts"><div><dt>Price on Amazon</dt><dd>${offer.priceCents == null ? "Not set" : money(offer.priceCents)}</dd></div><div><dt>Quantity on Amazon</dt><dd>${offer.quantity ?? "Not set"}</dd></div></dl>
    <p>${note}</p>${offer.missing.length ? "" : offer.buyable ? "" : issueList(offer.problems.map((message) => ({ message })))}
    <p><a href="/listings/${encodeURIComponent(`amazon:${offer.sku}`)}" data-route="${escapeHtml(`amazon:${offer.sku}`)}">Open the Amazon listing</a></p>`;
}

/** `state` is { loading, error, offer }; `price` and `quantity` are the draft's saved values. */
export function offerPanelMarkup({ state, dirty, priceCents, quantity }) {
  const { loading = false, error = "", offer = null } = state || {};
  const ready = canPutOnSale(state);
  const sends = ready ? [offer.missing.includes("price") && `the price ${money(priceCents)}`, offer.missing.includes("quantity") && `a quantity of ${Number(quantity).toLocaleString("en-US")}`].filter(Boolean).join(" and ") : "";
  return `<h4>Offer for sale</h4>${loading ? '<p role="status">Reading the listing from Amazon...</p>' : error ? `<p class="amazon-offer-error" role="alert">${escapeHtml(error)}</p>` : offer ? statusMarkup(offer) : ""}
    ${ready ? `<p>${dirty ? "Save the draft before you offer it for sale." : `This sends ${sends}. You review it before anything is sent.`}</p>` : ""}
    <div class="amazon-sandbox-actions">${ready ? `<button type="button" class="batch-primary-action" data-action="offer-prepare" ${dirty ? "disabled" : ""}>Offer for sale</button>` : ""}<button type="button" data-action="offer-check" ${loading ? "disabled" : ""}>Check price and stock</button></div>`;
}

/** `check` is the draft's saved customization tick. With it, the review does not ask again. */
export function offerReviewMarkup({ sku, change }, check = null) {
  const needsTick = change.needsCustomizationCheck && !check;
  return `<dialog class="listings-error-dialog listings-confirm-dialog amazon-edit-dialog amazon-review-dialog" aria-labelledby="amazon-offer-title"><form class="listings-error-dialog-card" method="dialog" novalidate><header><h2 id="amazon-offer-title">Offer this listing for sale?</h2><button type="button" class="listings-error-dialog-close" data-offer-cancel aria-label="Close">&#215;</button></header>
    <p>SKU ${escapeHtml(sku)}. This changes the live listing. Only the fields below are sent.</p>
    <div class="amazon-review-body">${comparison(change)}${change.issues.length ? `<p><strong>Amazon also says</strong></p>${issueList(change.issues)}` : ""}</div>
    ${needsTick ? CUSTOMIZATION_CHECK : change.needsCustomizationCheck ? `<p>Customization in Seller Central: ${escapeHtml(customizationCheckText(check))}</p>` : ""}
    <div class="listings-error-dialog-actions"><button type="button" class="catalog-button" data-offer-cancel autofocus>Not now</button><button type="submit" class="catalog-button is-primary" data-offer-send ${needsTick ? "disabled" : ""}>Confirm and send</button></div></form></dialog>`;
}
