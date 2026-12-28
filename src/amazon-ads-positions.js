// The "Search positions" page: where our listings show up in Amazon's search, checked once a week.
const SHORT_COUNT = 25;
const KEYWORDS_AT_ONCE = 500;
const FILTERS = [["all", "All"], ["found", "Found"], ["missing", "Not found"]];
const HEADS = ["Our listing", "Normal position", "Ad position", "Previous check", "Checked"];

const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const count = (value) => value.toLocaleString("en-US");
const plural = (value, word) => `${count(value)} ${word}${value === 1 ? "" : "s"}`;
const dollars = (micros) => (micros / 1_000_000).toLocaleString("en-US", { style: "currency", currency: "USD" });
const formatDay = (value) => new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const formatTime = (value) => new Date(value).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const best = (listings, name) => listings.reduce((least, { [name]: place }) => (place !== null && (least === null || place < least) ? place : least), null);
const wasFound = ({ listings }) => listings.some(({ normal, ad }) => normal !== null || ad !== null);

/** One keyword per line or between commas, each once. */
export function splitKeywords(text) {
  return [...new Set(text.split(/[\n,]+/).map((line) => line.replace(/\s+/g, " ").trim().toLowerCase()).filter(Boolean))];
}
/** Found keywords first, best normal place on top, then ads only, then the ones without a result, then not found. */
export function sortPositions(rows) {
  const rank = (row) => best(row.listings, "normal") ?? (wasFound(row) ? 1000 + best(row.listings, "ad") : row.status === "checked" ? 3000 : 2000);
  return [...rows].sort((a, b) => rank(a) - rank(b) || (a.keyword < b.keyword ? -1 : 1));
}
export function filterPositions(rows, { search = "", filter = "all" } = {}) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const fits = { all: () => true, found: wasFound, missing: (row) => row.status === "checked" && !wasFound(row) }[filter];
  return rows.filter((row) => fits(row) && words.every((word) => `${row.keyword} ${row.listings.map(({ title, sku }) => `${title} ${sku ?? ""}`).join(" ")}`.toLowerCase().includes(word)));
}
/** How a normal position moved since the check before. A lower number is better. */
export function positionChange(now, before) {
  if (now === null || before === null) return now === before ? "" : now === null ? "Was in the results" : "New in the results";
  if (now === before) return "Same";
  return now < before ? `Up ${before - now}` : `Down ${now - before}`;
}
/** What happened to a list of added keywords, in words. */
export function describeAdded({ results, trackedCount, cap }) {
  const number = (name) => results.filter(({ result }) => result === name).length;
  const parts = [number("added") && `${plural(number("added"), "keyword")} added`, number("alreadyTracked") && `${count(number("alreadyTracked"))} already on the list`, number("refused") && `${count(number("refused"))} not added`].filter(Boolean);
  return `${parts.join(", ")}. The list now has ${count(trackedCount)} of at most ${count(cap)}.`;
}

