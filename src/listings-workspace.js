import { fetchAmazonOffer, fetchAmazonProductFields, fetchAmazonProductTypes, fetchListingCopyPrompt, saveListingCopyPrompt, fetchListings, runCatalogAction, runListingAction, saveListingDraft } from "./listings-api.js";
import { runAmazonAdsAction } from "./amazon-ads-api.js";
import { runAuthenticatedRequest } from "./authenticated-request.js";
import { canSendOffer, offerPanelMarkup, offerReviewMarkup } from "./amazon-offer-panel.js";
import { createColorActions } from "./amazon-color-actions.js";
import { MAX_PHOTOS, colorProblems, colorsOf, hasTooManyPhotos, movePhoto, orderedPhotos, photosFor } from "./amazon-colors.js";
import { BADGE_HOLDER, DETAIL_KEYS_BY_ATTRIBUTE, NUMBER_KEYS, TEXT_KEYS, answerKey, changeProductType, detailIssues, detailProblems, isBlank, productTypeOf } from "./amazon-product-details.js";
import { productPanelMarkup } from "./amazon-product-panel.js";
import { readyChecklistMarkup, variationTitleWarning } from "./amazon-ready-checklist.js";
import { photoButtonMarkup, photoThumbnailMarkup } from "./photo-viewer.js";
import { DRAFT_PHOTOS, createPhotoDrag, dragHandleMarkup } from "./listing-photo-drag.js";
import { createPhotoDeletion, deleteButtonMarkup, etsyPhotosMarkup } from "./listing-photo-delete.js";

const EMPTY_BULLETS = Object.freeze(["", "", "", "", ""]);
const editableKeys = ["title", "description", "bullets", "basePriceCents", "copyApproved", "images", "amazonProductionDetails"];
const sandboxStatuses = new Set(["checked", "invalid", "accepted", "unknown", "failed", "unconfirmed", "running", "inactive", "buyable"]);
const DEFAULT_QUANTITY = 500;

function normalizeProductionDetailNumber(value) {
  if (value === null || value === undefined || String(value).trim() === "") return "";
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : String(value);
}

function normalizeProductionDetails(value = {}) {
  const details = value && typeof value === "object" ? value : {};
  const answers = Object.entries(details.attributes || {}).map(([attribute, parts]) => [attribute, Object.fromEntries(Object.entries(parts).filter(([, answer]) => !isBlank(answer)))]).filter(([, parts]) => Object.keys(parts).length);
  return {
    ...Object.fromEntries(NUMBER_KEYS.map((key) => [key, normalizeProductionDetailNumber(details[key])])),
    ...Object.fromEntries(TEXT_KEYS.map((key) => [key, String(details[key] ?? "").trim()])),
    quantity: normalizeProductionDetailNumber(details.quantity ?? DEFAULT_QUANTITY),
    ...(productTypeOf(details) === BADGE_HOLDER ? {} : { productType: details.productType }),
    ...(answers.length ? { attributes: Object.fromEntries(answers) } : {}),
    ...(details.colors ? { colors: { parentSku: String(details.colors.parentSku || ""), items: (details.colors.items || []).map((color) => ({ name: String(color.name || ""), sku: String(color.sku || ""), imageId: color.imageId || null, priceCents: color.priceCents ?? null, quantity: color.quantity ?? null, ...(color.title ? { title: String(color.title) } : {}) })) } } : {}),
  };
}

// Quantity is only sent once the customization is done, so it is checked apart from the product facts.
const quantityIssue = ({ quantity }) => (Number.isInteger(quantity) && quantity <= 99_999 ? {} : { quantity: "Enter a whole number from 1 to 99,999." });

function normalizeAttempt(attempt) {
  return { id: String(attempt.id || ""), revision: Number(attempt.revision || 0), sku: String(attempt.sku || ""), isRemoval: Boolean(attempt.result?.removal), action: String(attempt.action || ""), status: sandboxStatuses.has(attempt.status) ? attempt.status : "unknown", issues: Array.isArray(attempt.issues) ? attempt.issues.map((issue) => typeof issue === "object" && issue ? { code: String(issue.code || ""), severity: String(issue.severity || ""), message: String(issue.message || ""), attributeNames: Array.isArray(issue.attributeNames) ? issue.attributeNames.map(String) : [] } : { code: "", severity: "", message: String(issue || "") }) : [], createdAt: String(attempt.createdAt || "") };
}
function normalizeGroupEntry(entry) {
  return { role: entry.role === "parent" ? "parent" : "color", index: Number.isInteger(entry.index) ? entry.index : null, sku: String(entry.sku || ""), name: String(entry.name || ""), sent: Boolean(entry.sent), canSend: Boolean(entry.canSend), checked: Boolean(entry.checked), onAmazon: Boolean(entry.onAmazon), answer: entry.answer ? normalizeAttempt(entry.answer) : null };
}
function normalizeSandbox(value = {}) {
  return {
    group: Array.isArray(value.group?.entries) ? { entries: value.group.entries.map(normalizeGroupEntry) } : null,
    isSent: Boolean(value.isSent),
    sku: String(value.sku || ""),
    skuChoices: Array.isArray(value.skuChoices) ? value.skuChoices.map(String) : [],
    notice: String(value.notice || ""),
    localIssues: Array.isArray(value.localIssues) ? value.localIssues.map(String) : [],
    attempts: Array.isArray(value.attempts) ? value.attempts.filter((attempt) => attempt && typeof attempt === "object").map(normalizeAttempt) : [],
  };
}

export function normalizeListingDraft(value = {}) {
  return {
    id: String(value.id || ""), revision: Number(value.revision || 0), etsyListingId: value.etsyListingId || "", sourceUrl: value.sourceUrl || "", sourceTitle: value.sourceTitle || "", sourceDescription: value.sourceDescription || "",
    title: value.title || "", description: value.description || "", bullets: [...EMPTY_BULLETS].map((blank, index) => String(value.bullets?.[index] || blank)), basePriceCents: Number.isFinite(Number(value.basePriceCents)) ? Number(value.basePriceCents) : 1999,
    facts: value.facts && typeof value.facts === "object" ? value.facts : {}, warnings: Array.isArray(value.warnings) ? value.warnings : [], copyApproved: Boolean(value.copyApproved), customizationCheck: value.customizationCheck?.at ? { by: String(value.customizationCheck.by || ""), at: String(value.customizationCheck.at) } : null, colorChecks: value.colorChecks && typeof value.colorChecks === "object" ? value.colorChecks : {}, amazonSandbox: normalizeSandbox(value.amazonSandbox), amazonProduction: normalizeSandbox(value.amazonProduction), amazonProductionDetails: normalizeProductionDetails(value.amazonProductionDetails),
    images: Array.isArray(value.images) ? value.images.filter((image) => image?.id).map((image) => ({ id: String(image.id), url: image.url || "", sourceUrl: image.sourceUrl || "", kind: image.kind || "original", alt: image.alt || "", selected: Boolean(image.selected), main: Boolean(image.main), approved: Boolean(image.approved) })) : [],
    etsyPhotos: Array.isArray(value.etsyPhotos) ? value.etsyPhotos.filter((photo) => photo?.id).map((photo) => ({ id: String(photo.id), url: photo.url || "", removed: Boolean(photo.removed) })) : (value.images || []).filter((image) => image?.id && image.kind === "original").map((image) => ({ id: String(image.id), url: image.url || "", removed: false })),
  };
}

export function applyDraftChanges(draft, change) {
  const next = normalizeListingDraft(draft);
  if (change?.imageId && "place" in change) return { ...next, images: movePhoto(next, change.imageId, change.place), _saved: draft._saved };
  if (change?.imageId) {
    next.images = next.images.map((image) => {
      if (change.main) return { ...image, selected: image.id === change.imageId ? true : image.selected, main: image.id === change.imageId, approved: image.id === change.imageId ? false : image.approved };
      return image.id === change.imageId ? { ...image, ...Object.fromEntries(["selected", "approved"].filter((key) => key in change).map((key) => [key, Boolean(change[key])])), main: change.selected === false ? false : image.main, approved: "selected" in change ? false : Boolean(change.approved ?? image.approved) } : image;
    });
    return { ...next, _saved: draft._saved };
  }
  return { ...normalizeListingDraft({ ...next, ...change, ...(["title", "description", "bullets", "basePriceCents"].some((key) => key in change) ? { copyApproved: false } : {}) }), _saved: draft._saved };
}

export function mergeUploadedDraft(local, uploaded) {
  const saved = normalizeListingDraft(uploaded);
  const changes = getChanges(local);
  const { images: ignoredImages, ...copyChanges } = changes;
  const localMainChanged = local.images.some(image => image.main !== local._saved?.images.find(before => before.id === image.id)?.main);
  const images = saved.images.map(image => {
    const edited = local.images.find(candidate => candidate.id === image.id);
    const before = local._saved?.images.find(candidate => candidate.id === image.id);
    if (!edited || !before) return localMainChanged ? { ...image, main: false } : image;
    const edits = Object.fromEntries(["selected", "main", "approved"].filter(key => edited[key] !== before[key]).map(key => [key, edited[key]]));
    return { ...image, ...edits };
  });
  // Keep an order that was not saved yet. New photos go last.
  const order = local.images.map(image => image.id);
  if (local._saved && order.join() !== local._saved.images.map(image => image.id).join()) {
    const placeOf = ({ id }) => (order.includes(id) ? order.indexOf(id) : order.length);
    images.sort((a, b) => placeOf(a) - placeOf(b));
  }
  return { ...saved, ...copyChanges, images, _saved: saved };
}

