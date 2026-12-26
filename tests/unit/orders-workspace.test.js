import { describe, expect, it } from "vitest";

import {
  filterGroupedOrders,
  getCheckedOrderIdsForBulkAction,
  getEtsyConnectionActionDescriptor,
  getEtsyImportProgressDescriptor,
  getEtsyImportSummary,
  getAmazonImportFailureDescription,
  getAmazonImportWarningDescription,
  getAmazonImportSummary,
  getMarketplaceImportPresentation,
  getOrderItemCustomizationWarning,
  getCopyableSavedBuild,
  getOrderLifecycleStatusDescriptor,
  getOrderItemStatusDescriptor,
  getOrderItemListingText,
  getSelectedGroupedOrder,
  getVisibleOrderSelectionState,
  getOrdersRetryLoadOptions,
  mergeOrdersPageState,
  normalizeOrdersWorkspaceState,
  getNextOrdersSort,
} from "../../src/orders-workspace.js";

describe("orders workspace helpers", () => {
  it("starts a new order-table column ascending and toggles the active column", () => {
    expect(getNextOrdersSort({ field: "shipByDate", direction: "asc" }, "buyerName"))
      .toEqual({ field: "buyerName", direction: "asc" });
    expect(getNextOrdersSort({ field: "buyerName", direction: "asc" }, "buyerName"))
      .toEqual({ field: "buyerName", direction: "desc" });
    expect(getNextOrdersSort({ field: "buyerName", direction: "desc" }, "buyerName"))
      .toEqual({ field: "buyerName", direction: "asc" });
  });
  it("replaces a reset page, clears stale checks, and merges later pages without duplicate groups", () => {
    const resetState = mergeOrdersPageState({
      currentOrders: [
        { id: "order:old", buyerName: "Old" },
        { id: "order:kept", buyerName: "Kept" },
      ],
      incomingOrders: [
        { id: "order:kept", buyerName: "Kept (fresh)" },
        { id: "order:new", buyerName: "New" },
      ],
      selectedOrderId: "order:kept",
      checkedOrderIds: new Set(["order:old", "order:kept"]),
      nextCursor: "page-2",
      hasMore: true,
      reset: true,
    });

    expect(resetState).toMatchObject({
      orders: [
        { id: "order:kept", buyerName: "Kept (fresh)" },
        { id: "order:new", buyerName: "New" },
      ],
      selectedOrderId: "order:kept",
      nextCursor: "page-2",
      hasMore: true,
    });
    expect([...resetState.checkedOrderIds]).toEqual(["order:kept"]);

    const appendState = mergeOrdersPageState({
      currentOrders: resetState.orders,
      incomingOrders: [
        { id: "order:new", buyerName: "Duplicate stale page" },
        { id: "order:later", buyerName: "Later" },
        { id: "order:later", buyerName: "Duplicate in the fetched page" },
      ],
      selectedOrderId: resetState.selectedOrderId,
      checkedOrderIds: resetState.checkedOrderIds,
      nextCursor: null,
      hasMore: false,
      reset: false,
    });

    expect(appendState.orders).toEqual([
      { id: "order:kept", buyerName: "Kept (fresh)" },
      { id: "order:new", buyerName: "New" },
      { id: "order:later", buyerName: "Later" },
    ]);
    expect(appendState.selectedOrderId).toBe("order:kept");
    expect([...appendState.checkedOrderIds]).toEqual(["order:kept"]);
    expect(appendState).toMatchObject({ nextCursor: null, hasMore: false });
  });

  it("retries a failed append as an append instead of treating the list as already loaded", () => {
    expect(getOrdersRetryLoadOptions({
      orders: [{ id: "order:page-one" }],
      failedLoadingMode: "append",
    })).toEqual({ append: true });

    expect(getOrdersRetryLoadOptions({
      orders: [],
      failedLoadingMode: "reset",
    })).toEqual({ reset: true });
  });

  it("normalizes grouped order payloads and preserves selected and checked ids when possible", () => {
    const selectedOrder = { id: "order:1002", buyerName: "Grace" };
    const result = normalizeOrdersWorkspaceState({
      payload: {
        orders: [
          { id: "order:1001", buyerName: "Ada" },
          selectedOrder,
          { id: "   ", buyerName: "Missing" },
          { id: 1003, buyerName: "Invalid" },
          null,
        ],
      },
      selectedOrderId: "order:1002",
      checkedOrderIds: ["order:1001", "order:missing", "order:1002"],
    });

    expect(result.orders).toEqual([
      { id: "order:1001", buyerName: "Ada" },
      selectedOrder,
    ]);
    expect(result.selectedOrderId).toBe("order:1002");
    expect(result.checkedOrderIds).toBeInstanceOf(Set);
    expect([...result.checkedOrderIds]).toEqual(["order:1001", "order:1002"]);
  });

  it("returns checked order ids as a set with only current order ids", () => {
    const result = normalizeOrdersWorkspaceState({
      payload: {
        orders: [
          { id: "order:1501", buyerName: "Ada" },
          { id: "order:1502", buyerName: "Grace" },
        ],
      },
      selectedOrderId: "order:1501",
      checkedOrderIds: ["order:1501", "order:1501", "order:missing", "order:1502"],
    });

    expect(result).toMatchObject({
      orders: [
        { id: "order:1501", buyerName: "Ada" },
        { id: "order:1502", buyerName: "Grace" },
      ],
      selectedOrderId: "order:1501",
    });
    expect(result.checkedOrderIds).toBeInstanceOf(Set);
    expect([...result.checkedOrderIds]).toEqual(["order:1501", "order:1502"]);
  });

  it("normalizes direct orders workspace state", () => {
    const result = normalizeOrdersWorkspaceState({
      orders: [
        { id: "order:1751", buyerName: "Ada" },
        { id: "order:1752", buyerName: "Grace" },
      ],
      selectedOrderId: "order:1752",
      checkedOrderIds: ["order:1751", "order:missing"],
    });

    expect(result.orders).toEqual([
      { id: "order:1751", buyerName: "Ada" },
      { id: "order:1752", buyerName: "Grace" },
    ]);
    expect(result.selectedOrderId).toBe("order:1752");
    expect(result.checkedOrderIds).toBeInstanceOf(Set);
    expect([...result.checkedOrderIds]).toEqual(["order:1751"]);
  });

  it("selects the first order when selection is missing and drops stale checked ids", () => {
    const result = normalizeOrdersWorkspaceState({
      payload: {
        orders: [
          { id: "order:2001", buyerName: "Ada" },
          { id: "order:2002", buyerName: "Grace" },
        ],
      },
      selectedOrderId: "order:missing",
      checkedOrderIds: new Set(["order:missing", "order:2002"]),
    });

    expect(result.selectedOrderId).toBe("order:2001");
    expect(result.checkedOrderIds).toBeInstanceOf(Set);
    expect([...result.checkedOrderIds]).toEqual(["order:2002"]);
  });

  it("returns null selection and no checked ids when the payload has no valid orders", () => {
    const result = normalizeOrdersWorkspaceState({
      payload: { orders: [{ id: "" }, { id: 42 }] },
      selectedOrderId: "order:missing",
      checkedOrderIds: ["order:missing"],
    });

    expect(result.orders).toEqual([]);
    expect(result.selectedOrderId).toBeNull();
    expect(result.checkedOrderIds).toBeInstanceOf(Set);
    expect([...result.checkedOrderIds]).toEqual([]);
  });

  it("selects the requested grouped order or falls back to the first order", () => {
    const orders = [
      { id: "order:3001", buyerName: "Ada" },
      { id: "order:3002", buyerName: "Grace" },
    ];

    expect(getSelectedGroupedOrder(orders, "order:3002")).toBe(orders[1]);
    expect(getSelectedGroupedOrder(orders, "order:missing")).toBe(orders[0]);
    expect(getSelectedGroupedOrder([], "order:missing")).toBeNull();
  });

  it("returns checked ids for bulk add", () => {
    expect(getCheckedOrderIdsForBulkAction(new Set(["order:4001", "", "order:4002"]))).toEqual([
      "order:4001",
      "order:4002",
    ]);
    expect(getCheckedOrderIdsForBulkAction(["order:4003", 42, "order:4004"])).toEqual([
      "order:4003",
      "order:4004",
    ]);
  });

  it("returns the imported Etsy listing title from source metadata", () => {
    expect(getOrderItemListingText({
      source: { listingTitle: "Custom RN Badge Reel" },
    })).toBe("Custom RN Badge Reel");
  });

  it("describes grouped order lifecycle status for UI indicators", () => {
    expect(getOrderLifecycleStatusDescriptor({ status: "open", items: [] })).toEqual({
      status: "open",
      label: "Open",
      className: "is-open",
    });

    expect(getOrderLifecycleStatusDescriptor({
      status: "open",
      items: [{ status: "complete" }, { status: "complete" }],
    })).toEqual({
      status: "complete",
      label: "Complete",
      className: "is-complete",
    });

    expect(getOrderLifecycleStatusDescriptor({
      items: [{ status: "skipped" }],
    })).toEqual({
      status: "skipped",
      label: "Skipped",
      className: "is-skipped",
    });
  });

  it("closes mixed terminal groups and keeps partially open groups actionable", () => {
    const closed = { id: "closed", status: "open", items: [{ status: "complete" }, { status: "skipped" }] };
    expect(getOrderLifecycleStatusDescriptor(closed)).toEqual({ status: "archived", label: "Closed", className: "is-archived" });
    expect(filterGroupedOrders([closed], { statusFilter: "open" })).toEqual([]);
    expect(filterGroupedOrders([closed], { statusFilter: "all" })).toEqual([closed]);
    for (const terminal of ["complete", "skipped"]) {
      const partial = { id: terminal, items: [{ status: "open" }, { status: terminal }] };
      expect(getOrderLifecycleStatusDescriptor(partial).status).toBe("open");
      expect(filterGroupedOrders([partial], { statusFilter: "open" })).toEqual([partial]);
    }
    expect(getOrderLifecycleStatusDescriptor({ status: "archived", items: [] }).label).toBe("Closed");
  });

  it("describes order item status for detail cards", () => {
    expect(getOrderItemStatusDescriptor({ status: "complete", isInActiveBatch: false })).toEqual({
      status: "complete",
      label: "Complete",
      detail: "Can be added back to the active batch",
      className: "is-complete",
    });

    expect(getOrderItemStatusDescriptor({ status: "skipped", isInActiveBatch: false })).toEqual({
      status: "skipped",
      label: "Skipped",
      detail: "Excluded from production batching",
      className: "is-skipped",
    });

    expect(getOrderItemStatusDescriptor({ status: "open", isInActiveBatch: true })).toEqual({
      status: "open",
      label: "Open",
      detail: "Already in active batch",
      className: "is-open",
    });
  });
  it("describes visible order selection for select-all controls", () => {
    expect(getVisibleOrderSelectionState([
      { id: "order:5001" },
      { id: "order:5002" },
    ], new Set(["order:5001"]))).toEqual({
      visibleOrderCount: 2,
      checkedVisibleOrderCount: 1,
      allVisibleChecked: false,
      someVisibleChecked: true,
    });

    expect(getVisibleOrderSelectionState([
      { id: "order:5001" },
      { id: "order:5002" },
    ], new Set(["order:5001", "order:5002", "order:hidden"]))).toEqual({
      visibleOrderCount: 2,
      checkedVisibleOrderCount: 2,
      allVisibleChecked: true,
      someVisibleChecked: false,
    });

    expect(getVisibleOrderSelectionState([], new Set(["order:hidden"]))).toEqual({
      visibleOrderCount: 0,
      checkedVisibleOrderCount: 0,
      allVisibleChecked: false,
      someVisibleChecked: false,
    });
  });

  it("filters grouped orders by search text, status, and active batch membership", () => {
    const orders = [
      {
        id: "order:1001",
        orderNumber: "1001",
        buyerName: "Ada Lovelace",
        status: "open",
        isInActiveBatch: true,
        items: [{
          id: "item-1",
          listingId: "listing-1",
          transactionId: "txn-1",
          importedColor: "Pink",
          shipByDate: "2026-07-06",
          isInActiveBatch: true,
          design: { text: "Ada RN", lines: [{ text: "Ada" }, { text: "RN" }] },
          source: { listingTitle: "Badge Reel" },
        }],
      },
      {
        id: "order:1002",
        orderNumber: "1002",
        buyerName: "Grace Hopper",
        status: "complete",
        isInActiveBatch: false,
        items: [{
          id: "item-2",
          listingId: "listing-2",
          transactionId: "txn-2",
          importedColor: "Blue",
          isInActiveBatch: false,
          design: { text: "Grace MD", lines: [{ text: "Grace" }, { text: "MD" }] },
          source: { listingTitle: "Stethoscope Badge" },
        }],
      },
      {
        id: "order:1003",
        orderNumber: "1003",
        buyerName: "Katherine Johnson",
        status: "skipped",
        isInActiveBatch: false,
        items: [{
          id: "item-3",
          listingId: "listing-3",
          transactionId: "txn-3",
          importedColor: "Green",
          isInActiveBatch: false,
          status: "skipped",
          design: { text: "Katherine RN", lines: [{ text: "Katherine" }, { text: "RN" }] },
          source: { listingTitle: "Skipped Badge" },
        }],
      },
    ];

    expect(filterGroupedOrders(orders, {
      searchTerm: "stethoscope",
      statusFilter: "all",
      batchFilter: "all",
    }).map((order) => order.id)).toEqual(["order:1002"]);

    expect(filterGroupedOrders(orders, {
      searchTerm: "",
      statusFilter: "open",
      batchFilter: "inBatch",
    }).map((order) => order.id)).toEqual(["order:1001"]);

    expect(filterGroupedOrders(orders, {
      searchTerm: "",
      statusFilter: "complete",
      batchFilter: "notInBatch",
    }).map((order) => order.id)).toEqual(["order:1002"]);

    expect(filterGroupedOrders(orders, {
      searchTerm: "2026-07-06",
      statusFilter: "all",
      batchFilter: "all",
    }).map((order) => order.id)).toEqual(["order:1001"]);


    expect(filterGroupedOrders(orders, {
      searchTerm: "",
      statusFilter: "skipped",
      batchFilter: "notInBatch",
    }).map((order) => order.id)).toEqual(["order:1003"]);

    expect(filterGroupedOrders(orders, {
      searchTerm: "",
      statusFilter: "open",
      batchFilter: "all",
    }).map((order) => order.id)).toEqual(["order:1001"]);
  });

  it("detects copyable saved builds from cachedBuild or previousCompletedBuild", () => {
    const cachedBuild = {
      signature: "completed-signature",
      layout: { svg: "<svg data-current></svg>" },
      analysis: { connectedComponentCount: 1 },
    };
    const previousCompletedBuild = {
      signature: "previous-signature",
      layout: { svg: "<svg data-previous></svg>" },
      analysis: { connectedComponentCount: 2 },
    };

    expect(getCopyableSavedBuild({
      completedSettingsSignature: "completed-signature",
      cachedBuild,
      previousCompletedBuild,
    })).toEqual(cachedBuild);

    expect(getCopyableSavedBuild({
      completedSettingsSignature: "previous-signature",
      cachedBuild,
      previousCompletedBuild,
    })).toEqual(previousCompletedBuild);
  });

  it("detects copyable saved builds from nested order item design data", () => {
    const cachedBuild = {
      signature: "current-design-signature",
      layout: { svg: "<svg data-current-design></svg>" },
      analysis: { connectedComponentCount: 1 },
    };
    const previousCompletedBuild = {
      signature: "previous-design-signature",
      layout: { svg: "<svg data-previous-design></svg>" },
      analysis: { connectedComponentCount: 2 },
    };

    expect(getCopyableSavedBuild({
      design: {
        completedSettingsSignature: "previous-design-signature",
        cachedBuild,
        previousCompletedBuild,
      },
    })).toEqual(previousCompletedBuild);
  });

  it("falls back to the first valid saved build candidate when no completed signature exists", () => {
    const previousCompletedBuild = {
      signature: "previous-signature",
      layout: { svg: "<svg data-previous></svg>" },
      analysis: { connectedComponentCount: 2 },
    };

    expect(getCopyableSavedBuild({
      completedSettingsSignature: null,
      cachedBuild: { signature: "bad-cached", layout: { svg: "<svg></svg>" } },
      previousCompletedBuild,
    })).toEqual(previousCompletedBuild);

    expect(getCopyableSavedBuild({
      completedSettingsSignature: "",
      cachedBuild: {
        signature: "cached-signature",
        layout: { svg: "<svg data-current></svg>" },
        analysis: { connectedComponentCount: 1 },
      },
      previousCompletedBuild,
    })).toMatchObject({ signature: "cached-signature" });
  });
});
describe("Etsy workspace descriptors", () => {
  it("describes connection actions and importing state", () => {
    expect(getEtsyConnectionActionDescriptor({ status: "disconnected" })).toEqual({
      label: "Connect Etsy Shop", disabled: false,
    });
    expect(getEtsyConnectionActionDescriptor({ status: "connected" })).toEqual({
      label: "Import from Etsy", disabled: false,
    });
    expect(getEtsyConnectionActionDescriptor({ status: "reconnect_required" })).toEqual({
      label: "Reconnect Etsy Shop", disabled: false,
    });
    expect(getEtsyConnectionActionDescriptor({ status: "connected", importing: true })).toEqual({
      label: "Importing…", disabled: true,
    });
  });

  it("normalizes progress and summarizes all outcomes", () => {
    expect(getEtsyImportProgressDescriptor({ stage: "fetching_receipts" })).toEqual({
      label: "Fetching Etsy receipts…", determinate: false, value: null, max: null,
    });
    expect(getEtsyImportProgressDescriptor({ stage: "importing_items", processed: 6, total: 14 })).toEqual({
      label: "Importing 6 of 14 order items…", determinate: true, value: 6, max: 14,
    });
    expect(getEtsyImportProgressDescriptor({ stage: "importing_items", processed: 99, total: -3 })).toMatchObject({
      determinate: false, value: null, max: null,
    });
    expect(getEtsyImportProgressDescriptor({ stage: "importing_items", processed: 0, total: 0 })).toEqual({
      label: "Importing 0 of 0 order items\u2026", determinate: false, value: null, max: null,
    });
    expect(getEtsyImportSummary({ imported: 1, existing: 2, customizationNeeded: 1, failed: 0 }))
      .toBe("1 order imported, 2 existing orders, 1 item needing customization, 0 failures.");
  });

  it("identifies failed Etsy orders and explains that another import retries them", () => {
    const etsy = { imported: 0, failed: 1, failedOrderNumbers: ["4173350200"] };
    expect(getEtsyImportSummary(etsy)).toContain("Failed Etsy orders: 4173350200. Run Import again to retry unresolved orders.");
    expect(getMarketplaceImportPresentation({ etsy }).description).toContain("Failed Etsy orders: 4173350200. Run Import again to retry unresolved orders.");
    expect(getEtsyImportSummary({ failed: 1, failedOrderNumbers: ["<script>"] })).not.toContain("<script>");
  });

  it("uses marketplace-neutral customization guidance for Etsy and Amazon items", () => {
    expect(getOrderItemCustomizationWarning({
      source: { customizationNeeded: true },
    })).toEqual({
      label: "No personalization text",
      detail: "This order has no personalization text. Check it in Seller Central before production.",
    });
    expect(getOrderItemCustomizationWarning({
      source: { source: { marketplace: "amazon", customizationNeeded: true } },
    })).toEqual({
      label: "No personalization text",
      detail: "This order has no personalization text. Check it in Seller Central before production.",
    });
    expect(getOrderItemCustomizationWarning({ source: { customizationNeeded: false } })).toBeNull();
  });

  it("follows the open alerts once they have loaded, not what the import saw", () => {
    const item = { id: "1", source: { customizationNeeded: true } };
    expect(getOrderItemCustomizationWarning(item, new Map([["1", ["text"]]]))?.label).toBe("No personalization text");
    expect(getOrderItemCustomizationWarning(item, new Map([["1", ["color", "text"]]]))?.label).toBe("No color or text");
    expect(getOrderItemCustomizationWarning(item, new Map([["1", ["choice"]]]))?.label).toBe("No color or other choice");
    expect(getOrderItemCustomizationWarning(item, new Map())).toBeNull();
  });
});