export function createAmazonAdsPositions({ view, request, onAuthenticationError, run }) {
  let epoch = 0;
  let data = null;
  let problem = "";
  let runId; // an earlier check, or undefined for the newest
  let search = "";
  let filter = "all";
  let showsAll = false;
  let openKeyword = null;
  let history = null; // { keyword, count, rows } or { keyword, problem }
  let typed = ""; // keywords not added yet
  let message = "";
  let refused = [];

  const node = () => view.querySelector("[data-positions]");

  async function load({ fresh = false } = {}) {
    if (data && !fresh) { render(); return; }
    const requestEpoch = ++epoch;
    problem = "";
    render();
    try {
      const { searchPositions } = await request({ action: "searchPositions", ...(runId ? { runId } : {}) });
      if (requestEpoch !== epoch) return;
      data = searchPositions;
    } catch (error) {
      if (requestEpoch !== epoch || onAuthenticationError(error)) return;
      problem = error.message;
    }
    render();
    if (openKeyword && !problem) await loadHistory(openKeyword);
  }

  async function loadHistory(keyword) {
    if (history?.keyword !== keyword) history = null;
    render();
    const requestEpoch = epoch;
    let next;
    try {
      const { searchPositionHistory } = await request({ action: "searchPositionHistory", keyword });
      next = { keyword, ...searchPositionHistory };
    } catch (error) {
      if (requestEpoch !== epoch || openKeyword !== keyword || onAuthenticationError(error)) return;
      next = { keyword, problem: error.message };
    }
    if (requestEpoch !== epoch || openKeyword !== keyword) return;
    history = next;
    render();
  }

  const cell = (label, value, note = "", isNumber = false) => (value === "" ? '<td role="cell"></td>' : `<td role="cell" data-label="${label}"${isNumber ? ' class="is-num"' : ""}><span>${value}${note ? `<span class="catalog-sku">${escapeHtml(note)}</span>` : ""}</span></td>`);
  const heads = (labels, numbers) => `<thead role="rowgroup"><tr role="row">${labels.map((label, index) => `<th scope="col" role="columnheader"${numbers.includes(index) ? ' class="is-num"' : ""}>${label}</th>`).join("")}</tr></thead>`;
  const place = (value) => (value === null ? "" : `#${value}`);

  /** The cells after the keyword. The row shows the best place of any of our listings. */
  function resultCells(row) {
    if (row.status !== "checked") {
      const text = { failed: "Could not be checked", waiting: "Being checked now", new: "Waits for the next check" }[row.status];
      return `<td role="cell" colspan="${HEADS.length}" data-label="Result"><span>${text}${row.message ? `<span class="catalog-sku">${escapeHtml(row.message)}</span>` : ""}</span></td>`;
    }
    const checked = cell("Checked", formatDay(row.checkedAt));
    const before = [best(row.listings, "previousNormal"), best(row.listings, "previousAd")];
    const earlier = !row.hasPrevious ? cell("Previous check", "Not checked", "", true) : cell("Previous check", before[0] === null ? "Not found" : place(before[0]), before[1] === null ? "" : `Ad ${place(before[1])}`, true);
    if (!wasFound(row)) return `${cell("Our listing", `Not in the first ${count(row.normalCount)}`)}<td role="cell"></td><td role="cell"></td>${earlier}${checked}`;
    const shown = row.listings.filter(({ normal, ad }) => normal !== null || ad !== null);
    const [first] = shown;
    const normal = best(shown, "normal");
    const ad = best(shown, "ad");
    const notes = [first.sku ? `SKU ${first.sku}` : first.asin, shown.length > 1 ? `and ${plural(shown.length - 1, "more listing")}` : ""].filter(Boolean).join(", ");
    const otherAd = ad !== null && first.ad !== ad ? "Another listing" : "";
    return [
      cell("Our listing", escapeHtml(first.title), notes),
      normal === null ? cell("Normal position", "Not found", "", true) : cell("Normal position", place(normal), row.hasPrevious ? positionChange(normal, before[0]) : "", true),
      ad === null ? cell("Ad position", "No ad seen", "", true) : cell("Ad position", place(ad), otherAd, true),
      earlier, checked,
    ].join("");
  }

  function keywordRow(row) {
    const isOpen = row.keyword === openKeyword;
    const note = row.isTracked ? `Added by ${row.addedBy || "someone"}` : "No longer on the list";
    return `<tr role="row" class="${isOpen ? "is-picked" : ""}" data-position-row="${escapeHtml(row.keyword)}"><th scope="row" role="rowheader"><button type="button" class="catalog-title ads-pick" data-position-open="${escapeHtml(row.keyword)}" aria-expanded="${isOpen}">${escapeHtml(row.keyword)}</button>${note ? `<span class="catalog-sku">${escapeHtml(note)}</span>` : ""}</th>${resultCells(row)}</tr>`
      + (isOpen ? `<tr role="row" class="ads-weeks-row"><td role="cell" colspan="${HEADS.length + 1}">${details(row)}</td></tr>` : "");
  }

  function historyView(row) {
    if (history?.keyword !== row.keyword) return '<p role="status">Loading earlier checks...</p>';
    if (history.problem) return `<p role="alert">The earlier checks could not be read. ${escapeHtml(history.problem)}</p><button type="button" class="catalog-button" data-position-history-retry>Try again</button>`;
    if (!history.rows.length) return "<p>This keyword has no finished checks yet.</p>";
    const lines = history.rows.flatMap((check) => (check.positions.length ? check.positions : [null]).map((position) => `<tr role="row"><th scope="row" role="rowheader">${formatDay(check.checkedAt)}</th>${position
      ? `${cell("Our listing", escapeHtml(position.title), position.sku ? `SKU ${position.sku}` : position.asin)}${cell("Normal position", position.normal === null ? "Not found" : place(position.normal), "", true)}${cell("Ad position", position.ad === null ? "No ad seen" : place(position.ad), "", true)}`
      : `${cell("Our listing", `Not in the first ${count(check.normalCount)}`)}<td role="cell"></td><td role="cell"></td>`}</tr>`));
    return `<div class="catalog-table-wrap"><table class="catalog-table" role="table" aria-label="Checks of ${escapeHtml(row.keyword)}">${heads(["Checked", "Our listing", "Normal position", "Ad position"], [2, 3])}<tbody role="rowgroup">${lines.join("")}</tbody></table></div>${history.count > history.rows.length ? `<p class="catalog-muted">Showing the newest ${count(history.rows.length)} of ${count(history.count)} checks.</p>` : ""}`;
  }
  function details(row) {
    const remove = row.isTracked ? `<div class="ads-position-remove"><button type="button" class="catalog-button" data-position-remove="${escapeHtml(row.keyword)}">Remove this keyword</button><p class="catalog-muted">The app stops checking it. Its earlier checks stay saved.</p></div>` : "";
    return `<div class="ads-weeks">${historyView(row)}${remove}</div>`;
  }

  function notices() {
    const { isConfigured, problem: stopped, leftOut, cap } = data;
    const texts = [
      problem ? `The newest positions could not be read, so these are the earlier ones. ${escapeHtml(problem)}` : "",
      !isConfigured ? "The checks can't run yet. The DataForSEO login is missing in the app's settings on Vercel." : stopped ? `The last try to check stopped. ${escapeHtml(stopped)} The app tries again every 10 minutes.` : "",
      leftOut.length ? `The limit is ${count(cap)}, so the ${plural(leftOut.length, "keyword")} added last ${leftOut.length === 1 ? "is" : "are"} not checked: ${escapeHtml(leftOut.slice(0, 20).join(", "))}${leftOut.length > 20 ? `, and ${count(leftOut.length - 20)} more` : ""}.` : "",
    ].filter(Boolean);
    return texts.length ? `<div class="catalog-notices" role="alert">${texts.map((text) => `<p>${text}</p>`).join("")}</div>` : "";
  }

  function status() {
    const { open, weeklyOn, nextCheckAt, trackedCount, cap, weeklyCostMicros, canSet, runs } = data;
    const next = open ? `A check is running: ${count(open.doneCount)} of ${plural(open.keywordCount, "keyword")} done.`
      : !trackedCount ? "The list is empty. Checks start once it has keywords."
        : !runs.length ? "The first check starts by itself within 10 minutes. It looks up at most 50 keywords."
        : !weeklyOn ? "Weekly checks are off."
          : new Date(nextCheckAt) <= new Date() ? "The next check starts within 10 minutes." : `Next check: ${formatTime(nextCheckAt)}.`;
    const cost = !trackedCount ? "" : `A full check of ${plural(Math.min(trackedCount, cap), "keyword")} costs about ${dollars(weeklyCostMicros)}, paid from the balance at DataForSEO.`;
    return `<section class="catalog-card catalog-section ads-position-status"><h2>Weekly checks</h2><p>${next} ${cost}</p>
      ${canSet ? `<div class="ads-position-settings"><button type="button" class="catalog-button${weeklyOn ? "" : " is-primary"}" data-position-weekly="${!weeklyOn}">${weeklyOn ? "Stop weekly checks" : "Start weekly checks"}</button>
      <form class="ads-dash-target" data-position-cap novalidate><label for="ads-position-cap">Most keywords to check</label><input id="ads-position-cap" name="cap" inputmode="numeric" autocomplete="off" value="${cap}" aria-describedby="ads-position-cap-error" /><button type="submit" class="catalog-button">Save</button><p class="catalog-error" id="ads-position-cap-error" role="alert" hidden></p></form></div>` : `<p class="catalog-muted">At most ${count(cap)} keywords are checked.</p>`}</section>`;
  }

  function addForm() {
    return `<section class="catalog-card catalog-section"><h2>Add keywords</h2><form class="ads-position-add" data-position-add novalidate><p id="ads-position-help">One keyword per line. Marketing can add its own too.</p>
      <label class="catalog-visually-hidden" for="ads-position-keywords">Keywords to add</label><textarea id="ads-position-keywords" name="keywords" rows="3" aria-describedby="ads-position-help ads-position-error" placeholder="nurse badge reel">${escapeHtml(typed)}</textarea>
      <button type="submit" class="catalog-button">Add keywords</button><p class="catalog-error" id="ads-position-error" role="alert" hidden></p>
      <div data-position-message role="status">${message ? `<p>${escapeHtml(message)}</p>` : ""}${refused.length ? `<ul>${refused.map(({ keyword, problem: reason }) => `<li><strong>${escapeHtml(keyword)}</strong>: ${escapeHtml(reason)}</li>`).join("")}</ul>` : ""}</div></form></section>`;
  }

  function listView() {
    const rows = sortPositions(filterPositions(data.rows, { search, filter }));
    if (!rows.length) return `<p class="catalog-empty">${data.rows.length ? "No keywords match." : "No keywords yet. They show here once Marketing or you add them."}</p>`;
    const canShorten = rows.length > SHORT_COUNT + 1;
    const shown = canShorten && !showsAll ? rows.filter(({ keyword }, index) => index < SHORT_COUNT || keyword === openKeyword) : rows;
    return `<div class="catalog-table-wrap"><table class="catalog-table" role="table" aria-label="Search positions">${heads(["Keyword", ...HEADS], [2, 3, 4])}<tbody role="rowgroup">${shown.map(keywordRow).join("")}</tbody></table></div>
      ${canShorten ? `<div class="ads-more"><p class="catalog-muted">Showing ${count(shown.length)} of ${count(rows.length)}.</p><button type="button" class="catalog-button" data-position-all aria-expanded="${showsAll}">${showsAll ? "Show fewer keywords" : "Show all keywords"}</button></div>` : ""}`;
  }

  function body() {
    if (!data) return problem ? `<p class="catalog-empty" role="alert">The search positions could not be read. ${escapeHtml(problem)}</p><button type="button" class="catalog-button" data-position-retry>Try again</button>` : '<p class="catalog-empty" role="status">Loading search positions...</p>';
    const finished = data.runs.filter(({ finishedAt }) => finishedAt);
    const checked = data.rows.filter((row) => row.status === "checked");
    const summary = checked.length ? `One of our listings was found for ${count(checked.filter(wasFound).length)} of ${plural(checked.length, "keyword")}.` : "";
    return `${notices()}${status()}
      <section class="catalog-card"><h2 class="ads-heading">Positions in Amazon's search</h2><p class="ads-intro">${summary} Position 1 is the top of the page. Normal positions and ads are counted apart. Checked in the same US location every time, so a shopper elsewhere can see a slightly different order.</p>
        <div class="catalog-toolbar"><label><span class="catalog-visually-hidden">Search keywords and listings</span><input type="search" data-position-search placeholder="Search keywords or listings" value="${escapeHtml(search)}" /></label>
        <div class="catalog-filters" role="group" aria-label="Show">${FILTERS.map(([value, label]) => `<button type="button" data-position-filter="${value}" aria-pressed="${value === filter}">${label}</button>`).join("")}</div>
        ${finished.length > 1 ? `<label class="catalog-sort">Check <select data-position-run>${finished.map(({ id, startedAt }, index) => `<option value="${index ? escapeHtml(id) : ""}"${(index ? id : undefined) === runId ? " selected" : ""}>${formatDay(startedAt)}</option>`).join("")}</select></label>` : ""}</div>
        <div data-position-list>${listView()}</div></section>${addForm()}`;
  }

  /** The table alone, so typing in the search box is never interrupted. */
  function renderList() {
    const list = node()?.querySelector("[data-position-list]");
    if (list) list.innerHTML = listView();
  }
  const FOCUS = ["positionOpen", "positionFilter", "positionAll", "positionRun", "positionSearch", "positionWeekly"];
  function render() {
    const target = node();
    if (!target) return;
    const focused = target.contains(document.activeElement) ? document.activeElement : null;
    const name = focused && FOCUS.find((key) => key in focused.dataset);
    const attribute = name && `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    const selector = focused?.id ? `#${focused.id}` : !name ? "" : ["positionOpen", "positionFilter"].includes(name) ? `[${attribute}="${CSS.escape(focused.dataset[name])}"]` : `[${attribute}]`;
    const cap = target.querySelector("#ads-position-cap");
    const typedCap = cap && cap.value !== cap.defaultValue ? cap.value : null;
    target.innerHTML = body();
    if (typedCap !== null && target.querySelector("#ads-position-cap")) target.querySelector("#ads-position-cap").value = typedCap;
    if (selector) target.querySelector(selector)?.focus({ preventScroll: true });
  }

  const showError = (form, field, text) => {
    const error = form.querySelector(".catalog-error");
    error.textContent = text;
    error.hidden = false;
    form.elements[field].setAttribute("aria-invalid", "true");
    form.elements[field].focus();
  };

  async function addKeywords(form) {
    const keywords = splitKeywords(form.elements.keywords.value);
    if (!keywords.length) { showError(form, "keywords", "Enter at least one keyword."); return; }
    if (keywords.length > KEYWORDS_AT_ONCE) { showError(form, "keywords", `Add at most ${KEYWORDS_AT_ONCE} keywords at a time.`); return; }
    const requestEpoch = epoch;
    const result = await run({ title: "Adding Keywords", description: `Adding ${plural(keywords.length, "keyword")} to the list. Nothing changes on Amazon.`, progressLabel: "Adding...", failure: "Unable to add the keywords.", focus: "#ads-position-keywords" }, { action: "addSearchKeywords", keywords });
    if (!result || requestEpoch !== epoch) return;
    refused = result.searchKeywords.results.filter((entry) => entry.result === "refused");
    // What was not added stays in the box, so it can be fixed.
    typed = refused.map(({ keyword }) => keyword).join("\n");
    message = describeAdded(result.searchKeywords);
    runId = undefined;
    await load({ fresh: true });
    node()?.querySelector("#ads-position-keywords")?.focus({ preventScroll: true });
  }
  async function removeKeyword(keyword) {
    const requestEpoch = epoch;
    const result = await run({ title: "Removing Keyword", description: `Removing "${keyword}" from the list. Nothing changes on Amazon.`, progressLabel: "Removing...", failure: "Unable to remove the keyword.", focus: `[data-position-remove="${CSS.escape(keyword)}"]` }, { action: "removeSearchKeywords", keywords: [keyword] });
    if (!result || requestEpoch !== epoch) return;
    openKeyword = null;
    await load({ fresh: true });
    node()?.querySelector("[data-position-search]")?.focus({ preventScroll: true });
  }
  async function saveSettings(change, texts) {
    const requestEpoch = epoch;
    const result = await run(texts, { action: "setSearchSettings", ...change });
    if (!result || requestEpoch !== epoch) return;
    runId = undefined;
    data = result.searchPositions;
    const cap = node()?.querySelector("#ads-position-cap");
    if (cap && "cap" in change) cap.value = cap.defaultValue;
    render();
    node()?.querySelector(texts.focus)?.focus({ preventScroll: true });
  }
  function saveCap(form) {
    const text = form.elements.cap.value.replace(/,/g, "").trim();
    const cap = /^\d{1,4}$/.test(text) ? Number(text) : NaN;
    if (!(cap >= 1 && cap <= 5000)) { showError(form, "cap", "Enter a whole number from 1 to 5,000."); return; }
    if (cap === data.cap) { showError(form, "cap", "That is already the limit."); return; }
    void saveSettings({ cap, current: data.cap }, { title: "Saving Limit", description: "Saving how many keywords are checked each week.", progressLabel: "Saving...", failure: "Unable to save the limit.", focus: "#ads-position-cap" });
  }

  view.addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-positions]")) return;
    const button = event.target.closest("button");
    const row = event.target.closest("[data-position-row]");
    if (row && (!button || button.dataset.positionOpen)) {
      const keyword = row.dataset.positionRow;
      openKeyword = openKeyword === keyword ? null : keyword;
      if (openKeyword) void loadHistory(openKeyword);
      else render();
    }
    if (!button) return;
    const { positionFilter, positionRemove, positionWeekly } = button.dataset;
    if (positionFilter) { filter = positionFilter; showsAll = false; render(); }
    if (positionRemove) void removeKeyword(positionRemove);
    if (positionWeekly) {
      const weeklyOn = positionWeekly === "true";
      void saveSettings({ weeklyOn }, { title: weeklyOn ? "Starting Weekly Checks" : "Stopping Weekly Checks", description: weeklyOn ? "Saving that the keywords are checked every week." : "No new check starts. One that is running still finishes.", progressLabel: "Saving...", failure: weeklyOn ? "Unable to start the weekly checks." : "Unable to stop the weekly checks.", focus: "[data-position-weekly]" });
    }
    if (button.hasAttribute("data-position-all")) { showsAll = !showsAll; render(); }
    if (button.hasAttribute("data-position-retry")) void load({ fresh: true });
    if (button.hasAttribute("data-position-history-retry")) { history = null; void loadHistory(openKeyword); }
  });
  view.addEventListener("input", ({ target }) => {
    if (target.matches?.("[data-position-search]")) { search = target.value; showsAll = false; renderList(); }
    if (target.id === "ads-position-keywords") typed = target.value;
  });
  view.addEventListener("change", ({ target }) => {
    if (target.matches?.("[data-position-run]")) { runId = target.value || undefined; void load({ fresh: true }); }
  });
  view.addEventListener("submit", (event) => {
    const form = event.target;
    if (!form.matches?.("[data-position-add], [data-position-cap]")) return;
    event.preventDefault();
    if (form.matches("[data-position-add]")) void addKeywords(form);
    else saveCap(form);
  });

  return {
    load, render,
    reset() { epoch += 1; data = null; problem = ""; runId = undefined; search = ""; filter = "all"; showsAll = false; openKeyword = null; history = null; typed = ""; message = ""; refused = []; },
  };
}
