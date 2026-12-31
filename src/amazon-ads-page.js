import { fetchAmazonAds, runAmazonAdsAction } from "./amazon-ads-api.js";
import { createAmazonAdsControls, isBlocked, readNegative } from "./amazon-ads-controls.js";
import { createAmazonAdsDashboard } from "./amazon-ads-dashboard.js";
import { createAmazonAdsPositions } from "./amazon-ads-positions.js";
import { createAmazonAdsSales } from "./amazon-ads-sales.js";
import { AMAZON_ADS_PAGES, readAmazonAdsPage } from "./app-routes.js";
import { createPhotoViewer } from "./photo-viewer.js";
import { isAuthenticationError, runAuthenticatedRequest } from "./authenticated-request.js";

const CHECK_INTERVAL_MS = 60_000;
// A campaign can have over a hundred keywords, and the search terms come after them.
const SHORT_BID_COUNT = 10;
const SUGGESTIONS_AT_ONCE = 20;
const AD_TYPES = { SPONSORED_PRODUCTS: "Sponsored Products", SPONSORED_BRANDS: "Sponsored Brands", SPONSORED_DISPLAY: "Sponsored Display", SPONSORED_TELEVISION: "Sponsored TV" };
const CONNECTION_PROBLEMS = {
  failed: "Amazon Ads was not connected. Try again. If it keeps failing, check that the return URL is saved in your Login with Amazon app.",
  "no-account": "That Amazon sign-in has no US ads account. Connect with the sign-in you use for your ads.",
};

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const money = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const count = (value) => value.toLocaleString("en-US");
const link = (href, label) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;