describe("Amazon workspace descriptors", () => {
  it("summarizes Amazon and Etsy item outcomes separately with totals and no review row", () => {
    // Break caught: the combined dialog loses marketplace attribution, calculates totals incorrectly,
    // or restores the redundant customization-review metric.
    expect(getMarketplaceImportPresentation({
      amazon: { importedItems: 6, existingItems: 2, failed: 1 },
      etsy: { imported: 3, existing: 4, failed: 0 },
    })).toEqual({
      title: "Import Completed with Issues",
      description: "Amazon and Etsy orders have been checked.",
      rows: [
        { label: "Imported", amazon: 6, etsy: 3, total: 9 },
        { label: "Existing", amazon: 2, etsy: 4, total: 6 },
        { label: "Failed", amazon: 1, etsy: 0, total: 1 },
      ],
    });

    expect(getMarketplaceImportPresentation({
      amazon: { importedItems: 2, existingItems: 1, failed: 0 },
      etsy: { imported: 1, existing: 0, failed: 0 },
    }).title).toBe("Import Complete");
  });

  it("formats a safe Amazon Notes to Buyer synchronization warning", () => {
    // Break caught: a non-blocking note warning is rendered as a failure, or its safe order/action context is lost.
    expect(getAmazonImportWarningDescription({
      warnings: 1,
      warningDetails: [{
        orderNumber: "114-7445306-8228220",
        stage: "notes_update",
        summary: "ShipStation Notes to Buyer is too long to update.",
      }],
    })).toBe(
      "Amazon order 114-7445306-8228220 was imported, but ShipStation Notes to Buyer could not be updated because the note is too long.",
    );
  });

  it("formats every safe Amazon note and tag warning with order and action context", () => {
    // Break caught: only the first safe warning is shown, or generic note/tag warnings lose the affected action.
    expect(getAmazonImportWarningDescription({
      warnings: 3,
      warningDetails: [
        {
          orderNumber: "111-0000001-0000001",
          stage: "notes_update",
          summary: "ShipStation Notes to Buyer is too long to update.",
        },
        {
          orderNumber: "111-0000002-0000002",
          stage: "notes_update",
          summary: "ShipStation synchronization could not be completed.",
        },
        {
          orderNumber: "111-0000003-0000003",
          stage: "tag_update",
          summary: "ShipStation synchronization could not be completed.",
        },
      ],
    })).toBe([
      "Amazon order 111-0000001-0000001 was imported, but ShipStation Notes to Buyer could not be updated because the note is too long.",
      "Amazon order 111-0000002-0000002 was imported, but ShipStation Notes to Buyer could not be updated.",
      "Amazon order 111-0000003-0000003 was imported, but the ShipStation Customization Needed tag could not be removed.",
    ].join(" "));
  });

  it("formats every safe Amazon warning beyond ten without a generic fallback", () => {
    // Break caught: the operation dialog hides order/action context after the tenth safe warning.
    const warningDetails = Array.from({ length: 11 }, (_, index) => ({
      orderNumber: `111-${String(index + 1).padStart(7, "0")}-${String(index + 1).padStart(7, "0")}`,
      stage: "tag_update",
      summary: "ShipStation synchronization could not be completed.",
    }));

    const description = getAmazonImportWarningDescription({ warnings: 11, warningDetails });

    expect(description).toContain(
      "Amazon order 111-0000011-0000011 was imported, but the ShipStation Customization Needed tag could not be removed.",
    );
    expect(description).not.toContain(
      "One or more Amazon orders were imported, but ShipStation synchronization could not be completed.",
    );
  });

  it("uses a fixed warning description for malformed or untrusted Amazon warning details", () => {
    // Break caught: warning fields inject customer or upstream data into the successful completion dialog.
    const fallback = "One or more Amazon orders were imported, but ShipStation synchronization could not be completed.";
    const hostileValues = [
      "Buyer Daphne Private https://example.test/customization",
      "notes_update<script>alert('private')</script>",
      "ShipStation Notes to Buyer is too long to update. Buyer address: 1 Private Way",
    ];
    const invalidDetails = [
      undefined,
      { orderNumber: hostileValues[0], stage: "notes_update", summary: "ShipStation Notes to Buyer is too long to update." },
      { orderNumber: "114-7445306-8228220", stage: hostileValues[1], summary: "ShipStation Notes to Buyer is too long to update." },
      { orderNumber: "114-7445306-8228220", stage: "notes_update", summary: hostileValues[2] },
    ];

    for (const warning of invalidDetails) {
      const description = getAmazonImportWarningDescription({
        warnings: 1,
        warningDetails: warning ? [warning] : [],
      });
      expect(description).toBe(fallback);
      for (const hostileValue of hostileValues) expect(description).not.toContain(hostileValue);
    }
    expect(getAmazonImportWarningDescription({ warnings: 0, warningDetails: invalidDetails })).toBeNull();
  });

  it("formats the first safe Amazon import failure and counts remaining failures", () => {
    // Break caught: the operator sees only aggregate counts instead of the safe order-specific failure reason.
    const failure = {
      orderNumber: "111-0318024-9415409",
      stage: "notes_update",
      reasonCode: "required_field",
      summary: "Package weight is required.",
    };

    expect(getAmazonImportFailureDescription({ failed: 1, failures: [failure] })).toBe(
      "Amazon order 111-0318024-9415409 failed while updating ShipStation notes: Package weight is required.",
    );
    expect(getAmazonImportFailureDescription({ failed: 2, failures: [failure, failure] })).toBe(
      "Amazon order 111-0318024-9415409 failed while updating ShipStation notes: Package weight is required. One additional Amazon order failed.",
    );
  });

  it("uses a generic failure description for absent or untrusted Amazon failure details", () => {
    // Break caught: malformed completion fields can inject customer or upstream content into the operation dialog.
    const fallback = "One or more Amazon orders could not be imported. Please retry or check the production logs.";
    const hostileValues = [
      "Buyer Daphne Private https://example.test/customization",
      "notes_update<script>alert('private')</script>",
      "PRIVATE_UPSTREAM_REASON",
      "Package weight is required. Buyer address: 1 Private Way",
      "Buyer_Daphne_Private",
    ];
    const invalidFailures = [
      undefined,
      { orderNumber: hostileValues[0], stage: "notes_update", reasonCode: "required_field", summary: "Package weight is required." },
      { orderNumber: hostileValues[4], stage: "notes_update", reasonCode: "required_field", summary: "Package weight is required." },
      { orderNumber: "111-0318024-9415409", stage: hostileValues[1], reasonCode: "required_field", summary: "Package weight is required." },
      { orderNumber: "111-0318024-9415409", stage: "toString", reasonCode: "required_field", summary: "Package weight is required." },
      { orderNumber: "111-0318024-9415409", stage: "notes_update", reasonCode: hostileValues[2], summary: "Package weight is required." },
      { orderNumber: "111-0318024-9415409", stage: "notes_update", reasonCode: "required_field", summary: hostileValues[3] },
    ];

    for (const failure of invalidFailures) {
      const description = getAmazonImportFailureDescription({ failed: 1, failures: failure ? [failure] : [] });
      expect(description).toBe(fallback);
      for (const hostileValue of hostileValues) expect(description).not.toContain(hostileValue);
    }
    expect(getAmazonImportFailureDescription({ failed: 0, failures: invalidFailures })).toBeNull();
  });

  it("summarizes the seven approved Amazon import outcomes", () => {
    expect(getAmazonImportSummary({
      processedShipments: 3,
      importedItems: 4,
      existingItems: 2,
      alreadyProcessedShipments: 1,
      customizationNeeded: 2,
      warnings: 1,
      failed: 0,
      customerName: "Do not render",
      signedUrl: "https://zme-caps.amazon.com/private",
    })).toBe(
      "3 shipments processed, 4 items imported, 2 existing items, 1 shipment not awaiting customization, 2 items needing customization, 1 warning, 0 failures.",
    );
  });

  it("normalizes invalid Amazon summary counts without exposing extra fields", () => {
    expect(getAmazonImportSummary({
      processedShipments: -4,
      importedItems: "not-a-count",
      existingItems: 1.8,
      alreadyProcessedShipments: Number.POSITIVE_INFINITY,
      customizationNeeded: null,
      warnings: "not-a-count",
      failed: 1,
      apiKey: "secret",
    })).toBe(
      "0 shipments processed, 0 items imported, 0 existing items, 0 shipments not awaiting customization, 0 items needing customization, 0 warnings, 1 failure.",
    );
  });
});
