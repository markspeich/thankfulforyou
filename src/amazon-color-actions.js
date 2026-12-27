import { runAuthenticatedRequest } from "./authenticated-request.js";
import { fetchAmazonOffer, runCatalogAction, runListingAction } from "./listings-api.js";
import { MAX_COLORS, colorProblems, colorsOf, suggestSku } from "./amazon-colors.js";
import { colorEditorMarkup, colorOfferMarkup, colorOfferReviewMarkup, colorProductionMarkup, createReviewMarkup, nextOfferStep, titleNote } from "./amazon-color-panel.js";

const COLOR_OPTION = /colou?r/i;
const isError = (issue) => String(issue.severity).toUpperCase() === "ERROR";
const problemText = (entry) => (entry?.answer?.issues || []).filter(isError).map((issue) => issue.message).join(" ");

/** "19.99" as cents. Anything else stays as typed, so it can be shown as a problem. */
function parsePrice(value) {
  const text = value.trim();
  if (!text) return null;
  const cents = Number(text) * 100;
  return /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(cents) : text;
}
function parseQuantity(value) {
  const text = value.trim();
  return text ? (/^\d+$/.test(text) ? Number(text) : text) : null;
}

/**
 * Everything the drafts workspace does with a draft that comes in colors. `host` is the
 * workspace: the open draft, its requests, and its dialogs. Each Amazon listing gets its own
 * request, so a long group shows progress, and what was done is kept when a later one fails.
 */
