// Pausing, restarting, budget, and bid changes on the Amazon Ads page: the buttons, the
// review before anything is sent, the daily limit, and the change log.

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const formatTime = (value) => new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const STATUS = {
  ready: ["Waiting for Confirm", "draft"], sending: ["Sending", "draft"], accepted: ["Sent, not showing yet", "draft"], applied: ["On Amazon", "good"],
  failed: ["Not changed", "bad"], unknown: ["Result unknown", "bad"], discarded: ["Discarded", "neutral"],
};
const LABELS = { state: "Status", target_state: "Status", budget: "Daily budget", limit: "Total daily limit", bid: "Bid", default_bid: "Default bid" };
const isBid = (field) => ["bid", "default_bid"].includes(field);
// A keyword without its own bid uses its ad group's default bid.
const isState = (field) => ["state", "target_state"].includes(field);
const showValue = (field, value) => (isState(field) ? (value === "ENABLED" ? "Running" : "Paused") : value === null ? "Default bid" : money(value));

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
    if (field === "bid") return findTarget(itemId)?.bidCents;
    if (field === "default_bid") return findGroup(itemId)?.bidCents;
    if (field === "target_state") return findTarget(itemId)?.state;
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
    const focus = `[data-change="${id}"]`;
    const forItem = Boolean(change.itemId);
    const dialog = openDialog("Send this change to Amazon?", `${facts(change)}${reasonOf(change)}
      <p>${change.field === "target_state" && change.after === "PAUSED" ? "The bid and results stay, and you can restart it here." : forItem ? "This changes real ad spending right away." : "This changes real ad spending right away. Amazon averages budgets over the month, so a single day can cost more."}</p>
      ${change.isLarge ? `<label class="amazon-review-check"><input type="checkbox" data-large-change /> This is more than double the ${isBid(change.field) ? "bid" : "budget"}. The amount is right.</label>` : ""}`, "Confirm and send", focus, async (_, close) => {
      const largeChange = Boolean(tick?.checked);
      close({ focus: false });
      const result = await run({ title: "Sending Change", description: "Reading the current value once more, then sending only this change.", progressLabel: "Sending to Amazon...", failure: "Unable to send the change.", focus: "[data-ads-log]", onFailure: () => reload() }, { action: "confirmChange", id, confirmed: true, largeChange });
      if (!result) return;
      take(result);
      const status = controls.changes.find((entry) => entry.id === id)?.status || result.status;
      message = status === "applied" ? `Amazon now shows ${forItem ? change.item : change.campaign} with the new ${isState(change.field) ? "status" : "value"}.` : status === "accepted" ? "Amazon accepted the change but does not show it yet. Reload the page in a few minutes to check." : "";
      render();
      if (["failed", "unknown"].includes(status)) showError(new Error(`${status === "unknown" ? "It is not clear whether Amazon got this change. The app checks before anything is sent again." : ""} ${result.message || ""}`.trim()), "Unable to send the change.");
      else if (!result.controls) await reload();
    });
    const tick = dialog.querySelector("[data-large-change]");
    if (tick) {
      const send = dialog.querySelector('[type="submit"]');
      send.disabled = true;
      tick.addEventListener("change", () => { send.disabled = !tick.checked; });
    }
  }

  const reasonOf = ({ reason, preparedBy }) => (reason ? `<p class="ads-reason"><strong>${escapeHtml(preparedBy || "Reason")}:</strong> ${escapeHtml(reason)}</p>` : "");
  const factTable = (caption, rows) => `<table class="ads-facts"><caption>${caption}</caption><tbody>${rows.map(([label, value, isNew]) => `<tr><th scope="row">${label}</th><td>${isNew ? `<strong>${escapeHtml(value)}</strong>` : escapeHtml(value)}</td></tr>`).join("")}</tbody></table>`;
  /** The keyword or other target, and the ad group, that a change is about, while Amazon still lists them. */
  function aboutOf({ field, itemId }) {
    const target = ["bid", "target_state"].includes(field) ? findTarget(itemId) : null;
    return { target, group: findGroup(target ? target.adGroupId : itemId) };
  }
  /** A waiting change and the last 30 days of what it is about, one fact per row. */
  function facts(change) {
    const { field, before, after, itemId } = change;
    const { target, group } = aboutOf(change);
    const isKeyword = !target || ["Broad match", "Phrase match", "Exact match"].includes(target.kind);
    const noun = isKeyword ? "Keyword" : "Target";
    const what = isBid(field) ? (field === "bid" ? "bid" : "default bid") : field === "budget" ? "daily budget" : "status";
    const show = (value) => (value === null ? `${money(change.defaultCents ?? group?.bidCents)} (default bid)` : showValue(field, value));
    const month = results(change);
    return `<div class="ads-fact-tables">${factTable("Change", [
      ["Campaign", change.campaign],
      ...(group ? [["Ad group", group.name]] : []),
      ...(target ? [[noun, target.name], ...(target.kind ? [[`${noun} type`, target.kind]] : [])] : itemId && field !== "default_bid" ? [["Keyword", change.item]] : []),
      ...(change.usedBy === undefined ? [] : [["Keywords using it", String(change.usedBy)]]),
      [`Current ${what}`, show(before)], [`New ${what}`, show(after), true],
      ...(itemId || change.totalAfter === undefined ? [] : [["All budgets now", `${money(change.totalBefore)} a day`], ["All budgets after", `${money(change.totalAfter)} a day`], ["Your limit", `${money(controls.limitCents)} a day`]]),
    ])}${month ? factTable("Last 30 days", [
      ["Spend", money(month.spendCents)], ["Ad sales", money(month.salesCents)], ["Orders", month.orders.toLocaleString("en-US")],
      ["ACOS", month.salesCents ? `${((month.spendCents / month.salesCents) * 100).toFixed(1)}%` : "No sales"], ["ROAS", month.spendCents ? (month.salesCents / month.spendCents).toFixed(2) : "No spend"],
      ["Clicks", month.clicks.toLocaleString("en-US")], ["Cost per click", month.clicks ? money(month.spendCents / month.clicks) : "No clicks"],
      ["Click-through rate", month.impressions ? `${((month.clicks / month.impressions) * 100).toFixed(2)}%` : "No views"], ["Views", month.impressions.toLocaleString("en-US")],
    ]) : ""}</div>`;
  }
  const waitingItem = (change) => `<li class="amazon-change">${facts(change)}<p class="catalog-muted">Prepared ${formatTime(change.createdAt)}${change.preparedBy ? ` by ${escapeHtml(change.preparedBy)}` : ""}.</p>${reasonOf(change)}
    ${change.moved || change.problem ? `<p class="catalog-error">${escapeHtml(change.moved ? "This changed on Amazon since then. Discard this and make the change again." : change.problem)}</p>` : ""}
    <div class="catalog-actions">${controls.canConfirm && !change.moved && !change.problem ? `<button type="button" class="catalog-button is-primary" data-ads-action="review" data-change="${change.id}">Review and confirm</button>` : ""}<button type="button" class="catalog-button" data-ads-action="discard" data-change="${change.id}">Discard</button></div></li>`;
  /** One finished change in the log. The reason and any message from Amazon get a row of their own, in full. */
  function logRows(change) {
    const { field, status, before, after, confirmedAt, createdAt, confirmedBy, preparedBy, id } = change;
    const [label, tone] = STATUS[status];
    const canUndo = status === "applied" && field !== "limit" && currentValue(change) === after;
    const { target, group } = aboutOf(change);
    const cell = (name, value, note = "") => `<td role="cell" data-label="${name}">${value || note ? `<span>${escapeHtml(value)}${note ? `<span class="catalog-sku">${escapeHtml(note)}</span>` : ""}</span>` : ""}</td>`;
    const notes = `${reasonOf(change)}${change.message ? `<p class="ads-reason">${escapeHtml(change.message)}</p>` : ""}`;
    return `<tr role="row"${notes ? ' class="has-note"' : ""}><th scope="row" role="rowheader">${formatTime(confirmedAt || createdAt)}${confirmedBy || preparedBy ? `<span class="catalog-sku" title="${escapeHtml(confirmedBy || preparedBy)}">by ${escapeHtml((confirmedBy || preparedBy).split("@")[0])}</span>` : ""}</th>
      ${cell("Campaign", change.campaign || "All campaigns", group?.name)}${cell("Keyword", target?.name || (field === "default_bid" ? "" : change.item) || "", target?.kind)}${cell("Change", LABELS[field])}${cell("Before", showValue(field, before))}
      <td role="cell" data-label="After"><strong>${escapeHtml(showValue(field, after))}</strong></td><td role="cell" data-label="Result"><span class="catalog-pill is-${tone}">${field === "limit" ? "Saved" : label}</span></td>
      <td role="cell" class="ads-row-actions">${canUndo ? `<button type="button" class="catalog-button" data-ads-action="undo" data-change="${id}">Change back</button>` : ""}</td></tr>${notes ? `<tr role="row" class="ads-log-note"><td role="cell" colspan="8">${notes}</td></tr>` : ""}`;
  }

  return {
    take,
    fail(error) { failure = error.message; },
    reset() { controls = null; failure = ""; message = ""; root.querySelector(".ads-dialog")?.remove(); },
    find,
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
      const waiting = (controls?.changes || []).filter((change) => change.status === "ready");
      return `${message ? `<p class="amazon-edit-message" role="status">${escapeHtml(message)}</p>` : ""}${waiting.length ? `<section class="catalog-card catalog-section amazon-waiting"><h2>${waiting.length === 1 ? "1 change waiting" : `${waiting.length} changes waiting`}</h2><p class="catalog-muted">Nothing here has been sent to Amazon.${controls.canConfirm ? "" : " Your sign-in can't confirm ad changes, so someone who can has to review it."}</p><ul class="amazon-changes">${waiting.map(waitingItem).join("")}</ul></section>` : ""}`;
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
