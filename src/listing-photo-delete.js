import { fetchListings, runListingAction } from "./listings-api.js";
import { photoDeletionProblem } from "./amazon-colors.js";
import { photoButtonMarkup } from "./photo-viewer.js";

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const listingName = ({ name, sku }) => name || `SKU ${sku}`;
const names = (listings) => listings.map(listingName).join(", ");

export const deleteButtonMarkup = (image, label) => `<button type="button" class="listings-image-delete" data-delete-image="${escapeHtml(image.id)}" aria-label="Delete ${escapeHtml(label)}">Delete</button>`;

/** The Etsy photos at the top of the draft. One that was deleted from the Amazon photos can be put back. */
export function etsyPhotosMarkup(photos) {
  return photos.map(({ id, url, removed }, index) => {
    const name = `Etsy photo ${index + 1}`;
    return `<div class="listings-source-photo ${removed ? "is-removed" : ""}">${photoButtonMarkup(url, name)}${removed ? `<span>Not in the Amazon photos</span><button type="button" data-restore-image="${escapeHtml(id)}" aria-label="Add ${name} to Amazon photos">Add to Amazon photos</button>` : ""}</div>`;
  }).join("");
}

function photoList(urls, label) {
  return `<ol class="amazon-photo-list" data-photo-gallery>${urls.map((url, index) => `<li>${photoButtonMarkup(url, `${label} ${index + 1}`)}<span>${index ? index + 1 : "Main photo"}</span></li>`).join("")}</ol>`;
}

/** `removals` are the Amazon listings that show the photo, `done` the ones it was already taken off. */
export function deleteReviewMarkup({ image, removals, done, wasChecked }) {
  const isEtsy = image.kind === "original";
  const isLive = removals.length > 0;
  const draftText = isEtsy
    ? "The photo leaves the Amazon photos of this draft. It stays in Etsy listing details at the top, where Add to Amazon photos puts it back. Your Etsy listing does not change."
    : "The photo is deleted for good. It can't be brought back.";
  const liveText = `This also changes ${removals.length === 1 ? "the live Amazon listing" : `${removals.length} live Amazon listings: ${escapeHtml(names(removals))}`}. Only this photo is taken off. Amazon can take an hour or more to show it.`;
  const replacesMain = removals.some((removal) => removal.replacesMain);
  return `<dialog class="listings-error-dialog listings-confirm-dialog amazon-photo-dialog photo-delete-dialog" aria-labelledby="photo-delete-title"><form class="listings-error-dialog-card" method="dialog"><header><h2 id="photo-delete-title">${isLive ? "Delete this photo from the draft and from Amazon?" : "Delete this photo?"}</h2><button type="button" class="listings-error-dialog-close" data-dialog-cancel aria-label="Close">&#215;</button></header>
    <div class="photo-delete-target">${photoButtonMarkup(image.url, "Photo to delete")}<div><p>${draftText}</p>${isLive ? `<p>${liveText}</p>` : wasChecked ? "<p>Amazon does not show this photo, so only the draft changes.</p>" : ""}${replacesMain ? "<p>It is still the main photo on Amazon, so your new main image takes its place there.</p>" : ""}${done.length ? `<p>Already taken off: ${escapeHtml(names(done))}.</p>` : ""}</div></div>
    ${isLive ? `<div class="amazon-photo-sets">${removals.map((removal) => `<section><h3>${escapeHtml(listingName(removal))}: after deleting</h3>${photoList(removal.next, "Photo after deleting")}<h3>${escapeHtml(listingName(removal))}: on Amazon now</h3>${photoList(removal.current, "Current photo")}</section>`).join("")}</div>` : ""}
    <div class="listings-error-dialog-actions"><button type="button" data-dialog-cancel autofocus>Cancel</button><button type="submit" class="batch-primary-action">Delete photo</button></div></form></dialog>`;
}

/**
 * Deleting a photo from the open draft and putting an Etsy photo back. A photo that is on Amazon is taken off there
 * first, one listing per request, and leaves the draft only when all of them accepted. `host` is the drafts workspace.
 */
