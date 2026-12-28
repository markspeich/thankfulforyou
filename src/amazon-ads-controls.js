// Pausing, restarting, budget, and bid changes on the Amazon Ads page: the buttons, the
// review before anything is sent, the daily limit, and the change log.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const formatTime = (value) => new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const STATUS = {
  ready: ["Waiting for Confirm", "draft"], sending: ["Sending", "draft"], accepted: ["Sent, not showing yet", "draft"], applied: ["On Amazon", "good"],
  failed: ["Not changed", "bad"], unknown: ["Result unknown", "bad"], discarded: ["Discarded", "neutral"],
};
const LABELS = { state: "Status", target_state: "Status", budget: "Daily budget", limit: "Total daily limit", negative: "Negative keyword", new_campaign: "New campaign", bid: "Bid", default_bid: "Default bid" };
// The server sends at most this many in one request.
const SENT_AT_ONCE = 10;
const isBid = (field) => ["bid", "default_bid"].includes(field);
// A keyword without its own bid uses its ad group's default bid.
const STRATEGIES = { SALES_DOWN_ONLY: "Dynamic bids, down only", SALES_UP_AND_DOWN: "Dynamic bids, up and down", MANUAL: "Fixed bids" };
const PLACEMENTS = { TOP_OF_SEARCH: "Top of search", REST_OF_SEARCH: "Rest of search", PRODUCT_PAGE: "Product pages" };
const MATCHES = { BROAD: "Broad match", PHRASE: "Phrase match", EXACT: "Exact match" };
const isNewCampaign = ({ field }) => field === "new_campaign";
// Amazon has the campaign, but not everything that belongs in it.
const isIncomplete = (change) => isNewCampaign(change) && change.status === "failed" && !change.campaignId.startsWith("new:");
const count = (number, noun) => `${number} ${noun}${number === 1 ? "" : "s"}`;
const isState = (field) => ["state", "target_state"].includes(field);
const showValue = (field, value) => (field === "new_campaign" ? (value === "CREATED" ? "Created, paused" : "") : field === "negative" ? (value === "ADDED" ? "Blocked" : "Not blocked") : isState(field) ? (value === "ENABLED" ? "Running" : "Paused") : value === null ? "Default bid" : money(value));

/** A negative keyword's place, type, and words, from its id. */
export function readNegative({ campaignId, itemId }) {
  const [place, matchType, keyword] = itemId.split("|");
  return { adGroupId: place === campaignId ? null : place, matchType, keyword };
}
/** Whether a negative keyword blocks a search. Amazon also counts plurals, which is only roughly the same here. */
export function isBlocked(term, { matchType, keyword }) {
  const words = (text) => ` ${text.toLowerCase().split(/\s+/).filter(Boolean).map((word) => word.replace(/s$/, "")).join(" ")} `;
  return matchType === "EXACT" ? words(term) === words(keyword) : words(term).includes(words(keyword));
}

/** Whole cents from what was typed, or null when it is not an amount. */
export function centsFrom(text) {
  const match = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  return match ? Number(match[1].replace(/,/g, "")) * 100 + Number((match[2] || "").padEnd(2, "0")) : null;
}

