// The draft's "Ready to sell?" list. The drafts workspace owns the state; this file
// turns it into lines and markup. Nothing here blocks an action.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const formatTime = (value) => new Date(value).toLocaleString("en-US", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
/** Amazon sale dates are calendar dates, so show them without shifting time zones. */
export function formatSaleDate(value) {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const LABELS = { done: "Done", missing: "Missing", unchecked: "Not checked yet" };
const TONES = { done: "good", missing: "draft", unchecked: "neutral" };
// Amazon's rule since July 27, 2026, for everything except media. A person may still save a longer title, with a warning.
export const TITLE_LIMIT = 75;
const SELLER_CENTRAL = "https://sellercentral.amazon.com/inventory";

export const titleLength = (title) => title.trim().length;
export const titleWarning = (title) => {
  const length = titleLength(title);
  return length > TITLE_LIMIT ? `The title is ${length} characters, counting spaces. Amazon's limit is ${TITLE_LIMIT}. Shorten it before you send it to Amazon.` : "";
};
/** Names the variations whose own title is too long. One without its own is covered by the draft's title, and a sent one is changed on Amazon. */
export function variationTitleWarning(colors, sentSkus = new Set()) {
  const long = (colors?.items || []).flatMap((color, index) => (titleLength(color.title || "") > TITLE_LIMIT && !sentSkus.has(color.sku) ? [`${color.name || `Variation ${index + 1}`} (${titleLength(color.title)})`] : []));
  return long.length ? `Title too long: ${long.join(", ")}. Amazon's limit is ${TITLE_LIMIT} characters, counting spaces. Shorten ${long.length === 1 ? "it" : "them"} before you send ${long.length === 1 ? "it" : "them"} to Amazon.` : "";
}
/** Who ticked the customization box, and when. */
export const customizationCheckText = ({ by, at }) => `Marked done${by ? ` by ${by}` : ""} on ${formatTime(at)}.`;

function copyLine(draft) {
  const blankBullets = draft.bullets.filter((bullet) => !bullet.trim()).length;
  const blank = [!draft.title.trim() && "a title", !draft.description.trim() && "a description", blankBullets && plural(blankBullets, "more bullet")].filter(Boolean);
  return { id: "copy", label: "Title, description, and five bullets", status: blank.length ? "missing" : "done", reason: blank.length ? `Add ${blank.join(", ")}.` : "", warning: titleWarning(draft.title), fix: "Go to the text" };
}
function photoLine(draft, serverIssues, tooManyPhotos) {
  const selected = draft.images.filter((image) => image.selected);
  const main = selected.filter((image) => image.main);
  const unapproved = selected.filter((image) => !image.approved).length;
  const reason = !selected.length ? "Select at least one photo."
    : main.length !== 1 ? "Choose one main photo."
      : unapproved ? `${plural(unapproved, "selected photo")} not approved yet.`
        : tooManyPhotos ? "Select no more than nine photos." : serverIssues[0] || "";
  return { id: "photos", label: "Main photo and approved photos", status: reason ? "missing" : "done", reason: reason || `${plural(selected.length, "photo")} selected.`, fix: "Go to the photos" };
}

/**
 * The checklist's lines. `details` is { issues, unknown } for the facts Amazon requires, `validation`
 * the last check of this revision, `offer` the state of the last read from Amazon, and
 * `customizationType` undefined until it is known. `ads` is the state of the last read of the ad campaigns.
 */
export function readyLines({ draft, dirty = false, submitted = false, photoIssues = [], tooManyPhotos = "", colors = null, colorIssues = [], colorWarning = "", details, validation = null, offer = null, ads = null, customizationType }) {
  const before = [
    copyLine(draft),
    { id: "approved", label: "Copy approved", status: draft.copyApproved ? "done" : "missing", reason: draft.copyApproved ? "" : "Read the text, then approve it.", fix: "Go to the approval" },
    photoLine(draft, photoIssues, tooManyPhotos),
    ...(colors ? [{ id: "colors", label: "Variations with their SKUs and photos", status: colorIssues.length ? "missing" : "done", reason: colorIssues.length ? `${colorIssues.slice(0, 3).join(" ")}${colorIssues.length > 3 ? ` And ${colorIssues.length - 3} more.` : ""}` : plural(colors.length, "variation") + ".", warning: colorWarning, fix: "Go to the variations" }] : []),
    { id: "details", label: "Details Amazon requires", status: details.unknown ? "unchecked" : details.issues.length ? "missing" : "done", reason: details.unknown || details.issues.slice(0, 3).join(" ") + (details.issues.length > 3 ? ` And ${details.issues.length - 3} more.` : ""), fix: "Go to the details" },
    { id: "validated", label: "Validate with Amazon passed", ...(submitted && !(colors && colors.some((color) => !color.submitted)) ? { status: "done", reason: colors ? "Every variation was sent to Amazon." : "The listing was sent to Amazon." }
      : dirty ? { status: "unchecked", reason: "Save the draft, then validate it." }
        : validation?.status === "checked" ? { status: "done", reason: `Passed on ${formatTime(validation.createdAt)}.` }
          : validation && validation.status !== "running" ? { status: "missing", reason: "The last check did not pass. The attempt history shows why." }
            : { status: "unchecked", reason: "Validate the saved draft. This creates nothing." }), fix: "Go to Validate" },
  ];

  const after = colors ? groupAfterLines(colors, customizationType) : afterLines({ draft, submitted, offer, customizationType });
  after.splice(after.findIndex((line) => line.id === "sale") + 1, 0, adsLine(colors || [{ submitted, offer }], ads));
  return { before, after };
}

const PAUSED = { campaign: "Paused", adGroup: "Paused (its ad group is paused in this campaign)", product: "Paused (this product is paused in the campaign)" };
/**
 * Whether an ad campaign includes the listing. Variations share one product page, so one advertised variation is enough.
 * A listing can sell without ads, so this line never counts toward being ready.
 */
function adsLine(listings, ads) {
  const line = { id: "ads", label: "Ad campaign on Amazon", isOptional: true, missingLabel: "Not yet", href: "/amazon-ads", keepsLink: true, fix: "Open Amazon Ads" };
  const unchecked = (reason) => ({ ...line, status: "unchecked", reason });
  const onAmazon = listings.filter(({ offer }) => offer?.offer?.asin);
  // Amazon can't advertise a listing it does not have. One that could not be read may still be advertised.
  const unread = listings.filter(({ submitted, offer }) => submitted && !offer?.offer?.asin && offer?.offer?.found !== false);
  if (!onAmazon.length) return unchecked(unread.length && unread[0].offer?.offer ? "Amazon has not given this listing a product number yet." : waitingFor((unread[0] || listings.find(({ submitted }) => submitted) || listings[0] || {})));
  if (!ads || ads.loading) return unchecked("Reading Amazon Ads...");
  if (ads.error) return unchecked(`Amazon Ads could not be read. ${ads.error}`);

  const isIn = ({ offer: { offer } }, { productId }) => productId === offer.asin || productId === offer.sku;
  const campaigns = new Map();
  for (const row of ads.advertised) {
    const names = onAmazon.filter((listing) => isIn(listing, row)).map(({ name }) => name);
    const text = `${row.campaignName}: ${row.pausedBy ? PAUSED[row.pausedBy] : "Running"}`;
    const key = `${row.campaignId} ${text}`;
    if (names.length) campaigns.set(key, { text, names: [...new Set([...(campaigns.get(key)?.names || []), ...names])] });
  }
  const found = [...campaigns.values()];
  if (!found.length) {
    if (unread.length) return unchecked("Not every variation could be read from Amazon. Check again.");
    if (ads.advertised.some(({ productId }) => !productId)) return unchecked("Amazon did not say which products some campaigns include. Look in Amazon Ads.");
    return { ...line, status: "missing", reason: "No running or paused campaign includes this listing." };
  }
  if (listings.length === 1 && !listings[0].name) return { ...line, status: "done", reason: found.length === 1 ? `${found[0].text}.` : "", problems: found.length === 1 ? [] : found.map(({ text }) => text) };
  const advertised = new Set(found.flatMap(({ names }) => names));
  const others = listings.filter(({ name }) => !advertised.has(name) && !unread.some((entry) => entry.name === name)).map(({ name }) => name);
  return { ...line, status: "done", reason: "", problems: [
    ...found.map(({ text, names }) => `${text}. Includes ${names.join(", ")}.`),
    ...(others.length ? [`Not advertised: ${others.join(", ")}.`] : []),
    ...(unread.length ? [`Not checked yet: ${unread.map(({ name }) => name).join(", ")}.`] : []),
  ] };
}

/** Why there is no sale today, or empty. */
function saleProblem(sale) {
  if (!sale) return "Amazon has no sale price.";
  if (sale.state === "scheduled") return `The sale at ${money(sale.priceCents)} starts on ${formatSaleDate(sale.startsAt)}.`;
  if (sale.state === "ended") return `The sale at ${money(sale.priceCents)} ended on ${formatSaleDate(sale.endsAt)}.`;
  return "";
}
const saleText = ({ sale, priceCents }) => `${money(sale.priceCents)}${sale.endsAt ? ` until ${formatSaleDate(sale.endsAt)}` : ", with no end date"}.${priceCents == null ? "" : ` Regular price ${money(priceCents)}.`}`;

const WORST = ["done", "unchecked", "missing"];
/** One line per step for the whole group: done only when every color is, and naming the ones that are not. */
function groupAfterLines(colors, customizationType) {
  const each = colors.map((color) => ({ name: color.name, lines: afterLines({ ...color, customizationType }) }));
  // Without colors there is still a list to show.
  const template = each[0]?.lines || afterLines({ draft: { images: [], customizationCheck: null }, customizationType });
  return template.map((line, index) => {
    const own = each.map(({ name, lines }) => ({ name, ...lines[index] }));
    const status = own.reduce((worst, entry) => (WORST.indexOf(entry.status) > WORST.indexOf(worst) ? entry.status : worst), own.length ? "done" : "unchecked");
    const open = own.filter((entry) => entry.status === status && status !== "done");
    const isSame = open.length === own.length && new Set(open.map((entry) => entry.reason)).size <= 1 && !open.some((entry) => entry.problems?.length);
    const reason = status === "done" ? line.reason.startsWith("Not needed") ? line.reason : "Every variation." : isSame ? open[0]?.reason || line.reason : "";
    if (line.id === "sale" && own.length && status !== "unchecked") {
      // The sale is set on each variation's own page, so the link opens the first one without a sale.
      const shown = status === "done" ? own : open;
      const isShared = shown.length === own.length && new Set(shown.map((entry) => entry.reason)).size === 1;
      return { ...line, status, reason: isShared ? `Every variation: ${shown[0].reason}` : "", problems: isShared ? [] : shown.map((entry) => `${entry.name}: ${entry.reason}`), route: open[0]?.route, fix: open.length ? `Open the Amazon listing of ${open[0].name}` : "" };
    }
    const isRow = ["customization", "problems", "buyable"].includes(line.id);
    return { ...line, status, reason, tick: false, route: null, href: "", problems: status === "done" || isSame ? [] : open.map((entry) => `${entry.name}: ${entry.problems?.length ? entry.problems.join(" ") : entry.reason}`), fix: status === "missing" ? isRow ? "Go to the variations on Amazon" : line.fix || open[0]?.fix : "" };
  });
}

/** Why a listing's state on Amazon is not known. */
function waitingFor({ submitted = false, offer = null }) {
  if (!submitted) return "Create the listing first.";
  if (offer?.loading) return "Reading the listing from Amazon...";
  if (offer?.error) return "Amazon could not be read. Check again.";
  return offer?.offer ? "Amazon is still creating this listing." : "Check Amazon again.";
}

/** What is left after the listing was created, for one listing. */
function afterLines({ draft, submitted = false, offer = null, customizationType }) {
  const live = offer?.offer?.found ? offer.offer : null;
  const waiting = waitingFor({ submitted, offer });
  // `problem` is what is still wrong according to Amazon, or empty.
  const fromAmazon = (line, problem, done) => ({ ...line, ...(live ? { status: problem ? "missing" : "done", reason: problem || done } : { status: "unchecked", reason: waiting, fix: "" }) });
  const photos = live?.photos;
  const selected = draft.images.filter((image) => image.selected).length;
  const check = draft.customizationCheck;
  // Seller Central takes the customization only once the listing is offered for sale.
  const canCustomize = submitted && !live?.missing.length;
  const isSending = ["sending", "accepted"].includes(live?.change?.status);
  const stockProblem = !live ? "" : live.missing.length ? "Offer 1 unit for sale first."
    : live.step === "raise" ? isSending ? "Sent. Amazon does not show it yet." : live.needsCustomization && !check ? "Amazon has only the first unit. Raise the quantity after the customization is done." : `Raise the quantity to ${live.sendQuantity.toLocaleString("en-US")}.`
      : live.quantity === 0 ? "Amazon has 0. Change it with Edit listing on the listing's page." : isSending && live.quantity === 1 ? "Sent. Amazon does not show it yet." : "";
  const after = [
    fromAmazon({ id: "offer", label: "Offered for sale on Amazon", fix: "Go to Offer for sale" }, live?.missing.length ? `Amazon has no ${live.missing.join(" or ")} yet.` : "", "Amazon has a price and a quantity."),
    fromAmazon({ id: "live-photos", label: "Photos showing on Amazon", fix: "Go to photos on Amazon" },
      !photos?.mainShown ? "Amazon doesn't show the main photo yet. This can take an hour." : photos.count < selected ? `Amazon has ${photos.count} of the ${selected} photos selected here.` : "", `Amazon shows the main photo and has ${plural(photos?.count || 0, "photo")}.`),
    customizationType === "none" ? { id: "customization", label: "Customization done in Seller Central", status: "done", reason: "Not needed. This product is set to No customization." }
      : { id: "customization", label: "Customization done in Seller Central", tick: true, canTick: canCustomize || (submitted && Boolean(check)), status: check ? "done" : canCustomize ? "missing" : "unchecked", reason: check ? customizationCheckText(check) : canCustomize ? "Set it up in Seller Central, then tick this box. The app can't check it." : submitted ? "Offer 1 unit for sale first. Seller Central takes the customization only after that." : waiting, href: canCustomize ? SELLER_CENTRAL : "", fix: "Open Seller Central" },
    fromAmazon({ id: "stock", label: "Full quantity on Amazon", missingLabel: "Not yet", fix: live?.missing.length ? "" : "Go to the quantity" }, stockProblem, `Amazon has ${plural(live?.quantity ?? 0, "unit")}.`),
    // Every sale ends, so this line never counts toward being ready.
    fromAmazon({ id: "sale", label: "On sale on Amazon", isOptional: true, route: live?.sku, missingLabel: "Not yet", fix: "Open the Amazon listing" }, live ? saleProblem(live.sale) : "", live?.sale ? saleText(live) : ""),
    fromAmazon({ id: "problems", label: "No problems reported by Amazon", route: live?.sku, missingLabel: "To fix", problems: live?.problems || [], fix: "Open the Amazon listing" }, live?.problems.length ? "Amazon says:" : "", "Amazon reports none."),
    fromAmazon({ id: "buyable", label: "Customers can buy it", route: live?.sku, missingLabel: "Not yet", fix: "Open the Amazon listing" }, live && !live.buyable ? "Amazon says it is not for sale yet. This can take an hour after the price is sent." : "", "Amazon says it is for sale."),
  ];
  return after;
}

function lineMarkup(line) {
  const open = line.status !== "done" || line.warning || line.keepsLink;
  const link = !open || !line.fix ? ""
    : line.route ? `<a href="/listings/${encodeURIComponent(`amazon:${line.route}`)}" data-route="${escapeHtml(`amazon:${line.route}`)}">${escapeHtml(line.fix)}</a>`
      : line.href ? `<a href="${line.href}" target="_blank" rel="noopener">${line.fix}</a>`
        : line.tick ? "" : `<button type="button" class="catalog-link-button" data-action="ready-go-${line.id}" data-ready-go="${line.id}">${line.fix}</button>`;
  const label = escapeHtml(line.label);
  return `<li class="ready-line" data-ready-line="${line.id}"><span class="catalog-pill is-${line.isOptional && line.status === "missing" ? "neutral" : TONES[line.status]}">${line.status === "missing" && line.missingLabel || LABELS[line.status]}</span><div>
    ${line.tick ? `<label class="ready-tick"><input type="checkbox" data-action="customization-check" ${line.status === "done" ? "checked" : ""} ${line.canTick ? "" : "disabled"} /> <strong>${label}</strong></label>` : `<strong>${label}</strong>`}
    ${line.reason ? `<p>${escapeHtml(line.reason)}</p>` : ""}${line.problems?.length ? `<ul>${line.problems.map((problem) => `<li>${escapeHtml(problem)}</li>`).join("")}</ul>` : ""}${line.warning ? `<p class="ready-warning">${escapeHtml(line.warning)}</p>` : ""}${link}</div></li>`;
}

export function readyChecklistMarkup(state) {
  const { before, after } = readyLines(state);
  const lines = [...before, ...after].filter((line) => !line.isOptional);
  const done = lines.filter((line) => line.status === "done").length;
  const { submitted } = state;
  const states = state.colors ? state.colors.filter((color) => color.submitted).map((color) => color.offer) : [state.offer];
  // The group was read when its last color was.
  const offer = states.find((entry) => entry?.loading) || states.find((entry) => entry?.error) || states.at(-1);
  const checkedAt = offer?.offer?.checkedAt;
  return `<header><h3 id="ready-title">Ready to sell?</h3><span class="catalog-pill is-${done === lines.length ? "good" : "neutral"}">${done} of ${lines.length} done</span></header>
    <div class="ready-groups"><section aria-labelledby="ready-before"><h4 id="ready-before">Before you create the listing</h4><ul>${before.map(lineMarkup).join("")}</ul></section>
    <section aria-labelledby="ready-after"><h4 id="ready-after">After it is created</h4>${submitted ? `<p class="ready-checked">${offer?.loading ? "Reading the listing from Amazon..." : offer?.error ? `<span class="amazon-offer-error">${escapeHtml(offer.error)}</span>` : checkedAt ? `Last checked with Amazon on ${formatTime(checkedAt)}.` : ""} <button type="button" class="catalog-link-button" data-action="ready-check" ${offer?.loading ? "disabled" : ""}>Check Amazon again</button></p>` : ""}<ul>${after.map(lineMarkup).join("")}</ul></section></div>`;
}
