// 3D Printed Batch page: the orders in the 3D printed batch, the keychain
// design saved for each listing, and STEP downloads built in the browser.
import {
  completeProductionBatch,
  fetchProductionBatchSnapshot,
  mutateSelectedProductionBatchItems,
  tagProductionBatchInShipStation,
} from "./production-batch-api.js";
import {
  fetchListingProductionMethods,
  saveListingProductionMethod,
  saveOrderItemKeychainName,
} from "./orders-api.js";
import { runAuthenticatedRequest } from "./authenticated-request.js";
import { KEYCHAIN_DESIGNS, KEYCHAIN_DESIGN_KEYS } from "./keychains/keychain-designs.js";
import { keychainJobFor, unmatchedKeychainOptions } from "./keychains/keychain-orders.js";
import { amsSlotsForColors, buildBambu3mf } from "./keychains/bambu-3mf.js";
import { createZip } from "./zip-writer.js";
import { buildMarketplaceOrderUrl, getSourceMarketplace, marketplaceDisplayName } from "./marketplace-order-links.js";

let bambuSettingsPromise = null;
function loadBambuProjectSettings() {
  bambuSettingsPromise ??= fetch("/public/keychains/bambu-project-settings.json").then((response) => {
    if (!response.ok) throw new Error(`Could not load Bambu Studio project settings (HTTP ${response.status}).`);
    return response.json();
  });
  bambuSettingsPromise.catch(() => {
    bambuSettingsPromise = null;
  });
  return bambuSettingsPromise;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function groupByOrder(items) {
  const groups = new Map();
  for (const item of items) {
    const number = String(item.source?.orderNumber || "").trim();
    const key = number ? `order:${number}` : `item:${item.id}`;
    if (!groups.has(key)) groups.set(key, { id: key, orderNumber: number, marketplace: "", buyerName: item.source?.buyerName || "", items: [] });
    const group = groups.get(key);
    if (!group.marketplace) group.marketplace = getSourceMarketplace(item.source);
    group.items.push(item);
  }
  return [...groups.values()];
}

// Order number markup, linked to the marketplace order page when possible.
// inButton: inside a <button>, so use a span the click handler opens instead of an <a>.
function orderNumberHtml(group, fallback, { inButton = false } = {}) {
  const label = escapeHtml(group.orderNumber || fallback);
  const url = buildMarketplaceOrderUrl(group.orderNumber, group.marketplace);
  if (!url) return label;
  const title = escapeHtml(`Open order ${group.orderNumber} on ${marketplaceDisplayName(group.marketplace, group.orderNumber)}`);
  return inButton
    ? `<span class="marketplace-order-link" role="link" data-action="open-order-link" data-href="${escapeHtml(url)}" title="${title}">${label}</span>`
    : `<a class="marketplace-order-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="${title}">${label}</a>`;
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** The Etsy/Amazon listing picture, as the acrylic design page shows it. */
function listingImageUrl(item) {
  return [item?.source?.listingImageUrl75x75, item?.source?.listingImageUrl, item?.listingImageUrl75x75, item?.listingImageUrl]
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .find(Boolean) || "";
}

/** Still picture of a design (made by tools/render_keychain_snapshots.mjs). */
const designSnapshotUrl = (designKey) => `/public/keychains/snapshots/${encodeURIComponent(designKey)}.webp`;

const zipStamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");

/**
 * deps:
 *   root, getAccessToken, onAccessToken, onAuthenticationRequired
 *   getBatchId(): the workspace's 3D printed batch id
 *   onSelect(orderId): route update
 *   dialogs: { start, progress, complete, close, error, confirm } (the app's shared dialogs)
 *   buildKeychainStep(design, name): Promise<{ step: ArrayBuffer }>
 *   buildKeychainMesh(design, name): Promise<{ mesh, bbox }> (3D preview)
 *   buildKeychainPrintMesh(design, name): Promise<{ mesh, bbox }> (3MF export)
 *   loadBambuProjectSettings(): optional Promise<object> (defaults to /public/keychains/bambu-project-settings.json)
 *   onUnits(units): the batch was read or changed and now holds this many units
 *   onBatchChanged(): lets the Orders page refresh its batch column
 */
export function createPrintedBatchWorkspace(deps) {
  const { root, dialogs } = deps;
  const state = {
    loading: false,
    loadError: "",
    batchId: null,
    snapshot: null,
    methods: new Map(),
    selectedId: null,
    checkedOrderIds: new Set(),
    draftNames: new Map(),
    busy: false,
    // Per item: last build error shown inline ({ message, isNameProblem }).
    buildIssues: new Map(),
    search: "",
  };

  const request = (fn) => runAuthenticatedRequest(fn, {
    accessToken: deps.getAccessToken(),
    onAccessToken: deps.onAccessToken,
  });

  function handleAuth(error) {
    if (error?.status === 401) {
      dialogs.close?.();
      deps.onAuthenticationRequired?.("Session expired. Sign in again to continue with the 3D printed batch.");
      return true;
    }
    return false;
  }

  const items = () => state.snapshot?.orderItems || [];
  const groups = () => groupByOrder(items());
  const jobFor = (item) => keychainJobFor(item, state.methods);
  const reportUnits = () => deps.onUnits?.(items().reduce((total, item) => total + jobFor(item).copies, 0));
  const visibleGroups = (list = groups()) => {
    const query = state.search.trim().toLowerCase();
    return list.filter((group) => matchesSearch(group, query));
  };

  function pruneState(list = groups()) {
    const groupIds = new Set(list.map((group) => group.id));
    for (const id of state.checkedOrderIds) {
      if (!groupIds.has(id)) state.checkedOrderIds.delete(id);
    }
    const itemIds = new Set(items().map((item) => item.id));
    for (const id of state.buildIssues.keys()) {
      if (!itemIds.has(id)) state.buildIssues.delete(id);
    }
    for (const id of state.draftNames.keys()) {
      if (!itemIds.has(id)) state.draftNames.delete(id);
    }
  }

  function focusQueueMenuToggle() {
    root.querySelector(".printed-batch-queue .printed-tools-menu summary")?.focus();
  }

  function syncSelectionUi(list = groups()) {
    pruneState(list);
    const shown = visibleGroups(list);
    const checkedVisibleCount = shown.filter((group) => state.checkedOrderIds.has(group.id)).length;
    const totalChecked = state.checkedOrderIds.size;
    const disabled = state.busy || state.loading;

    const selectAll = root.querySelector("[data-action='select-all']");
    if (selectAll) {
      selectAll.checked = shown.length > 0 && checkedVisibleCount === shown.length;
      selectAll.indeterminate = checkedVisibleCount > 0 && checkedVisibleCount < shown.length;
      selectAll.disabled = disabled || !shown.length;
    }
    const countOutput = root.querySelector(".printed-selected-count");
    if (countOutput) countOutput.textContent = `${totalChecked} selected`;

    for (const action of ["complete-selected", "skip-selected", "remove-selected"]) {
      const button = root.querySelector(`[data-action='${action}']`);
      if (button) button.disabled = disabled || !totalChecked;
    }
    root.querySelectorAll("[data-action='toggle-order']").forEach((checkbox) => {
      checkbox.checked = state.checkedOrderIds.has(checkbox.dataset.orderId);
      checkbox.disabled = disabled;
    });
  }

  function hasUnsavedChanges() {
    for (const [itemId, draftValue] of state.draftNames.entries()) {
      const item = items().find((candidate) => candidate.id === itemId);
      if (!item) continue;
      if (String(draftValue ?? "").trim() !== String(jobFor(item).name ?? "").trim()) {
        return true;
      }
    }
    return false;
  }

  function isRefreshBusy() {
    return Boolean(deps.isRefreshing?.());
  }

  function isRefreshDisabled() {
    return state.busy || state.loading || Boolean(deps.isRefreshDisabled?.()) || isRefreshBusy();
  }

  function syncRefreshButton() {
    const button = root.querySelector("#refreshPrintedBatchButton");
    if (!button) return;
    const refreshing = isRefreshBusy();
    button.disabled = isRefreshDisabled();
    button.setAttribute("aria-busy", String(refreshing));
    button.title = refreshing ? "Refreshing..." : "Refresh all data";
  }

  async function load({ throwOnError = false, silentLoading = false, discardDrafts = false } = {}) {
    const batchId = deps.getBatchId();
    if (!batchId) {
      const error = new Error("The 3D printed batch is not available yet. Reload the page.");
      state.loadError = error.message;
      render();
      if (throwOnError) throw error;
      return;
    }
    const batchChanged = state.batchId !== batchId;
    if (!silentLoading) {
      if (batchChanged) {
        state.batchId = batchId;
        state.checkedOrderIds.clear();
        state.draftNames.clear();
        state.buildIssues.clear();
      }
      state.loading = true;
      state.loadError = "";
      render();
    }
    try {
      const [snapshot, methods] = await Promise.all([
        request((token) => fetchProductionBatchSnapshot(batchId, token)),
        request((token) => fetchListingProductionMethods({ accessToken: token })),
      ]);
      state.batchId = batchId;
      if (batchChanged) {
        state.checkedOrderIds.clear();
        state.draftNames.clear();
        state.buildIssues.clear();
      } else if (discardDrafts) {
        state.draftNames.clear();
      }
      state.loadError = "";
      state.snapshot = snapshot;
      state.methods = new Map(methods.map((row) => [row.listingKey, row]));
      reportUnits();
      pruneState();
      const ids = new Set(groups().map((group) => group.id));
      if (!ids.has(state.selectedId)) state.selectedId = groups()[0]?.id || null;
    } catch (error) {
      if (!handleAuth(error)) state.loadError = error?.message || "Unable to load the 3D printed batch.";
      if (throwOnError) throw error;
    } finally {
      state.loading = false;
      render();
    }
  }

  // ------------------------------------------------------------- builds
  /** Builds STEP files for the given items. Returns { files, failures }. */
  async function buildFiles(targetItems, label) {
    const jobs = targetItems.map(jobFor);
    const ready = jobs.filter((job) => !job.issue);
    const files = [];
    const failures = jobs.filter((job) => job.issue).map((job) => ({ job, message: job.issue }));
    let done = 0;
    for (const job of ready) {
      done += 1;
      dialogs.progress(`Building ${label}: ${job.name} (${KEYCHAIN_DESIGNS[job.designKey].label}), ${done} of ${ready.length}...`);
      try {
        const { step } = await deps.buildKeychainStep(job.designKey, job.name);
        state.buildIssues.delete(job.itemId);
        job.fileNames.forEach((name) => files.push({ name, data: step }));
      } catch (error) {
        const message = error?.message || "The 3D model could not be built.";
        state.buildIssues.set(job.itemId, { message, isNameProblem: Boolean(error?.isNameProblem) });
        failures.push({ job, message });
      }
    }
    return { files, failures };
  }

  /** Builds high-res meshes for 3MF export. Deduplicates identical (design, name) builds. */
  async function buildPrintMeshes(targetItems, label) {
    const jobs = targetItems.map(jobFor);
    const ready = jobs.filter((job) => !job.issue);
    const builtItems = [];
    const failures = jobs.filter((job) => job.issue).map((job) => ({ job, message: job.issue }));
    const meshCache = new Map();
    let done = 0;
    for (const job of ready) {
      done += 1;
      dialogs.progress(`Building ${label}: ${job.name} (${KEYCHAIN_DESIGNS[job.designKey].label}), ${done} of ${ready.length}...`);
      try {
        const key = `${job.designKey}\n${job.name}`;
        let mesh = meshCache.get(key);
        if (!mesh) {
          ({ mesh } = await deps.buildKeychainPrintMesh(job.designKey, job.name));
          meshCache.set(key, mesh);
        }
        state.buildIssues.delete(job.itemId);
        builtItems.push({
          orderNumber: job.orderNumber,
          designKey: job.designKey,
          name: job.name,
          backingColor: job.backingColor,
          nameColor: job.nameColor,
          copies: job.copies,
          mesh,
        });
      } catch (error) {
        const message = error?.message || "The 3D model could not be built.";
        state.buildIssues.set(job.itemId, { message, isNameProblem: Boolean(error?.isNameProblem) });
        failures.push({ job, message });
      }
    }
    return { builtItems, failures };
  }

  async function download3mf(targetItems, { title, label, fileName }) {
    if (state.busy || !targetItems.length) return;
    state.busy = true;
    render();
    dialogs.start({
      title,
      description: `Building Bambu Studio 3MF for ${targetItems.length} item${targetItems.length === 1 ? "" : "s"} in this browser. The first build also loads the 3D engine (about 7 MB).`,
      progressLabel: "Loading the 3D engine...",
    });
    try {
      const settingsLoader = deps.loadBambuProjectSettings || loadBambuProjectSettings;
      const settingsPromise = Promise.resolve().then(settingsLoader);
      settingsPromise.catch(() => {});
      const { builtItems, failures } = await buildPrintMeshes(targetItems, label);
      let result = null;
      if (builtItems.length) {
        dialogs.progress("Arranging X1C plates and writing 3MF...");
        const projectSettings = await settingsPromise;
        result = await buildBambu3mf(builtItems, { projectSettings });
        downloadBlob(result.blob, fileName);
      } else {
        await settingsPromise.catch(() => {});
      }
      if (failures.length) {
        const list = failures.map(({ job, message }) => `${job.orderNumber || "Order"} – ${job.name || "no name"}: ${message}`).join(" ");
        dialogs.error(new Error(`${result ? `Downloaded ${fileName} for the items that built. ` : ""}Error: ${failures.length} item${failures.length === 1 ? "" : "s"} could not be built. ${list} Fix the name or design on the item, then download again.`), "Some keychains could not be built.");
      } else {
        const plateSummary = result.plates.map((plate) => `${plate.name} (${plate.pieces})`).join(" · ");
        dialogs.complete({
          title: "Bambu Studio 3MF Ready",
          description: `Downloaded ${fileName}. Plates: ${plateSummary}. Open in Bambu Studio, slice, and print.`,
          metrics: [
            { label: "Plates", value: result.plates.length },
            { label: "Pieces", value: result.totalPieces },
          ],
        });
      }
    } catch (error) {
      dialogs.error(error, "Unable to build the Bambu Studio 3MF file. Reload the page and try again.");
    } finally {
      state.busy = false;
      render();
    }
  }

  async function download(targetItems, { title, label, zipName }) {
    if (state.busy || !targetItems.length) return;
    state.busy = true;
    render();
    dialogs.start({
      title,
      description: `Building STEP files for ${targetItems.length} item${targetItems.length === 1 ? "" : "s"} in this browser. The first build also loads the 3D engine (about 7 MB).`,
      progressLabel: "Loading the 3D engine...",
    });
    try {
      const { files, failures } = await buildFiles(targetItems, label);
      if (files.length) {
        dialogs.progress("Zipping STEP files...");
        downloadBlob(await createZip(files), zipName);
      }
      if (failures.length) {
        const list = failures.map(({ job, message }) => `${job.orderNumber || "Order"} – ${job.name || "no name"}: ${message}`).join(" ");
        dialogs.error(new Error(`${files.length ? "Downloaded the files that built. " : ""}Error: ${failures.length} item${failures.length === 1 ? "" : "s"} could not be built. ${list} Fix the name or design on the item, then download again.`), "Some keychains could not be built.");
      } else {
        dialogs.complete({
          title: "STEP Files Ready",
          description: `Downloaded ${zipName}. Open the files in Bambu Studio.`,
          metrics: [{ label: "Items", value: targetItems.length }, { label: "Files", value: files.length }],
        });
      }
    } catch (error) {
      dialogs.error(error, "Unable to build the STEP files. Reload the page and try again.");
    } finally {
      state.busy = false;
      render();
    }
  }

  /** One Bambu Studio 3MF file containing a single copy of one design. */
  async function downloadFile3mf(item, fileName) {
    if (state.busy) return;
    const job = jobFor(item);
    if (job.issue) {
      dialogs.error(new Error(`Error: ${job.issue}`), "This keychain is not ready to build.");
      return;
    }
    state.busy = true;
    render();
    dialogs.start({
      title: "Building 3MF File",
      description: `Building ${fileName} in this browser. The first build also loads the 3D engine (about 7 MB).`,
      progressLabel: `Building ${job.name} (${KEYCHAIN_DESIGNS[job.designKey].label})...`,
    });
    try {
      const settingsLoader = deps.loadBambuProjectSettings || loadBambuProjectSettings;
      const settingsPromise = Promise.resolve().then(settingsLoader);
      settingsPromise.catch(() => {});
      const { mesh } = await deps.buildKeychainPrintMesh(job.designKey, job.name);
      dialogs.progress("Writing Bambu Studio 3MF...");
      const projectSettings = await settingsPromise;
      const result = await buildBambu3mf([{
        orderNumber: job.orderNumber,
        designKey: job.designKey,
        name: job.name,
        backingColor: job.backingColor,
        nameColor: job.nameColor,
        copies: 1,
        mesh,
      }], { projectSettings });
      state.buildIssues.delete(item.id);
      downloadBlob(result.blob, fileName);
      dialogs.complete({
        title: "Bambu Studio 3MF Ready",
        description: `Downloaded ${fileName} (plate "${result.plates[0].name}"). Open it in Bambu Studio, slice, and print.`,
      });
    } catch (error) {
      const message = error?.message || "The 3D model could not be built.";
      state.buildIssues.set(item.id, { message, isNameProblem: Boolean(error?.isNameProblem) });
      dialogs.error(new Error(`Error: ${message} Fix the name or design on the item, then download again.`), "The keychain could not be built.");
    } finally {
      state.busy = false;
      render();
    }
  }

  /** One STEP file for one item (every copy of an item is the same model). */
  async function downloadFile(item, fileName) {
    if (state.busy) return;
    const job = jobFor(item);
    if (job.issue) {
      dialogs.error(new Error(`Error: ${job.issue}`), "This keychain is not ready to build.");
      return;
    }
    state.busy = true;
    render();
    dialogs.start({
      title: "Building STEP File",
      description: `Building ${fileName} in this browser. The first build also loads the 3D engine (about 7 MB).`,
      progressLabel: `Building ${job.name} (${KEYCHAIN_DESIGNS[job.designKey].label})...`,
    });
    try {
      const { step } = await deps.buildKeychainStep(job.designKey, job.name);
      state.buildIssues.delete(item.id);
      downloadBlob(step instanceof Blob ? step : new Blob([step], { type: "model/step" }), fileName);
      dialogs.complete({ title: "STEP File Ready", description: `Downloaded ${fileName}. Open it in Bambu Studio.` });
    } catch (error) {
      const message = error?.message || "The 3D model could not be built.";
      state.buildIssues.set(item.id, { message, isNameProblem: Boolean(error?.isNameProblem) });
      dialogs.error(new Error(`Error: ${message} Fix the name or design on the item, then download again.`), "The keychain could not be built.");
    } finally {
      state.busy = false;
      render();
    }
  }

  // ------------------------------------------------------------- edits
  async function saveDesign(item, designKey) {
    const job = jobFor(item);
    if (!job.designListingKey || state.busy) return;
    state.busy = true;
    render();
    dialogs.start({ title: "Saving Design", description: "Saving the 3D design for this listing. Other orders for the same listing use it too.", progressLabel: "Saving..." });
    try {
      const saved = await request((token) => saveListingProductionMethod({
        listingKey: job.designListingKey, productionMethod: "printed", keychainDesign: designKey || null, accessToken: token,
      }));
      state.methods.set(saved.listingKey, saved);
      items().filter((other) => jobFor(other).designListingKey === saved.listingKey).forEach((other) => state.buildIssues.delete(other.id));
      // No success popup: the card shows the new design. Errors still get a dialog.
      dialogs.close();
    } catch (error) {
      if (!handleAuth(error)) dialogs.error(error, "Unable to save the design. Try again.");
    } finally {
      state.busy = false;
      render();
    }
  }

  async function saveName(item, value) {
    if (state.busy) return;
    state.draftNames.set(item.id, value);
    state.busy = true;
    render();
    dialogs.start({ title: "Saving Name", description: "Saving the corrected keychain name.", progressLabel: "Saving..." });
    try {
      const saved = await request((token) => saveOrderItemKeychainName({ orderItemId: item.id, keychainName: value, accessToken: token }));
      item.keychainName = saved.keychainName;
      state.draftNames.delete(item.id);
      state.buildIssues.delete(item.id);
      dialogs.complete({ title: "Name Saved", description: saved.keychainName ? `The keychain will read "${saved.keychainName}".` : "The keychain will use the order's personalization name." });
    } catch (error) {
      if (!handleAuth(error)) dialogs.error(error, "Unable to save the name. Try again.");
    } finally {
      state.busy = false;
      render();
    }
  }

  async function mutateOrder(group, operation) {
    if (state.busy || state.loading) return;
    const words = { remove: ["Remove", "Removing", "removed from the batch"], complete: ["Complete", "Completing", "marked complete"] }[operation];
    const ok = await dialogs.confirm({
      title: `${words[0]} Order`,
      description: `${words[0]} order ${group.orderNumber || ""} (${group.items.length} item${group.items.length === 1 ? "" : "s"})?`,
      confirmLabel: words[0],
      isDanger: operation === "remove",
    });
    if (!ok) return;
    await runBatchMutation({
      title: `${words[1]} Order`,
      work: (token) => mutateSelectedProductionBatchItems(deps.getBatchId(), operation, group.items.map((item) => item.id), { accessToken: token }),
      done: `Order ${group.orderNumber || ""} ${words[2]}.`,
    });
  }

  async function actOnSelectedOrders(operation) {
    if (state.busy || state.loading) return;
    const list = groups();
    pruneState(list);
    const selectedGroups = list.filter((group) => state.checkedOrderIds.has(group.id));
    if (!selectedGroups.length) return;
    const selectedItems = selectedGroups.flatMap((group) => group.items);
    const selectedItemIds = selectedItems.map((item) => item.id);
    const label = { complete: "Mark as Complete", skip: "Skip", remove: "Remove from Batch" }[operation];
    const orderCount = selectedGroups.length;
    const itemCount = selectedItems.length;
    const selectionLabel = `${orderCount} selected order${orderCount === 1 ? "" : "s"} (${itemCount} item${itemCount === 1 ? "" : "s"})`;
    const attentionCount = operation === "complete" ? selectedItems.filter(itemIssue).length : 0;
    const description = operation === "complete"
      ? `Mark ${selectionLabel} complete and remove them from the 3D printed batch?${attentionCount ? ` ${attentionCount} selected item${attentionCount === 1 ? " still needs" : "s still need"} attention. Complete anyway?` : ""} Orders still in the acrylic batch keep their ShipStation batch tag.`
      : operation === "skip"
        ? `Skip ${selectionLabel} and remove them from the 3D printed batch? Already-completed order items remain complete.`
        : `Remove ${selectionLabel} from the 3D printed batch? Order items and their lifecycle statuses are preserved.`;

    state.busy = true;
    syncSelectionUi(list);
    let confirmed = false;
    try {
      confirmed = await dialogs.confirm({
        title: attentionCount ? "Complete Selected Orders With Items Needing Attention?" : `${label}?`,
        description,
        confirmLabel: label,
        cancelLabel: "Keep Orders",
        isDanger: operation !== "complete" || attentionCount > 0,
      });
    } catch {
      confirmed = false;
    }
    if (!confirmed) {
      state.busy = false;
      syncSelectionUi();
      focusQueueMenuToggle();
      return;
    }

    await executeBatchMutation({
      title: `${label}: Selected Orders`,
      description: `Updating ${selectionLabel} and synchronizing ShipStation tags.`,
      completeTitle: "Selected Orders Updated",
      work: (token) => mutateSelectedProductionBatchItems(deps.getBatchId(), operation, selectedItemIds, { accessToken: token }),
      done: `${label} finished for ${selectionLabel}.`,
      buildMetrics: (remainingGroups) => [
        { label: "Orders updated", value: orderCount },
        { label: "Items updated", value: itemCount },
        { label: "Remaining orders", value: remainingGroups.length },
      ],
      clearSelection: true,
      focusAfterClose: focusQueueMenuToggle,
      formatError: (error) => (error?.status === 409
        ? "Error: Selection changed before this action finished. Reload the batch and try again. Your edits and selection have been kept."
        : `Error: Unable to ${label.toLowerCase()}. Your edits and selection have been kept. Try again; if the problem continues, reload the batch.`),
    });
  }

  async function completeBatch() {
    if (state.busy || state.loading) return;
    const ok = await dialogs.confirm({
      title: "Complete 3D Printed Batch",
      description: `Mark all ${items().length} items complete and empty the 3D printed batch? Orders still in the acrylic batch keep their ShipStation batch tag.`,
      confirmLabel: "Complete Batch",
      isDanger: true,
    });
    if (!ok) {
      focusQueueMenuToggle();
      return;
    }
    await runBatchMutation({
      title: "Completing Batch",
      work: (token) => completeProductionBatch(deps.getBatchId(), { accessToken: token }),
      done: "The 3D printed batch is complete.",
      clearSelection: true,
      focusAfterClose: focusQueueMenuToggle,
    });
  }

  async function tagInShipStation() {
    if (state.busy || state.loading) return;
    state.busy = true;
    render();
    dialogs.start({ title: "Tagging in ShipStation", description: "Adding the Current Production Batch tag to the orders in this batch.", progressLabel: "Updating ShipStation tags..." });
    dialogs.onClose?.(focusQueueMenuToggle);
    try {
      const result = await request((token) => tagProductionBatchInShipStation(deps.getBatchId(), { accessToken: token }));
      const problems = (result.unmatchedOrders?.length || 0) + (result.failures?.length || 0);
      if (problems) {
        dialogs.error(new Error(`Error: ${problems} order${problems === 1 ? "" : "s"} could not be tagged.${result.unmatchedOrders?.length ? ` Not found in ShipStation: ${result.unmatchedOrders.join(", ")}.` : ""} Check those orders in ShipStation, then try again.`), "Some orders could not be tagged.");
      } else {
        dialogs.complete({ title: "ShipStation Tagged", description: "Orders in the 3D printed batch are tagged Current Production Batch.", metrics: [{ label: "Orders tagged", value: result.taggedOrders }, { label: "Old tags removed", value: result.removedTags }] });
      }
    } catch (error) {
      if (!handleAuth(error)) dialogs.error(error, "Unable to tag the batch in ShipStation. Try again before printing packing slips.");
    } finally {
      state.busy = false;
      render();
    }
  }

  async function runBatchMutation(options) {
    if (state.busy) return;
    state.busy = true;
    await executeBatchMutation(options);
  }

  async function executeBatchMutation({
    title,
    description = "Saving the batch and updating ShipStation tags.",
    completeTitle = "Batch Updated",
    work,
    done,
    buildMetrics = null,
    clearSelection = false,
    focusAfterClose = null,
    formatError = null,
  }) {
    render();
    dialogs.start({ title, description, progressLabel: "Saving..." });
    if (focusAfterClose) dialogs.onClose?.(focusAfterClose);
    try {
      const prevGroups = groups();
      const oldIndex = prevGroups.findIndex((group) => group.id === state.selectedId);
      const snapshot = await request(work);
      state.snapshot = { ...state.snapshot, ...snapshot, orderItems: snapshot.orderItems || [] };
      reportUnits();
      if (clearSelection) state.checkedOrderIds.clear();
      const nextGroups = groups();
      pruneState(nextGroups);
      if (!nextGroups.some((group) => group.id === state.selectedId)) {
        state.selectedId = nextGroups[Math.min(Math.max(oldIndex, 0), nextGroups.length - 1)]?.id || null;
        deps.onSelect?.(state.selectedId);
      }
      const tagging = snapshot.shipStationTagging || null;
      const unmatched = Array.isArray(tagging?.unmatchedOrders) ? tagging.unmatchedOrders : [];
      const failures = Array.isArray(tagging?.failures) ? tagging.failures : [];
      const taggingWarning = Boolean(tagging && (tagging.status !== "success" || unmatched.length || failures.length));
      const taggingNote = !tagging ? "" : taggingWarning
        ? ` Removals were saved, but ShipStation tagging is incomplete.${tagging.message ? ` ${tagging.message}` : ""}${unmatched.length ? ` Unmatched orders: ${unmatched.join(", ")}.` : ""}${failures.length ? ` Failed updates: ${failures.map((failure) => `${failure.orderNumber}: ${failure.message}`).join("; ")}.` : ""} Use Tag Batch in ShipStation in the 3D Printed Batch tools menu to retry before printing packing slips.`
        : " ShipStation tags now match the saved batch. Orders still in the acrylic batch keep Current Production Batch.";
      const baseMetrics = typeof buildMetrics === "function" ? buildMetrics(nextGroups) : [];
      const metrics = [
        ...baseMetrics,
        ...(tagging ? [
          { label: "Orders tagged", value: tagging.taggedOrders },
          { label: "Old tags removed", value: tagging.removedTags },
          { label: "Unmatched orders", value: unmatched.length },
          { label: "Failed updates", value: failures.length },
        ] : []),
      ];
      dialogs.complete({
        title: taggingWarning ? `${completeTitle}: Tagging Needs Attention` : completeTitle,
        description: `${done}${taggingNote}`,
        metrics,
        isError: taggingWarning,
      });
      deps.onBatchChanged?.();
    } catch (error) {
      if (!handleAuth(error)) {
        const formatted = typeof formatError === "function" ? formatError(error) : null;
        if (formatted) dialogs.error(new Error(formatted), formatted);
        else dialogs.error(error, "Unable to update the batch. Refresh and try again.");
      }
    } finally {
      state.busy = false;
      render();
    }
  }

  /** Opens the 3D preview for an item, using the name typed on its card. */
  async function view3d(item, typedName) {
    const job = jobFor(item);
    const name = String(typedName ?? job.name).trim();
    if (!job.designKey) {
      dialogs.error(new Error("Error: Choose a 3D design for this listing first."), "This keychain is not ready to preview.");
      return;
    }
    if (!name) {
      dialogs.error(new Error("Error: The name is blank. Type the name to print first."), "This keychain is not ready to preview.");
      return;
    }
    const unsaved = name !== String(job.name ?? "").trim();
    try {
      // Loaded on first use so the viewer adds nothing to page load.
      const { openKeychainViewer } = await import("./keychains/keychain-viewer.js");
      await openKeychainViewer({
        title: `${KEYCHAIN_DESIGNS[job.designKey].label}: ${name}`,
        subtitle: unsaved ? "Showing the name typed on the card. It is not saved yet, so downloads still use the saved name." : "",
        load: async () => {
          try {
            const built = await deps.buildKeychainMesh(job.designKey, name);
            if (!unsaved && state.buildIssues.delete(item.id)) render();
            return built;
          } catch (error) {
            // A saved name that cannot be built marks the card, as a failed
            // download does, so the error stays after the popup closes.
            if (!unsaved) {
              state.buildIssues.set(item.id, { message: error?.message || "The 3D model could not be built.", isNameProblem: Boolean(error?.isNameProblem) });
              render();
            }
            throw error;
          }
        },
      });
    } catch (error) {
      dialogs.error(error, "Unable to open the 3D preview. Reload the page and try again.");
    }
  }

  // ------------------------------------------------------------- render
  function designOptions(selected) {
    return [`<option value="">Choose a design...</option>`, ...KEYCHAIN_DESIGN_KEYS.map((key) =>
      `<option value="${key}"${key === selected ? " selected" : ""}>${escapeHtml(KEYCHAIN_DESIGNS[key].label)}</option>`)].join("");
  }

  function renderItem(item) {
    const job = jobFor(item);
    const buildIssue = state.buildIssues.get(item.id);
    const issue = buildIssue?.message || job.issue;
    const idBase = `printed-item-${String(item.id).replace(/[^A-Za-z0-9_-]/g, "-")}`;
    const designLabel = job.designKey ? KEYCHAIN_DESIGNS[job.designKey].label : "Design not chosen";
    const listingTitle = item.source?.listingTitle || "Order item";
    const imageUrl = listingImageUrl(item);
    const ams = amsSlotsForColors(job.backingColor, job.nameColor);
    const unmatched = unmatchedKeychainOptions(item);
    const nameHint = job.nameColorSpecified ? `AMS Slot ${ams.textSlot}` : `default · AMS Slot ${ams.textSlot}`;
    return `
      <article class="printed-item${issue ? " has-issue" : ""}" data-item-id="${escapeHtml(item.id)}">
        <header class="printed-item-header">
          ${imageUrl
            ? `<img class="listing-reference-image printed-listing-image" src="${escapeHtml(imageUrl)}" alt="" loading="lazy">`
            : `<span class="listing-reference-image printed-media-placeholder">No listing image</span>`}
          <div class="printed-item-heading">
            <h3>${escapeHtml(listingTitle)}</h3>
          </div>
          <span class="printed-copies">${job.copies} cop${job.copies === 1 ? "y" : "ies"}</span>
        </header>
        <div class="printed-item-fields">
          <div class="printed-field printed-design-field">
            <label for="${idBase}-design">3D design <span class="printed-field-hint">saved for this listing${job.title ? " and title" : ""}</span></label>
            <select id="${idBase}-design" data-action="design" ${job.designListingKey && !state.busy ? "" : "disabled"}>${designOptions(job.designKey)}</select>
            <div class="printed-design-row">
              ${job.designKey
                ? `<button type="button" class="printed-design-snapshot" data-action="view-3d" ${state.busy ? "disabled" : ""} title="Open the 3D preview with this item's name"><img src="${escapeHtml(designSnapshotUrl(job.designKey))}" alt="${escapeHtml(designLabel)} 3D design (sample name)" loading="lazy" width="126" height="84"></button>`
                : `<span class="printed-design-snapshot printed-media-placeholder">No 3D design linked</span>`}
              <button type="button" class="printed-button printed-view-3d" data-action="view-3d" ${state.busy || !job.designKey ? "disabled" : ""} title="${job.designKey ? "Preview this keychain in 3D" : "Choose a 3D design first"}">View 3D</button>
            </div>
          </div>
          <div class="printed-field">
            <label for="${idBase}-name">Name to print</label>
            <div class="printed-name-row">
              <input id="${idBase}-name" data-action="name" type="text" maxlength="40" value="${escapeHtml(state.draftNames.has(item.id) ? state.draftNames.get(item.id) : job.name)}" ${state.busy ? "disabled" : ""}>
              <button type="button" class="printed-button" data-action="save-name" ${state.busy ? "disabled" : ""}>Save Name</button>
            </div>
            ${job.title ? `<p class="printed-item-title">Title: <strong>${escapeHtml(job.title)}</strong></p>` : ""}
          </div>
          <dl class="printed-colors">
            <div><dt>Name color</dt><dd>${escapeHtml(job.nameColor)} <span class="printed-field-hint">(${escapeHtml(nameHint)})</span></dd></div>
            <div><dt>Backing color</dt><dd>${escapeHtml(job.backingColor || "—")} <span class="printed-field-hint">(AMS Slot ${ams.backingSlot})</span></dd></div>
          </dl>
        </div>
        ${unmatched.length ? `<div class="unmatched-options" aria-label="Other options">
          <span class="unmatched-options-heading">Other options <span class="unmatched-options-hint">(not used by the app yet)</span></span>
          ${unmatched.map(({ name, value }) => `<span class="unmatched-option">${escapeHtml(name)}: <strong>${escapeHtml(value)}</strong></span>`).join("")}
        </div>` : ""}
        <div class="printed-files" role="group" aria-labelledby="${idBase}-files">
          <span id="${idBase}-files" class="printed-files-label">Design file${job.fileNames.length === 1 ? "" : "s"}</span>
          ${job.fileNames.map((name) => {
            const threeMfName = name.replace(/\.step$/i, ".3mf");
            return `<div class="printed-file-row">
              <span class="printed-file-name">${escapeHtml(name)}</span>
              <button type="button" class="printed-button" data-action="download-file-3mf" data-file-name="${escapeHtml(threeMfName)}" ${state.busy || job.issue ? "disabled" : ""} title="Download a Bambu Studio 3MF with just this design">Download 3MF</button>
              <button type="button" class="printed-button" data-action="download-file" data-file-name="${escapeHtml(name)}" ${state.busy || job.issue ? "disabled" : ""} title="Download this STEP file">Download STEP</button>
            </div>`;
          }).join("")}
        </div>
        ${issue ? `<p class="printed-issue" role="alert">Error: ${escapeHtml(issue)}</p>` : ""}
      </article>`;
  }

  function itemIssue(item) {
    return state.buildIssues.get(item.id)?.message || jobFor(item).issue;
  }

  function renderStats(list) {
    const all = list.flatMap((group) => group.items);
    const files = all.reduce((sum, item) => sum + (itemIssue(item) ? 0 : jobFor(item).copies), 0);
    const attention = all.filter(itemIssue).length;
    return `<div class="order-stats printed-stats" aria-label="3D batch summary">
      <div><span>Orders</span><strong>${state.loading ? "…" : list.length}</strong></div>
      <div><span>Pieces ready</span><strong>${state.loading ? "…" : files}</strong></div>
      <div class="${attention ? "has-attention" : ""}"><span>Need attention</span><strong>${state.loading ? "…" : attention}</strong></div>
    </div>`;
  }

  function matchesSearch(group, query) {
    if (!query) return true;
    const text = [group.orderNumber, group.buyerName, ...group.items.flatMap((item) => {
      const job = jobFor(item);
      return [job.name, job.title, job.designKey ? KEYCHAIN_DESIGNS[job.designKey].label : "", item.source?.listingTitle];
    })].join(" ").toLowerCase();
    return text.includes(query);
  }

  function renderOrderRows(list) {
    const shown = visibleGroups(list);
    if (list.length && !shown.length) return `<p class="printed-batch-count">No orders match "${escapeHtml(state.search.trim())}".</p>`;
    const disabled = state.busy || state.loading;
    return shown.map((group) => {
      const issues = group.items.filter(itemIssue).length;
      const status = issues
        ? `<em class="printed-row-status is-warning">⚠ ${issues} need${issues === 1 ? "s" : ""} attention</em>`
        : `<em class="printed-row-status is-ready">Ready</em>`;
      const lines = group.items.map((item) => {
        const job = jobFor(item);
        const design = job.designKey ? KEYCHAIN_DESIGNS[job.designKey].label : "No design";
        return `<span class="printed-row-item">${escapeHtml(design)} · ${escapeHtml(job.name || "?")}${job.copies > 1 ? ` <b>×${job.copies}</b>` : ""}</span>`;
      }).join("");
      const isSelected = group.id === state.selectedId;
      const isChecked = state.checkedOrderIds.has(group.id);
      const orderLabel = group.orderNumber ? `order ${group.orderNumber}` : "order without order number";
      return `<div class="printed-order-row${isSelected ? " is-selected" : ""}" role="listitem">
        <input type="checkbox" class="batch-item-checkbox" data-action="toggle-order" data-order-id="${escapeHtml(group.id)}" aria-label="Select ${escapeHtml(orderLabel)}" ${isChecked ? "checked" : ""} ${disabled ? "disabled" : ""}>
        <button type="button" class="printed-order-button" data-action="select" data-order-id="${escapeHtml(group.id)}" aria-pressed="${isSelected}">
          <span class="printed-row-top"><strong>${orderNumberHtml(group, "No order number", { inButton: true })}</strong>${status}</span>
          <span class="printed-row-buyer">${escapeHtml(group.buyerName)}</span>
          ${lines}
        </button>
      </div>`;
    }).join("");
  }

  let renderedOrderId = null;

  function render() {
    const list = groups();
    pruneState(list);
    const selected = list.find((group) => group.id === state.selectedId) || null;
    const disabled = state.busy || state.loading;
    const refreshing = isRefreshBusy();
    const refreshDisabled = isRefreshDisabled();
    const selectedCount = state.checkedOrderIds.size;
    const queueScroll = root.querySelector(".printed-batch-queue")?.scrollTop || 0;
    const editorScroll = state.selectedId === renderedOrderId ? root.querySelector(".printed-batch-editor")?.scrollTop || 0 : 0;
    renderedOrderId = state.selectedId;
    root.innerHTML = `
      <section class="printed-batch-workspace">
        <aside class="printed-batch-queue" aria-label="3D printed batch orders">
          <div class="batch-header printed-batch-header">
            <div class="database-orders-heading-group">
              <h1>3D Printed Batch</h1>
              <button
                id="refreshPrintedBatchButton"
                class="orders-refresh-button"
                type="button"
                data-action="refresh"
                aria-label="Refresh 3D printed batch"
                title="${refreshing ? "Refreshing..." : "Refresh all data"}"
                aria-busy="${refreshing ? "true" : "false"}"
                ${refreshDisabled ? "disabled" : ""}
              >
                <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                  <path d="M21 3v5h-5" />
                </svg>
              </button>
            </div>
            <details class="batch-tools-menu printed-tools-menu">
              <summary class="batch-tools-toggle" aria-label="3D batch tools"></summary>
              <div class="batch-tools-popover">
                <div class="batch-tools-actions" role="menu" aria-label="3D batch actions">
                  <div class="batch-tools-group" aria-label="Batch output actions">
                    <p class="batch-tools-heading">Batch</p>
                    <button type="button" class="batch-tool-button" role="menuitem" data-action="download-batch-step" ${disabled || !list.length ? "disabled" : ""}><span class="batch-tool-label">Download Batch STEP Files</span></button>
                    <button type="button" class="batch-tool-button" role="menuitem" data-action="tag-shipstation" ${disabled || !list.length ? "disabled" : ""}><span class="batch-tool-label">Tag Batch in ShipStation</span></button>
                  </div>
                  <div class="batch-tools-group" aria-label="Selected Orders">
                    <p class="batch-tools-heading">Selected Orders</p>
                    <button type="button" class="batch-tool-button" role="menuitem" data-action="complete-selected" ${disabled || !selectedCount ? "disabled" : ""}><span class="batch-tool-label">Mark as Complete</span></button>
                    <button type="button" class="batch-tool-button" role="menuitem" data-action="skip-selected" ${disabled || !selectedCount ? "disabled" : ""}><span class="batch-tool-label">Skip</span></button>
                    <button type="button" class="batch-tool-button" role="menuitem" data-action="remove-selected" ${disabled || !selectedCount ? "disabled" : ""}><span class="batch-tool-label">Remove from Batch</span></button>
                  </div>
                </div>
              </div>
            </details>
            <div class="batch-quick-actions" aria-label="Frequent batch actions">
              <button type="button" class="batch-tool-button batch-quick-action batch-quick-action-primary" data-action="download-batch-3mf" ${disabled || !list.length ? "disabled" : ""}>
                <span class="batch-tool-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M12 4v10M8.5 10.5 12 14l3.5-3.5" /><path d="M5 16v1a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-1" /></svg></span>
                <span class="batch-tool-label">Download Batch 3MF</span>
              </button>
              <button type="button" class="batch-tool-button batch-quick-action" data-action="complete-batch" ${disabled || !list.length ? "disabled" : ""}>
                <span class="batch-tool-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></span>
                <span class="batch-tool-label">Complete Batch</span>
              </button>
            </div>
          </div>
          ${renderStats(list)}
          ${state.loadError ? `<p class="printed-issue" role="alert">Error: ${escapeHtml(state.loadError)} <button type="button" class="printed-button" data-action="retry">Retry</button></p>` : ""}
          <label class="printed-search">
            <span class="visually-hidden">Search 3D batch orders</span>
            <input type="search" data-action="search" placeholder="Search orders..." value="${escapeHtml(state.search)}">
          </label>
          <div class="batch-selection-bar">
            <label><input type="checkbox" data-action="select-all"> Select All</label>
            <output class="printed-selected-count" aria-live="polite">${selectedCount} selected</output>
          </div>
          <div class="printed-order-list" role="list">
            ${renderOrderRows(list)}
            ${!state.loading && !list.length && !state.loadError ? `<p class="printed-empty">No orders yet. On the Orders page, check 3D printed orders and choose Add Checked to 3D Printed Batch.</p>` : ""}
          </div>
        </aside>
        <section class="printed-batch-editor" aria-label="Selected 3D printed order">
          ${selected ? `
            <header class="printed-editor-header">
              <div>
                <h2>Order ${orderNumberHtml(selected, "")}</h2>
                <p>${escapeHtml(selected.buyerName)}</p>
              </div>
              <div class="printed-editor-actions">
                <button type="button" class="batch-primary-action" data-action="download-order-3mf" ${disabled ? "disabled" : ""}>Download Order 3MF</button>
                <details class="batch-tools-menu printed-tools-menu">
                  <summary class="batch-tools-toggle" aria-label="Order tools"></summary>
                  <div class="batch-tools-popover">
                    <div class="batch-tools-actions" role="menu" aria-label="Order actions">
                      <div class="batch-tools-group">
                        <p class="batch-tools-heading">Order</p>
                        ${selected.items.length > 1 ? `<button type="button" class="batch-tool-button" role="menuitem" data-action="download-order-step" ${disabled ? "disabled" : ""}><span class="batch-tool-label">Download Order STEP Files</span></button>` : ""}
                        <button type="button" class="batch-tool-button" role="menuitem" data-action="complete-order" ${disabled ? "disabled" : ""}><span class="batch-tool-label">Mark Complete</span></button>
                      </div>
                      <div class="batch-tools-group batch-tools-group-danger">
                        <button type="button" class="batch-tool-button" role="menuitem" data-action="remove-order" ${disabled ? "disabled" : ""}><span class="batch-tool-label">Remove from Batch</span></button>
                      </div>
                    </div>
                  </div>
                </details>
              </div>
            </header>
            <div class="printed-items">${selected.items.map(renderItem).join("")}</div>
          ` : `<div class="printed-empty"><h2>No order selected</h2><p>Select an order on the left.</p></div>`}
        </section>
      </section>`;
    syncSelectionUi(list);
    root.querySelector(".printed-batch-queue").scrollTop = queueScroll;
    root.querySelector(".printed-batch-editor").scrollTop = editorScroll;
  }

  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.tagName === "SELECT" || target.tagName === "INPUT") return;
    if (target.dataset.action === "open-order-link") {
      event.preventDefault();
      if (target.dataset.href) window.open(target.dataset.href, "_blank", "noopener");
      return;
    }
    const list = groups();
    const selected = list.find((group) => group.id === state.selectedId);
    const action = target.dataset.action;
    target.closest("details")?.removeAttribute("open");
    if (action === "select") {
      state.selectedId = target.dataset.orderId;
      deps.onSelect?.(state.selectedId);
      render();
    } else if (action === "retry") {
      void load();
    } else if (action === "refresh") {
      void (deps.onRefresh ? deps.onRefresh() : load());
    } else if (action === "download-batch-3mf") {
      void download3mf(items(), { title: "Building Batch 3MF", label: "batch", fileName: `3d-printed-batch-${zipStamp()}.3mf` });
    } else if (action === "download-batch-step") {
      void download(items(), { title: "Building Batch STEP Files", label: "batch", zipName: `3d-printed-batch-${zipStamp()}.zip` });
    } else if (action === "tag-shipstation") {
      void tagInShipStation();
    } else if (action === "complete-selected") {
      void actOnSelectedOrders("complete");
    } else if (action === "skip-selected") {
      void actOnSelectedOrders("skip");
    } else if (action === "remove-selected") {
      void actOnSelectedOrders("remove");
    } else if (action === "complete-batch") {
      void completeBatch();
    } else if (selected && action === "download-order-3mf") {
      void download3mf(selected.items, { title: "Building Order 3MF", label: "order", fileName: `order-${selected.orderNumber || "items"}.3mf` });
    } else if (selected && action === "download-order-step") {
      void download(selected.items, { title: "Building Order STEP Files", label: "order", zipName: `order-${selected.orderNumber || "items"}-step-files.zip` });
    } else if (selected && action === "complete-order") {
      void mutateOrder(selected, "complete");
    } else if (selected && action === "remove-order") {
      void mutateOrder(selected, "remove");
    } else if (action === "download-file-3mf") {
      const card = target.closest("[data-item-id]");
      const item = items().find((candidate) => candidate.id === card?.dataset.itemId);
      if (item) void downloadFile3mf(item, target.dataset.fileName);
    } else if (action === "download-file") {
      const card = target.closest("[data-item-id]");
      const item = items().find((candidate) => candidate.id === card?.dataset.itemId);
      if (item) void downloadFile(item, target.dataset.fileName);
    } else if (action === "view-3d") {
      const card = target.closest("[data-item-id]");
      const item = items().find((candidate) => candidate.id === card?.dataset.itemId);
      if (item) void view3d(item, card.querySelector("[data-action='name']")?.value);
    } else if (action === "save-name") {
      const card = target.closest("[data-item-id]");
      const item = items().find((candidate) => candidate.id === card?.dataset.itemId);
      if (item) void saveName(item, card.querySelector("[data-action='name']").value);
    }
  });

  root.addEventListener("input", (event) => {
    const action = event.target.dataset?.action;
    if (action === "search") {
      state.search = event.target.value;
      const list = groups();
      const listEl = root.querySelector(".printed-order-list");
      // Redraw only the rows so the search box keeps focus.
      if (listEl) listEl.innerHTML = renderOrderRows(list) + (list.length ? "" : listEl.querySelector(".printed-empty")?.outerHTML || "");
      syncSelectionUi(list);
    } else if (action === "name") {
      const card = event.target.closest("[data-item-id]");
      if (card?.dataset.itemId) state.draftNames.set(card.dataset.itemId, event.target.value);
    }
  });

  root.addEventListener("change", (event) => {
    const target = event.target;
    const action = target.dataset?.action;
    if (action === "toggle-order") {
      const orderId = target.dataset.orderId;
      if (!orderId) return;
      if (target.checked) state.checkedOrderIds.add(orderId);
      else state.checkedOrderIds.delete(orderId);
      syncSelectionUi();
      return;
    }
    if (action === "select-all") {
      for (const group of visibleGroups()) {
        if (target.checked) state.checkedOrderIds.add(group.id);
        else state.checkedOrderIds.delete(group.id);
      }
      syncSelectionUi();
      return;
    }
    if (action !== "design") return;
    const card = target.closest("[data-item-id]");
    const item = items().find((candidate) => candidate.id === card?.dataset.itemId);
    if (item) void saveDesign(item, target.value);
  });

  root.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.target.dataset?.action !== "name") return;
    event.preventDefault();
    const card = event.target.closest("[data-item-id]");
    const item = items().find((candidate) => candidate.id === card?.dataset.itemId);
    if (item) void saveName(item, event.target.value);
  });

  document.addEventListener("pointerdown", (event) => {
    for (const menu of root.querySelectorAll(".printed-tools-menu[open]")) {
      if (event.target instanceof Node && menu.contains(event.target)) continue;
      menu.removeAttribute("open");
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const openMenus = [...root.querySelectorAll(".printed-tools-menu[open]")];
    if (!openMenus.length) return;
    openMenus.forEach((menu) => menu.removeAttribute("open"));
    openMenus[openMenus.length - 1].querySelector("summary")?.focus();
  });

  return {
    get selectedId() { return state.selectedId; },
    isBusy() { return state.busy || state.loading; },
    hasUnsavedChanges,
    syncRefreshButton,
    refresh(options = {}) {
      return load(options);
    },
    open(orderId = null) {
      if (orderId) state.selectedId = orderId;
      void load();
    },
    reset() {
      state.batchId = null;
      state.snapshot = null;
      state.methods = new Map();
      state.selectedId = null;
      state.checkedOrderIds.clear();
      state.draftNames.clear();
      state.buildIssues.clear();
      state.search = "";
      root.innerHTML = "";
    },
  };
}
