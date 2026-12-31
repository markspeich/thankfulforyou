import { comparison, editedFields, issueList, openEditDialog, toFormValue } from "./amazon-listing-editor.js";
import { ETSY_PHOTOS, createPhotoDrag, dragHandleMarkup } from "./listing-photo-drag.js";
import { fetchEtsyConfirmers, runCatalogAction, uploadEtsyPhoto } from "./listings-api.js";

// Editing a live Etsy listing: the form, the old and new comparison, Confirm, and the
// change log. The Listings page owns the listing and shows these parts.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const formatTime = (value) => new Date(value).toLocaleString("en-US", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const STATUS = {
  ready: ["Waiting for Confirm", "draft"], sending: ["Sending", "draft"], accepted: ["Sent, not showing yet", "draft"], applied: ["On Etsy", "good"],
  incomplete: ["Not complete", "bad"], failed: ["Not accepted", "bad"], unknown: ["Result unknown", "bad"], discarded: ["Discarded", "neutral"],
};
const MAX_PHOTOS = 20;
const MAX_OPTIONS = 3;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const SEND_NOTE = "Nothing is sent to Etsy until the change is confirmed.";
const HISTORY_FOCUS = '[data-etsy-action="start"]';

/** Options as the server takes them. `from` is the name a choice has on Etsy now, and is missing for a new one. */
const sentOptions = (options) => options.map(({ propertyId, name, choices }) => ({ propertyId: propertyId ?? null, name: name.trim(), choices: choices.map(({ from, name: choice, isOn, photoId, price }) => ({ from: from ?? null, name: choice.trim() || "", isOn, photoId: photoId || null, ...(price ? { price } : {}) })) }));
const toOptionEdit = (options) => options.map((option) => ({ ...option, choices: option.choices.map((choice) => ({ ...choice, from: choice.name })) }));
/** Photos as the server takes them: only what identifies each one, and its alt text. */
const sentPhotos = (list) => list.map(({ id, upload, alt }) => ({ ...(id ? { id } : { upload }), alt: alt.trim() }));

/** A waiting change's options, as the form edits them. */
const fromOptionEdit = (options, current) => options.map((option) => {
  const known = current.find((entry) => entry.propertyId === option.propertyId);
  return { propertyId: known ? option.propertyId : null, name: option.name, isCustom: known?.isCustom ?? true, setsPrice: known?.setsPrice ?? false, choices: option.choices.map(({ priceCents, ...choice }) => ({ ...choice, ...(priceCents ? { price: (priceCents / 100).toFixed(2) } : {}) })) };
});

/** How much of a field's limit is used, such as "118 of 140 characters". */
export function limitText(field, value) {
  if (field.maxItems) return `${value.split("\n").filter((entry) => entry.trim()).length} of ${field.maxItems} tags. Put each tag on its own line, up to ${field.maxItemLength} characters each.`;
  return field.kind === "text" ? `${value.trim().length} of ${field.maxLength} characters.` : "";
}

/**
 * `runAction` shows the working and error dialogs, `reload` reads the listing again, `render` draws the page,
 * and `reconnect` opens Etsy's permission page. `getListing` returns the open listing.
 */
