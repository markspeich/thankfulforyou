import { fetchAmazonConfirmers, runCatalogAction } from "./listings-api.js";

// Editing a live Amazon listing: the form, the old and new comparison, Confirm,
// and the change log. The Listings page owns the listing and shows these parts.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents == null ? "" : (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" }));
const formatTime = (value) => new Date(value).toLocaleString("en-US", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const STATUS = {
  ready: ["Waiting for Confirm", "draft"], sending: ["Sending", "draft"], accepted: ["Sent, not showing yet", "draft"], applied: ["On Amazon", "good"],
  failed: ["Not accepted", "bad"], unknown: ["Result unknown", "bad"], discarded: ["Discarded", "neutral"],
};
const formatDay = (value) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
const SALE_FIELDS = ["salePrice", "saleStart", "saleEnd"];
export const CUSTOMIZATION_CHECK = '<label class="amazon-review-check"><input type="checkbox" data-customization-ready /> This offers more than 1 unit for sale. I checked its customization in Seller Central, so buyers can enter their text.</label>';
/** Said wherever 1 unit goes up for sale before the customization exists. */
export const FIRST_UNIT_WARNING = "A customer could buy this 1 unit before its customization is set up, without entering any text.";
const SEND_NOTE = "Nothing is sent to Amazon until the change is confirmed.";

/** The text a field shows in the form, so an untouched field can be told from an edited one. */
export function toFormValue(field, value = field.value) {
  if (field.id === "bullets") return value.length ? [...value] : [""];
  if (field.kind === "list") return value.join("\n");
  if (field.kind === "money") return value == null ? "" : (value / 100).toFixed(2);
  return value == null ? "" : String(value);
}
/** Only what the operator changed, so nothing else on the listing can be overwritten. */
export function editedFields(fields, values) {
  const filled = (list) => list.map((entry) => entry.trim()).filter(Boolean);
  return Object.fromEntries(fields.filter((field) => field.id in values).flatMap((field) => {
    const value = values[field.id];
    if (field.id === "bullets") return JSON.stringify(filled(value)) === JSON.stringify(filled(field.value)) ? [] : [[field.id, filled(value)]];
    if (value.trim() === toFormValue(field).trim()) return [];
    return [[field.id, field.kind === "list" ? filled(value.split("\n")) : value.trim()]];
  }));
}

/** Photos in their order, marking the ones that are new, moved, or described differently on the other side. */
function photoStrip(photos, other) {
  const same = (photo, index) => other[index] && (photo.id || photo.upload) === (other[index].id || other[index].upload) && photo.alt === other[index].alt;
  return `<ol class="change-photos">${photos.map((photo, index) => `<li class="${same(photo, index) ? "" : "is-changed"}">${photo.url ? `<img src="${escapeHtml(photo.url)}" alt="" loading="lazy" />` : ""}<span>${index + 1}${photo.alt ? `. ${escapeHtml(photo.alt)}` : ""}</span></li>`).join("")}</ol>`;
}
/**
 * Turning off one reel makes every color "partly off", because each color can't be bought with that reel any more.
 * Nobody asked for that, so it isn't marked. A choice that ends up off everywhere always is.
 */
function followsFromAnother(change, propertyId, from, to) {
  if (from.isOn === to.isOn || from.isOn === false || to.isOn === false) return false;
  const edited = change.edit?.find((option) => option.propertyId === propertyId)?.choices.find((choice) => choice.name === to.name);
  if (!edited || (edited.isOn !== from.isOn && !change.isUndo)) return false;
  return change.before.concat(change.after).some((option) => option.propertyId !== propertyId && option.choices.some((choice) => {
    const [before, after] = [change.before, change.after].map((side) => side.find((entry) => entry.propertyId === option.propertyId)?.choices.find((entry) => entry.name === choice.name));
    return !before || !after || before.isOn !== after.isOn;
  }));
}
/** Options with their choices, marking the ones that are different on the other side. */
function optionList(change, side) {
  const [options, other] = side === "after" ? [change.after, change.before] : [change.before, change.after];
  if (!options.length) return '<span class="catalog-muted">None</span>';
  const mark = (isSame) => (isSame ? "" : ' class="is-changed"');
  return options.map((option) => {
    const match = other.find((entry) => entry.propertyId === option.propertyId);
    const choices = option.choices.map((choice) => {
      const was = match?.choices.find((entry) => entry.name === choice.name);
      const isSideEffect = was && followsFromAnother(change, option.propertyId, ...(side === "after" ? [was, choice] : [choice, was]));
      const note = isSideEffect ? "" : choice.isOn === false ? " (off)" : choice.isOn === null ? " (partly off)" : "";
      return `<li${mark(was && (was.isOn === choice.isOn || isSideEffect) && (was.photoId || null) === (choice.photoId || null))}>${choice.photoUrl ? `<img src="${escapeHtml(choice.photoUrl)}" alt="Its photo" loading="lazy" /> ` : ""}${escapeHtml(choice.name)}${choice.priceCents ? `, ${money(choice.priceCents)}` : ""}${note}</li>`;
    }).join("");
    return `<div class="change-options"><p${mark(match?.name === option.name)}><b>${escapeHtml(option.name)}</b></p><ul>${choices}</ul></div>`;
  }).join("");
}
function valueMarkup(change, side) {
  const value = change[side];
  const empty = '<span class="catalog-muted">Not set</span>';
  if (change.kind === "money") return value == null ? empty : `<strong>${money(value)}</strong>`;
  if (change.kind === "photos") return photoStrip(value, change[side === "after" ? "before" : "after"]);
  if (change.kind === "options") return optionList(change, side);
  if (change.kind === "date") return value ? `<strong>${formatDay(value)}</strong>` : empty;
  if (Array.isArray(value)) {
    const other = change[side === "after" ? "before" : "after"] || [];
    return value.length ? `<ul>${value.map((entry) => `<li${other.includes(entry) ? "" : ' class="is-changed"'}>${escapeHtml(entry)}</li>`).join("")}</ul>` : empty;
  }
  return value == null || value === "" ? empty : `<span class="amazon-change-text">${escapeHtml(value)}</span>`;
}
/** Old and new values side by side. */
export function comparison(change) {
  return `<table class="amazon-comparison"><thead><tr><th scope="col">Field</th><th scope="col">Now</th><th scope="col">After</th></tr></thead><tbody>${change.changes.map((entry) => `<tr><th scope="row">${escapeHtml(entry.label)}</th><td data-label="Now">${valueMarkup(entry, "before")}</td><td data-label="After">${valueMarkup(entry, "after")}</td></tr>`).join("")}</tbody></table>`;
}
export const issueList = (issues) => (issues.length ? `<ul class="catalog-issues">${issues.map((issue) => `<li>${escapeHtml(issue.message)}</li>`).join("")}</ul>` : "");

/** A dialog with the app's shared look. Closing it returns focus to the button that opened it. */
export function openEditDialog({ root, view, className = "", title, content, returnFocus }) {
  root.querySelector(".amazon-edit-dialog")?.remove();
  root.insertAdjacentHTML("beforeend", `<dialog class="listings-error-dialog listings-confirm-dialog amazon-edit-dialog ${className}" aria-labelledby="amazon-edit-dialog-title"><form class="listings-error-dialog-card" method="dialog" novalidate><header><h2 id="amazon-edit-dialog-title">${escapeHtml(title)}</h2><button type="button" class="listings-error-dialog-close" data-dialog-cancel aria-label="Close">&#215;</button></header>${content}</form></dialog>`);
  const dialog = root.querySelector(".amazon-edit-dialog");
  const close = ({ focus = true } = {}) => { dialog.close(); dialog.remove(); if (focus) view.querySelector(returnFocus)?.focus({ preventScroll: true }); };
  dialog.querySelectorAll("[data-dialog-cancel]").forEach((button) => button.addEventListener("click", () => close()));
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  dialog.showModal();
  return { dialog, close };
}

/**
 * `runAction` shows the working and error dialogs, `reload` reads the listing again,
 * and `render` draws the page. `getListing` returns the open listing.
 */
export function createAmazonListingEditor({ root, view, getListing, runAction, reload, render, dialogs = {} }) {
  let edit = null;
  let error = "";
  let message = "";

  const editing = () => getListing()?.editing || null;
  const isOpen = () => Boolean(edit && editing() && edit.sku === getListing().sku);
  const findChange = (id) => editing()?.changes.find((change) => change.id === id) || null;
  const sku = () => getListing().sku;

  function fieldMarkup(field) {
    const id = `amazon-edit-${field.id}`;
    const value = edit.values[field.id] ?? toFormValue(field);
    if (field.id === "bullets") {
      return `<fieldset class="amazon-edit-field"><legend>${escapeHtml(field.label)}</legend>${value.map((entry, index) => `<textarea rows="3" maxlength="${field.maxLength}" data-edit-bullet="${index}" aria-label="Bullet point ${index + 1}">${escapeHtml(entry)}</textarea>`).join("")}
        ${value.length < field.maxItems ? '<button type="button" class="catalog-button" data-edit-action="add-bullet">Add a bullet point</button>' : ""}<p class="catalog-muted">Clear a bullet point to remove it.</p></fieldset>`;
    }
    const notes = {
      price: "Shoppers pay the sale price while a sale is running.",
      listPrice: "Amazon's \"List Price\". It can't be lower than the regular price, and it does not change with it. Leave it empty for no list price.",
      salePrice: "Needs a start and an end date.",
      quantity: "How many you can sell now.",
    };
    const rows = field.kind === "longText" ? 10 : field.kind === "list" ? Math.max(1, value.split("\n").length) : field.id === "title" ? 3 : 0;
    const attributes = `id="${id}" data-edit-field="${field.id}"${field.maxLength && field.kind !== "list" ? ` maxlength="${field.maxLength}"` : ""}${notes[field.id] ? ` aria-describedby="${id}-note"` : ""}`;
    return `<div class="amazon-edit-field"><label for="${id}">${escapeHtml(field.label)}${field.kind === "money" ? " (USD)" : ""}</label>${rows ? `<textarea rows="${rows}" ${attributes}>${escapeHtml(value)}</textarea>` : `<input ${attributes} ${field.kind === "date" ? 'type="date"' : `inputmode="${field.kind === "money" ? "decimal" : "numeric"}" autocomplete="off"`} value="${escapeHtml(value)}" />`}
      ${notes[field.id] ? `<p class="catalog-muted" id="${id}-note">${escapeHtml(notes[field.id])}</p>` : ""}</div>`;
  }

  function formMarkup() {
    const { fields } = editing();
    const group = (name) => fields.filter((field) => field.group === name);
    const details = group("details");
    const isSet = (field) => field.value.length || edit.values[field.id];
    const unset = details.filter((field) => !isSet(field));
    const card = (title, content) => `<section class="catalog-card catalog-section"><h2>${title}</h2>${content}</section>`;
    return `<form class="amazon-edit-form" data-edit-form novalidate>
      <div class="catalog-detail"><div>${card("Title, bullet points, and description", group("copy").map(fieldMarkup).join(""))}</div><div>
        ${group("offer").length ? card("Price and stock", group("offer").map((field) => fieldMarkup(field) + (field.id === "saleEnd" && editing().fields.some((entry) => entry.id === "salePrice" && entry.value != null) ? '<button type="button" class="catalog-button" data-edit-action="remove-sale">Remove sale</button>' : "")).join("")) : ""}
        ${card("Details", `<p class="catalog-muted">Put each value on its own line.</p>${details.filter(isSet).map(fieldMarkup).join("")}${unset.length ? `<details><summary>Details not set yet</summary>${unset.map(fieldMarkup).join("")}</details>` : ""}`)}</div></div>
      <div class="amazon-edit-actions"><p class="catalog-error" role="alert" data-edit-error ${error ? "" : "hidden"}>${escapeHtml(error)}</p><p class="catalog-muted">${SEND_NOTE}</p>
        <button type="button" class="catalog-button" data-edit-action="cancel">Cancel</button><button type="submit" class="catalog-button is-primary" data-edit-action="review">Review changes</button></div></form>`;
  }

  function changeMarkup(change) {
    const [label, tone] = STATUS[change.status] || [change.status, "neutral"];
    const people = [`Prepared${change.preparedBy ? ` by ${change.preparedBy}` : ""} ${formatTime(change.createdAt)}`, change.confirmedAt ? `confirmed${change.confirmedBy ? ` by ${change.confirmedBy}` : ""} ${formatTime(change.confirmedAt)}` : "", change.appliedAt ? `seen on Amazon ${formatTime(change.appliedAt)}` : ""].filter(Boolean).join(", ");
    const waiting = change.status === "ready";
    return `<li class="amazon-change"><p><span class="catalog-pill is-${tone}">${label}</span> <strong>${escapeHtml(change.changes.map((entry) => entry.label).join(", "))}</strong></p><p class="catalog-muted">${escapeHtml(people)}.</p>
      ${waiting ? `${comparison(change)}${issueList(change.issues)}<div class="catalog-actions">${editing().canConfirm ? `<button type="button" class="catalog-button is-primary" data-edit-action="open-review" data-change="${change.id}">Review and confirm</button>` : ""}<button type="button" class="catalog-button" data-edit-action="edit-change" data-change="${change.id}">Edit</button><button type="button" class="catalog-button" data-edit-action="discard" data-change="${change.id}">Discard</button></div>`
        : `${issueList(change.issues)}<details><summary>Old and new values</summary>${comparison(change)}</details>`}</li>`;
  }

  function parts() {
    const state = editing();
    if (!state) return { actions: "", banner: getListing() ? '<div class="catalog-notices" role="alert"><p>Editing is not available right now. Reload this page to try again.</p></div>' : "", form: "", history: "" };
    const waiting = state.changes.filter((change) => change.status === "ready");
    const past = state.changes.filter((change) => change.status !== "ready");
    const inProgress = past.some((change) => ["sending", "accepted", "unknown"].includes(change.status));
    return {
      actions: isOpen() ? "" : '<button type="button" class="catalog-button is-primary" data-edit-action="start">Edit listing</button>',
      banner: `<p class="amazon-edit-message" role="status" ${message ? "" : "hidden"}>${escapeHtml(message)}</p>${waiting.length && !isOpen() ? `<section class="catalog-card catalog-section amazon-waiting"><h2>${waiting.length === 1 ? "1 change waiting" : `${waiting.length} changes waiting`}</h2><p class="catalog-muted">${state.canConfirm ? "Nothing here has been sent to Amazon." : "Nothing here has been sent to Amazon. Your sign-in can't confirm changes, so someone who can has to review it."}</p><ul class="amazon-changes">${waiting.map(changeMarkup).join("")}</ul></section>` : ""}`,
      form: isOpen() ? formMarkup() : "",
      history: `<section class="catalog-card catalog-section"><h2>Change log</h2>${past.length ? `<ul class="amazon-changes">${past.map(changeMarkup).join("")}</ul>` : '<p class="catalog-muted">No changes have been sent from this app.</p>'}
        <div class="catalog-actions">${inProgress ? '<button type="button" class="catalog-button" data-edit-action="check">Check Amazon again</button>' : ""}${state.canConfirm ? '<button type="button" class="catalog-button" data-edit-action="confirmers">Who can confirm</button>' : ""}</div></section>`,
    };
  }

  const openDialog = (className, title, content, returnFocus) => openEditDialog({ root, view, className, title, content, returnFocus });

  function openReview(id) {
    const change = findChange(id);
    if (!change) return;
    const { dialog, close } = openDialog("amazon-review-dialog", "Send this change to Amazon?", `<p>SKU ${escapeHtml(sku())}. This changes the live listing. Only the fields below are sent.</p>
      <div class="amazon-review-body">${comparison(change)}${change.issues.length ? `<p><strong>Amazon also says</strong></p>${issueList(change.issues)}` : ""}</div>
      ${change.needsCustomizationCheck ? CUSTOMIZATION_CHECK : change.isFirstUnit ? `<p class="amazon-first-unit">${FIRST_UNIT_WARNING}</p>` : ""}
      <div class="listings-error-dialog-actions"><button type="button" class="catalog-button" data-dialog-cancel autofocus>Not now</button><button type="button" class="catalog-button" data-dialog-edit>Edit</button><button type="submit" class="catalog-button is-primary" data-dialog-send ${change.needsCustomizationCheck ? "disabled" : ""}>Confirm and send</button></div>`, `[data-edit-action="open-review"][data-change="${id}"]`);
    const ready = dialog.querySelector("[data-customization-ready]");
    ready?.addEventListener("change", () => { dialog.querySelector("[data-dialog-send]").disabled = !ready.checked; });
    dialog.querySelector("[data-dialog-edit]").addEventListener("click", () => { close({ focus: false }); void editChange(id); });
    dialog.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (dialog.querySelector("[data-dialog-send]").disabled) return;
      close({ focus: false });
      const result = await runAction({ title: "Sending Change", description: "Reading the listing once more, then sending only the fields you confirmed.", progressLabel: "Sending to Amazon...", failure: "Unable to send the change.", focus: '[data-edit-action="start"]', onFailure: () => reload({ quiet: true }) },
        (accessToken) => runCatalogAction({ action: "confirmAmazonChange", id, revision: change.revision, confirmAmazonChange: true, customizationReady: Boolean(ready?.checked), accessToken }));
      if (!result) return;
      await reload();
      const sent = findChange(id);
      if (["failed", "unknown"].includes(result.status)) {
        message = "";
        dialogs.error?.(new Error(`${result.status === "failed" ? "Amazon did not accept the change." : "It is not clear whether Amazon got this change. Check the listing before sending it again."} ${(sent?.issues || []).map((issue) => issue.message).join(" ")}`.trim()), "Unable to send the change.");
      } else message = sent?.status === "applied" ? "Amazon has the new values. The product page can take a while to show them." : "Amazon accepted the change. It can take a while to show. The app checks again every hour.";
      render();
    });
  }

  async function review() {
    const listing = getListing();
    const fields = editedFields(listing.editing.fields, edit.values);
    if (!Object.keys(fields).length) { error = "Nothing has changed yet."; showError(); return; }
    error = "";
    const result = await runAction({ title: "Checking Changes", description: `Asking Amazon to check the new values. ${SEND_NOTE}`, progressLabel: "Checking with Amazon...", failure: "Unable to check the changes.", focus: '[data-edit-action="review"]', onFailure: (failure) => { error = failure.message; showError({ focus: false }); } },
      (accessToken) => runCatalogAction({ action: "prepareAmazonChange", amazonSku: listing.sku, fields, accessToken }));
    if (!result) return;
    edit = null;
    message = "";
    if (!await reload()) return;
    if (editing()?.canConfirm) openReview(result.changeId);
    else { message = "The change is saved for review. Nothing was sent to Amazon."; render(); }
  }
  function showError({ focus = true } = {}) {
    const node = view.querySelector("[data-edit-error]");
    if (!node) return;
    node.textContent = error;
    node.hidden = !error;
    if (focus) view.querySelector('[data-edit-action="review"]')?.focus();
  }

  function start(values = {}) {
    edit = { sku: sku(), values };
    error = "";
    message = "";
    render();
    view.scrollTop = 0;
    view.querySelector("[data-edit-field], [data-edit-bullet]")?.focus({ preventScroll: true });
  }
  async function discard(id) {
    return runAction({ title: "Discarding Change", description: "Removing this change from the waiting list. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to discard the change.", focus: '[data-edit-action="start"]' },
      (accessToken) => runCatalogAction({ action: "discardAmazonChange", id, accessToken }));
  }
  // Editing replaces the waiting change, so the old version can't be confirmed by mistake.
  async function editChange(id) {
    const change = findChange(id);
    if (!change || !await discard(id) || !await reload()) return;
    const fields = new Map(editing().fields.map((field) => [field.id, field]));
    start(Object.fromEntries(change.changes.filter((entry) => fields.has(entry.field)).map((entry) => [entry.field, toFormValue(fields.get(entry.field), entry.after)])));
  }

  async function openConfirmers() {
    const focus = '[data-edit-action="confirmers"]';
    const result = await runAction({ title: "Loading Permissions", description: "Reading who can confirm Amazon changes.", progressLabel: "Loading...", failure: "Unable to load permissions.", focus }, (accessToken) => fetchAmazonConfirmers({ accessToken }));
    if (!result) return;
    const { dialog } = openDialog("", "Who can confirm Amazon changes", '<p>Everyone can prepare changes. Only the people ticked here can send them to Amazon, create Amazon listings, or replace photos.</p><div class="amazon-confirmers"></div><div class="listings-error-dialog-actions"><button type="button" class="catalog-button is-primary" data-dialog-cancel>Done</button></div>', focus);
    const list = dialog.querySelector(".amazon-confirmers");
    const draw = (members) => { list.innerHTML = members.map((member) => `<label><input type="checkbox" value="${escapeHtml(member.userId)}" ${member.canConfirm ? "checked" : ""} ${member.isYou ? "disabled" : ""} /> ${escapeHtml(member.email)}${member.isYou ? " (you)" : ""}</label>`).join(""); };
    let { members } = result;
    draw(members);
    list.addEventListener("change", async (event) => {
      const memberId = event.target.value;
      const saved = await runAction({ title: "Saving Permission", description: "Changing who can confirm Amazon changes.", progressLabel: "Saving...", failure: "Unable to save the permission." }, (accessToken) => runCatalogAction({ action: "setAmazonConfirmer", memberId, allowed: event.target.checked, accessToken }));
      if (saved) members = saved.members;
      draw(members);
      list.querySelector(`[value="${CSS.escape(memberId)}"]`)?.focus();
    });
  }

  view.addEventListener("input", (event) => {
    if (!edit) return;
    if (error) { error = ""; showError({ focus: false }); }
    const { editField, editBullet } = event.target.dataset;
    if (editField) edit.values[editField] = event.target.value;
    if (editBullet) edit.values.bullets = [...view.querySelectorAll("[data-edit-bullet]")].map((node) => node.value);
  });
  view.addEventListener("submit", (event) => { if (event.target.matches("[data-edit-form]")) { event.preventDefault(); void review(); } });
  view.addEventListener("click", (event) => {
    const button = event.target.closest("[data-edit-action]");
    if (!button) return;
    const { editAction: action, change: id } = button.dataset;
    if (action === "start") start();
    else if (action === "cancel") { edit = null; error = ""; render(); view.querySelector('[data-edit-action="start"]')?.focus(); }
    else if (action === "add-bullet") {
      edit.values.bullets = [...[...view.querySelectorAll("[data-edit-bullet]")].map((node) => node.value), ""];
      render();
      [...view.querySelectorAll("[data-edit-bullet]")].at(-1)?.focus();
    } else if (action === "open-review") openReview(id);
    else if (action === "edit-change") void editChange(id);
    else if (action === "discard") void discard(id).then((result) => result && reload());
    else if (action === "remove-sale") {
      for (const id of SALE_FIELDS) edit.values[id] = "";
      render();
      view.querySelector('[data-edit-field="salePrice"]')?.focus();
    }
    else if (action === "confirmers") void openConfirmers();
    else if (action === "check") void reload();
  });

  return {
    parts,
    clearMessage() { message = ""; },
    reset() { edit = null; error = ""; message = ""; root.querySelector(".amazon-edit-dialog")?.remove(); },
  };
}
