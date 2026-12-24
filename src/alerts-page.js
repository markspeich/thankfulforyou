import { fetchAlerts, runCatalogAction } from "./listings-api.js";
import { missingCustomizationLabel } from "./orders-workspace.js";
import { isAuthenticationError, runAuthenticatedRequest } from "./authenticated-request.js";

const ORDER_KIND = "order_personalization";
const escapeHtml = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Alerts from before there were three types were all about text.
const missingPart = (alert) => alert.details?.missing || "text";

/** One entry per order item or listing, holding all of its open alerts, newest first. */
export function groupAlerts(alerts) {
  const groups = new Map();
  for (const alert of alerts) {
    if (alert.dismissedAt) continue;
    const isOrder = alert.kind === ORDER_KIND;
    const id = `${isOrder ? "order" : "listing"}:${alert.subject}`;
    const group = groups.get(id) || { id, isOrder, removed: false, subject: alert.subject, title: alert.title, details: alert.details || {}, createdAt: alert.createdAt, keys: [], messages: [], missing: [] };
    group.keys.push(alert.key);
    group.messages.push(alert.message);
    if (isOrder) group.missing.push(missingPart(alert));
    group.removed ||= alert.kind === "listing_removed";
    if (alert.createdAt > group.createdAt) group.createdAt = alert.createdAt;
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function formatTime(value) {
  const date = new Date(value);
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString() ? `Today at ${time}` : `${date.toLocaleDateString("en-US", { month: "long", day: "numeric" })} at ${time}`;
}

export function createAlertsPage({ root, getAccessToken, onAccessToken, onAuthenticationRequired = () => {}, onChange = () => {}, onOpenOrder = () => {}, onOpenListing = () => {}, dialogs = {} }) {
  let alerts = null;
  let error = "";
  let loadedAt = 0;
  let busy = false;
  let epoch = 0;
  let version = 0;
  let loading = null;

  const groups = () => groupAlerts(alerts || []);
  const send = (operation) => runAuthenticatedRequest((accessToken) => operation(accessToken), { accessToken: getAccessToken?.() || null, onAccessToken });

  function setAlerts(next) {
    version += 1;
    alerts = Array.isArray(next) ? next : [];
    error = "";
    loadedAt = Date.now();
    render();
    onChange(groups().length);
  }

  // Runs in the background on every page, so a failure shows here and never interrupts other work.
  async function refresh({ maxAgeMs = 0 } = {}) {
    if (loading) return loading;
    if (maxAgeMs && Date.now() - loadedAt < maxAgeMs) return undefined;
    const requestEpoch = epoch;
    const requestVersion = version;
    loading = (async () => {
      try {
        const payload = await send((accessToken) => fetchAlerts({ accessToken }));
        // An alert dismissed while this was loading must not come back.
        if (requestEpoch === epoch && requestVersion === version) setAlerts(payload.alerts);
      } catch (failure) {
        if (requestEpoch !== epoch) return;
        if (isAuthenticationError(failure) && !root.hidden) { onAuthenticationRequired(failure.message); return; }
        error = failure.message;
        render();
      } finally {
        if (requestEpoch === epoch) loading = null;
      }
    })();
    return loading;
  }

  async function run({ title, description, failure }, payload) {
    if (busy) return;
    const requestEpoch = epoch;
    busy = true;
    dialogs.start?.({ title, description, progressLabel: "Saving..." });
    try {
      const result = await send((accessToken) => runCatalogAction({ ...payload, accessToken }));
      if (requestEpoch !== epoch) return;
      dialogs.close?.();
      setAlerts(result.alerts);
      root.querySelector("h1")?.focus({ preventScroll: true });
    } catch (requestError) {
      if (requestEpoch !== epoch) return;
      if (isAuthenticationError(requestError)) { dialogs.close?.(); onAuthenticationRequired(requestError.message); return; }
      dialogs.error?.(requestError, failure);
    } finally {
      if (requestEpoch === epoch) busy = false;
    }
  }

  function card(group) {
    const { orderNumber, sku } = group.details;
    const heading = group.isOrder ? `Order ${orderNumber || "without a number"} has ${missingCustomizationLabel(group.missing)}` : group.title;
    const text = group.isOrder ? `<p>${escapeHtml(group.title)}</p>` : `<ul>${group.messages.map((message) => `<li>${escapeHtml(message)}</li>`).join("")}</ul>`;
    const open = group.isOrder ? "Open order" : group.removed ? "" : "View listing";
    const id = escapeHtml(group.id);
    // Only the types that would settle this alert.
    const types = [group.missing.includes("text") && ["choices", "Choices only"], group.missing.some((part) => part !== "color") && ["none", "No customization"]].filter(Boolean)
      .map(([type, label]) => `<button type="button" class="catalog-button" data-alert-type="${type}" data-alert-id="${id}">${label}</button>`).join("");
    return `<li class="catalog-card alert-card"><div class="alert-card-text"><h3>${escapeHtml(heading)}</h3>${text}<p class="catalog-sku">${sku ? `SKU ${escapeHtml(sku)}. ` : ""}${escapeHtml(formatTime(group.createdAt))}</p></div>
      <div class="catalog-actions">${open ? `<button type="button" class="catalog-button is-accent" data-alert-open="${id}">${open}</button>` : ""}${group.isOrder && sku ? types : ""}<button type="button" class="catalog-button" data-alert-dismiss="${id}">Dismiss</button></div></li>`;
  }

  function render() {
    const all = groups();
    const section = (title, note, items) => (items.length ? `<section class="alert-section"><h2>${title}</h2><p class="catalog-note">${note}</p><ul class="alert-list">${items.map(card).join("")}</ul></section>` : "");
    const body = alerts
      ? section("Orders with missing customization", "Check these before production. If a design never has text, choose Choices only. If buyers fill in nothing at all, choose No customization. That applies to every order of the design.", all.filter((group) => group.isOrder))
        + section("Amazon listings that changed", "Found by the hourly check. An alert goes away by itself when the problem is fixed.", all.filter((group) => !group.isOrder))
        || '<p class="catalog-empty">No open alerts.</p>'
      : error ? "" : '<p class="catalog-empty" role="status">Loading alerts...</p>';
    root.innerHTML = `<div class="catalog-view alerts-view"><header class="catalog-header"><div><h1 tabindex="-1">Alerts</h1><p>Amazon orders and listings that need a look.</p></div></header>
      ${error ? `<div class="catalog-notices" role="alert"><p>${escapeHtml(error)}</p><p><button type="button" class="catalog-button" data-alert-reload>Try again</button></p></div>` : ""}${body}</div>`;
  }

  root.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.alertReload !== undefined) { void refresh(); return; }
    const find = (id) => groups().find((group) => group.id === id);
    const { alertOpen, alertType, alertId, alertDismiss } = button.dataset;
    const group = find(alertOpen || alertId || alertDismiss);
    if (!group) return;
    if (alertOpen) {
      if (group.isOrder) onOpenOrder(group.details.orderNumber ? `order:${group.details.orderNumber}` : `item:${group.subject}`);
      else onOpenListing(`amazon:${group.subject}`);
    } else if (alertType) {
      void run({ title: "Saving Product Setting", description: `Setting ${group.title} to ${button.textContent}.`, failure: "Unable to save the product setting." }, { action: "saveCustomization", amazonSku: group.details.sku, customizationType: alertType });
    } else {
      void run({ title: "Dismissing Alert", description: "The order or listing itself does not change.", failure: "Unable to dismiss the alert." }, { action: "dismissAlerts", keys: group.keys });
    }
  });

  return {
    setAlerts,
    refresh,
    async open() { render(); await refresh(); },
    /** What each flagged order item lacks, dismissed or not; null until alerts have loaded. */
    flaggedItems() {
      if (!alerts) return null;
      const items = new Map();
      for (const alert of alerts) if (alert.kind === ORDER_KIND) items.set(alert.subject, [...(items.get(alert.subject) || []), missingPart(alert)]);
      return items;
    },
    reset() {
      epoch += 1;
      alerts = null; error = ""; loadedAt = 0; busy = false; loading = null;
      root.innerHTML = "";
      onChange(0);
    },
  };
}