export function createColorActions({ root, host }) {
  const offers = new Map();
  const etsyOptions = new Map();
  let openDialog = null;

  const groupOf = (draft) => draft.amazonProduction.group?.entries || [];
  const offersOf = (draft) => offers.get(draft.id) || new Map();
  const needsTick = (draft) => host.customizationType(draft) !== "none";
  const editor = (draft) => colorEditorMarkup({ draft, entries: groupOf(draft), submitted: host.isSubmitted(draft), options: etsyOptions.get(draft.id) });
  const offerPanel = (draft) => colorOfferMarkup({ entries: groupOf(draft), offers: offersOf(draft), checks: draft.colorChecks, dirty: host.isDirty(draft), needsTick: needsTick(draft) });
  const sentColors = (draft) => groupOf(draft).filter((entry) => entry.sent && entry.role === "color");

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

  function updateColors(draft, change) {
    const { colors: current, ...details } = draft.amazonProductionDetails;
    const colors = change(current);
    return host.change(draft, { amazonProductionDetails: { ...details, ...(colors ? { colors } : {}) } });
  }
  const updateColor = (draft, index, values) => updateColors(draft, (colors) => ({ ...colors, items: colors.items.map((color, position) => (position === index ? { ...color, ...values } : color)) }));
  const skuBase = (draft) => draft.amazonProduction.sku || draft.etsyListingId;
  const newColor = (draft, { name = "", sku = "" } = {}) => ({ name, sku: /^[A-Za-z0-9._-]{1,40}$/.test(sku) ? sku : suggestSku(skuBase(draft), name), imageId: null, priceCents: null, quantity: null });
  function addValues(draft, values) {
    const listed = new Set(colorsOf(draft).items.map((color) => color.name.toLowerCase()));
    const added = values.filter((value) => !listed.has(value.name.toLowerCase()));
    etsyOptions.delete(draft.id);
    updateColors(draft, (colors) => ({ ...colors, items: [...colors.items, ...added.map((value) => newColor(draft, value))].slice(0, MAX_COLORS) }));
    host.render();
    root.querySelector('[data-action="color-photo"]')?.focus({ preventScroll: true });
  }

  /** Keeps each title box's grey text and count right while this title or the draft's is typed. */
  function showTitles(draft) {
    root.querySelectorAll("[data-color-title-note]").forEach((node) => {
      const input = node.parentElement.querySelector("input"); const color = colorsOf(draft)?.items[Number(node.dataset.colorTitleNote)];
      if (!color) return;
      const { text, isLong } = titleNote({ draft, color, isSent: input.disabled });
      input.placeholder = draft.title; node.textContent = text; node.classList.toggle("is-long", isLong);
    });
  }

  /** Marks what is wrong next to the field it is about. */
  function showProblems(draft, active) {
    showTitles(draft);
    const problems = new Map();
    for (const { index, field, message } of colorProblems(draft)) problems.set(index === null ? field : `${index}:${field}`, message);
    root.querySelectorAll("[data-color-error]").forEach((node) => {
      const message = active ? problems.get(node.dataset.colorError) : "";
      node.hidden = !message; node.textContent = message || "";
      const control = node.closest("label, .photo-picker-field")?.querySelector('input, [data-action="color-photo"]');
      control?.classList.toggle("listing-invalid", Boolean(message));
      if (message) control?.setAttribute("aria-invalid", "true"); else control?.removeAttribute("aria-invalid");
    });
  }

  // Runs one request per item and keeps the newest draft. Stops at the first item `isDone` refuses.
  async function runEach(draft, items, { action, extra = {}, label, focus, isDone = () => true }) {
    let latest = null; let failure = null; let position = 0;
    await host.request(async () => {
      for (; position < items.length; position += 1) {
        host.showProgress(`${label} ${items[position].name} (${position + 1} of ${items.length})...`);
        try { latest = (await runListingAction({ action, id: draft.id, revision: draft.revision, sku: items[position].sku, ...extra, accessToken: host.token() })).draft; }
        catch (error) {
          // A renewed sign-in runs this again, and it continues with the same item.
          if (error?.status === 401) throw error;
          failure = `${items[position].name}: ${error.message}`; break;
        }
        const entry = latest.amazonProduction.group.entries.find((candidate) => candidate.sku === items[position].sku);
        if (!isDone(entry)) { failure = `${entry.name}: ${problemText(entry) || "Amazon gave no clear answer. Check the list of variations."}`; break; }
      }
    }, () => { if (latest) host.replace(latest); }, `${label} ${items[0].name}...`);
    if (failure && host.selected()?.id === draft.id) { host.showError(failure, focus); host.render(); }
    return { latest, failure };
  }

  async function validate(draft) {
    const problems = colorProblems(draft);
    if (problems.length) {
      const { index, field } = problems[0];
      host.showError(`Finish the variations before validation. ${problems.slice(0, 4).map((problem) => problem.message).join(" ")}`, index === null ? field === "parentSku" ? "[data-color-parent]" : '[data-action="color-add"]' : `[data-color-index="${index}"][data-color-field="${field}"]`);
      host.render(); return;
    }
    const focus = '[data-action="production-validate"]'; const epoch = host.epoch();
    const pending = groupOf(draft).filter((entry) => entry.canSend);
    if (!pending.length) { host.showResult("Everything on this draft was already sent to Amazon. Use Check Amazon status.", focus); return; }
    // One color's problem does not hide the others', so all of them are checked.
    const { latest, failure } = await runEach(draft, pending, { action: "validateAmazonProduction", label: "Checking", focus });
    if (failure || !latest || epoch !== host.epoch()) return;
    const refused = latest.amazonProduction.group.entries.filter((entry) => entry.canSend && !entry.checked);
    if (refused.length) { host.showError(refused.map((entry) => `${entry.name}: ${problemText(entry) || "Amazon did not accept it."}`).join(" "), focus); host.render(); return; }
    host.showResult("The main entry and every variation passed. Nothing was created. You can now review and create them.", focus);
  }

  async function create(draft) {
    const epoch = host.epoch(); const focus = '[data-action="production-submit"], [data-action="production-status"]';
    const pending = groupOf(draft).filter((entry) => entry.canSend);
    if (!await review(createReviewMarkup({ draft, entries: groupOf(draft) })) || epoch !== host.epoch()) { root.querySelector(focus)?.focus({ preventScroll: true }); return; }
    const { latest, failure } = await runEach(draft, pending, { action: "submitAmazonProduction", extra: { confirmProduction: true }, label: "Creating", focus, isDone: (entry) => entry.answer?.action === "submit" && entry.answer.status === "accepted" });
    offers.delete(draft.id);
    if (failure || !latest || epoch !== host.epoch()) return;
    host.showResult("Amazon accepted the main entry and every variation for processing. Use Check Amazon status in a few minutes. Once Amazon has them, you can offer them for sale.", '[data-action="production-status"]');
  }

  async function checkStatus(draft) {
    const epoch = host.epoch(); const focus = '[data-action="production-status"]';
    const { latest, failure } = await runEach(draft, groupOf(draft).filter((entry) => entry.sent), { action: "reconcileAmazonProduction", label: "Reading", focus });
    offers.delete(draft.id);
    if (failure || !latest || epoch !== host.epoch()) return;
    const missing = latest.amazonProduction.group.entries.filter((entry) => entry.sent && !entry.onAmazon);
    const unsent = latest.amazonProduction.group.entries.filter((entry) => !entry.sent);
    host.showResult([missing.length ? `Amazon does not show ${missing.map((entry) => entry.name).join(", ")} yet. Check again later. After 30 minutes the app lets you send ${missing.length === 1 ? "it" : "them"} again.` : "Amazon has everything that was sent.", unsent.length ? `Not sent yet: ${unsent.map((entry) => entry.name).join(", ")}.` : "", missing.length ? "" : "Offer for sale on this page is the next step."].filter(Boolean).join(" "), focus);
  }

  /** Reads the price and stock of every color that was sent, one at a time to stay within Amazon's limits. */
  async function loadOffers(draft) {
    const epoch = host.epoch(); const states = new Map(sentColors(draft).map((entry) => [entry.sku, { loading: true }]));
    offers.set(draft.id, states); host.renderOffer();
    for (const sku of states.keys()) {
      let next;
      try {
        const { offer } = await runAuthenticatedRequest(() => fetchAmazonOffer({ draftId: draft.id, sku, accessToken: host.token() }), { accessToken: host.token(), onAccessToken: (token) => { if (epoch === host.epoch()) host.onToken(token); } });
        next = { offer };
      } catch (error) { next = { error: error instanceof Error ? error.message : "Unable to read the price and stock from Amazon." }; }
      // A newer read or a sign-out replaces this one.
      if (epoch !== host.epoch() || offers.get(draft.id) !== states) return;
      states.set(sku, next); host.renderOffer();
    }
  }

  // Checks the price and quantity of every color that is ready, shows one review, and sends them after Confirm.
  async function sendOffers(draft, step) {
    const epoch = host.epoch(); const focus = `[data-action="color-offer"][data-step="${step}"], [data-action="color-offer-check"]`;
    const ready = sentColors(draft).filter((entry) => nextOfferStep(offersOf(draft).get(entry.sku), draft.colorChecks[entry.sku]) === step);
    const prepared = []; let failure = "";
    const run = (items, label, each) => host.request(async () => {
      for (const item of items) {
        if (item.done) continue;
        host.showProgress(`${label} ${item.entry.name}...`);
        try { await each(item); } catch (error) { if (error?.status === 401) throw error; failure = `${item.entry.name}: ${error.message}`; return; }
        item.done = true;
      }
    }, null, `${label} ${ready[0].name}...`);
    await run(ready.map((entry) => ({ entry })), "Checking the price and quantity of", async ({ entry }) => {
      const { offer } = await runListingAction({ action: "prepareAmazonOffer", id: draft.id, revision: draft.revision, sku: entry.sku, accessToken: host.token() });
      offersOf(draft).set(entry.sku, { offer });
      if (offer.change?.status === "ready") prepared.push({ entry, offer });
    });
    if (epoch !== host.epoch()) return;
    if (failure || prepared.length !== ready.length) { host.showError(`${failure || "Amazon's answer was not complete."} Nothing was sent.`, focus); host.render(); void loadOffers(draft); return; }
    if (!prepared[0].offer.canConfirm) { host.showResult("The prices and quantities are saved for review. Nothing was sent to Amazon. Someone who can confirm Amazon changes has to send them.", focus); return; }
    if (!await review(colorOfferReviewMarkup({ step, prepared })) || epoch !== host.epoch()) { root.querySelector(focus)?.focus({ preventScroll: true }); return; }
    const sent = [];
    await run(prepared.map(({ entry, offer }) => ({ entry, offer })), "Sending the price and quantity of", async ({ entry, offer }) => {
      const { status } = await runCatalogAction({ action: "confirmAmazonChange", id: offer.change.id, revision: offer.change.revision, confirmAmazonChange: true, draftId: draft.id, sku: entry.sku, accessToken: host.token() });
      if (status !== "accepted") throw new Error(status === "failed" ? "Amazon did not accept it. The listing's change log shows why." : "It is not clear whether Amazon got it. Check price and stock before you send it again.");
      sent.push(entry.name);
    });
    if (epoch !== host.epoch()) return;
    if (failure) { host.showError(`${failure}${sent.length ? ` Already sent: ${sent.join(", ")}.` : ""}`, focus); host.render(); }
    else if (sent.length === prepared.length) host.showResult(`Amazon accepted ${step === "raise" ? "the quantities" : "the prices and quantities"}. They can take a while to show. Use Check price and stock to see them.${step === "first" && needsTick(draft) ? " Then set up the customization of each variation in Seller Central." : ""}`, focus);
    const current = host.selected();
    if (current?.id === draft.id) void loadOffers(current);
  }

  const openGroup = () => { const draft = host.selected(); return draft && !host.isBusy() ? draft : null; };
  /** Opens or closes the photos to choose from. Only one list is open at a time. */
  function togglePhotos(picker, isOpen, { focus = false } = {}) {
    if (!picker) return;
    const button = picker.querySelector('[data-action="color-photo"]'); const list = picker.querySelector("[data-photo-options]");
    if (isOpen) root.querySelectorAll(".photo-picker").forEach((other) => { if (other !== picker) togglePhotos(other, false); });
    list.hidden = !isOpen; button.setAttribute("aria-expanded", String(isOpen));
    if (focus) (isOpen ? list.querySelector('[aria-pressed="true"]') || list.querySelector("button") : button)?.focus();
  }
  const openPicker = () => root.querySelector("[data-photo-options]:not([hidden])")?.closest(".photo-picker");
  function choosePhoto(draft, index, imageId) {
    const next = updateColor(draft, index, { imageId });
    if (!next.images.find((image) => image.id === imageId).selected) host.change(next, { imageId, selected: true });
    host.render();
    root.querySelector(`[data-action="color-photo"][data-color-index="${index}"]`)?.focus({ preventScroll: true });
  }
  root.addEventListener("keydown", (event) => {
    const picker = openPicker();
    if (!picker?.contains(event.target)) return;
    if (event.key === "Escape") { event.preventDefault(); togglePhotos(picker, false, { focus: true }); return; }
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key]; const photos = [...picker.querySelectorAll("[data-photo-options] button")];
    if (!step || !photos.length) return;
    event.preventDefault();
    const current = photos.indexOf(event.target);
    photos[current < 0 ? 0 : (current + step + photos.length) % photos.length].focus();
  });
  root.addEventListener("focusout", (event) => {
    const picker = event.target.closest(".photo-picker");
    if (event.relatedTarget && picker && !picker.contains(event.relatedTarget)) togglePhotos(picker, false);
  });

  root.addEventListener("click", (event) => {
    const picker = openPicker();
    if (picker && !picker.contains(event.target)) togglePhotos(picker, false);
    const button = event.target.closest("[data-action]"); const draft = openGroup();
    if (!button || !draft || !colorsOf(draft)) return;
    const { action } = button.dataset;
    if (action === "color-photo") { const own = button.closest(".photo-picker"); togglePhotos(own, own !== picker, { focus: true }); }
    if (action === "color-photo-choose") choosePhoto(draft, Number(button.dataset.colorIndex), button.dataset.colorPhoto);
    if (action === "color-add") {
      updateColors(draft, (colors) => ({ ...colors, items: [...colors.items, newColor(draft)] })); host.render();
      root.querySelector(`[data-color-index="${colorsOf(host.selected()).items.length - 1}"][data-color-field="name"]`)?.focus();
    }
    if (action === "color-remove") {
      const index = Number(button.dataset.colorRemove);
      updateColors(draft, (colors) => ({ ...colors, items: colors.items.filter((_, position) => position !== index) })); host.render();
      root.querySelector('[data-action="color-add"]')?.focus({ preventScroll: true });
    }
    if (action === "color-load") void host.request(() => runListingAction({ action: "readEtsyOptions", id: draft.id, accessToken: host.token() }), ({ options }) => {
      const colorOptions = options.filter((option) => COLOR_OPTION.test(option.name));
      if (colorOptions.length === 1) addValues(draft, colorOptions[0].values); else etsyOptions.set(draft.id, options);
    }, "Reading the options from Etsy...");
    if (action === "color-option") addValues(draft, etsyOptions.get(draft.id)[Number(button.dataset.colorOption)].values);
    if (action === "color-offer-check") void loadOffers(draft).then(() => root.querySelector('[data-action="color-offer-check"]')?.focus({ preventScroll: true }));
    if (action === "color-offer" && !host.isDirty(draft)) void sendOffers(draft, button.dataset.step);
  });
  root.addEventListener("change", (event) => {
    const { target } = event; const draft = openGroup();
    if (!draft) return;
    if (target.dataset.action === "color-toggle") {
      updateColors(draft, () => (target.checked ? { parentSku: suggestSku(skuBase(draft), "Parent"), items: [] } : null)); host.render();
      root.querySelector('[data-action="color-toggle"]')?.focus({ preventScroll: true });
    }
    if (target.dataset.action === "color-check") {
      const sku = target.dataset.colorCheck; const { checked } = target;
      void host.request(() => runCatalogAction({ action: "saveCustomizationCheck", id: draft.id, sku, checked, accessToken: host.token() }), ({ customizationCheck }) => host.setColorCheck(draft.id, sku, customizationCheck), "Saving the customization tick...");
    }
  });

  return {
    editor, offerPanel, showProblems, validate, create, checkStatus, loadOffers,
    productionPanel: (draft, canCreate) => colorProductionMarkup({ entries: groupOf(draft), dirty: host.isDirty(draft), canCreate, submitted: host.isSubmitted(draft) }),
    entries: groupOf,
    offers: offersOf,
    shouldLoadOffers: (draft) => sentColors(draft).length > 0 && !offers.has(draft.id),
    forgetOffers: (draft) => offers.delete(draft.id),
    /** Keeps what is typed in a color. Returns whether the field was one of them. */
    input(draft, target) {
      if (target.dataset.colorParent !== undefined) { updateColors(draft, (colors) => ({ ...colors, parentSku: target.value.trim() })); return true; }
      const { colorField: field, colorIndex } = target.dataset;
      if (!field) return false;
      const index = Number(colorIndex); const color = colorsOf(draft).items[index]; const value = target.value;
      if (field === "name") {
        // The suggested SKU follows the name until someone changes it.
        const followsName = color.sku === suggestSku(skuBase(draft), color.name);
        const sku = followsName ? suggestSku(skuBase(draft), value) : color.sku;
        updateColor(draft, index, { name: value.trim(), sku });
        root.querySelector(`[data-color-index="${index}"][data-color-field="sku"]`).value = sku;
      } else if (field === "title") {
        // Like the draft's title: someone has to read and approve the new text.
        if (value.trim() !== (color.title || "")) host.change(updateColor(draft, index, { title: value.trim() }), { copyApproved: false });
      } else updateColor(draft, index, { [field]: field === "priceCents" ? parsePrice(value) : field === "quantity" ? parseQuantity(value) : value.trim() });
      return true;
    },
    reset() { openDialog?.(false); offers.clear(); etsyOptions.clear(); },
  };
}