export function createPhotoDeletion({ root, host }) {
  let openDialog = null;

  function review(markup) {
    return new Promise((resolve) => {
      // Next to the workspace, which replaces its own markup whenever it renders.
      const page = root.parentElement;
      page.insertAdjacentHTML("beforeend", markup);
      const dialog = page.lastElementChild;
      const finish = (accepted) => { if (openDialog !== finish) return; openDialog = null; dialog.remove(); resolve(accepted); };
      openDialog = finish;
      dialog.querySelectorAll("[data-dialog-cancel]").forEach((button) => button.addEventListener("click", () => finish(false)));
      dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(false); });
      dialog.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); finish(true); });
      dialog.showModal();
      dialog.querySelector("[autofocus]").focus();
    });
  }

  const call = (draft, imageId, action, values = {}) => runListingAction({ action, id: draft.id, revision: draft.revision, imageId, ...values, accessToken: host.token() });

  // Asks Amazon about each listing. Returns null when that failed; the reason is then on screen.
  async function findOnAmazon(draft, imageId) {
    if (!host.isAmazonConnected()) return { listings: [], answers: new Map() };
    let listings = null; const answers = new Map();
    const result = await host.request(async () => {
      listings ??= (await call(draft, imageId, "checkPhotoRemoval")).listings;
      const pending = listings.filter((listing) => listing.state === "check");
      for (const listing of pending) {
        // A renewed sign-in runs this again, and it continues with the next one.
        if (answers.has(listing.sku)) continue;
        host.showProgress(`Checking the photo on Amazon${pending.length > 1 ? `, ${listingName(listing)} (${answers.size + 1} of ${pending.length})` : ""}...`);
        answers.set(listing.sku, (await call(draft, imageId, "checkPhotoRemoval", { sku: listing.sku })).removal);
      }
      return true;
    }, null, "Checking the photo...");
    return result ? { listings, answers } : null;
  }

  async function remove(draft, imageId) {
    const focus = `[data-delete-image="${imageId}"]`;
    if (host.blockDirty("Save the draft before deleting a photo.")) return;
    const problem = photoDeletionProblem(draft, imageId);
    if (problem) { host.showResult(problem, focus, "This photo can't be deleted yet"); return; }
    const epoch = host.epoch(); const image = draft.images.find((entry) => entry.id === imageId); const position = draft.images.indexOf(image);
    const found = await findOnAmazon(draft, imageId);
    if (!found || epoch !== host.epoch()) return;
    const removals = [...found.answers.values()].filter((answer) => answer.onAmazon);
    const done = found.listings.filter((listing) => listing.state === "removed");
    if (removals.length && !host.canConfirm()) {
      host.showResult("This photo is on Amazon, and your sign-in can't change Amazon listings. Someone listed under Who can confirm has to delete it. Nothing was changed.", focus, "This photo can't be deleted yet");
      return;
    }
    if (!await review(deleteReviewMarkup({ image, removals, done, wasChecked: found.listings.length > 0 })) || epoch !== host.epoch()) { root.querySelector(focus)?.focus({ preventScroll: true }); return; }
    const sent = []; const refused = []; let failure = "";
    const latest = await host.request(async () => {
      for (const removal of removals) {
        if (sent.includes(removal) || refused.some((entry) => entry.removal === removal)) continue;
        host.showProgress(`Taking the photo off Amazon${removals.length > 1 ? `, ${listingName(removal)} (${sent.length + refused.length + 1} of ${removals.length})` : ""}...`);
        try { await call(draft, imageId, "sendPhotoRemoval", { sku: removal.sku, confirmRemoval: true }); sent.push(removal); }
        catch (error) { if (error?.status === 401) throw error; refused.push({ removal, message: error.message }); }
      }
      if (!refused.length) {
        host.showProgress("Deleting the photo from the draft...");
        try { return (await call(draft, imageId, "deleteImage", { confirmDelete: true })).draft; }
        catch (error) {
          if (error?.status === 401 || !sent.length) throw error;
          failure = `Amazon accepted the change, but the photo is still in the draft: ${error.message} Press Delete again to finish.`;
        }
      } else {
        const taken = [...done, ...sent];
        failure = `${taken.length ? `Taken off: ${names(taken)}. ` : ""}Not taken off: ${refused.map(({ removal, message }) => `${listingName(removal)}: ${message}`).join(" ")} The photo is still in the draft. Press Delete again to try the rest.`;
      }
      // The attempt history shows what happened.
      return (await fetchListings({ id: draft.id, accessToken: host.token() })).draft;
    }, (next) => { if (sent.length) host.forgetOffers(draft); host.replace(next); }, "Deleting the photo...");
    if (epoch !== host.epoch()) return;
    if (failure) { host.showError(failure, focus); host.render(); return; }
    if (!latest) return;
    const buttons = root.querySelectorAll("[data-delete-image]");
    const next = buttons[Math.min(position, buttons.length - 1)];
    if (sent.length) host.showResult(`The photo is deleted. Amazon accepted the change${sent.length > 1 ? ` for ${names(sent)}` : ""}. It can take an hour or more to show.`, `[data-delete-image="${next?.dataset.deleteImage}"]`, "Photo deleted");
    else next?.focus({ preventScroll: true });
  }

  async function restore(draft, imageId) {
    if (host.blockDirty("Save the draft before adding a photo back.")) return;
    const added = await host.request(() => call(draft, imageId, "restoreImage"), (payload) => host.replace(payload.draft), "Adding the photo back...");
    if (added) root.querySelector(`[data-image-select="${imageId}"]`)?.focus();
  }

  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-delete-image], [data-restore-image]"); const draft = host.selected();
    if (!button || !draft || host.isBusy() || openDialog) return;
    if (button.dataset.deleteImage) void remove(draft, button.dataset.deleteImage);
    else void restore(draft, button.dataset.restoreImage);
  });

  return { reset() { openDialog?.(false); } };
}