function escapeHtml(value) { return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
function getChanges(draft) { return Object.fromEntries(editableKeys.filter((key) => JSON.stringify(draft[key]) !== JSON.stringify(draft._saved?.[key])).map((key) => [key, draft[key]])); }
function localReadiness(draft) {
  const issues = [...draft.amazonSandbox.localIssues];
  if (!draft.title.trim()) issues.push("Title is required.");
  if (!draft.description.trim()) issues.push("Description is required.");
  if (draft.bullets.some((bullet) => !bullet.trim())) issues.push("Five nonempty bullets are required.");
  if (!draft.copyApproved) issues.push("Copy must be approved.");
  const selected = draft.images.filter((image) => image.selected);
  if (!selected.some((image) => image.main && image.approved)) issues.push("One selected approved main image is required.");
  if (selected.some((image) => !image.approved)) issues.push("Every selected image must be approved.");
  return [...new Set(issues)];
}
function sandboxState(draft) {
  const attempts = draft.amazonSandbox.attempts;
  const current = attempts.filter((attempt) => attempt.revision === draft.revision);
  const validations = current.filter((attempt) => attempt.action === "validate");
  const latestValidation = validations.reduce((latest, attempt) => !latest || String(attempt.createdAt) >= String(latest.createdAt) ? attempt : latest, null);
  return {
    attempts,
    previewReady: Boolean(latestValidation?.status === "checked"),
    pendingSubmission: current.some((attempt) => attempt.action === "submit" && ["unknown", "unconfirmed", "accepted", "running"].includes(attempt.status)),
    unknownSubmission: attempts.some((attempt) => attempt.action === "submit" && ["unknown", "unconfirmed"].includes(attempt.status)),
    needsReconcile: attempts.some((attempt) => attempt.action === "submit" && ["unknown", "unconfirmed"].includes(attempt.status)),
  };
}

export function createListingsWorkspace({ root, getAccessToken, onAccessToken, onAuthenticationRequired = () => {}, onDeleted = () => {} }) {
  let drafts = []; let selectedId = null; let hasLoaded = false; let capabilities = { amazon: false, amazonSandbox: false, copyGeneration: false, imagePreparation: false }; let loading = false; let error = ""; let priceError = ""; let priceInput = null; let refreshedToken = null; let epoch = 0; let errorDialog = null; let confirmation = null; let promptEditor = null; let resultDialog = null; let photoReview = null; let offerReview = null; const offers = new Map(); const adCampaigns = new Map(); const customizationTypes = new Map(); const typeSuggestions = new Map(); const typeSearches = new Map(); const typeFields = new Map(); const staleFields = new Set(); const validationDrafts = new Set(); const chosenSkus = new Map(); let workingMessage = "Updating listing...";
  const token = () => refreshedToken || getAccessToken?.() || null;
  const saveSnapshot = (draft) => ({ ...normalizeListingDraft(draft), _saved: normalizeListingDraft(draft) });
  const selected = () => drafts.find((draft) => draft.id === selectedId) || null;
  const dialogFocusSelector = () => {
    const target = document.activeElement;
    if (target?.dataset?.action) return `[data-action="${target.dataset.action}"]`;
    if (target?.dataset?.prepareImage) return `[data-prepare-image="${target.dataset.prepareImage}"]`;
    if (target?.dataset?.field) return `[data-field="${target.dataset.field}"]`;
    return null;
  };
  const dismissErrorDialog = () => {
    const focusSelector = errorDialog?.focusSelector;
    errorDialog = null;
    render();
    if (focusSelector) queueMicrotask(() => root.querySelector(focusSelector)?.focus());
  };
  const showErrorDialog = (message, focusSelector = dialogFocusSelector()) => { errorDialog = { message, focusSelector }; };
  const confirmAction = (title, message, label, { isDanger = false } = {}) => new Promise((resolve) => {
    if (confirmation) { resolve(false); return; }
    confirmation = { title, message, label, isDanger, resolve, focusSelector: dialogFocusSelector() };
    render();
  });
  const finishConfirmation = (accepted) => {
    const pending = confirmation;
    if (!pending) return;
    confirmation = null;
    render();
    if (pending.focusSelector) root.querySelector(pending.focusSelector)?.focus();
    pending.resolve(accepted);
  };
  const renderSandbox = (draft, dirty) => {
    if (!capabilities.amazonSandbox) return "";
    const readiness = localReadiness(draft); const state = sandboxState(draft);
    const attempts = state.attempts.map((attempt) => `<li class="amazon-sandbox-attempt ${attempt.revision === draft.revision ? "" : "is-stale"}"><strong>${escapeHtml(attempt.action)}</strong> <span>${escapeHtml(attempt.status)}</span><span>Revision ${escapeHtml(attempt.revision)}${attempt.revision === draft.revision ? "" : " — not current"}</span>${attempt.createdAt ? `<time>${escapeHtml(attempt.createdAt)}</time>` : ""}${attempt.issues.length ? `<ul>${attempt.issues.map((issue) => `<li>${escapeHtml([issue.code, issue.severity, issue.message].filter(Boolean).join(": "))}</li>`).join("")}</ul>` : ""}</li>`).join("") || "<li>No sandbox attempts yet.</li>";
    const submitDisabled = dirty || readiness.length > 0 || !state.previewReady || state.pendingSubmission || state.unknownSubmission;
    return `<section class="amazon-sandbox-card"><header><div><p class="eyebrow">Protocol test only</p><h3>Amazon sandbox</h3></div><span class="amazon-sandbox-disabled">Sandbox only</span></header><p>${escapeHtml(draft.amazonSandbox.notice || "Canned sandbox responses only. No production listing is created.")}</p>${draft.amazonSandbox.sku ? `<p class="amazon-sandbox-sku">Sandbox SKU: ${escapeHtml(draft.amazonSandbox.sku)}</p>` : ""}<div><h4>Local readiness</h4>${readiness.length ? `<ul class="amazon-sandbox-issues">${readiness.map((issue) => `<li>${escapeHtml(issue)}</li>`).join("")}</ul>` : "<p class=\"amazon-sandbox-ready\">Ready for sandbox testing.</p>"}</div>${state.needsReconcile ? "<p class=\"amazon-sandbox-warning\">The previous submission is unknown. Check sandbox status before attempting another submission.</p>" : ""}<div class="amazon-sandbox-actions"><button type="button" data-action="sandbox-preview" ${dirty ? "disabled" : ""}>Run sandbox preview</button><button type="button" data-action="sandbox-submit" ${submitDisabled ? "disabled" : ""}>Test sandbox submission</button><button type="button" data-action="sandbox-status" ${dirty || !state.needsReconcile ? "disabled" : ""}>Check sandbox status</button></div><div><h4>Sandbox attempt history</h4><ul class="amazon-sandbox-history">${attempts}</ul></div></section>`;
  };
  // One Etsy listing can hold several SKUs; the operator picks which one this listing is for.
  const productionSku = draft => {
    const { sku, skuChoices, attempts } = draft.amazonProduction;
    if (skuChoices.length < 2) return sku;
    const validated = attempts.filter(a => a.action === "validate").sort((a,b) => b.createdAt.localeCompare(a.createdAt))[0]?.sku;
    return [chosenSkus.get(draft.id), validated].find(value => skuChoices.includes(value)) || "";
  };
  const renderSku = draft => {
    const { sku, skuChoices } = draft.amazonProduction;
    if (skuChoices.length < 2) return `<p>SKU: ${escapeHtml(sku || "Not known yet")}</p>`;
    const chosen = productionSku(draft);
    return `<label class="production-sku">Amazon SKU<select data-production-sku><option value="" ${chosen ? "" : "selected"}>Choose a SKU</option>${skuChoices.map(value => `<option value="${escapeHtml(value)}" ${value === chosen ? "selected" : ""}>${escapeHtml(value)}</option>`).join("")}</select><span>This Etsy listing has several SKUs. Choose the one this Amazon listing is for. It can't be changed after the listing is created.</span></label>`;
  };
  // What Amazon asks for the draft's product type, read in the background. Badge reels work without it.
  const FIELDS_UNKNOWN = "The fields Amazon requires for this product type are not loaded yet.";
  const fieldsKey = draft => `${draft.id}:${productTypeOf(draft.amazonProductionDetails)}`;
  const requirementsFor = draft => typeFields.get(fieldsKey(draft))?.requirements || null;
  const needsFields = draft => productTypeOf(draft.amazonProductionDetails) !== BADGE_HOLDER;
  const factIssues = draft => ({ ...detailIssues(draft.amazonProductionDetails, requirementsFor(draft)), ...quantityIssue(draft.amazonProductionDetails) });
  const isSubmitted = draft => draft.amazonProduction.isSent || (draft.amazonProduction.group ? draft.amazonProduction.group.entries.some(entry => entry.sent) : draft.amazonProduction.attempts.some(a => a.action === "submit" && ["accepted", "unknown", "unconfirmed", "inactive", "buyable", "running"].includes(a.status)));
  const productPanel = draft => productPanelMarkup({ details: draft.amazonProductionDetails, locked: isSubmitted(draft), suggestions: typeSuggestions.get(draft.id), fields: typeFields.get(fieldsKey(draft)), search: typeSearches.get(draft.id) ?? draft.title });
  // An answer from Amazon can arrive while someone types in the panel.
  const renderProduct = () => {
    const panel = root.querySelector("[data-product-panel]"); const draft = selected();
    if (!panel || !draft || loading) return;
    const active = panel.contains(document.activeElement) ? document.activeElement : null;
    const attribute = active && ["data-production-detail", "data-amazon-path", "data-product-type-search", "data-product-type", "data-action"].find(name => active.hasAttribute(name));
    const selector = attribute && `${active.dataset.amazonAttribute ? `[data-amazon-attribute="${active.dataset.amazonAttribute}"]` : ""}[${attribute}="${active.getAttribute(attribute)}"]`;
    const caret = active?.matches("input") ? active.selectionStart : null;
    panel.innerHTML = productPanel(draft); renderReady();
    const next = selector && panel.querySelector(selector);
    next?.focus({ preventScroll: true });
    if (next && caret !== null) next.setSelectionRange(caret, caret);
    markDirty(); updateValidation();
  };
  // Reads something for the open draft; `store` keeps it under `key`. A newer read or a sign-out replaces it.
  async function loadProductInfo(store, key, read, kept = {}) {
    const requestEpoch = epoch; const state = { ...kept, loading: true };
    store.set(key, state); renderProduct();
    let next;
    try { next = await runAuthenticatedRequest(read, { accessToken: token(), onAccessToken(nextToken) { if (requestEpoch !== epoch) return; refreshedToken = nextToken; onAccessToken?.(nextToken); } }); }
    catch (caught) {
      if (requestEpoch === epoch && caught?.status === 401) onAuthenticationRequired(caught.message);
      next = { ...kept, error: caught instanceof Error ? caught.message : "Unable to read from Amazon. Try again." };
    }
    if (requestEpoch !== epoch || store.get(key) !== state) return;
    store.set(key, next); renderProduct();
  }
  const loadSuggestions = draft => { const title = typeSearches.get(draft.id) ?? draft.title; return loadProductInfo(typeSuggestions, draft.id, () => fetchAmazonProductTypes({ title, accessToken: token() })); };
  const loadFields = draft => {
    const { attributes = {}, ...details } = draft.amazonProductionDetails; const requirements = requirementsFor(draft);
    return loadProductInfo(typeFields, fieldsKey(draft), () => fetchAmazonProductFields({ draftId: draft.id, productType: productTypeOf(details), fields: Object.keys(attributes), accessToken: token() }), requirements ? { requirements } : {});
  };
  const issueItems = issues => issues.map(issue => `<li>${escapeHtml(issue)}</li>`).join("");
  // A color group passed when everything that still has to be sent passed.
  const latestValidation = draft => {
    const group = draft.amazonProduction.group;
    if (!group) return latestSingleValidation(draft);
    const checks = group.entries.filter(entry => entry.canSend);
    const answers = checks.map(entry => entry.answer).filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return answers[0] && checks.some(entry => entry.answer?.action === "validate") ? { status: checks.every(entry => entry.checked) ? "checked" : "invalid", createdAt: answers[0].createdAt } : null;
  };
  const latestSingleValidation = draft => draft.amazonProduction.attempts.filter(a => a.action === "validate" && a.revision === draft.revision && a.sku === productionSku(draft)).sort((a,b) => b.createdAt.localeCompare(a.createdAt))[0];
  const detailIssueTexts = draft => [...detailProblems(draft.amazonProductionDetails, requirementsFor(draft)), ...Object.values(quantityIssue(draft.amazonProductionDetails)).map(issue => `Quantity: ${issue}`)];
  const productionState = draft => {
    const attempts = draft.amazonProduction.attempts;
    const latest = latestValidation(draft);
    const submitted = isSubmitted(draft);
    const issues = localReadiness({ ...draft, amazonSandbox: draft.amazonProduction });
    if (needsFields(draft) && !requirementsFor(draft)) issues.push(FIELDS_UNKNOWN);
    issues.push(...detailIssueTexts(draft));
    if (hasTooManyPhotos(draft)) issues.push(TOO_MANY_PHOTOS(draft));
    issues.push(...colorProblems(draft).map(problem => problem.message));
    const isSent = draft.amazonProduction.group ? !draft.amazonProduction.group.entries.some(entry => entry.canSend) : submitted;
    return { attempts, submitted, canSubmit: capabilities.amazonConfirm !== false && latest?.status === "checked" && !isSent && !issues.length, issues: [...new Set(issues)] };
  };
  const TOO_MANY_PHOTOS = draft => colorsOf(draft) ? "Select no more than nine photos for each variation, counting the shared ones." : "Select no more than nine images.";
  const ATTEMPT_LABELS = { validate_images: "photo check", submit_images: "photos sent" };
  const attemptLabel = attempt => attempt.isRemoval ? (attempt.action === "submit_images" ? "photo taken off" : "check before deleting a photo") : ATTEMPT_LABELS[attempt.action] || attempt.action;
  const renderPhotoUpdate = (dirty, submitted) => submitted ? `<section class="amazon-photo-update"><h4>Photos on Amazon</h4><p>Replace the photos of this Amazon listing with the ones selected above. Nothing else on the listing changes, and you see both sets before anything is sent.</p><button type="button" data-action="production-photos" ${dirty ? "disabled" : ""}>Preview new photos</button></section>` : "";
  // Shows the photos on Amazon next to the ones that would replace them; resolves true only on Send.
  const reviewPhotos = preview => new Promise(resolve => { photoReview = { preview, resolve }; render(); });
  const finishPhotoReview = accepted => { const pending = photoReview; if (!pending) return; photoReview = null; render(); root.querySelector('[data-action="production-photos"]')?.focus({ preventScroll: true }); pending.resolve(accepted); };
  const photoReviewMarkup = ({ sku, current, next }) => {
    const removed = Math.max(0, current.length - next.length);
    const photos = (urls, label) => urls.length ? `<ol class="amazon-photo-list" data-photo-gallery>${urls.map((url, index) => `<li>${photoButtonMarkup(url, `${label} ${index + 1}`)}<span>${index ? index + 1 : "Main photo"}</span></li>`).join("")}</ol>` : "<p>No photos</p>";
    return `<dialog class="listings-error-dialog listings-confirm-dialog amazon-photo-dialog" aria-labelledby="amazon-photo-title"><div class="listings-error-dialog-card"><header><h2 id="amazon-photo-title">Replace the photos on Amazon?</h2><button type="button" class="listings-error-dialog-close" data-photo-cancel aria-label="Close photo preview">&#215;</button></header><p>SKU ${escapeHtml(sku)}. This changes the live listing. Amazon can take a while to show the new photos.${removed ? ` Amazon will have ${removed === 1 ? "1 photo" : `${removed} photos`} fewer than now.` : ""}</p><div class="amazon-photo-sets"><section><h3>After sending</h3>${photos(next.map(image => image.url), "New photo")}</section><section><h3>On Amazon now</h3>${photos(current, "Current photo")}</section></div><div class="listings-error-dialog-actions"><button type="button" data-photo-cancel autofocus>Cancel</button><button type="button" class="batch-primary-action" data-photo-send>Send photos to Amazon</button></div></div></dialog>`;
  };
  // Price and stock on Amazon, read in the background so the draft can be used meanwhile.
  const offerPanel = (draft, dirty) => colorsOf(draft) ? colorActions.offerPanel(draft) : offerPanelMarkup({ state: offers.get(draft.id), dirty, priceCents: draft.basePriceCents, customizationCheck: draft.customizationCheck });
  const renderOffer = () => { const panel = root.querySelector("[data-offer-panel]"); const draft = selected(); if (panel && draft) panel.innerHTML = offerPanel(draft, isDirty(draft)); renderReady(); };
  // "Ready to sell?" The server's own text and photo checks are left out where this page checks the same thing live.
  const sentColorSkus = draft => new Set(colorActions.entries(draft).filter(entry => entry.sent).map(entry => entry.sku));
  const readyPanel = draft => {
    const submitted = isSubmitted(draft); const dirty = isDirty(draft);
    const serverIssues = dirty ? [] : draft.amazonProduction.localIssues.filter(issue => !/^(Enter a |Complete all five|Approve the saved copy|Choose one main|Approve every|Select at most)/.test(issue));
    const isPhotoIssue = issue => /\bimages?\b/i.test(issue);
    const issues = [...serverIssues.filter(issue => !isPhotoIssue(issue)), ...detailIssueTexts(draft)];
    if (!productionSku(draft) && draft.amazonProduction.skuChoices.length > 1) issues.unshift("Choose the Amazon SKU.");
    // A color has its own photos, offer, and customization.
    const colors = colorsOf(draft) && colorActions.entries(draft).filter(entry => entry.role === "color").map(entry => ({ name: entry.name, submitted: entry.sent, offer: colorActions.offers(draft).get(entry.sku), draft: { ...draft, customizationCheck: draft.colorChecks[entry.sku] || null, images: photosFor(draft, colorsOf(draft).items[entry.index]?.imageId) } }));
    return readyChecklistMarkup({
      draft, dirty, submitted, colors, colorIssues: colorProblems(draft).map(problem => problem.message), colorWarning: variationTitleWarning(colorsOf(draft), sentColorSkus(draft)), tooManyPhotos: hasTooManyPhotos(draft) ? TOO_MANY_PHOTOS(draft) : "", photoIssues: serverIssues.filter(isPhotoIssue), validation: latestValidation(draft), offer: offers.get(draft.id), ads: adCampaigns.get(draft.id), customizationType: customizationTypes.get(draft.id),
      details: { issues, unknown: needsFields(draft) && !requirementsFor(draft) ? FIELDS_UNKNOWN : "" },
    });
  };
  // Amazon's answers can arrive while someone is using the list.
  const renderReady = () => {
    const panel = root.querySelector("[data-ready-panel]"); const draft = selected();
    if (!panel || !draft || loading) return;
    const action = panel.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    panel.innerHTML = readyPanel(draft);
    if (action) panel.querySelector(`[data-action="${action}"]`)?.focus({ preventScroll: true });
  };
  const setCustomizationCheck = (draftId, customizationCheck) => { drafts = drafts.map(draft => draft.id === draftId ? { ...draft, customizationCheck: normalizeListingDraft({ customizationCheck }).customizationCheck } : draft); };
  async function loadOffer(draft) {
    const requestEpoch = epoch; const state = { loading: true };
    offers.set(draft.id, state); renderOffer();
    let next;
    let check;
    try { const payload = await runAuthenticatedRequest(() => fetchAmazonOffer({ draftId: draft.id, accessToken: token() }), { accessToken: token(), onAccessToken(nextToken) { if (requestEpoch !== epoch) return; refreshedToken = nextToken; onAccessToken?.(nextToken); } }); next = { offer: payload.offer }; check = payload.customizationCheck; }
    catch (caught) {
      if (requestEpoch === epoch && caught?.status === 401) onAuthenticationRequired(caught.message);
      next = { error: caught instanceof Error ? caught.message : "Unable to read the price and stock from Amazon." };
    }
    // A newer read or a sign-out replaces this one.
    if (requestEpoch !== epoch || offers.get(draft.id) !== state) return;
    if (check !== undefined) setCustomizationCheck(draft.id, check);
    offers.set(draft.id, next); renderOffer();
  }
  /** Reads the ad campaigns for the checklist, on their own so that slow ads never hold up the rest. */
  async function loadAds(draft) {
    const requestEpoch = epoch; const state = { loading: true };
    adCampaigns.set(draft.id, state); renderReady();
    let next;
    try { next = await runAuthenticatedRequest(() => runAmazonAdsAction({ action: "advertised", accessToken: token() }), { accessToken: token(), onAccessToken(nextToken) { if (requestEpoch !== epoch) return; refreshedToken = nextToken; onAccessToken?.(nextToken); } }); }
    catch (caught) { next = { error: caught instanceof Error ? caught.message : "Try again in a few minutes." }; }
    // A newer read or a sign-out replaces this one.
    if (requestEpoch !== epoch || adCampaigns.get(draft.id) !== state) return;
    adCampaigns.set(draft.id, next); renderReady();
  }
  // Shows the price and quantity next to what Amazon has; resolves to the customization tick, or null when not sent.
  const reviewOffer = offer => new Promise(resolve => { offerReview = { offer, resolve }; render(); });
  const finishOfferReview = answer => { const pending = offerReview; if (!pending) return; offerReview = null; render(); root.querySelector('[data-action="offer-prepare"]')?.focus({ preventScroll: true }); pending.resolve(answer); };
  const renderProduction = (draft, dirty) => {
    if (!capabilities.amazonProduction) return "";
    const state = productionState(draft);
    return `<section class="amazon-sandbox-card amazon-production-card"><header><h3>Amazon production</h3></header><p>${escapeHtml(draft.amazonProduction.notice || "Create a product-only listing without price, inventory, or sales terms. Review its status in Seller Central before offering it for sale.")}</p>${colorsOf(draft) ? "" : renderSku(draft)}<section class="production-details-card" data-product-panel aria-labelledby="production-details-title">${productPanel(draft)}</section><ul class="amazon-sandbox-issues" data-production-issues>${issueItems(state.issues)}</ul>${capabilities.amazonConfirm === false ? "<p>Your sign-in can validate this listing but not send it. Someone who can confirm Amazon changes has to create it or send its photos.</p>" : ""}${colorsOf(draft) ? colorActions.productionPanel(draft, state.canSubmit) : `<div class="amazon-sandbox-actions"><button type="button" data-action="production-validate" ${dirty ? "disabled" : ""}>Validate with Amazon</button><button type="button" data-action="production-submit" ${dirty || !state.canSubmit ? "disabled" : ""}>Create inactive Amazon listing</button><button type="button" data-action="production-status" ${dirty || !state.submitted ? "disabled" : ""}>Check Amazon status</button></div>`}${state.submitted ? `<section class="amazon-photo-update" data-offer-panel aria-label="Offer for sale">${offerPanel(draft, dirty)}</section>` : ""}${renderPhotoUpdate(dirty, state.submitted && !colorsOf(draft))}<h4>Production attempt history</h4>${state.attempts.length ? "<p>Each entry shows what Amazon answered at that time. Offer for sale shows how the listing stands now.</p>" : ""}<ul class="amazon-sandbox-history">${state.attempts.map(attempt => `<li class="amazon-sandbox-attempt"><strong>${escapeHtml(attemptLabel(attempt))}</strong><span>${escapeHtml(attempt.status)}</span><span>Revision ${attempt.revision}${attempt.revision !== draft.revision ? " — not current" : ""}</span>${Number.isFinite(Date.parse(attempt.createdAt)) ? `<time datetime="${escapeHtml(attempt.createdAt)}">${escapeHtml(new Date(attempt.createdAt).toLocaleString("en-US", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }))}</time>` : ""}${attempt.issues.map(issue => `<p class="${issue.severity.toUpperCase() === "ERROR" ? "amazon-sandbox-issues" : ""}">${escapeHtml(issue.message)}</p>`).join("")}</li>`).join("") || "<li>No production attempts yet.</li>"}</ul></section>`;
  };
  const factKey = node => node.dataset.productionDetail || answerKey(node.dataset.amazonAttribute, node.dataset.amazonPath);
  function updateValidation() {
    const draft = selected();
    if (!draft) return;
    const active = validationDrafts.has(draft.id);
    const mark = (node, invalid) => { if (!node) return; node.classList.toggle("listing-invalid", active && invalid); if (active && invalid) node.setAttribute("aria-invalid", "true"); else node.removeAttribute("aria-invalid"); };
    mark(root.querySelector('[data-field="title"]'), !draft.title.trim());
    mark(root.querySelector('[data-field="description"]'), !draft.description.trim());
    root.querySelectorAll('[data-bullet]').forEach(node => mark(node, !draft.bullets[Number(node.dataset.bullet)]?.trim()));
    mark(root.querySelector('[data-copy-approved]'), !draft.copyApproved);
    const facts = factIssues(draft);
    root.querySelectorAll("[data-production-detail], [data-amazon-attribute]").forEach(node => {
      const issue = facts[factKey(node)];
      mark(node, Boolean(issue));
      const detailError = node.closest("label").querySelector(".production-detail-error");
      detailError.hidden = !(active && issue); detailError.textContent = active && issue ? issue : "";
    });
    const remote = draft.amazonProduction.attempts.filter(a => a.revision === draft.revision).sort((a,b) => b.createdAt.localeCompare(a.createdAt))[0];
    // Amazon's complaint about a title belongs to the box that title came from.
    const ownTitle = colorsOf(draft)?.items.findIndex(color => color.title && color.sku === remote?.sku) ?? -1;
    root.querySelectorAll('[data-color-field="title"]').forEach(node => mark(node, false));
    if (!isDirty(draft)) for (const issue of remote?.issues || []) {
      if (issue.severity.toUpperCase() !== "ERROR") continue;
      for (const name of issue.attributeNames || []) {
        const selector = name === "item_name" ? ownTitle >= 0 ? `[data-color-index="${ownTitle}"][data-color-field="title"]` : '[data-field="title"]' : name === "product_description" ? '[data-field="description"]' : name === "bullet_point" ? '[data-bullet]' : /image/.test(name) ? '.listings-gallery' : [...(DETAIL_KEYS_BY_ATTRIBUTE[name] || []).map(key => `[data-production-detail="${key}"]`), `[data-amazon-attribute="${CSS.escape(name)}"]`].join();
        if (selector) root.querySelectorAll(selector).forEach(node => mark(node, true));
      }
    }
    colorActions.showProblems(draft, active);
    const included = draft.images.filter(image => image.selected); const tooMany = hasTooManyPhotos(draft);
    const invalidMain = included.filter(image => image.main).length !== 1;
    mark(root.querySelector('.listings-gallery'), tooMany || invalidMain || (!isDirty(draft) && (remote?.issues || []).some(issue => issue.severity.toUpperCase() === "ERROR" && issue.attributeNames?.some(name => /image/.test(name)))));
    root.querySelectorAll('[data-image-select]').forEach(node => {
      const image = draft.images.find(image => image.id === node.dataset.imageSelect);
      const card = node.closest('.listings-image');
      mark(card, image.selected && (!image.approved || !/^https?:\/\//i.test(image.url) || tooMany || invalidMain));
      mark(card.querySelector('[data-image-approved]'), image.selected && !image.approved);
      mark(card.querySelector('[data-image-main]'), image.selected && invalidMain);
      card.querySelector('[data-image-approved]').disabled = loading || !image.selected;
      card.querySelector('[data-image-main]').disabled = loading || !image.selected;
    });
  }
  // Problems first; otherwise only speak up when Amazon production is not connected.
  const statusText = () => {
    if (error || priceError) return error || priceError;
    if (capabilities.amazonProduction) return "";
    return capabilities.amazonSandbox
      ? "Amazon sandbox is configured for canned protocol responses only. Production listing creation is disabled."
      : "Amazon is not connected, so this draft cannot be sent to Amazon yet.";
  };
  const photoCount = draft => {
    const count = draft.images.filter(image => image.selected).length;
    if (colorsOf(draft)) return `${count} images selected${hasTooManyPhotos(draft) ? `. ${TOO_MANY_PHOTOS(draft)}` : ""}`;
    return `${count} of ${MAX_PHOTOS} images selected${count > MAX_PHOTOS ? " — reduce selection to 9 or fewer" : ""}`;
  };
  const placeMarkup = (draft, image, order) => {
    if (!image.selected) return "";
    const place = order.findIndex(entry => entry.id === image.id);
    if (place < 0) return '<p class="listings-image-place">First on its variation</p>';
    if (image.main) return '<p class="listings-image-place" data-place-main>Position 1 (main)</p>';
    const first = order[0].main ? 1 : 0;
    return `${order.length - first > 1 ? dragHandleMarkup() : ""}<label class="listings-image-place">Position <select data-image-place="${escapeHtml(image.id)}" aria-label="Position of photo ${draft.images.indexOf(image) + 1}">${order.slice(first).map((_entry, index) => `<option value="${index + first}" ${index + first === place ? "selected" : ""}>${index + first + 1}</option>`).join("")}</select></label>`;
  };
  const render = () => {
    const draft = selected(); const photoOrder = draft ? orderedPhotos(draft) : []; const dirty = isDirty(draft);
    const sandboxCard = draft ? renderSandbox(draft, dirty) : "";
    root.innerHTML = `<section class="listings-workspace"><section class="listings-editor">${!draft ? "<div class=\"listings-empty\"><h2>No draft open</h2><p>Open a draft from Listings, or choose Create Amazon Listing next to a product there.</p></div>" : `<header class="listings-editor-header"><div><p class="eyebrow">Etsy to Amazon preparation</p><h2>${escapeHtml(draft.sourceTitle || draft.title || "Listing draft")}</h2><p>${dirty ? "Unsaved changes" : "Saved draft"}</p></div><div class="listings-header-actions">${isSubmitted(draft) ? "" : '<button type="button" data-action="delete-draft" class="listings-delete-draft">Delete draft</button>'}<button type="button" data-action="save" class="batch-primary-action" ${!dirty || loading || priceError ? "disabled" : ""}>Save draft</button></div></header><p class="listings-status" role="status" ${statusText() ? "" : "hidden"}>${escapeHtml(statusText())}</p><div class="listings-editor-body"><section class="listings-copy-card"><h3>Listing copy</h3><label>Title<input data-field="title" value="${escapeHtml(draft.title)}" /></label><label>Description<textarea data-field="description">${escapeHtml(draft.description)}</textarea></label><div class="listings-bullets">${draft.bullets.map((bullet, index) => `<label>Bullet ${index + 1}<input data-bullet="${index}" value="${escapeHtml(bullet)}" /></label>`).join("")}</div><div class="listings-offer-fields"><label>Amazon price (USD)<input data-price value="${escapeHtml(priceInput ?? (draft.basePriceCents / 100).toFixed(2))}" inputmode="decimal" aria-describedby="listing-offer-note" /></label><label>Quantity<input data-production-detail="quantity" value="${escapeHtml(draft.amazonProductionDetails.quantity)}" inputmode="numeric" aria-describedby="listing-offer-note production-detail-error-quantity" /><span id="production-detail-error-quantity" class="production-detail-error" hidden></span></label><p id="listing-offer-note">The price is for the topper only. Badge reel surcharges go in the customization template in Seller Central. After the listing is created, Offer for sale sends this price. A product with customization starts with 1 unit, and the full quantity is sent once its customization is set up.</p></div><label class="listings-check"><input type="checkbox" data-copy-approved ${draft.copyApproved ? "checked" : ""}/> Copy approved for later submission</label><button type="button" data-action="generate-copy" ${capabilities.copyGeneration ? "" : "disabled title=\"Copy generation is not configured.\""}>Generate copy</button></section><section class="listings-images-card"><h3>Gallery review</h3><p class="listings-image-count ${hasTooManyPhotos(draft) ? "is-over-limit" : ""}" role="status">${photoCount(draft)}</p><p>Select images independently from the approved main image. Gemini image preparation can take a few minutes. Compare lettering, colors, edges, and clear hardware with the original before approving.</p><p id="listing-photo-order-note">Drag the included photos into the order you want on Amazon, or pick a Position. The main image is always first.${colorsOf(draft) ? " Each variation shows its own main photo first, then the shared photos in this order." : ""}${isSubmitted(draft) ? " To change the order on Amazon, save the draft and use Preview new photos." : ""}</p><div class="listings-gallery" data-photo-gallery>${draft.images.map((image, index) => `<article class="listings-image ${image.main ? "is-main" : ""}" data-photo>${photoThumbnailMarkup(image.url, `Photo ${index + 1}${image.main ? " (main)" : ""}`)}<p>${escapeHtml(image.kind)}</p><label><input type="checkbox" data-image-select="${escapeHtml(image.id)}" ${image.selected ? "checked" : ""}/> Include</label><label><input type="radio" name="mainImage" data-image-main="${escapeHtml(image.id)}" ${image.main ? "checked" : ""}/> Main image</label><label><input type="checkbox" data-image-approved="${escapeHtml(image.id)}" ${image.approved ? "checked" : ""}/> Approved</label>${placeMarkup(draft, image, photoOrder)}${image.kind === "original" ? `<button type="button" data-prepare-image="${escapeHtml(image.id)}" ${capabilities.imagePreparation ? "" : "disabled title=\"Image preparation is not configured.\""}>Remove background</button>` : ""}${deleteButtonMarkup(image, `photo ${index + 1}`)}</article>`).join("") || "<p>No images are available.</p>"}</div><div class="listings-dropzone" data-upload-zone role="region" aria-label="Image dropzone"><strong>Upload image</strong><p>Drag and drop your image here, or choose a file.</p><button type="button" class="batch-primary-action listings-choose-file" data-choose-file>Choose File</button><input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Upload image" data-upload hidden /><span>JPEG, PNG, or WebP · Up to 3 MiB · One image at a time</span></div></section><section class="listings-source-card"><h3>Source facts</h3><dl>${Object.entries(draft.facts).map(([key, value]) => `<div><dt>${escapeHtml(key)}</dt><dd>${escapeHtml(typeof value === "object" ? JSON.stringify(value) : value)}</dd></div>`).join("") || "<p>No source facts were returned.</p>"}</dl>${draft.warnings.length ? `<h4>Needs review</h4><ul>${draft.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul>` : ""}</section></div>`}</section></section>${errorDialog ? `<dialog class="listings-error-dialog" data-listings-error-dialog aria-labelledby="listings-error-title"><div class="listings-error-dialog-card"><header><div><p class="eyebrow">Request problem</p><h2 id="listings-error-title">Listing request failed</h2></div><form method="dialog"><button type="submit" class="listings-error-dialog-close" aria-label="Close error dialog">×</button></form></header><p>${escapeHtml(errorDialog.message)}</p><form method="dialog" class="listings-error-dialog-actions"><button type="submit" class="batch-primary-action" autofocus>OK</button></form></div></dialog>` : ""}`;
    if (draft) {
      const body = root.querySelector(".listings-editor-body");
      const sourceFacts = root.querySelector(".listings-source-card");
      const generateButton = root.querySelector("[data-action=generate-copy]");
      const header = root.querySelector(".listings-editor-header");
      const amazon = document.createElement("section");
      amazon.className = "listings-amazon-card";
      amazon.setAttribute("aria-label", "Amazon listing details");
      header.querySelector("h2").textContent = "Amazon listing details";
      header.querySelector(".eyebrow").textContent = "Editable draft";
      amazon.append(header);
      const amazonBody = document.createElement("div");
      amazonBody.className = "listings-amazon-body";
      if (capabilities.amazonProduction) amazonBody.insertAdjacentHTML("beforeend", `<section class="ready-card" data-ready-panel aria-labelledby="ready-title">${readyPanel(draft)}</section>`);
      amazonBody.append(root.querySelector(".listings-copy-card"), root.querySelector(".listings-images-card"));
      if (capabilities.amazonProduction) amazonBody.insertAdjacentHTML("beforeend", `<section class="listings-colors-card" aria-labelledby="colors-title">${colorActions.editor(draft)}</section>`);
      amazonBody.insertAdjacentHTML("beforeend", sandboxCard + renderProduction(draft, dirty));
      if (draft.warnings.length) amazonBody.insertAdjacentHTML("beforeend", `<section class="listings-review-notes"><h3>Needs review</h3><ul>${draft.warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join("")}</ul></section>`);
      amazon.append(amazonBody);
      sourceFacts.querySelector("h4")?.remove();
      sourceFacts.querySelector("ul")?.remove();
      const etsy = document.createElement("section");
      etsy.className = "listings-etsy-card";
      etsy.setAttribute("aria-label", "Etsy listing details");
      etsy.innerHTML = `<header><p class="eyebrow">Read-only source</p><h2>Etsy listing details</h2></header><h3>${escapeHtml(draft.sourceTitle)}</h3><p class="listings-source-description">${escapeHtml(draft.sourceDescription || "No source description available.")}</p><div class="listings-source-gallery" data-photo-gallery>${etsyPhotosMarkup(draft.etsyPhotos)}</div>`;
      etsy.append(sourceFacts);
      generateButton.classList.add("batch-primary-action", "listings-generate-button");
      const generationActions = document.createElement("div");
      generationActions.className = "listings-generation-actions";
      generationActions.append(generateButton);
      generationActions.insertAdjacentHTML("beforeend", '<button type="button" data-action="edit-prompt">Edit prompt</button>');
      body.replaceChildren(etsy, generationActions, amazon);
    }
    updateValidation();
    if (loading) root.querySelectorAll("input, textarea, button").forEach((control) => { control.disabled = true; });
    if (error && !draft) root.querySelector(".listings-empty")?.insertAdjacentHTML("afterbegin", `<p class="listings-status" role="alert">${escapeHtml(error)}</p>`);
    root.querySelector(".listings-status")?.classList.toggle("is-error", Boolean(error || priceError));
    if (promptEditor && !loading && !errorDialog) {
      root.insertAdjacentHTML("beforeend", `<dialog class="listings-error-dialog listings-confirm-dialog listings-prompt-dialog" aria-labelledby="listings-prompt-title"><form class="listings-error-dialog-card" data-prompt-form><header><h2 id="listings-prompt-title">Edit copy prompt</h2></header><p>This prompt applies to copy generation for all listings in this workspace. The imported Etsy listing text and up to ten original photos are supplied with this prompt. Some rules always apply, whatever you write here: five bullets, a title of 75 characters or fewer, buyer warnings from the Etsy listing included, and no facts that are not in it.</p><label for="listing-copy-prompt">Prompt</label><textarea id="listing-copy-prompt" data-prompt-text required maxlength="20000" rows="18">${escapeHtml(promptEditor.text)}</textarea><div class="listings-error-dialog-actions"><button type="button" data-prompt-cancel>Cancel</button><button type="submit" class="batch-primary-action">Save</button></div></form></dialog>`);
      const promptDialog = root.querySelector(".listings-prompt-dialog");
      const cancelPrompt = () => { promptEditor = null; render(); root.querySelector('[data-action="edit-prompt"]')?.focus({ preventScroll: true }); };
      promptDialog.querySelector("[data-prompt-text]").addEventListener("input", event => { promptEditor.text = event.target.value; event.stopPropagation(); });
      promptDialog.querySelector("[data-prompt-cancel]").addEventListener("click", cancelPrompt);
      promptDialog.addEventListener("cancel", event => { event.preventDefault(); cancelPrompt(); });
      promptDialog.querySelector("form").addEventListener("submit", event => {
        event.preventDefault(); event.stopPropagation();
        const prompt = promptEditor.text;
        void request(() => saveListingCopyPrompt({ prompt, accessToken: token() }), () => { promptEditor = null; }, "Saving copy prompt...").then(result => { if (result) root.querySelector('[data-action="edit-prompt"]')?.focus({ preventScroll: true }); });
      });
      promptDialog.showModal();
      promptDialog.querySelector("textarea").focus();
    }
    if (loading) {
      root.insertAdjacentHTML("beforeend", `<dialog class="listings-working-dialog" aria-labelledby="listings-working-title" aria-describedby="listings-working-note"><div class="operation-progress"><span class="operation-progress-spinner" aria-hidden="true"></span><div><h2 id="listings-working-title" class="operation-progress-label" tabindex="-1">${escapeHtml(workingMessage)}</h2><p id="listings-working-note" class="operation-progress-note">Please keep this page open. Generation can take a few minutes.</p></div></div></dialog>`);
      const workingDialog = root.querySelector(".listings-working-dialog");
      workingDialog.addEventListener("cancel", (event) => event.preventDefault());
      workingDialog.showModal();
      workingDialog.querySelector("h2").focus();
    }
    if (resultDialog && !loading && !errorDialog) {
      root.insertAdjacentHTML("beforeend", `<dialog class="listings-error-dialog listings-confirm-dialog listings-result-dialog" aria-labelledby="production-result-title"><div class="listings-error-dialog-card"><h2 id="production-result-title">${escapeHtml(resultDialog.title || "Amazon production result")}</h2><p>${escapeHtml(resultDialog.message)}</p><button type="button" class="batch-primary-action" data-result-close>OK</button></div></dialog>`);
      const dialog = root.querySelector('.listings-result-dialog');
      const close = () => { const focus = resultDialog.focus; resultDialog = null; render(); root.querySelector(focus)?.focus({ preventScroll: true }); };
      dialog.querySelector('button').addEventListener('click', close);
      dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
      dialog.showModal(); dialog.querySelector('button').focus();
    }
    if (offerReview) {
      root.insertAdjacentHTML("beforeend", offerReviewMarkup(offerReview.offer, selected()?.customizationCheck));
      const offerDialog = root.querySelector(".amazon-review-dialog");
      const ready = offerDialog.querySelector("[data-customization-ready]"); const send = offerDialog.querySelector("[data-offer-send]");
      ready?.addEventListener("change", () => { send.disabled = !ready.checked; });
      offerDialog.querySelectorAll("[data-offer-cancel]").forEach(button => button.addEventListener("click", () => finishOfferReview(null)));
      offerDialog.addEventListener("cancel", event => { event.preventDefault(); finishOfferReview(null); });
      offerDialog.querySelector("form").addEventListener("submit", event => { event.preventDefault(); if (!send.disabled) finishOfferReview({ customizationReady: Boolean(ready?.checked) }); });
      offerDialog.showModal();
      offerDialog.querySelector("[autofocus]").focus();
    }
    if (photoReview) {
      root.insertAdjacentHTML("beforeend", photoReviewMarkup(photoReview.preview));
      const photoDialog = root.querySelector(".amazon-photo-dialog");
      photoDialog.querySelectorAll("[data-photo-cancel]").forEach(button => button.addEventListener("click", () => finishPhotoReview(false)));
      photoDialog.querySelector("[data-photo-send]").addEventListener("click", () => finishPhotoReview(true));
      photoDialog.addEventListener("cancel", event => { event.preventDefault(); finishPhotoReview(false); });
      photoDialog.showModal();
      photoDialog.querySelector("[autofocus]").focus();
    }
    if (confirmation) {
      root.insertAdjacentHTML("beforeend", `<dialog class="listings-error-dialog listings-confirm-dialog" aria-labelledby="listings-confirm-title" aria-describedby="listings-confirm-message"><div class="listings-error-dialog-card"><header><h2 id="listings-confirm-title">${escapeHtml(confirmation.title)}</h2><button type="button" class="listings-error-dialog-close" data-confirm-cancel aria-label="Close confirmation">&#215;</button></header><p id="listings-confirm-message">${escapeHtml(confirmation.message)}</p><div class="listings-error-dialog-actions"><button type="button" data-confirm-cancel autofocus>Cancel</button><button type="button" class="batch-primary-action ${confirmation.isDanger ? "confirmation-dialog-confirm-danger" : ""}" data-confirm-accept>${escapeHtml(confirmation.label)}</button></div></div></dialog>`);
      const confirmationDialog = root.querySelector(".listings-confirm-dialog");
      confirmationDialog.querySelectorAll("[data-confirm-cancel]").forEach(button => button.addEventListener("click", () => finishConfirmation(false)));
      confirmationDialog.querySelector("[data-confirm-accept]").addEventListener("click", () => finishConfirmation(true));
      confirmationDialog.addEventListener("cancel", event => { event.preventDefault(); finishConfirmation(false); });
      confirmationDialog.showModal();
      confirmationDialog.querySelector("[autofocus]").focus();
    }
    const dialog = root.querySelector("[data-listings-error-dialog]");
    if (dialog) {
      dialog.addEventListener("close", dismissErrorDialog, { once: true });
      dialog.showModal();
      dialog.querySelector("[autofocus]")?.focus();
    }
    if (draft && !loading && capabilities.amazonProduction && !colorsOf(draft) && !offers.has(draft.id) && productionState(draft).submitted) void loadOffer(draft);
    if (draft && !loading && capabilities.amazonProduction && colorsOf(draft) && colorActions.shouldLoadOffers(draft)) void colorActions.loadOffers(draft);
    if (draft && !loading && capabilities.amazonProduction) {
      const submitted = isSubmitted(draft);
      if (submitted && !adCampaigns.has(draft.id)) void loadAds(draft);
      if (!submitted && draft.title.trim() && !typeSuggestions.has(draft.id)) void loadSuggestions(draft);
      if ((!submitted || needsFields(draft)) && (!typeFields.has(fieldsKey(draft)) || staleFields.delete(fieldsKey(draft)))) void loadFields(draft);
    }
  };
  const replace = (next, requestEpoch = epoch) => { if (requestEpoch !== epoch) return false; const index = drafts.findIndex((draft) => draft.id === next.id); const stored = saveSnapshot(next); if (index >= 0) drafts[index] = stored; else drafts = [stored, ...drafts]; selectedId = stored.id; priceError = ""; priceInput = null; render(); return true; };
  const isDirty = (draft = selected()) => Boolean(priceError || (draft && Object.keys(getChanges(draft)).length));
  function markDirty() { const draft = selected(); if (draft) { const state = productionState(draft); const dirty = isDirty(draft); for (const [action, disabled] of [["production-validate", dirty], ["production-submit", dirty || !state.canSubmit], ["production-status", dirty || !state.submitted], ["production-photos", dirty]]) root.querySelectorAll(`[data-action="${action}"]`).forEach(button => { button.disabled = disabled || loading; }); const issues = root.querySelector("[data-production-issues]"); if (issues) issues.innerHTML = issueItems(state.issues); renderOffer(); renderReady(); } const save = root.querySelector("[data-action=save]"); if (save) save.disabled = !draft || !isDirty(draft) || loading || Boolean(priceError); const copyApproved = root.querySelector("[data-copy-approved]"); if (copyApproved && draft) copyApproved.checked = draft.copyApproved; const status = root.querySelector(".listings-editor-header p:last-child"); if (status && draft) status.textContent = isDirty(draft) ? "Unsaved changes" : "Saved draft"; const notice = root.querySelector(".listings-status"); notice?.classList.toggle("is-error", Boolean(error || priceError)); if (notice) { notice.textContent = statusText(); notice.hidden = !notice.textContent; } }
  function blockDirtyAction(message) { if (!isDirty()) return false; error = priceError || message; showErrorDialog(error); render(); return true; }
  async function request(operation, applyResult = null, message = "Updating listing...") { if (loading) return null; const requestEpoch = epoch; const requestFocusSelector = dialogFocusSelector(); loading = true; workingMessage = message; error = ""; errorDialog = null; render(); try { const result = await runAuthenticatedRequest(() => operation(), { accessToken: token(), onAccessToken(nextToken) { if (requestEpoch !== epoch) return; refreshedToken = nextToken; onAccessToken?.(nextToken); } }); if (requestEpoch !== epoch) return null; applyResult?.(result, requestEpoch); return result; } catch (caught) { if (requestEpoch === epoch) { error = caught instanceof Error ? caught.message : "Unable to update listing draft."; if (caught?.status === 401) onAuthenticationRequired(caught.message); else showErrorDialog(error, requestFocusSelector); } return null; } finally { if (requestEpoch === epoch) { loading = false; render(); if (!errorDialog && requestFocusSelector) root.querySelector(requestFocusSelector)?.focus(); } } }
  async function load(id = null) { if (loading || (hasLoaded && (!id || selectedId === id))) return; if (isDirty() && !window.confirm("Discard unsaved listing edits before loading another draft?")) return; await request(() => fetchListings({ id, accessToken: token() }), (payload, requestEpoch) => { capabilities = payload.capabilities || capabilities; hasLoaded = true; if (payload.draft) replace(payload.draft, requestEpoch); else { drafts = (payload.drafts || []).map(saveSnapshot); selectedId = id && drafts.some((draft) => draft.id === id) ? id : drafts[0]?.id || null; priceError = ""; render(); } }); }
  root.addEventListener("click", async (event) => { if (loading || confirmation) return; const actionEpoch = epoch; const action = event.target.closest("[data-action]")?.dataset.action; const draft = selected(); if (!draft) return; if (action === "edit-prompt") { void request(() => fetchListingCopyPrompt({ accessToken: token() }), payload => { promptEditor = { text: payload.prompt }; }, "Loading copy prompt..."); return; } if (action === "save") void request(() => saveListingDraft({ id: draft.id, revision: draft.revision, changes: getChanges(draft), accessToken: token() }), (payload, requestEpoch) => { if (getChanges(draft).amazonProductionDetails) staleFields.add(fieldsKey(draft)); replace(payload.draft, requestEpoch); }); if (action === "generate-copy") { if (blockDirtyAction("Save draft before generating copy.")) return; if (!await confirmAction("Replace listing copy?", "Generate a new title, description, and five bullet points? These will replace the current saved copy when generation succeeds. The app also checks the new copy against the Etsy listing, so this can take a minute or two. Review the new copy before approving it.", "Replace copy") || actionEpoch !== epoch) return; void request(() => runListingAction({ action: "generateCopy", id: draft.id, revision: draft.revision, accessToken: token() }), (payload, requestEpoch) => replace(payload.draft, requestEpoch), "Generating listing copy..."); } const imageId = event.target.closest("[data-prepare-image]")?.dataset.prepareImage; if (imageId) { if (blockDirtyAction("Save draft before preparing an image.")) return; if (!await confirmAction("Prepare main image?", "Create a white-background image from this photo? The original will be kept, and the new image will need your review and approval.", "Prepare image") || actionEpoch !== epoch) return; void request(() => runListingAction({ action: "prepareImage", id: draft.id, revision: draft.revision, imageId, accessToken: token() }), (payload, requestEpoch) => replace(payload.draft, requestEpoch), "Preparing main image..."); } });
  root.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    const sandboxAction = { "sandbox-preview": "validateAmazonSandbox", "sandbox-submit": "submitAmazonSandbox", "sandbox-status": "reconcileAmazonSandbox" }[action];
    if (!sandboxAction || loading) return;
    const draft = selected();
    if (!draft) return;
    validationDrafts.add(draft.id); updateValidation();
    if (blockDirtyAction("Save draft before running the sandbox action.")) return;
    const state = sandboxState(draft);
    if ((sandboxAction === "submitAmazonSandbox" && (!state.previewReady || state.pendingSubmission || state.unknownSubmission || localReadiness(draft).length)) || (sandboxAction === "reconcileAmazonSandbox" && !state.needsReconcile)) return;
    void request(() => runListingAction({ action: sandboxAction, id: draft.id, revision: draft.revision, accessToken: token() }), (payload, requestEpoch) => replace(payload.draft, requestEpoch));
  });
  root.addEventListener("click", async event => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    const apiAction = { "production-validate": "validateAmazonProduction", "production-submit": "submitAmazonProduction", "production-status": "reconcileAmazonProduction" }[action];
    if (!apiAction || loading || confirmation) return;
    const draft = selected(); if (!draft) return;
    validationDrafts.add(draft.id); updateValidation();
    if (blockDirtyAction("Save draft before contacting Amazon production.")) return;
    const state = productionState(draft); const actionEpoch = epoch;
    if (action === "production-validate") {
      const requirements = requirementsFor(draft); const facts = factIssues(draft);
      if (needsFields(draft) && (!requirements || requirements.unsupported.length)) {
        error = requirements ? detailProblems(draft.amazonProductionDetails, requirements)[0] : `${FIELDS_UNKNOWN} Wait a moment, or load them again.`;
        showErrorDialog(error, requirements ? "[data-product-type]" : '[data-action="product-fields"], [data-product-type]'); render(); return;
      }
      if (Object.keys(facts).length) {
        error = "Complete the highlighted Amazon production details before validation.";
        const firstInvalid = [...root.querySelectorAll("[data-production-detail], [data-amazon-attribute]")].find(node => facts[factKey(node)]);
        const { productionDetail, amazonAttribute, amazonPath } = firstInvalid?.dataset || {};
        showErrorDialog(error, productionDetail ? `[data-production-detail="${productionDetail}"]` : `[data-amazon-attribute="${amazonAttribute}"][data-amazon-path="${amazonPath}"]`);
        render();
        return;
      }
    }
    if (colorsOf(draft)) {
      if (action === "production-validate") void colorActions.validate(draft);
      if (action === "production-submit" && state.canSubmit) void colorActions.create(draft);
      if (action === "production-status" && state.submitted) void colorActions.checkStatus(draft);
      return;
    }
    const sku = productionSku(draft);
    if (action === "production-validate" && !sku) {
      if (draft.amazonProduction.skuChoices.length) error = "Choose the Amazon SKU before validation.";
      else error = draft.amazonProduction.localIssues.at(-1) || "The SKU is not known yet. Refresh the Listings page.";
      showErrorDialog(error, "[data-production-sku]"); render(); return;
    }
    if (action === "production-submit") {
      if (!state.canSubmit) return;
      if (!await confirmAction("Create an actual Amazon listing?", `This sends the approved product details and images to your production Amazon seller account without price or inventory. Amazon acceptance does not confirm processing is complete. Check its status after creation. Once Amazon has the listing, the app shows its price and ${customizationTypes.get(draft.id) === "none" ? "quantity for you to confirm." : "a quantity of 1 for you to confirm, so you can add the customization."}`, "Create inactive listing") || actionEpoch !== epoch) return;
    }
    if (action === "production-status" && !state.submitted) return;
    let isInactive = false;
    await request(() => runListingAction({ action: apiAction, id: draft.id, revision: draft.revision, ...(action === "production-submit" ? { confirmProduction: true } : {}), ...(action === "production-status" ? {} : { sku }), accessToken: token() }), (payload, requestEpoch) => {
      if (action !== "production-validate") offers.delete(draft.id);
      replace(payload.draft, requestEpoch);
      const attempt = payload.draft.amazonProduction?.attempts?.filter(a => a.action === (action === "production-submit" ? "submit" : action === "production-status" ? "reconcile" : "validate")).sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
      const issues = (attempt?.issues || []).filter(issue => String(issue.severity).toUpperCase() === "ERROR");
      if (issues.length || ["invalid", "failed"].includes(attempt?.status)) {
        // Amazon may now ask for a field it did not list before.
        if (action === "production-validate") staleFields.add(fieldsKey(draft));
        error = issues.map(issue => issue.message).join(" ") || "Amazon could not validate this listing. Review the production attempt issues and correct the draft.";
        showErrorDialog(error, `[data-action="${action}"]`); return;
      }
      const messages = { buyable: "This listing is for sale on Amazon.", checked: "Amazon validation passed. No listing was created. You can now review and confirm creation.", accepted: "Amazon accepted the submission for processing. This does not yet confirm an inactive listing. Use Check Amazon status in a few minutes. Once Amazon has the listing, you can offer it for sale.", unknown: "The submission outcome is unknown. Check Amazon status before any further submission.", unconfirmed: "Amazon has not confirmed the listing state yet. Check Amazon status again later." };
      if (attempt?.status === "inactive") { isInactive = true; return; }
      resultDialog = { message: messages[attempt?.status] || "Amazon returned a result. Review the production attempt history for details.", focus: `[data-action="${action}"]` };
    }, action === "production-validate" ? "Validating with Amazon..." : action === "production-submit" ? "Creating inactive Amazon listing..." : "Checking Amazon listing status...");
    if (!isInactive || actionEpoch !== epoch) return;
    // The listing is published, so its price and first unit are next.
    const current = selected();
    if (current?.id !== draft.id) return;
    await loadOffer(current);
    if (actionEpoch !== epoch || selected()?.id !== draft.id || loading || offerReview || confirmation) return;
    if (offers.get(draft.id)?.offer?.step === "first" && canSendOffer(offers.get(draft.id)) && !isDirty()) { await sendOffer(selected()); return; }
    resultDialog = { message: "Amazon reports the listing is inactive and not buyable. Offer for sale on this page shows what is left to do.", focus: '[data-action="production-status"]' }; render();
  });
  root.addEventListener("click", async event => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (!["offer-check", "offer-prepare"].includes(action) || loading || confirmation || photoReview || offerReview) return;
    const draft = selected(); if (!draft) return;
    if (action === "offer-check") { await loadOffer(draft); root.querySelector('[data-action="offer-check"]')?.focus({ preventScroll: true }); return; }
    if (blockDirtyAction("Save draft before offering it for sale.")) return;
    await sendOffer(draft);
  });
  root.addEventListener("click", async event => {
    const draft = selected();
    if (!event.target.closest('[data-action="delete-draft"]') || !draft || host.isBusy()) return;
    const actionEpoch = epoch;
    if (!await confirmAction("Delete this Amazon draft?", `The draft for "${draft.sourceTitle || draft.title || "this product"}" is deleted for good, with its text, details, and photos. This can't be undone. Your Etsy listing does not change, and nothing on Amazon changes.`, "Delete draft", { isDanger: true }) || actionEpoch !== epoch) return;
    const result = await request(() => runListingAction({ action: "deleteDraft", id: draft.id, revision: draft.revision, confirmDelete: true, accessToken: token() }), () => {
      drafts = drafts.filter(entry => entry.id !== draft.id); selectedId = null; hasLoaded = false; priceError = ""; priceInput = null;
    }, "Deleting the draft...");
    if (result && actionEpoch === epoch) onDeleted(draft);
  });
  // The draft's next price and quantity step: checked with Amazon, reviewed, and sent only after Confirm.
  async function sendOffer(draft) {
    if (!canSendOffer(offers.get(draft.id))) return;
    const actionEpoch = epoch; const focus = '[data-action="offer-prepare"], [data-action="offer-check"]';
    const prepared = await request(() => runListingAction({ action: "prepareAmazonOffer", id: draft.id, revision: draft.revision, accessToken: token() }), ({ offer, customizationCheck }) => { offers.set(draft.id, { offer }); if (customizationCheck !== undefined) setCustomizationCheck(draft.id, customizationCheck); }, "Checking the price and quantity with Amazon...");
    if (actionEpoch !== epoch) return;
    // Amazon may have changed since the panel was read.
    if (!prepared) { void loadOffer(draft); return; }
    const { offer } = prepared;
    if (!offer.canConfirm) { resultDialog = { message: "The price and quantity are saved for review. Nothing was sent to Amazon. Someone who can confirm Amazon changes has to send them.", focus }; render(); return; }
    const answer = await reviewOffer(offer);
    if (!answer || actionEpoch !== epoch) return;
    const result = await request(() => runCatalogAction({ action: "confirmAmazonChange", id: offer.change.id, revision: offer.change.revision, confirmAmazonChange: true, draftId: draft.id, ...answer, accessToken: token() }), ({ status, customizationCheck }) => {
      if (customizationCheck) setCustomizationCheck(draft.id, customizationCheck);
      if (status === "accepted") resultDialog = { message: `Amazon accepted ${offer.step === "raise" ? "the quantity" : "the price and quantity"}. It can take a while to show. Use Check price and stock to see it.${offer.step === "first" && offer.needsCustomization ? " Once it shows, set up the customization in Seller Central, then raise the quantity here." : ""}`, focus };
      else { error = status === "failed" ? "Amazon did not accept the price and quantity. The listing's change log shows why." : "It is not clear whether Amazon got the price and quantity. Check price and stock before you send them again."; showErrorDialog(error, focus); }
    }, "Sending the price and quantity to Amazon...");
    if (actionEpoch === epoch && (result || errorDialog)) void loadOffer(draft);
  }
  root.addEventListener("click", async event => {
    const photoButton = event.target.closest('[data-action="production-photos"]');
    if (!photoButton || loading || confirmation || photoReview) return;
    const draft = selected(); if (!draft) return;
    if (blockDirtyAction("Save draft before sending photos to Amazon.")) return;
    const actionEpoch = epoch; const sku = photoButton.dataset.colorPhotos; const focus = sku ? `[data-color-photos="${sku}"]` : '[data-action="production-photos"]';
    const run = (action, extra, message) => request(() => runListingAction({ action, id: draft.id, revision: draft.revision, ...(sku ? { sku } : {}), ...extra, accessToken: token() }), (payload, requestEpoch) => {
      replace(payload.draft, requestEpoch);
      const type = action === "sendAmazonImages" ? "submit_images" : "validate_images";
      if (type === "submit_images") { offers.delete(draft.id); colorActions.forgetOffers(draft); }
      const attempt = payload.draft.amazonProduction.attempts.filter(a => a.action === type && (!sku || a.sku === sku)).sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
      if (["accepted", "checked"].includes(attempt?.status)) return;
      error = (attempt?.issues || []).filter(issue => String(issue.severity).toUpperCase() === "ERROR").map(issue => issue.message).join(" ") || "Amazon did not accept these photos. Check the attempt history below.";
      showErrorDialog(error, focus);
    }, message);
    const checked = await run("previewAmazonImages", {}, "Checking the photos with Amazon...");
    if (!checked?.imagePreview || actionEpoch !== epoch) return;
    if (!await reviewPhotos(checked.imagePreview) || actionEpoch !== epoch) return;
    const sent = await run("sendAmazonImages", { confirmImages: true }, "Sending the photos to Amazon...");
    if (!sent || errorDialog || actionEpoch !== epoch) return;
    resultDialog = { message: "Amazon accepted the photos and is processing them. Later, press Refresh on the Listings page to see whether any problem is left.", focus };
    render();
  });
  root.addEventListener("input", event => {
    if (!event.target.matches("[data-image-select]")) return;
    const count = root.querySelectorAll("[data-image-select]:checked").length;
    const counter = root.querySelector(".listings-image-count");
    if (counter && !colorsOf(selected())) {
      counter.textContent = `${count} of 9 images selected${count > 9 ? " — reduce selection to 9 or fewer" : ""}`;
      counter.classList.toggle("is-over-limit", count > 9);
    }
  });
  root.addEventListener("input", (event) => { if (event.target.matches("input[type=checkbox], input[type=radio], input[type=file]")) return; error = ""; const draft = selected(); if (!draft || loading) return; const target = event.target; if (colorsOf(draft)) colorActions.input(draft, target); if (target.dataset.field) drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { [target.dataset.field]: target.value }); if (target.dataset.bullet !== undefined) { const bullets = [...draft.bullets]; bullets[Number(target.dataset.bullet)] = target.value; drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { bullets }); } if (target.dataset.productionDetail) drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { amazonProductionDetails: { ...draft.amazonProductionDetails, [target.dataset.productionDetail]: target.value } }); if (target.dataset.amazonAttribute) { const { amazonAttribute, amazonPath } = target.dataset; const { attributes = {}, ...details } = draft.amazonProductionDetails; drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { amazonProductionDetails: { ...details, attributes: { ...attributes, [amazonAttribute]: { ...attributes[amazonAttribute], [amazonPath]: target.value } } } }); } if (target.matches("[data-product-type-search]")) typeSearches.set(draft.id, target.value); if (target.dataset.price !== undefined) { priceInput = target.value; const amount = Number(target.value); priceError = !target.value.trim() || !Number.isFinite(amount) || amount <= 0 || amount > 10000 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001 ? "Enter a valid Amazon price." : ""; if (!priceError) drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { basePriceCents: Math.round(amount * 100) }); } markDirty(); updateValidation(); });
  root.addEventListener("click", event => {
    const action = event.target.closest("[data-action]")?.dataset.action; const draft = selected();
    if (!draft || loading) return;
    if (action === "product-types") void loadSuggestions(draft);
    if (action === "product-fields") void loadFields(draft);
  });
  // Each line of the list leads to the place where it is fixed.
  const READY_PLACES = {
    copy: () => [...root.querySelectorAll('[data-field="title"], [data-field="description"], [data-bullet]')].find(node => !node.value.trim()) || root.querySelector('[data-field="title"]'),
    approved: () => root.querySelector("[data-copy-approved]"),
    photos: () => root.querySelector(".listings-gallery [data-image-select], [data-choose-file]"),
    details: () => {
      const draft = selected(); const facts = factIssues(draft); const sku = root.querySelector("[data-production-sku]");
      return (sku && !sku.value ? sku : null) || [...root.querySelectorAll("[data-production-detail], [data-amazon-attribute]")].find(node => facts[factKey(node)]) || root.querySelector("[data-product-type]");
    },
    colors: () => { const draft = selected(); const [problem] = colorProblems(draft); const long = problem ? -1 : colorsOf(draft).items.findIndex(color => variationTitleWarning({ items: [color] }, sentColorSkus(draft))); if (long >= 0) return root.querySelector(`[data-color-index="${long}"][data-color-field="title"]`); return (problem && problem.index !== null && root.querySelector(`[data-color-index="${problem.index}"][data-color-field="${problem.field}"]`)) || root.querySelector(problem?.field === "parentSku" ? "[data-color-parent]" : '[data-action="color-add"]'); },
    problems: () => READY_PLACES.customization(), buyable: () => READY_PLACES.customization(),
    customization: () => root.querySelector('[data-action="color-check"]:not(:checked):not(:disabled)') || root.querySelector('[data-action="color-offer-check"]'),
    validated: () => root.querySelector('[data-action="production-validate"]:not(:disabled)') || root.querySelector('[data-action="save"]'),
    offer: () => root.querySelector('[data-action="offer-prepare"]:not(:disabled), [data-action="color-offer"]:not(:disabled)') || root.querySelector('[data-action="offer-check"], [data-action="color-offer-check"]'),
    stock: () => READY_PLACES.offer(),
    "live-photos": () => root.querySelector('[data-action="production-photos"]'),
  };
  root.addEventListener("click", event => {
    const place = event.target.closest("[data-ready-go]")?.dataset.readyGo; const draft = selected();
    if (!draft || loading) return;
    if (event.target.closest('[data-action="ready-check"]')) { void loadAds(draft); void (colorsOf(draft) ? colorActions.loadOffers(draft) : loadOffer(draft)).then(() => root.querySelector('[data-action="ready-check"]')?.focus({ preventScroll: true })); return; }
    const target = place && READY_PLACES[place]?.();
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
  });
  root.addEventListener("change", event => {
    if (event.target.dataset.action !== "customization-check") return;
    const draft = selected(); const { checked } = event.target;
    if (!draft || loading) return;
    void request(() => runCatalogAction({ action: "saveCustomizationCheck", id: draft.id, checked, accessToken: token() }), ({ customizationCheck }) => setCustomizationCheck(draft.id, customizationCheck), "Saving the customization tick...");
  });
  root.addEventListener("keydown", event => {
    if (event.key !== "Enter" || loading || !event.target.matches("[data-product-type-search]")) return;
    event.preventDefault();
    const draft = selected(); if (draft && !typeSuggestions.get(draft.id)?.loading) void loadSuggestions(draft);
  });
  root.addEventListener("change", event => {
    const draft = selected();
    if (!draft || loading || !event.target.matches("[data-product-type]")) return;
    drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { amazonProductionDetails: changeProductType(draft.amazonProductionDetails, event.target.value, draft.etsyListingId) });
    render();
    root.querySelector("[data-product-type]")?.focus({ preventScroll: true });
  });
  root.addEventListener("change", (event) => {
    const draft = selected();
    if (!draft || loading || !event.target.matches("[data-production-sku]")) return;
    chosenSkus.set(draft.id, event.target.value);
    render();
    root.querySelector("[data-production-sku]")?.focus();
  });
  root.addEventListener("change", (event) => { const draft = selected(); if (!draft || loading) return; const target = event.target; let changed = false; if (target.dataset.copyApproved !== undefined) { drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { copyApproved: target.checked }); changed = true; } if (target.dataset.imageSelect) { drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { imageId: target.dataset.imageSelect, selected: target.checked }); changed = true; } if (target.dataset.imagePlace) { drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { imageId: target.dataset.imagePlace, place: Number(target.value) }); changed = true; } if (target.dataset.imageMain) { drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { imageId: target.dataset.imageMain, main: true }); changed = true; } if (target.dataset.imageApproved) { drafts[drafts.indexOf(draft)] = applyDraftChanges(draft, { imageId: target.dataset.imageApproved, approved: target.checked }); changed = true; } if (target.matches("[data-upload]") && target.files?.[0]) { const file = target.files[0]; void uploadImage(file); return; } if (changed) {
    const scrollPositions = [];
    for (let node = target.parentElement; node; node = node.parentElement) {
      if (node.scrollTop || node.scrollLeft) scrollPositions.push({ node, top: node.scrollTop, left: node.scrollLeft, editor: node.matches(".listings-editor") });
    }
    const pagePosition = { left: window.scrollX, top: window.scrollY };
    const focusAttribute = ["data-copy-approved", "data-image-select", "data-image-main", "data-image-approved", "data-image-place"].find(attribute => target.hasAttribute(attribute));
    const focusValue = focusAttribute && target.getAttribute(focusAttribute);
    render();
    if (focusAttribute) Array.from(root.querySelectorAll(`[${focusAttribute}]`)).find(control => control.getAttribute(focusAttribute) === focusValue)?.focus({ preventScroll: true });
    for (const position of scrollPositions) {
      const node = position.editor ? root.querySelector(".listings-editor") : position.node;
      if (node?.isConnected) node.scrollTo({ top: position.top, left: position.left, behavior: "instant" });
    }
    window.scrollTo({ ...pagePosition, behavior: "instant" });
  } });
  async function uploadImage(file) {
    const draft = selected();
    if (!draft || loading) return;
    if (!new Set(["image/jpeg", "image/png", "image/webp"]).has(file.type) || file.size > 3 * 1024 * 1024) {
      error = "Upload a JPEG, PNG, or WebP image no larger than 3 MiB.";
      showErrorDialog(error); render(); return;
    }
    const requestDraft = { id: draft.id, revision: draft.revision };
    const fileEpoch = epoch;
    await request(async () => {
      const dataBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(new Error("Unable to read that image file."));
        reader.readAsDataURL(file);
      });
      if (fileEpoch !== epoch || selectedId !== requestDraft.id) return null;
      return runListingAction({ action: "uploadImage", ...requestDraft, file: { name: file.name, type: file.type, dataBase64 }, accessToken: token() });
    }, (payload, requestEpoch) => {
      if (!payload || requestEpoch !== epoch || selectedId !== requestDraft.id) return;
      const current = selected();
      drafts[drafts.indexOf(current)] = mergeUploadedDraft(current, payload.draft);
    }, "Uploading image...");
  }
  root.addEventListener("click", event => {
    if (!loading && event.target.closest("[data-choose-file]")) root.querySelector("[data-upload]")?.click();
  });
  createPhotoDrag({ root, ...DRAFT_PHOTOS });
  root.addEventListener("dragover", event => {
    const zone = event.target.closest("[data-upload-zone]");
    if (!zone) return;
    event.preventDefault();
    if (!loading) { zone.classList.add("is-dragging"); if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"; }
  });
  root.addEventListener("dragleave", event => {
    const zone = event.target.closest("[data-upload-zone]");
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove("is-dragging");
  });
  root.addEventListener("drop", event => {
    const zone = event.target.closest("[data-upload-zone]");
    if (!zone) return;
    event.preventDefault(); zone.classList.remove("is-dragging");
    if (loading) return;
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    if (files.length !== 1) { error = "Upload one image at a time."; showErrorDialog(error); render(); return; }
    void uploadImage(files[0]);
  });
  async function refresh() {
    if (!hasLoaded || loading || isDirty()) return;
    const requestEpoch = epoch;
    try {
      const payload = await runAuthenticatedRequest(() => fetchListings({ id: null, accessToken: token() }), {
        accessToken: token(),
        onAccessToken(nextToken) {
          if (requestEpoch !== epoch) return;
          refreshedToken = nextToken;
          onAccessToken?.(nextToken);
        },
      });
      if (requestEpoch !== epoch) return;
      capabilities = payload.capabilities || capabilities;
      drafts = (payload.drafts || []).map(saveSnapshot);
      selectedId = selectedId && drafts.some((draft) => draft.id === selectedId) ? selectedId : drafts[0]?.id || null;
      priceError = "";
      render();
    } catch (caught) {
      if (requestEpoch === epoch && caught?.status === 401) {
        onAuthenticationRequired(caught.message);
      }
    }
  }
  const host = {
    selected, render, replace, isDirty, isSubmitted, renderOffer, request, token, epoch: () => epoch,
    isBusy: () => Boolean(loading || confirmation || photoReview || offerReview || errorDialog || resultDialog),
    customizationType: draft => customizationTypes.get(draft.id),
    change(draft, change) { const next = applyDraftChanges(draft, change); drafts[drafts.indexOf(draft)] = next; return next; },
    onToken(next) { refreshedToken = next; onAccessToken?.(next); },
    showError(message, focus) { error = message; showErrorDialog(message, focus); },
    showResult(message, focus, title = "") { resultDialog = { message, focus, title }; render(); },
    showProgress(message) { workingMessage = message; const label = root.querySelector("#listings-working-title"); if (label) label.textContent = message; },
    setColorCheck(draftId, sku, check) { drafts = drafts.map(draft => draft.id === draftId ? { ...draft, colorChecks: { ...draft.colorChecks, [sku]: check || undefined } } : draft); },
    isAmazonConnected: () => Boolean(capabilities.amazonProduction), canConfirm: () => capabilities.amazonConfirm !== false, blockDirty: blockDirtyAction,
    forgetOffers(draft) { offers.delete(draft.id); colorActions.forgetOffers(draft); },
  };
  const colorActions = createColorActions({ root, host });
  const photoDeletion = createPhotoDeletion({ root, host });
  return { get selectedId() { return selectedId; }, isLoaded: () => hasLoaded, setCustomizationType(draftId, value) { customizationTypes.set(draftId, value); renderReady(); }, open: (id = null) => load(id), refresh, reset() { colorActions.reset(); photoDeletion.reset(); resultDialog = null; const pendingPhotos = photoReview; photoReview = null; pendingPhotos?.resolve(false); const pendingOffer = offerReview; offerReview = null; pendingOffer?.resolve(null); offers.clear(); adCampaigns.clear(); customizationTypes.clear(); typeSuggestions.clear(); typeSearches.clear(); typeFields.clear(); chosenSkus.clear(); validationDrafts.clear(); promptEditor = null; epoch += 1; const pendingConfirmation = confirmation; confirmation = null; pendingConfirmation?.resolve(false); drafts = []; selectedId = null; hasLoaded = false; refreshedToken = null; capabilities = { amazon: false, copyGeneration: false, imagePreparation: false }; error = ""; errorDialog = null; priceError = ""; priceInput = null; loading = false; render(); } };
}
