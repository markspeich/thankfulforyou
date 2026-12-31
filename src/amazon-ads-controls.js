// Pausing, restarting, budget, and bid changes on the Amazon Ads pages: the buttons, the
// review before anything is sent, the daily limit, and the change log.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const formatTime = (value) => new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const STATUS = {
  ready: ["Waiting for Confirm", "draft"], sending: ["Sending", "draft"], accepted: ["Sent, not showing yet", "draft"], applied: ["On Amazon", "good"],
  failed: ["Not changed", "bad"], unknown: ["Result unknown", "bad"], discarded: ["Discarded", "neutral"],
};
const LABELS = {
  state: "Status", target_state: "Status", group_state: "Ad group status", product_state: "Product status", placement: "Placement bids", bid_strategy: "Bidding strategy", name: "Name", dates: "Dates", new_target: "New keyword",
  budget: "Daily budget", limit: "Total daily limit", max_bid: "Highest bid", max_budget: "Highest campaign budget", max_increase: "Largest increase", sending: "Sending changes", target_acos: "ACOS target", negative: "Negative keyword", new_campaign: "New campaign", bid: "Bid", default_bid: "Default bid",
};
const LIMIT_FIELDS = ["limit", "max_bid", "max_budget", "max_increase", "sending", "target_acos"];
const LIMIT_INPUTS = [
  { name: "limitCents", label: "All running campaigns together, in dollars a day", least: 100, most: 100_000_000, isRequired: true },
  { name: "maxBidCents", label: "Highest bid, in dollars for one click", least: 2, most: 100_000 },
  { name: "maxBudgetCents", label: "Highest budget for one campaign, in dollars a day", least: 100, most: 100_000_000 },
  { name: "maxIncreasePercent", label: "Largest increase at one time, in percent of the bid or budget", least: 1, most: 1000, isPercent: true },
];
// The server sends at most this many in one request.
const SENT_AT_ONCE = 10;
const isBid = (field) => ["bid", "default_bid"].includes(field);
// A keyword without its own bid uses its ad group's default bid.
const STRATEGIES = { SALES_DOWN_ONLY: "Dynamic bids, down only", SALES_UP_AND_DOWN: "Dynamic bids, up and down", MANUAL: "Fixed bids" };
const SHORT_STRATEGIES = { SALES_DOWN_ONLY: "Down only", SALES_UP_AND_DOWN: "Up and down", MANUAL: "Fixed bids" };
const PLACEMENTS = { TOP_OF_SEARCH: "Top of search", REST_OF_SEARCH: "Rest of search", PRODUCT_PAGE: "Product pages" };
const MATCHES = { BROAD: "Broad match", PHRASE: "Phrase match", EXACT: "Exact match" };
const TARGETS = { ...MATCHES, PRODUCT: "Product", SIMILAR: "Similar products" };
// What Amazon aims at by itself in an automatic campaign, and what each group means.
const AUTOMATIC = {
  CLOSE_MATCH: ["Close match", "Searches close to the product"], LOOSE_MATCH: ["Loose match", "Searches loosely related to it"],
  SUBSTITUTES: ["Substitutes", "Pages of similar products"], COMPLEMENTS: ["Complements", "Pages of products that go with it"],
};
const isNewCampaign = ({ field }) => field === "new_campaign";
// Amazon has the campaign, but not everything that belongs in it.
const isIncomplete = (change) => isNewCampaign(change) && change.status === "failed" && !change.campaignId.startsWith("new:");
const count = (number, noun) => `${number} ${noun}${number === 1 ? "" : "s"}`;
const isState = (field) => ["state", "target_state", "group_state", "product_state"].includes(field);
// Kept with the campaign on Amazon, like its budget.
const isBidding = (field) => ["placement", "bid_strategy"].includes(field);
// Has no keyword or product to name.
const isUnnamed = (field) => ["default_bid", "group_state", "bid_strategy", "name", "dates"].includes(field);
const formatDay = (day) => new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
/** Dates as a change holds them: "2026-01-05/2026-02-10", with nothing after the slash without an end. */
const datesOf = ({ startDate, endDate }) => `${startDate || ""}/${endDate || ""}`;
function showDates(value) {
  const [start, end] = value.split("/");
  return `${start ? formatDay(start) : "Unknown start"}${end ? ` to ${formatDay(end)}` : ", no end date"}`;
}
const pacificToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const isProduct = ({ matchType }) => ["PRODUCT", "SIMILAR"].includes(matchType);
/** The kind of change, in a word or two. */
const labelOf = (change) => (["negative", "new_target"].includes(change.field) && isProduct(readNegative(change)) ? (change.field === "negative" ? "Negative product" : "New product target") : LABELS[change.field]);
function showValue(field, value) {
  if (field === "new_campaign") return value === "CREATED" ? "Created, paused" : "";
  if (field === "negative") return value === "ADDED" ? "Blocked" : "Not blocked";
  if (field === "name") return value;
  if (field === "dates") return showDates(value);
  if (field === "sending") return value === "ON" ? "Allowed" : "Stopped";
  if (field === "bid_strategy") return SHORT_STRATEGIES[value] || "Unknown";
  if (field === "placement") return value ? `${value}% higher` : "No change";
  if (field === "target_acos" && value === null) return "No target";
  if (LIMIT_FIELDS.includes(field) && value === null) return "No limit";
  if (["max_increase", "target_acos"].includes(field)) return `${value}%`;
  if (value === "NONE") return "Not there";
  return isState(field) ? (value === "ENABLED" ? "Running" : "Paused") : value === null ? "Default bid" : money(value);
}

/** A negative keyword's place, type, and words, from its id. */
export function readNegative({ campaignId, itemId }) {
  const [place, matchType, keyword] = itemId.split("|");
  return { adGroupId: place === campaignId ? null : place, matchType, keyword };
}
/** A change in one line, such as "Bid, nurse gifts: $0.88 to $0.80". */
export function describeChange(change) {
  const { field, item, before, after } = change;
  const label = `${labelOf(change)}${item && !isUnnamed(field) ? `, ${item}` : ""}`;
  if (["new_campaign", "new_target", "negative"].includes(field)) return `${label}: ${showValue(field, after).toLowerCase()}`;
  return `${label}: ${showValue(field, before)} to ${showValue(field, after)}`;
}
/** Whether a negative keyword or product blocks a search. For ads on product pages Amazon reports the product's ASIN as the search. Amazon also counts plurals, which is only roughly the same here. */
export function isBlocked(term, { matchType, keyword }) {
  const words = (text) => ` ${text.toLowerCase().split(/\s+/).filter(Boolean).map((word) => word.replace(/s$/, "")).join(" ")} `;
  return ["EXACT", "PRODUCT"].includes(matchType) ? words(term) === words(keyword) : words(term).includes(words(keyword));
}

/** Whole cents from what was typed, or null when it is not an amount. */
export function centsFrom(text) {
  const match = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  return match ? Number(match[1].replace(/,/g, "")) * 100 + Number((match[2] || "").padEnd(2, "0")) : null;
}