/** `run` shows the working and error dialogs and resolves to the answer, or null after a failure. */
export function createAmazonAdsControls({ root, view, run, reload, render, showError, results = () => null, suggestion = () => null }) {
  let controls = null;
  let failure = "";
  let message = "";

  const find = (id) => controls?.campaigns.find((campaign) => campaign.id === id);
  const findTarget = (id) => controls?.bids?.targets?.find((target) => target.id === id);
  const findGroup = (id) => controls?.bids?.adGroups?.find((group) => group.id === id);
  // What Amazon has now, or undefined when it does not list the item any more.
  function currentValue({ field, campaignId, itemId }) {
    // A new campaign is paused instead of taken back.
    if (field === "new_campaign") return undefined;
    if (field === "bid") return findTarget(itemId)?.bidCents;
    if (field === "default_bid") return findGroup(itemId)?.bidCents;
    if (field === "target_state") return findTarget(itemId)?.state;
    if (field === "negative") return Array.isArray(controls?.negatives) ? (controls.negatives.some((entry) => entry.campaignId === campaignId && entry.id === itemId) ? "ADDED" : "REMOVED") : undefined;
    const campaign = find(campaignId);
    return campaign && !campaign.ended ? (field === "state" ? campaign.state : campaign.budgetCents) : undefined;
  }
  const take = (result) => { if (result?.controls) { controls = result.controls; failure = ""; } };

  // Dialogs use the app's shared look and return focus to the button that opened them.
  function openDialog(title, content, submitLabel, returnFocus, onSubmit) {
    root.querySelector(".ads-dialog")?.remove();
    root.insertAdjacentHTML("beforeend", `<dialog class="listings-error-dialog listings-confirm-dialog amazon-edit-dialog ads-dialog" aria-labelledby="ads-dialog-title"><form class="listings-error-dialog-card" method="dialog" novalidate><header><h2 id="ads-dialog-title">${escapeHtml(title)}</h2><button type="button" class="listings-error-dialog-close" data-dialog-cancel aria-label="Close">&#215;</button></header>${content}
      <div class="listings-error-dialog-actions"><button type="button" class="catalog-button" data-dialog-cancel>Not now</button><button type="submit" class="catalog-button is-primary">${submitLabel}</button></div></form></dialog>`);
    const dialog = root.querySelector(".ads-dialog");
    const close = ({ focus = true } = {}) => { dialog.close(); dialog.remove(); if (focus) view.querySelector(returnFocus)?.focus({ preventScroll: true }); };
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
    if (controls.canConfirm) openReview(result.changeId);
  }

  function openReview(id) {
    const change = controls.changes.find((entry) => entry.id === id);
    if (!change || change.problem || change.moved) return;
    if (isNewCampaign(change)) { openNewCampaign(change); return; }
    const focus = `[data-change="${id}"]`;
    const forItem = Boolean(change.itemId);
    const dialog = openDialog("Send this change to Amazon?", `${facts(change)}${reasonOf(change)}
      <p>${change.field === "negative" ? (change.after === "ADDED" ? "Your ads stop showing for these searches. Amazon can take up to 3 days." : "Your ads can show for these searches again. Amazon deletes the negative keyword, and you can add it back here.") : change.field === "target_state" && change.after === "PAUSED" ? "The bid and results stay, and you can restart it here." : forItem ? "This changes real ad spending right away." : "This changes real ad spending right away. Amazon averages budgets over the month, so a single day can cost more."}</p>
      ${change.isLarge ? `<label class="amazon-review-check"><input type="checkbox" data-large-change /> This is more than double the ${isBid(change.field) ? "bid" : "budget"}. The amount is right.</label>` : ""}`, "Confirm and send", focus, async (_, close) => {
      const largeChange = Boolean(tick?.checked);
      close({ focus: false });
      const result = await run({ title: "Sending Change", description: "Reading the current value once more, then sending only this change.", progressLabel: "Sending to Amazon...", failure: "Unable to send the change.", focus: "[data-ads-log]", onFailure: () => reload() }, { action: "confirmChange", id, confirmed: true, largeChange });
      if (!result) return;
      take(result);
      const status = controls.changes.find((entry) => entry.id === id)?.status || result.status;
      message = status === "applied" ? `Amazon now shows ${forItem ? change.item : change.campaign} with the new ${isState(change.field) || change.field === "negative" ? "status" : "value"}.` : status === "accepted" ? "Amazon accepted the change but does not show it yet. Reload the page in a few minutes to check." : "";
      render();
      if (["failed", "unknown"].includes(status)) showError(new Error(`${status === "unknown" ? "It is not clear whether Amazon got this change. The app checks before anything is sent again." : ""} ${result.message || ""}`.trim()), "Unable to send the change.");
      else if (!result.controls) await reload();
    });
    const tick = needTick(dialog);
  }
  /** The whole campaign, as it will be made on Amazon. */
  function planFacts({ plan }) {
    const list = (caption, heads, rows) => `<table class="ads-facts ads-plan-list"><caption>${escapeHtml(caption)}</caption><thead><tr>${heads.map((head) => `<th scope="col">${head}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    const placements = plan.placementAdjustments.filter(({ percent }) => percent);
    return `${factTable("New campaign", [
      ["Campaign", plan.name], ["Daily budget", money(plan.budgetCents), true], ["Starts", "Paused"], ["Bidding", STRATEGIES[plan.bidStrategy]],
      ...placements.map(({ placement, percent }) => [`Bids for ${PLACEMENTS[placement].toLowerCase()}`, `Up to ${percent}% higher`]),
    ])}${plan.adGroups.map((group) => `<section class="ads-plan-group"><h3>Ad group: ${escapeHtml(group.name)}</h3>
      ${list(count(group.products.length, "product"), ["Product", "SKU"], group.products.map(({ title, sku }) => [title, sku]))}
      ${list(count(group.keywords.length, "keyword"), ["Keyword", "Type", "Bid"], group.keywords.map(({ keyword, matchType, bidCents }) => [keyword, MATCHES[matchType], bidCents === null ? `${money(group.defaultBidCents)} (default bid)` : money(bidCents)]))}
      ${group.negatives.length ? list(count(group.negatives.length, "negative keyword"), ["Blocked search", "Type"], group.negatives.map(({ keyword, matchType }) => [keyword, MATCHES[matchType]])) : ""}</section>`).join("")}`;
  }
  /** The review of a new campaign, or of the rest of one that is not complete. */
  function openNewCampaign(change) {
    const isRest = change.status === "failed";
    const { id, campaign } = change;
    openDialog(isRest ? "Finish this campaign on Amazon?" : "Create this campaign on Amazon?", `${isRest && change.message ? `<p class="catalog-error">${escapeHtml(change.message)}</p>` : ""}${planFacts(change)}${reasonOf(change)}
      <p>${isRest ? "The app sends only what Amazon does not have yet. " : ""}The campaign is paused, so it spends nothing until you restart it.</p>`, isRest ? "Confirm and finish" : "Confirm and create", `[data-change="${id}"]`, async (_, close) => {
      close({ focus: false });
      const result = await run({ title: isRest ? "Finishing Campaign" : "Creating Campaign", description: "Sending the campaign, its products, and its keywords to Amazon. Keep this page open.", progressLabel: "Sending to Amazon...", failure: "Unable to create the campaign.", focus: "[data-ads-log]", onFailure: () => reload() }, { action: isRest ? "finishCampaign" : "confirmChange", id, confirmed: true });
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
      const { adGroupId, keyword } = readNegative({ campaignId, itemId });
      return { target: { name: keyword, kind: item.slice(item.lastIndexOf(", ") + 2) }, group: adGroupId ? findGroup(adGroupId) : { name: "Whole campaign" } };
    }
    const target = ["bid", "target_state"].includes(field) ? findTarget(itemId) : null;
    return { target, group: findGroup(target ? target.adGroupId : itemId) };
  }
  const isKeyword = (target) => !target || target.kind?.startsWith("Negative") || ["Broad match", "Phrase match", "Exact match"].includes(target.kind);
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
    const noun = isKeyword(target) ? "Keyword" : "Target";
    const what = isBid(field) ? (field === "bid" ? "bid" : "default bid") : field === "budget" ? "daily budget" : "status";
    const month = results(change);
    return `<div class="ads-fact-tables">${factTable("Change", [
      ["Campaign", change.campaign],
      ...(group ? [["Ad group", group.name]] : []),
      ...(target ? [[noun, target.name], ...(target.kind ? [[`${noun} type`, target.kind]] : [])] : itemId && field !== "default_bid" ? [["Keyword", change.item]] : []),
      ...(change.usedBy === undefined ? [] : [["Keywords using it", String(change.usedBy)]]),
      [`Current ${what}`, showBid(change, before)], [`New ${what}`, showBid(change, after), true],
      ...(itemId || change.totalAfter === undefined ? [] : [["All budgets now", `${money(change.totalBefore)} a day`], ["All budgets after", `${money(change.totalAfter)} a day`], ["Your limit", `${money(controls.limitCents)} a day`]]),
    ])}${month ? factTable(field === "negative" ? "Searches with these words, last 30 days" : "Last 30 days", metrics(month).map(([label, value, full]) => [full || label, value])) : ""}</div>`;
  }

  const planSummary = ({ adGroups }) => {
    const total = (list) => adGroups.reduce((sum, group) => sum + group[list].length, 0);
    return [count(adGroups.length, "ad group"), count(total("products"), "product"), count(total("keywords"), "keyword"), ...(total("negatives") ? [count(total("negatives"), "negative keyword")] : [])].join(", ");
  };
  const canSend = (change) => controls.canConfirm && !change.moved && !change.problem;
  const waiting = () => (controls?.changes || []).filter((change) => change.status === "ready");
  const METRIC_HEADS = metrics({ spendCents: 0, salesCents: 0, orders: 0, clicks: 0, impressions: 0 }).map(([label, , full]) => [label, full]);
  /** One waiting change as a row of the table, with its reason in full below it. */
  function waitingRows(change) {
    const { id, field, itemId, preparedBy, createdAt, reason } = change;
    const { target, group } = aboutOf(change);
    const month = results(change);
    const cell = (name, value, { note = "", strong = false, isNum = false } = {}) => `<td role="cell" data-label="${name}"${isNum ? ' class="is-num"' : ""}>${value || note ? `<span>${strong ? `<strong>${escapeHtml(value)}</strong>` : escapeHtml(value)}${note ? `<span class="catalog-sku">${escapeHtml(note)}</span>` : ""}</span>` : ""}</td>`;
    const about = field === "default_bid" ? "Default bid" : target?.name || (itemId ? change.item : "");
    const named = escapeHtml([change.campaign, about].filter(Boolean).join(", "));
    const [before, after] = isNewCampaign(change) ? [[""], [money(change.plan.budgetCents), "a day, paused"]] : [change.before, change.after].map((value) => (value === null ? [money(change.defaultCents ?? group?.bidCents), "Default bid"] : [showValue(field, value)]));
    const problem = change.moved ? "This changed on Amazon since then. Discard this and make the change again." : change.problem;
    return `<tr role="row" class="has-note"><th scope="row" role="rowheader">${escapeHtml(change.campaign)}</th>${cell("Ad group", group?.name || "")}${cell("Keyword", about, { note: target?.kind || (change.usedBy === undefined ? "" : `Used by ${change.usedBy}`) })}${cell("Change", field === "default_bid" ? "Bid" : LABELS[field])}
      ${cell("Now", before[0], { note: before[1], isNum: true })}${cell("New", after[0], { note: [after[1], change.isLarge ? "More than double" : ""].filter(Boolean).join(". "), strong: true, isNum: true })}
      ${(month ? metrics(month) : METRIC_HEADS.map(([label]) => [label, ""])).map(([label, value]) => cell(label, value.replace(/^No .*/, "–"), { isNum: true })).join("")}
      <td role="cell" class="ads-row-actions"><span>${canSend(change) ? `<button type="button" class="catalog-button is-primary" data-ads-action="review" data-change="${id}" aria-label="Review and confirm: ${named}">Confirm</button>` : ""}<button type="button" class="catalog-button" data-ads-action="discard" data-change="${id}" aria-label="Discard: ${named}">Discard</button></span></td></tr>
      <tr role="row" class="ads-note-row"><td role="cell" colspan="${7 + METRIC_HEADS.length}"><div>${problem ? `<p class="catalog-error">${escapeHtml(problem)}</p>` : ""}${change.plan ? `<p class="ads-reason">${escapeHtml(planSummary(change.plan))}</p>` : ""}<p class="ads-reason"><strong>${escapeHtml((preparedBy || "Prepared").split("@")[0])}</strong> <span class="catalog-muted">${formatTime(createdAt)}</span>${reason ? ` ${escapeHtml(reason)}` : ""}</p></div></td></tr>`;
  }
  function waitingCard(changes) {
    const sendable = changes.filter((change) => canSend(change) && !isNewCampaign(change)).length;
    const heads = [["Campaign"], ["Ad group"], ["Keyword"], ["Change"], ["Now", "", true], ["New", "", true], ...METRIC_HEADS.map(([label, full]) => [label, `${full || label}, last 30 days`, true])];
    return `<section class="catalog-card amazon-waiting" data-ads-waiting tabindex="-1"><div class="ads-waiting-top"><div><h2>${changes.length === 1 ? "1 change waiting" : `${changes.length} changes waiting`}</h2><p class="catalog-muted">Nothing here has been sent to Amazon. Results are for the last 30 days.${controls.canConfirm ? "" : " Your sign-in can't confirm ad changes, so someone who can has to review them."}</p></div>
      ${changes.length > 1 ? `<div class="catalog-actions">${sendable > 1 ? `<button type="button" class="catalog-button is-primary" data-ads-action="review-all">Review and confirm all</button>` : ""}<button type="button" class="catalog-button" data-ads-action="discard-all">Discard all</button></div>` : ""}</div>
      <div class="catalog-table-wrap"><table class="catalog-table ads-waiting" role="table" aria-label="Changes waiting"><thead role="rowgroup"><tr role="row">${heads.map(([label, title, isNum]) => `<th scope="col" role="columnheader"${isNum ? ' class="is-num"' : ""}${title ? ` title="${title}"` : ""}>${label}</th>`).join("")}<th scope="col" role="columnheader"><span class="catalog-visually-hidden">Confirm or discard</span></th></tr></thead><tbody role="rowgroup">${changes.map(waitingRows).join("")}</tbody></table></div></section>`;
  }

  /** One review for every change on the list that can be sent. */
  function openReviewAll() {
    const all = waiting();
    // Lower budgets go first, so they make room under the daily limit.
    const growth = (change) => (change.itemId || change.totalAfter === undefined ? 0 : change.totalAfter - change.totalBefore);
    // A new campaign is reviewed by itself.
    const newCampaigns = all.filter(isNewCampaign).length;
    const changes = all.filter((change) => canSend(change) && !isNewCampaign(change)).sort((first, second) => growth(first) - growth(second));
    if (!changes.length) return;
    const large = changes.filter((change) => change.isLarge);
    const direction = (change) => (change.after ?? change.defaultCents ?? 0) - (change.before ?? change.defaultCents ?? 0);
    const counted = (name, test) => [name, changes.filter(test).length];
    const budgets = changes.filter((change) => !change.itemId && change.totalAfter !== undefined);
    const total = budgets.reduce((sum, change) => sum + growth(change), controls.totalCents);
    const leftOut = all.length - changes.length - newCampaigns;
    const rows = [
      counted("Bids raised", (change) => isBid(change.field) && direction(change) > 0), counted("Bids lowered", (change) => isBid(change.field) && direction(change) <= 0),
      counted("Budgets raised", (change) => change.field === "budget" && direction(change) > 0), counted("Budgets lowered", (change) => change.field === "budget" && direction(change) < 0),
      counted("Campaigns paused", (change) => change.field === "state" && change.after === "PAUSED"), counted("Campaigns restarted", (change) => change.field === "state" && change.after === "ENABLED"),
      counted("Negative keywords added", (change) => change.field === "negative" && change.after === "ADDED"), counted("Negative keywords removed", (change) => change.field === "negative" && change.after === "REMOVED"),
      counted("Keywords paused", (change) => change.field === "target_state" && change.after === "PAUSED"), counted("Keywords restarted", (change) => change.field === "target_state" && change.after === "ENABLED"),
    ].filter(([, number]) => number).map(([label, number]) => [label, String(number)]);
    const noun = changes.length === 1 ? "1 change" : `${changes.length} changes`;
    const dialog = openDialog(`Send ${noun} to Amazon?`, `${factTable("Changes", [...rows, ...(budgets.length ? [["All budgets now", `${money(controls.totalCents)} a day`], ["All budgets after", `${money(total)} a day`], ["Your limit", `${money(controls.limitCents)} a day`]] : [])])}
      ${leftOut ? `<p>${leftOut === 1 ? "1 change is" : `${leftOut} changes are`} left out, because of the problem shown in the list.</p>` : ""}
      ${newCampaigns ? `<p>${newCampaigns === 1 ? "The new campaign needs" : "New campaigns need"} a separate review.</p>` : ""}
      ${total > controls.limitCents && total > controls.totalCents ? '<p class="catalog-error">Together these go above your daily limit. The app stops at the limit and does not send the rest of the higher budgets.</p>' : ""}
      <p>This changes real ad spending right away.</p>
      ${large.length ? `${factTable("More than double", large.map((change) => [[change.campaign, change.item].filter(Boolean).join(", "), `${showBid(change, change.before)} to ${showBid(change, change.after)}`]))}<label class="amazon-review-check"><input type="checkbox" data-large-change /> ${large.length === 1 ? "This amount is" : "These amounts are"} right.</label>` : ""}`, `Confirm and send ${changes.length === 1 ? "it" : `all ${changes.length}`}`, '[data-ads-action="review-all"]', async (_, close) => {
      close({ focus: false });
      await sendAll(changes.map(({ id }) => id), large.map(({ id }) => id));
    });
    needTick(dialog);
  }
  async function sendAll(ids, largeIds) {
    message = "";
    const answers = [];
    for (let from = 0; from < ids.length; from += SENT_AT_ONCE) {
      const part = ids.slice(from, from + SENT_AT_ONCE);
      const result = await run({ title: "Sending Changes", description: "Reading the current values once more, then sending the changes one by one. Keep this page open.", progressLabel: `Sending ${from + 1} to ${from + part.length} of ${ids.length}...`, failure: "Unable to send the changes. The change log shows which ones Amazon got.", focus: "[data-ads-log]", onFailure: () => reload() }, { action: "confirmChanges", ids: part, confirmed: true, largeIds: largeIds.filter((id) => part.includes(id)) });
      if (!result) return;
      take(result);
      answers.push(...result.results);
      if (result.stopped) break;
    }
    // The newest reading knows more than the answer to each send.
    const settled = answers.map((answer) => ({ ...answer, ...(controls.changes.find((entry) => entry.id === answer.id) || {}) }));
    const good = settled.filter(({ status }) => ["applied", "accepted"].includes(status));
    const showing = settled.filter(({ status }) => status === "applied").length;
    const bad = settled.filter((entry) => !good.includes(entry));
    const unsent = ids.length - answers.length;
    message = `${good.length} of ${ids.length} changes sent.${showing < good.length ? ` Amazon does not show ${good.length - showing} of them yet. Refresh the page in a few minutes to check.` : ""}`;
    render();
    if (bad.length || unsent) showError(new Error([bad.length ? `${bad.length === 1 ? "1 change was" : `${bad.length} changes were`} not made, or the result is unknown. ${[...new Set(bad.map((entry) => entry.message).filter(Boolean))].slice(0, 3).join(" ")}` : "", unsent ? `${unsent === 1 ? "1 more was" : `${unsent} more were`} not sent, because Amazon stopped answering. They are still waiting.` : ""].filter(Boolean).join(" ")), "Unable to send every change.");
    else view.querySelector("[data-ads-log]")?.focus({ preventScroll: true });
  }
  function openDiscardAll() {
    const ids = waiting().map(({ id }) => id);
    openDialog(`Discard ${ids.length} changes?`, "<p>They leave the waiting list and nothing changes on Amazon. The change log keeps them as discarded.</p>", `Discard all ${ids.length}`, '[data-ads-action="discard-all"]', async (_, close) => {
      close({ focus: false });
      const result = await run({ title: "Discarding Changes", description: "Removing these changes from the waiting list. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to discard the changes.", focus: '[data-ads-action="discard-all"]' }, { action: "discardChanges", ids });
      if (result) { take(result); message = ""; render(); view.querySelector("[data-ads-log]")?.focus({ preventScroll: true }); }
    });
  }

  /** One finished change in the log. The reason and any message from Amazon get a row of their own, in full. */
  function logRows(change) {
    const { field, status, before, after, confirmedAt, createdAt, confirmedBy, preparedBy, id } = change;
    const [label, tone] = isIncomplete(change) ? ["Not complete", "bad"] : STATUS[status];
    const canFinish = isNewCampaign(change) && status === "failed" && controls.canConfirm;
    const canUndo = status === "applied" && field !== "limit" && currentValue(change) === after;
    const { target, group } = aboutOf(change);
    const cell = (name, value, note = "") => `<td role="cell" data-label="${name}">${value || note ? `<span>${escapeHtml(value)}${note ? `<span class="catalog-sku">${escapeHtml(note)}</span>` : ""}</span>` : ""}</td>`;
    const notes = `${reasonOf(change)}${change.message ? `<p class="ads-reason">${escapeHtml(change.message)}</p>` : ""}`;
    return `<tr role="row"${notes ? ' class="has-note"' : ""}><th scope="row" role="rowheader">${formatTime(confirmedAt || createdAt)}${confirmedBy || preparedBy ? `<span class="catalog-sku" title="${escapeHtml(confirmedBy || preparedBy)}">by ${escapeHtml((confirmedBy || preparedBy).split("@")[0])}</span>` : ""}</th>
      ${cell("Campaign", change.campaign || "All campaigns", group?.name)}${cell("Keyword", target?.name || (field === "default_bid" ? "" : change.item) || "", target?.kind)}${cell("Change", LABELS[field])}${cell("Before", showValue(field, before))}
      <td role="cell" data-label="After"><strong>${escapeHtml(showValue(field, after))}</strong></td><td role="cell" data-label="Result"><span class="catalog-pill is-${tone}">${field === "limit" ? "Saved" : label}</span></td>
      <td role="cell" class="ads-row-actions">${canUndo ? `<button type="button" class="catalog-button" data-ads-action="undo" data-change="${id}">Change back</button>` : ""}${canFinish ? `<button type="button" class="catalog-button" data-ads-action="finish" data-change="${id}" aria-label="${isIncomplete(change) ? "Finish" : "Try again"}: ${escapeHtml(change.campaign)}">${isIncomplete(change) ? "Finish" : "Try again"}</button>` : ""}</td></tr>${notes ? `<tr role="row" class="ads-note-row"><td role="cell" colspan="8">${notes}</td></tr>` : ""}`;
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
      return [...reported, ...idle];
    },
    /** The budget cell and the last cell of a campaign's row. */
    cells(id) {
      const campaign = find(id);
      if (!campaign) return ['<td role="cell" data-label="Daily budget"></td>', '<td role="cell" class="ads-row-actions"></td>'];
      const name = escapeHtml(campaign.name);
      const rule = campaign.ruleBudgetCents && campaign.ruleBudgetCents !== campaign.budgetCents ? `<span class="catalog-sku">${money(campaign.ruleBudgetCents)} with a budget rule</span>` : "";
      if (campaign.ended) return [`<td role="cell" data-label="Daily budget" class="is-num"><span>${money(campaign.budgetCents)}${rule}</span></td>`, '<td role="cell" class="ads-row-actions"></td>'];
      return [`<td role="cell" data-label="Daily budget" class="is-num"><span><button type="button" class="ads-budget" data-ads-action="budget" data-campaign="${escapeHtml(id)}" aria-label="Change daily budget of ${name}, now ${money(campaign.budgetCents)}">${money(campaign.budgetCents)}</button>${rule}</span></td>`,
        `<td role="cell" class="ads-row-actions"><button type="button" class="catalog-button" data-ads-action="state" data-campaign="${escapeHtml(id)}" aria-label="${campaign.state === "ENABLED" ? "Pause" : "Restart"} ${name}">${campaign.state === "ENABLED" ? "Pause" : "Restart"}</button></td>`];
    },
    stateLabel(id) { const campaign = find(id); return campaign ? ` · ${campaign.ended ? "Ended" : campaign.state === "ENABLED" ? "Running" : "Paused"}` : ""; },
    banner() {
      if (failure) return `<div class="catalog-notices" role="alert"><p>Budgets and campaign status could not be read, so ads can't be changed right now. ${escapeHtml(failure)}</p><button type="button" class="catalog-button" data-ads-action="retry">Try again</button></div>`;
      const changes = waiting();
      return `${message ? `<p class="amazon-edit-message" role="status">${escapeHtml(message)}</p>` : ""}${changes.length ? waitingCard(changes) : ""}`;
    },
    limit() {
      if (!controls) return failure ? "" : '<p class="ads-intro" role="status">Reading budgets from Amazon...</p>';
      return `<div class="ads-limit"><p>Running campaigns can use <strong>${money(controls.totalCents)}</strong> a day.${controls.limitCents ? ` Your limit is <strong>${money(controls.limitCents)}</strong>.` : ""}</p>${controls.canConfirm && controls.limitCents ? '<button type="button" class="catalog-button" data-ads-action="limit">Change limit</button>' : ""}</div>`;
    },
    log() {
      if (!controls) return "";
      const changes = controls.changes.filter((change) => change.status !== "ready");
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
      if (action === "undo") await prepare({ campaignId: change.campaignId, itemId: change.itemId, field: change.field, value: change.before, focus: `[data-change="${changeId}"]` });
      if (action === "review") openReview(changeId);
      if (action === "finish") openNewCampaign(change);
      if (action === "review-all") openReviewAll();
      if (action === "discard-all") openDiscardAll();
      if (action === "discard") {
        const result = await run({ title: "Discarding Change", description: "Removing this change from the waiting list. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to discard the change.", focus: "[data-ads-log]" }, { action: "discardChange", id: changeId });
        if (result) { take(result); message = ""; render(); view.querySelector("[data-ads-log]")?.focus({ preventScroll: true }); }
      }
      if (action === "limit") {
        const currentCents = controls.limitCents;
        openAmount({
          title: "Change total daily limit", text: "The app refuses a restart or a higher budget that would take all running campaigns above this. It does not limit changes made in Amazon's campaign manager.", label: "Limit per day in dollars", cents: currentCents, submitLabel: "Save limit", focus: '[data-ads-action="limit"]',
          onAmount: async (limitCents) => {
            const result = await run({ title: "Saving Limit", description: "Saving your total daily budget limit. Nothing changes on Amazon.", progressLabel: "Saving...", failure: "Unable to save the limit.", focus: '[data-ads-action="limit"]' }, { action: "setLimit", limitCents, currentCents });
            if (result) { take(result); message = ""; render(); view.querySelector('[data-ads-action="limit"]')?.focus({ preventScroll: true }); }
          },
        });
      }
    },
  };
}
