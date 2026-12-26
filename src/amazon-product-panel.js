import { BADGE_HOLDER, DETAIL_LABELS, answerKey, productTypeLabel, productTypeOf } from "./amazon-product-details.js";

// The product facts of a draft: its Amazon product type and the fields that type needs. The
// drafts workspace owns the state; this file only turns it into markup.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const UNITS = { packageLengthInches: " (in)", packageWidthInches: " (in)", packageHeightInches: " (in)", packageWeightOunces: " (oz)" };

function control({ attributes, value, options = [], isClosed = false, maxLength = 200, isNumber = false, listId }) {
  if (isClosed) return `<select ${attributes}><option value="">Choose</option>${options.map((option) => `<option value="${escapeHtml(option.value)}" ${option.value === String(value ?? "") ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select>`;
  return `<input ${attributes} value="${escapeHtml(value)}" ${isNumber ? 'inputmode="decimal"' : `maxlength="${maxLength}"`} ${options.length ? `list="${listId}"` : ""} />${options.length ? `<datalist id="${listId}">${options.map((option) => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join("")}</datalist>` : ""}`;
}
const field = (label, isOptional, content, errorId) => `<label>${escapeHtml(label)}${isOptional ? " (optional)" : ""}${content}<span id="${errorId}" class="production-detail-error" hidden></span></label>`;

function sharedField(key, value, spec) {
  const errorId = `production-detail-error-${key}`;
  return field(`${DETAIL_LABELS[key]}${UNITS[key] || ""}`, !spec.required, control({ ...spec, attributes: `data-production-detail="${key}" aria-describedby="${errorId}"`, value, isNumber: key in UNITS, listId: `production-options-${key}` }), errorId);
}
function amazonField(entry, answers, showOptional) {
  return entry.inputs.map((input, index) => {
    const id = answerKey(entry.attribute, input.path).replaceAll(".", "-");
    const help = entry.help && !index ? `<span class="production-field-help" id="amazon-help-${id}">${escapeHtml(entry.help)}</span>` : "";
    return field(input.label, showOptional && !entry.required, `${control({ ...input, attributes: `data-amazon-attribute="${escapeHtml(entry.attribute)}" data-amazon-path="${escapeHtml(input.path)}" aria-describedby="${help ? `amazon-help-${id} ` : ""}amazon-error-${id}"`, value: answers?.[input.path], isNumber: input.kind !== "text", listId: `amazon-options-${id}` })}${help}`, `amazon-error-${id}`);
  }).join("");
}

function typeMarkup({ type, locked, suggestions, search }) {
  if (locked) return `<p>Product type: <strong>${escapeHtml(productTypeLabel(type))}</strong>. It can't be changed here after the listing is created.</p>`;
  const found = suggestions?.types || [];
  const nameOf = (entry) => entry.label || productTypeLabel(entry.name);
  const others = found.filter((entry) => entry.name !== type);
  const current = found.find((entry) => entry.name === type);
  const status = suggestions?.loading ? "Asking Amazon which types fit these words..."
    : suggestions?.types ? found.length ? `Amazon suggests: ${found.map(nameOf).join(", ")}. Suggestions can be wrong, so check before you choose.` : "Amazon has no suggestion for these words. Try a few other words."
      : "";
  return `<label class="production-sku">Product type<select data-product-type><option value="${escapeHtml(type)}" selected>${escapeHtml(current ? nameOf(current) : productTypeLabel(type))}</option>${others.length ? `<optgroup label="Suggested by Amazon">${others.map((entry) => `<option value="${escapeHtml(entry.name)}">${escapeHtml(nameOf(entry))}</option>`).join("")}</optgroup>` : ""}${type === BADGE_HOLDER || found.some((entry) => entry.name === BADGE_HOLDER) ? "" : `<option value="${BADGE_HOLDER}">${productTypeLabel(BADGE_HOLDER)}</option>`}</select><span>It decides which fields Amazon requires, and is hard to change after the listing is created.</span></label>
    <div class="product-type-search"><label>Find a type by title or words<input data-product-type-search maxlength="200" value="${escapeHtml(search)}" /></label><button type="button" data-action="product-types" ${suggestions?.loading ? "disabled" : ""}>Ask Amazon</button></div>
    ${suggestions?.error ? `<p class="amazon-offer-error" role="alert">${escapeHtml(suggestions.error)}</p>` : `<p role="status">${escapeHtml(status)}</p>`}`;
}

/** `suggestions` and `fields` are { loading, error, types | requirements } as last read from Amazon. */
export function productPanelMarkup({ details, locked, suggestions, fields, search }) {
  const type = productTypeOf(details);
  const isReel = type === BADGE_HOLDER;
  const requirements = fields?.requirements;
  const shared = isReel ? Object.fromEntries(Object.keys(DETAIL_LABELS).filter((key) => key !== "quantity").map((key) => [key, { required: true }])) : requirements?.details || {};
  const extra = requirements?.fields || [];
  const status = fields?.error ? `<p class="amazon-offer-error" role="alert">${escapeHtml(fields.error)}</p><button type="button" data-action="product-fields">Load Amazon's fields again</button>`
    : fields?.loading && !requirements ? '<p role="status">Reading the fields Amazon requires for this type...</p>' : "";
  const unsupported = requirements?.unsupported || [];
  return `<div><h4 id="production-details-title">Amazon production details</h4><p>Confirm the packaged product facts for this listing before validation.</p></div>
    ${typeMarkup({ type, locked, suggestions, search })}
    ${unsupported.length ? `<p class="amazon-offer-error" role="alert">Amazon requires ${escapeHtml(unsupported.map((entry) => `"${entry.label}"`).join(", "))} for this type, and this page can't show ${unsupported.length === 1 ? "that field" : "those fields"}. Finish this product in Seller Central.</p>` : ""}
    <div class="production-details-grid">${Object.keys(DETAIL_LABELS).filter((key) => shared[key]).map((key) => sharedField(key, details[key], shared[key])).join("")}</div>
    ${status}
    ${extra.length ? `<div><h4>${isReel ? "Other fields Amazon lists" : "Amazon also requires"}</h4><p>These names and answers come from Amazon.</p></div><div class="production-details-grid">${extra.map((entry) => amazonField(entry, details.attributes?.[entry.attribute], !isReel)).join("")}</div>` : ""}`;
}