// Spend as a share of ad sales. Without sales there is no percentage to show.
export function acos({ spendCents, salesCents }) {
  return salesCents > 0 ? `${((spendCents / salesCents) * 100).toFixed(1)}%` : spendCents > 0 ? "No sales" : "";
}
export function filterSearchTerms(terms, { search = "", noOrders = false, campaigns = [] } = {}) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return terms.filter((term) => (!campaigns.length || campaigns.some(({ id }) => id === term.campaignId)) && (!noOrders || (term.spendCents > 0 && term.orders === 0)) && words.every((word) => `${term.term} ${term.campaign} ${term.adGroup}`.toLowerCase().includes(word)));
}
function formatDay(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function formatTime(value) {
  return new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * The pages of the Amazon Ads section. They share one reading of the results and of Amazon, so moving
 * between them is quick and keeps the period and the picked campaigns.
 */
export function createAmazonAdsPage({ root, onPage = () => {}, onToApprove = () => {}, getAccessToken, onAccessToken, onAuthenticationRequired = () => {}, dialogs = {}, navigate = (url) => window.location.assign(url) }) {
  root.innerHTML = '<section class="catalog-view ads-view" aria-label="Amazon Ads"></section>';
  const view = root.firstElementChild;
  // The large view sits beside the page, so a redraw does not close it.
  const photoViewer = createPhotoViewer({ root });
  let page = ""; // a key of AMAZON_ADS_PAGES
  let data = null;
  let loadError = "";
  let connectionProblem = "";
  let days = 30;
  let search = "";
  let noOrders = false;
  let showPaused = false;
  const pickedCampaigns = new Set();
  let allBids = false;
  // By target id. Null means Amazon has none for it.
  const suggestions = new Map();
  let wantedSuggestions = [];
  let suggestionProblem = "";
  let isSuggesting = false;
  let busy = false;
  let isLoading = false;
  let changesRead = 0; // how often a change brought a newer list with it
  let reloading = false; // the round arrow is working
  let appVersion = null; // what the server ran when this page was opened
  let isOutdated = false;
  let active = false;
  let epoch = 0;
  let timer = null;
  let countVersion = 0;
  let countedAt = 0;
  let isCounting = false;

  const send = (operation) => runAuthenticatedRequest((accessToken) => operation(accessToken), { accessToken: getAccessToken?.() || null, onAccessToken });

  const controls = createAmazonAdsControls({ root, view, run: (...options) => run(...options), reload: () => loadControls(), render: () => render(), showError: (...options) => dialogs.error?.(...options), results: monthResults, suggestion: (id) => suggestions.get(id) || null, onTake: setToApprove });

  /** The number in the menu. The changes on this page set it, and a background check does while they are not being read. */
  function setToApprove(number) {
    countVersion += 1;
    countedAt = Date.now();
    onToApprove(number);
  }
  // Runs on every page of the app, so a failure keeps the last number and never interrupts other work.
  async function refreshCount({ maxAgeMs = 0 } = {}) {
    if (isCounting || (maxAgeMs && Date.now() - countedAt < maxAgeMs)) return;
    const requestEpoch = epoch;
    const requestVersion = countVersion;
    isCounting = true;
    try {
      const { toApprove } = await send((accessToken) => runAmazonAdsAction({ action: "countToApprove", accessToken }));
      // A change confirmed while this was loading must not be counted again.
      if (requestEpoch === epoch && requestVersion === countVersion) setToApprove(toApprove || 0);
    } catch { /* The next check tries again. */ }
    finally { if (requestEpoch === epoch) isCounting = false; }
  }

  // Total sales come from the app's own records, so they are read apart from the ad results.
  const ownRequests = {
    view,
    request: (payload) => send((accessToken) => runAmazonAdsAction({ ...payload, accessToken })),
    onAuthenticationError: (error) => { if (!isAuthenticationError(error)) return false; onAuthenticationRequired(error.message); return true; },
  };
  const sales = createAmazonAdsSales(ownRequests);
  // Everything on the dashboard is saved in the app, so it works while Amazon does not answer.
  const dashboard = createAmazonAdsDashboard({ ...ownRequests, run: (...options) => run(...options) });
  // Also saved in the app. Amazon's own sign-in has no part in it.
  const positions = createAmazonAdsPositions({ ...ownRequests, run: (...options) => run(...options) });
  const loadPositions = (options) => { if (page === "positions" && ["connected", "reconnect_required"].includes(data?.state)) void positions.load(options); };
  const loadDashboard = () => { if (page === "dashboard" && ["connected", "reconnect_required"].includes(data?.state)) void dashboard.load(); };
  const loadSales = (options) => { if (page === "sales" && data?.state === "connected" && data.periods) void sales.load({ from: period().startDate, to: period().endDate }, options); };

  /** The last 30 days for what a change is about, or null when there are no results for it. */
  function monthResults({ field, campaignId, itemId }) {
    const month = data?.periods?.find((entry) => entry.days === 30);
    if (field === "negative" && month) {
      const negative = readNegative({ campaignId, itemId });
      const blocked = month.searchTerms.filter((term) => term.campaignId === campaignId && (!negative.adGroupId || controls.groupName(negative.adGroupId) === term.adGroup) && isBlocked(term.term, negative));
      return Object.fromEntries(["spendCents", "salesCents", "orders", "clicks", "impressions"].map((name) => [name, blocked.reduce((sum, term) => sum + term[name], 0)]));
    }
    if (!month || ["default_bid", "new_campaign", "new_target", "group_state", "product_state"].includes(field) || (["bid", "target_state"].includes(field) && !month.targets)) return null;
    return (["bid", "target_state"].includes(field) ? month.targets.find(({ id }) => id === itemId) : month.campaigns.find(({ id }) => id === campaignId)) || { spendCents: 0, salesCents: 0, orders: 0, clicks: 0, impressions: 0 };
  }

  // While Amazon prepares a report, look for it once a minute. The hourly job also collects it.
  function scheduleCheck() {
    clearTimeout(timer);
    if (!active || !data?.pending) return;
    timer = setTimeout(async () => {
      const requestEpoch = epoch;
      try {
        const next = await send((accessToken) => runAmazonAdsAction({ action: "check", accessToken }));
        if (requestEpoch !== epoch) return;
        data = next;
        render();
        loadSales();
      } catch (error) {
        if (requestEpoch !== epoch) return;
        if (isAuthenticationError(error)) { onAuthenticationRequired(error.message); return; }
      }
      scheduleCheck();
    }, CHECK_INTERVAL_MS);
  }

  async function load() {
    const requestEpoch = epoch;
    isLoading = true;
    try { await readAll(requestEpoch); } finally { if (requestEpoch === epoch) isLoading = false; }
  }
  async function readAll(requestEpoch) {
    try {
      const next = await send((accessToken) => fetchAmazonAds({ accessToken }));
      if (requestEpoch !== epoch) return;
      data = next;
      loadError = "";
    } catch (error) {
      if (requestEpoch !== epoch) return;
      if (isAuthenticationError(error)) { onAuthenticationRequired(error.message); return; }
      loadError = error.message;
    }
    render();
    scheduleCheck();
    if (!loadError) { loadSales({ fresh: true }); loadDashboard(); loadPositions({ fresh: true }); }
    if (data?.state === "connected") await loadControls();
  }

  /** The round arrow: reads the page again, with the campaigns, bids, and waiting changes as they are now. */
  async function reload() {
    if (reloading) return;
    const requestEpoch = epoch;
    reloading = true;
    render();
    await load();
    if (requestEpoch !== epoch) return;
    const focusLost = document.activeElement === document.body;
    reloading = false;
    render();
    if (focusLost) view.querySelector('[data-action="reload"]')?.focus({ preventScroll: true });
  }

  // The round arrow reads new numbers, but only a reload in the browser brings new code.
  function takeVersion({ appVersion: version }) {
    if (!version) return;
    appVersion ??= version;
    isOutdated = version !== appVersion;
  }

  // Read apart from the results, so the page still shows them when Amazon does not answer.
  async function loadControls() {
    const requestEpoch = epoch;
    const readBefore = changesRead;
    // An answer from before a change must not bring that change back.
    const isOld = () => requestEpoch !== epoch || readBefore !== changesRead;
    try {
      const result = await send((accessToken) => runAmazonAdsAction({ action: "controls", accessToken }));
      if (isOld()) return;
      controls.take(result);
      takeVersion(result);
      for (const [id, found] of Object.entries(controls.bids().suggestions || {})) suggestions.set(id, found);
    } catch (error) {
      if (isOld()) return;
      if (isAuthenticationError(error)) { onAuthenticationRequired(error.message); return; }
      controls.fail(error);
    }
    render();
  }

  async function run({ title, description, progressLabel, failure, focus, onFailure }, payload) {
    if (busy) return null;
    const requestEpoch = epoch;
    busy = true;
    dialogs.start?.({ title, description, progressLabel });
    try {
      const result = await send((accessToken) => runAmazonAdsAction({ ...payload, accessToken }));
      if (requestEpoch !== epoch) return null;
      dialogs.close?.();
      if (result.controls) changesRead += 1;
      takeVersion(result);
      return result;
    } catch (error) {
      if (requestEpoch !== epoch) return null;
      if (isAuthenticationError(error)) { dialogs.close?.(); onAuthenticationRequired(error.message); return null; }
      dialogs.error?.(error, failure);
      dialogs.onClose?.(() => { const target = view.querySelector(focus); if (target) target.focus(); else view.querySelector("h1").focus({ preventScroll: true }); });
      void onFailure?.();
      return null;
    } finally {
      if (requestEpoch === epoch) busy = false;
    }
  }
  function show(next, focus) {
    if (!next) return;
    data = next;
    render();
    loadSales();
    scheduleCheck();
    view.querySelector(focus)?.focus();
  }
  async function connect() {
    connectionProblem = "";
    const result = await run({ title: "Connecting Amazon Ads", description: "Opening Amazon so you can approve the connection.", progressLabel: "Opening Amazon...", failure: "Unable to connect Amazon Ads.", focus: '[data-action="connect"]' }, { action: "connect" });
    if (result?.authorizeUrl) navigate(result.authorizeUrl);
  }

  // Amazon returns to this page with the result in the address.
  function takeConnectionResult() {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("connection");
    if (!result) return;
    url.searchParams.delete("connection");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    // Shown on the page because the startup dialog is still using the shared dialog.
    connectionProblem = CONNECTION_PROBLEMS[result] || "";
  }

  function setupCard() {
    return `<section class="catalog-card catalog-section ads-setup"><h2>Amazon needs to approve this app first</h2>
      <p>Ads use a different Amazon connection than orders and listings. Once it is set up, these pages show your spend, ad sales, and search terms, and can pause campaigns and change budgets and bids.</p>
      <ol>
        <li>Open ${link("https://developer.amazon.com/loginwithamazon/console/site/lwa/overview.html", "Login with Amazon")} and create a security profile named Thankful For You. It asks for a privacy notice link.</li>
        <li>In that profile, open Web Settings and add this under Allowed Return URLs: <code>${escapeHtml(data.returnUrl)}</code></li>
        <li>${link("https://advertising.amazon.com/partner-network/register-api", "Request API access")} as a direct advertiser, with the same email you used in step 1.</li>
        <li>When Amazon's approval email arrives, open its link and choose the security profile from step 1.</li>
        <li>In Vercel, add the profile's Client ID as <code>AMAZON_ADS_CLIENT_ID</code> and its Client Secret as <code>AMAZON_ADS_CLIENT_SECRET</code>, then redeploy. A Connect button appears here.</li>
      </ol></section>`;
  }
  function connectCard(title, text) {
    return `<section class="catalog-card catalog-section ads-setup"><h2>${title}</h2><p>${text}</p><button type="button" class="catalog-button is-primary" data-action="connect">Connect Amazon Ads</button></section>`;
  }
  function accountCard() {
    return `<section class="catalog-card catalog-section ads-setup"><h2>Choose your ads account</h2><p>Your Amazon sign-in can open more than one US ads account.</p><div class="catalog-actions">${data.accounts.map((account) => `<button type="button" class="catalog-button" data-account="${escapeHtml(account.id)}">${escapeHtml(account.name)}</button>`).join("")}</div></section>`;
  }

  const metricHeads = '<th scope="col" role="columnheader" class="is-num">Spend</th><th scope="col" role="columnheader" class="is-num">Ad sales</th><th scope="col" role="columnheader" class="is-num">ACOS</th><th scope="col" role="columnheader" class="is-num">Orders</th><th scope="col" role="columnheader" class="is-num">Clicks</th><th scope="col" role="columnheader" class="is-num">Views</th>';
  const metricCells = (row) => [["Spend", money(row.spendCents)], ["Ad sales", money(row.salesCents)], ["ACOS", acos(row)], ["Orders", count(row.orders)], ["Clicks", count(row.clicks)], ["Views", count(row.impressions)]]
    .map(([label, value]) => `<td role="cell" data-label="${label}" class="is-num">${value}</td>`).join("");
  const table = (label, heads, rows, { lastHeads = "", hasMetrics = true } = {}) => `<div class="catalog-table-wrap"><table class="catalog-table" role="table" aria-label="${label}"><thead role="rowgroup"><tr role="row">${heads}${hasMetrics ? metricHeads : ""}${lastHeads}</tr></thead><tbody role="rowgroup">${rows}</tbody></table></div>`;
  const period = () => data.periods.find((entry) => entry.days === days);

  // A picked campaign that is not in the table any more must not hide anything.
  const picked = () => controls.rows(period().campaigns).filter(({ id }) => pickedCampaigns.has(id));

  const head = (label, title = "") => `<th scope="col" role="columnheader" class="is-num"${title ? ` title="${title}"` : ""}>${label}</th>`;
  const cell = (label, value, note = "") => `<td role="cell" data-label="${label}" class="is-num"><span>${value}${note ? `<span class="catalog-sku">${note}</span>` : ""}</span></td>`;
  // What the bid can be judged by: the price really paid per click, then what those clicks brought in.
  const bidMetricHeads = [["CPC", "Cost per click: the average price paid"], ["Spend"], ["Ad sales"], ["ROAS", "Return on ad spend: ad sales for each dollar spent"], ["Orders"], ["Clicks"], ["CTR", "Click-through rate: clicks as a share of views"], ["Views"]];
  const bidMetricCells = (row) => [
    row.clicks ? money(row.spendCents / row.clicks) : "", money(row.spendCents), money(row.salesCents),
    row.spendCents && row.salesCents ? [(row.salesCents / row.spendCents).toFixed(2), `${acos(row)} ACOS`] : acos(row),
    count(row.orders), count(row.clicks), row.impressions ? `${((row.clicks / row.impressions) * 100).toFixed(2)}%` : "", count(row.impressions),
  ].map((value, index) => (value === "" ? '<td role="cell"></td>' : cell(bidMetricHeads[index][0], ...[value].flat()))).join("");

  function bidRows(campaigns, targets) {
    const { adGroups, targets: bids } = controls.bids();
    const results = new Map((targets || []).map((row) => [row.id, row]));
    const paused = ({ state }) => (state === "PAUSED" ? "Paused" : "");
    const groups = campaigns.flatMap((campaign) => adGroups.filter(({ campaignId }) => campaignId === campaign.id).map((group) => ({ campaign, group, bids: bids.filter(({ adGroupId }) => adGroupId === group.id) })));
    const row = (title, notes, { campaign, group }, cells) => `<tr role="row"><th scope="row" role="rowheader"><span class="catalog-title">${escapeHtml(title)}</span><span class="catalog-sku">${escapeHtml(notes.filter(Boolean).join(" · "))}</span>${groups.length > 1 ? `<span class="catalog-sku">${escapeHtml(campaign.name)}, ${escapeHtml(group.name)}</span>` : ""}</th>${cells}</tr>`;
    const none = { spendCents: 0, salesCents: 0, orders: 0, clicks: 0, impressions: 0 };
    return [
      ...groups.map((entry) => ({ html: row("Default bid", [`Used by ${count(entry.bids.filter(({ bidCents }) => bidCents === null).length)} of ${count(entry.bids.length)}`, paused(entry.group) && "Ad group paused"], entry, `<td role="cell"></td><td role="cell" data-label="Bid" class="is-num">${controls.bidButton(entry.group, entry.group.name, true)}</td>${targets ? `<td role="cell" colspan="${bidMetricHeads.length}"></td>` : ""}<td role="cell"></td>`) })),
      ...groups.flatMap((entry) => entry.bids.map((bid) => ({ entry, bid, metrics: results.get(bid.id) || none })))
        .sort((a, b) => b.metrics.spendCents - a.metrics.spendCents || b.metrics.clicks - a.metrics.clicks || b.metrics.impressions - a.metrics.impressions || a.bid.name.localeCompare(b.bid.name))
        .map(({ entry, bid, metrics }) => {
          const name = [bid.name, bid.kind].filter(Boolean).join(", ");
          const isLoading = bid.suggestionTarget && !suggestions.has(bid.id) && !suggestionProblem;
          return { bid, html: row(bid.name, [bid.kind, paused(bid) || bid.delivery], entry, `<td role="cell" data-label="Suggested bid" class="is-num">${isLoading ? '<span class="catalog-muted">Reading...</span>' : controls.suggestedBid(bid, name)}</td><td role="cell" data-label="Bid" class="is-num">${controls.bidButton(bid, name)}</td>${targets ? bidMetricCells(metrics) : ""}${controls.targetAction(bid, name)}`) };
        }),
    ];
  }

  // Amazon allows few suggested bids at a time, so only the keywords on screen are asked for, most spend first.
  async function loadSuggestions() {
    if (isSuggesting) return;
    isSuggesting = true;
    const requestEpoch = epoch;
    while (wantedSuggestions.length && !suggestionProblem) {
      const itemIds = wantedSuggestions.slice(0, SUGGESTIONS_AT_ONCE);
      try {
        const { suggestions: found } = await send((accessToken) => runAmazonAdsAction({ action: "suggestBids", itemIds, accessToken }));
        if (requestEpoch !== epoch) return;
        for (const id of itemIds) suggestions.set(id, found[id] || null);
      } catch (error) {
        if (requestEpoch !== epoch) return;
        if (isAuthenticationError(error)) { isSuggesting = false; onAuthenticationRequired(error.message); return; }
        suggestionProblem = error.message;
      }
      if (data?.periods) renderBids(picked());
    }
    isSuggesting = false;
  }

  function renderBids(campaigns) {
    const node = view.querySelector("[data-bids]");
    // Without this, leaving the page would keep asking for the same suggested bids.
    if (!node) { wantedSuggestions = []; return; }
    const { problem, adGroups } = controls.bids();
    const { targets } = period();
    if (problem || !adGroups) { node.innerHTML = `<p class="catalog-empty">Bids could not be read from Amazon. ${escapeHtml(problem || "")}</p>`; return; }
    wantedSuggestions = [];
    if (!campaigns.length) { node.innerHTML = '<p class="catalog-empty">Click a campaign above to see its keywords and change bids.</p>'; return; }
    const rows = bidRows(campaigns, targets);
    const canShorten = rows.length > SHORT_BID_COUNT + 1;
    const shown = canShorten && !allBids ? rows.slice(0, SHORT_BID_COUNT) : rows;
    wantedSuggestions = shown.filter(({ bid }) => bid?.suggestionTarget && !suggestions.has(bid.id)).map(({ bid }) => bid.id);
    if (wantedSuggestions.length) void loadSuggestions();
    const missing = targets ? "" : `<p class="ads-intro">${data.targetError ? `Results per keyword are missing. ${escapeHtml(data.targetError)}` : "Results per keyword come with the next update from Amazon. Use Refresh to ask for it now."}</p>`;
    // Suggested bids arrive later, so keep the keyboard where it was.
    const focused = node.contains(document.activeElement) ? document.activeElement : null;
    const focusSelector = focused?.dataset.item ? `[data-ads-action="${focused.dataset.adsAction}"][data-item="${CSS.escape(focused.dataset.item)}"]${focused.hasAttribute("data-suggested") ? "[data-suggested]" : ":not([data-suggested])"}` : focused?.hasAttribute("data-all-bids") ? "[data-all-bids]" : "";
    const scrolled = node.querySelector(".catalog-table-wrap")?.scrollLeft || 0;
    node.innerHTML = missing + (suggestionProblem ? `<p class="ads-intro">Some suggested bids are missing. The app asks Amazon for them again every hour. ${escapeHtml(suggestionProblem)}</p>` : "") + (rows.length ? table("Keywords and bids", `<th scope="col" role="columnheader">Keyword</th>${head("Suggested bid", "What Amazon says similar ads win with, and its range")}${head("Bid")}${targets ? bidMetricHeads.map(([label, title]) => head(label, title)).join("") : ""}`, shown.map(({ html }) => html).join(""), { hasMetrics: false, lastHeads: '<th scope="col" role="columnheader"><span class="catalog-visually-hidden">Pause or restart</span></th>' }) + (canShorten ? `<div class="ads-more"><p class="catalog-muted">Showing ${count(shown.length)} of ${count(rows.length)}${targets && !allBids ? ", most spend first" : ""}.</p><button type="button" class="catalog-button" data-all-bids aria-expanded="${allBids}">${allBids ? "Show fewer" : "Show all"}</button></div>` : "") : '<p class="catalog-empty">Amazon lists no keywords for this.</p>');
    if (scrolled) node.querySelector(".catalog-table-wrap").scrollLeft = scrolled;
    if (focusSelector) node.querySelector(focusSelector)?.focus({ preventScroll: true });
  }
  function renderPicked() {
    const campaigns = picked();
    for (const row of view.querySelectorAll("[data-campaign-row]")) {
      const isPicked = pickedCampaigns.has(row.dataset.campaignRow);
      row.classList.toggle("is-picked", isPicked);
      row.querySelector("[data-pick]").setAttribute("aria-pressed", String(isPicked));
    }
    const node = view.querySelector("[data-picked]");
    if (node) node.innerHTML = campaigns.length ? `<p>Only from ${campaigns.map(({ name }) => `<strong>${escapeHtml(name)}</strong>`).join(", ")}. <a href="/amazon-ads/search-terms" data-ads-link="search-terms">See ${campaigns.length === 1 ? "its" : "their"} search terms</a></p><button type="button" class="catalog-button" data-all-campaigns>Clear</button>` : "";
    renderBids(campaigns);
  }

  const hasTerms = (id, { searchTerms } = period()) => searchTerms.some(({ campaignId }) => campaignId === id);
  /** Why a campaign has no search terms here, or "" when it has some. */
  function termNote(id) {
    if (hasTerms(id)) return "";
    if (period().searchTermCount > period().searchTerms.length) return "None in this list";
    return data.periods.some((entry) => hasTerms(id, entry)) ? "None in these days" : "No search terms yet";
  }
  function noTermsText() {
    if (!period().searchTerms.length) return "Amazon reported no search terms for these days.";
    const campaigns = picked();
    if (search.trim() || noOrders || !campaigns.length || campaigns.some(({ id }) => hasTerms(id))) return "No search terms match.";
    if (campaigns.length > 1) return "These campaigns have no search terms for these days.";
    return `${escapeHtml(campaigns[0].name)} has no search terms for these days.${controls.find(campaigns[0].id)?.state === "PAUSED" ? " It is paused, so its ads don't show." : ""}`;
  }

  function renderTerms() {
    const { searchTerms, searchTermCount } = period();
    const terms = filterSearchTerms(searchTerms.map((term) => ({ ...term, campaign: controls.find(term.campaignId)?.name || term.campaign })), { search, noOrders, campaigns: picked() });
    view.querySelector("[data-terms]").innerHTML = terms.length ? table("Search terms", '<th scope="col" role="columnheader">Search term</th><th scope="col" role="columnheader">Campaign</th>',
      terms.map((term) => `<tr role="row"><th scope="row" role="rowheader"><span class="catalog-title">${escapeHtml(term.term)}</span></th><td role="cell" data-label="Campaign"><span>${escapeHtml(term.campaign)}<span class="catalog-sku">${escapeHtml(term.adGroup)}</span></span></td>${metricCells(term)}</tr>`).join(""))
      : `<p class="catalog-empty">${noTermsText()}</p>`;
    view.querySelector("[data-count]").textContent = `Showing ${count(terms.length)} of ${count(searchTermCount)} search terms${searchTermCount > searchTerms.length ? `. Only the ${count(searchTerms.length)} with the most spend are listed.` : ""}`;
    view.querySelector("[data-no-orders]").setAttribute("aria-pressed", String(noOrders));
    const campaigns = picked();
    for (const box of view.querySelectorAll("[data-term-campaign]")) box.checked = box.dataset.termCampaign ? pickedCampaigns.has(box.dataset.termCampaign) : !campaigns.length;
    const choice = view.querySelector("[data-campaign-choice]");
    if (choice) choice.textContent = !campaigns.length ? "All campaigns" : campaigns.length === 1 ? campaigns[0].name : `${campaigns.length} campaigns`;
  }

  function campaignCard(campaigns) {
    const canChange = controls.hasControls();
    const pausedCount = campaigns.filter(({ id }) => controls.isPaused(id)).length;
    // A picked campaign stays, because its keywords show below and a click on its row removes it again.
    const shown = campaigns.filter(({ id }) => showPaused || !controls.isPaused(id) || pickedCampaigns.has(id));
    const pausedBox = pausedCount ? `<label class="ads-show-paused"><input type="checkbox" data-show-paused${showPaused ? " checked" : ""} /><span>Show paused campaigns (${count(pausedCount)})</span></label>` : "";
    const hiddenNote = shown.length < campaigns.length ? `<p class="ads-intro">${shown.length ? "" : "Every campaign is paused. "}The All campaigns row also counts the paused campaigns that are hidden.</p>` : "";
    const rows = shown.map((row) => {
      const [budget, action] = canChange ? controls.cells(row.id) : ["", ""];
      return `<tr role="row" data-campaign-row="${escapeHtml(row.id)}"><th scope="row" role="rowheader"><button type="button" class="catalog-title ads-pick" data-pick aria-pressed="false">${escapeHtml(row.name)}</button><span class="catalog-sku">${escapeHtml(AD_TYPES[row.adType] || row.adType)}${controls.stateLabel(row.id)}</span></th>${canChange ? controls.startCell(row.id) : ""}${budget}${metricCells(row)}${action}</tr>`;
    }).join("");
    const total = `<tr role="row" class="ads-all-row"><th scope="row" role="rowheader"><span class="catalog-title">All campaigns</span></th>${canChange ? '<td role="cell"></td><td role="cell"></td>' : ""}${metricCells(period().totals)}${canChange ? '<td role="cell"></td>' : ""}</tr>`;
    const heads = `<th scope="col" role="columnheader">Campaign</th>${canChange ? '<th scope="col" role="columnheader">Date Started</th><th scope="col" role="columnheader" class="is-num">Daily budget</th>' : ""}`;
    const lastHeads = canChange ? '<th scope="col" role="columnheader"><span class="catalog-visually-hidden">Change, pause, or restart</span></th>' : "";
    return `<section class="catalog-card"><div class="ads-heading-row"><h2 class="ads-heading">Campaigns</h2>${pausedBox}</div>${shown.length ? '<p class="ads-intro">Click a campaign to see its keywords and bids below. You can pick more than one.</p>' : ""}${hiddenNote}${controls.limit()}${campaigns.length ? table("Campaigns", heads, total + rows, { lastHeads }) : '<p class="catalog-empty">Amazon reported no campaign activity for these days.</p>'}</section>`;
  }

  function periodBar() {
    const { startDate, endDate } = period();
    return `<div class="ads-period"><div class="catalog-filters" role="group" aria-label="Period">${data.periods.map((entry) => `<button type="button" data-days="${entry.days}" aria-pressed="${entry.days === days}">Last ${entry.days} days</button>`).join("")}</div><p class="catalog-note">${formatDay(startDate)} to ${formatDay(endDate)}. Amazon can still adjust recent days.</p></div>`;
  }
  function campaignsPage() {
    return `${campaignCard(controls.rows(period().campaigns))}
      ${controls.hasControls() ? '<section class="catalog-card"><h2 class="ads-heading">Keywords and bids</h2><div class="ads-picked" data-picked></div><div class="ads-bids" data-bids></div></section>' : ""}`;
  }
  /** The dropdown that chooses whose search terms show. Nothing ticked means all campaigns. */
  const campaignMenu = (campaigns) => `<details class="ads-campaign-menu" data-campaign-menu><summary class="catalog-button"><span data-campaign-choice></span></summary><div class="ads-campaign-list" role="group" aria-label="Campaigns">${[{ id: "", name: "All campaigns" }, ...campaigns].map(({ id, name, note }) => `<label><input type="checkbox" data-term-campaign="${escapeHtml(id)}" /><span>${escapeHtml(name)}${note ? `<span class="catalog-sku">${note}</span>` : ""}</span></label>`).join("")}</div></details>`;
  function searchTermsPage() {
    // Every campaign Amazon has now, and an archived one only while it has search terms.
    const campaigns = controls.rows(period().campaigns).filter(({ id }) => controls.find(id) || hasTerms(id) || pickedCampaigns.has(id)).map((campaign) => ({ ...campaign, note: termNote(campaign.id) }));
    return `<section class="catalog-card"><h2 class="ads-heading">What shoppers searched for</h2><p class="ads-intro">What shoppers typed before they saw or clicked your ads.</p>
        <div class="catalog-toolbar"><label><span class="catalog-visually-hidden">Search these terms</span><input type="search" data-search placeholder="Search terms or campaigns" value="${escapeHtml(search)}" /></label>${campaigns.length > 1 || picked().length ? campaignMenu(campaigns) : ""}<div class="catalog-filters"><button type="button" data-no-orders aria-pressed="false">Spend but no orders</button></div></div>
        <div data-terms></div><p class="catalog-count" data-count role="status"></p></section>`;
  }
  const salesPage = () => (data.state === "connected" ? '<section class="catalog-card"><h2 class="ads-heading">All Amazon sales</h2><p class="ads-intro">With and without ads. Click a listing to see it week by week. Sales without ads are an estimate: Amazon credits an ad with everything of yours a shopper buys within 7 days of the click, also other listings.</p><div class="ads-sales" data-sales></div></section>' : "");
  const RESULT_PAGES = { "": campaignsPage, "search-terms": searchTermsPage, sales: salesPage };
  /** What a page shows once an ads account is connected. */
  function results() {
    if (page === "dashboard") return '<div class="ads-dashboard" data-dashboard></div>';
    if (page === "positions") return '<div class="ads-positions" data-positions></div>';
    if (page === "changes") return data.state === "connected" ? `${controls.waiting()}${controls.limit({ hasButtons: true })}${controls.log()}` : "";
    if (data.periods) return `${periodBar()}${RESULT_PAGES[page]()}`;
    return data.state === "connected" && !data.pending ? '<p class="catalog-empty">No results yet. Use Refresh to ask Amazon for the last 30 days.</p>' : "";
  }

  function render() {
    const connected = data?.state === "connected";
    // The change log and the dashboard do not use the report that Refresh asks for.
    const usesReport = !["changes", "dashboard", "positions"].includes(page);
    const isReport = ["", "search-terms"].includes(page);
    const status = !connected || !isReport ? "" : data.fetchedAt ? ` Updated ${escapeHtml(formatTime(data.fetchedAt))}.` : "";
    const body = !data ? (loadError ? '<button type="button" class="catalog-button ads-retry" data-action="reload">Try again</button>' : '<p class="catalog-empty" role="status">Loading Amazon Ads...</p>')
      : data.state === "not_configured" ? setupCard()
        : data.state === "not_connected" ? connectCard("Connect your ads account", "Sign in with the Amazon account you use for your ads. These pages show your results and let you pause campaigns and change budgets and bids. Nothing changes until you confirm it.")
          : data.state === "choose_account" ? accountCard()
            : `${data.state === "reconnect_required" ? connectCard("Connect Amazon Ads again", "Amazon stopped accepting the saved sign-in. Earlier results stay here.") : ""}${results()}`;
    const canChange = ["", "changes"].includes(page);
    const problems = [connectionProblem, loadError || (connected && !["dashboard", "positions"].includes(page) ? data.error : "")].filter(Boolean);
    // New numbers can arrive while the campaign menu is open.
    const isMenuOpen = view.querySelector("[data-campaign-menu]")?.open;
    const focusedBox = document.activeElement?.dataset?.termCampaign;
    const isNameFocused = view.querySelector("h1") === document.activeElement && view.contains(document.activeElement);
    view.innerHTML = `<header class="catalog-header"><div><div class="catalog-heading"><h1 tabindex="-1">${AMAZON_ADS_PAGES[page]}</h1><button type="button" class="orders-refresh-button" data-action="reload" aria-label="Refresh the page" title="Refresh the page: campaigns, bids, and changes as they are now" aria-busy="${reloading}"${reloading || !data ? " disabled" : ""}><svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></svg></button></div><p>Amazon Ads${data?.account ? ` for ${escapeHtml(data.account.name)}` : ""}.${canChange ? " Nothing is sent to Amazon until a change is confirmed." : ""}${status}</p></div>
      ${connected && usesReport ? `<div class="catalog-actions"><button type="button" class="catalog-button is-primary" data-action="refresh" title="Ask Amazon for new results for the last 30 days" ${data.pending ? "disabled" : ""}>Refresh</button></div>` : ""}</header>
      ${isOutdated ? '<div class="catalog-notices ads-outdated" role="status"><p>The app was updated after you opened this page. Reload the page before you confirm changes.</p><button type="button" class="catalog-button" data-action="reload-app">Reload the page</button></div>' : ""}
      ${problems.length ? `<div class="catalog-notices" role="alert">${problems.map((problem) => `<p>${escapeHtml(problem)}</p>`).join("")}</div>` : ""}
      ${connected && data.pending && usesReport ? '<p class="catalog-card catalog-section" role="status" tabindex="-1" data-pending>Amazon is preparing your report. It usually takes a few minutes, and you can leave this page.</p>' : ""}${connected && canChange ? controls.notices() : ""}${connected && !["", "changes"].includes(page) ? controls.waitingNotice() : ""}${body}`;
    if (isNameFocused) view.querySelector("h1").focus({ preventScroll: true });
    if (page === "dashboard") { dashboard.render(); return; }
    if (page === "positions") { positions.render(); return; }
    if (!data?.periods || !["connected", "reconnect_required"].includes(data.state)) return;
    if (page === "") renderPicked();
    if (page === "search-terms") {
      renderTerms();
      const menu = view.querySelector("[data-campaign-menu]");
      if (menu && isMenuOpen) menu.open = true;
      if (menu && focusedBox !== undefined) menu.querySelector(`[data-term-campaign="${CSS.escape(focusedBox)}"]`)?.focus({ preventScroll: true });
    }
    if (page === "sales") sales.render();
  }

  view.addEventListener("click", async (event) => {
    const link = event.target.closest("[data-ads-link]");
    // Any other click, such as one with Ctrl, opens the address as usual.
    if (link && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) { event.preventDefault(); onPage(link.dataset.adsLink); view.querySelector("h1").focus({ preventScroll: true }); return; }
    const button = event.target.closest("button");
    const campaignRow = event.target.closest("[data-campaign-row]");
    if (campaignRow && (!button || button.hasAttribute("data-pick"))) {
      const id = campaignRow.dataset.campaignRow;
      if (!pickedCampaigns.delete(id)) pickedCampaigns.add(id);
      suggestionProblem = "";
      renderPicked();
    }
    if (event.target.closest("[data-sales]")) { sales.onClick(event.target); return; }
    if (!button) return;
    if (button.hasAttribute("data-all-bids")) { allBids = !allBids; suggestionProblem = ""; renderPicked(); const toggle = view.querySelector("[data-all-bids]"); toggle.focus({ preventScroll: true }); if (!allBids) toggle.scrollIntoView({ block: "center" }); }
    if (button.hasAttribute("data-all-campaigns")) { pickedCampaigns.clear(); renderPicked(); view.querySelector("[data-pick]")?.focus(); }
    if (button.dataset.adsAction) void controls.onClick(button);
    if (button.dataset.days) { days = Number(button.dataset.days); render(); loadSales(); view.querySelector(`[data-days="${days}"]`)?.focus(); }
    if (button.hasAttribute("data-no-orders")) { noOrders = !noOrders; renderTerms(); }
    if (button.dataset.action === "reload") { loadError = ""; void reload(); }
    if (button.dataset.action === "reload-app") navigate(window.location.href);
    if (button.dataset.action === "connect") void connect();
    if (button.dataset.action === "refresh") show(await run({ title: "Refreshing Amazon Ads", description: "Asking Amazon for the last 30 days of results.", progressLabel: "Asking Amazon...", failure: "Unable to refresh Amazon Ads.", focus: '[data-action="refresh"]' }, { action: "refresh" }), "[data-pending]");
    if (button.dataset.account) {
      const next = await run({ title: "Saving Ads Account", description: "Saving your choice and asking Amazon for results.", progressLabel: "Saving...", failure: "Unable to use that ads account.", focus: "[data-account]" }, { action: "selectAccount", accountId: button.dataset.account });
      show(next, "[data-pending]");
      if (next) await loadControls();
    }
  });
  view.addEventListener("change", ({ target }) => {
    if (target.matches("[data-show-paused]")) {
      showPaused = target.checked;
      // Hiding them also lets go of the picked ones, which would stay otherwise.
      if (!showPaused) for (const id of [...pickedCampaigns]) if (controls.isPaused(id)) pickedCampaigns.delete(id);
      render();
      view.querySelector("[data-show-paused]")?.focus({ preventScroll: true });
      return;
    }
    if (!target.matches("[data-term-campaign]")) return;
    const id = target.dataset.termCampaign;
    if (!id) pickedCampaigns.clear();
    else if (!pickedCampaigns.delete(id)) pickedCampaigns.add(id);
    renderTerms();
  });
  // The campaign menu closes like other menus: with Escape, or a click beside it.
  view.addEventListener("keydown", (event) => {
    const menu = event.target.closest("[data-campaign-menu][open]");
    if (event.key !== "Escape" || !menu) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
  document.addEventListener("click", ({ target }) => {
    const menu = view.querySelector("[data-campaign-menu][open]");
    if (menu && !menu.contains(target)) menu.open = false;
  });
  view.addEventListener("input", (event) => { if (event.target.matches("[data-search]")) { search = event.target.value; renderTerms(); } });

  return {
    /** Opens a page of the section. Going to another page shows what was already read. */
    async open(itemId) {
      const next = readAmazonAdsPage(itemId);
      const isSwitch = active && next !== page;
      page = next;
      active = true;
      takeConnectionResult();
      if (isSwitch) controls.clearMessage();
      if (isSwitch || !isLoading) render();
      if (isSwitch) view.scrollTop = 0;
      if (isLoading) { if (isSwitch) { loadSales(); loadDashboard(); loadPositions(); } return; }
      if (!isSwitch || !data) { await load(); return; }
      loadSales();
      loadDashboard();
      loadPositions();
      // Someone may have prepared a change since the section was opened.
      if (page === "changes" && data.state === "connected") await loadControls();
    },
    refreshCount,
    close() { active = false; photoViewer.close(); connectionProblem = ""; clearTimeout(timer); },
    reset() { epoch += 1; photoViewer.close(); clearTimeout(timer); data = null; loadError = ""; busy = false; isLoading = false; reloading = false; search = ""; noOrders = false; showPaused = false; pickedCampaigns.clear(); allBids = false; suggestions.clear(); wantedSuggestions = []; suggestionProblem = ""; isSuggesting = false; isCounting = false; setToApprove(0); countedAt = 0; controls.reset(); sales.reset(); dashboard.reset(); positions.reset(); render(); },
  };
}