/** `run` shows the working and error dialogs and resolves to the answer, or null after a failure. */
export function createAmazonAdsControls({ root, view, run, reload, render, showError, results = () => null, suggestion = () => null, onTake = () => {} }) {
  let controls = null;
  let failure = "";
  let message = "";

  /** Moves the keyboard to a part of the page. The waiting list and the log are only on Ad changes, so elsewhere it goes to the notice about waiting changes or the page's name. */
  const focusOn = (selector) => (view.querySelector(selector) || view.querySelector("[data-ads-notice] a") || view.querySelector("h1"))?.focus({ preventScroll: true });
  const find = (id) => controls?.campaigns.find((campaign) => campaign.id === id);
  // One that has ended says so instead, also when it was paused before.
  const isPaused = (id) => { const campaign = find(id); return Boolean(campaign) && !campaign.ended && campaign.state !== "ENABLED"; };
  const findTarget = (id) => controls?.bids?.targets?.find((target) => target.id === id);
  const findProduct = (id) => (Array.isArray(controls?.products) ? controls.products.find((product) => product.id === id) : undefined);
  /** A keyword or product that was added here, while Amazon still lists it. */
  function findAdded({ campaignId, itemId }) {
    const { adGroupId, matchType, keyword } = readNegative({ campaignId, itemId });
    return controls?.bids?.targets?.find((target) => target.adGroupId === adGroupId && target.kind === TARGETS[matchType] && target.name.trim().replace(/\s+/g, " ").toLowerCase() === keyword);
  }
  const findGroup = (id) => controls?.bids?.adGroups?.find((group) => group.id === id);
  // What Amazon has now, or undefined when it does not list the item any more.
  function currentValue({ field, campaignId, itemId }) {
    // A new campaign is paused instead of taken back.
    if (["new_campaign", "new_target"].includes(field)) return undefined;
    if (field === "group_state") return findGroup(itemId)?.state;
    if (field === "product_state") return findProduct(itemId)?.state;
    if (field === "bid") return findTarget(itemId)?.bidCents;
    if (field === "default_bid") return findGroup(itemId)?.bidCents;
    if (field === "target_state") return findTarget(itemId)?.state;
    if (field === "negative") return Array.isArray(controls?.negatives) ? (controls.negatives.some((entry) => entry.campaignId === campaignId && entry.id === itemId) ? "ADDED" : "REMOVED") : undefined;
    const campaign = find(campaignId);
    if (campaign && field === "dates") return datesOf(campaign);
    if (campaign && field === "name") return campaign.ended ? undefined : campaign.name;
    if (campaign && isBidding(field)) return campaign.ended ? undefined : field === "bid_strategy" ? campaign.bidStrategy : campaign.placementAdjustments.find(({ placement }) => placement === itemId)?.percent ?? 0;
    return campaign && !campaign.ended ? (field === "state" ? campaign.state : campaign.budgetCents) : undefined;
  }
  const take = (result) => { if (result?.controls) { controls = result.controls; failure = ""; onTake(controls.canConfirm ? waiting().length : 0); } };

  // Dialogs use the app's shared look and return focus to the button that opened them.
  function openDialog(title, content, submitLabel, returnFocus, onSubmit) {
    root.querySelector(".ads-dialog")?.remove();
    root.insertAdjacentHTML("beforeend", `<dialog class="listings-error-dialog listings-confirm-dialog amazon-edit-dialog ads-dialog" aria-labelledby="ads-dialog-title"><form class="listings-error-dialog-card" method="dialog" novalidate><header><h2 id="ads-dialog-title">${escapeHtml(title)}</h2><button type="button" class="listings-error-dialog-close" data-dialog-cancel aria-label="Close">&#215;</button></header>${content}
      <div class="listings-error-dialog-actions"><button type="button" class="catalog-button" data-dialog-cancel>Not now</button><button type="submit" class="catalog-button is-primary">${submitLabel}</button></div></form></dialog>`);
    const dialog = root.querySelector(".ads-dialog");
    const close = ({ focus = true } = {}) => { dialog.close(); dialog.remove(); if (focus) focusOn(returnFocus); };
    dialog.querySelectorAll("[data-dialog-cancel]").forEach((button) => button.addEventListener("click", () => close()));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
    dialog.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); if (!dialog.querySelector('[type="submit"]').disabled) void onSubmit(dialog, close); });
    dialog.showModal();
    return dialog;
  }
  function openAmount({ title, text, label, cents, start = cents, minimum = 100, submitLabel, focus, onAmount }) {
    const dialog = openDialog(title, `<p>${text}</p><div class="amazon-edit-field"><label for="ads-amount">${label}</label><input id="ads-amount" inputmode="decimal" autocomplete="off" value="${(start / 100).toFixed(2)}" aria-describedby="ads-amount-error" /><p class="catalog-error" id="ads-amount-error" role="alert" hidden></p></div>`, submitLabel, focus, async (_, close) => {
      const input = dialog.querySelector("input");
      const amount = centsFrom(input.value);
      const problem = amount === null || amount < minimum ? `Enter an amount of at least ${money(minimum)}.` : amount === cents ? "That is already the amount." : "";
      if (problem) { const node = dialog.querySelector("#ads-amount-error"); node.textContent = problem; node.hidden = false; input.focus(); return; }
      close({ focus: false });
      await onAmount(amount);
    });
    dialog.querySelector("input").select();
  }

  async function prepare({ campaignId, itemId, field, value, focus }) {
    message = "";
    const result = await run({ title: "Checking Change", description: "Reading the current value from Amazon. Nothing is sent until the change is confirmed.", progressLabel: "Checking...", failure: "Unable to prepare the change.", focus }, { action: "prepareChange", campaignId, ...(itemId ? { itemId } : {}), field, value });
    if (!result) return;
    take(result);
    if (!controls.canConfirm) message = "The change is saved for review. Nothing was sent to Amazon.";
    render();
    if (controls.canConfirm) openReview(result.changeId, focus);
  }

  /** What a change does, for its review. */
  function effectOf({ field, before, after, itemId, totalBefore, totalAfter }) {
    if (field === "negative") return after === "ADDED" ? "Your ads stop showing for these searches. Amazon can take up to 3 days." : "Your ads can show for these searches again. Amazon deletes the negative keyword, and you can add it back here.";
    if (field === "new_target") return "Your ads can show for this right away, while the campaign and ad group run. You can pause it here.";
    if (field === "group_state") return after === "PAUSED" ? "Every ad in this ad group stops. The keywords, bids, and results stay, and you can restart it here." : "The ads in this ad group can spend money again right away.";
    if (field === "product_state") return after === "PAUSED" ? "This product's ad stops in this ad group. You can restart it here." : "This product's ad can spend money again right away.";
    if (field === "target_state" && after === "PAUSED") return "The bid and results stay, and you can restart it here.";
    if (field === "name") return "Only the name changes. Bids, budgets, and results stay as they are.";
    if (field === "dates") return `Ads run from the start date through the end of the last day, in Pacific time.${after.endsWith("/") && !before.endsWith("/") ? " Amazon can't remove an end date, so it will show December 31, 2099 instead." : ""}${totalAfter > totalBefore ? " The campaign had ended, so its ads can spend money again right away." : ""}`;
    if (field === "placement") return "This raises every bid in the campaign for this placement. It comes on top of the highest bid you allow.";
    if (field === "bid_strategy") return after === "SALES_UP_AND_DOWN" ? "Amazon can raise bids by up to 100% when a sale looks likely, also above the highest bid you allow." : after === "MANUAL" ? "Amazon uses your exact bids, also when a sale looks unlikely." : "Amazon lowers bids when a sale looks unlikely.";
    return itemId ? "This changes real ad spending right away." : "This changes real ad spending right away. Amazon averages budgets over the month, so a single day can cost more.";
  }

  /** `opener` gets the keyboard back when the change is not in a list on this page. */
  function openReview(id, opener = "") {
    const change = controls.changes.find((entry) => entry.id === id);
    if (!change || change.problem || change.moved) return;
    if (isNewCampaign(change)) { openNewCampaign(change); return; }
    const inList = `[data-change="${id}"]`;
    const focus = opener && !view.querySelector(inList) ? opener : inList;
    const forItem = Boolean(change.itemId);
    const dialog = openDialog("Send this change to Amazon?", `${facts(change)}${reasonOf(change)}
      <p>${effectOf(change)}</p>
      ${change.isLarge ? `<label class="amazon-review-check"><input type="checkbox" data-large-change /> This is more than double the ${isBid(change.field) ? "bid" : change.field === "placement" ? "bids there now" : "budget"}. The amount is right.</label>` : ""}`, "Confirm and send", focus, async (_, close) => {
      const largeChange = Boolean(tick?.checked);
      close({ focus: false });
      const result = await run({ title: "Sending Change", description: "Reading the current value once more, then sending only this change.", progressLabel: "Sending to Amazon...", failure: "Unable to send the change.", focus: "[data-ads-log]", onFailure: () => reload() }, { action: "confirmChange", id, confirmed: true, largeChange });
      if (!result) return;
      take(result);
      const status = controls.changes.find((entry) => entry.id === id)?.status || result.status;
      message = status === "applied" ? `Amazon now shows ${forItem && !["name", "dates"].includes(change.field) ? change.item : change.campaign} with the new ${isState(change.field) || ["negative", "new_target"].includes(change.field) ? "status" : { name: "name", dates: "dates" }[change.field] || "value"}.` : status === "accepted" ? "Amazon accepted the change but does not show it yet. Reload the page in a few minutes to check." : "";
      render();
      if (["failed", "unknown"].includes(status)) showError(new Error(`${status === "unknown" ? "It is not clear whether Amazon got this change. The app checks before anything is sent again." : ""} ${result.message || ""}`.trim()), "Unable to send the change.");
      else if (!result.controls) await reload();
    });
    const tick = needTick(dialog);
  }
  /** The whole campaign, as it will be made on Amazon. */
  function planFacts({ plan }) {
    const list = (caption, heads, rows) => `<table class="ads-facts ads-plan-list"><caption>${escapeHtml(caption)}</caption><thead><tr>${heads.map((head) => `<th scope="col">${head}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    const bidOf = ({ defaultBidCents }, { bidCents }) => (bidCents === null ? `${money(defaultBidCents)} (default bid)` : money(bidCents));
    const placements = plan.placementAdjustments.filter(({ percent }) => percent);
    return `${factTable("New campaign", [
      ["Campaign", plan.name], ["Daily budget", money(plan.budgetCents), true], ["Starts", "Paused"], ...(plan.isAutomatic ? [["Targeting", "Automatic. Amazon picks the searches and products."]] : []), ["Bidding", STRATEGIES[plan.bidStrategy]],
      ...placements.map(({ placement, percent }) => [`Bids for ${PLACEMENTS[placement].toLowerCase()}`, `Up to ${percent}% higher`]),
    ])}${plan.adGroups.map((group) => `<section class="ads-plan-group"><h3>Ad group: ${escapeHtml(group.name)}</h3>
      ${list(count(group.products.length, "product"), ["Product", "SKU"], group.products.map(({ title, sku }) => [title, sku]))}
      ${plan.isAutomatic
        ? list("Automatic targeting", ["Group", "Shows the ad for", "Bid"], group.automaticGroups.map((entry) => [...AUTOMATIC[entry.group], entry.state === "PAUSED" ? "Off" : bidOf(group, entry)]))
        : list(count(group.keywords.length, "keyword"), ["Keyword", "Type", "Bid"], group.keywords.map((entry) => [entry.keyword, MATCHES[entry.matchType], bidOf(group, entry)]))}
      ${group.negatives.length ? list(count(group.negatives.length, "negative keyword"), ["Blocked search", "Type"], group.negatives.map(({ keyword, matchType }) => [keyword, MATCHES[matchType]])) : ""}</section>`).join("")}`;
  }
  /** The review of a new campaign, or of the rest of one that is not complete. */
  function openNewCampaign(change) {
    const isRest = change.status === "failed";
    const { id, campaign } = change;
    openDialog(isRest ? "Finish this campaign on Amazon?" : "Create this campaign on Amazon?", `${isRest && change.message ? `<p class="catalog-error">${escapeHtml(change.message)}</p>` : ""}${planFacts(change)}${reasonOf(change)}
      <p>${isRest ? "The app sends only what Amazon does not have yet. " : ""}The campaign is paused, so it spends nothing until you restart it.</p>`, isRest ? "Confirm and finish" : "Confirm and create", `[data-change="${id}"]`, async (_, close) => {
      close({ focus: false });
      const result = await run({ title: isRest ? "Finishing Campaign" : "Creating Campaign", description: "Sending the campaign and everything in it to Amazon. Keep this page open.", progressLabel: "Sending to Amazon...", failure: "Unable to create the campaign.", focus: "[data-ads-log]", onFailure: () => reload() }, { action: isRest ? "finishCampaign" : "confirmChange", id, confirmed: true });
      if (!result) return;
      take(result);
      message = result.status === "applied" ? `${campaign} is on Amazon, paused. Press Restart beside it when you want it to run.` : "";
      render();
      if (result.status !== "applied") showError(new Error(`${result.message || ""}${result.status === "unknown" ? " The app checks Amazon before anything is sent again." : ""}`.trim()), "The campaign is not complete.");
      // Reads the new campaign back.
      else await reload();
    });
  }
  /** Keeps the dialog from sending until its box is ticked, when it has one. */
  function needTick(dialog) {
    const tick = dialog.querySelector("[data-large-change]");
    if (tick) {
      const send = dialog.querySelector('[type="submit"]');
      send.disabled = true;
      tick.addEventListener("change", () => { send.disabled = !tick.checked; });
    }
    return tick;
  }

  const reasonOf = ({ reason, preparedBy }) => (reason ? `<p class="ads-reason"><strong>${escapeHtml(preparedBy || "Reason")}:</strong> ${escapeHtml(reason)}</p>` : "");
  const factTable = (caption, rows) => `<table class="ads-facts"><caption>${caption}</caption><tbody>${rows.map(([label, value, isNew]) => `<tr><th scope="row">${label}</th><td>${isNew ? `<strong>${escapeHtml(value)}</strong>` : escapeHtml(value)}</td></tr>`).join("")}</tbody></table>`;
  /** The keyword or other target, and the ad group, that a change is about, while Amazon still lists them. */
  function aboutOf({ field, campaignId, itemId, item }) {
    if (field === "negative") {
      const { adGroupId, ...words } = readNegative({ campaignId, itemId });
      return { target: { name: isProduct(words) ? words.keyword.toUpperCase() : words.keyword, kind: item.slice(item.lastIndexOf(", ") + 2) }, group: adGroupId ? findGroup(adGroupId) : { name: "Whole campaign" } };
    }
    if (field === "new_target") {
      const { adGroupId, matchType, keyword } = readNegative({ campaignId, itemId });
      return { target: { name: isProduct({ matchType }) ? keyword.toUpperCase() : keyword, kind: TARGETS[matchType] }, group: findGroup(adGroupId) };
    }
    if (field === "product_state") return { target: { name: item, kind: "Advertised product" }, group: findGroup(findProduct(itemId)?.adGroupId) };
    if (isBidding(field)) return { target: field === "placement" ? { name: item, kind: "Placement" } : null, group: null };
    const target = ["bid", "target_state"].includes(field) ? findTarget(itemId) : null;
    return { target, group: findGroup(target ? target.adGroupId : itemId) };
  }
  const isKeyword = (target) => !target || (target.kind?.startsWith("Negative") && target.kind !== "Negative product") || ["Broad match", "Phrase match", "Exact match"].includes(target.kind);
  const showBid = (change, value) => (value === null ? `${money(change.defaultCents ?? aboutOf(change).group?.bidCents)} (default bid)` : showValue(change.field, value));
  /** Results as [short label, value, full label]. */
  const metrics = (month) => [
    ["Spend", money(month.spendCents)], ["Sales", money(month.salesCents), "Ad sales"], ["Orders", month.orders.toLocaleString("en-US")],
    ["ACOS", month.salesCents ? `${((month.spendCents / month.salesCents) * 100).toFixed(1)}%` : "No sales"], ["ROAS", month.spendCents ? (month.salesCents / month.spendCents).toFixed(2) : "No spend"],
    ["Clicks", month.clicks.toLocaleString("en-US")], ["CPC", month.clicks ? money(month.spendCents / month.clicks) : "No clicks", "Cost per click"],
    ["CTR", month.impressions ? `${((month.clicks / month.impressions) * 100).toFixed(2)}%` : "No views", "Click-through rate"], ["Views", month.impressions.toLocaleString("en-US")],
  ];
  /** One change and the last 30 days of what it is about, one fact per row. */
  function facts(change) {
    const { field, before, after, itemId } = change;
    const { target, group } = aboutOf(change);
    const noun = isKeyword(target) ? "Keyword" : field === "product_state" ? "Product" : field === "placement" ? "Placement" : "Target";
    const hasKind = target?.kind && !["product_state", "placement"].includes(field);
    const what = { bid: "bid", new_target: "bid", default_bid: "default bid", budget: "daily budget", placement: "bids", bid_strategy: "bidding strategy", name: "name", dates: "dates" }[field] || "status";
    const month = results(change);
    return `<div class="ads-fact-tables">${factTable("Change", [
      ["Campaign", change.campaign],
      ...(group ? [["Ad group", group.name]] : []),
      ...(target ? [[noun, target.name], ...(hasKind ? [[`${noun} type`, target.kind]] : [])] : itemId && !isUnnamed(field) ? [["Keyword", change.item]] : []),
      ...(change.usedBy === undefined ? [] : [["Keywords using it", String(change.usedBy)]]),
      [`Current ${what}`, showBid(change, before)], [`New ${what}`, showBid(change, after), true],
      ...((itemId && field !== "dates") || change.totalAfter === undefined ? [] : [["All budgets now", `${money(change.totalBefore)} a day`], ["All budgets after", `${money(change.totalAfter)} a day`], ["Your limit", `${money(controls.limitCents)} a day`]]),
    ])}${month ? factTable(field === "negative" ? "Searches with these words, last 30 days" : "Last 30 days", metrics(month).map(([label, value, full]) => [full || label, value])) : ""}</div>`;
  }

  const planSummary = ({ adGroups, isAutomatic }) => {
    const total = (list) => adGroups.reduce((sum, group) => sum + group[list].length, 0);
    return [count(adGroups.length, "ad group"), count(total("products"), "product"), isAutomatic ? "automatic targeting" : count(total("keywords"), "keyword"), ...(total("negatives") ? [count(total("negatives"), "negative keyword")] : [])].join(", ");
  };
  const canSend = (change) => controls.canConfirm && !controls.limits?.isStopped && !change.moved && !change.problem;
  /** What can't be sent comes first, then what needs a closer look, then the rest by campaign. */
  const waiting = () => {
    const rank = (change) => (change.problem || change.moved ? 0 : change.isLarge ? 1 : 2);
    return (controls?.changes || []).filter((change) => change.status === "ready").sort((first, second) => rank(first) - rank(second) || first.campaign.localeCompare(second.campaign));
  };
  const METRIC_HEADS = metrics({ spendCents: 0, salesCents: 0, orders: 0, clicks: 0, impressions: 0 }).map(([label, , full]) => [label, full]);
  /** One waiting change as a row of the table, with its reason in full below it. */
  function waitingRows(change) {
    const { id, field, itemId, preparedBy, createdAt, reason } = change;
    const { target, group } = aboutOf(change);
    const month = results(change);
    const cell = (name, value, { note = "", strong = false, isNum = false } = {}) => `<td role="cell" data-label="${name}"${isNum ? ' class="is-num"' : ""}>${value || note ? `<span>${strong ? `<strong>${escapeHtml(value)}</strong>` : escapeHtml(value)}${note ? `<span class="catalog-sku">${escapeHtml(note)}</span>` : ""}</span>` : ""}</td>`;
    const about = field === "default_bid" ? "Default bid" : isUnnamed(field) ? "" : target?.name || (itemId ? change.item : "");
    // Too long for the narrow number columns, so these wrap.
    const isText = ["name", "dates"].includes(field);
    const named = escapeHtml([change.campaign, about || labelOf(change)].filter(Boolean).join(", "));
    const [before, after] = isNewCampaign(change) ? [[""], [money(change.plan.budgetCents), "a day, paused"]] : [change.before, change.after].map((value) => (value === null ? [money(change.defaultCents ?? group?.bidCents), "Default bid"] : [showValue(field, value)]));
    const problem = change.moved ? "This changed on Amazon since then. Discard this and make the change again." : change.problem;
    return `<tr role="row" class="has-note"><th scope="row" role="rowheader">${escapeHtml(change.campaign)}</th>${cell("Ad group", group?.name || "")}${cell("Keyword", about, { note: target?.kind || (change.usedBy === undefined ? "" : `Used by ${change.usedBy}`) })}${cell("Change", field === "default_bid" ? "Bid" : labelOf(change))}
      ${cell("Now", before[0], { note: before[1], isNum: !isText })}${cell("New", after[0], { note: [after[1], change.isLarge ? "More than double" : ""].filter(Boolean).join(". "), strong: true, isNum: !isText })}
      ${(month ? metrics(month) : METRIC_HEADS.map(([label]) => [label, ""])).map(([label, value]) => cell(label, value.replace(/^No .*/, "–"), { isNum: true })).join("")}
      <td role="cell" class="ads-row-actions"><span>${canSend(change) ? `<button type="button" class="catalog-button is-primary" data-ads-action="review" data-change="${id}" aria-label="Review and confirm: ${named}">Confirm</button>` : ""}<button type="button" class="catalog-button" data-ads-action="discard" data-change="${id}" aria-label="Discard: ${named}">Discard</button></span></td></tr>
      <tr role="row" class="ads-note-row"><td role="cell" colspan="${7 + METRIC_HEADS.length}"><div>${problem ? `<p class="catalog-error">${escapeHtml(problem)}</p>` : ""}${change.plan ? `<p class="ads-reason">${escapeHtml(planSummary(change.plan))}</p>` : ""}<p class="ads-reason"><strong>${escapeHtml((preparedBy || "Prepared").split("@")[0])}</strong> <span class="catalog-muted">${formatTime(createdAt)}</span>${reason ? ` ${escapeHtml(reason)}` : ""}</p></div></td></tr>`;
  }
  function waitingCard(changes) {
    const sendable = changes.filter((change) => canSend(change) && !isNewCampaign(change)).length;
    const heads = [["Campaign"], ["Ad group"], ["Keyword"], ["Change"], ["Now", "", true], ["New", "", true], ...METRIC_HEADS.map(([label, full]) => [label, `${full || label}, last 30 days`, true])];
    return `<section class="catalog-card amazon-waiting" data-ads-waiting tabindex="-1"><div class="ads-waiting-top"><div><h2>${changes.length === 1 ? "1 change waiting" : `${changes.length} changes waiting`}</h2><p class="catalog-muted">Nothing here has been sent to Amazon. Results are for the last 30 days.${controls.canConfirm ? "" : " Your sign-in can't confirm ad changes, so someone who can has to review them."}${controls.limits?.isStopped ? " Sending is stopped, so nothing here can be confirmed." : ""}</p></div>
      ${changes.length > 1 ? `<div class="catalog-actions">${sendable > 1 ? `<button type="button" class="catalog-button is-primary" data-ads-action="review-all">Review and confirm all</button>` : ""}<button type="button" class="catalog-button" data-ads-action="discard-all">Discard all</button></div>` : ""}</div>
      <div class="catalog-table-wrap"><table class="catalog-table ads-waiting" role="table" aria-label="Changes waiting"><thead role="rowgroup"><tr role="row">${heads.map(([label, title, isNum]) => `<th scope="col" role="columnheader"${isNum ? ' class="is-num"' : ""}${title ? ` title="${title}"` : ""}>${label}</th>`).join("")}<th scope="col" role="columnheader"><span class="catalog-visually-hidden">Confirm or discard</span></th></tr></thead><tbody role="rowgroup">${changes.map(waitingRows).join("")}</tbody></table></div></section>`;
  }

  /** One review for every change on the list that can be sent, or only for those with the given ids. */
  function openReviewAll(ids = null, opener = "") {
    const all = waiting().filter(({ id }) => !ids || ids.includes(id));
    // Lower budgets go first, so they make room under the daily limit.
    const growth = (change) => ((change.itemId && change.field !== "dates") || change.totalAfter === undefined ? 0 : change.totalAfter - change.totalBefore);
    // A new campaign is reviewed by itself.
    const newCampaigns = all.filter(isNewCampaign).length;
    const changes = all.filter((change) => canSend(change) && !isNewCampaign(change)).sort((first, second) => growth(first) - growth(second));
    if (!changes.length) return;
    const large = changes.filter((change) => change.isLarge);
    const counts = (name, field, value) => counted(name, (change) => change.field === field && change.after === value);
    const direction = (change) => (change.after ?? change.defaultCents ?? 0) - (change.before ?? change.defaultCents ?? 0);
    const counted = (name, test) => [name, changes.filter(test).length];
    const budgets = changes.filter((change) => (!change.itemId || change.field === "dates") && change.totalAfter !== undefined);
    const total = budgets.reduce((sum, change) => sum + growth(change), controls.totalCents);
    const leftOut = all.length - changes.length - newCampaigns;
    const rows = [
      counted("Bids raised", (change) => isBid(change.field) && direction(change) > 0), counted("Bids lowered", (change) => isBid(change.field) && direction(change) <= 0),
      counted("Budgets raised", (change) => change.field === "budget" && direction(change) > 0), counted("Budgets lowered", (change) => change.field === "budget" && direction(change) < 0),
      counted("Campaigns paused", (change) => change.field === "state" && change.after === "PAUSED"), counted("Campaigns restarted", (change) => change.field === "state" && change.after === "ENABLED"),
      counted("Negative keywords added", (change) => change.field === "negative" && change.after === "ADDED"), counted("Negative keywords removed", (change) => change.field === "negative" && change.after === "REMOVED"),
      counted("Keywords paused", (change) => change.field === "target_state" && change.after === "PAUSED"), counted("Keywords restarted", (change) => change.field === "target_state" && change.after === "ENABLED"),
      counted("Keywords and products added", (change) => change.field === "new_target"),
      counts("Ad groups paused", "group_state", "PAUSED"), counts("Ad groups restarted", "group_state", "ENABLED"), counts("Products paused", "product_state", "PAUSED"), counts("Products restarted", "product_state", "ENABLED"),
      counted("Placement bids changed", (change) => change.field === "placement"), counted("Bidding strategies changed", (change) => change.field === "bid_strategy"),
      counted("Campaigns renamed", (change) => change.field === "name"), counted("Campaign dates changed", (change) => change.field === "dates"),
    ].filter(([, number]) => number).map(([label, number]) => [label, String(number)]);
    const renamed = changes.filter(({ field }) => ["name", "dates"].includes(field));
    const noun = changes.length === 1 ? "1 change" : `${changes.length} changes`;
    const dialog = openDialog(`Send ${noun} to Amazon?`, `${factTable("Changes", [...rows, ...(budgets.length ? [["All budgets now", `${money(controls.totalCents)} a day`], ["All budgets after", `${money(total)} a day`], ["Your limit", `${money(controls.limitCents)} a day`]] : [])])}
      ${renamed.length ? factTable("Names and dates", renamed.map((change) => [change.campaign, `${showValue(change.field, change.before)} → ${showValue(change.field, change.after)}`])) : ""}
      ${leftOut ? `<p>${leftOut === 1 ? "1 change is" : `${leftOut} changes are`} left out, because of the problem shown in the list.</p>` : ""}
      ${newCampaigns ? `<p>${newCampaigns === 1 ? "The new campaign needs" : "New campaigns need"} a separate review.</p>` : ""}
      ${total > controls.limitCents && total > controls.totalCents ? '<p class="catalog-error">Together these go above your daily limit. The app stops at the limit and does not send the rest of the higher budgets.</p>' : ""}
      ${renamed.length === changes.length ? "" : "<p>This changes real ad spending right away.</p>"}
      ${large.length ? `${factTable("More than double", large.map((change) => [[change.campaign, change.item].filter(Boolean).join(", "), `${showBid(change, change.before)} to ${showBid(change, change.after)}`]))}<label class="amazon-review-check"><input type="checkbox" data-large-change /> ${large.length === 1 ? "This amount is" : "These amounts are"} right.</label>` : ""}`, `Confirm and send ${changes.length === 1 ? "it" : `all ${changes.length}`}`, opener && !view.querySelector('[data-ads-action="review-all"]') ? opener : '[data-ads-action="review-all"]', async (_, close) => {
      close({ focus: false });
      await sendAll(changes.map(({ id }) => id), large.map(({ id }) => id));
    });
    needTick(dialog);
  }
  async function sendAll(ids, largeIds) {
    message = "";
    const answers = [];
    // Lets everything confirmed here be changed back together.
    const batchId = crypto.randomUUID();
    for (let from = 0; from < ids.length; from += SENT_AT_ONCE) {
      const part = ids.slice(from, from + SENT_AT_ONCE);
      const result = await run({ title: "Sending Changes", description: "Reading the current values once more, then sending the changes one by one. Keep this page open.", progressLabel: `Sending ${from + 1} to ${from + part.length} of ${ids.length}...`, failure: "Unable to send the changes. The change log shows which ones Amazon got.", focus: "[data-ads-log]", onFailure: () => reload() }, { action: "confirmChanges", ids: part, confirmed: true, batchId, largeIds: largeIds.filter((id) => part.includes(id)) });
      if (!result) return;
      take(result);
      answers.push(...result.results);
      if (result.stopped) break;
    }
    // The newest reading knows more than the answer to each send.
    const settled = answers.map((answer) => {
      const change = controls.changes.find((entry) => entry.id === answer.id) || {};
      // A change that was refused before it was sent keeps waiting, so only the answer has the reason.
      return { ...answer, ...change, message: change.message || answer.message };
    });
    const good = settled.filter(({ status }) => ["applied", "accepted"].includes(status));
    const showing = settled.filter(({ status }) => status === "applied").length;
    const bad = settled.filter((entry) => !good.includes(entry));
    const unsent = ids.length - answers.length;
    message = `${good.length} of ${ids.length} changes sent.${showing < good.length ? ` Amazon does not show ${good.length - showing} of them yet. Refresh the page in a few minutes to check.` : ""}`;
    render();
    // Each one by name, with its own reason.
    const shown = bad.slice(0, 5).map((entry) => {
      const { target } = entry.field ? aboutOf(entry) : {};
      const name = entry.field ? [entry.campaign, target?.name, labelOf(entry)].filter(Boolean).join(", ") : "A change";
      return `${name}: ${entry.status === "unknown" ? "it is not clear whether Amazon made it. " : entry.status === "ready" ? "not sent, and still waiting. " : "not made. "}${entry.message || ""}`.trim();
    });
    if (bad.length || unsent) showError(new Error([bad.length ? `${good.length} of ${ids.length} changes were sent. ${shown.join(" ")}${bad.length > shown.length ? ` ${count(bad.length - shown.length, "more change")} had a problem. The change log has the details.` : ""}` : "", unsent ? `${unsent === 1 ? "1 more was" : `${unsent} more were`} not sent, because ${controls.limits?.isStopped ? "sending was stopped" : "Amazon stopped answering"}. They are still waiting.` : ""].filter(Boolean).join(" ")), "Unable to send every change.");
    else focusOn("[data-ads-log]");
  }
  /** The name and dates of a campaign. What was changed goes to a review. */
  function openCampaign(campaign) {
    const today = pacificToday();
    const { id, name, startDate, endDate, ended } = campaign;
    const isStarted = !startDate || startDate <= today;
    const focus = `[data-ads-action="edit"][data-campaign="${CSS.escape(id)}"]`;
    const field = (key, label, attributes, note = "") => `<div class="amazon-edit-field"><label for="ads-${key}">${label}</label><input id="ads-${key}" name="${key}" autocomplete="off" ${attributes} aria-describedby="ads-${key}-note ads-campaign-error" /><p class="catalog-muted" id="ads-${key}-note">${note}</p></div>`;
    const dialog = openDialog("Change name and dates", `${ended ? "<p>This campaign has ended. Give it a later end date first. Its ads can then run again, unless it is paused.</p>" : ""}
      ${field("name", "Campaign name", `type="text" maxlength="120" value="${escapeHtml(name)}" ${ended ? "disabled" : ""}`)}
      ${field("startDate", "Start date", `type="date" value="${startDate || ""}" ${isStarted ? "disabled" : `min="${today}" required`}`, isStarted ? "The campaign has started, so Amazon does not let this change." : "")}
      ${field("endDate", "End date", `type="date" value="${endDate || ""}" min="${today}"`, "The last day the ads run, in Pacific time. Leave it empty for no end date.")}
      <p class="catalog-error" id="ads-campaign-error" role="alert" hidden></p>`, "Review change", focus, async (_, close) => {
      const input = (key) => dialog.querySelector(`[name="${key}"]`);
      const [newName, start, end] = [input("name").value.trim().replace(/\s+/g, " "), isStarted ? startDate : input("startDate").value, input("endDate").value || null];
      const isSameEnd = end === (endDate || null);
      const problem = !newName ? ["name", "Enter a name."]
        : !isStarted && !start ? ["startDate", "Enter a start date."]
        : !isStarted && start !== startDate && start < today ? ["startDate", "The start date has passed. Choose today or a later day."]
        : input("endDate").validity.badInput ? ["endDate", "Enter the whole end date, or leave it empty."]
        : !isSameEnd && end && end < today ? ["endDate", "The end date has passed. Choose today or a later day."]
        : start && end && end < start ? ["endDate", "The end date is before the start date."]
        : newName === name && start === startDate && isSameEnd ? [ended ? "endDate" : "name", "Nothing is different yet."] : null;
      if (problem) { const node = dialog.querySelector("#ads-campaign-error"); node.textContent = problem[1]; node.hidden = false; input(problem[0]).focus(); return; }
      close({ focus: false });
      const changes = [
        ...(newName === name ? [] : [{ campaignId: id, field: "name", value: newName }]),
        ...(start === startDate && isSameEnd ? [] : [{ campaignId: id, field: "dates", value: { ...(start === startDate ? {} : { startDate: start }), ...(isSameEnd ? {} : { endDate: end }) } }]),
      ];
      if (changes.length === 1) await prepare({ ...changes[0], focus });
      else await prepareTogether(changes, focus);
    });
    dialog.querySelector("input:not(:disabled)").focus();
  }
  async function prepareTogether(changes, focus) {
    message = "";
    const result = await run({ title: "Checking Changes", description: "Reading the current values from Amazon. Nothing is sent until the changes are confirmed.", progressLabel: "Checking...", failure: "Unable to prepare the changes.", focus }, { action: "prepareChanges", changes });
    if (!result) return;
    take(result);
    const problems = result.results.map(({ problem }) => problem).filter(Boolean);
    if (result.saved && (problems.length || !controls.canConfirm)) message = `${count(result.saved, "change")} saved for review. Nothing was sent to Amazon.`;
    render();
    if (problems.length) showError(new Error(problems.join(" ")), "Unable to prepare every change.");
    else if (controls.canConfirm) openReviewAll(result.results.map(({ id }) => id), focus);
  }
  function openDiscardAll() {
    const ids = waiting().map(({ id }) => id);
    openDialog(`Discard ${ids.length} changes?`, "<p>They leave the waiting list and nothing changes on Amazon. The change log keeps them as discarded.</p>", `Discard all ${ids.length}`, '[data-ads-action="discard-all"]', async (_, close) => {
      close({ focus: false });
      const result = await run({ title: "Discarding Changes", description: "Removing these changes from the waiting list. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to discard the changes.", focus: '[data-ads-action="discard-all"]' }, { action: "discardChanges", ids });
      if (result) { take(result); message = ""; render(); focusOn("[data-ads-log]"); }
    });
  }

  async function undoAll(batchId) {
    message = "";
    const result = await run({ title: "Preparing Old Values", description: "Reading the current values from Amazon. Nothing is sent until you confirm.", progressLabel: "Preparing...", failure: "Unable to change these back.", focus: "[data-ads-log]" }, { action: "undoBatch", batchId });
    if (!result) return;
    take(result);
    message = `${count(result.saved, "old value")} waiting for your review.`;
    render();
    focusOn("[data-ads-waiting]");
    const problems = [...new Set(result.results.map(({ problem }) => problem).filter(Boolean))];
    if (problems.length) showError(new Error(`${count(result.refused, "change")} can't be changed back. ${problems.slice(0, 3).join(" ")}`), "Unable to change everything back.");
  }
  function openStop(isStopped) {
    openDialog(isStopped ? "Stop all ad changes?" : "Allow ad changes again?", `<p>${isStopped ? "Nothing more can be sent to Amazon from this app, by anyone. Your ads keep running as they are. To stop spending, pause the campaigns first." : "Waiting changes can be confirmed again. Nothing is sent by itself."}</p>`, isStopped ? "Stop all changes" : "Allow changes", `[data-ads-action="${isStopped ? "stop" : "allow"}"]`, async (_, close) => {
      close({ focus: false });
      const result = await run({ title: isStopped ? "Stopping Changes" : "Allowing Changes", description: "Saving this for everyone. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to save this.", focus: "[data-ads-log]" }, { action: "setSending", isStopped });
      if (!result) return;
      take(result);
      message = "";
      render();
      if (!result.controls) await reload();
      focusOn(`[data-ads-action="${isStopped ? "allow" : "stop"}"]`);
    });
  }
  function openLimits() {
    const current = Object.fromEntries(LIMIT_INPUTS.map(({ name }) => [name, controls.limits?.[name] ?? null]));
    const inputs = LIMIT_INPUTS.map(({ name, label, isPercent }) => `<div class="amazon-edit-field"><label for="ads-${name}">${label}</label><input id="ads-${name}" name="${name}" inputmode="${isPercent ? "numeric" : "decimal"}" autocomplete="off" value="${current[name] === null ? "" : isPercent ? current[name] : (current[name] / 100).toFixed(2)}" aria-describedby="ads-limits-error" /></div>`).join("");
    const dialog = openDialog("Change your limits", `<p>The app refuses a higher bid or budget above these. Lowering is always allowed, and an empty box means no limit. Placement bids and Amazon's own bidding can still go above your highest bid.</p>${inputs}<p class="catalog-error" id="ads-limits-error" role="alert" hidden></p>`, "Save limits", '[data-ads-action="limit"]', async (_, close) => {
      const values = {};
      for (const { name, label, isPercent, least, most, isRequired } of LIMIT_INPUTS) {
        const input = dialog.querySelector(`[name="${name}"]`);
        const text = input.value.trim();
        const value = !text && !isRequired ? null : isPercent ? (/^\d{1,4}\s*%?$/.test(text) ? parseInt(text, 10) : NaN) : centsFrom(text) ?? NaN;
        if (value !== null && !(value >= least && value <= most)) {
          const node = dialog.querySelector("#ads-limits-error");
          node.textContent = `${label.split(",")[0]}: enter ${isPercent ? `${least} to ${most}` : `an amount of at least ${money(least)}`}${isRequired ? "" : ", or leave it empty for no limit"}.`;
          node.hidden = false;
          input.focus();
          return;
        }
        values[name] = value;
      }
      if (LIMIT_INPUTS.every(({ name }) => values[name] === current[name])) { close(); return; }
      close({ focus: false });
      const result = await run({ title: "Saving Limits", description: "Saving your limits. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to save the limits.", focus: '[data-ads-action="limit"]' }, { action: "setLimits", values, current });
      if (result) { take(result); message = ""; render(); focusOn('[data-ads-action="limit"]'); }
    });
    dialog.querySelector("input").select();
  }

  /** One finished change in the log. The reason and any message from Amazon get a row of their own, in full. */
  const canUndoOne = (change) => change.status === "applied" && !LIMIT_FIELDS.includes(change.field) && (change.field === "new_target" ? findAdded(change)?.state === "ENABLED" : currentValue(change) === change.after);
  /** `isFirst` is true for the top row of changes that were confirmed together. */
  function logRows({ change, isFirst }) {
    const { field, status, before, after, confirmedAt, createdAt, confirmedBy, preparedBy, id } = change;
    const [label, tone] = isIncomplete(change) ? ["Not complete", "bad"] : STATUS[status];
    const canFinish = isNewCampaign(change) && status === "failed" && controls.canConfirm;
    const canUndo = canUndoOne(change);
    const canUndoAll = isFirst && controls.canConfirm;
    const { target, group } = aboutOf(change);
    const cell = (name, value, note = "") => `<td role="cell" data-label="${name}">${value || note ? `<span>${escapeHtml(value)}${note ? `<span class="catalog-sku">${escapeHtml(note)}</span>` : ""}</span>` : ""}</td>`;
    const notes = `${reasonOf(change)}${change.message ? `<p class="ads-reason">${escapeHtml(change.message)}</p>` : ""}`;
    return `<tr role="row"${notes ? ' class="has-note"' : ""}><th scope="row" role="rowheader">${formatTime(confirmedAt || createdAt)}${confirmedBy || preparedBy ? `<span class="catalog-sku" title="${escapeHtml(confirmedBy || preparedBy)}">by ${escapeHtml((confirmedBy || preparedBy).split("@")[0])}</span>` : ""}</th>
      ${cell("Campaign", change.campaign || "All campaigns", group?.name)}${cell("Keyword", target?.name || (isUnnamed(field) ? "" : change.item) || "", target?.kind)}${cell("Change", labelOf(change))}${cell("Before", showValue(field, before))}
      <td role="cell" data-label="After"><strong>${escapeHtml(showValue(field, after))}</strong></td><td role="cell" data-label="Result"><span class="catalog-pill is-${tone}">${LIMIT_FIELDS.includes(field) ? "Saved" : label}</span></td>
      <td role="cell" class="ads-row-actions">${canUndo ? `<button type="button" class="catalog-button" data-ads-action="undo" data-change="${id}">${field === "new_target" ? "Pause" : "Change back"}</button>` : ""}${canUndoAll ? `<button type="button" class="catalog-button" data-ads-action="undo-all" data-batch="${change.batchId}" title="Prepare the old values of everything confirmed together with this">Change all back</button>` : ""}${canFinish ? `<button type="button" class="catalog-button" data-ads-action="finish" data-change="${id}" aria-label="${isIncomplete(change) ? "Finish" : "Try again"}: ${escapeHtml(change.campaign)}">${isIncomplete(change) ? "Finish" : "Try again"}</button>` : ""}</td></tr>${notes ? `<tr role="row" class="ads-note-row"><td role="cell" colspan="8">${notes}</td></tr>` : ""}`;
  }

  return {
    take,
    fail(error) { failure = error.message; },
    reset() { controls = null; failure = ""; message = ""; root.querySelector(".ads-dialog")?.remove(); },
    find,
    groupName: (id) => findGroup(id)?.name,
    hasControls: () => Boolean(controls),
    /** Ad groups and targets as Amazon has them now, or why they could not be read. */
    bids: () => controls?.bids || {},
    /** The button that shows a bid and changes it. */
    bidButton({ id, bidCents }, name, isDefault = false) {
      const cents = bidCents ?? findGroup(findTarget(id).adGroupId)?.bidCents;
      return `<span><button type="button" class="ads-budget" data-ads-action="${isDefault ? "default_bid" : "bid"}" data-item="${escapeHtml(id)}" aria-label="Change ${isDefault ? `default bid of ${escapeHtml(name)}` : `bid on ${escapeHtml(name)}`}, now ${money(cents)}">${money(cents)}</button>${bidCents === null ? '<span class="catalog-sku">Default bid</span>' : ""}</span>`;
    },
    /** Amazon's suggested bid and its range. The amount opens the bid with it filled in. */
    suggestedBid({ id, bidCents }, name) {
      const suggested = suggestion(id);
      if (!suggested) return "";
      const isSame = suggested.cents === (bidCents ?? findGroup(findTarget(id).adGroupId)?.bidCents);
      return `<span>${isSame ? money(suggested.cents) : `<button type="button" class="ads-budget" data-ads-action="bid" data-suggested data-item="${escapeHtml(id)}" aria-label="Use the suggested bid of ${money(suggested.cents)} on ${escapeHtml(name)}">${money(suggested.cents)}</button>`}<span class="catalog-sku">${money(suggested.lowCents)} to ${money(suggested.highCents)}</span></span>`;
    },
    /** The last cell of a keyword's row, which pauses or restarts it. */
    targetAction({ id, state }, name) {
      const label = state === "PAUSED" ? "Restart" : "Pause";
      return `<td role="cell" class="ads-row-actions"><button type="button" class="catalog-button" data-ads-action="target_state" data-item="${escapeHtml(id)}" aria-label="${label} ${escapeHtml(name)}">${label}</button></td>`;
    },
    /** Results for the period, plus campaigns that had no activity in it. */
    rows(reported) {
      const ids = new Set(reported.map((row) => row.id));
      const idle = (controls?.campaigns || []).filter((campaign) => !ids.has(campaign.id)).map((campaign) => ({ id: campaign.id, name: campaign.name, adType: "SPONSORED_PRODUCTS", spendCents: 0, salesCents: 0, orders: 0, clicks: 0, impressions: 0 }));
      // Saved results keep the name a campaign had then.
      return [...reported.map((row) => ({ ...row, name: find(row.id)?.name || row.name })), ...idle];
    },
    /** The day a campaign starts at Amazon, which can still be ahead. */
    startCell(id) {
      const { startDate } = find(id) || {};
      return `<td role="cell" data-label="Date Started" class="ads-start">${startDate ? `<span>${formatDay(startDate)}${startDate > pacificToday() ? '<span class="catalog-sku">Not started yet</span>' : ""}</span>` : ""}</td>`;
    },
    /** The budget cell and the last cell of a campaign's row. */
    cells(id) {
      const campaign = find(id);
      if (!campaign) return ['<td role="cell" data-label="Daily budget"></td>', '<td role="cell" class="ads-row-actions"></td>'];
      const name = escapeHtml(campaign.name);
      const edit = `<button type="button" class="catalog-button" data-ads-action="edit" data-campaign="${escapeHtml(id)}" aria-label="Change name and dates of ${name}">Edit</button>`;
      const rule = campaign.ruleBudgetCents && campaign.ruleBudgetCents !== campaign.budgetCents ? `<span class="catalog-sku">${money(campaign.ruleBudgetCents)} with a budget rule</span>` : "";
      if (campaign.ended) return [`<td role="cell" data-label="Daily budget" class="is-num"><span>${money(campaign.budgetCents)}${rule}</span></td>`, `<td role="cell" class="ads-row-actions"><span>${edit}</span></td>`];
      return [`<td role="cell" data-label="Daily budget" class="is-num"><span><button type="button" class="ads-budget" data-ads-action="budget" data-campaign="${escapeHtml(id)}" aria-label="Change daily budget of ${name}, now ${money(campaign.budgetCents)}">${money(campaign.budgetCents)}</button>${rule}</span></td>`,
        `<td role="cell" class="ads-row-actions"><span>${edit}<button type="button" class="catalog-button" data-ads-action="state" data-campaign="${escapeHtml(id)}" aria-label="${campaign.state === "ENABLED" ? "Pause" : "Restart"} ${name}">${campaign.state === "ENABLED" ? "Pause" : "Restart"}</button></span></td>`];
    },
    isPaused,
    stateLabel(id) { const campaign = find(id); return campaign ? ` · ${campaign.ended ? "Ended" : isPaused(id) ? "Paused" : campaign.startDate > pacificToday() ? `Starts ${formatDay(campaign.startDate)}` : "Running"}${campaign.endDate && !campaign.ended ? ` · Ends ${formatDay(campaign.endDate)}` : ""}` : ""; },
    /** Drops the message about the last change, which does not belong on another page. */
    clearMessage() { message = ""; },
    /** What to know before changing anything. */
    notices() {
      if (failure) return `<div class="catalog-notices" role="alert"><p>Budgets and campaign status could not be read, so ads can't be changed right now. ${escapeHtml(failure)}</p><button type="button" class="catalog-button" data-ads-action="retry">Try again</button></div>`;
      const stopped = controls?.limits?.isStopped ? `<div class="catalog-notices" role="alert"><p>Sending ad changes is stopped. Nothing goes to Amazon from this app. Your ads keep running as they are.</p>${controls.canConfirm ? '<button type="button" class="catalog-button" data-ads-action="allow">Allow changes again</button>' : ""}</div>` : "";
      return `${stopped}${message ? `<p class="amazon-edit-message" role="status">${escapeHtml(message)}</p>` : ""}`;
    },
    /** The waiting changes, in full. */
    waiting() {
      if (!controls) return failure ? "" : '<p class="catalog-empty" role="status">Reading ad changes from Amazon...</p>';
      const changes = waiting();
      return changes.length ? waitingCard(changes) : '<section class="catalog-card catalog-section" data-ads-waiting tabindex="-1"><h2>No changes waiting</h2><p class="catalog-muted">Changes that need a review before they go to Amazon show here.</p></section>';
    },
    /** One line about the waiting changes, for the other pages except Campaigns. */
    waitingNotice() {
      const number = waiting().length;
      return number ? `<p class="catalog-card ads-waiting-notice" data-ads-notice><strong>${number === 1 ? "1 ad change is waiting." : `${number} ad changes are waiting.`}</strong> <a href="/amazon-ads/changes" data-ads-link="changes">${controls.canConfirm ? "Review" : "See"} ${number === 1 ? "it" : "them"}</a></p>` : "";
    },
    /** The daily limit. Its buttons are on Ad changes, and the campaigns only show it. */
    limit({ hasButtons = false } = {}) {
      if (!controls) return failure || hasButtons ? "" : '<p class="ads-intro" role="status">Reading budgets from Amazon...</p>';
      const { maxBidCents, maxBudgetCents, maxIncreasePercent, isStopped } = controls.limits || {};
      const more = [maxBidCents && ["Highest bid", money(maxBidCents)], maxBudgetCents && ["Highest budget for one campaign", money(maxBudgetCents)], maxIncreasePercent && ["Largest increase", `${maxIncreasePercent}%`]].filter(Boolean);
      const canChange = controls.canConfirm && controls.limitCents;
      const actions = !canChange ? "" : hasButtons ? `<div class="catalog-actions"><button type="button" class="catalog-button" data-ads-action="limit">Change limits</button>${isStopped ? "" : '<button type="button" class="catalog-button" data-ads-action="stop">Stop all changes</button>'}</div>` : '<a href="/amazon-ads/changes" data-ads-link="changes">Change limits or stop all changes</a>';
      const text = `<div class="ads-limit"><p>Running campaigns can use <strong>${money(controls.totalCents)}</strong> a day.${controls.limitCents ? ` Your limit is <strong>${money(controls.limitCents)}</strong>.` : ""}${more.map(([label, value]) => ` ${label}: <strong>${value}</strong>.`).join("")}</p>${actions}</div>`;
      return hasButtons ? `<section class="catalog-card"><h2 class="ads-heading">Limits</h2>${text}</section>` : text;
    },
    log() {
      if (!controls) return "";
      const seen = new Set();
      const undoable = (batchId) => controls.changes.filter((change) => change.batchId === batchId && canUndoOne(change)).length;
      const changes = controls.changes.filter((change) => change.status !== "ready").map((change) => {
        const isFirst = Boolean(change.batchId) && !seen.has(change.batchId) && undoable(change.batchId) > 1;
        seen.add(change.batchId);
        return { change, isFirst };
      });
      return `<section class="catalog-card catalog-section" data-ads-log tabindex="-1"><h2>Change log</h2>${changes.length ? `<div class="catalog-table-wrap"><table class="catalog-table ads-log" role="table" aria-label="Change log"><thead role="rowgroup"><tr role="row">${["When", "Campaign", "Keyword", "Change", "Before", "After", "Result"].map((name) => `<th scope="col" role="columnheader">${name}</th>`).join("")}<th scope="col" role="columnheader"><span class="catalog-visually-hidden">Change back</span></th></tr></thead><tbody role="rowgroup">${changes.map(logRows).join("")}</tbody></table></div>` : '<p class="catalog-muted">No ad changes have been made in this app.</p>'}</section>`;
    },
    async onClick(button) {
      const { adsAction: action, campaign: campaignId, change: changeId } = button.dataset;
      const campaign = find(campaignId);
      const change = controls?.changes.find((entry) => entry.id === changeId);
      if (action === "retry") { failure = ""; render(); await reload(); }
      if (action === "state") await prepare({ campaignId, field: "state", value: campaign.state === "ENABLED" ? "PAUSED" : "ENABLED", focus: `[data-ads-action="state"][data-campaign="${CSS.escape(campaignId)}"]` });
      if (action === "target_state") {
        const target = findTarget(button.dataset.item);
        await prepare({ campaignId: findGroup(target.adGroupId).campaignId, itemId: target.id, field: action, value: target.state === "PAUSED" ? "ENABLED" : "PAUSED", focus: `[data-ads-action="target_state"][data-item="${CSS.escape(target.id)}"]` });
      }
      if (action === "edit") openCampaign(campaign);
      if (action === "budget") {
        const focus = `[data-ads-action="budget"][data-campaign="${CSS.escape(campaignId)}"]`;
        openAmount({ title: "Change daily budget", text: `${escapeHtml(campaign.name)}. You review the change before it is sent.`, label: "Daily budget in dollars", cents: campaign.budgetCents, submitLabel: "Review change", focus, onAmount: (value) => prepare({ campaignId, field: "budget", value, focus }) });
      }
      if (isBid(action)) {
        const { item: itemId } = button.dataset;
        const target = action === "bid" ? findTarget(itemId) : null;
        const group = findGroup(target ? target.adGroupId : itemId);
        const isSuggested = button.hasAttribute("data-suggested");
        const suggested = target && suggestion(itemId);
        const focus = `[data-ads-action="${action}"][data-item="${CSS.escape(itemId)}"]${isSuggested ? "[data-suggested]" : ":not([data-suggested])"}`;
        openAmount({
          title: target ? "Change bid" : "Change default bid", text: `${escapeHtml(target ? [target.name, target.kind].filter(Boolean).join(", ") : group.name)}. ${target && target.bidCents === null ? "It uses the ad group's default bid now. Your amount becomes its own bid. " : ""}${suggested ? `The bid is ${money(target.bidCents ?? group.bidCents)} now. Amazon suggests ${money(suggested.cents)}, from ${money(suggested.lowCents)} to ${money(suggested.highCents)}. ` : ""}You review the change before it is sent.`,
          label: "Highest price for one click, in dollars", cents: target?.bidCents ?? group.bidCents, ...(isSuggested && suggested ? { start: suggested.cents } : {}), minimum: 2, submitLabel: "Review change", focus, onAmount: (value) => prepare({ campaignId: group.campaignId, itemId, field: action, value, focus }),
        });
      }
      if (action === "undo") {
        const added = change.field === "new_target" ? findAdded(change) : null;
        await prepare({ campaignId: change.campaignId, ...(added ? { itemId: added.id, field: "target_state", value: "PAUSED" } : { itemId: change.itemId, field: change.field, value: change.before }), focus: `[data-change="${changeId}"]` });
      }
      if (action === "undo-all") await undoAll(button.dataset.batch);
      if (action === "stop" || action === "allow") openStop(action === "stop");
      if (action === "review") openReview(changeId);
      if (action === "finish") openNewCampaign(change);
      if (action === "review-all") openReviewAll();
      if (action === "discard-all") openDiscardAll();
      if (action === "discard") {
        const result = await run({ title: "Discarding Change", description: "Removing this change from the waiting list. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to discard the change.", focus: "[data-ads-log]" }, { action: "discardChange", id: changeId });
        if (result) { take(result); message = ""; render(); focusOn("[data-ads-log]"); }
      }
      if (action === "limit") openLimits();
    },
  };
}