export function createEtsyListingEditor({ root, view, getListing, runAction, reload, render, reconnect, dialogs = {} }) {
  let edit = null;
  let error = "";
  let message = "";

  const editing = () => getListing()?.editing || null;
  const isOpen = () => Boolean(edit && editing() && edit.listingId === getListing().listingId);
  const findChange = (id) => editing()?.changes.find((change) => change.id === id) || null;

  function fieldMarkup(field) {
    const id = `etsy-edit-${encodeURIComponent(field.id)}`;
    const value = edit.values[field.id] ?? toFormValue(field);
    if (field.kind === "money") return `<div class="amazon-edit-field"><label for="${escapeHtml(id)}">${escapeHtml(field.label)} (USD)</label><input id="${escapeHtml(id)}" inputmode="decimal" autocomplete="off" data-etsy-field="${escapeHtml(field.id)}" value="${escapeHtml(value)}" /></div>`;
    const rows = { title: 3, description: 18, tags: 13 }[field.id] || 3;
    return `<div class="amazon-edit-field"><label for="${id}">${escapeHtml(field.label)}</label><textarea id="${id}" rows="${rows}" data-etsy-field="${field.id}" aria-describedby="${id}-note">${escapeHtml(value)}</textarea><p class="catalog-muted" id="${id}-note" data-etsy-limit="${field.id}">${escapeHtml(limitText(field, value))}</p></div>`;
  }
  const photos = () => edit.values.photos || editing().fields.find((field) => field.id === "photos").value;
  const photosChanged = () => JSON.stringify(sentPhotos(photos())) !== JSON.stringify(sentPhotos(editing().fields.find((field) => field.id === "photos").value));
  function photoListMarkup() {
    const list = photos();
    const places = (index) => list.map((_photo, place) => `<option value="${place}" ${place === index ? "selected" : ""}>${place + 1}${place ? "" : " (main)"}</option>`).join("");
    return `<ol class="etsy-photos">${list.map((photo, index) => `<li><div class="etsy-photo-picture">${list.length > 1 ? dragHandleMarkup() : ""}<img src="${escapeHtml(photo.url)}" alt="Photo ${index + 1}" /></div><div class="amazon-edit-field">
        <label for="etsy-photo-alt-${index}">Alt text of photo ${index + 1}</label><textarea id="etsy-photo-alt-${index}" rows="2" maxlength="500" data-photo-alt="${index}">${escapeHtml(photo.alt)}</textarea>
        <div class="etsy-photo-actions"><label>Position <select data-photo-place="${index}" aria-label="Position of photo ${index + 1}">${places(index)}</select></label>
          <label class="catalog-button">Replace<input type="file" accept="image/jpeg,image/png" data-photo-replace="${index}" aria-label="Replace photo ${index + 1}" /></label>
          <button type="button" class="catalog-button" data-photo-remove="${index}" aria-label="Remove photo ${index + 1}" ${list.length > 1 ? "" : "disabled"}>Remove</button></div></div></li>`).join("")}</ol>
      <div class="etsy-photo-actions"><label class="catalog-button">Add photos<input type="file" accept="image/jpeg,image/png" multiple data-photo-add ${list.length >= MAX_PHOTOS ? "disabled" : ""} /></label><span class="catalog-muted">${list.length} of ${MAX_PHOTOS} photos. ${list.length > 1 ? "Drag them into order, or pick a Position. " : ""}JPEG or PNG, up to 10 MB each. Alt text describes a photo for people who can't see it, and for search.</span></div>`;
  }
  function drawPhotos(focus = "") {
    const node = view.querySelector("[data-etsy-photos]");
    if (!node) return;
    node.innerHTML = photoListMarkup();
    if (focus) node.querySelector(focus)?.focus();
  }
  const clearError = () => { if (error) { error = ""; showError({ focus: false }); } };
  const optionField = () => editing().fields.find((field) => field.id === "options");
  const options = () => edit.values.options || toOptionEdit(optionField().value);
  const optionsChanged = () => JSON.stringify(sentOptions(options())) !== JSON.stringify(sentOptions(toOptionEdit(optionField().value)));
  function optionsMarkup() {
    const onListing = editing().fields.find((field) => field.id === "photos")?.value || [];
    const list = options();
    const choiceRow = (option, place, choice, index) => {
      const target = `data-option="${place}" data-choice="${index}"`;
      const label = choice.name || `choice ${index + 1}`;
      const photo = onListing.find((entry) => entry.id === choice.photoId);
      return `<li><span class="etsy-choice-photo">${photo ? `<img src="${escapeHtml(photo.url)}" alt="" />` : ""}</span>
        <input ${target} data-option-part="name" aria-label="Name of choice ${index + 1} of ${escapeHtml(option.name || "the new option")}" autocomplete="off" value="${escapeHtml(choice.name)}" />
        <select ${target} data-option-part="isOn" aria-label="Offered: ${escapeHtml(label)}">${choice.isOn === null ? '<option value="partly" selected>Partly off</option>' : ""}<option value="on" ${choice.isOn === true ? "selected" : ""}>On</option><option value="off" ${choice.isOn === false ? "selected" : ""}>Off</option></select>
        <select ${target} data-option-part="photoId" aria-label="Photo for ${escapeHtml(label)}"><option value="">No photo</option>${onListing.map((entry, position) => `<option value="${escapeHtml(entry.id)}" ${entry.id === choice.photoId ? "selected" : ""}>Photo ${position + 1}</option>`).join("")}</select>
        ${!choice.from && option.setsPrice ? `<input ${target} data-option-part="price" inputmode="decimal" autocomplete="off" placeholder="Price" aria-label="Price of ${escapeHtml(label)} (USD)" value="${escapeHtml(choice.price || "")}" />` : ""}
        <button type="button" class="catalog-button" ${target} data-option-action="remove-choice" aria-label="Remove ${escapeHtml(label)}" ${option.choices.length > 1 ? "" : "disabled"}>Remove</button></li>`;
    };
    return `${list.map((option, place) => `<fieldset class="etsy-option"><legend>${escapeHtml(option.name || "New option")}</legend>
        <div class="amazon-edit-field"><label for="etsy-option-${place}">Name of the option</label><input id="etsy-option-${place}" data-option="${place}" data-option-part="name" autocomplete="off" value="${escapeHtml(option.name)}" ${option.propertyId && !option.isCustom ? "disabled" : ""} />${option.propertyId && !option.isCustom ? '<p class="catalog-muted">This is one of Etsy\'s own options, so its name can\'t be changed.</p>' : ""}</div>
        <ul class="etsy-choices">${option.choices.map((choice, index) => choiceRow(option, place, choice, index)).join("")}</ul>
        <div class="etsy-photo-actions"><button type="button" class="catalog-button" data-option="${place}" data-option-action="add-choice">Add choice</button><button type="button" class="catalog-button" data-option="${place}" data-option-action="remove-option" aria-label="Remove option ${escapeHtml(option.name || "New option")}">Remove option</button></div></fieldset>`).join("")}
      <div class="etsy-photo-actions"><button type="button" class="catalog-button" data-option-action="add-option" ${list.length >= MAX_OPTIONS ? "disabled" : ""}>Add option</button></div>
      <p class="catalog-muted">A new choice starts with the price and quantity of the first one${list.some((option) => option.setsPrice) ? ", unless you enter its price" : ""}. Etsy shows photos for the choices of one option only. Send options apart from price and photo changes.</p>`;
  }
  function drawOptions(focus = "") {
    const node = view.querySelector("[data-etsy-options]");
    if (!node) return;
    node.innerHTML = optionsMarkup();
    if (focus) node.querySelector(focus)?.focus();
  }
  /** Changes a copy, so the listing's own values stay as they are on Etsy. */
  function updateOptions(change, focus = null) {
    clearError();
    const list = structuredClone(options());
    change(list);
    edit.values.options = list;
    if (focus !== null) drawOptions(focus);
  }
  function runOptionAction({ optionAction: action, option, choice }) {
    const place = Number(option);
    if (action === "add-option") updateOptions((list) => list.push({ propertyId: null, name: "", isCustom: true, setsPrice: false, choices: [{ name: "", isOn: true, photoId: null }] }), `#etsy-option-${options().length}`);
    else if (action === "remove-option") updateOptions((list) => list.splice(place, 1), '[data-option-action="add-option"]');
    else if (action === "add-choice") updateOptions((list) => list[place].choices.push({ name: "", isOn: true, photoId: null }), `[data-option="${place}"][data-choice="${options()[place].choices.length}"]`);
    else if (action === "remove-choice") updateOptions((list) => list[place].choices.splice(Number(choice), 1), `[data-option="${place}"][data-option-action="add-choice"]`);
  }
  /** Uploads the files and puts them in the list, at `replace` or at the end. */
  async function addPhotos(files, replace = null) {
    const { listingId } = getListing();
    const focus = replace === null ? "[data-photo-add]" : `[data-photo-replace="${replace}"]`;
    const room = replace === null ? MAX_PHOTOS - photos().length : 1;
    const problem = files.length > room ? `Etsy allows ${MAX_PHOTOS} photos. There is room for ${room} more.` : files.some((file) => !["image/jpeg", "image/png"].includes(file.type)) ? "Add JPEG or PNG photos." : files.some((file) => file.size > MAX_PHOTO_BYTES) ? "A photo can be at most 10 MB." : "";
    if (problem) { error = problem; showError({ focus: false }); drawPhotos(focus); view.querySelector("[data-etsy-error]")?.scrollIntoView({ block: "nearest" }); return; }
    const opened = edit;
    const added = await runAction({ title: files.length > 1 ? "Adding Photos" : "Adding Photo", description: `Uploading to this app. ${SEND_NOTE}`, progressLabel: "Uploading...", failure: "Unable to add the photo." }, async (accessToken) => {
      const done = [];
      for (const file of files) done.push({ upload: await uploadEtsyPhoto({ listingId, file, accessToken }), url: URL.createObjectURL(file), alt: "" });
      return done;
    });
    if (!added || edit !== opened) return;
    const list = [...photos()];
    // The new photo usually shows the same thing, so it keeps the description.
    if (replace === null) list.push(...added); else list.splice(replace, 1, { ...added[0], alt: list[replace].alt });
    edit.values.photos = list;
    drawPhotos(focus);
  }
  function formMarkup() {
    const { fields, priceNote, photoNote, optionNote } = editing();
    const prices = fields.filter((field) => field.group === "price");
    const card = (title, list) => `<section class="catalog-card catalog-section"><h2>${title}</h2>${list.map(fieldMarkup).join("")}</section>`;
    return `<form class="amazon-edit-form" data-etsy-form novalidate>
      <div class="catalog-detail"><div>${card("Title and description", fields.filter((field) => ["title", "description"].includes(field.id)))}${fields.some((field) => field.id === "photos") ? `<section class="catalog-card catalog-section"><h2>Photos</h2><div data-etsy-photos>${photoListMarkup()}</div></section>` : photoNote ? `<section class="catalog-card catalog-section"><h2>Photos</h2><p class="catalog-muted">${escapeHtml(photoNote)}</p></section>` : ""}${optionField() ? `<section class="catalog-card catalog-section"><h2>Options</h2><div data-etsy-options>${optionsMarkup()}</div></section>` : optionNote ? `<section class="catalog-card catalog-section"><h2>Options</h2><p class="catalog-muted">${escapeHtml(optionNote)}</p></section>` : ""}</div><div>${prices.length ? card(prices.length > 1 ? "Prices" : "Price", prices) : ""}${priceNote ? `<section class="catalog-card catalog-section"><h2>Price</h2><p class="catalog-muted">${escapeHtml(priceNote)}</p></section>` : ""}${card("Tags", fields.filter((field) => field.id === "tags"))}</div></div>
      <div class="amazon-edit-actions"><p class="catalog-error" role="alert" data-etsy-error ${error ? "" : "hidden"}>${escapeHtml(error)}</p><p class="catalog-muted">${SEND_NOTE}</p>
        <button type="button" class="catalog-button" data-etsy-action="cancel">Cancel</button><button type="submit" class="catalog-button is-primary" data-etsy-action="review">Review changes</button></div></form>`;
  }

  function changeMarkup(change) {
    const [label, tone] = STATUS[change.status] || [change.status, "neutral"];
    const people = [`Prepared${change.preparedBy ? ` by ${change.preparedBy}` : ""} ${formatTime(change.createdAt)}`, change.confirmedAt ? `confirmed${change.confirmedBy ? ` by ${change.confirmedBy}` : ""} ${formatTime(change.confirmedAt)}` : "", change.appliedAt ? `seen on Etsy ${formatTime(change.appliedAt)}` : ""].filter(Boolean).join(", ");
    const button = (action, text, isPrimary = false) => `<button type="button" class="catalog-button${isPrimary ? " is-primary" : ""}" data-etsy-action="${action}" data-change="${change.id}">${text}</button>`;
    const waiting = change.status === "ready";
    return `<li class="amazon-change"><p><span class="catalog-pill is-${tone}">${label}</span> <strong>${escapeHtml(change.changes.map((entry) => entry.label).join(", "))}</strong></p><p class="catalog-muted">${escapeHtml(people)}.</p>
      ${waiting ? `${comparison(change)}${issueList(change.issues)}<div class="catalog-actions">${editing().canConfirm ? button("open-review", "Review and confirm", true) : ""}${button("edit-change", "Edit")}${button("discard", "Discard")}</div>`
        : `${issueList(change.issues)}<details><summary>Old and new values</summary>${comparison(change)}</details>${["applied", "incomplete"].includes(change.status) ? `<div class="catalog-actions">${button("change-back", "Change back")}</div>` : ""}`}</li>`;
  }

  function parts() {
    const state = editing();
    if (!state) return { actions: "", banner: getListing() ? '<div class="catalog-notices" role="alert"><p>Editing is not available right now. Reload this page to try again.</p></div>' : "", form: "", history: "" };
    const waiting = state.changes.filter((change) => change.status === "ready");
    const past = state.changes.filter((change) => change.status !== "ready");
    const inProgress = past.some((change) => ["sending", "accepted", "unknown"].includes(change.status));
    return {
      actions: isOpen() ? "" : '<button type="button" class="catalog-button is-primary" data-etsy-action="start">Edit listing</button>',
      banner: `${state.reconnect ? `<div class="catalog-notices" role="status"><p>${escapeHtml(state.reconnect)} Until then you can prepare changes, but not send them.</p><p><button type="button" class="catalog-button" data-etsy-action="reconnect">Reconnect Etsy</button></p></div>` : ""}<p class="amazon-edit-message" role="status" ${message ? "" : "hidden"}>${escapeHtml(message)}</p>${waiting.length && !isOpen() ? `<section class="catalog-card catalog-section amazon-waiting"><h2>${waiting.length === 1 ? "1 change waiting" : `${waiting.length} changes waiting`}</h2><p class="catalog-muted">${state.canConfirm ? "Nothing here has been sent to Etsy." : "Nothing here has been sent to Etsy. Your sign-in can't confirm changes, so someone who can has to review it."}</p><ul class="amazon-changes">${waiting.map(changeMarkup).join("")}</ul></section>` : ""}`,
      form: isOpen() ? formMarkup() : "",
      history: `<section class="catalog-card catalog-section"><h2>Change log</h2>${past.length ? `<ul class="amazon-changes">${past.map(changeMarkup).join("")}</ul>` : '<p class="catalog-muted">No changes have been sent from this app.</p>'}
        <div class="catalog-actions">${inProgress ? '<button type="button" class="catalog-button" data-etsy-action="check">Check Etsy again</button>' : ""}${state.canConfirm ? '<button type="button" class="catalog-button" data-etsy-action="confirmers">Who can confirm</button>' : ""}</div></section>`,
    };
  }

  function openReview(id) {
    const change = findChange(id);
    if (!change) return;
    const isBlocked = Boolean(editing().reconnect);
    const { dialog, close } = openEditDialog({ root, view, className: "amazon-review-dialog", title: "Send this change to Etsy?", returnFocus: `[data-etsy-action="open-review"][data-change="${id}"]`, content: `<p>Listing ${escapeHtml(change.listingId)}. ${getListing()?.state === "draft" ? "This is a draft, so shoppers don't see it. The draft changes right away." : "This changes the live listing right away."} Only the fields below ${change.changes.some((entry) => ["money", "options"].includes(entry.kind)) ? "change. Etsy takes all prices, options, quantities, and SKUs together, so the rest is read again and sent back as it is" : "are sent"}.</p>
      <div class="amazon-review-body">${comparison(change)}</div>${issueList(change.issues)}${isBlocked ? `<p>${escapeHtml(editing().reconnect)} This change keeps waiting.</p>` : ""}
      <div class="listings-error-dialog-actions"><button type="button" class="catalog-button" data-dialog-cancel autofocus>Not now</button><button type="button" class="catalog-button" data-dialog-edit>Edit</button><button type="submit" class="catalog-button is-primary" data-dialog-send ${isBlocked ? "disabled" : ""}>Confirm and send</button></div>` });
    dialog.querySelector("[data-dialog-edit]").addEventListener("click", () => { close({ focus: false }); void editChange(id); });
    dialog.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (isBlocked) return;
      close({ focus: false });
      const result = await runAction({ title: "Sending Change", description: "Reading the listing once more, then sending only the fields you confirmed.", progressLabel: "Sending to Etsy...", failure: "Unable to send the change.", focus: HISTORY_FOCUS, onFailure: () => reload({ quiet: true }) },
        (accessToken) => runCatalogAction({ action: "confirmEtsyChange", id, revision: change.revision, confirmEtsyChange: true, accessToken }));
      if (!result) return;
      await reload({ quiet: true });
      if (["failed", "unknown", "incomplete"].includes(result.status)) {
        message = "";
        dialogs.error?.(new Error(`${result.status === "failed" ? "Etsy did not accept the change." : result.status === "incomplete" ? "Etsy did not take the change as it was sent." : "It is not clear whether Etsy got this change."} ${(findChange(id)?.issues || []).map((issue) => issue.message).join(" ")}`.trim()), "Unable to send the change.");
      } else message = result.status === "applied" ? "The change is on Etsy." : "Etsy took the change but does not show it yet. The app checks again every hour.";
      render();
    });
  }

  function showError({ focus = true } = {}) {
    const node = view.querySelector("[data-etsy-error]");
    if (!node) return;
    node.textContent = error;
    node.hidden = !error;
    if (focus) view.querySelector('[data-etsy-action="review"]')?.focus();
  }
  async function prepare(fields, focus, onFailure = null) {
    const { listingId } = getListing();
    const result = await runAction({ title: "Checking Changes", description: `Comparing the new values with the listing on Etsy. ${SEND_NOTE}`, progressLabel: "Reading from Etsy...", failure: "Unable to save the changes.", focus, onFailure },
      (accessToken) => runCatalogAction({ action: "prepareEtsyChange", etsyListingId: listingId, fields, accessToken }));
    if (!result) return;
    edit = null;
    message = "";
    if (!await reload()) return;
    if (editing()?.canConfirm) openReview(result.changeId);
    else { message = "The change is saved for review. Nothing was sent to Etsy."; render(); }
  }
  async function review() {
    const { photos: edited, options: editedOptions, ...values } = edit.values;
    const fields = { ...editedFields(editing().fields, values), ...(edited && photosChanged() ? { photos: sentPhotos(edited) } : {}), ...(editedOptions && optionsChanged() ? { options: sentOptions(editedOptions) } : {}) };
    if (!Object.keys(fields).length) { error = "Nothing has changed yet."; showError(); return; }
    error = "";
    await prepare(fields, '[data-etsy-action="review"]', (failure) => { error = failure.message; showError({ focus: false }); });
  }

  function start(values = {}) {
    edit = { listingId: getListing().listingId, values };
    error = "";
    message = "";
    render();
    view.scrollTop = 0;
    view.querySelector("[data-etsy-field]")?.focus({ preventScroll: true });
  }
  const discard = (id) => runAction({ title: "Discarding Change", description: "Removing this change from the waiting list. Nothing changes on Etsy.", progressLabel: "Saving...", failure: "Unable to discard the change.", focus: HISTORY_FOCUS },
    (accessToken) => runCatalogAction({ action: "discardEtsyChange", id, accessToken }));
  // Editing replaces the waiting change, so the old version can't be confirmed by mistake.
  async function editChange(id) {
    const change = findChange(id);
    if (!change || !await discard(id) || !await reload()) return;
    const fields = new Map(editing().fields.map((field) => [field.id, field]));
    start(Object.fromEntries(change.changes.filter((entry) => fields.has(entry.field)).map((entry) => [entry.field, entry.kind === "options" ? fromOptionEdit(entry.edit, fields.get("options").value) : entry.kind === "photos" ? entry.after : toFormValue(fields.get(entry.field), entry.after)])));
  }

  async function openConfirmers() {
    const focus = '[data-etsy-action="confirmers"]';
    const result = await runAction({ title: "Loading Permissions", description: "Reading who can confirm Etsy changes.", progressLabel: "Loading...", failure: "Unable to load permissions.", focus }, (accessToken) => fetchEtsyConfirmers({ accessToken }));
    if (!result) return;
    const { dialog } = openEditDialog({ root, view, title: "Who can confirm Etsy changes", returnFocus: focus, content: '<p>Everyone can prepare changes. Only the people ticked here can send them to Etsy.</p><div class="amazon-confirmers"></div><div class="listings-error-dialog-actions"><button type="button" class="catalog-button is-primary" data-dialog-cancel>Done</button></div>' });
    const list = dialog.querySelector(".amazon-confirmers");
    const draw = (members) => { list.innerHTML = members.map((member) => `<label><input type="checkbox" value="${escapeHtml(member.userId)}" ${member.canConfirm ? "checked" : ""} ${member.isYou ? "disabled" : ""} /> ${escapeHtml(member.email)}${member.isYou ? " (you)" : ""}</label>`).join(""); };
    let { members } = result;
    draw(members);
    list.addEventListener("change", async (event) => {
      const memberId = event.target.value;
      const saved = await runAction({ title: "Saving Permission", description: "Changing who can confirm Etsy changes.", progressLabel: "Saving...", failure: "Unable to save the permission." }, (accessToken) => runCatalogAction({ action: "setEtsyConfirmer", memberId, allowed: event.target.checked, accessToken }));
      if (saved) members = saved.members;
      draw(members);
      list.querySelector(`[value="${CSS.escape(memberId)}"]`)?.focus();
    });
  }

  view.addEventListener("input", (event) => {
    const { photoAlt, optionPart, option, choice } = event.target.dataset;
    if (edit && ["name", "price"].includes(optionPart)) updateOptions((list) => { (choice === undefined ? list[Number(option)] : list[Number(option)].choices[Number(choice)])[optionPart] = event.target.value; });
    if (edit && photoAlt) clearError();
    if (edit && photoAlt) edit.values.photos = photos().map((photo, index) => (index === Number(photoAlt) ? { ...photo, alt: event.target.value } : photo));
    const { etsyField } = event.target.dataset;
    if (!edit || !etsyField) return;
    clearError();
    edit.values[etsyField] = event.target.value;
    const limit = view.querySelector(`[data-etsy-limit="${CSS.escape(etsyField)}"]`);
    if (limit) limit.textContent = limitText(editing().fields.find((field) => field.id === etsyField), event.target.value);
  });
  createPhotoDrag({ root: view, ...ETSY_PHOTOS });
  view.addEventListener("change", (event) => {
    const { photoPlace, photoReplace, photoAdd, optionPart, option, choice } = event.target.dataset;
    if (!edit) return;
    if (["isOn", "photoId"].includes(optionPart)) {
      const { value } = event.target;
      updateOptions((list) => { list[Number(option)].choices[Number(choice)][optionPart] = optionPart === "photoId" ? value || null : value === "partly" ? null : value === "on"; }, `[data-option="${option}"][data-choice="${choice}"][data-option-part="${optionPart}"]`);
    }
    if (photoPlace) {
      clearError();
      const list = [...photos()];
      const [moved] = list.splice(Number(photoPlace), 1);
      list.splice(Number(event.target.value), 0, moved);
      edit.values.photos = list;
      drawPhotos(`[data-photo-place="${event.target.value}"]`);
    } else if ((photoReplace || photoAdd !== undefined) && event.target.files.length) void addPhotos([...event.target.files], photoReplace ? Number(photoReplace) : null);
  });
  view.addEventListener("click", (event) => {
    const button = event.target.closest("[data-option-action]");
    if (edit && button) runOptionAction(button.dataset);
  });
  view.addEventListener("click", (event) => {
    const button = event.target.closest("[data-photo-remove]");
    if (!edit || !button) return;
    clearError();
    const position = Number(button.dataset.photoRemove);
    edit.values.photos = photos().filter((_photo, index) => index !== position);
    drawPhotos(`[data-photo-remove="${Math.min(position, photos().length - 1)}"]`);
  });
  view.addEventListener("submit", (event) => { if (event.target.matches("[data-etsy-form]")) { event.preventDefault(); void review(); } });
  view.addEventListener("click", (event) => {
    const button = event.target.closest("[data-etsy-action]");
    if (!button) return;
    const { etsyAction: action, change: id } = button.dataset;
    if (action === "start") start();
    else if (action === "cancel") { edit = null; error = ""; render(); view.querySelector(HISTORY_FOCUS)?.focus(); }
    else if (action === "open-review") openReview(id);
    else if (action === "edit-change") void editChange(id);
    else if (action === "discard") void discard(id).then((result) => result && reload());
    // The old values go through the same review as any other change.
    else if (action === "change-back") void prepare(Object.fromEntries(findChange(id).changes.map((entry) => [entry.field, entry.kind === "options" ? { undo: id } : entry.before])), `[data-etsy-action="change-back"][data-change="${id}"]`);
    else if (action === "confirmers") void openConfirmers();
    else if (action === "check") void reload();
    else if (action === "reconnect") void reconnect();
  });

  return {
    parts,
    clearMessage() { message = ""; },
    reset() { edit = null; error = ""; message = ""; },
  };
}
