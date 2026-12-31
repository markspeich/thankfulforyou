import {
  computeGuideOverflow,
  DEFAULT_BACKING_MM,
  DESIGN_BLEED_MM,
  PREVIEW_BOX_HEIGHT_MM,
  PREVIEW_BOX_WIDTH_MM,
  PREVIEW_LABEL_RIGHT_MM,
  PREVIEW_MARGIN_MM,
  PX_PER_MM,
  computeLineScaleFactors,
  computeMixedFitScale,
  computeMixedScaleBounds,
  computePreviewFrame,
  computeTextFitScale,
  buildScaledTextBounds,
  measureLineBounds,
} from "./layout-math.js";
import {
  formatCustomerFontSelection,
  normalizeCustomerFontAlias,
  normalizeCustomerFontSelections,
  overlayCustomerFontsOnLines,
  resolveCustomerFont,
  resolveNewTextLineFontSettings,
} from "./amazon-customer-fonts.js";
import {
  buildPresetLines,
  deleteBoundingSizePresetDefinitionLocally,
  deletePresetDefinitionLocally,
  getBoundingSizePresetDefinitionsForEditor,
  getDefaultPresetId,
  getPresetDefinitionForEditor,
  getPresetFixedItems,
  getPresetFixedDesignText,
  getPresetGlobalDefaults,
  getPresetIdForListingId,
  getPresetOptions,
  getPresetSnapshot,
  getPresetTargetedLineFontId,
  hasPresetMappingForListingId,
  inferPresetDefinitionFromSettings,
  isValidPresetId,
  loadPresetRegistry,
  removeListingAssignment,
  saveBoundingSizePresetDefinitionLocally,
  savePresetDefinitionLocally,
  upsertListingAssignment,
} from "./presets.js";
import { deletePreset, deleteSizeGuide, savePresetSnapshot as sendPresetSnapshot } from "./preset-api.js";
import { computeLineMaskMetrics } from "./text-metrics.js";
import { DEFAULT_TEXT_COLOR, resolveTextColorName } from "./text-color.js";
import { presetUsesFont } from "./preset-fonts.js";
import { buildFontCoverageSummary, formatUnsupportedCharacters } from "./font-coverage.js";
import { getRenderableTextLines } from "./text-lines.js";
import { shouldUsePostStretchBackingOffset, shouldUseRasterTextPreview } from "./preview-rendering.js";
import { findPairOffsetPx } from "./bridge-geometry.js";
import {
  buildSettingsSignature,
  cachedBuildMatchesResolvedFontAssets,
  getSettingsSignatureCandidates,
} from "./order-signatures.js";
import {
  isBatchSnapshotEmpty,
  isRevisionOnlyProductionBatchConflict,
  isAttemptedProductionBatchOrderAcknowledged,
} from "./production-batch-sync.js";
import { buildBatchSyncStatus } from "./production-batch-sync-status.js";
import { buildProductionBatchSaveRequestSnapshot } from "./production-batch-save-request.js";
import {
  applyLayoutControlsSnapshot,
  buildLayoutControlsSnapshot,
} from "./layout-controls-clipboard.js";
import {
  buildGlyphLayoutRuns,
  resolveNextGlyphMaskOrigin,
  resolveNextLineOffsetMm,
} from "./glyph-layout.js";
import { buildReloadedPresetSettings } from "./preset-selection.js";
import { buildBatchExportRows, buildLightBurnPages } from "./production-batch-export-order.js";
import { LIGHTBURN_HELPER_DOWNLOAD_URL, sendFileToLightBurn } from "./lightburn-helper.js";
import {
  completeProductionBatch,
  tagProductionBatchInShipStation,
  mutateSelectedProductionBatchItems,
  fetchProductionBatchSnapshot,
  fetchBatchSession,
  fetchBatchUnitCounts,
  ProductionBatchConflictError,
  removeProductionBatchItem,
  saveProductionBatchSnapshot,
} from "./production-batch-api.js";
import {
  addOrderItemToProductionBatch,
  addOrdersToProductionBatch,
  autoBatchOrders,
  fetchAmazonCustomizationPreviewUrl,
  fetchWorkspaceOrderDetail,
  fetchWorkspaceOrderSummaries,
  importWorkspaceOrders,
  refreshOrderProductionTags,
  updateOrderItemLifecycleStatus,
} from "./orders-api.js";
import { itemNeedsProductionTag, PRODUCTION_METHOD_LABELS, resolveProductionMethod } from "./production-method.js";
import {
  beginEtsyAuthorization,
  fetchEtsyConnection,
  importEtsyOrders,
} from "./etsy-api.js";
import { importAmazonOrders } from "./amazon-api.js";
import {
  isAuthenticationError,
  runAuthenticatedRequest,
} from "./authenticated-request.js";
import {
  getEtsyConnectionActionDescriptor,
  getEtsyImportSummary,
  getAmazonImportFailureDescription,
  getAmazonImportWarningDescription,
  getAmazonImportSummary,
  getMarketplaceImportPresentation,
  getOrderItemCustomizationWarning,
  getCheckedOrderIdsForBulkAction,
  getCopyableSavedBuild,
  getOrderItemStatusDescriptor,
  getOrderLifecycleStatusDescriptor,
  getOrderItemListingText as getDatabaseOrderItemListingText,
  getOrdersRetryLoadOptions,
  getNextOrdersSort,
  getVisibleOrderSelectionState,
  mergeOrdersPageState,
  normalizeOrdersWorkspaceState,
} from "./orders-workspace.js";
import {
  badgeReelTypeLabel,
  findBadgeReelTypeCandidate,
} from "./badge-reel-types.js";
import {
  authEmailLinkNeedsPassword,
  completeAuthEmailLink,
  getAccessToken,
  getSignedInSession,
  readAuthEmailLinkFromUrl,
  signOutBrowserSession,
  signInWithPassword as signInOperatorWithPassword,
  stripAuthEmailLinkFromUrl,
  updateSignedInPassword,
} from "./auth-session.js";
import {
  buildImportedBatchIdentity,
  parseImportedItems,
} from "./etsy-import.js";
import {
  chooseProductionBatchStartupState,
  createProductionBatchSnapshot,
} from "./production-batch-model.js";
import {
  buildBoundingSizePresetFingerprint,
  formatBoundingSizePresetDisplayLabel,
  DEFAULT_BOUNDING_SIZE_PRESET_ID,
  getBoundingSizePresetOptions,
  isBuiltInBoundingSizePresetId,
  isNoSizeGuideId,
  isValidBoundingSizePresetId,
  normalizeBoundingSizePresetDefinition,
  resolveBoundingSizePreset,
} from "./bounding-size-presets.js";
import {
  buildFontOptions,
  createWorkspaceFont,
  describeFontVersions,
  archiveWorkspaceFont,
  getFontLibraryOptions,
  getFontRenderingIssue,
  getSelectableFontOptions,
  loadWorkspaceFontOptions,
  restoreWorkspaceFont,
  registerBrowserFonts,
  replaceWorkspaceFont,
  resolveFontOption,
  updateWorkspaceFontSettings,
} from "./fonts.js";
import {
  createWorkspaceFixedDesign,
  deleteWorkspaceFixedDesign,
  fetchWorkspaceFixedDesigns,
  replaceWorkspaceFixedDesign,
} from "./fixed-design-api.js";
import {
  normalizeFixedDesignRecord,
  normalizeFixedDesignRecords,
  resolveFixedDesignReference,
  settingsNeedFixedDesignRecords,
} from "./fixed-designs.js";
import {
  DEFAULT_WORKSPACE,
  NOT_FOUND_WORKSPACE,
  buildAppPath as buildRoutePath,
  readAmazonAdsPage,
  readAppRouteFromPathname,
} from "./app-routes.js";
import { createAlertsPage } from "./alerts-page.js";
import { createTodoPage } from "./todo-page.js";
import { createListingsPage } from "./listings-page.js";
import { createAmazonAdsPage } from "./amazon-ads-page.js";
import { createBatchUnitCounts } from "./batch-unit-counts.js";
import { createPrintedBatchWorkspace } from "./printed-batch-workspace.js";
import { createDashboardWorkspace } from "./dashboard-workspace.js";
import { buildMarketplaceOrderUrl, buildMarketplaceOrderUrlForSource, getSourceMarketplace, marketplaceDisplayName } from "./marketplace-order-links.js";
import { buildKeychainMesh, buildKeychainPrintMesh, buildKeychainStep } from "./keychains/keychain-client.js";

let orderColorEditIntentOrderId = null;
let orderTextColorEditIntentOrderId = null;
const orderMetadataEditing = {
  colorName: false,
  textColorName: false,
  quantity: false,
};
const orderMetadataOriginalValues = {
  colorName: "",
  textColorName: "",
  quantity: "",
};

let FONT_OPTIONS = buildFontOptions();
let FONT_BY_ID = new Map(FONT_OPTIONS.map((font) => [font.id, font]));
let workspaceFontAliases = [];
const DEFAULT_PREVIEW_WIDTH_MM = PREVIEW_BOX_WIDTH_MM + PREVIEW_MARGIN_MM * 2 + PREVIEW_LABEL_RIGHT_MM;
const DEFAULT_PREVIEW_HEIGHT_MM = PREVIEW_BOX_HEIGHT_MM + PREVIEW_MARGIN_MM * 2;
const PREVIEW_INNER_GUIDE_WIDTH_MM = 1.6 * 25.4;
const PREVIEW_INNER_GUIDE_HEIGHT_MM = 1.1 * 25.4;
const PREVIEW_INNER_GUIDE_INSET_X_MM = (PREVIEW_BOX_WIDTH_MM - PREVIEW_INNER_GUIDE_WIDTH_MM) / 2;
const PREVIEW_INNER_GUIDE_INSET_Y_MM = (PREVIEW_BOX_HEIGHT_MM - PREVIEW_INNER_GUIDE_HEIGHT_MM) / 2;
const DEFAULT_ZOOM = 3;
// Room the automatic zoom keeps around the size guide for its labels and the backing border.
const PREVIEW_FIT_INSETS_MM = { top: 5.5, right: 6.5, bottom: 4.5, left: 4.5 };
const DEFAULT_WELD_EXPORTED_DESIGN = true;
const DEFAULT_UPPERCASE_TEXT = false;
const TEXT_HEIGHT_MIN_MM = 5;
const WORKFLOW_ALERT_AUTOHIDE_MS = Object.freeze({
  pending: 3200,
  success: 6000,
  error: 4500,
});
const DEFAULT_LINE_SETTINGS = Object.freeze({
  fontId: "candlepin",
  bridgeMm: 0.5,
  lineBridgeMm: 0.5,
  offsetXMm: 0,
  fontSizeMm: 34,
  horizontalScale: 1,
  verticalScale: 1,
  lockTextHeight: false,
});
const PRESET_SYNC_LINE_SETTING_KEYS = Object.freeze([
  "fontId",
  "bridgeMm",
  "lineBridgeMm",
  "offsetXMm",
  "fontSizeMm",
  "horizontalScale",
  "verticalScale",
  "lockTextHeight",
]);
const WORKSPACE_NAV_COLLAPSED_STORAGE_KEY = "thankfulforyou.workspaceNavCollapsed";

const appShell = document.querySelector(".app-shell");
const workspaceStage = document.querySelector("#workspaceStage");
const notFoundWorkspace = document.querySelector("#notFoundWorkspace");
const notFoundPath = document.querySelector("#notFoundPath");
const notFoundOrdersLink = document.querySelector("#notFoundOrdersLink");
const initialBatchLoading = document.querySelector("#initialBatchLoading");
const productionBatchAuthGate = document.querySelector("#productionBatchAuthGate");
const productionBatchAuthTitle = document.querySelector("#productionBatchAuthTitle");
const productionBatchAuthMessage = document.querySelector("#productionBatchAuthMessage");
const productionBatchSignInForm = document.querySelector("#productionBatchSignInForm");
const productionBatchEmailInput = document.querySelector("#productionBatchEmail");
const productionBatchPasswordInput = document.querySelector("#productionBatchPassword");
const productionBatchSignInButton = document.querySelector("#productionBatchSignInButton");
const productionBatchAuthError = document.querySelector("#productionBatchAuthError");
const productionBatchSetPasswordForm = document.querySelector("#productionBatchSetPasswordForm");
const productionBatchNewPasswordInput = document.querySelector("#productionBatchNewPassword");
const productionBatchConfirmPasswordInput = document.querySelector("#productionBatchConfirmPassword");
const productionBatchSetPasswordButton = document.querySelector("#productionBatchSetPasswordButton");
const MIN_OPERATOR_PASSWORD_LENGTH = 8;
const ordersWorkspace = document.querySelector("#ordersWorkspace");
const databaseOrdersWorkspace = document.querySelector("#databaseOrdersWorkspace");
const presetsWorkspace = document.querySelector("#presetsWorkspace");
const fontsWorkspace = document.querySelector("#fontsWorkspace");
const fixedDesignsWorkspace = document.querySelector("#fixedDesignsWorkspace");
const sizeGuideWorkspace = document.querySelector("#sizeGuideWorkspace");
const listingsWorkspace = document.querySelector("#listingsWorkspace");
const alertsWorkspace = document.querySelector("#alertsWorkspace");
const todoWorkspace = document.querySelector("#todoWorkspace");
const amazonAdsWorkspace = document.querySelector("#amazonAdsWorkspace");
const dashboardWorkspace = document.querySelector("#dashboardWorkspace");
const printedBatchWorkspace = document.querySelector("#printedBatchWorkspace");
const orderWorkspaceButton = document.querySelector("#orderWorkspaceButton");
const databaseOrdersWorkspaceButton = document.querySelector("#databaseOrdersWorkspaceButton");
const dashboardWorkspaceButton = document.querySelector("#dashboardWorkspaceButton");
const presetWorkspaceButton = document.querySelector("#presetWorkspaceButton");
const fontWorkspaceButton = document.querySelector("#fontWorkspaceButton");
const fixedDesignsWorkspaceButton = document.querySelector("#fixedDesignsWorkspaceButton");
const sizeGuideWorkspaceButton = document.querySelector("#sizeGuideWorkspaceButton");
const alertsWorkspaceButton = document.querySelector("#alertsWorkspaceButton");
const todoWorkspaceButton = document.querySelector("#todoWorkspaceButton");
const mobileAlertsButton = document.querySelector("#mobileAlertsButton");
const listingsWorkspaceButton = document.querySelector("#listingsWorkspaceButton");
const amazonAdsPageButtons = document.querySelectorAll("#workspaceNav [data-ads-page]");
const printedBatchWorkspaceButton = document.querySelector("#printedBatchWorkspaceButton");
const productionBatchLogoutButton = document.querySelector("#productionBatchLogoutButton");
const navCollapseButton = document.querySelector("#navCollapseButton");
const workspaceNav = document.querySelector("#workspaceNav");
const mobileNavToggleButton = document.querySelector("#mobileNavToggleButton");
const mobileNavCloseButton = document.querySelector("#mobileNavCloseButton");
const mobileNavBackdrop = document.querySelector("#mobileNavBackdrop");
const mobileNavCurrentLabel = document.querySelector("#mobileNavCurrentLabel");
const fontLibraryList = document.querySelector("#fontLibraryList");
const showArchivedFontsInput = document.querySelector("#showArchivedFontsInput");
const newFontUploadButton = document.querySelector("#newFontUploadButton");
const fontFileInput = document.querySelector("#fontFileInput");
const fontDisplayNameInput = document.querySelector("#fontDisplayNameInput");
const saveFontDisplayNameButton = document.querySelector("#saveFontDisplayNameButton");
const fontBridgingEnabledInput = document.querySelector("#fontBridgingEnabledInput");
const fontPreviewTextInput = document.querySelector("#fontPreviewTextInput");
const selectedFontName = document.querySelector("#selectedFontName");
const selectedFontMeta = document.querySelector("#selectedFontMeta");
const selectedFontPreview = document.querySelector("#selectedFontPreview");
const replaceFontButton = document.querySelector("#replaceFontButton");
const archiveFontButton = document.querySelector("#archiveFontButton");
const fontEditorStatus = document.querySelector("#fontEditorStatus");
const fontVersionsCard = document.querySelector("#fontVersionsCard");
const fontVersionsList = document.querySelector("#fontVersionsList");
const fontUsedByPresetsList = document.querySelector("#fontUsedByPresetsList");
const fontUsedByPresetsEmptyState = document.querySelector("#fontUsedByPresetsEmptyState");
const fixedDesignUploadButton = document.querySelector("#fixedDesignUploadButton");
const fixedDesignUploadInput = document.querySelector("#fixedDesignUploadInput");
const fixedDesignSearchInput = document.querySelector("#fixedDesignSearchInput");
const fixedDesignList = document.querySelector("#fixedDesignList");
const selectedFixedDesignName = document.querySelector("#selectedFixedDesignName");
const selectedFixedDesignMeta = document.querySelector("#selectedFixedDesignMeta");
const fixedDesignActionsMenu = document.querySelector("#fixedDesignActionsMenu");
const saveFixedDesignButton = document.querySelector("#saveFixedDesignButton");
const loadFixedDesignVersionButton = document.querySelector("#loadFixedDesignVersionButton");
const downloadFixedDesignButton = document.querySelector("#downloadFixedDesignButton");
const deleteFixedDesignButton = document.querySelector("#deleteFixedDesignButton");
const fixedDesignPreviewImage = document.querySelector("#fixedDesignPreviewImage");
const fixedDesignPreviewEmptyState = document.querySelector("#fixedDesignPreviewEmptyState");
const selectedFixedDesignFileName = document.querySelector("#selectedFixedDesignFileName");
const selectedFixedDesignVersion = document.querySelector("#selectedFixedDesignVersion");
const selectedFixedDesignState = document.querySelector("#selectedFixedDesignState");
const fixedDesignEditorStatus = document.querySelector("#fixedDesignEditorStatus");
const fixedDesignUsedByPresetsList = document.querySelector("#fixedDesignUsedByPresetsList");
const fixedDesignUsedByPresetsEmptyState = document.querySelector("#fixedDesignUsedByPresetsEmptyState");
const fixedDesignVersionDialog = document.querySelector("#fixedDesignVersionDialog");
const fixedDesignVersionDialogTitle = document.querySelector("#fixedDesignVersionDialogTitle");
const closeFixedDesignVersionDialogButton = document.querySelector("#closeFixedDesignVersionDialogButton");
const fixedDesignDropZone = document.querySelector("#fixedDesignDropZone");
const chooseFixedDesignVersionButton = document.querySelector("#chooseFixedDesignVersionButton");
const fixedDesignVersionInput = document.querySelector("#fixedDesignVersionInput");
const fixedDesignVersionPreview = document.querySelector("#fixedDesignVersionPreview");
const fixedDesignVersionPreviewImage = document.querySelector("#fixedDesignVersionPreviewImage");
const fixedDesignVersionStatus = document.querySelector("#fixedDesignVersionStatus");
const cancelFixedDesignVersionButton = document.querySelector("#cancelFixedDesignVersionButton");
const loadFixedDesignVersionConfirmButton = document.querySelector("#loadFixedDesignVersionConfirmButton");
const addOrderButton = document.querySelector("#addOrderButton");
const importClipboardButton = document.querySelector("#importClipboardButton");
const clearBatchButton = document.querySelector("#clearBatchButton");
const tagBatchInShipStationButton = document.querySelector("#tagBatchInShipStationButton");
let tagBatchInShipStationBusy = false;
let deleteOrderBusy = false;
const workflowAlert = document.querySelector("#importStatus");
const workflowAlertText = document.querySelector("#workflowAlertText");
const etsyImportButton = document.createElement("button");
const etsyImportButtonSpinner = document.createElement("span");
const etsyImportButtonLabel = document.createElement("span");
const amazonImportButton = document.createElement("button");
const amazonImportButtonSpinner = document.createElement("span");
const amazonImportButtonLabel = document.createElement("span");
const etsyImportFeedback = document.createElement("section");
const etsyImportStatus = document.createElement("p");
const etsyImportDismissButton = document.createElement("button");
const workflowAlertActionButton = document.querySelector("#workflowAlertActionButton");
const batchSyncStatus = document.querySelector("#batchSyncStatus");
const batchSyncStatusLabel = document.querySelector("#batchSyncStatusLabel");
const batchSyncStatusDetail = document.querySelector("#batchSyncStatusDetail");
const exportCompletedButton = document.querySelector("#exportCompletedButton");
const showColorCountsButton = document.querySelector("#showColorCountsButton");
const copyCompletedButton = document.querySelector("#copyCompletedButton");
const sendToLightBurnButton = document.querySelector("#sendToLightBurnButton");
const batchToolsMenu = document.querySelector(".batch-tools-menu");
const selectVisibleBatchItems = document.querySelector("#selectVisibleBatchItems");
const batchSelectedCount = document.querySelector("#batchSelectedCount");
const selectedBatchActionButtons = ["complete", "skip", "remove"].map((operation) => ({
  operation, button: document.querySelector(`#${operation}SelectedBatchItems`),
}));
const checkedBatchItemIds = new Set();
const removedBatchDrafts = new Map();
let selectedBatchActionBusy = false;
let sendToLightBurnBusy = false;
const ordersToolsMenu = document.querySelector("#ordersToolsMenu");
const refreshOrdersButton = document.querySelector("#refreshOrdersButton");
const refreshAcrylicBatchButton = document.querySelector("#refreshAcrylicBatchButton");
const pasteOrdersButton = document.querySelector("#pasteOrdersButton");
const databaseOrdersSearchInput = document.querySelector("#databaseOrdersSearchInput");
const databaseOrdersStatusFilter = document.querySelector("#databaseOrdersStatusFilter");
const databaseOrdersBatchFilter = document.querySelector("#databaseOrdersBatchFilter");
const databaseOrdersTypeFilter = document.querySelector("#databaseOrdersTypeFilter");
const databaseOrdersShipByFilter = document.querySelector("#databaseOrdersShipByFilter");
const databaseOrdersCustomDateRange = document.querySelector("#databaseOrdersCustomDateRange");
const databaseOrdersShipByFrom = document.querySelector("#databaseOrdersShipByFrom");
const databaseOrdersShipByTo = document.querySelector("#databaseOrdersShipByTo");
const selectVisibleOrdersInput = document.querySelector("#selectVisibleOrdersInput");
const databaseOrdersListShell = document.querySelector(".database-orders-list-shell");
const databaseOrdersListState = document.querySelector("#databaseOrdersListState");
const databaseOrdersListStatus = document.querySelector("#databaseOrdersListStatus");
const databaseOrdersLoadMoreButton = document.querySelector("#databaseOrdersLoadMoreButton");
const databaseOrdersRetryButton = document.querySelector("#databaseOrdersRetryButton");
const databaseOrderItemsShell = document.querySelector(".database-order-items-shell");
const selectedDatabaseOrderTitle = document.querySelector(".database-order-items-panel .editor-header h2");
const selectedDatabaseOrderMeta = document.querySelector(".database-order-items-panel .editor-meta");
const selectedDatabaseOrderStatus = document.querySelector(".database-order-selected-status");
const selectedOrderActionsMenu = document.querySelector("#selectedOrderActionsMenu");
const addSelectedOrderToBatchButton = document.querySelector("#addSelectedOrderToBatchButton");
const skipSelectedOrderButton = document.querySelector("#skipSelectedOrderButton");
const reopenSelectedOrderButton = document.querySelector("#reopenSelectedOrderButton");
const addCheckedOrdersToBatchButton = document.querySelector("#addCheckedOrdersToBatchButton");
const addCheckedOrdersToPrintedBatchButton = document.querySelector("#addCheckedOrdersToPrintedBatchButton");
const autoBatchOrdersButton = document.querySelector("#autoBatchOrdersButton");
const skipCheckedOrdersButton = document.querySelector("#skipCheckedOrdersButton");
const reopenCheckedOrdersButton = document.querySelector("#reopenCheckedOrdersButton");
const editorToolsMenu = document.querySelector(".editor-tools-menu");
const presetToolsMenu = document.querySelector(".preset-tools-menu");
const batchActionLabelByButton = new Map(
  [addOrderButton, importClipboardButton, clearBatchButton, showColorCountsButton, exportCompletedButton, copyCompletedButton, sendToLightBurnButton, pasteOrdersButton, autoBatchOrdersButton, addCheckedOrdersToBatchButton, addCheckedOrdersToPrintedBatchButton, addSelectedOrderToBatchButton, skipCheckedOrdersButton, reopenCheckedOrdersButton, skipSelectedOrderButton, reopenSelectedOrderButton]
    .filter(Boolean)
    .map((button) => [button, button.querySelector(".batch-tool-label")]),
);
const transientActionLabelTimerByButton = new WeakMap();
const COPY_SUCCESS_LABEL_DURATION_MS = 1200;
const ALERTS_MAX_AGE_MS = 5 * 60 * 1000;
const colorCountsDialog = document.querySelector("#colorCountsDialog");
const closeColorCountsButton = document.querySelector("#closeColorCountsButton");
const pasteSummaryDialog = document.querySelector("#pasteSummaryDialog");
const pasteSummaryTarget = document.querySelector("#pasteSummaryTarget");
const pasteSummaryImportedCount = document.querySelector("#pasteSummaryImportedCount");
const pasteSummarySkippedCount = document.querySelector("#pasteSummarySkippedCount");
const pasteSummaryAddedCount = document.querySelector("#pasteSummaryAddedCount");
const closePasteSummaryButton = document.querySelector("#closePasteSummaryButton");
const pasteSummaryDoneButton = document.querySelector("#pasteSummaryDoneButton");
const pasteSummaryTitle = document.querySelector("#pasteSummaryTitle");
const pasteSummaryDescription = document.querySelector("#pasteSummaryDescription");
const pasteSummaryCounts = document.querySelector("#pasteSummaryCounts");
const marketplaceImportSummary = document.querySelector("#marketplaceImportSummary");
const pasteSummaryActions = document.querySelector("#pasteSummaryActions");
const operationHelperDownload = document.querySelector("#operationHelperDownload");
operationHelperDownload.href = LIGHTBURN_HELPER_DOWNLOAD_URL;
const pasteSummaryLabels = [document.querySelector("#pasteSummaryImportedLabel"), document.querySelector("#pasteSummarySkippedLabel"), document.querySelector("#pasteSummaryAddedLabel")];
const operationProgress = document.querySelector("#operationProgress");
const operationProgressLabel = document.querySelector("#operationProgressLabel");
const pasteFallback = document.querySelector("#pasteFallback");
const pasteFallbackInput = document.querySelector("#pasteFallbackInput");
const pasteFallbackImportButton = document.querySelector("#pasteFallbackImportButton");
let pasteFallbackTarget = null;
let operationDialogVersion = 0;
const presetAssignmentDialog = document.querySelector("#presetAssignmentDialog");
const presetAssignmentDescription = document.querySelector("#presetAssignmentDescription");
const closePresetAssignmentDialogButton = document.querySelector("#closePresetAssignmentDialogButton");
const colorCountsTableBody = document.querySelector("#colorCountsTableBody");
const colorCountsTableWrap = document.querySelector("#colorCountsTableWrap");
const colorCountsEmptyState = document.querySelector("#colorCountsEmptyState");
const confirmationDialogElement = document.querySelector("#confirmationDialog");
const confirmationDialogTitle = document.querySelector("#confirmationDialogTitle");
const confirmationDialogDescription = document.querySelector("#confirmationDialogDescription");
const confirmationDialogCloseButton = document.querySelector("#confirmationDialogCloseButton");
const confirmationDialogCancelButton = document.querySelector("#confirmationDialogCancelButton");
const confirmationDialogConfirmButton = document.querySelector("#confirmationDialogConfirmButton");
const productionBatchSaveFailureDialog = document.querySelector("#productionBatchSaveFailureDialog");
const keepProductionBatchSaveFailureOpenButton = document.querySelector("#keepProductionBatchSaveFailureOpenButton");
const reloadProductionBatchAfterSaveFailureButton = document.querySelector("#reloadProductionBatchAfterSaveFailureButton");
const savePresetAsDialog = document.querySelector("#savePresetAsDialog");
const savePresetAsForm = document.querySelector("#savePresetAsForm");
const savePresetAsNameInput = document.querySelector("#savePresetAsNameInput");
const savePresetAsStatus = document.querySelector("#savePresetAsStatus");
const savePresetAsCloseButton = document.querySelector("#savePresetAsCloseButton");
const savePresetAsCancelButton = document.querySelector("#savePresetAsCancelButton");
const orderSearchInput = document.querySelector("#orderSearchInput");
const orderCountOutput = document.querySelector("#orderCountOutput");
const orderItemCountOutput = document.querySelector("#orderItemCountOutput");
const completeCountOutput = document.querySelector("#completeCountOutput");
const progressCountOutput = document.querySelector("#progressCountOutput");
const notStartedCountOutput = document.querySelector("#notStartedCountOutput");
const orderList = document.querySelector("#orderList");
const activeOrderName = document.querySelector("#activeOrderName");
const activeOrderMeta = document.querySelector("#activeOrderMeta");
const editorPanel = document.querySelector(".editor-panel");
const listingReferenceCard = document.querySelector("#listingReferenceCard");
const listingReferenceTitle = document.querySelector("#listingReferenceTitle");
const listingReferenceImage = document.querySelector("#listingReferenceImage");
const amazonPreviewFigure = document.querySelector("#amazonPreviewFigure");
const amazonPreviewLink = document.querySelector("#amazonPreviewLink");
const amazonPreviewImage = document.querySelector("#amazonPreviewImage");
const amazonPreviewCaption = document.querySelector("#amazonPreviewCaption");
const textInput = document.querySelector("#textInput");
const designTextNoneHint = document.querySelector("#designTextNoneHint");
const customNotesInput = document.querySelector("#customNotesInput");
const customerFontSelections = document.querySelector("#customerFontSelections");
const unmatchedOptions = document.querySelector("#unmatchedOptions");
// By order item id, from the server. Kept off the order itself so it never enters saves or save comparisons.
const unmatchedOptionsByOrderId = new Map();
const fontAliasDialog = document.querySelector("#fontAliasDialog");
const closeFontAliasDialogButton = document.querySelector("#closeFontAliasDialogButton");
const cancelFontAliasDialogButton = document.querySelector("#cancelFontAliasDialogButton");
const fontAliasMarketplaceName = document.querySelector("#fontAliasMarketplaceName");
const fontAliasSearchInput = document.querySelector("#fontAliasSearchInput");
const fontAliasFontSelect = document.querySelector("#fontAliasFontSelect");
const fontAliasPreview = document.querySelector("#fontAliasPreview");
const fontAliasStatus = document.querySelector("#fontAliasStatus");
const fontAliasConfirmButton = document.querySelector("#fontAliasConfirmButton");
const orderColorInput = document.querySelector("#orderColorInput");
const orderQuantityInput = document.querySelector("#orderQuantityInput");
const editOrderColorButton = document.querySelector("#editOrderColorButton");
const saveOrderColorButton = document.querySelector("#saveOrderColorButton");
const cancelOrderColorButton = document.querySelector("#cancelOrderColorButton");
const editOrderQuantityButton = document.querySelector("#editOrderQuantityButton");
const saveOrderQuantityButton = document.querySelector("#saveOrderQuantityButton");
const cancelOrderQuantityButton = document.querySelector("#cancelOrderQuantityButton");
const importedColorField = document.querySelector("#importedColorField");
const importedColorValue = document.querySelector("#importedColorValue");
const importedQuantityField = document.querySelector("#importedQuantityField");
const importedQuantityValue = document.querySelector("#importedQuantityValue");
const importedTextColorField = document.querySelector("#importedTextColorField");
const importedTextColorValue = document.querySelector("#importedTextColorValue");
const orderTextColorInput = document.querySelector("#orderTextColorInput");
const editOrderTextColorButton = document.querySelector("#editOrderTextColorButton");
const saveOrderTextColorButton = document.querySelector("#saveOrderTextColorButton");
const cancelOrderTextColorButton = document.querySelector("#cancelOrderTextColorButton");
const presetInput = document.querySelector("#presetInput");
const presetListingIndicator = document.querySelector("#presetListingIndicator");
const weldExportedDesignInput = document.querySelector("#weldExportedDesignInput");
const notchFillInput = document.querySelector("#notchFillInput");
const uppercaseTextInput = document.querySelector("#uppercaseTextInput");
const boundingSizePresetInput = document.querySelector("#boundingSizePresetInput");
const globalHorizontalScaleInput = document.querySelector("#globalHorizontalScaleInput");
const globalHorizontalScaleOutput = document.querySelector("#globalHorizontalScaleOutput");
const globalVerticalScaleInput = document.querySelector("#globalVerticalScaleInput");
const globalVerticalScaleOutput = document.querySelector("#globalVerticalScaleOutput");
const lineControls = document.querySelector("#lineControls");
const lineControlCards = document.querySelector("#lineControlCards");
const backingInput = document.querySelector("#backingInput");
const backingOutput = document.querySelector("#backingOutput");
const preview = document.querySelector("#preview");
const previewPanel = document.querySelector(".preview-panel");
const connectionStatus = document.querySelector("#connectionStatus");
const connectionStatusIndicator = document.querySelector("#connectionStatusIndicator");
const connectionStatusLabel = document.querySelector("#connectionStatusLabel");
const connectionStatusDetail = document.querySelector("#connectionStatusDetail");
const downloadButton = document.querySelector("#downloadButton");
const copyButton = document.querySelector("#copyButton");
const copyLayoutControlsButton = document.querySelector("#copyLayoutPlacementButton");
const pasteLayoutControlsButton = document.querySelector("#pasteLayoutPlacementButton");
const saveAsFixedDesignButton = document.querySelector("#saveAsFixedDesignButton");
const saveFixedDesignDialog = document.querySelector("#saveFixedDesignDialog");
const saveFixedDesignName = document.querySelector("#saveFixedDesignName");
const saveFixedDesignProgress = document.querySelector("#saveFixedDesignProgress");
const saveFixedDesignError = document.querySelector("#saveFixedDesignError");
const saveFixedDesignPreview = document.querySelector("#saveFixedDesignPreview");
let fixedDesignCapture = null;
let fixedDesignCaptureBusy = false;
let fixedDesignCapturePreviewUrl = null;
let fixedDesignCaptureFocus = null;
const insertFixedDesignButton = document.querySelector("#insertFixedDesignButton");
const saveAsNewPresetButton = document.querySelector("#saveAsNewPresetButton");
const overwritePresetButton = document.querySelector("#overwritePresetButton");
const assignPresetToListingButton = document.querySelector("#assignPresetToListingButton");
const reloadPresetButton = document.querySelector("#reloadPresetButton");
const insertFixedDesignDialog = document.querySelector("#insertFixedDesignDialog");
const closeInsertFixedDesignDialogButton = document.querySelector("#closeInsertFixedDesignDialogButton");
const cancelInsertFixedDesignButton = document.querySelector("#cancelInsertFixedDesignButton");
const insertFixedDesignConfirmButton = document.querySelector("#insertFixedDesignConfirmButton");
const insertFixedDesignSearchInput = document.querySelector("#insertFixedDesignSearchInput");
const insertFixedDesignList = document.querySelector("#insertFixedDesignList");
const insertFixedDesignPreviewImage = document.querySelector("#insertFixedDesignPreviewImage");
const insertFixedDesignPreviewEmptyState = document.querySelector("#insertFixedDesignPreviewEmptyState");
const insertFixedDesignSelectedName = document.querySelector("#insertFixedDesignSelectedName");
const insertFixedDesignSelectedMeta = document.querySelector("#insertFixedDesignSelectedMeta");
const insertFixedDesignSelectedFile = document.querySelector("#insertFixedDesignSelectedFile");
const insertFixedDesignStatus = document.querySelector("#insertFixedDesignStatus");
const captureButton = document.querySelector("#captureButton");
const cancelDesignButton = document.querySelector("#cancelDesignButton");
const completeNextButton = document.querySelector("#completeNextButton");
const presetLibraryList = document.querySelector("#presetLibraryList");
const presetSearchInput = document.querySelector("#presetSearchInput");
const newPresetDraftButton = document.querySelector("#newPresetDraftButton");
const presetDraftNameInput = document.querySelector("#presetDraftName");
const DEFAULT_PRESET_NAME_PLACEHOLDER = presetDraftNameInput?.getAttribute("placeholder") || "";
const savePresetButton = document.querySelector("#savePresetButton");
const cancelPresetButton = document.querySelector("#cancelPresetButton");
const deletePresetButton = document.querySelector("#deletePresetButton");
const presetWeldExportedDesignInput = document.querySelector("#presetWeldExportedDesignInput");
const presetUppercaseTextInput = document.querySelector("#presetUppercaseTextInput");
const presetBoundingSizePresetInput = document.querySelector("#presetBoundingSizePresetInput");
const presetGlobalHorizontalScaleInput = document.querySelector("#presetGlobalHorizontalScaleInput");
const presetGlobalHorizontalScaleOutput = document.querySelector("#presetGlobalHorizontalScaleOutput");
const presetGlobalVerticalScaleInput = document.querySelector("#presetGlobalVerticalScaleInput");
const presetGlobalVerticalScaleOutput = document.querySelector("#presetGlobalVerticalScaleOutput");
const presetBackingInput = document.querySelector("#presetBackingInput");
const presetBackingOutput = document.querySelector("#presetBackingOutput");
const presetLineRuleControls = document.querySelector("#presetLineRuleControls");
const presetFixedItemList = document.querySelector("#presetFixedItemList");
const presetFixedItemsEmptyState = document.querySelector("#presetFixedItemsEmptyState");
const presetFixedDesignsList = document.querySelector("#presetFixedDesignsList");
const presetFixedDesignsEmptyState = document.querySelector("#presetFixedDesignsEmptyState");
const presetAssignmentsList = document.querySelector("#presetAssignmentsList");
const presetAssignmentsEmptyState = document.querySelector("#presetAssignmentsEmptyState");
const sizePresetList = document.querySelector("#sizePresetList");
const sizePresetNameInput = document.querySelector("#sizePresetNameInput");
const sizePresetDisplayNameInput = document.querySelector("#sizePresetDisplayNameInput");
const sizePresetMaxWidthInput = document.querySelector("#sizePresetMaxWidthInput");
const sizePresetMaxHeightInput = document.querySelector("#sizePresetMaxHeightInput");
const sizePresetMinWidthInput = document.querySelector("#sizePresetMinWidthInput");
const sizePresetMinHeightInput = document.querySelector("#sizePresetMinHeightInput");
const sizePresetCircleDiameterInput = document.querySelector("#sizePresetCircleDiameterInput");
const sizePresetPreview = document.querySelector("#sizePresetPreview");
const sizePresetPreviewEmptyState = document.querySelector("#sizePresetPreviewEmptyState");
const sizeGuideAssignedPresetsList = document.querySelector("#sizeGuideAssignedPresetsList");
const sizeGuideAssignedPresetsEmptyState = document.querySelector("#sizeGuideAssignedPresetsEmptyState");
const newSizePresetButton = document.querySelector("#newSizePresetButton");
const saveSizePresetButton = document.querySelector("#saveSizePresetButton");
const cancelSizePresetButton = document.querySelector("#cancelSizePresetButton");
const deleteSizePresetButton = document.querySelector("#deleteSizePresetButton");
const sizePresetEditorStatus = document.querySelector("#sizePresetEditorStatus");
const presetEditorStatus = document.querySelector("#presetEditorStatus");
const editorActionLabelByButton = new Map(
  [captureButton, cancelDesignButton, completeNextButton, copyButton, copyLayoutControlsButton, pasteLayoutControlsButton, downloadButton]
    .filter(Boolean)
    .map((button) => [button, button.querySelector(".editor-action-label")]),
);
let workflowAlertHideTimer = null;
let workflowAlertToken = 0;
let selectedSizePresetId = null;
let sizePresetEditorBaselineKey = null;
let sizePresetEditorDraftActive = false;

const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d");
const MASK_SCALE = 3;
const MASK_PADDING_PX = 12;
const OUTLINE_BRIDGE_SAFETY_MM = 1 / (PX_PER_MM * MASK_SCALE);
const measuredLineCache = new Map();
let lastLayout = null;
let zoom = DEFAULT_ZOOM;
let previewZoomIsManual = false;
let previewMiddlePan = null;
const previewTouchPointers = new Map();
let previewPinchState = null;
let previewTouchPan = null;
let orderSequence = 1;
let activeOrderItemId = null;
const orders = [];
let batchPersistenceTimeoutId = null;
let orderListRenderFrameId = null;
let deferredPreviewRenderToken = 0;
const frozenTextHeightOutputLineIndexes = new Set();
let suppressBatchSyncLocalNotice = false;
let copiedLayoutControlsSnapshot = null;
const fixedSvgBackingPreviewCache = new Map();
const fixedSvgWhitePreviewCache = new Map();
const TRANSPARENT_PREVIEW_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
const FIXED_SVG_BACKING_TRACE_PADDING_MM = 4;
const initialAppRoute = readAppRoute();
let activeWorkspace = initialAppRoute.workspace;
let databaseOrders = [];
let selectedDatabaseOrderId = initialAppRoute.workspace === "databaseOrders" ? initialAppRoute.itemId : null;
let selectedDatabaseOrderDetail = null;
let databaseOrderDetailGeneration = 0;
let checkedDatabaseOrderIds = new Set();
// Saved production method per listing key, for the Orders page Production column.
let databaseOrderListingMethods = new Map();
let databaseOrdersLoading = false;
let databaseOrdersLoadingMode = "idle";
let databaseOrdersLoadError = null;
let databaseOrdersFailedLoadingMode = null;
let databaseOrdersNextCursor = null;
let databaseOrdersHasMore = false;
let databaseOrdersRequestGeneration = 0;
let databaseOrdersLoadController = null;
let databaseOrdersSearchDebounceId = null;
let etsyConnection = null;
let databaseOrdersLoadPromise = null;
let etsyConnectionLoading = false;
let etsyImporting = false;
let etsyImportResult = null;
let etsyImportError = null;
let etsySessionRequest = null;
let etsyOAuthStatus = "";
let amazonImporting = false;
let amazonImportResult = null;
let amazonImportError = null;
let marketplaceImporting = false;
let amazonSessionRequest = null;
let databaseOrdersImporting = false;
let workspaceRefreshing = false;
let ordersDatabaseMutationInFlight = false;
let autoBatchInFlight = false;
let databaseOrdersMutationVersion = 0;
let loadedDatabaseOrdersKey = null;
let databaseOrdersSearchTerm = "";
let databaseOrdersStatusFilterValue = "open";
let databaseOrdersBatchFilterValue = "all";
let databaseOrdersTypeFilterValue = "all";
let databaseOrdersShipByFilterValue = "all";
let databaseOrdersShipByFromValue = "";
let databaseOrdersShipByToValue = "";
let databaseOrdersSort = { field: "shipByDate", direction: "asc" };
let selectedFontId = "candlepin";
let fontDisplayNameDraft = null;
let showArchivedFonts = false;
let fontRegistryLoadError = "";
let fixedDesignRecords = [];
let selectedFixedDesignId = initialAppRoute.workspace === "fixedDesigns" ? initialAppRoute.itemId : null;
let fixedDesignSearchTerm = "";
let fixedDesignsLoading = false;
let fixedDesignsLoaded = false;
let fixedDesignsLoadRequestId = 0;
let insertFixedDesignSearchTerm = "";
let insertFixedDesignSelectedId = null;
let insertFixedDesignStatusMessage = "";
let insertFixedDesignStatusState = "pending";
let stagedFixedDesignVersionFile = null;
let stagedFixedDesignVersionPreviewUrl = null;
let fixedDesignVersionDialogMode = "replace";
let navCollapsed = readNavCollapsedPreference();
let mobileNavOpen = false;
let presetEditorDraft = null;
let presetEditorBaselineKey = null;
let presetLibrarySearchTerm = "";
let activeConfirmationRequest = null;
let confirmationDialogRestoreFocusTarget = null;
let activeSavePresetAsRequest = null;
let activeFontAliasRequest = null;
let fontAliasRestoreFocusTarget = null;
let batchSessionContext = null;
let productionBatchContext = null;
let productionBatchAutosaveTimeoutId = null;
let productionBatchAutosaveInFlight = false;
let productionBatchAutosavePending = false;
let productionBatchSaveFailureBlocked = false;
let suppressProductionBatchAutosave = false;
let lastProductionBatchSaveKey = null;
let productionBatchSyncState = "disabled";
let productionBatchSyncDetail = "";
let productionBatchConflictState = null;
let productionBatchAccessToken = null;
let workflowAlertActionHandler = null;
let appRouteWriteCount = 0;
const pageOperationDialogs = {
  start: (options) => {
    // The startup dialog is not modal. Close it so this operation's dialog blocks the page and closes with Escape.
    if (pasteSummaryDialog?.open && !pasteSummaryDialog.matches(":modal")) pasteSummaryDialog.close();
    startOperationDialog(options);
  },
  close: () => closeWorkingOperationDialog(),
  error: (error, fallback) => showActionOperationError(error, fallback),
  onClose: (handler) => {
    if (pasteSummaryDialog instanceof HTMLDialogElement && typeof handler === "function") {
      pasteSummaryDialog.addEventListener("close", handler, { once: true });
    }
  },
};
const alertsWorkspaceController = alertsWorkspace ? createAlertsPage({
  root: alertsWorkspace,
  getAccessToken: () => productionBatchAccessToken,
  onAccessToken(token) { productionBatchAccessToken = token; },
  onAuthenticationRequired(detail) { handleProductionBatchAuthenticationRequired(detail || "Production batch session expired. Sign in again to continue."); },
  onChange: renderAlertIndicators,
  onOpenOrder(orderId) {
    setActiveWorkspace("databaseOrders", { updateRoute: false });
    selectDatabaseOrder(orderId);
  },
  onOpenListing(id) { setActiveWorkspace("listings", { routeItemId: id }); },
  dialogs: pageOperationDialogs,
}) : null;
const todoWorkspaceController = todoWorkspace ? createTodoPage({
  root: todoWorkspace,
  getAccessToken: () => productionBatchAccessToken,
  onAccessToken(token) { productionBatchAccessToken = token; },
  onAuthenticationRequired(detail) { handleProductionBatchAuthenticationRequired(detail || "Production batch session expired. Sign in again to continue."); },
  onChange: renderTodoIndicator,
  onSelect(id) { writeAppRoute({ workspace: "todo", itemId: id }); },
  dialogs: pageOperationDialogs,
}) : null;
const listingsWorkspaceController = listingsWorkspace ? createListingsPage({
  root: listingsWorkspace,
  getAccessToken: () => productionBatchAccessToken,
  onAccessToken(token) { productionBatchAccessToken = token; },
  onAuthenticationRequired(detail) { handleProductionBatchAuthenticationRequired(detail || "Production batch session expired. Sign in again to continue."); },
  onSelect(id) { writeAppRoute({ workspace: "listings", itemId: id }); },
  onAlerts(alerts) { alertsWorkspaceController?.setAlerts(alerts); },
  onRefreshed() { void alertsWorkspaceController?.refresh(); },
  dialogs: pageOperationDialogs,
}) : null;
const amazonAdsWorkspaceController = amazonAdsWorkspace ? createAmazonAdsPage({
  root: amazonAdsWorkspace,
  onPage(page) { setActiveWorkspace("amazonAds", { routeItemId: page }); },
  onToApprove: renderAdChangesIndicator,
  getAccessToken: () => productionBatchAccessToken,
  onAccessToken(token) { productionBatchAccessToken = token; },
  onAuthenticationRequired(detail) { handleProductionBatchAuthenticationRequired(detail || "Production batch session expired. Sign in again to continue."); },
  dialogs: pageOperationDialogs,
}) : null;
const dashboardWorkspaceController = dashboardWorkspace ? createDashboardWorkspace({
  root: dashboardWorkspace,
  getAccessToken: () => productionBatchAccessToken,
  onAccessToken(token) { productionBatchAccessToken = token; },
  onAuthenticationRequired(detail) { handleProductionBatchAuthenticationRequired(detail || "Production batch session expired. Sign in again to continue."); },
  onRefresh() { return refreshWorkspaceData({ source: "dashboard" }); },
  isRefreshing: () => workspaceRefreshing,
  isRefreshDisabled: () => isWorkspaceRefreshBlocked(),
  dialogs: {
    start: (options) => startOperationDialog(options),
    close: () => closeWorkingOperationDialog(),
    error: (error, fallback) => showActionOperationError(error, fallback),
    onClose: (handler) => {
      if (pasteSummaryDialog instanceof HTMLDialogElement && typeof handler === "function") {
        pasteSummaryDialog.addEventListener("close", handler, { once: true });
      }
    },
  },
}) : null;
const batchUnitCounts = createBatchUnitCounts({
  fetchCounts: fetchBatchUnitCounts,
  onCount: renderBatchUnits,
  getAccessToken: () => productionBatchAccessToken,
  onAccessToken(token) { productionBatchAccessToken = token; },
});
let shownAcrylicUnits = null;
const printedBatchWorkspaceController = printedBatchWorkspace ? createPrintedBatchWorkspace({
  root: printedBatchWorkspace,
  getAccessToken: () => productionBatchAccessToken,
  onAccessToken(token) { productionBatchAccessToken = token; },
  onAuthenticationRequired(detail) { handleProductionBatchAuthenticationRequired(detail || "Production batch session expired. Sign in again to continue."); },
  getBatchId: () => getPrintedProductionBatchId(),
  onSelect(id) {
    if (activeWorkspace === "printedBatch") {
      writeAppRoute({ workspace: "printedBatch", itemId: id });
    }
  },
  onUnits(units) { batchUnitCounts.setLocal("printed", units); },
  onBatchChanged() { invalidateDatabaseOrders(); },
  onRefresh() { return refreshWorkspaceData({ source: "printedBatch" }); },
  isRefreshing: () => workspaceRefreshing,
  isRefreshDisabled: () => isWorkspaceRefreshBlocked(),
  buildKeychainStep,
  buildKeychainMesh,
  buildKeychainPrintMesh,
  dialogs: {
    start: (options) => startOperationDialog(options),
    progress: (label) => updateOperationProgress(label),
    complete: (options) => completeOperationDialog(options),
    close: () => closeWorkingOperationDialog(),
    error: (error, fallback) => showActionOperationError(error, fallback),
    confirm: (options) => showConfirmationDialog(options),
    onClose: (handler) => {
      if (pasteSummaryDialog instanceof HTMLDialogElement && typeof handler === "function") {
        pasteSummaryDialog.addEventListener("close", handler, { once: true });
      }
    },
  },
}) : null;

function getPrintedProductionBatchId() {
  const id = batchSessionContext?.printedBatch?.id;
  return typeof id === "string" ? id.trim() : "";
}

function readProductionBatchAccessTokenOverride() {
  return globalThis.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ ?? null;
}

function readAppRoute() {
  return readAppRouteFromPathname(window.location.pathname);
}

function buildAppPath(workspace = activeWorkspace, itemId = null) {
  return buildRoutePath(workspace, itemId);
}

function getWorkspaceRouteItemId(workspace = activeWorkspace) {
  if (workspace === "databaseOrders") {
    return selectedDatabaseOrderId;
  }
  if (workspace === "orders") {
    return activeOrderItemId;
  }
  if (workspace === "presets") {
    return presetEditorDraft?.preset?.id || null;
  }
  if (workspace === "fonts") {
    return selectedFontId;
  }
  if (workspace === "fixedDesigns") {
    return selectedFixedDesignId;
  }
  if (workspace === "sizeGuides") {
    return selectedSizePresetId;
  }
  if (workspace === "listings") {
    return listingsWorkspaceController?.selectedId || null;
  }
  if (workspace === "printedBatch") {
    return printedBatchWorkspaceController?.selectedId || null;
  }

  return null;
}

function writeAppRoute({ replace = false, workspace = activeWorkspace, itemId = getWorkspaceRouteItemId(workspace) } = {}) {
  const nextPath = buildAppPath(workspace, itemId);
  if (window.location.pathname === nextPath) {
    return;
  }

  const method = replace ? "replaceState" : "pushState";
  window.history[method]({}, "", nextPath);
  appRouteWriteCount += 1;
}

function applyRouteWorkspace(route, options = {}) {
  setActiveWorkspace(route?.workspace || DEFAULT_WORKSPACE, {
    updateRoute: false,
    ...options,
  });
}

function renderNotFoundRoute(route = {}) {
  if (notFoundPath) {
    notFoundPath.textContent = route.missingPath || window.location.pathname || "the requested page";
  }
  if (notFoundOrdersLink) {
    notFoundOrdersLink.href = buildAppPath("databaseOrders");
  }
}

function applyRouteSelection(route, options = {}) {
  const { replaceRoute = false } = options;
  const workspace = route?.workspace || DEFAULT_WORKSPACE;
  const itemId = route?.itemId || null;

  applyRouteWorkspace({ workspace }, { updateRoute: false, ...(["listings", "amazonAds"].includes(workspace) ? { routeItemId: itemId } : {}) });

  if (workspace === NOT_FOUND_WORKSPACE) {
    renderNotFoundRoute(route);
    return;
  }

  if (workspace === "databaseOrders") {
    if (itemId) {
      selectDatabaseOrder(itemId, { updateRoute: false });
    } else {
      renderDatabaseOrdersWorkspace();
    }
    writeAppRoute({ replace: replaceRoute, workspace, itemId: itemId && selectedDatabaseOrderId === itemId ? itemId : null });
    return;
  }

  if (workspace === "orders") {
    if (itemId && activeOrderItemId === itemId) {
      const activeOrder = getActiveOrder();
      if (activeOrder) {
        applySettings(activeOrder.settings);
        renderOrderList();
      }
    } else if (itemId) {
      selectOrder(itemId, { updateRoute: false, persistSelection: false });
    } else {
      renderOrderList();
    }
    writeAppRoute({ replace: replaceRoute, workspace, itemId: itemId && activeOrderItemId === itemId ? itemId : null });
    return;
  }

  if (workspace === "presets") {
    if (itemId && getPresetDefinitionForEditor(itemId)) {
      selectPresetEditorRow(itemId, { updateRoute: false });
      writeAppRoute({ replace: replaceRoute, workspace, itemId });
      return;
    }
    selectFirstPresetEditorRowIfNeeded();
    writeAppRoute({ replace: replaceRoute, workspace, itemId: null });
    return;
  }

  if (workspace === "fonts") {
    if (itemId && FONT_BY_ID.has(itemId)) {
      selectedFontId = itemId;
    }
    renderFontWorkspace();
    writeAppRoute({
      replace: replaceRoute,
      workspace,
      itemId: itemId && selectedFontId === itemId ? itemId : null,
    });
    return;
  }

  if (workspace === "fixedDesigns") {
    if (itemId) {
      selectedFixedDesignId = itemId;
    }
    renderFixedDesignWorkspace();
    writeAppRoute({
      replace: replaceRoute,
      workspace,
      itemId: itemId && selectedFixedDesignId === itemId ? itemId : null,
    });
    return;
  }

  if (workspace === "sizeGuides") {
    if (itemId && getBoundingSizePresetDefinitionsForEditor().some((preset) => preset.id === itemId)) {
      selectSizePresetForEditing(itemId, { updateRoute: false });
      writeAppRoute({ replace: replaceRoute, workspace, itemId });
      return;
    }
    selectFirstSizePresetIfNeeded();
    writeAppRoute({ replace: replaceRoute, workspace, itemId: null });
    return;
  }

  if (workspace === "listings") {
    void listingsWorkspaceController?.open(itemId);
    writeAppRoute({ replace: replaceRoute, workspace, itemId });
  }

  if (workspace === "alerts") {
    writeAppRoute({ replace: replaceRoute, workspace, itemId: null });
  }

  if (workspace === "todo") {
    void todoWorkspaceController?.open(itemId);
    writeAppRoute({ replace: replaceRoute, workspace, itemId });
  }

  if (workspace === "amazonAds") {
    const page = readAmazonAdsPage(itemId);
    void amazonAdsWorkspaceController?.open(page);
    writeAppRoute({ replace: replaceRoute || page !== (itemId || ""), workspace, itemId: page });
  }

  if (workspace === "printedBatch") {
    printedBatchWorkspaceController?.open(itemId);
    writeAppRoute({ replace: replaceRoute, workspace, itemId });
  }
}

async function applyCurrentAppRoute(options = {}) {
  const { replaceRoute = false, route = readAppRoute() } = options;

  if (route.workspace === "databaseOrders" && route.itemId) {
    selectedDatabaseOrderId = route.itemId;
  }

  if (route.workspace === "databaseOrders" && productionBatchAccessToken) {
    await loadDatabaseOrders();
  }

  applyRouteSelection(route, { replaceRoute });
}

function setProductionBatchAuthError(message) {
  if (!productionBatchAuthError) {
    return;
  }

  const normalized = typeof message === "string" ? message.trim() : "";
  productionBatchAuthError.textContent = normalized;
  productionBatchAuthError.hidden = !normalized;
}

function renderProductionBatchLogoutButton() {
  if (!productionBatchLogoutButton) {
    return;
  }

  const hasProductionBatchSession = typeof productionBatchAccessToken === "string" && productionBatchAccessToken.trim().length > 0;
  productionBatchLogoutButton.hidden = !hasProductionBatchSession;
  productionBatchLogoutButton.disabled = !hasProductionBatchSession;
}

function showProductionBatchAuthGate({ title, message, error = "", allowSignIn = true }) {
  productionBatchAccessToken = null;
  if (productionBatchAuthTitle) {
    productionBatchAuthTitle.textContent = title;
  }
  if (productionBatchAuthMessage) {
    productionBatchAuthMessage.textContent = message;
  }
  if (productionBatchSignInForm) {
    productionBatchSignInForm.hidden = !allowSignIn;
  }
  if (productionBatchSignInButton) {
    productionBatchSignInButton.disabled = !allowSignIn;
  }
  if (productionBatchSetPasswordForm) {
    productionBatchSetPasswordForm.hidden = true;
  }
  if (workspaceStage) {
    workspaceStage.hidden = true;
  }
  if (productionBatchAuthGate) {
    productionBatchAuthGate.hidden = false;
  }
  setProductionBatchAuthError(error);
  renderProductionBatchLogoutButton();
}

function hideProductionBatchAuthGate() {
  if (productionBatchAuthGate) {
    productionBatchAuthGate.hidden = true;
  }
  if (workspaceStage) {
    workspaceStage.hidden = false;
  }
  setProductionBatchAuthError("");
  renderProductionBatchLogoutButton();
}

function showProductionBatchConfigError(error) {
  const detail = error instanceof Error && error.message
    ? error.message
    : "Production batch configuration is missing.";
  showProductionBatchAuthGate({
    title: "Production batch configuration is missing.",
    message: "This app cannot load or save shared designs until Supabase browser settings are configured.",
    error: detail,
    allowSignIn: false,
  });
}

function showProductionBatchSignIn(error = "") {
  showProductionBatchAuthGate({
    title: "Sign in to production batch",
    message: "Use your invited operator account to continue. Contact your admin if you still need access.",
    error,
    allowSignIn: true,
  });
}

function isProductionBatchAuthenticationError(error) {
  return isAuthenticationError(error);
}

async function runProductionBatchRequestWithSessionRefresh(request, accessToken = productionBatchAccessToken) {
  return runAuthenticatedRequest(request, {
    accessToken,
    disableRefresh: Boolean(readProductionBatchAccessTokenOverride()),
    onAccessToken(refreshedToken) {
      productionBatchAccessToken = refreshedToken;
    },
  });
}

function savePresetSnapshot(snapshot) {
  return runProductionBatchRequestWithSessionRefresh((accessToken) => sendPresetSnapshot(snapshot, { accessToken }));
}

function handleProductionBatchAuthenticationRequired(detail = "Production batch session expired. Sign in again to continue.") {
  batchSessionContext = null;
  productionBatchAccessToken = null;
  resetEtsySessionRequest(null);
  resetAmazonSessionRequest(null);
  listingsWorkspaceController?.reset();
  alertsWorkspaceController?.reset();
  todoWorkspaceController?.reset();
  amazonAdsWorkspaceController?.reset();
  batchUnitCounts.reset();
  shownAcrylicUnits = null;
  dashboardWorkspaceController?.reset();
  printedBatchWorkspaceController?.reset();
  disableProductionBatchSync(detail);
  showProductionBatchSignIn(detail);
  renderProductionBatchToast();
}

async function bootstrapProductionBatchAccess() {
  await new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });

  const accessTokenOverride = readProductionBatchAccessTokenOverride();
  if (accessTokenOverride) {
    productionBatchAccessToken = accessTokenOverride;
    hideProductionBatchAuthGate();
    return productionBatchAccessToken;
  }

  let session = null;
  const emailLink = readAuthEmailLinkFromUrl(window.location.href);

  if (emailLink) {
    window.history.replaceState(window.history.state, "", stripAuthEmailLinkFromUrl(window.location.href));
    if (emailLink.kind === "error") {
      showProductionBatchSignIn(emailLink.message);
      return null;
    }
    try {
      session = await completeAuthEmailLink(emailLink);
    } catch (error) {
      showProductionBatchSignIn(
        "This invite link has expired or was already used. Ask your admin to send a new invite.",
      );
      return null;
    }
    if (session?.access_token && authEmailLinkNeedsPassword(emailLink)) {
      showProductionBatchSetPassword(emailLink.type, session.user?.email ?? "");
      return null;
    }
  }

  try {
    session = session?.access_token ? session : await getSignedInSession();
  } catch (error) {
    showProductionBatchConfigError(error);
    return null;
  }

  if (!session?.access_token) {
    showProductionBatchSignIn();
    return null;
  }

  productionBatchAccessToken = session.access_token;
  hideProductionBatchAuthGate();
  return productionBatchAccessToken;
}

function showProductionBatchSetPassword(linkType, email = "") {
  const isInvite = linkType === "invite";
  showProductionBatchAuthGate({
    title: isInvite ? "Welcome to Thankful For You" : "Choose a new password",
    message: isInvite
      ? `Your invite is accepted${email ? ` for ${email}` : ""}. Choose a password to finish setting up your account.`
      : `Choose a new password${email ? ` for ${email}` : ""} to continue.`,
    allowSignIn: false,
  });
  if (productionBatchSetPasswordForm) {
    productionBatchSetPasswordForm.hidden = false;
  }
  if (productionBatchSetPasswordButton) {
    productionBatchSetPasswordButton.disabled = false;
  }
  productionBatchNewPasswordInput?.focus();
}

async function handleProductionBatchSetPasswordSubmit(event) {
  event.preventDefault();

  const password = productionBatchNewPasswordInput?.value ?? "";
  const confirmation = productionBatchConfirmPasswordInput?.value ?? "";

  if (password.length < MIN_OPERATOR_PASSWORD_LENGTH) {
    setProductionBatchAuthError(`Use at least ${MIN_OPERATOR_PASSWORD_LENGTH} characters.`);
    return;
  }
  if (password !== confirmation) {
    setProductionBatchAuthError("The two passwords don't match.");
    return;
  }

  if (productionBatchSetPasswordButton) {
    productionBatchSetPasswordButton.disabled = true;
  }
  setProductionBatchAuthError("");

  try {
    await updateSignedInPassword(password);
    window.location.reload();
  } catch (error) {
    setProductionBatchAuthError(
      error instanceof Error && error.message ? error.message : "Unable to save your password.",
    );
    if (productionBatchSetPasswordButton) {
      productionBatchSetPasswordButton.disabled = false;
    }
  }
}

async function handleProductionBatchSignInSubmit(event) {
  event.preventDefault();

  const email = typeof productionBatchEmailInput?.value === "string" ? productionBatchEmailInput.value.trim() : "";
  const password = typeof productionBatchPasswordInput?.value === "string" ? productionBatchPasswordInput.value : "";

  if (!email || !password) {
    showProductionBatchSignIn("Enter your email and password to continue.");
    return;
  }

  if (productionBatchSignInButton) {
    productionBatchSignInButton.disabled = true;
  }
  setProductionBatchAuthError("");

  try {
    const session = await signInOperatorWithPassword(email, password);
    productionBatchAccessToken = session?.access_token ?? null;
    if (!productionBatchAccessToken) {
      throw new Error("Sign-in succeeded, but no production batch session is available yet.");
    }
    hideProductionBatchAuthGate();
    window.location.reload();
  } catch (error) {
    showProductionBatchSignIn(
      error instanceof Error && error.message
        ? error.message
        : "Unable to sign in to the production batch.",
    );
  } finally {
    if (productionBatchSignInButton) {
      productionBatchSignInButton.disabled = false;
    }
  }
}

async function handleProductionBatchSignOut() {
  if (productionBatchLogoutButton) {
    productionBatchLogoutButton.disabled = true;
  }
  batchSessionContext = null;
  productionBatchAccessToken = null;
  resetEtsySessionRequest(null);
  resetAmazonSessionRequest(null);
  listingsWorkspaceController?.reset();
  alertsWorkspaceController?.reset();
  todoWorkspaceController?.reset();
  amazonAdsWorkspaceController?.reset();
  batchUnitCounts.reset();
  shownAcrylicUnits = null;
  dashboardWorkspaceController?.reset();
  printedBatchWorkspaceController?.reset();

  try {
    await signOutBrowserSession();
    if (productionBatchEmailInput) {
      productionBatchEmailInput.value = "";
    }
    if (productionBatchPasswordInput) {
      productionBatchPasswordInput.value = "";
    }
    disableProductionBatchSync("You signed out of the production batch.");
    window.location.reload();
  } catch (error) {
    showProductionBatchSignIn(
      error instanceof Error && error.message
        ? error.message
        : "Unable to sign out of the production batch.",
    );
  } finally {
    renderProductionBatchLogoutButton();
  }
}

const statusLabels = {
  "not-started": "Not started",
  "in-progress": "In progress",
  captured: "Ready",
  exported: "Exported",
};
const DEFAULT_FONT_PREVIEW_TEXT = "ABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz";
let fontPreviewText = DEFAULT_FONT_PREVIEW_TEXT;

function getFontOption(fontId) {
  return resolveFontOption(fontId, FONT_OPTIONS);
}

function getCanvasFont(fontSizePx, fontId) {
  return `${fontSizePx}px "${getFontOption(fontId).family}"`;
}

function getSettingsFontRenderingIssue(settings) {
  return getFontRenderingIssue(settings, FONT_OPTIONS);
}

function updateConnectionStatusFromFontIssue(issue) {
  const registryDetail = fontRegistryLoadError ? ` ${fontRegistryLoadError}` : "";
  const loadDetail = issue?.detail ? ` ${issue.detail}` : "";
  updateConnectionStatus(
    "error",
    "Font unavailable",
    `${issue?.label || "The selected font"} cannot be rendered with its selected asset.${loadDetail}${registryDetail} Open Fonts to repair the asset or select an available font before previewing, saving, analyzing, or exporting.`,
  );
}

function setFontOptions(fontOptions) {
  FONT_OPTIONS = fontOptions.length ? fontOptions : buildFontOptions();
  FONT_BY_ID = new Map(FONT_OPTIONS.map((font) => [font.id, font]));
  if (!FONT_BY_ID.has(selectedFontId)) {
    selectedFontId = FONT_OPTIONS[0]?.id || "candlepin";
  }
}

async function refreshWorkspaceFonts(accessToken = null, { preserveExistingOnError = false } = {}) {
  try {
    fontRegistryLoadError = "";
    setFontOptions(await loadWorkspaceFontOptions({ accessToken, includeArchived: true }));
    const results = await registerBrowserFonts(FONT_OPTIONS);
    setFontOptions(FONT_OPTIONS.map((font, index) => {
      const result = results[index];
      if (result?.status !== "rejected") {
        return font;
      }
      const detail = result.reason instanceof Error && result.reason.message
        ? ` ${result.reason.message}`
        : "";
      return {
        ...font,
        label: `${font.label} (load failed)`,
        loadError: `${font.displayName || font.label} failed to load.${detail}`,
      };
    }));
  } catch (error) {
    if (!preserveExistingOnError || FONT_OPTIONS.length === 0) {
      setFontOptions([]);
    }
    fontRegistryLoadError = error instanceof Error
      ? `Font registry failed to load: ${error.message}`
      : "Font registry failed to load.";
  }
  renderFontWorkspace();
}

async function buildFontUploadPayload(file, displayName = "") {
  const buffer = Array.from(new Uint8Array(await file.arrayBuffer()));
  return {
    displayName,
    file: {
      name: file.name,
      type: file.type,
      size: file.size,
      buffer,
    },
  };
}

function setFontEditorStatus(message, state = "pending") {
  if (!fontEditorStatus) {
    return;
  }
  fontEditorStatus.textContent = message;
  fontEditorStatus.dataset.state = state;
}

function getFontDisplayNameDraft() {
  return fontDisplayNameInput?.value.trim() || "";
}

function updateSaveFontDisplayNameButton() {
  if (!saveFontDisplayNameButton) {
    return;
  }

  const selectedFont = getFontOption(selectedFontId);
  const persistedDisplayName = String(selectedFont.displayName || selectedFont.label || "").trim();
  const draftDisplayName = getFontDisplayNameDraft();
  saveFontDisplayNameButton.disabled = !draftDisplayName || draftDisplayName === persistedDisplayName;
}

function createDefaultLineSettings() {
  return {
    kind: "text",
    fontId: DEFAULT_LINE_SETTINGS.fontId,
    bridgeMm: DEFAULT_LINE_SETTINGS.bridgeMm,
    lineBridgeMm: DEFAULT_LINE_SETTINGS.lineBridgeMm,
    offsetXMm: DEFAULT_LINE_SETTINGS.offsetXMm,
    fontSizeMm: DEFAULT_LINE_SETTINGS.fontSizeMm,
    horizontalScale: DEFAULT_LINE_SETTINGS.horizontalScale,
    verticalScale: DEFAULT_LINE_SETTINGS.verticalScale,
    lockTextHeight: DEFAULT_LINE_SETTINGS.lockTextHeight,
  };
}

function createFixedDesignLineSettings(fixedDesign) {
  return {
    kind: "fixedSvg",
    fixedDesignId: fixedDesign.id,
    fixedDesignName: fixedDesign.displayName,
    fixedDesignVersion: fixedDesign.version,
    svgSizeMm: 32,
    offsetXMm: 0,
    offsetYMm: 0,
    backingBorder: false,
    layer: "top",
  };
}

const FIXED_SVG_LAYER_CHOICES = [
  { value: "top", label: "Top layer" },
  { value: "topWithBorder", label: "Top layer + backing border" },
  { value: "backing", label: "Backing border" },
];

// The Layer dropdown is one control over two stored settings: which acrylic
// layer the artwork is cut from, and (top layer only) whether an offset
// backing outline is traced around it.
function getFixedSvgLayerChoice(line = {}) {
  if (line.layer === "backing") return "backing";
  return line.backingBorder ? "topWithBorder" : "top";
}

function fixedSvgLayerSettingsForChoice(choice, fallback = {}) {
  if (choice === "backing") return { layer: "backing", backingBorder: false };
  if (choice === "topWithBorder") return { layer: "top", backingBorder: true };
  if (choice === "top") return { layer: "top", backingBorder: false };
  return { layer: fallback.layer === "backing" ? "backing" : "top", backingBorder: Boolean(fallback.backingBorder) };
}

function getPresetBaseSettings(presetId) {
  const globalDefaults = getPresetGlobalDefaults(presetId);

  return {
    boundingSizePresetId: isValidBoundingSizePresetId(globalDefaults.boundingSizePresetId)
      ? globalDefaults.boundingSizePresetId
      : DEFAULT_BOUNDING_SIZE_PRESET_ID,
    backingMm: Number.isFinite(Number(globalDefaults.backingMm)) ? Number(globalDefaults.backingMm) : DEFAULT_BACKING_MM,
    weldExportedDesign: typeof globalDefaults.weldExportedDesign === "boolean"
      ? globalDefaults.weldExportedDesign
      : DEFAULT_WELD_EXPORTED_DESIGN,
    uppercaseText: typeof globalDefaults.uppercaseText === "boolean"
      ? globalDefaults.uppercaseText
      : DEFAULT_UPPERCASE_TEXT,
  };
}

function createPresetLineSettings(presetId, lineIndex, options = {}) {
  const { listingId = null } = options;
  return {
    ...createDefaultLineSettings(),
    ...buildPresetLines(presetId, lineIndex + 1, createDefaultLineSettings, { listingId })[lineIndex],
  };
}

function isValidOrderStatus(status) {
  return Object.hasOwn(statusLabels, status);
}

function getRawTextLines(text) {
  return getRenderableTextLines(text);
}

function normalizeLineSettings(lineSettings = {}) {
  if (lineSettings.kind === "fixedSvg") {
    return {
      kind: "fixedSvg",
      fixedDesignId: typeof lineSettings.fixedDesignId === "string" ? lineSettings.fixedDesignId : null,
      fixedDesignName: typeof lineSettings.fixedDesignName === "string" ? lineSettings.fixedDesignName : "",
      fixedDesignVersion: Number.isFinite(Number(lineSettings.fixedDesignVersion))
        ? Number(lineSettings.fixedDesignVersion)
        : null,
      svgSizeMm: Number.isFinite(Number(lineSettings.svgSizeMm)) ? Number(lineSettings.svgSizeMm) : 32,
      offsetXMm: Number.isFinite(Number(lineSettings.offsetXMm)) ? Number(lineSettings.offsetXMm) : 0,
      offsetYMm: Number.isFinite(Number(lineSettings.offsetYMm)) ? Number(lineSettings.offsetYMm) : 0,
      backingBorder: lineSettings.layer !== "backing" && Boolean(lineSettings.backingBorder),
      layer: lineSettings.layer === "backing" ? "backing" : "top",
    };
  }

  return {
    kind: "text",
    fontId: typeof lineSettings.fontId === "string" && lineSettings.fontId.trim() ? lineSettings.fontId.trim() : DEFAULT_LINE_SETTINGS.fontId,
    bridgeMm: Number.isFinite(Number(lineSettings.bridgeMm)) ? Number(lineSettings.bridgeMm) : DEFAULT_LINE_SETTINGS.bridgeMm,
    lineBridgeMm: Number.isFinite(Number(lineSettings.lineBridgeMm)) ? Number(lineSettings.lineBridgeMm) : DEFAULT_LINE_SETTINGS.lineBridgeMm,
    offsetXMm: Number.isFinite(Number(lineSettings.offsetXMm)) ? Number(lineSettings.offsetXMm) : DEFAULT_LINE_SETTINGS.offsetXMm,
    fontSizeMm: Number.isFinite(Number(lineSettings.fontSizeMm)) ? Number(lineSettings.fontSizeMm) : DEFAULT_LINE_SETTINGS.fontSizeMm,
    horizontalScale: Number.isFinite(Number(lineSettings.horizontalScale))
      ? Number(lineSettings.horizontalScale)
      : DEFAULT_LINE_SETTINGS.horizontalScale,
    verticalScale: Number.isFinite(Number(lineSettings.verticalScale)) ? Number(lineSettings.verticalScale) : DEFAULT_LINE_SETTINGS.verticalScale,
    lockTextHeight: typeof lineSettings.lockTextHeight === "boolean"
      ? lineSettings.lockTextHeight
      : DEFAULT_LINE_SETTINGS.lockTextHeight,
  };
}

function applyFontBridgePolicy(lineSettings) {
  if (!lineSettings || lineSettings.kind === "fixedSvg") {
    return lineSettings;
  }

  const font = getFontOption(lineSettings.fontId);
  const fontBridgingEnabled = font.bridgingEnabled !== false;
  const fontAssetFingerprint = font.isMissing
    ? `${lineSettings.fontId}|missing`
    : `${font.id}|${font.version || 1}|${font.exportPath || font.url || "missing"}`;
  return {
    ...lineSettings,
    bridgeMm: fontBridgingEnabled ? lineSettings.bridgeMm : 0,
    lineBridgeMm: fontBridgingEnabled ? lineSettings.lineBridgeMm : 0,
    fontBridgingEnabled,
    fontAssetFingerprint,
  };
}

function buildNormalizedLineSettings(rawLines, configuredLines, presetId) {
  if (!Array.isArray(configuredLines)) {
    return rawLines.map((_, index) => normalizeLineSettings({
      kind: "text",
      fontId: DEFAULT_LINE_SETTINGS.fontId,
      bridgeMm: configuredLines?.bridgeMm,
      lineBridgeMm: configuredLines?.lineBridgeMm,
      offsetXMm: configuredLines?.offsetXMm,
      fontSizeMm: configuredLines?.fontSizeMm,
    }));
  }

  const normalizedLines = [];
  let textLineIndex = 0;

  configuredLines.forEach((lineSettings) => {
    if (lineSettings?.kind === "fixedSvg") {
      normalizedLines.push(normalizeLineSettings(lineSettings));
      return;
    }

    if (textLineIndex < rawLines.length) {
      normalizedLines.push(normalizeLineSettings(lineSettings));
      textLineIndex += 1;
    }
  });

  while (textLineIndex < rawLines.length) {
    normalizedLines.push(normalizeLineSettings(createPresetLineSettings(presetId, textLineIndex)));
    textLineIndex += 1;
  }

  return normalizedLines;
}

function isFixedSvgLineSettings(lineSettings) {
  return lineSettings?.kind === "fixedSvg";
}

function settingsIncludeFixedSvg(settings = {}) {
  return normalizeSettings(settings).lines.some(isFixedSvgLineSettings);
}

// Size guide "None" is for listings without personalized text: the design text is
// kept (switching back restores it) but left out of the preview, build and export.
function settingsIgnoreDesignText(settings = {}) {
  return isNoSizeGuideId(normalizeSettings(settings).boundingSizePresetId);
}

function getLayoutSourceSettings(settings = {}) {
  const normalized = normalizeSettings(settings);
  if (!isNoSizeGuideId(normalized.boundingSizePresetId)) {
    return normalized;
  }

  return {
    ...normalized,
    text: "",
    lines: normalized.lines.filter(isFixedSvgLineSettings),
  };
}

function getEffectiveDesignText(settings = {}, fallbackText = settings?.text) {
  if (settingsIgnoreDesignText(settings)) {
    return "";
  }

  return typeof fallbackText === "string" ? fallbackText : "";
}

function orderHasRenderableDesign(order) {
  const text = getEffectiveDesignText(order?.settings || {}, order?.text);
  return Boolean(text.trim() || settingsIncludeFixedSvg(order?.settings));
}

function restoredOrdersIncludeFixedSvgs() {
  return orders.some((order) => settingsIncludeFixedSvg(order.settings));
}

async function ensureFixedDesignRecordsForSettings(settings = getCurrentSettings()) {
  if (!settingsNeedFixedDesignRecords(settings, { recordsLoaded: fixedDesignsLoaded })) {
    return false;
  }

  const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
  if (!accessToken) {
    return false;
  }

  productionBatchAccessToken = accessToken;
  await refreshWorkspaceFixedDesigns(accessToken);
  return fixedDesignsLoaded;
}

function countFixedSvgLines(settings = {}) {
  return normalizeSettings(settings).lines.filter(isFixedSvgLineSettings).length;
}

function parseSvgViewBoxAspectRatio(fixedDesign) {
  const metadataAspectRatio = Number(fixedDesign?.metadata?.aspectRatio);
  if (Number.isFinite(metadataAspectRatio) && metadataAspectRatio > 0) {
    return metadataAspectRatio;
  }

  const metadataWidth = Number(fixedDesign?.metadata?.width);
  const metadataHeight = Number(fixedDesign?.metadata?.height);
  if (Number.isFinite(metadataWidth) && metadataWidth > 0 && Number.isFinite(metadataHeight) && metadataHeight > 0) {
    return metadataWidth / metadataHeight;
  }

  const viewBox = typeof fixedDesign?.metadata?.viewBox === "string"
    ? fixedDesign.metadata.viewBox
    : "";
  const parts = viewBox.trim().split(/[\s,]+/).map(Number);
  if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
    return parts[2] / parts[3];
  }

  return 1;
}

function buildFixedSvgLayoutItems(lines, layoutWidthMm, layoutHeightMm, backingMm = DEFAULT_BACKING_MM) {
  const centerX = layoutWidthMm / 2;
  const centerY = layoutHeightMm / 2;

  return lines
    .filter(isFixedSvgLineSettings)
    .map((line) => {
      const fixedDesign = resolveFixedDesignReference(line, fixedDesignRecords);
      const sizeMm = Math.max(1, Number(line.svgSizeMm) || 32);
      const aspectRatio = parseSvgViewBoxAspectRatio(fixedDesign);
      const heightMm = sizeMm;
      const widthMm = sizeMm * aspectRatio;

      return {
        id: fixedDesign.id || line.fixedDesignId || "",
        name: fixedDesign.displayName || line.fixedDesignName || "Fixed design",
        version: fixedDesign.version || line.fixedDesignVersion || 1,
        publicUrl: fixedDesign.publicUrl || null,
        state: fixedDesign.state || "missing",
        stateLabel: fixedDesign.stateLabel || "Missing",
        xMm: centerX + Number(line.offsetXMm || 0) - widthMm / 2,
        yMm: centerY + Number(line.offsetYMm || 0) - heightMm / 2,
        widthMm,
        heightMm,
        svgSizeMm: sizeMm,
        offsetXMm: Number(line.offsetXMm || 0),
        offsetYMm: Number(line.offsetYMm || 0),
        layer: line.layer === "backing" ? "backing" : "top",
        backingBorder: line.layer !== "backing" && Boolean(line.backingBorder),
        backingMm: line.layer !== "backing" && Boolean(line.backingBorder) ? Number(backingMm || DEFAULT_BACKING_MM) : 0,
      };
    });
}

function expandLayoutForFixedSvgs({ widthMm, heightMm, textBoundsMm, letters, fixedSvgs }) {
  if (!fixedSvgs.length) {
    return {
      widthMm,
      heightMm,
      textBoundsMm,
      letters,
      fixedSvgs,
    };
  }

  const fixedSvgPaddingMm = (item) => Number(item.backingMm || 0) + (item.backingBorder ? FIXED_SVG_BACKING_TRACE_PADDING_MM : 0);
  const minX = Math.min(0, ...fixedSvgs.map((item) => item.xMm - fixedSvgPaddingMm(item)));
  const minY = Math.min(0, ...fixedSvgs.map((item) => item.yMm - fixedSvgPaddingMm(item)));
  const maxX = Math.max(widthMm, ...fixedSvgs.map((item) => item.xMm + item.widthMm + fixedSvgPaddingMm(item)));
  const maxY = Math.max(heightMm, ...fixedSvgs.map((item) => item.yMm + item.heightMm + fixedSvgPaddingMm(item)));
  const shiftX = -minX;
  const shiftY = -minY;

  return {
    widthMm: maxX - minX,
    heightMm: maxY - minY,
    textBoundsMm: {
      ...textBoundsMm,
      left: textBoundsMm.left + shiftX,
      top: textBoundsMm.top + shiftY,
    },
    letters: letters.map((letter) => ({
      ...letter,
      x: letter.x + shiftX,
      y: letter.y + shiftY,
    })),
    fixedSvgs: fixedSvgs.map((item) => ({
      ...item,
      xMm: item.xMm + shiftX,
      yMm: item.yMm + shiftY,
    })),
  };
}

function layoutNeedsFixedSvgEnrichment(layout, settings = {}) {
  const expectedCount = countFixedSvgLines(settings);
  if (!expectedCount) {
    return false;
  }

  const fixedSvgs = Array.isArray(layout?.fixedSvgs) ? layout.fixedSvgs : [];
  if (fixedSvgs.length < expectedCount) {
    return true;
  }

  return fixedSvgs.some((fixedSvg) => {
    const fixedDesign = fixedDesignRecords.find((record) => record.id === fixedSvg.id);
    return fixedDesign?.publicUrl && fixedSvg.publicUrl !== fixedDesign.publicUrl;
  });
}

function enrichCachedLayoutWithFixedSvgs(layout, settings = {}) {
  if (!layoutNeedsFixedSvgEnrichment(layout, settings)) {
    return layout;
  }

  const normalized = normalizeSettings(settings);
  const widthMm = Number.isFinite(Number(layout?.widthMm)) ? Number(layout.widthMm) : 1;
  const heightMm = Number.isFinite(Number(layout?.heightMm)) ? Number(layout.heightMm) : 1;
  const fixedSvgs = buildFixedSvgLayoutItems(normalized.lines, widthMm, heightMm, normalized.backingMm);
  const expanded = expandLayoutForFixedSvgs({
    widthMm,
    heightMm,
    textBoundsMm: layout?.textBoundsMm && typeof layout.textBoundsMm === "object"
      ? layout.textBoundsMm
      : { left: 0, top: 0, width: widthMm, height: heightMm },
    letters: Array.isArray(layout?.letters) ? layout.letters : [],
    fixedSvgs,
  });

  return {
    ...layout,
    widthMm: expanded.widthMm,
    heightMm: expanded.heightMm,
    textBoundsMm: expanded.textBoundsMm,
    letters: expanded.letters,
    fixedSvgs: expanded.fixedSvgs,
  };
}

function enrichCachedBuildForOrder(order, build) {
  if (!build?.layout) {
    return build;
  }

  return {
    ...build,
    layout: enrichCachedLayoutWithFixedSvgs(build.layout, order?.settings),
  };
}

function getTextLineItemsFromSettings(settings = {}) {
  const normalized = normalizeSettings(settings);
  const rawLines = getRawTextLines(normalized.text);
  let textLineIndex = 0;

  return normalized.lines.flatMap((line, settingsIndex) => {
    if (isFixedSvgLineSettings(line)) {
      return [];
    }

    const item = {
      line,
      settingsIndex,
      textLineIndex,
      text: rawLines[textLineIndex] ?? "",
    };
    textLineIndex += 1;
    return [item];
  });
}

function normalizeSettings(settings = {}) {
  const text = typeof settings.text === "string" ? settings.text : "";
  const rawLines = getRawTextLines(text);
  const defaultPresetId = getDefaultPresetId();
  const presetId = isValidPresetId(settings.presetId)
    ? settings.presetId
    : defaultPresetId;
  const presetBaseSettings = getPresetBaseSettings(presetId);
  const configuredLines = Array.isArray(settings.lines)
    ? settings.lines
    : {
        bridgeMm: settings.bridgeMm,
        lineBridgeMm: settings.lineBridgeMm,
        offsetXMm: settings.offsetXMm,
        fontSizeMm: settings.fontSizeMm,
      };

  return {
    text,
    presetId,
    customNotes: typeof settings.customNotes === "string" ? settings.customNotes : "",
    boundingSizePresetId: isValidBoundingSizePresetId(settings.boundingSizePresetId)
      ? settings.boundingSizePresetId
      : presetBaseSettings.boundingSizePresetId,
    boundingSizePresetFingerprint: buildBoundingSizePresetFingerprint(
      isValidBoundingSizePresetId(settings.boundingSizePresetId)
        ? settings.boundingSizePresetId
        : presetBaseSettings.boundingSizePresetId,
    ),
    backingMm: Number.isFinite(Number(settings.backingMm)) ? Number(settings.backingMm) : presetBaseSettings.backingMm,
    weldExportedDesign: typeof settings.weldExportedDesign === "boolean"
      ? settings.weldExportedDesign
      : presetBaseSettings.weldExportedDesign,
    // Temporary per-design backing option; deliberately not part of presets.
    notchFill: settings.notchFill !== false,
    // Rendering option defaulted from the preset; the typed text itself is never
    // rewritten. A design without its own value (e.g. a fresh import) follows its preset.
    uppercaseText: typeof settings.uppercaseText === "boolean"
      ? settings.uppercaseText
      : presetBaseSettings.uppercaseText,
    lines: buildNormalizedLineSettings(rawLines, configuredLines, presetId).map(applyFontBridgePolicy),
  };
}

function settingsSignatureMatches(settings, signature) {
  if (typeof signature !== "string" || !signature) {
    return false;
  }

  return getSettingsSignatureCandidates(settings).includes(signature);
}

function normalizeStoredCachedBuild(cachedBuild) {
  if (!cachedBuild || typeof cachedBuild !== "object") {
    return null;
  }

  const { signature, layout, analysis } = cachedBuild;
  if (
    typeof signature !== "string"
    || !layout
    || typeof layout !== "object"
    || !analysis
    || typeof analysis !== "object"
  ) {
    return null;
  }

  return {
    signature,
    layout,
    analysis,
  };
}

function normalizeStoredAnalysisBadge(analysisBadge) {
  if (!analysisBadge || typeof analysisBadge !== "object") {
    return null;
  }

  const state = analysisBadge.state;
  if (state !== "running" && state !== "ok" && state !== "warning" && state !== "error") {
    return null;
  }

  return {
    state,
    shortLabel: typeof analysisBadge.shortLabel === "string" ? analysisBadge.shortLabel : "",
    fullLabel: typeof analysisBadge.fullLabel === "string" ? analysisBadge.fullLabel : "",
  };
}

function normalizeStoredSignature(signature) {
  return typeof signature === "string" && signature ? signature : null;
}

function normalizeStoredPublishedSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    return null;
  }

  const id = typeof snapshot.id === "string" ? snapshot.id.trim() : "";
  if (!id) {
    return null;
  }

  const text = typeof snapshot.text === "string"
    ? snapshot.text
    : typeof snapshot.settings?.text === "string"
      ? snapshot.settings.text
      : "";

  return {
    id,
    revision: normalizeStoredRevision(snapshot.revision),
    designId: typeof snapshot.designId === "string" && snapshot.designId.trim() ? snapshot.designId.trim() : null,
    designRevision: normalizeStoredRevision(snapshot.designRevision),
    updatedAt: normalizeStoredUpdatedAt(snapshot.updatedAt),
    updatedBy: normalizeStoredAuditActor(snapshot.updatedBy),
    text,
    status: isValidOrderStatus(snapshot.status) ? snapshot.status : "in-progress",
    settings: normalizeSettings({
      ...(snapshot.settings && typeof snapshot.settings === "object" ? snapshot.settings : {}),
      text,
    }),
    source: normalizeStoredSource(snapshot.source),
    cachedBuild: normalizeStoredCachedBuild(snapshot.cachedBuild),
    previousCompletedBuild: normalizeStoredCachedBuild(snapshot.previousCompletedBuild),
    savedSettingsSignature: normalizeStoredSignature(snapshot.savedSettingsSignature),
    completedSettingsSignature: normalizeStoredSignature(snapshot.completedSettingsSignature),
    analysisBadge: normalizeStoredAnalysisBadge(snapshot.analysisBadge),
    pendingAnalysisSignature: normalizeStoredSignature(snapshot.pendingAnalysisSignature),
  };
}

function toSignatureCandidates(signature) {
  if (Array.isArray(signature)) {
    return signature.filter((candidate) => typeof candidate === "string" && candidate);
  }

  return typeof signature === "string" && signature ? [signature] : [];
}

function getStoredBuildForSignature(cachedBuild, previousCompletedBuild, signature, settings = null) {
  const signatureCandidates = toSignatureCandidates(signature);
  if (!signatureCandidates.length) {
    return null;
  }

  if (
    signatureCandidates.includes(cachedBuild?.signature)
    && (!settings || cachedBuildMatchesResolvedFontAssets(cachedBuild, settings))
  ) {
    return structuredClone(cachedBuild);
  }

  if (
    signatureCandidates.includes(previousCompletedBuild?.signature)
    && (!settings || cachedBuildMatchesResolvedFontAssets(previousCompletedBuild, settings))
  ) {
    return structuredClone(previousCompletedBuild);
  }

  return null;
}

function getOrderSettingsSignature(order) {
  return order ? buildSettingsSignature(order.settings) : null;
}

function getOrderSettingsSignatureCandidates(order) {
  return order ? getSettingsSignatureCandidates(order.settings) : [];
}

function getCachedBuild(order, signature = getOrderSettingsSignatureCandidates(order), settings = order?.settings) {
  if (!order?.cachedBuild) {
    return null;
  }

  return enrichCachedBuildForOrder(order, getStoredBuildForSignature(
    order.cachedBuild,
    null,
    signature,
    settings,
  ));
}

function getBuildForSignature(order, signature) {
  const signatureCandidates = toSignatureCandidates(signature);
  if (!orderHasRenderableDesign(order) || !signatureCandidates.length) {
    return null;
  }

  const storedBuild = getStoredBuildForSignature(
    order.cachedBuild,
    order.previousCompletedBuild,
    signatureCandidates,
    order.settings,
  );
  if (storedBuild) {
    return enrichCachedBuildForOrder(order, storedBuild);
  }

  if (
    order.capturedLayout
    && typeof order.capturedLayout === "object"
    && signatureCandidates.includes(order.savedSettingsSignature)
    && order.capturedLayout.analysis
    && typeof order.capturedLayout.analysis === "object"
    && cachedBuildMatchesResolvedFontAssets({ layout: order.capturedLayout, analysis: order.capturedLayout.analysis }, order.settings)
  ) {
    const layout = structuredClone(order.capturedLayout);
    const analysis = structuredClone(order.capturedLayout.analysis);
    delete layout.analysis;

    return {
      signature: order.savedSettingsSignature,
      layout: enrichCachedLayoutWithFixedSvgs(layout, order.settings),
      analysis,
    };
  }

  return null;
}

function cloneSerializableData(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function storeCachedBuild(order, signature, layout, analysis) {
  if (!order || !signature || !layout || !analysis) {
    return;
  }

  order.cachedBuild = {
    signature,
    layout: cloneSerializableData(layout),
    analysis: cloneSerializableData(analysis),
  };
}

function buildExportPayload(layout, analysis = layout?.analysis || null, source = null, settings = null) {
  if (!layout) {
    return null;
  }

  const colorName = typeof source?.colorName === "string" ? source.colorName.trim() : "";
  const textColorName = resolveTextColorName({ textColorName: source?.textColorName, colorName });
  const quantity = source?.quantity == null ? "" : String(source.quantity).trim();
  const isKeychain = typeof source?.listingTitle === "string" && /keychain/i.test(source.listingTitle);

  if (analysis?.exportFacePath && analysis?.backingPath) {
    return {
      text: layout.text,
      customNotes: typeof settings?.customNotes === "string" ? settings.customNotes : "",
      widthMm: layout.widthMm,
      heightMm: layout.heightMm,
      backingMm: layout.backingMm,
      weldExportedDesign: layout.weldExportedDesign,
      notchFill: layout.notchFill !== false,
      letters: Array.isArray(layout.letters) ? layout.letters : [],
      fixedSvgs: Array.isArray(layout.fixedSvgs) ? layout.fixedSvgs : [],
      colorName,
      textColorName,
      quantity,
      isKeychain,
      analysis: {
        fontResolutionVersion: analysis.fontResolutionVersion,
        exportFacePath: analysis.exportFacePath,
        backingPath: analysis.backingPath,
        connectedComponentCount: analysis.connectedComponentCount,
        unsupportedCharacters: Array.isArray(analysis.unsupportedCharacters) ? analysis.unsupportedCharacters : [],
      },
    };
  }

  return {
    ...layout,
    customNotes: typeof settings?.customNotes === "string" ? settings.customNotes : "",
    colorName,
    textColorName,
    quantity,
    isKeychain,
  };
}

async function fetchFixedSvgText(fixedSvg) {
  if (!fixedSvg || fixedSvg.svgText || !fixedSvg.publicUrl) {
    return fixedSvg;
  }

  try {
    const response = await fetch(fixedSvg.publicUrl);
    if (!response.ok) {
      return fixedSvg;
    }

    const svgText = await response.text();
    if (!svgText.trim()) {
      return fixedSvg;
    }

    return {
      ...fixedSvg,
      svgText,
    };
  } catch {
    return fixedSvg;
  }
}

async function enrichExportLayoutWithFixedSvgText(layout) {
  if (!layout || !Array.isArray(layout.fixedSvgs) || !layout.fixedSvgs.length) {
    return layout;
  }

  return {
    ...layout,
    fixedSvgs: await Promise.all(layout.fixedSvgs.map(fetchFixedSvgText)),
  };
}

async function enrichExportPayloadWithFixedSvgText(payload) {
  if (!payload) {
    return payload;
  }

  if (Array.isArray(payload.layouts)) {
    return {
      ...payload,
      layouts: await Promise.all(payload.layouts.map(enrichExportLayoutWithFixedSvgText)),
    };
  }

  return enrichExportLayoutWithFixedSvgText(payload);
}

function renderPresetOptions() {
  const presetOptions = getPresetOptions();
  const selectedPresetId = presetInput.value;

  presetInput.replaceChildren();
  presetOptions.forEach((preset) => {
    const option = document.createElement("option");
    option.value = preset.id;
    option.textContent = preset.label;
    presetInput.append(option);
  });

  presetInput.value = isValidPresetId(selectedPresetId)
    ? selectedPresetId
    : getDefaultPresetId();
}

function renderBoundingSizePresetOptions(selectElement) {
  if (!selectElement) {
    return;
  }

  const selectedValue = selectElement.value;
  selectElement.replaceChildren(...getBoundingSizePresetOptions().map((option) => {
    const element = document.createElement("option");
    element.value = option.id;
    element.textContent = option.label;
    return element;
  }));
  selectElement.value = isValidBoundingSizePresetId(selectedValue)
    ? selectedValue
    : DEFAULT_BOUNDING_SIZE_PRESET_ID;
}

function buildPresetDraftNameFromOrder(order) {
  const summary = summarizeOrderText(order?.text || "");
  return summary === "No text entered"
    ? ""
    : summary.replaceAll("/", " ").replace(/\s+/g, " ").trim();
}

function generatePresetId() {
  const rawId = globalThis.crypto?.randomUUID?.().replace(/-/g, "")
    || `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  return `preset-${rawId.slice(0, 12)}`;
}

function createPresetEditorDraft(preset, options = {}) {
  const nextPreset = preset && typeof preset === "object"
    ? structuredClone(preset)
    : inferPresetDefinitionFromSettings({
        name: "",
        settings: {
          backingMm: DEFAULT_BACKING_MM,
          boundingSizePresetId: DEFAULT_BOUNDING_SIZE_PRESET_ID,
          weldExportedDesign: DEFAULT_WELD_EXPORTED_DESIGN,
          uppercaseText: DEFAULT_UPPERCASE_TEXT,
          lines: [],
        },
      });
  const resolvedPreset = options.generateNewId
    ? {
        ...nextPreset,
        id: generatePresetId(),
      }
    : nextPreset;
  const previousId = Object.hasOwn(options, "previousId")
    ? (typeof options.previousId === "string" && options.previousId.trim() ? options.previousId.trim() : null)
    : (typeof resolvedPreset.id === "string" && resolvedPreset.id.trim() ? resolvedPreset.id.trim() : null);

  return {
    previousId,
    preset: resolvedPreset,
  };
}

function setPresetEditorStatus(message, state = "pending") {
  if (!presetEditorStatus) {
    return;
  }

  presetEditorStatus.textContent = message;
  presetEditorStatus.dataset.state = state;
}

function updatePresetBackingOutput() {
  if (!presetBackingInput || !presetBackingOutput) {
    return;
  }

  updateRangeValueEditor(presetBackingInput);
}

function updatePresetGlobalHorizontalScaleOutput() {
  if (!presetGlobalHorizontalScaleInput || !presetGlobalHorizontalScaleOutput) {
    return;
  }

  updateRangeValueEditor(presetGlobalHorizontalScaleInput);
}

function updatePresetGlobalVerticalScaleOutput() {
  if (!presetGlobalVerticalScaleInput || !presetGlobalVerticalScaleOutput) {
    return;
  }

  updateRangeValueEditor(presetGlobalVerticalScaleInput);
}

function normalizePresetGlobalDefaults(globalDefaults = {}) {
  return {
    boundingSizePresetId: isValidBoundingSizePresetId(globalDefaults.boundingSizePresetId)
      ? globalDefaults.boundingSizePresetId
      : DEFAULT_BOUNDING_SIZE_PRESET_ID,
    backingMm: Number.isFinite(Number(globalDefaults.backingMm)) ? Number(globalDefaults.backingMm) : DEFAULT_BACKING_MM,
    weldExportedDesign: typeof globalDefaults.weldExportedDesign === "boolean"
      ? globalDefaults.weldExportedDesign
      : DEFAULT_WELD_EXPORTED_DESIGN,
    uppercaseText: typeof globalDefaults.uppercaseText === "boolean"
      ? globalDefaults.uppercaseText
      : DEFAULT_UPPERCASE_TEXT,
  };
}

function mergePresetLineSettings(...sources) {
  return normalizeLineSettings(Object.assign({}, createDefaultLineSettings(), ...sources));
}

function findPresetRule(preset, match) {
  return (preset?.lineRules || []).find((rule) => {
    if (rule?.match?.kind !== match.kind) {
      return false;
    }

    if (match.kind === "index") {
      return Number(rule.match.lineIndex) === Number(match.lineIndex);
    }

    return true;
  }) || null;
}

function getPresetEditorLineGroups(preset) {
  const allRuleSettings = findPresetRule(preset, { kind: "all" })?.settings || {};
  const lineDefaults = mergePresetLineSettings(preset?.lineDefaults || {}, allRuleSettings);
  const first = mergePresetLineSettings(lineDefaults, findPresetRule(preset, { kind: "first" })?.settings || {});
  const remaining = mergePresetLineSettings(lineDefaults, findPresetRule(preset, { kind: "remaining" })?.settings || {});
  const indexOverrides = (preset?.lineRules || [])
    .filter((rule) => rule?.match?.kind === "index")
    .sort((left, right) => Number(left.match.lineIndex) - Number(right.match.lineIndex))
    .map((rule) => {
      const lineIndex = Number(rule.match.lineIndex);
      const base = lineIndex === 0 ? first : remaining;

      return {
        lineIndex,
        settings: mergePresetLineSettings(base, rule.settings || {}),
      };
    });

  return {
    lineDefaults,
    first,
    remaining,
    indexOverrides,
  };
}

function createPresetEditorFontField(ruleKey, fontId) {
  const label = document.createElement("label");
  label.className = "field compact-field";

  const span = document.createElement("span");
  span.textContent = "Font";

  const select = document.createElement("select");
  select.dataset.presetRuleKey = ruleKey;
  select.dataset.setting = "fontId";

  getSelectableFontOptions(FONT_OPTIONS, fontId).forEach((font) => {
    const option = document.createElement("option");
    option.value = font.id;
    option.textContent = font.label;
    option.selected = font.id === fontId;
    option.disabled = Boolean(font.isMissing);
    select.append(option);
  });

  label.append(span, select);
  return label;
}

function createPresetEditorRangeField(ruleKey, setting, labelText, min, max, step, value) {
  const label = document.createElement("label");
  label.className = "field compact-field";

  const span = document.createElement("span");
  span.textContent = labelText;

  const row = document.createElement("div");
  row.className = "range-row";

  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.dataset.presetRuleKey = ruleKey;
  input.dataset.setting = setting;

  const valueEditor = createRangeValueEditor(input, setting, value, labelText);
  row.append(input, valueEditor);
  label.append(span, row);

  return label;
}

function createPresetEditorCheckboxField(ruleKey, setting, labelText, checked) {
  const label = document.createElement("label");
  label.className = "check-field line-control-toggle";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = Boolean(checked);
  input.dataset.presetRuleKey = ruleKey;
  input.dataset.setting = setting;

  const span = document.createElement("span");
  span.textContent = labelText;

  label.append(input, span);
  return label;
}

function createPresetEditorLineCard({ ruleKey, title, summary, settings, includeLineBridge }) {
  const card = document.createElement("section");
  card.className = "line-control-card";
  card.dataset.presetRuleKey = ruleKey;

  const header = document.createElement("div");
  header.className = "line-control-header";

  const titleNode = document.createElement("h3");
  titleNode.className = "preset-line-control-title";
  titleNode.textContent = title;

  const summaryNode = document.createElement("span");
  summaryNode.className = "line-control-text";
  summaryNode.textContent = summary;

  header.append(titleNode, summaryNode);
  card.append(header);

  const grid = document.createElement("div");
  grid.className = "line-control-grid";
  const fields = [
    createPresetEditorFontField(ruleKey, settings.fontId),
    createPresetEditorRangeField(ruleKey, "bridgeMm", "Letter Bridge", 0, 4, 0.1, settings.bridgeMm),
    createPresetEditorRangeField(ruleKey, "offsetXMm", "Horizontal Offset", -20, 20, 0.1, settings.offsetXMm),
    createPresetEditorRangeField(ruleKey, "fontSizeMm", "Text Height", TEXT_HEIGHT_MIN_MM, 55, 1, settings.fontSizeMm),
    createPresetEditorRangeField(ruleKey, "horizontalScale", "Horizontal Stretch", 0.75, 2, 0.01, settings.horizontalScale),
    createPresetEditorRangeField(ruleKey, "verticalScale", "Vertical Stretch", 0.75, 2, 0.01, settings.verticalScale),
    createPresetEditorCheckboxField(ruleKey, "lockTextHeight", "Lock Text Height", settings.lockTextHeight),
  ];

  if (includeLineBridge) {
    fields.splice(2, 0, createPresetEditorRangeField(ruleKey, "lineBridgeMm", "Line Bridge", 0, 8, 0.1, settings.lineBridgeMm));
  }

  grid.append(...fields);
  card.append(grid);

  return card;
}

function renderPresetEditorLineControls() {
  if (!presetLineRuleControls) {
    return;
  }

  presetLineRuleControls.replaceChildren();
  const groups = getPresetEditorLineGroups(presetEditorDraft?.preset || {});
  const cards = [
    createPresetEditorLineCard({
      ruleKey: "first",
      title: "First Line",
      summary: "Overrides applied to line 1",
      settings: groups.first,
      includeLineBridge: false,
    }),
    createPresetEditorLineCard({
      ruleKey: "remaining",
      title: "Remaining Lines",
      summary: "Overrides applied after line 1",
      settings: groups.remaining,
      includeLineBridge: true,
    }),
    ...groups.indexOverrides.map(({ lineIndex, settings }) => createPresetEditorLineCard({
      ruleKey: `index:${lineIndex}`,
      title: `Line ${lineIndex + 1} Override`,
      summary: `Exact override for line ${lineIndex + 1}`,
      settings,
      includeLineBridge: lineIndex > 0,
    })),
  ];

  presetLineRuleControls.append(...cards);
}

function createPresetFixedItemCard(item, index) {
  const normalized = normalizeLineSettings({
    ...item,
    kind: "fixedSvg",
  });
  const fixedDesign = resolveFixedDesignReference(normalized, fixedDesignRecords);
  const displayName = fixedDesign.displayName || normalized.fixedDesignName || "Fixed design";
  const version = Number.isFinite(Number(normalized.fixedDesignVersion))
    ? Number(normalized.fixedDesignVersion)
    : Number(fixedDesign.version) || null;

  const card = document.createElement("article");
  card.className = "preset-fixed-item-card line-control-card";
  card.dataset.fixedDesignId = normalized.fixedDesignId || "";
  card.dataset.fixedItemIndex = String(index);

  const header = document.createElement("div");
  header.className = "line-control-header";

  const title = document.createElement("h3");
  title.className = "preset-line-control-title";
  title.textContent = `Fixed Design: ${displayName}`;

  const summary = document.createElement("span");
  summary.className = "line-control-text";
  summary.textContent = version ? `v${version}` : "Fixed SVG";

  header.append(title, summary);

  const grid = document.createElement("div");
  grid.className = "line-control-grid";
  grid.append(
    createPresetEditorRangeField(`fixed:${index}`, "svgSizeMm", "Vertical Size", 5, 80, 0.5, normalized.svgSizeMm),
    createPresetEditorRangeField(`fixed:${index}`, "offsetXMm", "Horizontal Offset", -30, 30, 0.1, normalized.offsetXMm),
    createPresetEditorRangeField(`fixed:${index}`, "offsetYMm", "Vertical Offset From Center", -30, 30, 0.1, normalized.offsetYMm),
    createFixedSvgLayerField({ fixedItemIndex: String(index) }, getFixedSvgLayerChoice(normalized)),
  );

  card.append(header, grid);
  return card;
}

function renderPresetEditorFixedItems() {
  if (!presetFixedItemList || !presetFixedItemsEmptyState) {
    return;
  }

  const fixedItems = Array.isArray(presetEditorDraft?.preset?.fixedItems)
    ? presetEditorDraft.preset.fixedItems.filter(isFixedSvgLineSettings)
    : [];
  presetFixedItemList.replaceChildren();
  presetFixedItemsEmptyState.hidden = fixedItems.length > 0;

  if (!fixedItems.length) {
    return;
  }

  presetFixedItemList.append(...fixedItems.map(createPresetFixedItemCard));
}

function readPresetEditorLineSettings(ruleKey) {
  const card = presetLineRuleControls?.querySelector(`[data-preset-rule-key="${ruleKey}"]`);
  if (!card) {
    return createDefaultLineSettings();
  }

  const fontSelect = card.querySelector('[data-setting="fontId"]');
  const bridgeInput = card.querySelector('[data-setting="bridgeMm"]');
  const lineBridgeInput = card.querySelector('[data-setting="lineBridgeMm"]');
  const offsetXInput = card.querySelector('[data-setting="offsetXMm"]');
  const fontSizeInput = card.querySelector('[data-setting="fontSizeMm"]');
  const horizontalScaleInput = card.querySelector('[data-setting="horizontalScale"]');
  const verticalScaleInput = card.querySelector('[data-setting="verticalScale"]');
  const lockTextHeightInput = card.querySelector('[data-setting="lockTextHeight"]');

  return normalizeLineSettings({
    fontId: fontSelect?.value,
    bridgeMm: bridgeInput?.value,
    lineBridgeMm: lineBridgeInput?.value,
    offsetXMm: offsetXInput?.value,
    fontSizeMm: fontSizeInput?.value,
    horizontalScale: horizontalScaleInput?.value,
    verticalScale: verticalScaleInput?.value,
    lockTextHeight: lockTextHeightInput?.checked,
  });
}

function readPresetEditorFixedItems(fallbackItems = []) {
  const cards = Array.from(presetFixedItemList?.querySelectorAll(".preset-fixed-item-card[data-fixed-item-index]") || []);
  if (!cards.length) {
    return Array.isArray(fallbackItems) ? structuredClone(fallbackItems) : [];
  }

  return cards
    .map((card) => {
      const index = Number(card.dataset.fixedItemIndex);
      const fallback = normalizeLineSettings({
        ...(Array.isArray(fallbackItems) ? fallbackItems[index] : {}),
        kind: "fixedSvg",
      });
      const svgSizeInput = card.querySelector('[data-setting="svgSizeMm"]');
      const offsetXInput = card.querySelector('[data-setting="offsetXMm"]');
      const offsetYInput = card.querySelector('[data-setting="offsetYMm"]');
      const layerSelect = card.querySelector('[data-setting="fixedSvgLayer"]');
      const layerSettings = fixedSvgLayerSettingsForChoice(
        layerSelect instanceof HTMLSelectElement ? layerSelect.value : null,
        fallback,
      );

      return {
        kind: "fixedSvg",
        fixedDesignId: fallback.fixedDesignId,
        fixedDesignName: fallback.fixedDesignName,
        fixedDesignVersion: fallback.fixedDesignVersion,
        svgSizeMm: svgSizeInput instanceof HTMLInputElement ? Number(svgSizeInput.value) : fallback.svgSizeMm,
        offsetXMm: offsetXInput instanceof HTMLInputElement ? Number(offsetXInput.value) : fallback.offsetXMm,
        offsetYMm: offsetYInput instanceof HTMLInputElement ? Number(offsetYInput.value) : fallback.offsetYMm,
        ...layerSettings,
      };
    })
    .filter((item) => typeof item.fixedDesignId === "string" && item.fixedDesignId.trim());
}

function diffPresetLineSettings(base, next) {
  return PRESET_SYNC_LINE_SETTING_KEYS.reduce((result, key) => {
    if (base[key] !== next[key]) {
      result[key] = next[key];
    }
    return result;
  }, {});
}

function syncPresetEditorDraftFromControls() {
  if (!presetEditorDraft) {
    return;
  }

  const currentPreset = presetEditorDraft.preset || {};
  const first = readPresetEditorLineSettings("first");
  const remaining = readPresetEditorLineSettings("remaining");
  const lineDefaults = normalizeLineSettings({
    ...remaining,
    horizontalScale: presetGlobalHorizontalScaleInput?.value ?? remaining.horizontalScale,
    verticalScale: presetGlobalVerticalScaleInput?.value ?? remaining.verticalScale,
  });
  const indexOverrides = Array.from(presetLineRuleControls?.querySelectorAll("[data-preset-rule-key^=\"index:\"]") || [])
    .map((card) => Number(card.dataset.presetRuleKey.split(":")[1]))
    .filter((lineIndex) => Number.isInteger(lineIndex))
    .sort((left, right) => left - right)
    .map((lineIndex) => ({
      lineIndex,
      settings: readPresetEditorLineSettings(`index:${lineIndex}`),
    }));

  const lineRules = [];
  const firstDiff = diffPresetLineSettings(lineDefaults, first);
  const remainingDiff = diffPresetLineSettings(lineDefaults, remaining);
  if (Object.keys(firstDiff).length) {
    lineRules.push({
      match: { kind: "first" },
      settings: firstDiff,
    });
  }
  if (Object.keys(remainingDiff).length) {
    lineRules.push({
      match: { kind: "remaining" },
      settings: remainingDiff,
    });
  }

  indexOverrides.forEach(({ lineIndex, settings }) => {
    const base = lineIndex === 0 ? first : remaining;
    const diff = diffPresetLineSettings(base, settings);
    if (Object.keys(diff).length) {
      lineRules.push({
        match: { kind: "index", lineIndex },
        settings: diff,
      });
    }
  });

  presetEditorDraft = {
    ...presetEditorDraft,
    preset: {
      ...currentPreset,
      globalDefaults: {
        ...currentPreset.globalDefaults,
        ...normalizePresetGlobalDefaults({
          boundingSizePresetId: presetBoundingSizePresetInput?.value,
          backingMm: presetBackingInput?.value,
          weldExportedDesign: presetWeldExportedDesignInput?.checked,
          uppercaseText: presetUppercaseTextInput?.checked,
        }),
      },
      lineDefaults,
      lineRules: lineRules.length
        ? lineRules
        : [{ match: { kind: "all" }, settings: {} }],
      fixedItems: readPresetEditorFixedItems(currentPreset.fixedItems),
    },
  };
}

function buildPresetEditorDirtyKey() {
  if (!presetEditorDraft) {
    return "";
  }

  syncPresetEditorDraftFromInputs();
  syncPresetEditorDraftFromControls();
  return JSON.stringify(presetEditorDraft);
}

function setPresetEditorBaselineToCurrent() {
  presetEditorBaselineKey = presetEditorDraft ? buildPresetEditorDirtyKey() : null;
  updatePresetSaveButtonState();
}

function updatePresetSaveButtonState() {
  if (!savePresetButton && !cancelPresetButton) {
    return;
  }

  if (!presetEditorDraft) {
    if (savePresetButton) {
      savePresetButton.disabled = true;
    }
    if (cancelPresetButton) {
      cancelPresetButton.disabled = true;
    }
    return;
  }

  if (presetEditorBaselineKey === null) {
    if (savePresetButton) {
      savePresetButton.disabled = false;
    }
    if (cancelPresetButton) {
      cancelPresetButton.disabled = false;
    }
    return;
  }

  const isDirty = buildPresetEditorDirtyKey() !== presetEditorBaselineKey;
  if (savePresetButton) {
    savePresetButton.disabled = !isDirty;
  }
  if (cancelPresetButton) {
    cancelPresetButton.disabled = presetEditorDraft.previousId ? !isDirty : false;
  }
}

function selectPresetEditorRow(presetId, options = {}) {
  const { updateRoute = true, replaceRoute = false } = options;
  if (!presetId) {
    presetEditorDraft = createPresetEditorDraft(null, { previousId: null, generateNewId: true });
    renderPresetEditorDraft();
    setPresetEditorBaselineToCurrent();
    setPresetEditorStatus("Start a new preset draft or choose a saved preset.", "pending");
    if (updateRoute) {
      writeAppRoute({ replace: replaceRoute, workspace: "presets", itemId: null });
    }
    presetDraftNameInput?.focus();
    return;
  }

  loadPresetEditorDraftFromRegistry(presetId);
  if (updateRoute) {
    writeAppRoute({ replace: replaceRoute, workspace: "presets", itemId: presetId });
  }
}

function createPresetLibraryRow({ id, label, meta }, selectedPresetId) {
  const row = document.createElement("article");
  row.className = "size-preset-row preset-library-row";
  row.dataset.presetId = id;
  row.role = "button";
  row.tabIndex = 0;
  row.classList.toggle("is-selected", id === selectedPresetId);
  row.addEventListener("click", () => {
    selectPresetEditorRow(id);
  });
  row.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    selectPresetEditorRow(id);
  });

  const name = document.createElement("p");
  name.className = "size-preset-name";
  name.textContent = label;

  const detail = document.createElement("p");
  detail.className = "size-preset-meta";
  detail.textContent = meta;

  row.append(name, detail);
  return row;
}

function getPresetSearchText(definition, option, meta) {
  const listingText = Array.isArray(definition?.listingAssignments)
    ? definition.listingAssignments
      .map((assignment) => [assignment.listingId, assignment.name].filter(Boolean).join(" "))
      .join(" ")
    : "";
  const fixedDesignText = Array.isArray(definition?.fixedDesigns)
    ? definition.fixedDesigns
      .map((design) => [
        design.id,
        design.name,
        design.title,
        design.listingId,
        design.designText,
        design.text,
        design.note,
        ...(Array.isArray(design.textLines) ? design.textLines : []),
      ].filter(Boolean).join(" "))
      .join(" ")
    : "";

  return [option?.label, meta, listingText, fixedDesignText]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function renderPresetLibraryRows(selectedPresetId = "") {
  if (!presetLibraryList) {
    return;
  }

  const shouldShowDraftRow = selectedPresetId === "";
  const searchTerm = presetLibrarySearchTerm.trim().toLowerCase();
  const draftMatchesSearch = !searchTerm || "new preset draft start from default reusable settings".includes(searchTerm);
  const savedRows = getPresetOptions()
    .map((preset) => {
      const definition = getPresetDefinitionForEditor(preset.id);
      const assignmentCount = Array.isArray(definition?.listingAssignments)
        ? definition.listingAssignments.length
        : 0;
      const fixedDesignCount = Array.isArray(definition?.fixedDesigns)
        ? definition.fixedDesigns.length
        : 0;
      const meta = [
        assignmentCount
          ? `${assignmentCount} assigned listing${assignmentCount === 1 ? "" : "s"}`
          : "No assigned listings",
        fixedDesignCount
          ? `${fixedDesignCount} fixed design${fixedDesignCount === 1 ? "" : "s"}`
          : "",
      ].filter(Boolean).join(" · ");

      return {
        definition,
        meta,
        option: preset,
        row: createPresetLibraryRow({
          id: preset.id,
          label: preset.label,
          meta,
        }, selectedPresetId),
      };
    })
    .filter(({ definition, option, meta }) => !searchTerm || getPresetSearchText(definition, option, meta).includes(searchTerm))
    .map(({ row }) => row);
  const rows = [
    ...(shouldShowDraftRow && draftMatchesSearch
      ? [createPresetLibraryRow({
          id: "",
          label: "New preset draft",
          meta: "Start from default reusable settings",
        }, selectedPresetId)]
      : []),
    ...savedRows,
  ];

  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "preset-library-empty";
    empty.textContent = "No presets match the current search.";
    presetLibraryList.replaceChildren(empty);
    return;
  }

  presetLibraryList.replaceChildren(...rows);
}

function getFixedDesignText(design) {
  if (Array.isArray(design?.textLines)) {
    return design.textLines.map((line) => String(line).trim()).filter(Boolean).join(" / ");
  }

  if (Array.isArray(design?.lines)) {
    return design.lines.map((line) => String(line?.text ?? line).trim()).filter(Boolean).join(" / ");
  }

  if (typeof design?.designText === "string") {
    return design.designText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" / ");
  }

  if (typeof design?.text === "string") {
    return design.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" / ");
  }

  return "";
}

function createPresetFixedDesignCard(design) {
  const card = document.createElement("article");
  card.className = "preset-fixed-design-card";

  const title = document.createElement("h4");
  title.className = "preset-fixed-design-title";
  title.textContent = design.name || design.title || "Fixed Design";
  card.append(title);

  const text = getFixedDesignText(design);
  if (text) {
    const textNode = document.createElement("p");
    textNode.className = "preset-fixed-design-text";
    textNode.textContent = text;
    card.append(textNode);
  }

  const metaItems = [
    design.listingId ? `Listing ID ${design.listingId}` : "",
    design.id ? `Design ID ${design.id}` : "",
  ].filter(Boolean);
  if (metaItems.length) {
    const meta = document.createElement("p");
    meta.className = "preset-fixed-design-meta";
    meta.textContent = metaItems.join(" · ");
    card.append(meta);
  }

  if (design.note) {
    const note = document.createElement("p");
    note.className = "preset-fixed-design-note";
    note.textContent = design.note;
    card.append(note);
  }

  return card;
}

function renderPresetFixedDesigns() {
  if (!presetFixedDesignsList || !presetFixedDesignsEmptyState) {
    return;
  }

  presetFixedDesignsList.replaceChildren();
  const fixedDesigns = Array.isArray(presetEditorDraft?.preset?.fixedDesigns)
    ? presetEditorDraft.preset.fixedDesigns
    : [];

  if (!fixedDesigns.length) {
    presetFixedDesignsEmptyState.hidden = false;
    return;
  }

  presetFixedDesignsEmptyState.hidden = true;
  presetFixedDesignsList.append(...fixedDesigns.map(createPresetFixedDesignCard));
}

function renderPresetEditorEmptyState() {
  renderPresetLibraryRows(null);
  presetDraftNameInput.value = "";
  presetDraftNameInput.placeholder = DEFAULT_PRESET_NAME_PLACEHOLDER;
  if (presetWeldExportedDesignInput) {
    presetWeldExportedDesignInput.checked = DEFAULT_WELD_EXPORTED_DESIGN;
  }
  if (presetUppercaseTextInput) {
    presetUppercaseTextInput.checked = DEFAULT_UPPERCASE_TEXT;
  }
  if (presetBoundingSizePresetInput) {
    presetBoundingSizePresetInput.value = DEFAULT_BOUNDING_SIZE_PRESET_ID;
  }
  if (presetGlobalHorizontalScaleInput) {
    presetGlobalHorizontalScaleInput.value = "1";
  }
  if (presetGlobalVerticalScaleInput) {
    presetGlobalVerticalScaleInput.value = "1";
  }
  if (presetBackingInput) {
    presetBackingInput.value = String(DEFAULT_BACKING_MM);
  }
  updatePresetGlobalHorizontalScaleOutput();
  updatePresetGlobalVerticalScaleOutput();
  updatePresetBackingOutput();
  renderPresetEditorLineControls();
  renderPresetEditorFixedItems();
  if (savePresetButton) {
    savePresetButton.disabled = true;
  }
  if (cancelPresetButton) {
    cancelPresetButton.disabled = true;
  }
  if (deletePresetButton) {
    deletePresetButton.disabled = true;
  }
  renderPresetAssignmentList();
  renderPresetFixedDesigns();
}

function renderPresetEditorDraft() {
  if (!presetEditorDraft) {
    renderPresetEditorEmptyState();
    return;
  }

  const selectedPresetId = presetEditorDraft.previousId && isValidPresetId(presetEditorDraft.previousId)
    ? presetEditorDraft.previousId
    : "";

  renderPresetLibraryRows(selectedPresetId);

  const draftName = typeof presetEditorDraft.preset?.name === "string"
    ? presetEditorDraft.preset.name
    : "";
  const globalDefaults = normalizePresetGlobalDefaults(presetEditorDraft.preset?.globalDefaults || {});
  const lineGroups = getPresetEditorLineGroups(presetEditorDraft.preset || {});
  presetDraftNameInput.value = draftName;
  presetDraftNameInput.placeholder = selectedPresetId ? DEFAULT_PRESET_NAME_PLACEHOLDER : "Enter preset name";
  if (presetWeldExportedDesignInput) {
    presetWeldExportedDesignInput.checked = globalDefaults.weldExportedDesign;
  }
  if (presetUppercaseTextInput) {
    presetUppercaseTextInput.checked = globalDefaults.uppercaseText;
  }
  if (presetBoundingSizePresetInput) {
    presetBoundingSizePresetInput.value = globalDefaults.boundingSizePresetId;
  }
  if (presetGlobalHorizontalScaleInput) {
    presetGlobalHorizontalScaleInput.value = String(lineGroups.lineDefaults.horizontalScale);
  }
  if (presetGlobalVerticalScaleInput) {
    presetGlobalVerticalScaleInput.value = String(lineGroups.lineDefaults.verticalScale);
  }
  if (presetBackingInput) {
    presetBackingInput.value = String(globalDefaults.backingMm);
  }
  updatePresetGlobalHorizontalScaleOutput();
  updatePresetGlobalVerticalScaleOutput();
  updatePresetBackingOutput();
  renderPresetEditorLineControls();
  renderPresetEditorFixedItems();
  updatePresetSaveButtonState();
  if (deletePresetButton) {
    deletePresetButton.disabled = !presetEditorDraft?.previousId
      || !isValidPresetId(presetEditorDraft.previousId)
      || getPresetOptions().length <= 1;
  }
  renderPresetAssignmentList();
  renderPresetFixedDesigns();
}

function selectFirstPresetEditorRowIfNeeded() {
  if (presetEditorDraft) {
    renderPresetEditorDraft();
    return;
  }

  const firstPresetId = getPresetOptions()[0]?.id || "";
  if (firstPresetId) {
    loadPresetEditorDraftFromRegistry(firstPresetId);
    return;
  }

  renderPresetEditorEmptyState();
}

function renderPresetAssignmentList() {
  if (!presetAssignmentsList || !presetAssignmentsEmptyState) {
    return;
  }

  presetAssignmentsList.replaceChildren();
  const assignments = Array.isArray(presetEditorDraft?.preset?.listingAssignments)
    ? presetEditorDraft.preset.listingAssignments
    : [];

  if (!assignments.length) {
    presetAssignmentsEmptyState.hidden = false;
    return;
  }

  presetAssignmentsEmptyState.hidden = true;

  assignments.forEach((assignment) => {
    const row = document.createElement("article");
    row.className = "preset-assignment-row";

    const copy = document.createElement("div");
    copy.className = "preset-assignment-copy";

    const name = document.createElement("p");
    name.className = "preset-assignment-name";
    name.textContent = assignment.name?.trim() || `Listing ${assignment.listingId}`;

    const listingId = document.createElement("p");
    listingId.className = "preset-assignment-id";
    listingId.textContent = `Listing ID ${assignment.listingId}`;

    copy.append(name, listingId);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary-button preset-assignment-button";
    button.dataset.listingAssignmentId = assignment.listingId;
    button.textContent = "Unassign";
    button.setAttribute("aria-label", `Unassign listing ${assignment.listingId}`);

    row.append(copy, button);
    presetAssignmentsList.append(row);
  });
}

function lineSettingsMatch(left = {}, right = {}) {
  return PRESET_SYNC_LINE_SETTING_KEYS.every((key) => left[key] === right[key]);
}

function rewriteSignaturePresetId(signature, previousId, nextId) {
  if (typeof signature !== "string" || !signature || !previousId || !nextId || previousId === nextId) {
    return signature;
  }

  try {
    const parsed = JSON.parse(signature);
    if (!parsed || typeof parsed !== "object" || parsed.presetId !== previousId) {
      return signature;
    }

    return JSON.stringify({
      ...parsed,
      presetId: nextId,
    });
  } catch {
    return signature;
  }
}

function migrateOrderPresetReference(order, previousId, nextId) {
  if (!order || !previousId || !nextId || previousId === nextId) {
    return false;
  }

  const rawPresetId = typeof order.settings?.presetId === "string"
    ? order.settings.presetId
    : "";

  if (rawPresetId !== previousId) {
    return false;
  }

  order.settings = {
    ...normalizeSettings({
      ...order.settings,
      presetId: previousId,
    }),
    presetId: nextId,
  };
  order.savedSettingsSignature = rewriteSignaturePresetId(order.savedSettingsSignature, previousId, nextId);
  order.completedSettingsSignature = rewriteSignaturePresetId(order.completedSettingsSignature, previousId, nextId);
  order.pendingAnalysisSignature = rewriteSignaturePresetId(order.pendingAnalysisSignature, previousId, nextId);
  if (order.cachedBuild?.signature) {
    order.cachedBuild.signature = rewriteSignaturePresetId(order.cachedBuild.signature, previousId, nextId);
  }
  if (order.previousCompletedBuild?.signature) {
    order.previousCompletedBuild.signature = rewriteSignaturePresetId(order.previousCompletedBuild.signature, previousId, nextId);
  }
  return true;
}

function migratePresetReferences(previousId, nextId) {
  if (!previousId || !nextId || previousId === nextId) {
    return false;
  }

  let activeOrderChanged = false;

  orders.forEach((order) => {
    if (migrateOrderPresetReference(order, previousId, nextId) && order.id === activeOrderItemId) {
      activeOrderChanged = true;
    }
  });

  if (activeOrderChanged) {
    const activeOrder = getActiveOrder();
    if (activeOrder) {
      applySettings(activeOrder.settings);
    }
  } else if (presetInput.value === previousId) {
    presetInput.value = nextId;
  }

  return activeOrderChanged;
}

function syncPresetEditorDraftFromInputs() {
  if (!presetEditorDraft) {
    return;
  }

  const name = presetDraftNameInput.value;
  presetEditorDraft = {
    ...presetEditorDraft,
    preset: {
      ...presetEditorDraft.preset,
      name,
    },
  };
}

function loadPresetEditorDraftFromRegistry(presetId) {
  const preset = getPresetDefinitionForEditor(presetId);
  if (!preset) {
    setPresetEditorStatus("Choose a saved preset to edit.", "error");
    return;
  }

  presetEditorDraft = createPresetEditorDraft(preset, { previousId: presetId });
  renderPresetEditorDraft();
  setPresetEditorBaselineToCurrent();
  setPresetEditorStatus(`Editing ${preset.name}.`, "pending");
}

function cancelPresetEditorChanges() {
  if (presetEditorDraft?.previousId && isValidPresetId(presetEditorDraft.previousId)) {
    const presetId = presetEditorDraft.previousId;
    const savedPresetName = getPresetDefinitionForEditor(presetId)?.name?.trim() || "preset";
    loadPresetEditorDraftFromRegistry(presetId);
    setPresetEditorStatus(`Canceled changes to ${savedPresetName}.`, "pending");
    return;
  }

  const firstPresetId = getPresetOptions()[0]?.id || "";
  if (firstPresetId) {
    loadPresetEditorDraftFromRegistry(firstPresetId);
  } else {
    presetEditorDraft = null;
    renderPresetEditorEmptyState();
    presetEditorBaselineKey = null;
  }
  setPresetEditorStatus("Canceled preset draft.", "pending");
}

function setSavePresetAsStatus(message = "") {
  if (!savePresetAsStatus) {
    return;
  }

  savePresetAsStatus.textContent = message;
  savePresetAsStatus.hidden = !message;
}

function finishSavePresetAsDialog(result) {
  if (!activeSavePresetAsRequest) {
    return;
  }

  const { resolve, restoreFocusTarget } = activeSavePresetAsRequest;
  activeSavePresetAsRequest = null;
  if (savePresetAsDialog instanceof HTMLDialogElement && savePresetAsDialog.open) {
    savePresetAsDialog.close();
  }
  setSavePresetAsStatus("");
  if (restoreFocusTarget instanceof HTMLElement) {
    restoreFocusTarget.focus();
  }
  resolve(result);
}

function showSavePresetAsDialog(defaultName = "") {
  const fallbackPrompt = globalThis.prompt;
  if (!(savePresetAsDialog instanceof HTMLDialogElement) || !savePresetAsNameInput) {
    const promptedName = typeof fallbackPrompt === "function"
      ? fallbackPrompt("Preset name", defaultName)
      : null;
    const normalizedName = typeof promptedName === "string" ? promptedName.trim() : "";
    return Promise.resolve(normalizedName || null);
  }

  if (activeSavePresetAsRequest) {
    finishSavePresetAsDialog(null);
  }

  savePresetAsNameInput.value = defaultName;
  setSavePresetAsStatus("");

  return new Promise((resolve) => {
    activeSavePresetAsRequest = {
      resolve,
      restoreFocusTarget: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    };
    savePresetAsDialog.showModal();
    savePresetAsNameInput.focus();
    savePresetAsNameInput.select();
  });
}

async function saveActiveOrderAsNewPreset() {
  const activeOrder = getActiveOrder();
  if (!activeOrder) {
    updateWorkflowAlert("Add or select a design before saving a preset.", "error");
    return;
  }

  const presetName = await showSavePresetAsDialog();
  if (!presetName) {
    return;
  }

  if (saveAsNewPresetButton) {
    saveAsNewPresetButton.disabled = true;
  }
  updateWorkflowAlert(`Saving ${presetName}...`, "pending", { autoHideMs: 0 });

  const newPreset = {
    ...inferPresetDefinitionFromSettings({
      name: presetName,
      settings: getCurrentSettings(),
    }),
    id: generatePresetId(),
    name: presetName,
  };

  try {
    const localPayload = savePresetDefinitionLocally({
      preset: newPreset,
      previousId: null,
    });
    const savedPreset = localPayload?.preset || newPreset;
    renderPresetOptions();
    presetInput.value = savedPreset.id;
    updateActiveOrderFromControls();
    renderOrderList();
    persistBatchState();
    render();

    try {
      await savePresetSnapshot(getPresetSnapshot());
      updateWorkflowAlert(`Saved ${savedPreset.name} and selected it for this design.`, "success");
    } catch (error) {
      updateWorkflowAlert(
        error instanceof Error
          ? `Saved ${savedPreset.name} locally, but Supabase save failed: ${error.message}`
          : `Saved ${savedPreset.name} locally, but Supabase save failed.`,
        "error",
      );
    }
  } catch (error) {
    updateWorkflowAlert(error instanceof Error ? error.message : "Unable to save preset.", "error");
  } finally {
    if (saveAsNewPresetButton) {
      saveAsNewPresetButton.disabled = !getActiveOrder();
    }
  }
}

function buildOverwrittenPresetDefinition({ preset, settings }) {
  const inferredPreset = inferPresetDefinitionFromSettings({
    name: preset?.name || "",
    settings,
  });

  return {
    ...preset,
    id: preset?.id || inferredPreset.id,
    name: preset?.name || inferredPreset.name,
    description: preset?.description || "",
    globalDefaults: inferredPreset.globalDefaults,
    lineDefaults: inferredPreset.lineDefaults,
    lineRules: inferredPreset.lineRules,
    fixedItems: inferredPreset.fixedItems,
    listingAssignments: Array.isArray(preset?.listingAssignments)
      ? structuredClone(preset.listingAssignments)
      : [],
    fixedDesigns: Array.isArray(preset?.fixedDesigns)
      ? structuredClone(preset.fixedDesigns)
      : [],
  };
}

async function overwriteSelectedPresetFromActiveOrder() {
  const activeOrder = getActiveOrder();
  if (!activeOrder) {
    updateWorkflowAlert("Add or select a design before overwriting a preset.", "error");
    return;
  }

  const selectedPresetId = presetInput.value;
  const existingPreset = getPresetDefinitionForEditor(selectedPresetId);
  if (!existingPreset) {
    updateWorkflowAlert("Choose a saved preset before overwriting it.", "error");
    return;
  }

  if (overwritePresetButton) {
    overwritePresetButton.disabled = true;
  }
  updateWorkflowAlert(`Overwriting ${existingPreset.name}...`, "pending", { autoHideMs: 0 });

  const overwrittenPreset = buildOverwrittenPresetDefinition({
    preset: existingPreset,
    settings: getCurrentSettings(),
  });

  try {
    savePresetDefinitionLocally({
      preset: overwrittenPreset,
      previousId: existingPreset.id,
    });
    renderPresetOptions();
    presetInput.value = overwrittenPreset.id;
    if (presetEditorDraft?.previousId === existingPreset.id) {
      presetEditorDraft = createPresetEditorDraft(overwrittenPreset, { previousId: overwrittenPreset.id });
      renderPresetEditorDraft();
      setPresetEditorBaselineToCurrent();
    }
    persistBatchState();
    render();
    try {
      await savePresetSnapshot(getPresetSnapshot());
      updateWorkflowAlert(`Overwrote ${overwrittenPreset.name} with the current settings.`, "success");
    } catch (error) {
      updateWorkflowAlert(
        error instanceof Error
          ? `Could not save ${overwrittenPreset.name} to Supabase: ${error.message}`
          : `Could not save ${overwrittenPreset.name} to Supabase.`,
        "error",
      );
    }
  } catch (error) {
    updateWorkflowAlert(error instanceof Error ? error.message : "Unable to overwrite preset.", "error");
  }
}

async function persistPresetEditorDraft({ syncInputs = false, successMessage } = {}) {
  if (!presetEditorDraft) {
    return false;
  }

  const previousId = presetEditorDraft.previousId;
  if (syncInputs) {
    syncPresetEditorDraftFromInputs();
  }
  syncPresetEditorDraftFromControls();
  const preset = presetEditorDraft.preset;

  if (!preset.name.trim()) {
    setPresetEditorStatus("Preset name is required.", "error");
    return false;
  }

  if (!preset.id) {
    setPresetEditorStatus("Preset id must include at least one letter or number.", "error");
    return false;
  }

  savePresetButton.disabled = true;
  setPresetEditorStatus("Saving preset...", "pending");

  try {
    const localPayload = savePresetDefinitionLocally({
      preset,
      previousId,
    });
    const savedPresetId = localPayload?.preset?.id || preset.id;
    const activeOrderChanged = migratePresetReferences(previousId, savedPresetId);
    renderPresetOptions();
    presetEditorDraft = createPresetEditorDraft(
      getPresetDefinitionForEditor(savedPresetId) || { ...preset, id: savedPresetId },
      { previousId: savedPresetId },
    );
    renderPresetEditorDraft();
    setPresetEditorBaselineToCurrent();
    if (activeOrderChanged) {
      const activeOrder = getActiveOrder();
      if (activeOrder) {
        applySettings(activeOrder.settings);
      }
    }
    renderOrderList();
    persistBatchState();
    render();
    try {
      await savePresetSnapshot(getPresetSnapshot());
      setPresetEditorStatus(successMessage || `Saved ${presetEditorDraft.preset.name}.`, "success");
    } catch (error) {
      setPresetEditorStatus(
        error instanceof Error
          ? `Supabase save failed: ${error.message}`
          : "Supabase save failed.",
        "error",
      );
    }
    return true;
  } catch (error) {
    setPresetEditorStatus(error instanceof Error ? error.message : "Unable to save preset.", "error");
    updatePresetSaveButtonState();
    return false;
  }
}

async function savePresetEditorDraft() {
  await persistPresetEditorDraft({ syncInputs: true });
}

async function deletePresetEditorDraft() {
  const presetId = presetEditorDraft?.previousId;
  if (!presetId || !isValidPresetId(presetId)) {
    setPresetEditorStatus("Choose a saved preset to delete.", "error");
    return;
  }

  const presetName = presetEditorDraft?.preset?.name?.trim() || "this preset";
  const confirmed = await showConfirmationDialog({
    title: "Delete Preset?",
    description: `Delete ${presetName} from the preset library? Any designs using it in this workspace will switch to the current default preset.`,
    confirmLabel: "Delete Preset",
    cancelLabel: "Keep Preset",
    isDanger: true,
  });
  if (!confirmed) {
    return;
  }

  savePresetButton.disabled = true;
  if (deletePresetButton) {
    deletePresetButton.disabled = true;
  }
  setPresetEditorStatus(`Deleting ${presetName}...`, "pending");

  try {
    if (!getPresetOptions().some((preset) => preset.id !== presetId)) {
      throw new Error("At least one preset must remain available.");
    }
    // The workspace comes first: if it refuses, the preset and its designs stay as they are.
    await runProductionBatchRequestWithSessionRefresh((accessToken) => deletePreset(presetId, { accessToken }));
    const result = deletePresetDefinitionLocally(presetId);
    const replacementPresetId = result.snapshot.defaultPresetId;
    migratePresetReferences(presetId, replacementPresetId);
    renderPresetOptions();
    const replacementPreset = getPresetDefinitionForEditor(replacementPresetId);
    presetEditorDraft = createPresetEditorDraft(replacementPreset, { previousId: replacementPresetId });
    renderPresetEditorDraft();
    setPresetEditorBaselineToCurrent();
    renderOrderList();
    persistBatchState();
    render();
    setPresetEditorStatus(`Deleted ${presetName}.`, "success");
  } catch (error) {
    setPresetEditorStatus(`Preset was not deleted: ${error instanceof Error ? error.message : "Unknown error."}`, "error");
    updatePresetSaveButtonState();
    if (deletePresetButton) {
      deletePresetButton.disabled = false;
    }
  }
}

async function unassignListingFromPreset(listingId) {
  if (!presetEditorDraft?.previousId || !listingId) {
    return;
  }

  const previousDraft = structuredClone(presetEditorDraft);
  const nextPreset = removeListingAssignment({
    preset: presetEditorDraft.preset,
    listingId,
  });
  presetEditorDraft = {
    ...presetEditorDraft,
    preset: nextPreset,
  };
  renderPresetEditorDraft();
  setPresetEditorStatus(`Saving listing assignment changes for ${nextPreset.name}...`, "pending");
  const saved = await persistPresetEditorDraft({
    successMessage: `Unassigned listing ${listingId} from ${nextPreset.name}.`,
  });
  if (!saved) {
    presetEditorDraft = previousDraft;
    renderPresetEditorDraft();
    return;
  }

  if (syncOrdersForListingAssignmentChange(listingId)) {
    renderOrderList();
    persistBatchState();
    render();
  }
}

async function assignSelectedPresetToActiveListing() {
  const activeOrder = getActiveOrder();
  const listingId = activeOrder?.source?.listingId?.trim();
  if (!activeOrder || !listingId) {
    updateWorkflowAlert("Import an Etsy listing before assigning a preset.", "error");
    return;
  }

  const selectedPresetId = presetInput.value;
  const draftName = buildPresetDraftNameFromOrder(activeOrder) || `Listing ${listingId}`;
  const basePreset = getPresetDefinitionForEditor(selectedPresetId)
    || inferPresetDefinitionFromSettings({
      name: draftName,
      settings: getCurrentSettings(),
    });
  const normalizedPreset = {
    ...basePreset,
    id: basePreset.id || generatePresetId(),
    name: (basePreset.name || draftName).trim(),
  };
  const existingAssignedPresetId = hasPresetMappingForListingId(listingId)
    ? getPresetIdForListingId(listingId)
    : null;

  if (existingAssignedPresetId && existingAssignedPresetId !== normalizedPreset.id) {
    const existingAssignedPreset = getPresetDefinitionForEditor(existingAssignedPresetId);
    const existingPresetName = existingAssignedPreset?.name || "another preset";
    const approved = await showConfirmationDialog({
      title: "Move listing link?",
      description: `Listing ${listingId} is already linked to ${existingPresetName}. Move it to ${normalizedPreset.name} instead?`,
      confirmLabel: "Change Link",
      cancelLabel: "Keep Current",
    });

    if (!approved) {
      updateWorkflowAlert(`Kept listing ${listingId} linked to ${existingPresetName}.`, "pending");
      return;
    }
  }

  const assignmentPayload = {
    listingId,
    name: activeOrder.source?.listingTitle?.trim() || `Listing ${listingId}`,
  };
  const assignedPreset = upsertListingAssignment({
    preset: normalizedPreset,
    assignment: assignmentPayload,
  });

  try {
    savePresetDefinitionLocally({
      preset: assignedPreset,
      previousId: getPresetDefinitionForEditor(selectedPresetId) ? selectedPresetId : null,
    });
    renderPresetOptions();
    if (presetEditorDraft?.previousId === selectedPresetId) {
      presetEditorDraft = createPresetEditorDraft(assignedPreset, { previousId: assignedPreset.id });
      renderPresetEditorDraft();
      setPresetEditorBaselineToCurrent();
    }
    activeOrder.source.manualPresetOverride = false;
    activeOrder.settings = buildOrderPresetSynchronizedSettings(activeOrder, assignedPreset.id);
    applySettings(activeOrder.settings);
    updateActiveOrderFromControls();
    render();
    try {
      await savePresetSnapshot(getPresetSnapshot());
      showPresetAssignmentDialog({
        presetName: assignedPreset.name,
        listingId,
      });
      updateWorkflowAlert(`Assigned ${assignedPreset.name} to listing ${listingId}.`, "success");
    } catch (error) {
      updateWorkflowAlert(
        error instanceof Error
          ? `Could not save ${assignedPreset.name} assignment to Supabase: ${error.message}`
          : `Could not save ${assignedPreset.name} assignment to Supabase.`,
        "error",
      );
    }
  } catch (error) {
    updateWorkflowAlert(error instanceof Error ? error.message : "Unable to assign preset.", "error");
  }
}

function buildManualDesignName(order) {
  const index = orders.findIndex((candidate) => candidate.id === order?.id);
  return `Design ${index >= 0 ? index + 1 : orderSequence}`;
}

function buildAuditActorLabel(actor) {
  const name = actor?.name?.trim();
  const email = actor?.email?.trim();
  return name || email || "";
}

function formatAuditTimestamp(value) {
  if (typeof value !== "string" || !value.trim()) {
    return "";
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return "";
  }

  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeStyle: "short",
  }).format(timestamp);
}

function buildLastUpdatedText(source) {
  const actorLabel = buildAuditActorLabel(source?.updatedBy);
  const timestampLabel = formatAuditTimestamp(source?.updatedAt);

  if (actorLabel && timestampLabel) {
    return `Last updated by ${actorLabel} at ${timestampLabel}.`;
  }

  if (actorLabel) {
    return `Last updated by ${actorLabel}.`;
  }

  if (timestampLabel) {
    return `Last updated at ${timestampLabel}.`;
  }

  return "";
}

function getProductionBatchAuditSource(order = getActiveOrder()) {
  if (order && (order.updatedBy || order.updatedAt)) {
    return order;
  }

  if (productionBatchContext && (productionBatchContext.updatedBy || productionBatchContext.updatedAt)) {
    return productionBatchContext;
  }

  return null;
}

function resolveProductionBatchBannerOrderId() {
  if (productionBatchConflictState?.orderId) {
    return productionBatchConflictState.orderId;
  }

  return null;
}

function isProductionBatchBannerRelevantToOrder(order = getActiveOrder()) {
  const affectedOrderId = resolveProductionBatchBannerOrderId();
  if (!affectedOrderId) {
    return true;
  }

  return order?.id === affectedOrderId;
}

function buildActiveMeta(order) {
  if (!order) {
    return "Add or import a design to start editing.";
  }

  const metaParts = [];
  const orderNumber = order.source?.orderNumber;
  const listingId = order.source?.listingId;
  const buyerName = order.source?.buyerName;

  if (orderNumber) {
    const marketplaceLabel = order.source?.marketplace === "amazon" ? "Amazon" : "Etsy";
    metaParts.push(`${marketplaceLabel} #${orderNumber}`);
  }

  if (listingId) {
    metaParts.push(`Listing ${listingId}`);
  }

  if (buyerName) {
    metaParts.push(buyerName);
  }

  return metaParts.join(" · ") || "Manual batch item";
}

function buildBatchOrderNumber(order) {
  const orderNumber = order?.source?.orderNumber;
  return orderNumber ? `#${orderNumber}` : buildManualDesignName(order);
}

function openMarketplaceOrderLink(event) {
  const url = event.currentTarget?.dataset?.href;
  event.preventDefault();
  event.stopPropagation();
  if (url) {
    window.open(url, "_blank", "noopener");
  }
}

// Shows the batch order number, linked to the order on its marketplace when there is one.
// inButton: the element sits inside a <button>, where a real <a> is not allowed.
function renderBatchOrderNumberInto(element, order, { inButton = false, fallback = "" } = {}) {
  element.replaceChildren();
  if (!order) {
    element.textContent = fallback;
    return;
  }
  const label = buildBatchOrderNumber(order);
  const url = buildMarketplaceOrderUrlForSource(order.source);
  if (!url) {
    element.textContent = label;
    return;
  }
  const marketplaceName = marketplaceDisplayName(getSourceMarketplace(order.source), order.source?.orderNumber);
  const title = `Open order ${order.source.orderNumber} on ${marketplaceName}`;
  let link;
  if (inButton) {
    link = document.createElement("span");
    link.setAttribute("role", "link");
    link.dataset.href = url;
    link.addEventListener("click", openMarketplaceOrderLink);
  } else {
    link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  link.className = "marketplace-order-link";
  link.title = title;
  link.textContent = label;
  element.append(link);
}

function buildBatchRecipient(order) {
  const buyerName = order?.source?.buyerName?.trim();
  if (buyerName) {
    return buyerName;
  }

  return "Manual design";
}

function buildBatchListing(order) {
  const listingTitle = order?.source?.listingTitle?.trim();
  if (listingTitle) {
    return listingTitle;
  }

  const listingId = order?.source?.listingId?.trim();
  return listingId ? `Listing ${listingId}` : buildActiveMeta(order);
}

function getBatchListingImageUrl(order) {
  const candidates = [
    order?.source?.listingImageUrl75x75,
    order?.source?.listingImageUrl,
    order?.listingImageUrl75x75,
    order?.listingImageUrl,
  ];
  const match = candidates.find((value) => typeof value === "string" && value.trim());
  return match ? match.trim() : "";
}

function createBatchProductImage(order) {
  const imageUrl = getBatchListingImageUrl(order);
  const label = buildBatchListing(order);
  const productImage = imageUrl
    ? document.createElement("img")
    : document.createElement("span");

  productImage.className = imageUrl
    ? "order-item-product-image"
    : "order-item-product-image order-item-product-image-placeholder";

  if (imageUrl) {
    productImage.src = imageUrl;
    productImage.alt = label;
    productImage.loading = "lazy";
  } else {
    productImage.setAttribute("aria-hidden", "true");
  }

  return productImage;
}

function buildBatchPersonalization(order) {
  const personalization = summarizeOrderText(order?.text || "");
  return personalization && personalization !== "No text entered"
    ? personalization
    : "No personalization entered";
}

function parseColorCountQuantity(order) {
  const quantityText = order?.source?.quantity?.trim() || "";
  const quantity = Number.parseInt(quantityText, 10);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

function buildBatchColorCounts() {
  const countsByColor = new Map();

  orders.forEach((order) => {
    const colorName = order?.source?.colorName?.trim() || "";
    if (!colorName) {
      return;
    }

    const nextCount = (countsByColor.get(colorName) || 0) + parseColorCountQuantity(order);
    countsByColor.set(colorName, nextCount);
  });

  return [...countsByColor.entries()]
    .map(([colorName, count]) => ({ colorName, count }))
    .sort((left, right) => {
      if (right.count !== left.count) {
        return right.count - left.count;
      }

      return left.colorName.localeCompare(right.colorName);
    });
}

function renderBatchColorCountsDialog() {
  if (!colorCountsTableBody || !colorCountsTableWrap || !colorCountsEmptyState) {
    return [];
  }

  const colorCounts = buildBatchColorCounts();
  colorCountsTableBody.replaceChildren();

  colorCounts.forEach(({ colorName, count }) => {
    const row = document.createElement("tr");
    const colorCell = document.createElement("td");
    const countCell = document.createElement("td");

    colorCell.textContent = colorName;
    countCell.textContent = String(count);
    countCell.className = "batch-summary-count";

    row.append(colorCell, countCell);
    colorCountsTableBody.append(row);
  });

  const hasCounts = colorCounts.length > 0;
  colorCountsTableWrap.hidden = !hasCounts;
  colorCountsEmptyState.hidden = hasCounts;
  return colorCounts;
}

function openBatchColorCountsDialog() {
  if (!(colorCountsDialog instanceof HTMLDialogElement)) {
    return;
  }

  renderBatchColorCountsDialog();
  colorCountsDialog.showModal();
}

function closeBatchColorCountsDialog() {
  if (!(colorCountsDialog instanceof HTMLDialogElement) || !colorCountsDialog.open) {
    return;
  }

  colorCountsDialog.close();
}

function showInlineConfirmationDialog() {
  if (!confirmationDialogElement) {
    return;
  }

  confirmationDialogRestoreFocusTarget = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null;
  confirmationDialogElement.setAttribute("aria-hidden", "false");
  confirmationDialogCancelButton?.focus();
}

function hideInlineConfirmationDialog({ restoreFocus = true } = {}) {
  if (!confirmationDialogElement) {
    return;
  }

  confirmationDialogElement.setAttribute("aria-hidden", "true");
  if (restoreFocus && confirmationDialogRestoreFocusTarget instanceof HTMLElement) {
    confirmationDialogRestoreFocusTarget.focus();
  }
  confirmationDialogRestoreFocusTarget = null;
}

function finishConfirmationDialog(result, { hide = true } = {}) {
  if (!activeConfirmationRequest) {
    return;
  }

  const { resolve } = activeConfirmationRequest;
  activeConfirmationRequest = null;
  confirmationDialogConfirmButton?.classList.remove("confirmation-dialog-confirm-danger");

  if (hide) {
    hideInlineConfirmationDialog();
  }

  resolve(result);
}

function showConfirmationDialog({
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  isDanger = false,
}) {
  if (!confirmationDialogElement
    || !confirmationDialogTitle
    || !confirmationDialogDescription
    || !confirmationDialogCloseButton
    || !confirmationDialogCancelButton
    || !confirmationDialogConfirmButton) {
    return Promise.resolve(window.confirm(description));
  }

  if (activeConfirmationRequest) {
    finishConfirmationDialog(false);
  }

  confirmationDialogTitle.textContent = title;
  confirmationDialogDescription.textContent = description;
  confirmationDialogCancelButton.textContent = cancelLabel;
  confirmationDialogConfirmButton.textContent = confirmLabel;
  confirmationDialogConfirmButton.classList.toggle("confirmation-dialog-confirm-danger", isDanger);

  return new Promise((resolve) => {
    activeConfirmationRequest = { resolve };
    showInlineConfirmationDialog();
  });
}

function showPresetAssignmentDialog({ presetName, listingId }) {
  if (!(presetAssignmentDialog instanceof HTMLDialogElement)) {
    return;
  }

  if (presetAssignmentDescription) {
    presetAssignmentDescription.textContent = `${presetName} linked to listing ${listingId}.`;
  }

  presetAssignmentDialog.showModal();
}

function closePresetAssignmentDialog() {
  if (!(presetAssignmentDialog instanceof HTMLDialogElement) || !presetAssignmentDialog.open) {
    return;
  }

  presetAssignmentDialog.close();
}

function normalizeStoredSource(source) {
  if (!source || typeof source !== "object") {
    return null;
  }

  return {
    marketplace: typeof source.marketplace === "string" ? source.marketplace.trim().toLowerCase() : "",
    orderNumber: source.orderNumber == null ? "" : String(source.orderNumber).trim(),
    listingId: source.listingId == null ? "" : String(source.listingId).trim(),
    buyerName: typeof source.buyerName === "string" ? source.buyerName.trim() : "",
    colorName: typeof source.colorName === "string" ? source.colorName.trim() : "",
    textColorName: typeof source.textColorName === "string" ? source.textColorName.trim() : "",
    quantity: source.quantity == null ? "" : String(source.quantity).trim(),
    listingTitle: typeof source.listingTitle === "string" ? source.listingTitle.trim() : "",
    listingImageUrl75x75: typeof source.listingImageUrl75x75 === "string" ? source.listingImageUrl75x75.trim() : "",
    transactionId: source.transactionId == null ? "" : String(source.transactionId).trim(),
    importSource: typeof source.importSource === "string" ? source.importSource.trim() : "",
    manualPresetOverride: Boolean(source.manualPresetOverride),
    customerFontSelections: normalizeCustomerFontSelections(source.customerFontSelections),
  };
}

function normalizeEditableOrderSource(source = null) {
  return normalizeStoredSource(source || {}) || {
    marketplace: "",
    orderNumber: "",
    listingId: "",
    buyerName: "",
    colorName: "",
    textColorName: "",
    quantity: "",
    listingTitle: "",
    listingImageUrl75x75: "",
    transactionId: "",
    importSource: "",
    manualPresetOverride: false,
  };
}

function sourceHasMeaningfulMetadata(source) {
  if (!source || typeof source !== "object") {
    return false;
  }

  return Boolean(
    source.orderNumber
    || source.listingId
    || source.buyerName
    || source.colorName
    || source.textColorName
    || source.quantity
    || source.listingTitle
    || source.listingImageUrl75x75
    || source.transactionId
    || source.importSource
    || source.manualPresetOverride
  );
}

function getOrderTextColorName(order) {
  return resolveTextColorName({ textColorName: order?.source?.textColorName, colorName: order?.source?.colorName });
}

function getOrderMetadataFieldValue(order, field) {
  if (field === "colorName") return order?.source?.colorName?.trim() || "";
  // Start text color edits from the displayed value, including the derived default.
  if (field === "textColorName") return order ? getOrderTextColorName(order) : "";
  return order?.source?.quantity?.trim() || "";
}

function getOrderMetadataInput(field) {
  if (field === "colorName") return orderColorInput;
  if (field === "textColorName") return orderTextColorInput;
  return orderQuantityInput;
}

function getOrderMetadataValueElement(field) {
  if (field === "colorName") return importedColorValue;
  if (field === "textColorName") return importedTextColorValue;
  return importedQuantityValue;
}

function getOrderMetadataButtons(field) {
  if (field === "colorName") return { edit: editOrderColorButton, save: saveOrderColorButton, cancel: cancelOrderColorButton };
  if (field === "textColorName") return { edit: editOrderTextColorButton, save: saveOrderTextColorButton, cancel: cancelOrderTextColorButton };
  return { edit: editOrderQuantityButton, save: saveOrderQuantityButton, cancel: cancelOrderQuantityButton };
}

// Color and text color change only through explicit edits, tracked per selected item.
function isExplicitOrderMetadataField(field) {
  return field === "colorName" || field === "textColorName";
}

function getOrderMetadataEditIntentOrderId(field) {
  if (field === "colorName") return orderColorEditIntentOrderId;
  if (field === "textColorName") return orderTextColorEditIntentOrderId;
  return undefined;
}

function setOrderMetadataEditIntentOrderId(field, orderId) {
  if (field === "colorName") orderColorEditIntentOrderId = orderId;
  if (field === "textColorName") orderTextColorEditIntentOrderId = orderId;
}

function sanitizeOrderQuantityInput() {
  if (!orderQuantityInput) {
    return;
  }

  const numericValue = orderQuantityInput.value.replace(/\D+/g, "");
  if (orderQuantityInput.value !== numericValue) {
    orderQuantityInput.value = numericValue;
  }
}
function readOrderMetadataControls() {
  return {
    colorName: orderColorInput?.value.trim() || "",
    quantity: orderQuantityInput?.value.trim() || "",
  };
}

function hasOrderMetadataFieldChanges(field) {
  const input = getOrderMetadataInput(field);
  return Boolean(input && input.value.trim() !== orderMetadataOriginalValues[field]);
}

function renderOrderMetadataFieldEditState(field, order = getActiveOrder()) {
  const input = getOrderMetadataInput(field);
  const valueElement = getOrderMetadataValueElement(field);
  const buttons = getOrderMetadataButtons(field);
  const editing = Boolean(orderMetadataEditing[field]);

  if (input) {
    input.hidden = !editing;
    input.disabled = !order;
  }

  if (valueElement) {
    valueElement.hidden = editing;
  }

  if (buttons.edit) {
    buttons.edit.hidden = editing;
    buttons.edit.disabled = !order;
  }

  if (buttons.save) {
    buttons.save.hidden = !editing;
    buttons.save.disabled = !order || !hasOrderMetadataFieldChanges(field) || (isExplicitOrderMetadataField(field) && getOrderMetadataEditIntentOrderId(field) !== order?.id);
  }

  if (buttons.cancel) {
    buttons.cancel.hidden = !editing;
    buttons.cancel.disabled = !order;
  }
}

function renderOrderMetadataEditState(order = getActiveOrder()) {
  renderOrderMetadataFieldEditState("colorName", order);
  renderOrderMetadataFieldEditState("textColorName", order);
  renderOrderMetadataFieldEditState("quantity", order);
}

function syncOrderMetadataControls(order) {
  if (!orderColorInput || !orderQuantityInput) {
    return;
  }

  if (!orderMetadataEditing.colorName) {
    orderColorInput.value = getOrderMetadataFieldValue(order, "colorName");
  }

  if (orderTextColorInput && !orderMetadataEditing.textColorName) {
    orderTextColorInput.value = getOrderMetadataFieldValue(order, "textColorName");
  }

  if (!orderMetadataEditing.quantity) {
    orderQuantityInput.value = getOrderMetadataFieldValue(order, "quantity");
  }

  renderOrderMetadataEditState(order);
}

function beginOrderMetadataFieldEdit(field) {
  const order = getActiveOrder();
  const input = getOrderMetadataInput(field);
  if (!order || !input) {
    return;
  }

  setOrderMetadataEditIntentOrderId(field, null);
  orderMetadataOriginalValues[field] = getOrderMetadataFieldValue(order, field);
  orderMetadataEditing[field] = true;
  input.value = orderMetadataOriginalValues[field];
  renderOrderMetadataFieldEditState(field, order);
  input.focus();
  input.select();
}

function cancelOrderMetadataFieldEdit(field) {
  setOrderMetadataEditIntentOrderId(field, null);
  const input = getOrderMetadataInput(field);
  if (input) {
    input.value = orderMetadataOriginalValues[field];
  }

  orderMetadataEditing[field] = false;
  renderOrderMetadataFieldEditState(field, getActiveOrder());
}

function isAnyOrderMetadataFieldEditing() {
  return orderMetadataEditing.colorName || orderMetadataEditing.textColorName || orderMetadataEditing.quantity;
}

function resetOrderMetadataEditState() {
  orderColorEditIntentOrderId = null;
  orderTextColorEditIntentOrderId = null;
  orderMetadataEditing.colorName = false;
  orderMetadataEditing.textColorName = false;
  orderMetadataEditing.quantity = false;
  orderMetadataOriginalValues.colorName = "";
  orderMetadataOriginalValues.textColorName = "";
  orderMetadataOriginalValues.quantity = "";
}

function updateActiveOrderMetadataFromControls({ persist = true } = {}) {
  const order = getActiveOrder();
  if (!order) {
    return;
  }

  const previousSource = order.source ? { ...order.source } : null;
  const source = normalizeEditableOrderSource(order.source);
  const metadata = readOrderMetadataControls();
  // Color changes are committed only by the explicit color actions.
  source.quantity = metadata.quantity;
  order.source = sourceHasMeaningfulMetadata(source) ? source : null;

  if (JSON.stringify(previousSource) === JSON.stringify(order.source)) {
    return;
  }

  order.saveErrorMessage = null;
  renderImportedColor(order);
  renderListingReference(order);
  renderOrderList();
  if (persist) {
    persistBatchState();
  }
}

async function saveOrderMetadataFieldEdit(field) {
  const order = getActiveOrder();
  if (!order || !hasOrderMetadataFieldChanges(field)) return;
  if (isExplicitOrderMetadataField(field) && (!orderMetadataEditing[field] || getOrderMetadataEditIntentOrderId(field) !== order.id)) return;
  const colorName = orderColorInput.value.trim();
  const clearColor = field === "colorName" && !colorName;
  // A blank text color clears the stored value so the White/Black default applies again.
  const textColorName = orderTextColorInput?.value.trim() || "";
  const clearTextColor = field === "textColorName" && !textColorName;
  setOrderMetadataEditIntentOrderId(field, null);
  const previousSource = order.source ? { ...order.source } : null;
  const attemptedValue = getOrderMetadataInput(field).value;
  if (field === "colorName") {
    order.source = { ...normalizeEditableOrderSource(order.source), colorName };
  } else if (field === "textColorName") {
    order.source = { ...normalizeEditableOrderSource(order.source), textColorName };
  } else {
    updateActiveOrderMetadataFromControls({ persist: false });
  }
  orderMetadataEditing[field] = false;
  orderMetadataOriginalValues[field] = getOrderMetadataFieldValue(order, field);
  syncOrderMetadataControls(order);
  const fieldLabel = { colorName: "color", textColorName: "text color", quantity: "quantity" }[field];
  const operationTitle = clearColor ? "Clearing color" : clearTextColor ? "Resetting text color" : `Saving ${fieldLabel}`;
  startOperationDialog({ title: operationTitle, description: "Saving order metadata." });
  try {
    const saved = await saveBatchSnapshotToRemote({
      publishOrderIds: [order.id], persistActiveDraft: false, successMessage: false,
      recoverRevisionOnlyConflict: false,
      ...(field === "colorName" ? { colorUpdates: [{ orderItemId: order.id, action: clearColor ? "clear" : "set", ...(clearColor ? {} : { colorName }) }] } : {}),
      ...(field === "textColorName" ? { textColorUpdates: [{ orderItemId: order.id, action: clearTextColor ? "clear" : "set", ...(clearTextColor ? {} : { textColorName }) }] } : {}),
    });
    if (!saved) {
      order.source = previousSource;
      if (getActiveOrder()?.id === order.id) {
        setOrderMetadataEditIntentOrderId(field, order.id);
        orderMetadataEditing[field] = true;
        orderMetadataOriginalValues[field] = getOrderMetadataFieldValue(order, field);
        getOrderMetadataInput(field).value = attemptedValue;
      }
      syncOrderMetadataControls(order);
    }
    renderOrderList();
  } finally {
    if (pasteSummaryDialog.open && pasteSummaryDialog.querySelector(".batch-summary-card").dataset.operationState === "progress") {
      pasteSummaryDialog.close();
    }
  }
}

function normalizeStoredAuditActor(actor) {
  if (!actor || typeof actor !== "object") {
    return null;
  }

  const name = typeof actor.name === "string" ? actor.name.trim() : "";
  const email = typeof actor.email === "string" ? actor.email.trim() : "";

  if (!name && !email) {
    return null;
  }

  return {
    ...(structuredClone(actor)),
    name,
    email,
  };
}

function normalizeStoredRevision(revision) {
  const parsedRevision = Number(revision);
  return Number.isFinite(parsedRevision) ? parsedRevision : null;
}

function normalizeStoredUpdatedAt(updatedAt) {
  if (typeof updatedAt !== "string" || !updatedAt.trim()) {
    return null;
  }

  const normalized = updatedAt.trim();
  return Number.isNaN(Date.parse(normalized)) ? null : normalized;
}

function hydrateStoredOrder(order, index) {
  if (!order || typeof order !== "object") {
    return null;
  }
  const recoveryKey = `${productionBatchContext?.workspaceId || ""}:${order.id}`;
  const recoveredDraft = removedBatchDrafts.get(recoveryKey);
  if (recoveredDraft) {
    removedBatchDrafts.delete(recoveryKey);
    // Use ordinary hydration to abandon requests whose callbacks belonged to
    // the removed object, while keeping the operator's draft settings.
    order = {
      ...buildSerializedBatchOrder(recoveredDraft),
      revision: order.revision,
      designId: order.designId,
      designRevision: order.designRevision,
      updatedAt: order.updatedAt,
      updatedBy: order.updatedBy,
      publishedSnapshot: normalizeStoredPublishedSnapshot(order),
    };
  }

  const text = typeof order.text === "string"
    ? order.text
    : typeof order.settings?.text === "string"
      ? order.settings.text
      : "";
  const settings = normalizeSettings({
    ...(order.settings && typeof order.settings === "object" ? order.settings : {}),
    text,
  });
  const currentSignature = buildSettingsSignature(settings);

  if (Array.isArray(order.unmatchedOptions)) unmatchedOptionsByOrderId.set(order.id, order.unmatchedOptions);

  const cachedBuild = normalizeStoredCachedBuild(order.cachedBuild);
  const previousCompletedBuild = normalizeStoredCachedBuild(order.previousCompletedBuild);
  let status = isValidOrderStatus(order.status) ? order.status : "in-progress";
  let savedSettingsSignature = normalizeStoredSignature(order.savedSettingsSignature);
  let completedSettingsSignature = normalizeStoredSignature(order.completedSettingsSignature);
  const persistedPendingAnalysisSignature = normalizeStoredSignature(order.pendingAnalysisSignature);
  let analysisBadge = normalizeStoredAnalysisBadge(order.analysisBadge);
  let effectiveCachedBuild = cachedBuild;
  let effectivePreviousCompletedBuild = previousCompletedBuild;
  const abandonedPendingSignature = persistedPendingAnalysisSignature
    || (analysisBadge?.state === "running" ? savedSettingsSignature : null);
  const savedCompletedBuild = getStoredBuildForSignature(
    cachedBuild,
    previousCompletedBuild,
    savedSettingsSignature,
    settings,
  );
  const completedSettingsBuild = getStoredBuildForSignature(
    cachedBuild,
    previousCompletedBuild,
    completedSettingsSignature,
    settings,
  );
  const pendingCompletedBuild = getStoredBuildForSignature(
    cachedBuild,
    previousCompletedBuild,
    abandonedPendingSignature,
    settings,
  );

  if (abandonedPendingSignature) {
    status = "in-progress";
    analysisBadge = null;

    if (settingsSignatureMatches(settings, abandonedPendingSignature) && pendingCompletedBuild) {
      status = "captured";
      savedSettingsSignature = abandonedPendingSignature;
      analysisBadge = buildCompletedAnalysisBadge(pendingCompletedBuild.analysis);
      if (previousCompletedBuild?.signature === abandonedPendingSignature) {
        effectivePreviousCompletedBuild = null;
      }
    } else if (!savedCompletedBuild) {
      savedSettingsSignature = null;
    }

    if (completedSettingsSignature === abandonedPendingSignature) {
      completedSettingsSignature = pendingCompletedBuild?.signature || null;
    }
  } else if (!savedCompletedBuild && savedSettingsSignature) {
    // Stale geometry does not make the operator's saved settings unsaved.
    // Preserve that fact so listing presets cannot overwrite them on reload.
    const hasStoredSavedBuild = [cachedBuild, previousCompletedBuild]
      .some((build) => build?.signature === savedSettingsSignature);
    if (!hasStoredSavedBuild) {
      savedSettingsSignature = null;
    }
    if (status === "captured" || status === "exported") {
      status = "in-progress";
      analysisBadge = null;
    }
  } else if (savedCompletedBuild && settingsSignatureMatches(settings, savedSettingsSignature)) {
    if (status === "captured" || status === "exported" || analysisBadge?.state === "running") {
      analysisBadge = buildCompletedAnalysisBadge(savedCompletedBuild.analysis);
    }
  } else if (status === "not-started" && !savedSettingsSignature) {
    // A design nobody has saved yet is still untouched; keep it Not started
    // so the batch summary does not count it as In progress.
    analysisBadge = null;
  } else if (!settingsSignatureMatches(settings, savedSettingsSignature)) {
    status = "in-progress";
    analysisBadge = null;
  }

  if (!completedSettingsSignature && (status === "captured" || status === "exported")) {
    completedSettingsSignature = savedSettingsSignature || currentSignature;
  }

  if (
    completedSettingsSignature
    && !settingsSignatureMatches(settings, completedSettingsSignature)
    && status === "not-started"
  ) {
    completedSettingsSignature = null;
  }

  if (
    status === "in-progress"
    && completedSettingsSignature
    && settingsSignatureMatches(settings, completedSettingsSignature)
    && !completedSettingsBuild
  ) {
    completedSettingsSignature = null;
  }

  const normalizedOrder = {
    id: typeof order.id === "string" && order.id.trim() ? order.id : crypto.randomUUID(),
    revision: normalizeStoredRevision(order.revision),
    designId: typeof order.designId === "string" && order.designId.trim() ? order.designId.trim() : null,
    designRevision: normalizeStoredRevision(order.designRevision),
    updatedAt: normalizeStoredUpdatedAt(order.updatedAt),
    updatedBy: normalizeStoredAuditActor(order.updatedBy),
    text,
    status,
    settings,
    source: normalizeStoredSource(order.source),
    capturedLayout: null,
    cachedBuild: effectiveCachedBuild,
    previousCompletedBuild: effectivePreviousCompletedBuild,
    savedSettingsSignature,
    completedSettingsSignature,
    analysisBadge,
    saveErrorMessage: null,
    analysisState: "idle",
    pendingAnalysisSignature: null,
    pendingAnalysisRequestId: null,
  };

  normalizedOrder.publishedSnapshot = normalizeStoredPublishedSnapshot(order.publishedSnapshot);
  if (!normalizedOrder.publishedSnapshot && normalizedOrder.revision != null) {
    normalizedOrder.publishedSnapshot = {
      id: normalizedOrder.id,
      revision: normalizedOrder.revision,
      designId: normalizedOrder.designId,
      designRevision: normalizedOrder.designRevision,
      updatedAt: normalizedOrder.updatedAt,
      updatedBy: normalizedOrder.updatedBy ? structuredClone(normalizedOrder.updatedBy) : null,
      text: normalizedOrder.text,
      status: normalizedOrder.status,
      settings: normalizeSettings(normalizedOrder.settings),
      source: normalizedOrder.source ? { ...normalizedOrder.source } : null,
      cachedBuild: normalizedOrder.cachedBuild ? structuredClone(normalizedOrder.cachedBuild) : null,
      previousCompletedBuild: normalizedOrder.previousCompletedBuild ? structuredClone(normalizedOrder.previousCompletedBuild) : null,
      savedSettingsSignature: normalizedOrder.savedSettingsSignature,
      completedSettingsSignature: normalizedOrder.completedSettingsSignature,
      analysisBadge: normalizedOrder.analysisBadge ? structuredClone(normalizedOrder.analysisBadge) : null,
      pendingAnalysisSignature: normalizedOrder.pendingAnalysisSignature,
    };
  }

  return normalizedOrder;
}

function normalizeProductionBatchContext(batch) {
  if (!batch || typeof batch !== "object") {
    return null;
  }

  const id = typeof batch.id === "string" ? batch.id.trim() : "";
  const workspaceId = typeof batch.workspaceId === "string" ? batch.workspaceId.trim() : "";

  if (!id || !workspaceId) {
    return null;
  }

  return {
    ...structuredClone(batch),
    id,
    workspaceId,
  };
}

function setProductionBatchContext(batch) {
  if (batch?.id !== productionBatchContext?.id) checkedBatchItemIds.clear();
  productionBatchContext = normalizeProductionBatchContext(batch);
}

function buildSerializedBatchOrder(order, options = {}) {
  const { includePublishedSnapshot = false } = options;
  const serializedOrder = {
    id: order.id,
    revision: order.revision,
    designId: order.designId,
    designRevision: order.designRevision,
    updatedAt: order.updatedAt,
    updatedBy: order.updatedBy ? structuredClone(order.updatedBy) : null,
    text: order.text,
    status: order.status,
    settings: normalizeSettings(order.settings),
    source: order.source ? { ...order.source } : null,
    cachedBuild: order.cachedBuild ? structuredClone(order.cachedBuild) : null,
    previousCompletedBuild: order.previousCompletedBuild ? structuredClone(order.previousCompletedBuild) : null,
    savedSettingsSignature: order.savedSettingsSignature,
    completedSettingsSignature: order.completedSettingsSignature,
    analysisBadge: order.analysisBadge ? structuredClone(order.analysisBadge) : null,
    pendingAnalysisSignature: order.pendingAnalysisSignature,
  };

  if (includePublishedSnapshot) {
    serializedOrder.publishedSnapshot = order.publishedSnapshot
      ? structuredClone(order.publishedSnapshot)
      : null;
  }

  return serializedOrder;
}

function buildSerializedBatchOrders(options = {}) {
  return orders.map((order) => buildSerializedBatchOrder(order, options));
}

function buildPersistedBatchState() {
  return {
    orderSequence,
    batch: productionBatchContext ? structuredClone(productionBatchContext) : null,
    activeOrderItemId,
    orderItems: buildSerializedBatchOrders({ includePublishedSnapshot: true }),
  };
}

function isOrderAwaitingPublishedSave(order) {
  if (!order) {
    return false;
  }

  return Boolean(
    typeof order.pendingAnalysisSignature === "string"
    && order.pendingAnalysisSignature
    && order.pendingAnalysisSignature !== order.savedSettingsSignature,
  );
}

function buildSerializedDraftOrderForPendingAnalysis(order) {
  const draftOrder = buildSerializedBatchOrder(order);
  draftOrder.status = "in-progress";
  draftOrder.cachedBuild = null;
  draftOrder.previousCompletedBuild = null;
  draftOrder.savedSettingsSignature = null;
  draftOrder.completedSettingsSignature = null;
  draftOrder.analysisBadge = null;
  draftOrder.pendingAnalysisSignature = null;
  return draftOrder;
}

function shouldUsePublishedProductionBatchOrder(order) {
  if (!order?.publishedSnapshot) {
    return false;
  }

  return hasUnsavedPublishedSnapshotChanges(order) || isOrderAwaitingPublishedSave(order);
}

function buildProductionBatchSnapshot(options = {}) {
  const publishOrderIds = Array.isArray(options.publishOrderIds)
    ? new Set(options.publishOrderIds.filter((value) => typeof value === "string" && value))
    : null;

  return createProductionBatchSnapshot({
    batch: productionBatchContext ? structuredClone(productionBatchContext) : null,
    activeOrderItemId,
    orderItems: orders.map((order) => {
      if (publishOrderIds?.has(order.id)) {
        return buildSerializedBatchOrder(order);
      }

      if (shouldUsePublishedProductionBatchOrder(order)) {
        return structuredClone(order.publishedSnapshot);
      }

      if (isOrderAwaitingPublishedSave(order)) {
        return buildSerializedDraftOrderForPendingAnalysis(order);
      }

      return buildSerializedBatchOrder(order);
    }),
  });
}

function applyProductionBatchAuditToOrder(order, auditSource) {
  if (!order || !auditSource || typeof auditSource !== "object") {
    return;
  }

  order.revision = normalizeStoredRevision(auditSource.revision);
  if (Object.hasOwn(auditSource, "designId")) {
    order.designId = typeof auditSource.designId === "string" && auditSource.designId.trim()
      ? auditSource.designId.trim()
      : null;
  }
  if (Object.hasOwn(auditSource, "designRevision")) {
    order.designRevision = auditSource.designRevision == null
      ? null
      : normalizeStoredRevision(auditSource.designRevision);
  }
  order.updatedAt = normalizeStoredUpdatedAt(auditSource.updatedAt);
  order.updatedBy = normalizeStoredAuditActor(auditSource.updatedBy);
}

function mergeProductionBatchPublishedStateFromSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.orderItems)) {
    return;
  }

  for (const remoteOrder of snapshot.orderItems) {
    const localOrder = orders.find((order) => order.id === remoteOrder?.id);
    if (!localOrder) {
      continue;
    }

    localOrder.publishedSnapshot = normalizeStoredPublishedSnapshot(remoteOrder);
  }
}

function mergeProductionBatchAuditFromSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.orderItems)) {
    return;
  }

  for (const remoteOrder of snapshot.orderItems) {
    const localOrder = orders.find((order) => order.id === remoteOrder?.id);
    if (!localOrder) {
      continue;
    }

    applyProductionBatchAuditToOrder(localOrder, remoteOrder);
  }
}

function setProductionBatchSyncState(mode, detail = "") {
  productionBatchSyncState = mode;
  productionBatchSyncDetail = typeof detail === "string" ? detail.trim() : "";

  if (mode !== "enabled") {
    clearProductionBatchAutosaveTimeout();
    productionBatchAutosavePending = false;
  }
}

function enableProductionBatchSync(batch = productionBatchContext) {
  if (productionBatchSaveFailureBlocked) {
    return false;
  }

  if (batch) {
    setProductionBatchContext(batch);
  }

  if (hasProductionBatchSyncContext()) {
    setProductionBatchSyncState("enabled");
    return true;
  }

  setProductionBatchSyncState("disabled");
  return false;
}

function disableProductionBatchSync(detail = "Production batch sync is unavailable.") {
  setProductionBatchSyncState("disabled", detail);
}

function isProductionBatchSyncEnabled() {
  return !productionBatchSaveFailureBlocked
    && productionBatchSyncState === "enabled"
    && hasProductionBatchSyncContext();
}

function canAttemptProductionBatchSave() {
  return !productionBatchSaveFailureBlocked
    && hasProductionBatchSyncContext()
    && productionBatchSyncState === "enabled";
}

function hasProductionBatchSyncContext() {
  return Boolean(productionBatchContext?.id && productionBatchContext?.workspaceId);
}

function buildProductionBatchSaveKey(snapshot) {
  if (!snapshot) {
    return null;
  }

  try {
    return JSON.stringify(snapshot);
  } catch {
    return null;
  }
}

function hasPendingProductionBatchChanges() {
  if (!isProductionBatchSyncEnabled()) {
    return false;
  }

  const snapshotKey = buildProductionBatchSaveKey(buildProductionBatchSnapshot());
  return Boolean(snapshotKey && snapshotKey !== lastProductionBatchSaveKey);
}

function resolveProductionBatchSaveOrderIds(publishOrderIds) {
  if (Array.isArray(publishOrderIds)) {
    // New items stay in a scoped save: the server adds items it creates to the end of the batch.
    return publishOrderIds.filter((value) => typeof value === "string" && value);
  }

  return orders
    .filter((order) => {
      if (!order.publishedSnapshot) {
        return true;
      }

      if (hasUnsavedPublishedSnapshotChanges(order) || isOrderAwaitingPublishedSave(order)) {
        return false;
      }

      return order.status !== order.publishedSnapshot.status;
    })
    .map((order) => order.id);
}

function markSaveErrorForOrderIds(orderIds, message) {
  const orderIdSet = new Set((Array.isArray(orderIds) ? orderIds : []).filter((value) => typeof value === "string" && value));
  if (!orderIdSet.size) {
    return;
  }

  const saveErrorMessage = typeof message === "string" && message.trim()
    ? message.trim()
    : "Unable to save this design.";
  orders.forEach((order) => {
    if (orderIdSet.has(order.id)) {
      order.saveErrorMessage = saveErrorMessage;
    }
  });
  if (activeOrderItemId && orderIdSet.has(activeOrderItemId)) {
    updateConnectionStatus(
      "warning",
      "Save failed",
      saveErrorMessage,
      {
        state: "error",
        shortLabel: "!",
        fullLabel: `Save failed: ${saveErrorMessage}`,
      },
    );
  }
  scheduleRenderOrderList();
}

function clearSaveErrorsForOrderIds(orderIds) {
  const orderIdSet = new Set((Array.isArray(orderIds) ? orderIds : []).filter((value) => typeof value === "string" && value));
  if (!orderIdSet.size) {
    return;
  }

  orders.forEach((order) => {
    if (orderIdSet.has(order.id)) {
      order.saveErrorMessage = null;
    }
  });
}

function renderSizePresetList() {
  if (!sizePresetList) {
    return;
  }

  const draftDefinition = sizePresetEditorDraftActive
    ? [{
      id: "",
      label: formatBoundingSizePresetDisplayLabel({
        label: buildSizePresetEditorLabel(),
        name: sizePresetDisplayNameInput?.value,
      }) || "New guide draft",
      maxWidthIn: readPositiveNumberInput(sizePresetMaxWidthInput),
      maxHeightIn: readPositiveNumberInput(sizePresetMaxHeightInput),
      minWidthIn: readPositiveNumberInput(sizePresetMinWidthInput),
      minHeightIn: readPositiveNumberInput(sizePresetMinHeightInput),
      circleDiameterIn: readPositiveNumberInput(sizePresetCircleDiameterInput),
      isDraft: true,
    }]
    : [];
  const savedDefinitions = getBoundingSizePresetDefinitionsForEditor().map((definition) => {
    const preset = resolveBoundingSizePreset(definition.id);
    return {
      id: definition.id,
      label: preset.displayLabel,
      maxWidthIn: preset.maxWidthIn,
      maxHeightIn: preset.maxHeightIn,
      minWidthIn: preset.minWidthIn,
      minHeightIn: preset.minHeightIn,
      circleDiameterIn: preset.circleDiameterIn,
      isDraft: false,
    };
  });

  sizePresetList.replaceChildren(...[...draftDefinition, ...savedDefinitions].map((preset) => {
    const row = document.createElement("article");
    row.className = "size-preset-row";
    row.role = "button";
    row.tabIndex = 0;
    row.classList.toggle("is-selected", preset.isDraft || preset.id === selectedSizePresetId);
    row.addEventListener("click", () => {
      if (!preset.isDraft) {
        selectSizePresetForEditing(preset.id);
      }
    });
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      event.preventDefault();
      if (!preset.isDraft) {
        selectSizePresetForEditing(preset.id);
      }
    });

    const content = document.createElement("div");
    const name = document.createElement("p");
    name.className = "size-preset-name";
    name.textContent = preset.label;

    const max = document.createElement("p");
    max.className = "size-preset-meta";
    max.textContent = preset.maxWidthIn !== null && preset.maxHeightIn !== null
      ? `Max ${preset.maxWidthIn} x ${preset.maxHeightIn} in`
      : "Enter max dimensions";

    const min = document.createElement("p");
    min.className = "size-preset-meta";
    min.textContent = preset.minWidthIn !== null && preset.minHeightIn !== null
      ? `Min ${preset.minWidthIn} x ${preset.minHeightIn} in`
      : "Min optional";

    const circle = document.createElement("p");
    circle.className = "size-preset-meta";
    circle.textContent = preset.circleDiameterIn === null
      ? "No circle"
      : `Circle ${preset.circleDiameterIn} in`;

    content.append(name, max, min, circle);
    row.append(content);
    return row;
  }));
}

function renderSizeGuideAssignedPresets() {
  if (!sizeGuideAssignedPresetsList || !sizeGuideAssignedPresetsEmptyState) {
    return;
  }

  const assignedPresets = selectedSizePresetId
    ? getPresetOptions()
      .filter((preset) => {
        const sizePresetId = getPresetGlobalDefaults(preset.id).boundingSizePresetId || DEFAULT_BOUNDING_SIZE_PRESET_ID;
        return sizePresetId === selectedSizePresetId;
      })
    : [];

  sizeGuideAssignedPresetsEmptyState.hidden = assignedPresets.length > 0;
  sizeGuideAssignedPresetsList.replaceChildren(...assignedPresets.map((preset) => {
    const link = document.createElement("a");
    link.className = "compact-preset-usage-link";
    link.href = buildAppPath("presets", preset.id);
    link.textContent = preset.label;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      setActiveWorkspace("presets", { routeItemId: preset.id });
      selectPresetEditorRow(preset.id);
    });
    return link;
  }));
}

function setSizePresetEditorStatus(message, state = "pending") {
  if (!sizePresetEditorStatus) {
    return;
  }

  sizePresetEditorStatus.textContent = message;
  sizePresetEditorStatus.dataset.state = state;
}

function readPositiveNumberInput(input) {
  const value = input?.value;
  if (value === undefined || value === null || value === "") {
    return null;
  }

  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function formatSizePresetDimension(value) {
  return Number.isInteger(value) ? String(value) : String(value).replace(/0+$/, "").replace(/\.$/, "");
}

function buildSizePresetEditorLabel() {
  const maxWidthIn = readPositiveNumberInput(sizePresetMaxWidthInput);
  const maxHeightIn = readPositiveNumberInput(sizePresetMaxHeightInput);

  if (maxWidthIn === null && maxHeightIn === null) {
    return "";
  }

  const widthLabel = maxWidthIn === null ? "W" : formatSizePresetDimension(maxWidthIn);
  const heightLabel = maxHeightIn === null ? "H" : formatSizePresetDimension(maxHeightIn);

  return `${widthLabel} x ${heightLabel}`;
}

function syncSizePresetEditorNameFromMaxDimensions() {
  if (!sizePresetNameInput) {
    return;
  }

  sizePresetNameInput.value = buildSizePresetEditorLabel();
}

function readSizePresetEditorMinDimension(input, fallback) {
  return readPositiveNumberInput(input) ?? fallback;
}

function renderSizePresetEditorPreview() {
  if (!sizePresetPreview || !sizePresetPreviewEmptyState) {
    return;
  }

  syncSizePresetEditorNameFromMaxDimensions();

  const maxWidthIn = readPositiveNumberInput(sizePresetMaxWidthInput);
  const maxHeightIn = readPositiveNumberInput(sizePresetMaxHeightInput);
  const minWidthIn = readSizePresetEditorMinDimension(sizePresetMinWidthInput, maxWidthIn);
  const minHeightIn = readSizePresetEditorMinDimension(sizePresetMinHeightInput, maxHeightIn);
  const circleDiameterIn = readPositiveNumberInput(sizePresetCircleDiameterInput);
  const canRender = maxWidthIn !== null
    && maxHeightIn !== null
    && minWidthIn !== null
    && minHeightIn !== null
    && minWidthIn <= maxWidthIn
    && minHeightIn <= maxHeightIn;

  sizePresetPreview.replaceChildren();
  sizePresetPreviewEmptyState.hidden = canRender;

  if (!canRender) {
    sizePresetPreview.removeAttribute("viewBox");
    return;
  }

  const maxWidthMm = maxWidthIn * 25.4;
  const maxHeightMm = maxHeightIn * 25.4;
  const minWidthMm = minWidthIn * 25.4;
  const minHeightMm = minHeightIn * 25.4;
  const marginMm = 8;
  const labelRightMm = 10;
  const previewBoxX = marginMm;
  const previewBoxY = marginMm;
  const guideCenterX = previewBoxX + maxWidthMm / 2;
  const guideCenterY = previewBoxY + maxHeightMm / 2;
  const minBoxX = guideCenterX - minWidthMm / 2;
  const minBoxY = guideCenterY - minHeightMm / 2;
  const topLabel = makeSvgElement("text", {
    class: "preview-guide-label",
    x: guideCenterX,
    y: previewBoxY - 2.4,
    "text-anchor": "middle",
  });
  const sideLabel = makeSvgElement("text", {
    class: "preview-guide-label",
    x: previewBoxX + maxWidthMm + 4.5,
    y: guideCenterY,
    "text-anchor": "middle",
    transform: `rotate(90 ${previewBoxX + maxWidthMm + 4.5} ${guideCenterY})`,
  });

  topLabel.textContent = `${maxWidthIn}"`;
  sideLabel.textContent = `${maxHeightIn}"`;
  sizePresetPreview.setAttribute("viewBox", `0 0 ${maxWidthMm + marginMm * 2 + labelRightMm} ${maxHeightMm + marginMm * 2}`);

  const elements = [
    makeSvgElement("rect", {
      class: "preview-guide-box",
      x: previewBoxX,
      y: previewBoxY,
      width: maxWidthMm,
      height: maxHeightMm,
    }),
    makeSvgElement("rect", {
      class: "preview-guide-min-box",
      x: minBoxX,
      y: minBoxY,
      width: minWidthMm,
      height: minHeightMm,
    }),
    makeSvgElement("line", {
      class: "preview-guide-inner-line",
      x1: minBoxX,
      y1: previewBoxY,
      x2: minBoxX,
      y2: previewBoxY + maxHeightMm,
    }),
    makeSvgElement("line", {
      class: "preview-guide-inner-line",
      x1: minBoxX + minWidthMm,
      y1: previewBoxY,
      x2: minBoxX + minWidthMm,
      y2: previewBoxY + maxHeightMm,
    }),
    makeSvgElement("line", {
      class: "preview-guide-inner-line",
      x1: previewBoxX,
      y1: minBoxY,
      x2: previewBoxX + maxWidthMm,
      y2: minBoxY,
    }),
    makeSvgElement("line", {
      class: "preview-guide-inner-line",
      x1: previewBoxX,
      y1: minBoxY + minHeightMm,
      x2: previewBoxX + maxWidthMm,
      y2: minBoxY + minHeightMm,
    }),
  ];

  if (circleDiameterIn !== null) {
    elements.push(makeSvgElement("circle", {
      class: "preview-guide-box",
      cx: guideCenterX,
      cy: guideCenterY,
      r: (circleDiameterIn * 25.4) / 2,
    }));
  }

  sizePresetPreview.append(...elements, topLabel, sideLabel);
}

function clearSizePresetEditor() {
  selectedSizePresetId = null;
  sizePresetEditorDraftActive = false;
  if (sizePresetNameInput) {
    sizePresetNameInput.value = "";
  }
  if (sizePresetDisplayNameInput) {
    sizePresetDisplayNameInput.value = "";
  }
  if (sizePresetMaxWidthInput) {
    sizePresetMaxWidthInput.value = "";
  }
  if (sizePresetMaxHeightInput) {
    sizePresetMaxHeightInput.value = "";
  }
  if (sizePresetMinWidthInput) {
    sizePresetMinWidthInput.value = "";
  }
  if (sizePresetMinHeightInput) {
    sizePresetMinHeightInput.value = "";
  }
  if (sizePresetCircleDiameterInput) {
    sizePresetCircleDiameterInput.value = "";
  }
  if (deleteSizePresetButton) {
    deleteSizePresetButton.disabled = true;
  }
  setSizePresetEditorStatus("Create a size guide or select one below.", "pending");
  renderSizePresetEditorPreview();
  renderSizePresetList();
  renderSizeGuideAssignedPresets();
  setSizePresetEditorBaselineToCurrent();
}

function startNewSizePresetDraft() {
  clearSizePresetEditor();
  sizePresetEditorDraftActive = true;
  setSizePresetEditorStatus("Started a new size guide draft.", "pending");
  renderSizePresetList();
  setSizePresetEditorBaselineToCurrent();
}

function selectSizePresetForEditing(presetId, options = {}) {
  const { updateRoute = true, replaceRoute = false } = options;
  const definition = getBoundingSizePresetDefinitionsForEditor()
    .find((preset) => preset.id === presetId);

  if (!definition) {
    clearSizePresetEditor();
    return;
  }

  selectedSizePresetId = definition.id;
  sizePresetEditorDraftActive = false;
  if (sizePresetNameInput) {
    sizePresetNameInput.value = "";
  }
  if (sizePresetDisplayNameInput) {
    sizePresetDisplayNameInput.value = definition.name || "";
  }
  if (sizePresetMaxWidthInput) {
    sizePresetMaxWidthInput.value = String(definition.max.widthIn);
  }
  if (sizePresetMaxHeightInput) {
    sizePresetMaxHeightInput.value = String(definition.max.heightIn);
  }
  if (sizePresetMinWidthInput) {
    sizePresetMinWidthInput.value = String(definition.min.widthIn);
  }
  if (sizePresetMinHeightInput) {
    sizePresetMinHeightInput.value = String(definition.min.heightIn);
  }
  if (sizePresetCircleDiameterInput) {
    sizePresetCircleDiameterInput.value = Number.isFinite(definition.circleDiameterIn)
      ? String(definition.circleDiameterIn)
      : "";
  }
  if (deleteSizePresetButton) {
    deleteSizePresetButton.disabled = isBuiltInBoundingSizePresetId(definition.id);
  }
  setSizePresetEditorStatus(`Editing ${formatBoundingSizePresetDisplayLabel(definition)}.`, "pending");
  renderSizePresetEditorPreview();
  renderSizePresetList();
  renderSizeGuideAssignedPresets();
  setSizePresetEditorBaselineToCurrent();
  if (updateRoute) {
    writeAppRoute({
      replace: replaceRoute,
      workspace: "sizeGuides",
      itemId: selectedSizePresetId,
    });
  }
}

function selectFirstSizePresetIfNeeded(options = {}) {
  if (selectedSizePresetId && getBoundingSizePresetDefinitionsForEditor().some((preset) => preset.id === selectedSizePresetId)) {
    selectSizePresetForEditing(selectedSizePresetId, options);
    return;
  }

  const firstSizePresetId = getBoundingSizePresetDefinitionsForEditor()[0]?.id || "";
  if (firstSizePresetId) {
    selectSizePresetForEditing(firstSizePresetId, options);
    return;
  }

  renderSizePresetList();
}

function cancelSizePresetEditorChanges() {
  if (sizePresetEditorDraftActive) {
    const firstSizePresetId = getBoundingSizePresetDefinitionsForEditor()[0]?.id || "";
    sizePresetEditorDraftActive = false;

    if (firstSizePresetId) {
      selectSizePresetForEditing(firstSizePresetId);
    } else {
      clearSizePresetEditor();
    }

    setSizePresetEditorStatus("Canceled size guide draft.", "pending");
    return;
  }

  const currentDefinition = getBoundingSizePresetDefinitionsForEditor()
    .find((definition) => definition.id === selectedSizePresetId);

  if (currentDefinition) {
    selectSizePresetForEditing(currentDefinition.id);
    setSizePresetEditorStatus(`Canceled changes to ${formatBoundingSizePresetDisplayLabel(currentDefinition)}.`, "pending");
    return;
  }

  clearSizePresetEditor();
}

function generateSizePresetId() {
  const rawId = globalThis.crypto?.randomUUID?.().replace(/-/g, "")
    || `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  return `size-${rawId.slice(0, 12)}`;
}

function readSizePresetEditorDefinition() {
  const editingBuiltIn = selectedSizePresetId && isBuiltInBoundingSizePresetId(selectedSizePresetId);
  const label = buildSizePresetEditorLabel();

  return {
    id: editingBuiltIn ? generateSizePresetId() : (selectedSizePresetId || generateSizePresetId()),
    label,
    name: sizePresetDisplayNameInput?.value,
    max: {
      widthIn: sizePresetMaxWidthInput?.value,
      heightIn: sizePresetMaxHeightInput?.value,
    },
    min: {
      widthIn: sizePresetMinWidthInput?.value,
      heightIn: sizePresetMinHeightInput?.value,
    },
    circleDiameterIn: sizePresetCircleDiameterInput?.value,
  };
}

function buildSizePresetEditorDirtyKey() {
  syncSizePresetEditorNameFromMaxDimensions();

  try {
    const definition = normalizeBoundingSizePresetDefinition({
      id: "size-dirty-check",
      label: buildSizePresetEditorLabel(),
      name: sizePresetDisplayNameInput?.value,
      max: {
        widthIn: sizePresetMaxWidthInput?.value,
        heightIn: sizePresetMaxHeightInput?.value,
      },
      min: {
        widthIn: sizePresetMinWidthInput?.value,
        heightIn: sizePresetMinHeightInput?.value,
      },
      circleDiameterIn: sizePresetCircleDiameterInput?.value,
    });

    return JSON.stringify({
      label: definition.label,
      name: definition.name || "",
      max: definition.max,
      min: definition.min,
      circleDiameterIn: definition.circleDiameterIn ?? null,
    });
  } catch {
    return JSON.stringify({
      label: buildSizePresetEditorLabel(),
      name: sizePresetDisplayNameInput?.value || "",
      maxWidthIn: sizePresetMaxWidthInput?.value || "",
      maxHeightIn: sizePresetMaxHeightInput?.value || "",
      minWidthIn: sizePresetMinWidthInput?.value || "",
      minHeightIn: sizePresetMinHeightInput?.value || "",
      circleDiameterIn: sizePresetCircleDiameterInput?.value || "",
    });
  }
}

function setSizePresetEditorBaselineToCurrent() {
  sizePresetEditorBaselineKey = buildSizePresetEditorDirtyKey();
  updateSizePresetSaveButtonState();
}

function updateSizePresetSaveButtonState() {
  if (!saveSizePresetButton && !cancelSizePresetButton) {
    return;
  }

  const isDirty = buildSizePresetEditorDirtyKey() !== sizePresetEditorBaselineKey;
  if (saveSizePresetButton) {
    saveSizePresetButton.disabled = !isDirty;
  }
  if (cancelSizePresetButton) {
    cancelSizePresetButton.disabled = !sizePresetEditorDraftActive && !isDirty;
  }
}

function refreshBoundingSizePresetUi(preferredSizePresetId = null) {
  renderBoundingSizePresetOptions(boundingSizePresetInput);
  renderBoundingSizePresetOptions(presetBoundingSizePresetInput);

  if (preferredSizePresetId && isValidBoundingSizePresetId(preferredSizePresetId)) {
    if (boundingSizePresetInput) {
      boundingSizePresetInput.value = preferredSizePresetId;
    }
    if (presetBoundingSizePresetInput) {
      presetBoundingSizePresetInput.value = preferredSizePresetId;
    }
  }

  renderSizePresetList();
  renderSizeGuideAssignedPresets();
  render();
}

function invalidateOrdersUsingSizePreset(sizePresetId) {
  const normalizedSizePresetId = typeof sizePresetId === "string" ? sizePresetId.trim() : "";
  if (!normalizedSizePresetId) {
    return [];
  }

  const affectedOrderIds = [];
  orders.forEach((order) => {
    if (order?.settings?.boundingSizePresetId !== normalizedSizePresetId) {
      return;
    }

    order.settings = normalizeSettings(order.settings);
    order.cachedBuild = null;
    order.previousCompletedBuild = null;
    order.capturedLayout = null;
    order.savedSettingsSignature = null;
    order.completedSettingsSignature = null;
    order.analysisBadge = null;
    order.pendingAnalysisSignature = null;
    order.pendingAnalysisRequestId = null;
    order.saveErrorMessage = null;
    if (order.status === "captured" || order.status === "exported") {
      order.status = "in-progress";
    }
    affectedOrderIds.push(order.id);
  });

  if (affectedOrderIds.includes(activeOrderItemId)) {
    applySettings(getActiveOrder()?.settings || getCurrentSettings());
    render();
  }
  scheduleRenderOrderList();
  return affectedOrderIds;
}

async function saveSizePresetFromEditor() {
  if (saveSizePresetButton) {
    saveSizePresetButton.disabled = true;
  }

  try {
    const definition = readSizePresetEditorDefinition();
    const previousId = selectedSizePresetId && !isBuiltInBoundingSizePresetId(selectedSizePresetId)
      ? selectedSizePresetId
      : null;
    const previousFingerprint = previousId ? buildBoundingSizePresetFingerprint(previousId) : null;
    const result = saveBoundingSizePresetDefinitionLocally({ preset: definition, previousId });
    selectedSizePresetId = result.preset.id;
    refreshBoundingSizePresetUi(result.preset.id);
    selectSizePresetForEditing(result.preset.id);

    try {
      await savePresetSnapshot(result.snapshot);
      // Renaming a guide does not change geometry, so only invalidate designs when dimensions changed.
      const geometryChanged = previousFingerprint !== buildBoundingSizePresetFingerprint(result.preset.id);
      const affectedOrderIds = geometryChanged
        ? invalidateOrdersUsingSizePreset(previousId || result.preset.id)
        : [];
      if (affectedOrderIds.length) {
        triggerProductionBatchAutosave({ publishOrderIds: affectedOrderIds });
      }
      setSizePresetEditorStatus(`Saved ${formatBoundingSizePresetDisplayLabel(result.preset)}.`, "success");
    } catch (error) {
      setSizePresetEditorStatus(
        error instanceof Error
          ? `Supabase save failed: ${error.message}`
          : "Supabase save failed.",
        "warning",
      );
    }
  } catch (error) {
    setSizePresetEditorStatus(error instanceof Error ? error.message : "Unable to save size guide.", "error");
    updateSizePresetSaveButtonState();
  }
}

async function deleteSelectedSizePreset() {
  if (!selectedSizePresetId) {
    setSizePresetEditorStatus("Select a custom size guide before deleting.", "error");
    return;
  }

  try {
    const designUsageCount = orders.filter((order) => (
      order?.settings?.boundingSizePresetId === selectedSizePresetId
      || order?.publishedSnapshot?.settings?.boundingSizePresetId === selectedSizePresetId
    )).length;
    if (designUsageCount > 0) {
      throw new Error(`Size guide is used by ${designUsageCount} design${designUsageCount === 1 ? "" : "s"} and cannot be deleted.`);
    }

    const deletedDefinition = getBoundingSizePresetDefinitionsForEditor()
      .find((definition) => definition.id === selectedSizePresetId);
    const { deletedPresetId } = deleteBoundingSizePresetDefinitionLocally(selectedSizePresetId);
    clearSizePresetEditor();
    refreshBoundingSizePresetUi(DEFAULT_BOUNDING_SIZE_PRESET_ID);

    try {
      await runProductionBatchRequestWithSessionRefresh((accessToken) => deleteSizeGuide(deletedPresetId, { accessToken }));
      setSizePresetEditorStatus(`Deleted ${deletedDefinition ? formatBoundingSizePresetDisplayLabel(deletedDefinition) : "size guide"}.`, "success");
    } catch (error) {
      saveBoundingSizePresetDefinitionLocally({ preset: deletedDefinition });
      refreshBoundingSizePresetUi();
      selectSizePresetForEditing(deletedPresetId);
      setSizePresetEditorStatus(
        `Size guide was not deleted: ${error instanceof Error ? error.message : "Unknown error."}`,
        "error",
      );
    }
  } catch (error) {
    setSizePresetEditorStatus(error instanceof Error ? error.message : "Unable to delete size guide.", "error");
  }
}

function canSaveThroughProductionBatchConflict(publishOrderIds) {
  if (!productionBatchConflictState?.orderId) {
    return true;
  }

  return Array.isArray(publishOrderIds)
    && resolveProductionBatchSaveOrderIds(publishOrderIds).includes(productionBatchConflictState.orderId);
}

function clearProductionBatchAutosaveTimeout() {
  if (productionBatchAutosaveTimeoutId != null) {
    window.clearTimeout(productionBatchAutosaveTimeoutId);
    productionBatchAutosaveTimeoutId = null;
  }
}

async function waitForProductionBatchAutosaveIdle() {
  while (productionBatchAutosaveInFlight) {
    await new Promise((resolve) => window.setTimeout(resolve, 25));
  }
}

async function flushProductionBatchAutosave(options = {}) {
  const { force = false, keepalive = false } = options;
  const allowConcurrentKeepalive = force && keepalive;
  clearProductionBatchAutosaveTimeout();

  if (
    ((!productionBatchAutosavePending && !force) || (productionBatchAutosaveInFlight && !allowConcurrentKeepalive) || suppressProductionBatchAutosave || !isProductionBatchSyncEnabled())
  ) {
    if (!productionBatchAutosaveInFlight) {
      productionBatchAutosavePending = false;
    }
    return;
  }

  productionBatchAutosavePending = false;
  const autosaveWasAlreadyInFlight = productionBatchAutosaveInFlight;
  if (!autosaveWasAlreadyInFlight) {
    productionBatchAutosaveInFlight = true;
  }

  try {
    await saveBatchSnapshotToRemote({
      persistActiveDraft: false,
      successMessage: false,
      keepalive,
      degradeOnFailure: !keepalive,
    });
  } finally {
    if (!autosaveWasAlreadyInFlight) {
      productionBatchAutosaveInFlight = false;
    }
    if (productionBatchAutosavePending && !autosaveWasAlreadyInFlight) {
      triggerProductionBatchAutosave();
    }
  }
}

function triggerProductionBatchAutosave(options = {}) {
  const { immediate = false } = options;

  if (suppressProductionBatchAutosave || !isProductionBatchSyncEnabled()) {
    return;
  }

  productionBatchAutosavePending = true;

  if (productionBatchAutosaveInFlight) {
    return;
  }

  clearProductionBatchAutosaveTimeout();

  if (immediate) {
    void flushProductionBatchAutosave();
    return;
  }

  productionBatchAutosaveTimeoutId = window.setTimeout(() => {
    productionBatchAutosaveTimeoutId = null;
    void flushProductionBatchAutosave();
  }, 150);
}

function updateBatchSyncStatus(kind, options = {}) {
  if (!batchSyncStatus || !batchSyncStatusLabel || !batchSyncStatusDetail) {
    return;
  }

  const status = buildBatchSyncStatus(kind, options);
  if (!status) {
    batchSyncStatus.hidden = true;
    batchSyncStatusLabel.textContent = "";
    batchSyncStatusDetail.textContent = "";
    batchSyncStatus.classList.remove("status-ok", "status-warning", "status-pending");
    return;
  }

  batchSyncStatus.hidden = false;
  batchSyncStatus.classList.remove("status-ok", "status-warning", "status-pending");
  batchSyncStatus.classList.add(`status-${status.tone}`);
  batchSyncStatusLabel.textContent = status.label;
  batchSyncStatusDetail.textContent = status.detail;
}

function renderProductionBatchToast(activeOrder = getActiveOrder()) {
  const isOrderRelevant = isProductionBatchBannerRelevantToOrder(activeOrder);
  const auditSource = isOrderRelevant && productionBatchConflictState?.auditSource
    ? productionBatchConflictState.auditSource
    : getProductionBatchAuditSource(activeOrder);
  const auditText = buildLastUpdatedText(auditSource);
  let tone = "error";
  let label = "";
  let detail = "";
  let actionLabel = "";
  let actionHandler = null;
  let includeAuditText = Boolean(auditText);

  if (productionBatchConflictState && isOrderRelevant) {
    label = "A newer version of this design has been saved";
    actionLabel = "Load Latest Design";
    actionHandler = reloadProductionBatchFromToast;
    includeAuditText = false;
  } else if (productionBatchSyncState === "disabled" && productionBatchSyncDetail) {
    label = "Supabase sync unavailable";
    detail = productionBatchSyncDetail;
  } else {
    clearProductionBatchToast();
    return;
  }

  const message = `${label}. ${[detail, includeAuditText ? auditText : ""].filter(Boolean).join(" ")}`.trim();
  updateWorkflowAlert(message, tone, {
    actionLabel,
    onAction: actionHandler,
    autoHideMs: 0,
    source: "production-batch",
  });
}

function clearProductionBatchToast() {
  if (workflowAlert?.dataset.source === "production-batch") {
    updateWorkflowAlert("", "pending", { autoHideMs: 0 });
  }
}

function applyPersistedBatchState(parsed, options = {}) {
  if (!parsed || !Array.isArray(parsed.orderItems)) {
    return false;
  }

  const preferredActiveOrderItemId = typeof options?.preferredActiveOrderItemId === "string"
    ? options.preferredActiveOrderItemId
    : null;
  setProductionBatchContext(parsed.batch || productionBatchContext || batchSessionContext?.batch || null);
  workspaceFontAliases = Array.isArray(parsed.fontAliases) ? parsed.fontAliases : [];
  const restoredOrders = parsed.orderItems
    .map((order, index) => hydrateStoredOrder(order, index))
    .filter(Boolean);

  orders.splice(0, orders.length, ...restoredOrders);
  orderSequence = Math.max(
    Number.isInteger(parsed.orderSequence) ? parsed.orderSequence : 1,
    restoredOrders.length + 1,
  );
  activeOrderItemId = (preferredActiveOrderItemId && restoredOrders.some((order) => order.id === preferredActiveOrderItemId))
    ? preferredActiveOrderItemId
    : restoredOrders.some((order) => order.id === parsed.activeOrderItemId)
      ? parsed.activeOrderItemId
      : restoredOrders[0]?.id || null;
  restoredOrders.forEach((order) => {
    syncOrderPresetFromListing(order, {
      force: typeof order.savedSettingsSignature !== "string",
    });
  });
  const activeOrder = getActiveOrder();
  if (activeOrder) {
    applySettings(activeOrder.settings);
  }
  return restoredOrders.length > 0;
}

function persistBatchState(options = {}) {
  const { skipRemoteSave = false } = options;

  if (!orders.length && !suppressBatchSyncLocalNotice) {
    updateBatchSyncStatus("empty");
  }

  if (!skipRemoteSave) {
    triggerProductionBatchAutosave();
  }
}

function schedulePersistBatchState(options = {}) {
  if (batchPersistenceTimeoutId != null) {
    window.clearTimeout(batchPersistenceTimeoutId);
  }

  batchPersistenceTimeoutId = window.setTimeout(() => {
    batchPersistenceTimeoutId = null;
    persistBatchState(options);
  }, 150);
}

function flushPersistBatchState(options = {}) {
  const { keepalive = false } = options;

  if (batchPersistenceTimeoutId != null) {
    window.clearTimeout(batchPersistenceTimeoutId);
    batchPersistenceTimeoutId = null;
  }

  persistBatchState({ skipRemoteSave: true });
  if (keepalive && hasPendingProductionBatchChanges()) {
    void flushProductionBatchAutosave({ force: true, keepalive: true });
    return;
  }

  triggerProductionBatchAutosave({ immediate: true });
}

function flushLocalBatchPersistence() {
  if (batchPersistenceTimeoutId != null) {
    window.clearTimeout(batchPersistenceTimeoutId);
    batchPersistenceTimeoutId = null;
  }

  persistBatchState({ skipRemoteSave: true });
}

function clearProductionBatchConflict() {
  productionBatchConflictState = null;
  suppressBatchSyncLocalNotice = true;
  persistBatchState({ skipRemoteSave: true });
  suppressBatchSyncLocalNotice = false;
}

function reloadProductionBatchFromToast() {
  if (productionBatchConflictState) {
    clearProductionBatchConflict();
  }

  saveActiveOrderDraft();
  clearProductionBatchAutosaveTimeout();
  productionBatchAutosavePending = false;
  flushLocalBatchPersistence();
  window.location.reload();
}

function closeProductionBatchSaveFailureDialog() {
  if (productionBatchSaveFailureDialog instanceof HTMLDialogElement && productionBatchSaveFailureDialog.open) {
    productionBatchSaveFailureDialog.close();
  }
}

function showProductionBatchSaveFailureDialog() {
  if (!(productionBatchSaveFailureDialog instanceof HTMLDialogElement) || productionBatchSaveFailureDialog.open) {
    return;
  }

  productionBatchSaveFailureDialog.showModal();
  reloadProductionBatchAfterSaveFailureButton?.focus();
}

function isTransientProductionBatchSaveError(error) {
  if (error instanceof ProductionBatchConflictError || isProductionBatchAuthenticationError(error)) {
    return false;
  }

  const status = Number(error?.status ?? error?.statusCode);
  if (Number.isFinite(status)) {
    return status >= 500 && status <= 599;
  }

  const name = typeof error?.name === "string" ? error.name : "";
  const message = typeof error?.message === "string" ? error.message : "";
  return error instanceof TypeError
    || name === "AbortError"
    || name === "TimeoutError"
    || /network|fetch|timeout|connection/i.test(message);
}

function buildProductionBatchSaveErrorDetails(error, {
  attempt,
  keepalive = false,
  phase,
  publishOrderIds,
  retryable,
} = {}) {
  return {
    event: "production_batch_save_failure",
    phase,
    attempt,
    retryable,
    keepalive,
    online: navigator.onLine,
    status: Number.isFinite(Number(error?.status ?? error?.statusCode))
      ? Number(error?.status ?? error?.statusCode)
      : null,
    errorName: typeof error?.name === "string" ? error.name : "Error",
    message: typeof error?.message === "string" ? error.message : "Unable to save the production batch.",
    batchId: productionBatchContext?.id || null,
    orderItemIds: Array.isArray(publishOrderIds)
      ? publishOrderIds.filter((value) => typeof value === "string" && value)
      : resolveProductionBatchSaveOrderIds(publishOrderIds) || [],
  };
}

function logProductionBatchSaveFailure(label, error, details) {
  const serializedDetails = JSON.stringify(buildProductionBatchSaveErrorDetails(error, details));
  if (label === "Production batch save attempt failed") {
    console.warn(label, serializedDetails);
    return;
  }
  console.error(label, serializedDetails);
}

function waitForProductionBatchSaveRetry() {
  return new Promise((resolve) => window.setTimeout(resolve, 250));
}

function scheduleRenderOrderList() {
  if (orderListRenderFrameId != null) {
    return;
  }

  orderListRenderFrameId = window.requestAnimationFrame(() => {
    orderListRenderFrameId = null;
    renderOrderList();
  });
}

function scheduleDeferredPreviewRender() {
  const renderToken = ++deferredPreviewRenderToken;
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      if (renderToken !== deferredPreviewRenderToken) {
        return;
      }

      render();
    });
  });
}

async function retryRevisionOnlyProductionBatchConflict({
  accessToken,
  attemptedSnapshot = null,
  conflictDetails = null,
  conflictingOrder,
  options,
} = {}) {
  if (!conflictingOrder?.publishedSnapshot || !productionBatchContext?.id || !accessToken) {
    return false;
  }

  let latestSnapshot = null;
  try {
    latestSnapshot = await runProductionBatchRequestWithSessionRefresh(
      (requestToken) => fetchProductionBatchSnapshot(productionBatchContext.id, requestToken),
      accessToken,
    );
  } catch {
    return false;
  }

  const latestOrder = Array.isArray(latestSnapshot?.orderItems)
    ? latestSnapshot.orderItems.find((order) => order?.id === conflictingOrder.id)
    : null;
  const latestPublishedOrder = normalizeStoredPublishedSnapshot(latestOrder);
  const expectedRevision = normalizeStoredRevision(conflictDetails?.revision);
  if (expectedRevision != null && latestPublishedOrder?.revision !== expectedRevision) {
    return false;
  }

  const attemptedOrder = Array.isArray(attemptedSnapshot?.orderItems)
    ? attemptedSnapshot.orderItems.find((order) => order?.id === conflictingOrder.id)
    : null;
  if (isAttemptedProductionBatchOrderAcknowledged({
    attemptedOrder,
    remoteOrder: latestPublishedOrder,
  })) {
    return {
      acknowledgedSnapshot: latestSnapshot,
    };
  }

  if (!isRevisionOnlyProductionBatchConflict({
    localPublishedOrder: conflictingOrder.publishedSnapshot,
    remoteOrder: latestPublishedOrder,
  })) {
    return false;
  }

  conflictingOrder.publishedSnapshot = latestPublishedOrder;
  applyProductionBatchAuditToOrder(conflictingOrder, latestOrder);
  if (latestSnapshot?.batch) {
    enableProductionBatchSync(latestSnapshot.batch);
  }
  mergeProductionBatchAuditFromSnapshot(latestSnapshot);

  // Already inside the save queue: calling the queued entry point here would wait on itself.
  const saved = await saveBatchSnapshotToRemoteNow({
    ...options,
    recoverRevisionOnlyConflict: false,
  });
  return { handled: true, saved };
}

function mergeScopedProductionBatchSaveResponse(savedSnapshot, localSnapshot) {
  if (!savedSnapshot || !Array.isArray(savedSnapshot.orderItems)) return savedSnapshot || localSnapshot;
  if (!localSnapshot || !Array.isArray(localSnapshot.orderItems)) return savedSnapshot;
  const savedById = new Map(savedSnapshot.orderItems.map((order) => [order?.id, order]));
  if (localSnapshot.orderItems.every((order) => savedById.has(order?.id))) return savedSnapshot;
  return {
    ...savedSnapshot,
    orderItems: localSnapshot.orderItems.map((order) => savedById.get(order?.id) || order),
  };
}

function applySuccessfulProductionBatchSave({
  changedOrderItemIds,
  fallbackSnapshot,
  publishOrderIds,
  savedSnapshot,
  successAlertAutoHideMs,
  successMessage,
}) {
  // A scoped save answers with only the items it saved: lay them over the local snapshot so batch-wide
  // state (save key, counts) still covers every item and carries the revisions the server returned.
  const authoritativeSnapshot = Array.isArray(changedOrderItemIds)
    ? mergeScopedProductionBatchSaveResponse(savedSnapshot, fallbackSnapshot)
    : savedSnapshot || fallbackSnapshot;
  const savedOrdersSnapshot = savedSnapshot || fallbackSnapshot;
  const displayOrderIds = Array.isArray(publishOrderIds) && publishOrderIds.length
    ? publishOrderIds
    : changedOrderItemIds;
  clearSaveErrorsForOrderIds(displayOrderIds);
  if (authoritativeSnapshot?.batch) {
    enableProductionBatchSync(authoritativeSnapshot.batch);
  }
  mergeProductionBatchPublishedStateFromSnapshot(savedOrdersSnapshot);
  mergeProductionBatchAuditFromSnapshot(savedSnapshot);
  for (const remoteOrder of savedSnapshot?.orderItems || []) {
    const localOrder = orders.find(order => order.id === remoteOrder.id);
    if (localOrder && (!Array.isArray(changedOrderItemIds) || changedOrderItemIds.includes(localOrder.id))) {
      const colorName = remoteOrder.source?.colorName?.trim() || "";
      if ((localOrder.source?.colorName?.trim() || "") !== colorName) {
        localOrder.source = { ...localOrder.source, colorName };
      }
      const textColorName = remoteOrder.source?.textColorName?.trim() || "";
      if ((localOrder.source?.textColorName?.trim() || "") !== textColorName) {
        localOrder.source = { ...localOrder.source, textColorName };
      }
    }
  }
  syncOrderMetadataControls(getActiveOrder());
  renderImportedColor(getActiveOrder());
  invalidateDatabaseOrders();
  if (activeWorkspace === "databaseOrders") {
    void loadDatabaseOrders({ force: true });
  }
  lastProductionBatchSaveKey = buildProductionBatchSaveKey(authoritativeSnapshot);
  suppressBatchSyncLocalNotice = true;
  suppressProductionBatchAutosave = true;
  persistBatchState({ skipRemoteSave: true });
  suppressProductionBatchAutosave = false;
  suppressBatchSyncLocalNotice = false;

  if (isBatchSnapshotEmpty(authoritativeSnapshot)) {
    updateBatchSyncStatus("empty");
    return true;
  }

  if (typeof successMessage === "string" && successMessage.trim()) {
    updateWorkflowAlert(successMessage.trim(), "success", {
      autoHideMs: successAlertAutoHideMs,
    });
  }
  updateBatchSyncStatus("saved-remote", { count: authoritativeSnapshot.orderItems.length });
  return true;
}

// Saves run one at a time. Each save sends the revisions the previous save returned, so a save that
// started while another was still in flight would carry stale revisions and be rejected as a conflict.
// Keepalive saves fire during page unload and cannot wait.
let productionBatchSaveQueue = Promise.resolve();

function saveBatchSnapshotToRemote(options = {}) {
  if (options.keepalive) {
    return saveBatchSnapshotToRemoteNow(options);
  }
  const run = productionBatchSaveQueue.then(() => saveBatchSnapshotToRemoteNow(options));
  productionBatchSaveQueue = run.catch(() => {});
  return run;
}

async function saveBatchSnapshotToRemoteNow(options = {}) {
  const {
    persistActiveDraft = true,
    publishOrderIds = undefined,
    successMessage = null,
    successAlertAutoHideMs = undefined,
    keepalive = false,
    degradeOnFailure = true,
    recoverRevisionOnlyConflict = true,
    colorUpdates = [],
    textColorUpdates = [],
  } = options;
  let snapshot = null;
  let accessToken = null;
  let transientSaveRetryAttempted = false;

  if (persistActiveDraft) {
    saveActiveOrderDraft();
  }

  if (!canSaveThroughProductionBatchConflict(publishOrderIds)) {
    renderProductionBatchToast();
    return false;
  }

  try {
    snapshot = buildProductionBatchSnapshot({ publishOrderIds });
    const snapshotKey = buildProductionBatchSaveKey(snapshot);
    const changedOrderItemIds = resolveProductionBatchSaveOrderIds(publishOrderIds);

    if (!canAttemptProductionBatchSave() || !snapshot.batch?.id || !snapshot.batch?.workspaceId) {
      return false;
    }

    if (!colorUpdates.length && !textColorUpdates.length && snapshotKey && snapshotKey === lastProductionBatchSaveKey) {
      return true;
    }

    accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
    if (!accessToken) {
      throw new Error("Authentication required.");
    }
    productionBatchAccessToken = accessToken;

    // Send only what the server needs; the full batch with stored builds can exceed the host's request size limit.
    const requestSnapshot = buildProductionBatchSaveRequestSnapshot(snapshot, {
      changedOrderItemIds,
      publishedOrdersById: new Map(orders.filter((order) => order.publishedSnapshot).map((order) => [order.id, order.publishedSnapshot])),
    });

    let savedSnapshot = null;
    try {
      savedSnapshot = await runProductionBatchRequestWithSessionRefresh(
        (requestToken) => saveProductionBatchSnapshot(requestSnapshot, { keepalive, accessToken: requestToken, changedOrderItemIds, colorUpdates, textColorUpdates }),
        accessToken,
      );
    } catch (error) {
      if (!keepalive && isTransientProductionBatchSaveError(error)) {
        transientSaveRetryAttempted = true;
        logProductionBatchSaveFailure("Production batch save attempt failed", error, {
          attempt: 1,
          keepalive,
          phase: "initial",
          publishOrderIds,
          retryable: true,
        });
        await waitForProductionBatchSaveRetry();
        if (productionBatchSaveFailureBlocked) {
          return false;
        }
        savedSnapshot = await runProductionBatchRequestWithSessionRefresh(
          (requestToken) => saveProductionBatchSnapshot(requestSnapshot, { keepalive, accessToken: requestToken, changedOrderItemIds, colorUpdates, textColorUpdates }),
          productionBatchAccessToken || accessToken,
        );
      } else {
        throw error;
      }
    }
    if (productionBatchConflictState) {
      renderProductionBatchToast();
      return false;
    }
    return applySuccessfulProductionBatchSave({
      changedOrderItemIds,
      fallbackSnapshot: snapshot,
      publishOrderIds,
      savedSnapshot,
      successAlertAutoHideMs,
      successMessage,
    });
  } catch (error) {
    suppressProductionBatchAutosave = false;
    suppressBatchSyncLocalNotice = false;
    const isConflictError = error instanceof ProductionBatchConflictError;
    if (isConflictError) {
      const conflictDetailOrderId = typeof error.details?.orderItemId === "string" && error.details.orderItemId
        ? error.details.orderItemId
        : typeof error.details?.orderId === "string" && error.details.orderId
          ? error.details.orderId
          : "";
      const fallbackConflictOrderIds = resolveProductionBatchSaveOrderIds(publishOrderIds) || [];
      const fallbackConflictOrderId = fallbackConflictOrderIds[0] || "";
      const conflictingOrder = orders.find((order) => order.id === conflictDetailOrderId)
        || orders.find((order) => order.id === fallbackConflictOrderId)
        || getActiveOrder();
      const conflictingOrderId = conflictDetailOrderId || conflictingOrder?.id || "";
      if (recoverRevisionOnlyConflict && conflictingOrder) {
        const recovery = await retryRevisionOnlyProductionBatchConflict({
          accessToken: productionBatchAccessToken || accessToken,
          attemptedSnapshot: snapshot,
          conflictDetails: error.details,
          conflictingOrder,
          options,
        });
        if (recovery?.acknowledgedSnapshot) {
          return applySuccessfulProductionBatchSave({
            changedOrderItemIds: resolveProductionBatchSaveOrderIds(publishOrderIds),
            fallbackSnapshot: snapshot,
            publishOrderIds,
            savedSnapshot: recovery.acknowledgedSnapshot,
            successAlertAutoHideMs,
            successMessage,
          });
        }
        if (recovery?.handled) {
          return recovery.saved;
        }
      }
      if (conflictingOrder) {
        applyProductionBatchAuditToOrder(conflictingOrder, error.details);
      }
      productionBatchConflictState = {
        orderId: conflictingOrderId,
        detail: "",
        auditSource: error.details && typeof error.details === "object" ? structuredClone(error.details) : null,
      };
      persistBatchState({ skipRemoteSave: true });
      markSaveErrorForOrderIds([conflictingOrderId].filter(Boolean), "Production batch save conflict. Load the latest design before saving again.");
      renderProductionBatchToast();
      return false;
    }

    if (isProductionBatchAuthenticationError(error)) {
      const detail = "Production batch session expired. Sign in again to continue saving this batch.";
      handleProductionBatchAuthenticationRequired(detail);
      persistBatchState({ skipRemoteSave: true });
      markSaveErrorForOrderIds(resolveProductionBatchSaveOrderIds(publishOrderIds), detail);
      updateWorkflowAlert(detail, "pending");
      return false;
    }

    logProductionBatchSaveFailure("Production batch save failed after recovery", error, {
      attempt: transientSaveRetryAttempted ? 2 : 1,
      keepalive,
      phase: "terminal",
      publishOrderIds,
      retryable: transientSaveRetryAttempted,
    });

    if (keepalive) {
      return false;
    }

    if (degradeOnFailure && !isConflictError) {
      disableProductionBatchSync(
        error instanceof Error && error.message
          ? `Production batch sync is unavailable. ${error.message}`
          : "Production batch sync is unavailable.",
      );
      persistBatchState({ skipRemoteSave: true });
    }
    productionBatchConflictState = null;
    markSaveErrorForOrderIds(
      Array.isArray(publishOrderIds)
        ? publishOrderIds
        : resolveProductionBatchSaveOrderIds(publishOrderIds),
      error instanceof Error ? error.message : "Unable to save the production batch.",
    );
    renderProductionBatchToast();
    updateWorkflowAlert(
      error instanceof Error ? error.message : "Unable to save the production batch.",
      "error",
    );
    productionBatchSaveFailureBlocked = true;
    showProductionBatchSaveFailureDialog();
    render();
    return false;
  }
}

async function restoreInitialBatchState(accessToken) {
  let batchSession = null;
  let remoteSnapshot = null;
  let sharedSyncUnavailable = false;
  productionBatchConflictState = null;

  try {
    batchSession = await runProductionBatchRequestWithSessionRefresh(
      (requestToken) => fetchBatchSession(requestToken),
      accessToken,
    );
    batchSessionContext = batchSession;
    if (batchSession?.batch) {
      enableProductionBatchSync(batchSession.batch);
    } else {
      setProductionBatchContext(null);
      setProductionBatchSyncState("disabled");
    }
  } catch (error) {
    if (isProductionBatchAuthenticationError(error)) {
      batchSessionContext = null;
      setProductionBatchContext(null);
      handleProductionBatchAuthenticationRequired("Production batch session expired. Sign in again to reopen the production batch.");
      return {
        source: null,
        count: 0,
      };
    }

    batchSessionContext = null;
    setProductionBatchContext(null);
    disableProductionBatchSync(
      error instanceof Error && error.message
        ? `Production batch sync is unavailable. ${error.message}`
        : "Production batch sync is unavailable.",
    );
    sharedSyncUnavailable = true;
  }

  if (batchSession?.batch?.id) {
    try {
      remoteSnapshot = await runProductionBatchRequestWithSessionRefresh(
        (requestToken) => fetchProductionBatchSnapshot(batchSession.batch.id, requestToken),
        productionBatchAccessToken,
      );
    } catch (error) {
      if (isProductionBatchAuthenticationError(error)) {
        handleProductionBatchAuthenticationRequired("Production batch session expired. Sign in again to reopen the production batch.");
        return {
          source: null,
          count: 0,
        };
      }

      disableProductionBatchSync(
        error instanceof Error && error.message
          ? `Production batch sync is unavailable. ${error.message}`
          : "Production batch sync is unavailable.",
      );
      sharedSyncUnavailable = true;
    }
  }

  const startupState = chooseProductionBatchStartupState({
    remoteSnapshot,
    localCache: null,
  });
  const initialSnapshot = startupState.snapshot;

  if (initialSnapshot?.batch) {
    setProductionBatchContext(initialSnapshot.batch);
  }

  if (!initialSnapshot || !applyPersistedBatchState(initialSnapshot)) {
    suppressBatchSyncLocalNotice = true;
    persistBatchState({ skipRemoteSave: true });
    suppressBatchSyncLocalNotice = false;
    lastProductionBatchSaveKey = null;
    updateBatchSyncStatus("empty");
    return {
      source: startupState.source,
      count: 0,
    };
  }

  suppressBatchSyncLocalNotice = true;
  persistBatchState({ skipRemoteSave: true });
  suppressBatchSyncLocalNotice = false;
  lastProductionBatchSaveKey = startupState.source === "remote"
    ? buildProductionBatchSaveKey(buildProductionBatchSnapshot())
    : null;

  if (startupState.source === "remote") {
    updateBatchSyncStatus("restored-remote", { count: orders.length });
  }

  if (sharedSyncUnavailable && !orders.length) {
    updateWorkflowAlert("Supabase sync is unavailable. Production data was not loaded.", "error");
  }

  return {
    source: startupState.source,
    count: orders.length,
  };
}

function createBatchItem({
  text = "",
  status = "in-progress",
  presetId = null,
  source = null,
  settings = null,
} = {}) {
  const defaultPresetId = getDefaultPresetId();
  const normalizedPresetId = isValidPresetId(presetId) ? presetId : defaultPresetId;
  const presetBaseSettings = getPresetBaseSettings(normalizedPresetId);

  return {
    id: crypto.randomUUID(),
    revision: null,
    updatedAt: null,
    updatedBy: null,
    text,
    status,
    settings: normalizeSettings(settings && typeof settings === "object" ? {
      ...settings,
      text,
      presetId: normalizedPresetId,
    } : {
      text,
      presetId: normalizedPresetId,
      backingMm: presetBaseSettings.backingMm,
      weldExportedDesign: presetBaseSettings.weldExportedDesign,
      lines: buildPresetLines(
        normalizedPresetId,
        getRawTextLines(text).length,
        createDefaultLineSettings,
        { listingId: source?.listingId },
      ),
    }),
    source,
    capturedLayout: null,
    cachedBuild: null,
    previousCompletedBuild: null,
    savedSettingsSignature: null,
    completedSettingsSignature: null,
    analysisBadge: null,
    saveErrorMessage: null,
    analysisState: "idle",
    pendingAnalysisSignature: null,
    pendingAnalysisRequestId: null,
  };
}

function buildPresetSynchronizedSettings(settings, presetId, options = {}) {
  return buildReloadedPresetSettings({
    settings,
    presetId,
    listingId: options.listingId ?? null,
    normalizeSettings,
    getPresetBaseSettings,
    buildPresetLines,
    getPresetFixedItems,
    createDefaultLineSettings,
    getRawTextLines,
  });
}

function buildOrderPresetSynchronizedSettings(order, presetId) {
  const presetSettings = buildPresetSynchronizedSettings(order?.settings, presetId, {
    listingId: order?.source?.listingId,
  });

  return normalizeSettings({
    ...presetSettings,
    lines: overlayCustomerFontsOnLines(
      presetSettings.lines,
      order?.source?.customerFontSelections,
      FONT_OPTIONS,
      workspaceFontAliases,
    ),
  });
}

function getMappedPresetIdForOrder(order) {
  const listingId = order?.source?.listingId;
  if (!listingId || !hasPresetMappingForListingId(listingId)) {
    return null;
  }

  return getPresetIdForListingId(listingId);
}

function shouldSyncOrderPreset(order, presetId, options = {}) {
  const { force = false } = options;
  if (
    !order
    || !presetId
  ) {
    return false;
  }

  if (!force && (
    order.source?.manualPresetOverride
    || typeof order.savedSettingsSignature === "string"
    // Save marks editing complete before the geometry cache is ready.
    || hasCompletedEditingState(order, order.settings)
  )) {
    return false;
  }

  const normalized = normalizeSettings(order.settings);
  const expectedSettings = buildOrderPresetSynchronizedSettings(order, presetId);

  return buildSettingsSignature(normalized) !== buildSettingsSignature(expectedSettings);
}

function syncOrderPresetFromListing(order, options = {}) {
  const mappedPresetId = getMappedPresetIdForOrder(order);
  if (!shouldSyncOrderPreset(order, mappedPresetId, options)) {
    return;
  }

  const nextSettings = buildOrderPresetSynchronizedSettings(order, mappedPresetId);
  clearOrderCompletionState(order, nextSettings);
  if (order.source) {
    order.source.manualPresetOverride = false;
  }
}

function syncOrdersForListingAssignmentChange(listingId) {
  if (!listingId) {
    return false;
  }

  let activeOrderChanged = false;
  let batchChanged = false;

  orders.forEach((order) => {
    if (
      order?.source?.listingId !== listingId
      || order.source?.manualPresetOverride
    ) {
      return;
    }

    const nextPresetId = getMappedPresetIdForOrder(order) || getDefaultPresetId();
    const nextSettings = buildOrderPresetSynchronizedSettings(order, nextPresetId);

    if (settingsSignatureMatches(order.settings, buildSettingsSignature(nextSettings))) {
      return;
    }

    clearOrderCompletionState(order, nextSettings);
    batchChanged = true;
    activeOrderChanged = activeOrderChanged || order.id === activeOrderItemId;
  });

  if (activeOrderChanged) {
    const activeOrder = getActiveOrder();
    if (activeOrder) {
      applySettings(activeOrder.settings);
    }
  }

  return batchChanged;
}

function updateWorkflowAlert(message, state = "pending", options = {}) {
  const hasMessage = typeof message === "string" && message.trim().length > 0;

  if (workflowAlertHideTimer) {
    window.clearTimeout(workflowAlertHideTimer);
    workflowAlertHideTimer = null;
  }

  workflowAlertToken += 1;
  const currentToken = workflowAlertToken;
  workflowAlert.hidden = !hasMessage;
  if (workflowAlertText) {
    workflowAlertText.textContent = hasMessage ? message : "";
  } else {
    workflowAlert.textContent = hasMessage ? message : "";
  }
  workflowAlert.dataset.state = state;
  workflowAlert.dataset.source = hasMessage && typeof options.source === "string" ? options.source : "";

  const hasAction = hasMessage
    && typeof options.actionLabel === "string"
    && options.actionLabel.trim().length > 0
    && typeof options.onAction === "function";
  workflowAlert.classList.toggle("has-action", hasAction);
  workflowAlertActionHandler = hasAction ? options.onAction : null;
  if (workflowAlertActionButton) {
    workflowAlertActionButton.hidden = !hasAction;
    workflowAlertActionButton.textContent = hasAction ? options.actionLabel.trim() : "";
  }

  if (!hasMessage) {
    return;
  }

  const autoHideMs = typeof options.autoHideMs === "number"
    ? options.autoHideMs
    : WORKFLOW_ALERT_AUTOHIDE_MS[state] ?? WORKFLOW_ALERT_AUTOHIDE_MS.pending;

  if (autoHideMs <= 0) {
    return;
  }

  workflowAlertHideTimer = window.setTimeout(() => {
    if (currentToken !== workflowAlertToken) {
      return;
    }

    updateWorkflowAlert("", state, { autoHideMs: 0 });
  }, autoHideMs);
}

function closeDetailsMenu(menu) {
  if (!(menu instanceof HTMLDetailsElement)) {
    return;
  }

  menu.removeAttribute("open");
}

function registerOutsideDismissableDetailsMenu(menu) {
  if (!(menu instanceof HTMLDetailsElement)) {
    return;
  }

  document.addEventListener("pointerdown", (event) => {
    if (!menu.hasAttribute("open")) {
      return;
    }

    const target = event.target;
    if (target instanceof Node && menu.contains(target)) {
      return;
    }

    closeDetailsMenu(menu);
  });

  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }

    closeDetailsMenu(menu);
  });
}

function closeOpenDatabaseOrderItemMenus(exceptMenu = null) {
  databaseOrdersWorkspace?.querySelectorAll(".database-order-item-menu[open]").forEach((menu) => {
    if (menu !== exceptMenu) {
      closeDetailsMenu(menu);
    }
  });
}

function registerDatabaseOrderItemMenuDismissal(container) {
  if (!(container instanceof HTMLElement)) {
    return;
  }

  document.addEventListener("pointerdown", (event) => {
    const target = event.target;
    if (!(target instanceof Node)) {
      return;
    }

    const itemMenu = target instanceof Element
      ? target.closest(".database-order-item-menu")
      : null;
    if (itemMenu && container.contains(itemMenu)) {
      closeOpenDatabaseOrderItemMenus(itemMenu);
      return;
    }

    closeOpenDatabaseOrderItemMenus();
  });

  container.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }

    closeOpenDatabaseOrderItemMenus();
  });
}

function getDatabaseOrderNumber(order) {
  const rawOrderNumber = typeof order?.orderNumber === "string" ? order.orderNumber.trim() : "";
  if (rawOrderNumber) {
    return rawOrderNumber;
  }

  const items = Array.isArray(order?.items) ? order.items : [];
  const manualDesignText = items.length === 1 ? getDatabaseOrderItemDesignText(items[0]) : "";
  if (manualDesignText && manualDesignText !== "No design text") {
    return manualDesignText;
  }

  return String(order?.id || "").replace(/^order:/, "") || "Unknown";
}

function getImportedDatabaseOrderNumber(order) {
  const candidates = [
    order?.orderNumber,
    ...(Array.isArray(order?.items)
      ? order.items.flatMap((item) => [
        item?.orderNumber,
        item?.source?.orderNumber,
        item?.source?.source?.orderNumber,
      ])
      : []),
  ];
  const match = candidates.find((value) => typeof value === "string" && value.trim());
  return match ? match.trim() : "";
}

function getExplicitDatabaseOrderMarketplace(order) {
  const candidates = [
    order?.marketplace,
    ...(Array.isArray(order?.items) ? order.items : [])
      .flatMap((item) => [item?.marketplace, item?.source?.marketplace, item?.source?.source?.marketplace]),
  ];
  const match = candidates.find((value) => typeof value === "string" && value.trim());
  return match ? match.trim().toLowerCase() : "";
}

function getDatabaseOrderMarketplace(order) {
  const orderNumber = getImportedDatabaseOrderNumber(order);
  if (!orderNumber) {
    return "";
  }

  const explicit = getExplicitDatabaseOrderMarketplace(order);
  if (explicit) {
    return explicit === "amazon" ? "amazon" : "etsy";
  }
  return marketplaceDisplayName("", orderNumber).toLowerCase();
}

function createDatabaseOrderMarketplaceIcon(marketplace) {
  const marketplaceName = marketplace === "amazon" ? "Amazon" : "Etsy";
  const icon = document.createElement("span");
  icon.className = `database-order-marketplace-icon is-${marketplace}`;
  icon.setAttribute("role", "img");
  icon.setAttribute("aria-label", marketplaceName);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const mark = document.createElementNS("http://www.w3.org/2000/svg", "path");
  if (marketplace === "amazon") {
    mark.setAttribute("d", "M7.3 10.4c0-3 1.9-4.8 5.1-4.8 3 0 4.6 1.5 4.6 4.3v5.4c0 .8.1 1.5.6 2.3l-2.5 1.7c-.4-.6-.7-1.1-.8-1.7-1 1.2-2.2 1.8-3.8 1.8-2.4 0-4.1-1.5-4.1-3.8 0-2.7 2-4.2 5.8-4.2h1.7v-1.2c0-1.4-.6-2.1-1.8-2.1-1.1 0-1.8.7-1.9 2.1l-2.9.2Zm6.6 3.1h-1.4c-2 0-2.9.6-2.9 1.8 0 1 .7 1.6 1.8 1.6 1 0 1.9-.5 2.5-1.4v-2Z");
    const smile = document.createElementNS("http://www.w3.org/2000/svg", "path");
    smile.setAttribute("class", "database-order-marketplace-smile");
    smile.setAttribute("d", "M5.2 20.1c4.2 2.2 9.3 2.3 13.6.1");
    svg.append(mark, smile);
  } else {
    mark.setAttribute("d", "M5 3h14v4H10v3h7v4h-7v3h9v4H5V3Z");
    svg.append(mark);
  }
  icon.append(svg);
  return icon;
}

function renderSelectedDatabaseOrderTitle(order) {
  const importedOrderNumber = getImportedDatabaseOrderNumber(order);
  const marketplace = getDatabaseOrderMarketplace(order);
  if (importedOrderNumber && marketplace) {
    const explicitMarketplace = getExplicitDatabaseOrderMarketplace(order);
    const linkMarketplace = explicitMarketplace || marketplace;
    const url = buildMarketplaceOrderUrl(importedOrderNumber, linkMarketplace);
    const titleText = document.createElement("span");
    if (url) {
      const marketplaceName = marketplaceDisplayName(linkMarketplace, importedOrderNumber);
      const link = document.createElement("a");
      link.className = "marketplace-order-link";
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = `Open order ${importedOrderNumber} on ${marketplaceName}`;
      link.textContent = importedOrderNumber;
      titleText.append(document.createTextNode("Order "), link);
    } else {
      titleText.textContent = `Order ${importedOrderNumber}`;
    }
    selectedDatabaseOrderTitle.replaceChildren(
      createDatabaseOrderMarketplaceIcon(marketplace),
      titleText,
    );
    return;
  }
  selectedDatabaseOrderTitle.textContent = order
    ? getDatabaseOrderTitle(order)
    : "Selected order items";
}

function getDatabaseOrderTitle(order) {
  const rawOrderNumber = typeof order?.orderNumber === "string" ? order.orderNumber.trim() : "";
  if (rawOrderNumber) {
    return `Order ${rawOrderNumber}`;
  }

  const items = Array.isArray(order?.items) ? order.items : [];
  const manualDesignText = items.length === 1 ? getDatabaseOrderItemDesignText(items[0]) : "";
  if (manualDesignText && manualDesignText !== "No design text") {
    return `Manual Order: ${manualDesignText}`;
  }

  return `Order ${String(order?.id || "").replace(/^order:/, "") || "Unknown"}`;
}
function formatShipByDate(value) {
  const match = typeof value === "string" ? value.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!match) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))));
}

function formatOrderDate(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(date);
}

function getDatabaseOrderMeta(order) {
  const parts = [];
  const orderDate = formatOrderDate(order?.orderDate);
  if (orderDate) parts.push(`Ordered: ${orderDate}`);
  if (typeof order?.buyerName === "string" && order.buyerName.trim()) {
    parts.push(order.buyerName.trim());
  }

  const shipByDate = formatShipByDate(order?.shipByDate);
  if (shipByDate) {
    parts.push(`Ship By: ${shipByDate}`);
  }
  const itemCount = Array.isArray(order?.items) ? order.items.length : 0;
  parts.push(`${itemCount} item${itemCount === 1 ? "" : "s"}`);
  parts.push(order?.isInActiveBatch ? "In batch" : "Not in batch");
  return parts.join(" - ");
}

function getDatabaseOrderMetaLines(order) {
  const lines = [];
  if (typeof order?.buyerName === "string" && order.buyerName.trim()) {
    lines.push({ label: "Buyer", value: order.buyerName.trim() });
  }

  const shipByDate = formatShipByDate(order?.shipByDate);
  if (shipByDate) {
    lines.push({ label: "Ship by", value: shipByDate });
  }

  const itemCount = Array.isArray(order?.items) ? order.items.length : 0;
  lines.push({ label: "Items", value: String(itemCount) });
  lines.push({ label: "Batch", value: order?.isInActiveBatch ? "In batch" : "Not in batch" });
  return lines;
}

function getDatabaseOrderItemListingImageUrl(item) {
  const candidates = [
    item?.source?.listingImageUrl75x75,
    item?.listingImageUrl75x75,
    item?.listing?.imageUrl75x75,
    item?.listing?.imageUrl,
  ];
  const match = candidates.find((value) => typeof value === "string" && value.trim());
  return match ? match.trim() : "";
}

function getDatabaseOrderItemDesignText(item) {
  const design = item?.design && typeof item.design === "object" ? item.design : {};
  const directText = typeof design.text === "string" && design.text.trim()
    ? design.text.trim()
    : typeof item?.text === "string" && item.text.trim()
      ? item.text.trim()
      : "";
  const compactText = typeof item?.designText === "string" ? item.designText.trim() : "";
  return directText || compactText || "No design text";
}

function getDatabaseOrderItemColorText(item) {
  const candidates = [
    item?.source?.colorName,
    item?.importedColor,
    item?.colorName,
  ];
  const match = candidates.find((value) => typeof value === "string" && value.trim());
  return match ? match.trim() : "No color";
}

function getDatabaseOrderItemTextColorText(item) {
  const storedTextColor = typeof item?.textColor === "string" ? item.textColor.trim() : "";
  if (storedTextColor) return storedTextColor;
  // Orders imported before text color capture derive the default from their color.
  const colorText = getDatabaseOrderItemColorText(item);
  return resolveTextColorName({
    textColorName: item?.source?.textColorName,
    colorName: colorText === "No color" ? "" : colorText,
  });
}

function getDatabaseOrderItemQuantityText(item) {
  const candidates = [
    item?.source?.quantity,
    item?.quantity,
  ];
  const match = candidates.find((value) => value != null && String(value).trim());
  return match ? String(match).trim() : "1";
}

function getDatabaseOrderItemBadgeReelTypeText(item) {
  if (item?.badgeReelTypeId != null) {
    return badgeReelTypeLabel(item.badgeReelTypeId) || "Unrecognized";
  }
  if (typeof item?.hasBadgeReelTypeCandidate === "boolean") {
    return item.hasBadgeReelTypeCandidate ? "Unrecognized" : "Not set";
  }

  const source = item?.source;
  const marketplace = typeof source?.marketplace === "string"
    ? source.marketplace.trim().toLowerCase()
    : "";
  if ((marketplace === "amazon" || marketplace === "etsy") && typeof source?.badgeReelTypeCandidate?.present === "boolean") {
    return source.badgeReelTypeCandidate.present ? "Unrecognized" : "Not set";
  }
  const amazonCandidate = () => findBadgeReelTypeCandidate(source?.personalizationResponses, {
    label: "name",
    value: "value",
  });
  const etsyCandidate = () => findBadgeReelTypeCandidate(source?.variations, {
    label: "formatted_name",
    value: "formatted_value",
  });
  const retainedCandidate = marketplace === "amazon"
    ? amazonCandidate()
    : marketplace === "etsy"
      ? etsyCandidate()
      : marketplace
        ? null
        : amazonCandidate() || etsyCandidate();

  return retainedCandidate ? "Unrecognized" : "Not set";
}

function getDatabaseOrderItemFlattenedLines(item) {
  const lines = Array.isArray(item?.design?.lines) ? item.design.lines : [];
  const lineText = lines
    .map((line) => (typeof line?.text === "string" ? line.text.trim() : ""))
    .filter(Boolean);
  return lineText.length ? lineText.join(" / ") : getDatabaseOrderItemDesignText(item);
}

function createDatabaseOrderRowImageStack(order) {
  const items = getDatabaseOrderItems(order);
  const stack = document.createElement("span");
  stack.className = "database-order-row-image-stack";
  stack.classList.toggle("is-stacked", items.length > 1);
  stack.setAttribute("aria-hidden", items.length ? "false" : "true");

  const visibleItems = items.slice(0, 3);
  visibleItems.forEach((item, index) => {
    const imageUrl = getDatabaseOrderItemListingImageUrl(item);
    const thumbnail = imageUrl
      ? document.createElement("img")
      : document.createElement("span");

    thumbnail.className = imageUrl
      ? "database-order-row-thumbnail"
      : "database-order-row-thumbnail database-order-row-thumbnail-placeholder";
    thumbnail.style.setProperty("--stack-index", String(index));

    if (imageUrl) {
      thumbnail.src = imageUrl;
      thumbnail.alt = getDatabaseOrderItemListingText(item);
      thumbnail.loading = "lazy";
    } else {
      thumbnail.setAttribute("aria-hidden", "true");
    }

    stack.append(thumbnail);
  });

  if (items.length > visibleItems.length) {
    const overflow = document.createElement("span");
    overflow.className = "database-order-row-thumbnail database-order-row-thumbnail-more";
    overflow.style.setProperty("--stack-index", String(visibleItems.length));
    overflow.setAttribute("aria-label", `${items.length - visibleItems.length} more order items`);
    overflow.textContent = `+${items.length - visibleItems.length}`;
    stack.append(overflow);
  }

  return stack;
}

function updateDatabaseOrdersState(nextState) {
  databaseOrders = nextState.orders;
  selectedDatabaseOrderId = nextState.selectedOrderId;
  checkedDatabaseOrderIds = nextState.checkedOrderIds;
}

function invalidateDatabaseOrders() {
  loadedDatabaseOrdersKey = null;
}

async function resolveProductionBatchMutationAccessToken() {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new Error("Authentication required.");
  }
  productionBatchAccessToken = accessToken;
  return accessToken;
}

function getActiveProductionBatchId() {
  return typeof productionBatchContext?.id === "string" && productionBatchContext.id.trim()
    ? productionBatchContext.id.trim()
    : "";
}

function requireActiveProductionBatchId() {
  const batchId = getActiveProductionBatchId();
  if (!batchId) {
    updateWorkflowAlert("Open an active production batch before adding orders.", "error");
    return "";
  }

  return batchId;
}

function countFromPayload(payload, key) {
  const value = Number(payload?.[key]);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function designNoun(count) {
  return `design${count === 1 ? "" : "s"}`;
}

function buildOrdersImportMessage(payload) {
  const importedCount = countFromPayload(payload, "importedOrderItemCount");
  if (importedCount > 0) {
    return `Imported ${importedCount} Etsy ${designNoun(importedCount)} to Orders.`;
  }

  return "No new Etsy designs were imported.";
}

function buildProductionBatchImportMessage(payload) {
  const importedCount = countFromPayload(payload, "importedOrderItemCount");
  const addedCount = countFromPayload(payload, "addedOrderItemCount");

  if (importedCount > 0 && addedCount > 0) {
    return `Imported ${importedCount} Etsy ${designNoun(importedCount)} and added ${addedCount} to the production batch.`;
  }
  if (importedCount > 0) {
    return `Imported ${importedCount} Etsy ${designNoun(importedCount)}. No new designs were added to the production batch.`;
  }
  if (addedCount > 0) {
    return `Added ${addedCount} existing ${designNoun(addedCount)} to the production batch.`;
  }

  return "No new designs were added to the production batch.";
}

function buildAddedToBatchMessage(payload) {
  const addedCount = countFromPayload(payload, "addedOrderItemCount");

  if (addedCount > 0) {
    return `Added ${addedCount} ${designNoun(addedCount)} to the production batch.`;
  }

  return "Selected designs were already in the production batch.";
}

function buildSkippedBatchImportMessage(skippedCount) {
  return `Skipped ${skippedCount} Etsy ${designNoun(skippedCount)} already in the batch. No new designs were added.`;
}

function startOperationDialog({ title, description, progressLabel = "Working...", modal = true }) {
  if (!(pasteSummaryDialog instanceof HTMLDialogElement)) return;
  operationDialogVersion += 1;
  pasteSummaryTitle.textContent = title; pasteSummaryDescription.textContent = description; operationProgressLabel.textContent = progressLabel;
  [pasteSummaryImportedCount, pasteSummarySkippedCount, pasteSummaryAddedCount].forEach((node) => { node.textContent = "0"; });
  ["Imported", "Skipped duplicates", "Added to batch"].forEach((label, index) => { pasteSummaryLabels[index].textContent = label; });
  pasteFallback.hidden = true;
  pasteFallbackInput.value = "";
  pasteFallbackTarget = null;
  operationProgress.hidden = false; pasteSummaryCounts.hidden = true; pasteSummaryActions.hidden = true; closePasteSummaryButton.hidden = true;
  marketplaceImportSummary.hidden = true;
  pasteSummaryDialog.querySelector(".batch-summary-card").dataset.operationState = "progress";
  if (!pasteSummaryDialog.open) {
    if (modal) pasteSummaryDialog.showModal();
    else pasteSummaryDialog.show();
  }
}
// Closes the working dialog without a success message, for quick saves whose result shows on the page.
function closeWorkingOperationDialog() {
  if (pasteSummaryDialog instanceof HTMLDialogElement && pasteSummaryDialog.open
    && pasteSummaryDialog.querySelector(".batch-summary-card")?.dataset.operationState === "progress") pasteSummaryDialog.close();
}
function updateOperationProgress(label) { if (label) operationProgressLabel.textContent = label; }
function ensureOperationMetricSlots(count) {
  const slots = [...pasteSummaryCounts.querySelectorAll(":scope > div")];
  while (slots.length < count) {
    const slot = document.createElement("div");
    slot.append(document.createElement("dt"), document.createElement("dd"));
    pasteSummaryCounts.append(slot);
    slots.push(slot);
  }
  return slots;
}
function completeOperationDialog({ title, description, metrics = [], marketplaceRows = [], isError = false, offerLightBurnHelper = false }) {
  if (!(pasteSummaryDialog instanceof HTMLDialogElement)) return;
  pasteSummaryTitle.textContent = title; pasteSummaryDescription.textContent = description;
  const slots = ensureOperationMetricSlots(Math.max(3, metrics.length));
  slots.forEach((slot, index) => {
    const metric = metrics[index];
    slot.hidden = !metric;
    if (!metric) return;
    slot.querySelector("dt").textContent = metric.label || "Total";
    slot.querySelector("dd").textContent = String(Math.max(0, Number(metric.value) || 0));
  });
  operationHelperDownload.hidden = !offerLightBurnHelper;
  operationProgress.hidden = true; pasteSummaryCounts.hidden = metrics.length === 0; pasteSummaryActions.hidden = false; closePasteSummaryButton.hidden = false;
  const marketplaceBody = marketplaceImportSummary.querySelector("tbody");
  marketplaceBody.replaceChildren(...marketplaceRows.map((row) => {
    const tableRow = document.createElement("tr");
    const label = document.createElement("th");
    label.scope = "row";
    label.textContent = row.label;
    tableRow.append(label, ...[row.amazon, row.etsy, row.total].map((value) => {
      const cell = document.createElement("td");
      cell.textContent = String(value);
      return cell;
    }));
    return tableRow;
  }));
  marketplaceImportSummary.hidden = marketplaceRows.length === 0;
  pasteSummaryDialog.querySelector(".batch-summary-card").dataset.operationState = isError ? "error" : "complete";
  if (!pasteSummaryDialog.open) pasteSummaryDialog.showModal();
}
function getPasteFailurePresentation(error, fallbackMessage) {
  const errorMessage = error instanceof Error ? error.message : "";
  const clipboardAccessBlocked = error?.name === "NotAllowedError"
    || /clipboard.*permission|permission.*clipboard|read permission denied/i.test(errorMessage);
  if (clipboardAccessBlocked) {
    return {
      title: "Clipboard Access Blocked",
      description: "Your browser didn't show a clipboard permission prompt. Paste the copied order data below to continue.",
      allowManualPaste: true,
    };
  }
  if (error instanceof SyntaxError || errorMessage === "Clipboard data did not include any importable Etsy designs.") {
    return {
      title: "Couldn't Paste Orders",
      description: "We couldn't find recognizable order data in your clipboard. Copy the orders again and retry.",
    };
  }
  return {
    title: "Paste Failed",
    description: fallbackMessage,
  };
}
function showOperationErrorDialog(error, fallbackMessage, target) {
  const presentation = getPasteFailurePresentation(error, fallbackMessage);
  completeOperationDialog(presentation);
  pasteFallback.hidden = !presentation.allowManualPaste;
  if (presentation.allowManualPaste) {
    pasteFallbackTarget = target;
    pasteFallbackInput.focus();
  }
}
function showActionOperationError(error, fallbackMessage) {
  completeOperationDialog({
    title: "Operation Failed",
    description: error instanceof Error && error.message && !isProductionBatchAuthenticationError(error)
      ? error.message
      : fallbackMessage,
  });
  pasteSummaryDialog.querySelector(".batch-summary-card").dataset.operationState = "error";
}
async function importManualPasteFallback() {
  const target = pasteFallbackTarget;
  const clipboardText = pasteFallbackInput.value;
  if (target === "orders") await importOrdersFromClipboard({ clipboardText });
  if (target === "productionBatch") await importFromClipboard({ clipboardText });
}
function completeBatchAdditionOperation({ title, description, metrics, shipStationTagging = null, removal = false }) {
  const unmatched = Array.isArray(shipStationTagging?.unmatchedOrders) ? shipStationTagging.unmatchedOrders : [];
  const failures = Array.isArray(shipStationTagging?.failures) ? shipStationTagging.failures : [];
  const warning = Boolean(shipStationTagging && (shipStationTagging.status !== "success" || unmatched.length || failures.length));
  const taggingDescription = !shipStationTagging ? "" : warning
    ? ` ${removal ? "Removals" : "Additions"} were saved, but ShipStation tagging is incomplete.${shipStationTagging.message ? ` ${shipStationTagging.message}` : ""}${unmatched.length ? ` Unmatched orders: ${unmatched.join(", ")}.` : ""}${failures.length ? ` Failed updates: ${failures.map(failure => `${failure.orderNumber}: ${failure.message}`).join("; ")}.` : ""} Use Tag Batch in ShipStation in the Acrylic Batch tools menu to retry before printing packing slips.`
    : removal ? " ShipStation tags now match the saved production batch. Orders retain Current Production Batch while another item remains."
    : " ShipStation orders are tagged with Current Production Batch. If a newly created tag is not visible in ShipStation, refresh the entire browser tab.";
  completeOperationDialog({ title: warning ? `${title}: Tagging Needs Attention` : title, description: description + taggingDescription, metrics: [
    ...metrics,
    ...(shipStationTagging ? [
      { label: "Orders tagged", value: shipStationTagging.taggedOrders },
      { label: "Old tags removed", value: shipStationTagging.removedTags },
      { label: "Unmatched orders", value: unmatched.length },
      { label: "Failed updates", value: failures.length },
    ] : []),
  ] });
  if (warning) pasteSummaryDialog.querySelector(".batch-summary-card").dataset.operationState = "error";
  if (shipStationTagging) updateWorkflowAlert(description + taggingDescription, warning ? "error" : "success");
  return taggingDescription;
}

function showPasteSummaryDialog({ targetLabel = "Orders", importedCount = 0, skippedDuplicateCount = 0, addedToBatchCount = 0, shipStationTagging = null } = {}) {
  const taggingDescription = completeBatchAdditionOperation({ title: "Paste Summary", description: `Clipboard import results for ${targetLabel}.`, metrics: [{ label: "Imported", value: importedCount }, { label: "Skipped duplicates", value: skippedDuplicateCount }, { label: "Added to batch", value: addedToBatchCount }], shipStationTagging });
  pasteSummaryDescription.innerHTML = `Clipboard import results for <span id="pasteSummaryTarget"></span>.`;
  pasteSummaryDescription.querySelector("#pasteSummaryTarget").textContent = targetLabel;
  pasteSummaryDescription.append(document.createTextNode(taggingDescription));
}
function closePasteSummaryDialog() {
  if (pasteSummaryDialog?.querySelector(".batch-summary-card")?.dataset.operationState === "progress") return;
  if (pasteSummaryDialog instanceof HTMLDialogElement && pasteSummaryDialog.open) pasteSummaryDialog.close();
}

function assertImportableItems(importedItems) {
  if (!Array.isArray(importedItems) || importedItems.length === 0) {
    throw new Error("Clipboard data did not include any importable Etsy designs.");
  }
}

function filterNewProductionBatchImportItems(importedItems) {
  const existingImportedIdentities = new Set(
    orders
      .map((order) => buildImportedBatchIdentity(order?.source, order?.text))
      .filter(Boolean),
  );
  const filteredItems = [];
  let skippedCount = 0;

  for (const entry of importedItems) {
    const identity = buildImportedBatchIdentity(entry.source, entry.text);

    if (identity && existingImportedIdentities.has(identity)) {
      skippedCount += 1;
      continue;
    }

    if (identity) {
      existingImportedIdentities.add(identity);
    }

    filteredItems.push(entry);
  }

  return { filteredItems, skippedCount };
}

function appendImportedItemsToProductionBatch(importedItems, { maxCount = importedItems.length } = {}) {
  if (!Array.isArray(importedItems) || maxCount <= 0) {
    return 0;
  }

  const { filteredItems } = filterNewProductionBatchImportItems(importedItems);
  const itemsToAppend = filteredItems.slice(0, maxCount);

  if (!itemsToAppend.length) {
    return 0;
  }

  saveActiveOrderDraft();
  let firstAppendedOrderId = null;
  for (const item of itemsToAppend) {
    const order = createBatchItem({
      text: item.text || "",
      status: "not-started",
      presetId: item.presetId,
      source: item.source,
      settings: item.settings,
    });
    orders.push(order);
    firstAppendedOrderId = firstAppendedOrderId || order.id;
  }

  if (firstAppendedOrderId) {
    selectOrder(firstAppendedOrderId);
    render();
  } else {
    persistBatchState();
    renderOrderList();
  }
  return itemsToAppend.length;
}

function handleOrdersMutationError(error, fallbackMessage, authDetail) {
  if (isProductionBatchAuthenticationError(error)) {
    const detail = authDetail || "Production batch session expired. Sign in again to continue.";
    handleProductionBatchAuthenticationRequired(detail);
    updateWorkflowAlert(detail, "pending");
    return;
  }

  updateWorkflowAlert(
    error instanceof Error ? error.message : fallbackMessage,
    "error",
  );
}

function updateDatabaseOrdersFromPayload(payload, options = {}) {
  if (!Array.isArray(payload?.orders)) {
    return false;
  }

  updateDatabaseOrdersState(normalizeOrdersWorkspaceState({
    payload,
    selectedOrderId: selectedDatabaseOrderId,
    checkedOrderIds: options.checkedOrderIds ?? checkedDatabaseOrderIds,
  }));
  loadedDatabaseOrdersKey = `${getActiveProductionBatchId() || ""}|${databaseOrdersStatusFilterValue}`;
  renderDatabaseOrdersWorkspace();
  return true;
}

function applyAddedOrderItemsDelta(payload) {
  const addedIds = Array.isArray(payload?.addedOrderItemIds) ? payload.addedOrderItemIds : [];
  const addedIdSet = new Set(addedIds);
  if (!addedIdSet.size) return 0;

  const selectedOrderItems = selectedDatabaseOrderDetail?.items
    || databaseOrders.find((order) => order.id === selectedDatabaseOrderId)?.items
    || [];
  const selectedOrderIsAffected = selectedOrderItems.some((item) => addedIdSet.has(item.id));
  databaseOrders = databaseOrders.map((order) => {
    const items = (order.items || []).map((item) => (
      addedIdSet.has(item.id)
        ? { ...item, status: item.status === "skipped" ? "open" : item.status, isInActiveBatch: true }
        : item
    ));
    const status = items.length > 0 && items.every((item) => item.status === "complete")
      ? "complete"
      : items.length > 0 && items.every((item) => item.status === "skipped")
        ? "skipped"
        : "open";
    return { ...order, status, items, isInActiveBatch: items.some((item) => item.isInActiveBatch) };
  }).filter(shouldRetainDatabaseOrderAfterKnownMutation);

  if (selectedOrderIsAffected) {
    databaseOrderDetailGeneration += 1;
  }
  if (selectedDatabaseOrderDetail) {
    const items = (selectedDatabaseOrderDetail.items || []).map((item) => (
      addedIdSet.has(item.id)
        ? { ...item, status: item.status === "skipped" ? "open" : item.status, isInActiveBatch: true }
        : item
    ));
    selectedDatabaseOrderDetail = {
      ...selectedDatabaseOrderDetail,
      items,
      isInActiveBatch: items.some((item) => item.isInActiveBatch),
    };
  }

  databaseOrdersMutationVersion += 1;
  loadedDatabaseOrdersKey = (getActiveProductionBatchId() || "") + "|" + databaseOrdersStatusFilterValue;
  renderDatabaseOrdersWorkspace();
  return addedIdSet.size;
}

async function persistPendingProductionBatchEdits() {
  const shouldPersist = batchPersistenceTimeoutId != null
    || productionBatchAutosavePending
    || productionBatchAutosaveInFlight
    || orders.some((order) => typeof order?.saveErrorMessage === "string" && order.saveErrorMessage);
  saveActiveOrderDraft();
  clearProductionBatchAutosaveTimeout();
  await waitForProductionBatchAutosaveIdle();
  const snapshotKey = buildProductionBatchSaveKey(buildProductionBatchSnapshot());
  if (!snapshotKey || snapshotKey === lastProductionBatchSaveKey) return true;
  if (!isProductionBatchSyncEnabled()) {
    throw new Error("Unable to save pending Production Batch edits.");
  }
  if (!shouldPersist) return true;
  productionBatchAutosavePending = false;
  const saved = await saveBatchSnapshotToRemote({ degradeOnFailure: false });
  if (!saved) throw new Error("Unable to save pending Production Batch edits.");
  return true;
}

function applyOrderItemsStatusDelta(payload) {
  const changedIds = new Set(Array.isArray(payload?.orderItemIds) ? payload.orderItemIds : []);
  const status = payload?.status;
  if (!changedIds.size || !["open", "skipped"].includes(status)) return 0;

  databaseOrders = databaseOrders.map((order) => {
    const items = (order.items || []).map((item) => (
      changedIds.has(item.id)
        ? { ...item, status, ...(status === "skipped" ? { isInActiveBatch: false } : {}) }
        : item
    ));
    const orderStatus = items.length > 0 && items.every((item) => item.status === "complete")
      ? "complete"
      : items.length > 0 && items.every((item) => item.status === "skipped") ? "skipped" : items.length > 0 && !items.some((item) => item.status === "open") ? "archived" : "open";
    return {
      ...order,
      items,
      status: orderStatus,
      isInActiveBatch: items.some((item) => item.isInActiveBatch),
    };
  }).filter(shouldRetainDatabaseOrderAfterKnownMutation);

  if (status === "skipped") {
    saveActiveOrderDraft();
    orders.splice(0, orders.length, ...orders.filter((order) => !changedIds.has(order.id)));
    if (!orders.some((order) => order.id === activeOrderItemId)) {
      activeOrderItemId = orders[0]?.id || null;
    }
    lastProductionBatchSaveKey = buildProductionBatchSaveKey(buildProductionBatchSnapshot());
    suppressBatchSyncLocalNotice = true;
    persistBatchState({ skipRemoteSave: true });
    suppressBatchSyncLocalNotice = false;
    renderOrderList();
  }

  databaseOrdersMutationVersion += 1;
  loadedDatabaseOrdersKey = `${getActiveProductionBatchId() || ""}|${databaseOrdersStatusFilterValue}`;
  updateDatabaseOrdersState(normalizeOrdersWorkspaceState({
    orders: databaseOrders,
    selectedOrderId: selectedDatabaseOrderId,
    checkedOrderIds: checkedDatabaseOrderIds,
  }));
  renderDatabaseOrdersWorkspace();
  return changedIds.size;
}
async function refreshProductionBatchSnapshot(accessToken) {
  const batchId = getActiveProductionBatchId();
  if (!batchId) {
    return false;
  }

  const snapshot = await runProductionBatchRequestWithSessionRefresh(
    (requestToken) => fetchProductionBatchSnapshot(batchId, requestToken),
    accessToken,
  );
  if (snapshot?.batch) {
    enableProductionBatchSync(snapshot.batch);
  }
  if (snapshot) {
    applyPersistedBatchState(snapshot);
    lastProductionBatchSaveKey = buildProductionBatchSaveKey(buildProductionBatchSnapshot());
    suppressBatchSyncLocalNotice = true;
    persistBatchState({ skipRemoteSave: true });
    suppressBatchSyncLocalNotice = false;
    renderOrderList();
    return true;
  }

  return false;
}

async function refreshOrdersAndProductionBatch({ payload = null, accessToken, refreshBatch = false } = {}) {
  if (refreshBatch) {
    await refreshProductionBatchSnapshot(accessToken);
  }

  if (payload) databaseOrdersMutationVersion += 1;
  invalidateDatabaseOrders();
  await loadDatabaseOrders({ force: true });
}
function initializeEtsyImportUi() {
  const headerActions = document.querySelector("#databaseOrdersHeaderActions");
  if (!headerActions) return;
  etsyImportButton.type = "button";
  etsyImportButton.className = "batch-primary-action etsy-import-button";
  etsyImportButton.setAttribute("aria-controls", "etsyImportFeedback");
  etsyImportFeedback.id = "etsyImportFeedback";
  etsyImportButtonSpinner.className = "etsy-import-button-spinner";
  etsyImportButtonSpinner.setAttribute("aria-hidden", "true");
  etsyImportButtonSpinner.hidden = true;
  etsyImportButtonLabel.className = "etsy-import-button-label";
  etsyImportButton.append(etsyImportButtonSpinner, etsyImportButtonLabel);
  etsyImportFeedback.className = "etsy-import-feedback";
  etsyImportFeedback.setAttribute("aria-live", "polite");
  etsyImportFeedback.hidden = true;
  etsyImportStatus.className = "etsy-import-status";
  etsyImportDismissButton.type = "button";
  etsyImportDismissButton.className = "etsy-import-summary-dismiss";
  etsyImportDismissButton.setAttribute("aria-label", "Dismiss Etsy import summary");
  etsyImportDismissButton.textContent = "\u00d7";
  etsyImportDismissButton.hidden = true;
  etsyImportFeedback.append(etsyImportStatus, etsyImportDismissButton);
  // Import is the visible header action; Paste lives in the Orders tools menu.
  headerActions.prepend(etsyImportButton);
  databaseOrdersWorkspace?.querySelector(".database-orders-filters")?.before(etsyImportFeedback);
}

function isEtsyReauthorizationError(error) {
  return /auth|oauth|expired|reconnect/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

function renderEtsyImportUi() {
  etsyImportButtonLabel.textContent = marketplaceImporting ? "Importing…" : "Import";
  etsyImportButtonSpinner.hidden = !marketplaceImporting;
  etsyImportButton.disabled = marketplaceImporting || etsyConnectionLoading || !productionBatchAccessToken;
  etsyImportButton.setAttribute("aria-busy", String(etsyConnectionLoading || marketplaceImporting));

  let message = "";
  let state = "pending";
  if (etsyConnectionLoading) message = "Checking Etsy connection...";
  if (etsyImporting) message = "";
  if (etsyOAuthStatus) {
    message = etsyOAuthStatus;
    state = etsyOAuthStatus.startsWith("Connected") ? "success" : "error";
  }
  if (etsyImportError && isEtsyReauthorizationError(etsyImportError)) {
    message = etsyImportError.message || "Unable to import Etsy orders.";
    state = "error";
  }
  etsyImportDismissButton.hidden = true;
  etsyImportStatus.textContent = message;
  etsyImportFeedback.dataset.state = state;
  etsyImportFeedback.hidden = !message;
  renderAmazonImportUi();
  renderRefreshOrdersButton();
}
function consumeEtsyOAuthReturnStatus() {
  const url = new URL(window.location.href);
  const status = url.searchParams.get("etsy");
  if (!status) return;
  if (status === "connected") {
    etsyOAuthStatus = "Connected to Etsy.";
  } else if (status === "connection-error") {
    etsyOAuthStatus = "Etsy connection failed. Reconnect to try again.";
    etsyImportError = Object.assign(new Error(etsyOAuthStatus), { code: "oauth_connection_error" });
  }
  url.searchParams.delete("etsy");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function resetEtsySessionRequest(accessToken) {
  if (etsySessionRequest?.accessToken === accessToken) return etsySessionRequest;
  etsySessionRequest?.controller.abort();
  etsySessionRequest = accessToken
    ? { accessToken, controller: new AbortController() }
    : null;
  etsyConnection = null;
  etsyConnectionLoading = false;
  etsyImporting = false;
  etsyImportResult = null;
  etsyImportError = etsyOAuthStatus.includes("failed")
    ? Object.assign(new Error(etsyOAuthStatus), { code: "oauth_connection_error" })
    : null;
  renderEtsyImportUi();
  return etsySessionRequest;
}

async function loadEtsyConnection() {
  if (activeWorkspace !== "databaseOrders" || !productionBatchAccessToken) return;
  const request = resetEtsySessionRequest(productionBatchAccessToken);
  if (!request || etsyConnectionLoading || etsyConnection) return;
  etsyConnectionLoading = true;
  renderEtsyImportUi();
  if (!etsyOAuthStatus.includes("failed")) {
    etsyImportError = null;
  }
  try {
    const connection = await runProductionBatchRequestWithSessionRefresh((accessToken) => fetchEtsyConnection({
      accessToken,
      signal: request.controller.signal,
    }), request.accessToken);
    if (etsySessionRequest === request) {
      etsyConnection = etsyOAuthStatus.includes("failed")
        ? { status: "reconnect_required", reconnectRequired: true }
        : connection;
    }
  } catch (error) {
    if (etsySessionRequest === request && error?.name !== "AbortError") etsyImportError = error;
  } finally {
    if (etsySessionRequest === request) {
      etsyConnectionLoading = false;
      renderEtsyImportUi();
    }
  }
}

async function beginEtsyConnection() {
  const request = resetEtsySessionRequest(productionBatchAccessToken);
  if (!request || etsyConnectionLoading) return;
  etsyConnectionLoading = true;
  etsyImportError = null;
  renderEtsyImportUi();
  try {
    const authorizeUrl = await runProductionBatchRequestWithSessionRefresh((accessToken) => beginEtsyAuthorization({
      accessToken,
      signal: request.controller.signal,
    }), request.accessToken);
    if (etsySessionRequest === request) window.location.assign(authorizeUrl);
  } catch (error) {
    if (etsySessionRequest === request && error?.name !== "AbortError") etsyImportError = error;
  } finally {
    if (etsySessionRequest === request) {
      etsyConnectionLoading = false;
      renderEtsyImportUi();
    }
  }
}

async function startEtsyImport({ showDialog = true, refreshOrders = true } = {}) {
  etsyOAuthStatus = "";
  const request = resetEtsySessionRequest(productionBatchAccessToken);
  if (!request || etsyImporting || amazonImporting) return;
  if (showDialog) startOperationDialog({ title: "Importing from Etsy", description: "Importing new Etsy orders into the Orders workspace.", progressLabel: "Fetching Etsy receipts..." });
  etsyImporting = true;
  etsyImportError = null;
  etsyImportResult = null;
  renderEtsyImportUi();
  try {
    await runProductionBatchRequestWithSessionRefresh((accessToken) => importEtsyOrders({
      accessToken,
      signal: request.controller.signal,
      onEvent: async (event) => {
        if (etsySessionRequest !== request) return;
        if (event.type === "progress") updateOperationProgress(event.message || (event.total == null ? "Fetching Etsy receipts..." : `Importing ${event.processed} of ${event.total} orders...`));
        if (event.type === "complete") etsyImportResult = event;
        renderEtsyImportUi();
        await Promise.resolve();
      },
    }), request.accessToken);
    if (etsySessionRequest === request && refreshOrders) {
      const selectedOrderId = selectedDatabaseOrderId;
      invalidateDatabaseOrders();
      await loadDatabaseOrders({ force: true });
      if (selectedOrderId && databaseOrders.some((order) => order.id === selectedOrderId)) {
        selectedDatabaseOrderId = selectedOrderId;
        renderDatabaseOrdersWorkspace();
      }
    }
  } catch (error) {
    if (etsySessionRequest === request && error?.name !== "AbortError") {
      etsyImportError = error;
      if (isEtsyReauthorizationError(error)) {
        etsyConnection = { status: "reconnect_required", reconnectRequired: true };
      }
    }
  } finally {
    if (etsySessionRequest === request) {
      etsyImporting = false;
      renderEtsyImportUi();
      if (showDialog && etsyImportResult) completeOperationDialog({ title: "Etsy Import Complete", description: getEtsyImportSummary(etsyImportResult), metrics: [{ label: "Imported", value: etsyImportResult.imported }, { label: "Existing", value: etsyImportResult.existing }] });
      else if (showDialog && etsyImportError) showActionOperationError(etsyImportError, "Unable to import Etsy orders.");
    }
  }
}

async function handleEtsyImportAction() {
  if (etsyImporting || amazonImporting || etsyConnectionLoading) return;
  if (etsyImportError && !isEtsyReauthorizationError(etsyImportError)) {
    await startEtsyImport();
    return;
  }
  if (etsyConnection?.status === "connected") {
    await startEtsyImport();
    return;
  }
  await beginEtsyConnection();
}

function initializeAmazonImportUi() {
  renderAmazonImportUi();
}

function renderAmazonImportUi() {
  amazonImportButtonLabel.textContent = amazonImporting
    ? "Importing\u2026"
    : amazonImportError
      ? "Retry"
      : "Import Amazon";
  amazonImportButtonSpinner.hidden = !amazonImporting;
  amazonImportButton.disabled = amazonImporting
    || etsyImporting
    || !productionBatchAccessToken;
  amazonImportButton.setAttribute("aria-busy", String(amazonImporting));
}

function resetAmazonSessionRequest(accessToken) {
  if (amazonSessionRequest?.accessToken === accessToken) return amazonSessionRequest;
  amazonSessionRequest?.controller.abort();
  amazonSessionRequest = accessToken
    ? { accessToken, controller: new AbortController() }
    : null;
  amazonImporting = false;
  amazonImportResult = null;
  amazonImportError = null;
  renderEtsyImportUi();
  return amazonSessionRequest;
}

async function startAmazonImport({ showDialog = true, refreshOrders = true } = {}) {
  const request = resetAmazonSessionRequest(productionBatchAccessToken);
  if (!request || amazonImporting || etsyImporting) return;
  if (showDialog) startOperationDialog({
    title: "Importing from Amazon",
    description: "Importing pending Amazon orders from ShipStation.",
    progressLabel: "Fetching Amazon orders...",
  });
  amazonImporting = true;
  amazonImportResult = null;
  amazonImportError = null;
  renderEtsyImportUi();
  try {
    await runProductionBatchRequestWithSessionRefresh((accessToken) => importAmazonOrders({
      accessToken,
      signal: request.controller.signal,
      onEvent: async (event) => {
        if (amazonSessionRequest !== request) return;
        if (event.type === "progress") {
          updateOperationProgress(event.stage === "fetching_shipments"
            ? "Fetching Amazon orders..."
            : `Processing ${event.processed} of ${event.total} Amazon shipments...`);
        }
        if (event.type === "complete") amazonImportResult = event;
        await Promise.resolve();
      },
    }), request.accessToken);
    void alertsWorkspaceController?.refresh();
    if (amazonSessionRequest === request && refreshOrders) {
      const selectedOrderId = selectedDatabaseOrderId;
      await loadDatabaseOrders({ force: true });
      if (selectedOrderId && databaseOrders.some((order) => order.id === selectedOrderId)) {
        selectedDatabaseOrderId = selectedOrderId;
        renderDatabaseOrdersWorkspace();
      }
    }
  } catch (error) {
    if (amazonSessionRequest === request && error?.name !== "AbortError") {
      amazonImportError = new Error("Unable to import Amazon orders.");
    }
  } finally {
    if (amazonSessionRequest === request) {
      amazonImporting = false;
      renderEtsyImportUi();
      if (showDialog && amazonImportResult) {
        const amazonImportFailed = amazonImportResult.failed > 0;
        const amazonImportWarningDescription = getAmazonImportWarningDescription(amazonImportResult);
        completeOperationDialog({
          title: amazonImportFailed ? "Operation Failed" : "Amazon Import Complete",
          description: amazonImportFailed
            ? [getAmazonImportFailureDescription(amazonImportResult), amazonImportWarningDescription].filter(Boolean).join(" ")
            : [getAmazonImportSummary(amazonImportResult), amazonImportWarningDescription].filter(Boolean).join(" "),
          metrics: [
            { label: "Shipments processed", value: amazonImportResult.processedShipments },
            { label: "Items imported", value: amazonImportResult.importedItems },
            { label: "Existing items", value: amazonImportResult.existingItems },
            { label: "Not awaiting customization", value: amazonImportResult.alreadyProcessedShipments },
            { label: "Needs review", value: amazonImportResult.customizationNeeded },
            { label: "Warnings", value: amazonImportResult.warnings },
            { label: "Failed", value: amazonImportResult.failed },
          ],
        });
      } else if (showDialog && amazonImportError) {
        completeOperationDialog({
          title: "Amazon Import Failed",
          description: "Unable to import Amazon orders.",
        });
      }
    }
  }
}

function describeProductionTagRefresh(result, error) {
  if (error) {
    return `Error: production tags were not checked. ${error instanceof Error && error.message ? error.message : "Import again to retry."}`;
  }
  if (!result?.checkedOrders) return "";
  const still = Number(result.untaggedOrders) || 0;
  return `ShipStation production tags: checked ${result.checkedOrders} order${result.checkedOrders === 1 ? "" : "s"} without a tag; ${Number(result.taggedOrders) || 0} now tagged${still ? `, ${still} still untagged (add "Laser Cut Acrylic" or "3d Printed" in ShipStation, then import again)` : ""}.`;
}

/** Production method for an Orders page item: tag first, then the listing mapping. */
function getDatabaseOrderItemProduction(item) {
  return resolveProductionMethod({
    productionTags: Array.isArray(item?.productionTags) ? item.productionTags : null,
    listingMethod: databaseOrderListingMethods.get(item?.listingKey)?.productionMethod || null,
  });
}

function createDatabaseOrderProductionCell(order) {
  const items = getDatabaseOrderItems(order);
  const resolved = items.map(getDatabaseOrderItemProduction);
  const methods = [...new Set(resolved.map((entry) => entry.method).filter(Boolean))];
  const missingTag = resolved.some((entry) => itemNeedsProductionTag(entry.tagState));
  const wrap = document.createElement("span");
  wrap.className = "database-order-production";
  const label = document.createElement("span");
  label.textContent = methods.length === 1
    ? PRODUCTION_METHOD_LABELS[methods[0]]
    : methods.length > 1 ? "Mixed" : "Unknown";
  wrap.append(label);
  if (missingTag) {
    const warning = document.createElement("span");
    warning.className = "database-order-tag-warning";
    const reason = resolved.some((entry) => entry.tagState === "unchecked")
      ? "ShipStation production tag not checked yet; press Import"
      : "No production tag in ShipStation";
    warning.textContent = "⚠ No tag";
    warning.title = `${reason}.${methods.length ? " Using the listing's saved method." : ""}`;
    warning.setAttribute("aria-label", warning.title);
    wrap.append(warning);
  }
  return wrap;
}

function getDatabaseOrderBatchLabel(order) {
  const items = getDatabaseOrderItems(order);
  const acrylic = Boolean(order.isInActiveBatch);
  const printed = items.some((item) => item?.isInPrintedBatch);
  if (acrylic && printed) return "Acrylic + 3D batches";
  if (acrylic) return "Acrylic batch";
  if (printed) return "3D printed batch";
  return "Not in batch";
}

async function startMarketplaceImport() {
  if (marketplaceImporting || etsyConnectionLoading) return;
  if (etsyConnection?.status !== "connected") {
    await beginEtsyConnection();
    return;
  }

  marketplaceImporting = true;
  startOperationDialog({
    title: "Importing Orders",
    description: "Importing orders from Etsy and Amazon.",
    progressLabel: "Fetching Etsy orders...",
  });
  renderEtsyImportUi();
  try {
    await startEtsyImport({ showDialog: false, refreshOrders: false });
    updateOperationProgress("Fetching Amazon orders...");
    await startAmazonImport({ showDialog: false, refreshOrders: false });
    if (activeWorkspace !== "databaseOrders" || !productionBatchAccessToken) return;
    // Re-check ShipStation for production tags on orders that have none, so a
    // tag added in ShipStation shows up after pressing Import again.
    updateOperationProgress("Checking ShipStation production tags...");
    let productionTagResult = null;
    let productionTagError = null;
    try {
      productionTagResult = await runProductionBatchRequestWithSessionRefresh(
        (requestToken) => refreshOrderProductionTags({ accessToken: requestToken }),
        productionBatchAccessToken,
      );
    } catch (error) {
      productionTagError = error;
    }
    if (activeWorkspace !== "databaseOrders" || !productionBatchAccessToken) return;
    invalidateDatabaseOrders();
    await loadDatabaseOrders({ force: true });

    const presentation = getMarketplaceImportPresentation({ amazon: amazonImportResult, etsy: etsyImportResult });
    const amazonDetails = [
      getAmazonImportFailureDescription(amazonImportResult),
      getAmazonImportWarningDescription(amazonImportResult),
    ].filter(Boolean).join(" ");
    const requestErrors = [
      etsyImportError ? "Unable to import Etsy orders." : "",
      amazonImportError ? "Unable to import Amazon orders." : "",
    ].filter(Boolean).join(" ");
    completeOperationDialog({
      ...presentation,
      title: requestErrors ? "Import Completed with Issues" : presentation.title,
      description: [presentation.description, requestErrors, amazonDetails, describeProductionTagRefresh(productionTagResult, productionTagError)].filter(Boolean).join(" "),
      marketplaceRows: presentation.rows,
    });
  } finally {
    marketplaceImporting = false;
    renderEtsyImportUi();
  }
}

function getDatabaseOrdersQueryKey() {
  return [
    getActiveProductionBatchId(),
    databaseOrdersStatusFilterValue,
    databaseOrdersBatchFilterValue,
    databaseOrdersTypeFilterValue,
    databaseOrdersShipByFromValue,
    databaseOrdersShipByToValue,
    databaseOrdersSearchTerm.trim(),
    databaseOrdersSort.field,
    databaseOrdersSort.direction,
  ].join("|");
}

function resetDatabaseOrdersQuery({ debounce = false } = {}) {
  if (databaseOrdersSearchDebounceId) {
    window.clearTimeout(databaseOrdersSearchDebounceId);
    databaseOrdersSearchDebounceId = null;
  }
  databaseOrdersNextCursor = null;
  databaseOrdersHasMore = false;
  databaseOrdersLoadError = null;
  databaseOrdersRequestGeneration += 1;
  databaseOrdersLoadController?.abort();
  if (debounce) {
    databaseOrdersSearchDebounceId = window.setTimeout(() => {
      databaseOrdersSearchDebounceId = null;
      void loadDatabaseOrders({ reset: true });
    }, 250);
    return;
  }
  void loadDatabaseOrders({ reset: true });
}

function retryDatabaseOrdersLoad() {
  return loadDatabaseOrders(getOrdersRetryLoadOptions({
    orders: databaseOrders,
    failedLoadingMode: databaseOrdersFailedLoadingMode,
  }));
}

function isWorkspaceRefreshBlocked() {
  return !productionBatchAccessToken
    || workspaceRefreshing
    || databaseOrdersLoading
    || marketplaceImporting
    || databaseOrdersImporting
    || autoBatchInFlight
    || ordersDatabaseMutationInFlight
    || selectedBatchActionBusy
    || tagBatchInShipStationBusy
    || deleteOrderBusy
    || Boolean(printedBatchWorkspaceController?.isBusy?.())
    || Boolean(dashboardWorkspaceController?.isBusy?.());
}

function renderRefreshButtons() {
  const busy = Boolean(workspaceRefreshing);
  const disabled = isWorkspaceRefreshBlocked();
  for (const button of [refreshOrdersButton, refreshAcrylicBatchButton]) {
    if (!button) continue;
    button.disabled = disabled;
    button.setAttribute("aria-busy", String(busy));
    button.title = busy ? "Refreshing..." : "Refresh all data";
  }
  printedBatchWorkspaceController?.syncRefreshButton?.();
  dashboardWorkspaceController?.syncRefreshButton?.();
}

function renderRefreshOrdersButton() {
  renderRefreshButtons();
}

function getRefreshFocusTarget(source) {
  if (source === "acrylicBatch") {
    return refreshAcrylicBatchButton?.isConnected && !refreshAcrylicBatchButton.disabled
      ? refreshAcrylicBatchButton
      : orderSearchInput;
  }
  if (source === "printedBatch") {
    const button = printedBatchWorkspace?.querySelector("#refreshPrintedBatchButton");
    if (button instanceof HTMLElement && button.isConnected && !button.disabled) {
      return button;
    }
    return printedBatchWorkspace?.querySelector("[data-action='search']") || null;
  }
  if (source === "dashboard") {
    const button = dashboardWorkspace?.querySelector("#dashboardRefreshButton");
    if (button instanceof HTMLElement && button.isConnected && !button.disabled) {
      return button;
    }
    return null;
  }
  return refreshOrdersButton?.isConnected && !refreshOrdersButton.disabled
    ? refreshOrdersButton
    : databaseOrdersSearchInput;
}

function isActiveWorkspaceMatchingRefreshSource(source) {
  return (source === "orders" && activeWorkspace === "databaseOrders")
    || (source === "acrylicBatch" && activeWorkspace === "orders")
    || (source === "printedBatch" && activeWorkspace === "printedBatch")
    || (source === "dashboard" && activeWorkspace === "dashboard");
}

function hasUnsavedBatchEditsForRefresh() {
  const hasUnsavedAcrylicDesign = orders.some(
    (order) => hasUnsavedPublishedSnapshotChanges(order) || isOrderAwaitingPublishedSave(order),
  );
  const hasUnsavedPrintedNames = Boolean(printedBatchWorkspaceController?.hasUnsavedChanges?.());
  return hasUnsavedAcrylicDesign || isAnyOrderMetadataFieldEditing() || hasUnsavedPrintedNames;
}

function formatRefreshFailureMessage(error, source) {
  const fallback = "Unable to refresh workspace data.";
  const cause = error instanceof Error && error.message?.trim()
    ? error.message.trim()
    : fallback;
  const normalizedCause = /[.!?]$/.test(cause) ? cause : `${cause}.`;
  if (/try again|retry/i.test(normalizedCause)) {
    return normalizedCause;
  }
  const nextStep = source === "orders"
    ? " Click Refresh or Retry loading orders to try again."
    : " Click Refresh to try again.";
  return `${normalizedCause}${nextStep}`;
}

async function refreshWorkspaceData({ source = "orders" } = {}) {
  if (isWorkspaceRefreshBlocked()) {
    return;
  }

  const hasUnsavedEdits = hasUnsavedBatchEditsForRefresh();
  if (hasUnsavedEdits) {
    let confirmed = false;
    try {
      confirmed = await showConfirmationDialog({
        title: "Discard Unsaved Changes?",
        description: "You have unsaved batch changes on this computer. Refreshing will reload all workspace data from the database and discard unsaved edits.",
        confirmLabel: "Discard & Refresh",
        cancelLabel: "Keep Editing",
        isDanger: true,
      });
    } catch {
      confirmed = false;
    }
    if (!confirmed) {
      getRefreshFocusTarget(source)?.focus();
      return;
    }
    if (isWorkspaceRefreshBlocked()) {
      return;
    }
  }

  workspaceRefreshing = true;
  renderRefreshButtons();
  startOperationDialog({
    title: "Refreshing Data",
    description: "Loading the latest orders, batches, presets, and fonts from the database.",
    progressLabel: "Refreshing workspace data...",
  });

  let failed = false;
  const bindErrorFocusRestore = () => {
    if (pasteSummaryDialog instanceof HTMLDialogElement) {
      pasteSummaryDialog.addEventListener(
        "close",
        () => getRefreshFocusTarget(source)?.focus(),
        { once: true },
      );
    }
  };

  try {
    if (!hasUnsavedEdits) {
      await productionBatchSaveQueue.catch(() => {});
    }

    const batchSession = await runProductionBatchRequestWithSessionRefresh(
      (requestToken) => fetchBatchSession(requestToken),
      productionBatchAccessToken,
    );
    batchSessionContext = batchSession;
    if (batchSession?.batch) {
      enableProductionBatchSync(batchSession.batch);
    } else {
      setProductionBatchContext(null);
      setProductionBatchSyncState("disabled");
    }

    const acrylicBatchId = getActiveProductionBatchId();
    const printedBatchId = getPrintedProductionBatchId();

    const shouldRefreshDashboard = Boolean(
      dashboardWorkspaceController
      && (source === "dashboard" || activeWorkspace === "dashboard" || dashboardWorkspaceController.isLoaded()),
    );

    const [
      presetsResult,
      fontsResult,
      acrylicResult,
      printedResult,
      ordersResult,
      dashboardResult,
    ] = await Promise.allSettled([
      loadPresetRegistry(undefined, { preserveExistingOnError: true, runRequest: runProductionBatchRequestWithSessionRefresh }),
      refreshWorkspaceFonts(productionBatchAccessToken, { preserveExistingOnError: true }),
      acrylicBatchId
        ? runProductionBatchRequestWithSessionRefresh(
          (requestToken) => fetchProductionBatchSnapshot(acrylicBatchId, requestToken),
          productionBatchAccessToken,
        )
        : Promise.resolve(null),
      printedBatchId && printedBatchWorkspaceController
        ? printedBatchWorkspaceController.refresh({
          throwOnError: true,
          silentLoading: true,
          discardDrafts: hasUnsavedEdits,
        })
        : Promise.resolve(null),
      (async () => {
        invalidateDatabaseOrders();
        await loadDatabaseOrders({ force: true, awaitDetail: true });
        if (databaseOrdersLoadError) {
          throw databaseOrdersLoadError;
        }
      })(),
      shouldRefreshDashboard
        ? dashboardWorkspaceController.refresh({ throwOnError: true })
        : Promise.resolve(null),
      fixedDesignsLoaded || activeWorkspace === "fixedDesigns"
        ? refreshWorkspaceFixedDesigns(productionBatchAccessToken)
        : Promise.resolve(null),
      listingsWorkspaceController?.isLoaded?.()
        ? listingsWorkspaceController.refresh()
        : Promise.resolve(null),
      alertsWorkspaceController?.refresh(),
      todoWorkspaceController?.refresh(),
      amazonAdsWorkspaceController?.refreshCount(),
    ]);

    const rejectedResults = [presetsResult, fontsResult, acrylicResult, printedResult, ordersResult, dashboardResult]
      .filter((result) => result.status === "rejected");
    const authFailure = rejectedResults.find((result) => isProductionBatchAuthenticationError(result.reason));
    if (authFailure) {
      failed = true;
      closeWorkingOperationDialog();
      handleProductionBatchAuthenticationRequired("Session expired. Sign in again to refresh workspace data.");
      return;
    }

    if (presetsResult.status === "fulfilled") {
      renderPresetOptions();
      renderBoundingSizePresetOptions(boundingSizePresetInput);
      renderBoundingSizePresetOptions(presetBoundingSizePresetInput);
      renderSizePresetList();
      renderSizePresetEditorPreview();
      const presetEditorDirty = presetEditorBaselineKey != null
        && buildPresetEditorDirtyKey() !== presetEditorBaselineKey;
      if (!presetEditorDirty) {
        renderPresetEditorDraft();
      }
    }

    if (acrylicResult.status === "fulfilled" && acrylicResult.value) {
      clearProductionBatchAutosaveTimeout();
      productionBatchAutosavePending = false;
      if (hasUnsavedEdits) {
        resetOrderMetadataEditState();
      }
      const previousActiveOrderItemId = activeOrderItemId;
      const snapshot = acrylicResult.value;
      if (snapshot?.batch) {
        enableProductionBatchSync(snapshot.batch);
      }
      productionBatchConflictState = null;
      productionBatchSaveFailureBlocked = false;
      removedBatchDrafts.clear();
      const hadOrders = applyPersistedBatchState(snapshot, {
        preferredActiveOrderItemId: previousActiveOrderItemId,
      });
      const refreshedOrderIds = new Set(orders.map((order) => order.id));
      for (const id of [...checkedBatchItemIds]) {
        if (!refreshedOrderIds.has(id)) {
          checkedBatchItemIds.delete(id);
        }
      }
      lastProductionBatchSaveKey = buildProductionBatchSaveKey(buildProductionBatchSnapshot());
      suppressBatchSyncLocalNotice = true;
      persistBatchState({ skipRemoteSave: true });
      suppressBatchSyncLocalNotice = false;
      if (!fixedDesignsLoaded && restoredOrdersIncludeFixedSvgs()) {
        await refreshWorkspaceFixedDesigns(productionBatchAccessToken);
      }
      updateBatchSyncStatus(hadOrders ? "restored-remote" : "empty", { count: orders.length });
      renderOrderList();
      if (getActiveOrder()) {
        render();
      } else {
        renderPreviewGuideOnly();
      }
      if (activeWorkspace === "orders") {
        writeAppRoute({ replace: true, workspace: "orders", itemId: activeOrderItemId });
      }
    }

    const coreFailures = [];
    if (ordersResult.status === "rejected") {
      coreFailures.push({ area: "orders", error: ordersResult.reason });
    }
    if (acrylicResult.status === "rejected") {
      coreFailures.push({ area: "acrylicBatch", error: acrylicResult.reason });
    }
    if (printedResult.status === "rejected") {
      coreFailures.push({ area: "printedBatch", error: printedResult.reason });
    }
    if (dashboardResult.status === "rejected") {
      coreFailures.push({ area: "dashboard", error: dashboardResult.reason });
    }

    if (coreFailures.length > 0) {
      failed = true;
      const primaryFailure = coreFailures.find((entry) => entry.area === source) || coreFailures[0];
      const message = formatRefreshFailureMessage(primaryFailure.error, source);
      if (primaryFailure.area === "acrylicBatch") {
        updateWorkflowAlert(message, "error");
      }
      bindErrorFocusRestore();
      showActionOperationError(
        new Error(message),
        "Unable to refresh workspace data. Check your connection and try again.",
      );
      return;
    }

    closeWorkingOperationDialog();
    updateWorkflowAlert("Workspace data refreshed.", "success", { autoHideMs: 3000 });
  } catch (error) {
    failed = true;
    if (isProductionBatchAuthenticationError(error)) {
      closeWorkingOperationDialog();
      handleProductionBatchAuthenticationRequired("Session expired. Sign in again to refresh workspace data.");
      return;
    }
    const message = formatRefreshFailureMessage(error, source);
    if (source === "acrylicBatch") {
      updateWorkflowAlert(message, "error");
    }
    bindErrorFocusRestore();
    showActionOperationError(
      new Error(message),
      "Unable to refresh workspace data. Check your connection and try again.",
    );
  } finally {
    workspaceRefreshing = false;
    renderDatabaseOrdersWorkspace();
    renderRefreshButtons();
    if (
      !failed
      && isActiveWorkspaceMatchingRefreshSource(source)
      && !(pasteSummaryDialog instanceof HTMLDialogElement && pasteSummaryDialog.open)
    ) {
      getRefreshFocusTarget(source)?.focus();
    }
  }
}

function loadDatabaseOrders({ force = false, reset = false, append = false, awaitDetail = false } = {}) {
  const shouldReset = Boolean(force || reset || (!append && loadedDatabaseOrdersKey !== getDatabaseOrdersQueryKey()));
  const shouldAppend = Boolean(append && !shouldReset);
  if (!productionBatchAccessToken) {
    return Promise.resolve();
  }
  if (!shouldReset && !shouldAppend && loadedDatabaseOrdersKey === getDatabaseOrdersQueryKey()) {
    return databaseOrdersLoadPromise || Promise.resolve();
  }
  if (shouldAppend && (!databaseOrdersHasMore || !databaseOrdersNextCursor || databaseOrdersLoading)) {
    return databaseOrdersLoadPromise || Promise.resolve();
  }
  // A forced load follows a change to orders, which may have changed a batch too.
  if (force) void batchUnitCounts.refresh();
  if (shouldReset) {
    databaseOrdersLoadController?.abort();
  } else if (databaseOrdersLoading) {
    return databaseOrdersLoadPromise || Promise.resolve();
  }

  const loadPromise = performDatabaseOrdersLoad({ reset: shouldReset, append: shouldAppend, awaitDetail });
  const trackedLoadPromise = loadPromise.finally(() => {
    if (databaseOrdersLoadPromise === trackedLoadPromise) {
      databaseOrdersLoadPromise = null;
    }
  });
  databaseOrdersLoadPromise = trackedLoadPromise;
  return trackedLoadPromise;
}

async function performDatabaseOrdersLoad({ reset, append, awaitDetail = false }) {
  if (!productionBatchAccessToken) {
    return;
  }

  const batchId = productionBatchContext?.id || null;
  const loadKey = getDatabaseOrdersQueryKey();
  const controller = new AbortController();
  const requestGeneration = databaseOrdersRequestGeneration + 1;
  databaseOrdersRequestGeneration = requestGeneration;
  databaseOrdersLoadController = controller;
  databaseOrdersLoading = true;
  databaseOrdersLoadingMode = append ? "append" : "reset";
  databaseOrdersLoadError = null;
  databaseOrdersFailedLoadingMode = null;
  const loadMutationVersion = databaseOrdersMutationVersion;
  renderDatabaseOrdersWorkspace();
  updateWorkflowAlert("Loading orders...", "pending", { autoHideMs: 0 });

  try {
    const payload = await runProductionBatchRequestWithSessionRefresh((accessToken) => fetchWorkspaceOrderSummaries({
      batchId,
      statusFilter: databaseOrdersStatusFilterValue,
      batchFilter: databaseOrdersBatchFilterValue,
      typeFilter: databaseOrdersTypeFilterValue,
      searchTerm: databaseOrdersSearchTerm,
      limit: 50,
      cursor: append ? databaseOrdersNextCursor : null,
      sortField: databaseOrdersSort.field,
      sortDirection: databaseOrdersSort.direction,
      shipByFrom: databaseOrdersShipByFromValue,
      shipByTo: databaseOrdersShipByToValue,
      accessToken,
      signal: controller.signal,
    }));
    if (requestGeneration !== databaseOrdersRequestGeneration || loadMutationVersion !== databaseOrdersMutationVersion) {
      return;
    }
    if (Array.isArray(payload?.listingMethods)) {
      databaseOrderListingMethods = new Map(payload.listingMethods.map((row) => [row.listingKey, row]));
    }
    const nextState = mergeOrdersPageState({
      currentOrders: databaseOrders,
      incomingOrders: payload?.orders,
      selectedOrderId: selectedDatabaseOrderId,
      checkedOrderIds: checkedDatabaseOrderIds,
      nextCursor: payload?.nextCursor,
      hasMore: payload?.hasMore,
      reset,
    });
    updateDatabaseOrdersState(nextState);
    databaseOrdersNextCursor = nextState.nextCursor;
    databaseOrdersHasMore = nextState.hasMore;
    loadedDatabaseOrdersKey = loadKey;
    if (databaseOrders.length === 0) {
      updateWorkflowAlert("No orders match the current search and filters.", "pending");
    } else {
      updateWorkflowAlert("", "pending", { autoHideMs: 0 });
    }
    if (selectedDatabaseOrderId) {
      if (awaitDetail) {
        await hydrateSelectedDatabaseOrderDetail(selectedDatabaseOrderId);
      } else {
        void hydrateSelectedDatabaseOrderDetail(selectedDatabaseOrderId);
      }
    }
  } catch (error) {
    if (requestGeneration === databaseOrdersRequestGeneration && error?.name !== "AbortError") {
      databaseOrdersLoadError = error instanceof Error ? error : new Error("Unable to load workspace orders.");
      databaseOrdersFailedLoadingMode = databaseOrdersLoadingMode;
      updateWorkflowAlert(databaseOrdersLoadError.message, "error");
    }
  } finally {
    if (requestGeneration === databaseOrdersRequestGeneration) {
      databaseOrdersLoading = false;
      databaseOrdersLoadingMode = "idle";
      if (databaseOrdersLoadController === controller) {
        databaseOrdersLoadController = null;
      }
      renderDatabaseOrdersWorkspace();
    }
  }
}

function updateDatabaseOrderSelectionRows() {
  if (!databaseOrdersListShell) {
    return;
  }

  databaseOrdersListShell.querySelectorAll(".database-order-row").forEach((row) => {
    const isSelected = row instanceof HTMLElement && row.dataset.orderId === selectedDatabaseOrderId;
    row.classList.toggle("is-selected", isSelected);
    row.querySelector(".database-order-row-button")?.setAttribute("aria-pressed", String(isSelected));
  });
}

function getSelectedDatabaseOrder() {
  if (selectedDatabaseOrderDetail?.id === selectedDatabaseOrderId) {
    return selectedDatabaseOrderDetail;
  }
  return databaseOrders.find((order) => order.id === selectedDatabaseOrderId) || null;
}

async function hydrateSelectedDatabaseOrderDetail(orderId = selectedDatabaseOrderId) {
  if (!productionBatchAccessToken || typeof orderId !== "string" || !orderId) {
    return;
  }

  const selectionGeneration = databaseOrderDetailGeneration;
  try {
    const payload = await runProductionBatchRequestWithSessionRefresh((accessToken) => fetchWorkspaceOrderDetail({
      orderId,
      batchId: getActiveProductionBatchId() || null,
      accessToken,
    }));
    if (selectionGeneration !== databaseOrderDetailGeneration || selectedDatabaseOrderId !== orderId) {
      return;
    }
    if (Object.hasOwn(payload || {}, "order") && payload?.order?.id !== orderId) {
      selectedDatabaseOrderDetail = null;
      selectedDatabaseOrderId = null;
      if (activeWorkspace === "databaseOrders") {
        writeAppRoute({ replace: true, workspace: "databaseOrders", itemId: null });
      }
      renderDatabaseOrdersWorkspace();
      return;
    }
    selectedDatabaseOrderDetail = payload.order;
    renderSelectedDatabaseOrderItems();
  } catch (error) {
    if (selectionGeneration === databaseOrderDetailGeneration && error?.name !== "AbortError") {
      selectedDatabaseOrderDetail = null;
      renderSelectedDatabaseOrderItems();
    }
  }
}

function selectDatabaseOrder(orderId, options = {}) {
  const { updateRoute = true, replaceRoute = false } = options;
  if (typeof orderId !== "string" || !orderId) {
    return false;
  }

  selectedDatabaseOrderId = orderId;
  selectedDatabaseOrderDetail = null;
  databaseOrderDetailGeneration += 1;
  updateDatabaseOrderSelectionRows();
  renderSelectedDatabaseOrderItems();
  void hydrateSelectedDatabaseOrderDetail(orderId);
  if (updateRoute) {
    writeAppRoute({
      replace: replaceRoute,
      workspace: "databaseOrders",
      itemId: selectedDatabaseOrderId,
    });
  }
  return true;
}

function getVisibleDatabaseOrders() {
  // Search and filter membership are determined by the compact Orders API.
  return databaseOrders;
}

function shouldRetainDatabaseOrderAfterKnownMutation(order) {
  const status = getOrderLifecycleStatusDescriptor(order).status;
  if (databaseOrdersStatusFilterValue !== "all" && status !== databaseOrdersStatusFilterValue) {
    return false;
  }
  if (databaseOrdersBatchFilterValue === "inBatch" && !order?.isInActiveBatch) {
    return false;
  }
  if (databaseOrdersBatchFilterValue === "notInBatch" && order?.isInActiveBatch) {
    return false;
  }
  // A status/batch mutation cannot change an order's search text, so its
  // server-side search membership remains unchanged until the next reset.
  return true;
}

function isDatabaseOrderItemSkipped(item) {
  return item?.status === "skipped";
}

function isDatabaseOrderItemComplete(item) {
  return item?.status === "complete";
}

function isDatabaseOrderItemBatchEligible(item) {
  return Boolean(item?.id) && !item?.isInActiveBatch;
}

function isDatabaseOrderBatchEligible(order) {
  return (Array.isArray(order?.items) ? order.items : []).some(isDatabaseOrderItemBatchEligible);
}

function getDatabaseOrderItems(order) {
  return Array.isArray(order?.items) ? order.items : [];
}

function canReopenDatabaseOrderItem(item) {
  return isDatabaseOrderItemSkipped(item) || isDatabaseOrderItemComplete(item);
}

function canSkipDatabaseOrder(order) {
  return getDatabaseOrderItems(order).some((item) => (item?.status ?? "open") === "open");
}

function canReopenDatabaseOrder(order) {
  return getDatabaseOrderItems(order).some(canReopenDatabaseOrderItem);
}

function getDatabaseOrdersEmptyMessage() {
  if (databaseOrdersSearchTerm.trim()) {
    return "No orders match your search.";
  }
  if (databaseOrdersStatusFilterValue !== "open" || databaseOrdersBatchFilterValue !== "all" || databaseOrdersTypeFilterValue !== "all") {
    return "No orders match the current filters.";
  }
  return "No orders loaded.";
}

function renderDatabaseOrdersListState() {
  if (!databaseOrdersListState || !databaseOrdersListStatus || !databaseOrdersLoadMoreButton || !databaseOrdersRetryButton) {
    return;
  }

  const isAppending = databaseOrdersLoading && databaseOrdersLoadingMode === "append";
  const hasLoadedOrders = databaseOrders.length > 0;
  const isAppendFailure = Boolean(databaseOrdersLoadError && databaseOrdersFailedLoadingMode === "append" && hasLoadedOrders);
  let statusMessage = "";

  if (databaseOrdersLoading) {
    statusMessage = isAppending ? "Loading more orders..." : "Loading orders...";
  } else if (databaseOrdersLoadError) {
    statusMessage = isAppendFailure
      ? `Unable to load more orders. ${databaseOrdersLoadError.message}`
      : `Unable to load orders. ${databaseOrdersLoadError.message}`;
  } else if (!hasLoadedOrders) {
    statusMessage = getDatabaseOrdersEmptyMessage();
  }

  databaseOrdersListStatus.textContent = statusMessage;
  databaseOrdersListStatus.hidden = !statusMessage;
  databaseOrdersLoadMoreButton.hidden = !hasLoadedOrders || !databaseOrdersHasMore || Boolean(databaseOrdersLoadError);
  databaseOrdersLoadMoreButton.disabled = isAppending;
  databaseOrdersRetryButton.hidden = !databaseOrdersLoadError;
  databaseOrdersRetryButton.disabled = databaseOrdersLoading;
  databaseOrdersRetryButton.querySelector(".batch-tool-label").textContent = isAppendFailure
    ? "Retry loading more orders"
    : "Retry loading orders";
}

function getVisibleCheckedDatabaseOrders() {
  const visibleOrderIds = new Set(getVisibleDatabaseOrders().map((order) => order.id));
  return databaseOrders.filter((order) => (
    visibleOrderIds.has(order.id)
    && checkedDatabaseOrderIds.has(order.id)
  ));
}

function hasDatabaseOrderItemsInActiveBatch(order) {
  return getDatabaseOrderItems(order).some((item) => Boolean(item?.isInActiveBatch));
}

function renderDatabaseOrdersWorkspace() {
  if (!databaseOrdersListShell || !addCheckedOrdersToBatchButton) {
    return;
  }

  const listScrollState = captureElementScrollState(databaseOrdersListShell);
  databaseOrdersListShell.id ||= "databaseOrdersList";
  databaseOrdersListShell.replaceChildren();

  if (pasteOrdersButton) {
    pasteOrdersButton.disabled = databaseOrdersImporting || !productionBatchAccessToken;
  }
  renderRefreshOrdersButton();
  const visibleOrders = getVisibleDatabaseOrders();
  const visibleOrderIds = new Set(visibleOrders.map((order) => order.id));
  const selectionState = getVisibleOrderSelectionState(visibleOrders, checkedDatabaseOrderIds);
  const batchEligibleOrderIds = new Set(
    visibleOrders
      .filter(isDatabaseOrderBatchEligible)
      .map((order) => order.id),
  );
  const visibleCheckedOrderCount = [...checkedDatabaseOrderIds]
    .filter((orderId) => visibleOrderIds.has(orderId) && batchEligibleOrderIds.has(orderId)).length;
  const checkedVisibleOrders = visibleOrders.filter((order) => checkedDatabaseOrderIds.has(order.id));
  if (autoBatchOrdersButton) {
    autoBatchOrdersButton.disabled = autoBatchInFlight || ordersDatabaseMutationInFlight || !productionBatchAccessToken
      || (!getActiveProductionBatchId() && !getPrintedProductionBatchId())
      || !checkedVisibleOrders.some(canSkipDatabaseOrder);
    autoBatchOrdersButton.title = checkedVisibleOrders.length
      ? "Add the checked orders to the batch for their production type"
      : "Check one or more open orders to auto batch them";
  }
  const allCheckedOnlyPrinted = checkedVisibleOrders.length > 0
    && checkedVisibleOrders.every((order) => isDatabaseOrderOnlyProductionMethod(order, "printed"));
  const allCheckedOnlyAcrylic = checkedVisibleOrders.length > 0
    && checkedVisibleOrders.every((order) => isDatabaseOrderOnlyProductionMethod(order, "acrylic"));
  addCheckedOrdersToBatchButton.disabled = databaseOrdersLoading || visibleCheckedOrderCount === 0 || allCheckedOnlyPrinted;
  addCheckedOrdersToBatchButton.title = allCheckedOnlyPrinted ? "The checked orders only contain 3D printed items." : "";
  if (addCheckedOrdersToPrintedBatchButton) {
    addCheckedOrdersToPrintedBatchButton.disabled = databaseOrdersLoading || !getPrintedProductionBatchId()
      || !visibleOrders.some((order) => checkedDatabaseOrderIds.has(order.id) && isDatabaseOrderPrintedBatchEligible(order))
      || allCheckedOnlyAcrylic;
    addCheckedOrdersToPrintedBatchButton.title = allCheckedOnlyAcrylic ? "The checked orders only contain acrylic items." : "";
  }
  if (skipCheckedOrdersButton) {
    skipCheckedOrdersButton.disabled = databaseOrdersLoading || !checkedVisibleOrders.some(canSkipDatabaseOrder);
  }
  if (reopenCheckedOrdersButton) {
    reopenCheckedOrdersButton.disabled = databaseOrdersLoading || !checkedVisibleOrders.some(canReopenDatabaseOrder);
  }
  if (selectVisibleOrdersInput) {
    selectVisibleOrdersInput.checked = selectionState.allVisibleChecked;
    selectVisibleOrdersInput.indeterminate = selectionState.someVisibleChecked;
    selectVisibleOrdersInput.disabled = databaseOrdersLoading || selectionState.visibleOrderCount === 0;
  }

  if ((databaseOrdersLoading && databaseOrdersLoadingMode !== "append")
    || (databaseOrdersLoadError && databaseOrdersFailedLoadingMode !== "append")) {
    renderDatabaseOrdersListState();
    databaseOrdersListShell.append(databaseOrdersListState);
    restoreElementScrollState(databaseOrdersListShell, listScrollState);
    renderSelectedDatabaseOrderItems();
    return;
  }

  if (!visibleOrders.length) {
    renderDatabaseOrdersListState();
    databaseOrdersListShell.append(databaseOrdersListState);
    restoreElementScrollState(databaseOrdersListShell, listScrollState);
    renderSelectedDatabaseOrderItems();
    return;
  }

  const tableHeader = document.createElement("div");
  tableHeader.className = "database-orders-table-header";
  tableHeader.setAttribute("role", "row");
  const appendPlainHeader = ([label, field]) => {
    const header = document.createElement("span");
    header.className = `database-orders-column-header is-${field}`;
    header.setAttribute("role", "columnheader");
    header.textContent = label;
    tableHeader.append(header);
  };
  [["", "select"], ["Images", "images"]].forEach(appendPlainHeader);
  [["orderNumber", "Order"], ["orderDate", "Order Date"], ["shipByDate", "Ship By"], ["buyerName", "Buyer"], ["itemCount", "Items"], ["inBatch", "Production Batch"]]
    .forEach(([field, label]) => {
      const header = document.createElement("span");
      header.className = `database-orders-column-header is-${field}`;
      header.setAttribute("role", "columnheader");
      const active = databaseOrdersSort.field === field;
      const ariaSort = active ? (databaseOrdersSort.direction === "asc" ? "ascending" : "descending") : "none";
      header.setAttribute("aria-sort", ariaSort);
      const sortButton = document.createElement("button");
      sortButton.className = "database-orders-sort-button";
      sortButton.type = "button";
      sortButton.setAttribute("aria-label", `Sort by ${label}${active ? `, currently ${ariaSort}` : ""}`);
      sortButton.textContent = label;
      const arrow = document.createElement("span");
      arrow.className = "database-orders-sort-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = active ? (databaseOrdersSort.direction === "asc" ? "↑" : "↓") : "↕";
      sortButton.append(arrow);
      sortButton.addEventListener("click", () => {
        databaseOrdersSort = getNextOrdersSort(databaseOrdersSort, field);
        invalidateDatabaseOrders();
        resetDatabaseOrdersQuery();
      });
      header.append(sortButton);
      tableHeader.append(header);
    });
  // The Type column is not sortable (the server has no such sort), so it
  // goes in before the last, sortable Production Batch header.
  const productionHeader = document.createElement("span");
  productionHeader.className = "database-orders-column-header is-production";
  productionHeader.setAttribute("role", "columnheader");
  productionHeader.textContent = "Type";
  tableHeader.insertBefore(productionHeader, tableHeader.lastElementChild);
  databaseOrdersListShell.setAttribute("role", "table");
  databaseOrdersListShell.setAttribute("aria-label", "Orders list");
  databaseOrdersListShell.append(tableHeader);

  visibleOrders.forEach((order) => {
    const orderNumber = getDatabaseOrderNumber(order);
    const row = document.createElement("div");
    row.className = "database-order-row";
    row.setAttribute("role", "row");
    row.dataset.orderId = order.id;
    row.classList.toggle("is-selected", order.id === selectedDatabaseOrderId);

    const checkbox = document.createElement("input");
    checkbox.className = "database-order-checkbox";
    checkbox.type = "checkbox";
    checkbox.checked = checkedDatabaseOrderIds.has(order.id);
    checkbox.disabled = !isDatabaseOrderBatchEligible(order) && !canSkipDatabaseOrder(order) && !canReopenDatabaseOrder(order);
    checkbox.setAttribute("aria-label", `Select order ${orderNumber}`);
    checkbox.addEventListener("click", (event) => {
      event.stopPropagation();
    });
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        checkedDatabaseOrderIds.add(order.id);
      } else {
        checkedDatabaseOrderIds.delete(order.id);
      }
      renderDatabaseOrdersWorkspace();
    });

    const button = document.createElement("button");
    button.className = "database-order-row-button";
    button.type = "button";
    button.setAttribute("aria-pressed", String(order.id === selectedDatabaseOrderId));
    button.addEventListener("click", () => {
      selectDatabaseOrder(order.id);
    });

    const imageStack = createDatabaseOrderRowImageStack(order);

    const title = document.createElement("span");
    title.className = "database-order-row-title";
    title.textContent = getDatabaseOrderTitle(order);

    const statusDescriptor = getOrderLifecycleStatusDescriptor(order);
    const status = document.createElement("span");
    status.className = `database-order-status ${statusDescriptor.className}`;
    status.textContent = statusDescriptor.label;

    button.setAttribute("aria-label", `${getDatabaseOrderTitle(order)}, ${getDatabaseOrderMeta(order)}`);
    button.append(title, status);

    const makeCell = (className, label, value, child = null) => {
      const cell = document.createElement("span");
      cell.className = `database-order-cell is-${className}`;
      cell.setAttribute("role", "cell");
      cell.setAttribute("aria-label", label);
      if (child) cell.append(child);
      else cell.textContent = value || "—";
      return cell;
    };
    const checkboxCell = makeCell("select", "Select", "", checkbox);
    const imageCell = makeCell("images", "Images", "", imageStack);
    const orderCell = makeCell("orderNumber", "Order", "", button);
    const itemCount = Number.isInteger(order.itemCount)
      ? order.itemCount
      : Array.isArray(order.items) ? order.items.length : 0;
    const dataCells = [
      makeCell("orderDate", "Order Date", formatOrderDate(order.orderDate)),
      makeCell("shipByDate", "Ship By", formatShipByDate(order.shipByDate)),
      makeCell("buyerName", "Buyer", order.buyerName?.trim()),
      makeCell("itemCount", "Items", String(itemCount)),
      makeCell("production", "Type", "", createDatabaseOrderProductionCell(order)),
      makeCell("inBatch", "Production Batch", getDatabaseOrderBatchLabel(order)),
    ];
    dataCells.forEach((cell) => cell.addEventListener("click", () => selectDatabaseOrder(order.id)));
    row.append(checkboxCell, imageCell, orderCell, ...dataCells);
    databaseOrdersListShell.append(row);
  });

  renderDatabaseOrdersListState();
  databaseOrdersListShell.append(databaseOrdersListState);
  restoreElementScrollState(databaseOrdersListShell, listScrollState);
  renderSelectedDatabaseOrderItems();
}

function toPositivePreviewNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function createDatabaseOrderItemPreviewGraphic(savedBuild) {
  const layout = savedBuild?.layout && typeof savedBuild.layout === "object" ? savedBuild.layout : null;
  if (!layout) {
    return null;
  }

  const widthMm = toPositivePreviewNumber(layout.widthMm);
  const heightMm = toPositivePreviewNumber(layout.heightMm);
  if (!widthMm || !heightMm) {
    return null;
  }

  const svg = makeSvgElement("svg", {
    class: "database-order-item-preview-svg",
    viewBox: `0 0 ${widthMm} ${heightMm}`,
    "aria-hidden": "true",
    focusable: "false",
    preserveAspectRatio: "xMidYMid meet",
  });

  const analysis = savedBuild?.analysis && typeof savedBuild.analysis === "object" ? savedBuild.analysis : null;
  if (typeof analysis?.backingPath === "string" && typeof analysis?.facePath === "string") {
    const previewFacePath = getPreviewFacePath(layout, analysis);
    svg.append(
      makeSvgElement("path", {
        d: analysis.backingPath,
        fill: "rgb(255, 0, 0)",
      }),
      makeSvgElement("path", {
        d: previewFacePath,
        fill: "#f8fbfc",
      }),
    );
    return svg;
  }

  if (Array.isArray(layout.letters) && layout.letters.length) {
    svg.append(
      makeSvgElement("image", {
        href: createBackingImage(layout.letters, widthMm, heightMm, Number(layout.backingMm) || 0),
        x: 0,
        y: 0,
        width: widthMm,
        height: heightMm,
      }),
      makeSvgElement("image", {
        href: createFaceImage(layout.letters, widthMm, heightMm).href,
        x: 0,
        y: 0,
        width: widthMm,
        height: heightMm,
      }),
    );
    return svg;
  }

  return null;
}

function renderSelectedDatabaseOrderItems() {
  if (!databaseOrderItemsShell) {
    return;
  }

  databaseOrderItemsShell.replaceChildren();
  const visibleOrders = getVisibleDatabaseOrders();
  const selectedOrder = getSelectedDatabaseOrder();

  if (selectedDatabaseOrderTitle) {
    renderSelectedDatabaseOrderTitle(selectedOrder);
  }
  if (selectedDatabaseOrderMeta) {
    selectedDatabaseOrderMeta.textContent = selectedOrder
      ? getDatabaseOrderMeta(selectedOrder)
      : "Select an order to review its items before adding designs to the production batch.";
  }
  if (selectedDatabaseOrderStatus) {
    selectedDatabaseOrderStatus.hidden = !selectedOrder;
    if (selectedOrder) {
      const statusDescriptor = getOrderLifecycleStatusDescriptor(selectedOrder);
      selectedDatabaseOrderStatus.className = `database-order-selected-status ${statusDescriptor.className}`;
      selectedDatabaseOrderStatus.textContent = statusDescriptor.label;
    } else {
      selectedDatabaseOrderStatus.className = "database-order-selected-status";
      selectedDatabaseOrderStatus.textContent = "";
    }
  }
  if (addSelectedOrderToBatchButton) {
    addSelectedOrderToBatchButton.disabled = !selectedOrder || !isDatabaseOrderBatchEligible(selectedOrder) || ordersDatabaseMutationInFlight;
  }
  if (skipSelectedOrderButton) {
    const showSkipOrder = Boolean(selectedOrder) && canSkipDatabaseOrder(selectedOrder);
    skipSelectedOrderButton.hidden = !showSkipOrder;
    skipSelectedOrderButton.disabled = !showSkipOrder || !canSkipDatabaseOrder(selectedOrder) || ordersDatabaseMutationInFlight;
  }
  if (reopenSelectedOrderButton) {
    const showReopenOrder = Boolean(selectedOrder) && canReopenDatabaseOrder(selectedOrder);
    reopenSelectedOrderButton.hidden = !showReopenOrder;
    reopenSelectedOrderButton.disabled = !showReopenOrder || ordersDatabaseMutationInFlight;
  }

  if (!selectedOrder) {
    const empty = document.createElement("p");
    empty.className = "note";
    empty.textContent = databaseOrdersLoading ? "Loading order items..." : "No order selected.";
    databaseOrderItemsShell.append(empty);
    return;
  }

  const items = Array.isArray(selectedOrder.items) ? selectedOrder.items : [];
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "note";
    empty.textContent = "This order has no imported items.";
    databaseOrderItemsShell.append(empty);
    return;
  }

  items.forEach((item) => {
    const savedBuild = getCopyableSavedBuild(item);
    const card = document.createElement("article");
    card.className = "database-order-item-card";

    const cardHeader = document.createElement("div");
    cardHeader.className = "database-order-item-header";

    const titleGroup = document.createElement("div");
    titleGroup.className = "database-order-item-title-group";

    const title = document.createElement("h3");
    title.textContent = "Order Item";

    const listing = document.createElement("p");
    listing.className = "database-order-item-listing";
    listing.textContent = getDatabaseOrderItemListingText(item);

    const itemStatusDescriptor = getOrderItemStatusDescriptor(item);
    const lifecycleStatus = document.createElement("p");
    lifecycleStatus.className = `database-order-item-lifecycle-status ${itemStatusDescriptor.className}`;
    lifecycleStatus.textContent = itemStatusDescriptor.label;
    lifecycleStatus.title = itemStatusDescriptor.detail;

    titleGroup.append(title, listing, lifecycleStatus);
    const customizationWarning = getOrderItemCustomizationWarning(item, alertsWorkspaceController?.flaggedItems());
    if (customizationWarning) {
      const warning = document.createElement("p");
      warning.className = "database-order-item-customization-warning";
      warning.setAttribute("role", "status");
      warning.textContent = `! ${customizationWarning.label}`;
      warning.title = customizationWarning.detail;
      titleGroup.append(warning);
    }

    const menu = document.createElement("details");
    menu.className = "workspace-tools-menu database-order-item-menu";
    const summary = document.createElement("summary");
    summary.className = "workspace-tools-toggle database-order-item-menu-toggle";
    summary.setAttribute("role", "button");
    summary.setAttribute("aria-label", "Item actions");
    const menuBody = document.createElement("div");
    menuBody.className = "workspace-tools-popover database-order-item-menu-popover";
    const menuActions = document.createElement("div");
    menuActions.className = "workspace-tools-actions";
    menuActions.setAttribute("role", "menu");
    menuActions.setAttribute("aria-label", "Order item actions");
    const menuGroup = document.createElement("div");
    menuGroup.className = "workspace-tools-group";
    menuGroup.setAttribute("aria-label", "Order item actions");
    const menuHeading = document.createElement("p");
    menuHeading.className = "workspace-tools-heading";
    menuHeading.textContent = "Order Item";

    const copyDesignButton = document.createElement("button");
    copyDesignButton.type = "button";
    copyDesignButton.textContent = "Copy Design";
    copyDesignButton.addEventListener("click", () => {
      void copyDatabaseOrderItemDesign(item, copyDesignButton);
      closeDetailsMenu(menu);
    });

    const addToBatchButton = document.createElement("button");
    addToBatchButton.type = "button";
    addToBatchButton.textContent = "Add to Acrylic Batch";
    addToBatchButton.disabled = !isDatabaseOrderItemBatchEligible(item);
    addToBatchButton.addEventListener("click", () => {
      void addDatabaseOrderItemToBatch(item, addToBatchButton);
      closeDetailsMenu(menu);
    });

    const statusActionButton = document.createElement("button");
    statusActionButton.type = "button";
    if (canReopenDatabaseOrderItem(item)) {
      statusActionButton.textContent = "Reopen Order";
      statusActionButton.addEventListener("click", () => {
        void reopenDatabaseOrderItem(item, statusActionButton);
        closeDetailsMenu(menu);
      });
    } else {
      statusActionButton.textContent = "Skip Order Item";
      statusActionButton.disabled = isDatabaseOrderItemComplete(item);
      statusActionButton.addEventListener("click", () => {
        void skipDatabaseOrderItem(item, statusActionButton);
        closeDetailsMenu(menu);
      });
    }

    [copyDesignButton, addToBatchButton, statusActionButton].forEach((button) => {
      button.className = "batch-tool-button";
      const label = document.createElement("span");
      label.className = "batch-tool-label";
      label.textContent = button.textContent;
      if (button === copyDesignButton) {
        const icon = document.createElement("span");
        icon.className = "batch-tool-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML = `<svg viewBox="0 0 24 24" focusable="false"><rect x="9" y="9" width="10" height="10" rx="2" /><path d="M7 15H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v1" /></svg>`;
        button.replaceChildren(icon, label);
      } else {
        button.replaceChildren(label);
      }
    });

    menuGroup.append(menuHeading, copyDesignButton, addToBatchButton, statusActionButton);
    menuActions.append(menuGroup);
    menuBody.append(menuActions);
    menu.append(summary, menuBody);

    cardHeader.append(titleGroup, menu);

    const listingMedia = document.createElement("div");
    listingMedia.className = "database-order-item-listing-media";

    const listingImageUrl = getDatabaseOrderItemListingImageUrl(item);
    if (listingImageUrl) {
      const listingImage = document.createElement("img");
      listingImage.className = "database-order-item-listing-image";
      listingImage.src = listingImageUrl;
      listingImage.alt = getDatabaseOrderItemListingText(item);
      listingImage.loading = "lazy";
      listingMedia.append(listingImage);
    } else {
      const listingPlaceholder = document.createElement("div");
      listingPlaceholder.className = "database-order-item-listing-image database-order-item-listing-image-placeholder";
      listingPlaceholder.setAttribute("aria-hidden", "true");
      listingPlaceholder.textContent = "No image";
      listingMedia.append(listingPlaceholder);
    }

    const status = document.createElement("p");
    status.className = "database-order-item-status";
    status.textContent = isDatabaseOrderItemSkipped(item)
      ? "Skipped"
      : item?.isInActiveBatch ? "Already in active batch" : "Not in active batch";

    const savedDesign = document.createElement("p");
    savedDesign.className = "database-order-item-saved-design";
    savedDesign.textContent = savedBuild ? "Saved design available" : "No saved design available";

    const preview = document.createElement("div");
    preview.className = "database-order-item-preview";
    preview.setAttribute("role", "img");
    preview.setAttribute("aria-label", savedBuild
      ? "Order item preview: export-ready design available"
      : "Order item preview: design needs completion");

    const previewGraphic = createDatabaseOrderItemPreviewGraphic(savedBuild);
    if (previewGraphic) {
      preview.classList.add("has-preview");
      preview.append(previewGraphic);
    } else {
      const previewLabel = document.createElement("span");
      previewLabel.className = "database-order-item-preview-label";
      previewLabel.textContent = "Preview";

      const previewStatus = document.createElement("span");
      previewStatus.className = "database-order-item-preview-status";
      previewStatus.textContent = savedBuild ? "Export-ready design available" : "Design needs completion";

      preview.append(previewLabel, previewStatus);
    }

    const cardBody = document.createElement("div");
    cardBody.className = "database-order-item-body";

    const listingColumn = document.createElement("div");
    listingColumn.className = "database-order-item-listing-column";
    listingColumn.append(listingMedia);

    const previewColumn = document.createElement("div");
    previewColumn.className = "database-order-item-preview-column";
    previewColumn.append(preview);

    const meta = document.createElement("dl");
    meta.className = "database-order-item-meta";

    const personalizationTerm = document.createElement("dt");
    personalizationTerm.textContent = "Personalization";
    const personalizationValue = document.createElement("dd");
    personalizationValue.textContent = getDatabaseOrderItemDesignText(item);

    const colorTerm = document.createElement("dt");
    colorTerm.textContent = "Color";
    const colorValue = document.createElement("dd");
    colorValue.textContent = getDatabaseOrderItemColorText(item);

    const textColorTerm = document.createElement("dt");
    textColorTerm.textContent = "Text Color";
    const textColorValue = document.createElement("dd");
    textColorValue.textContent = getDatabaseOrderItemTextColorText(item);

    const badgeReelTerm = document.createElement("dt");
    badgeReelTerm.textContent = "Badge reel";
    const badgeReelValue = document.createElement("dd");
    badgeReelValue.textContent = getDatabaseOrderItemBadgeReelTypeText(item);

    const quantityTerm = document.createElement("dt");
    quantityTerm.textContent = "Quantity";
    const quantityValue = document.createElement("dd");
    quantityValue.textContent = getDatabaseOrderItemQuantityText(item);

    const shipByTerm = document.createElement("dt");
    shipByTerm.textContent = "Ship By Date";
    const shipByValue = document.createElement("dd");
    shipByValue.textContent = formatShipByDate(item?.shipByDate) || "Not available";

    meta.append(
      personalizationTerm,
      personalizationValue,
      colorTerm,
      colorValue,
      textColorTerm,
      textColorValue,
      badgeReelTerm,
      badgeReelValue,
      quantityTerm,
      quantityValue,
      shipByTerm,
      shipByValue,
    );

    cardBody.append(listingColumn, previewColumn);
    const otherOptions = document.createElement("div");
    otherOptions.className = "unmatched-options";
    otherOptions.setAttribute("aria-label", "Other options");
    fillUnmatchedOptions(otherOptions, item.unmatchedOptions);
    card.append(cardHeader, cardBody, status, savedDesign, meta, otherOptions);
    databaseOrderItemsShell.append(card);
  });
}

async function addDatabaseOrderItemToBatch(item, button = null) {
  const orderItemId = typeof item?.id === "string" ? item.id.trim() : "";
  const batchId = requireActiveProductionBatchId();
  if (!batchId || !orderItemId || !isDatabaseOrderItemBatchEligible(item)) {
    return;
  }

  startOperationDialog({ title: "Adding Order Item", description: "Adding the selected order item to the production batch and tagging orders in ShipStation.", progressLabel: "Saving production batch item and updating ShipStation tags..." });

  if (button) {
    button.disabled = true;
    button.textContent = "Adding...";
  }
  ordersDatabaseMutationInFlight = true;
  render();

  try {
    await persistPendingProductionBatchEdits();
    const accessToken = await resolveProductionBatchMutationAccessToken();
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => addOrderItemToProductionBatch({
      batchId,
      orderItemId,
      statusFilter: databaseOrdersStatusFilterValue,
      accessToken: requestToken,
    }), accessToken);

    await refreshProductionBatchSnapshot(accessToken);
    applyAddedOrderItemsDelta(payload);
    updateWorkflowAlert(buildAddedToBatchMessage(payload), "success");
    completeBatchAdditionOperation({ title: "Order Item Added", description: buildAddedToBatchMessage(payload), metrics: [{ label: "Selected", value: 1 }, { label: "Added", value: countFromPayload(payload, "addedOrderItemCount") }, { label: "Already in batch", value: Math.max(0, 1 - countFromPayload(payload, "addedOrderItemCount")) }], shipStationTagging: payload.shipStationTagging });
  } catch (error) {
    handleOrdersMutationError(
      error,
      "Unable to add the order item to the production batch.",
      "Production batch session expired. Sign in again to continue adding orders.",
    );
    showActionOperationError(error, "Unable to add the order item to the production batch.");
  } finally {
    ordersDatabaseMutationInFlight = false;
    if (button) {
      button.disabled = !isDatabaseOrderItemBatchEligible(item);
      button.textContent = "Add to Acrylic Batch";
    }
    renderDatabaseOrdersWorkspace();
    render();
  }
}

async function updateDatabaseOrderItemStatus({
  item,
  action,
  nextFilter,
  pendingLabel,
  successMessage,
  fallbackMessage,
  button = null,
}) {
  const orderItemId = typeof item?.id === "string" ? item.id.trim() : "";
  if (!orderItemId) {
    return;
  }

  const batchId = getActiveProductionBatchId();
  if (button) {
    button.disabled = true;
    button.textContent = pendingLabel;
  }
  ordersDatabaseMutationInFlight = true;
  render();

  const syncingRemoval = action.startsWith("skip");
  if (syncingRemoval) {
    startOperationDialog({ title: "Skipping Orders", description: "Saving removals and synchronizing ShipStation tags.", progressLabel: "Updating orders and ShipStation tags..." });
    pasteSummaryDialog.addEventListener("close", () => (button?.isConnected ? button : databaseOrdersSearchInput)?.focus(), { once: true });
  }
  try {
    await persistPendingProductionBatchEdits();
    const accessToken = await resolveProductionBatchMutationAccessToken();
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => updateOrderItemLifecycleStatus({
      action,
      batchId,
      orderItemId,
      accessToken: requestToken,
    }), accessToken);

    if (nextFilter) {
      databaseOrdersStatusFilterValue = nextFilter;
      if (databaseOrdersStatusFilter) {
        databaseOrdersStatusFilter.value = nextFilter;
      }
    }
    checkedDatabaseOrderIds.clear();
    await refreshOrdersAndProductionBatch({
      payload: nextFilter ? payload : null,
      accessToken: productionBatchAccessToken,
      refreshBatch: action === "skipOrderItem",
    });
    updateWorkflowAlert(successMessage, "success");
    if (syncingRemoval && payload.shipStationTagging) {
      completeBatchAdditionOperation({ removal: true, title: "Orders Skipped", description: successMessage, metrics: [], shipStationTagging: payload.shipStationTagging });
    } else if (syncingRemoval) pasteSummaryDialog.close();
  } catch (error) {
    if (syncingRemoval) showActionOperationError(error, fallbackMessage);
    handleOrdersMutationError(
      error,
      fallbackMessage,
      "Production batch session expired. Sign in again to continue updating orders.",
    );
  } finally {
    ordersDatabaseMutationInFlight = false;
    renderDatabaseOrdersWorkspace();
    render();
  }
}

async function skipDatabaseOrderItem(item, button = null) {
  if (isDatabaseOrderItemSkipped(item) || isDatabaseOrderItemComplete(item)) {
    return;
  }

  const confirmed = await showConfirmationDialog({
    title: "Skip Order Item?",
    description: item?.isInActiveBatch
      ? "This order item is in the active production batch. Remove it from the batch and skip this order item?"
      : "Skip this order item? It will not be added to a production batch.",
    confirmLabel: "Skip Order Item",
    cancelLabel: "Keep Open",
  });
  if (!confirmed) {
    return;
  }

  await updateDatabaseOrderItemStatus({
    item,
    action: "skipOrderItem",
    nextFilter: null,
    pendingLabel: "Skipping...",
    successMessage: "Order skipped.",
    fallbackMessage: "Unable to skip the order.",
    button,
  });
}

async function reopenDatabaseOrderItem(item, button = null) {
  if (!canReopenDatabaseOrderItem(item)) {
    return;
  }

  await updateDatabaseOrderItemStatus({
    item,
    action: "reopenOrderItem",
    nextFilter: "open",
    pendingLabel: "Reopening...",
    successMessage: "Order reopened.",
    fallbackMessage: "Unable to reopen the order.",
    button,
  });
}

async function updateDatabaseOrderStatus({
  order,
  action,
  nextFilter,
  pendingLabel,
  successMessage,
  fallbackMessage,
  button = null,
}) {
  const orderId = typeof order?.id === "string" ? order.id.trim() : "";
  if (!orderId) {
    return;
  }

  const batchId = getActiveProductionBatchId();
  if (button) {
    button.disabled = true;
    setBatchActionLabel(button, pendingLabel);
  }
  ordersDatabaseMutationInFlight = true;
  render();

  const syncingRemoval = action.startsWith("skip");
  if (syncingRemoval) {
    startOperationDialog({ title: "Skipping Orders", description: "Saving removals and synchronizing ShipStation tags.", progressLabel: "Updating orders and ShipStation tags..." });
    pasteSummaryDialog.addEventListener("close", () => (button?.isConnected ? button : databaseOrdersSearchInput)?.focus(), { once: true });
  }
  try {
    await persistPendingProductionBatchEdits();
    const accessToken = await resolveProductionBatchMutationAccessToken();
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => updateOrderItemLifecycleStatus({
      action,
      batchId,
      orderId,
      accessToken: requestToken,
    }), accessToken);

    if (nextFilter) {
      databaseOrdersStatusFilterValue = nextFilter;
      if (databaseOrdersStatusFilter) {
        databaseOrdersStatusFilter.value = nextFilter;
      }
    }
    checkedDatabaseOrderIds.clear();
    await refreshOrdersAndProductionBatch({
      payload: nextFilter ? payload : null,
      accessToken: productionBatchAccessToken,
      refreshBatch: action === "skipOrder",
    });
    updateWorkflowAlert(successMessage, "success");
    if (syncingRemoval && payload.shipStationTagging) {
      completeBatchAdditionOperation({ removal: true, title: "Orders Skipped", description: successMessage, metrics: [], shipStationTagging: payload.shipStationTagging });
    } else if (syncingRemoval) pasteSummaryDialog.close();
  } catch (error) {
    if (syncingRemoval) showActionOperationError(error, fallbackMessage);
    handleOrdersMutationError(
      error,
      fallbackMessage,
      "Production batch session expired. Sign in again to continue updating orders.",
    );
  } finally {
    ordersDatabaseMutationInFlight = false;
    if (button) {
      setBatchActionLabel(button, action === "skipOrder" ? "Skip Order" : "Reopen Order");
    }
    renderDatabaseOrdersWorkspace();
    render();
  }
}

async function skipSelectedDatabaseOrder() {
  const selectedOrder = getSelectedDatabaseOrder();
  if (!canSkipDatabaseOrder(selectedOrder)) {
    return;
  }

  const confirmed = await showConfirmationDialog({
    title: "Skip Order?",
    description: hasDatabaseOrderItemsInActiveBatch(selectedOrder)
      ? "Some order items are in the active production batch. Remove the open order items from the batch and skip them? Completed items will be preserved."
      : "Skip the open items in this order? Completed and previously skipped items will be preserved.",
    confirmLabel: "Skip Order",
    cancelLabel: "Keep Open",
  });
  if (!confirmed) {
    return;
  }

  await updateDatabaseOrderStatus({
    order: selectedOrder,
    action: "skipOrder",
    nextFilter: null,
    pendingLabel: "Skipping...",
    successMessage: "Order skipped.",
    fallbackMessage: "Unable to skip the order.",
    button: skipSelectedOrderButton,
  });
}

async function reopenSelectedDatabaseOrder() {
  const selectedOrder = getSelectedDatabaseOrder();
  if (!canReopenDatabaseOrder(selectedOrder)) {
    return;
  }

  await updateDatabaseOrderStatus({
    order: selectedOrder,
    action: "reopenOrder",
    nextFilter: "open",
    pendingLabel: "Reopening...",
    successMessage: "Order reopened.",
    fallbackMessage: "Unable to reopen the order.",
    button: reopenSelectedOrderButton,
  });
}

async function updateCheckedDatabaseOrdersStatus({
  action,
  nextFilter,
  pendingLabel,
  successMessage,
  fallbackMessage,
  button,
  filterOrder,
}) {
  const selectedOrders = getVisibleCheckedDatabaseOrders().filter(filterOrder);
  const orderIds = selectedOrders.map((order) => order.id);
  if (!orderIds.length) {
    updateWorkflowAlert("Select one or more matching orders first.", "error");
    return;
  }

  const batchId = getActiveProductionBatchId();
  if (button) {
    button.disabled = true;
    setBatchActionLabel(button, pendingLabel);
  }
  ordersDatabaseMutationInFlight = true;
  render();

  const syncingRemoval = action.startsWith("skip");
  if (syncingRemoval) {
    startOperationDialog({ title: "Skipping Orders", description: "Saving removals and synchronizing ShipStation tags.", progressLabel: "Updating orders and ShipStation tags..." });
    pasteSummaryDialog.addEventListener("close", () => (button?.isConnected ? button : databaseOrdersSearchInput)?.focus(), { once: true });
  }
  try {
    await persistPendingProductionBatchEdits();
    const accessToken = await resolveProductionBatchMutationAccessToken();
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => updateOrderItemLifecycleStatus({
      action,
      batchId,
      orderIds,
      accessToken: requestToken,
    }), accessToken);

    if (orderIds.includes(selectedDatabaseOrderId)) {
      databaseOrderDetailGeneration += 1;
    }
    if (nextFilter) {
      databaseOrdersStatusFilterValue = nextFilter;
      if (databaseOrdersStatusFilter) {
        databaseOrdersStatusFilter.value = nextFilter;
      }
    }
    checkedDatabaseOrderIds.clear();
    if (nextFilter) {
      databaseOrdersMutationVersion += 1;
      invalidateDatabaseOrders();
      await loadDatabaseOrders({ force: true });
    } else {
      applyOrderItemsStatusDelta(payload);
      void batchUnitCounts.refresh();
    }
    updateWorkflowAlert(successMessage, "success");
    if (syncingRemoval && payload.shipStationTagging) {
      completeBatchAdditionOperation({ removal: true, title: "Orders Skipped", description: successMessage, metrics: [], shipStationTagging: payload.shipStationTagging });
    } else if (syncingRemoval) pasteSummaryDialog.close();
  } catch (error) {
    if (syncingRemoval) showActionOperationError(error, fallbackMessage);
    handleOrdersMutationError(
      error,
      fallbackMessage,
      "Production batch session expired. Sign in again to continue updating orders.",
    );
  } finally {
    ordersDatabaseMutationInFlight = false;
    if (button) {
      setBatchActionLabel(button, action === "skipOrders" ? "Skip Orders" : "Reopen Orders");
    }
    renderDatabaseOrdersWorkspace();
    render();
  }
}

async function skipCheckedDatabaseOrders() {
  const selectedOrders = getVisibleCheckedDatabaseOrders().filter(canSkipDatabaseOrder);
  if (!selectedOrders.length) {
    updateWorkflowAlert("Select one or more open orders before skipping them.", "error");
    return;
  }

  const confirmed = await showConfirmationDialog({
    title: "Skip Orders?",
    description: selectedOrders.some(hasDatabaseOrderItemsInActiveBatch)
      ? "Some selected order items are in the active production batch. Remove the open order items from the batch and skip them? Completed items will be preserved."
      : "Skip the open items in the selected orders? Completed and previously skipped items will be preserved.",
    confirmLabel: "Skip Orders",
    cancelLabel: "Keep Open",
  });
  if (!confirmed) {
    return;
  }

  await updateCheckedDatabaseOrdersStatus({
    action: "skipOrders",
    nextFilter: null,
    pendingLabel: "Skipping...",
    successMessage: "Orders skipped.",
    fallbackMessage: "Unable to skip the selected orders.",
    button: skipCheckedOrdersButton,
    filterOrder: canSkipDatabaseOrder,
  });
}

async function reopenCheckedDatabaseOrders() {
  const selectedOrders = getVisibleCheckedDatabaseOrders().filter(canReopenDatabaseOrder);
  if (!selectedOrders.length) {
    updateWorkflowAlert("Select one or more completed or skipped orders before reopening them.", "error");
    return;
  }

  await updateCheckedDatabaseOrdersStatus({
    action: "reopenOrders",
    nextFilter: "open",
    pendingLabel: "Reopening...",
    successMessage: "Orders reopened.",
    fallbackMessage: "Unable to reopen the selected orders.",
    button: reopenCheckedOrdersButton,
    filterOrder: canReopenDatabaseOrder,
  });
}

async function addCheckedDatabaseOrdersToBatch() {
  const batchId = requireActiveProductionBatchId();
  if (!batchId) {
    return;
  }

  const checkedOrderIds = new Set(getCheckedOrderIdsForBulkAction(checkedDatabaseOrderIds));
  const batchEligibleOrderIds = new Set(
    getVisibleDatabaseOrders()
      .filter(isDatabaseOrderBatchEligible)
      .map((order) => order.id),
  );
  const orderIds = getVisibleDatabaseOrders()
    .map((order) => order.id)
    .filter((orderId) => checkedOrderIds.has(orderId) && batchEligibleOrderIds.has(orderId));
  if (!orderIds.length) {
    updateWorkflowAlert("Select one or more orders before adding them to the production batch.", "error");
    return;
  }
  const checkedOrders = getVisibleDatabaseOrders().filter((order) => orderIds.includes(order.id));
  if (!(await confirmProductionMethodForBatch(checkedOrders, "acrylic"))) return;

  startOperationDialog({ title: "Adding Orders", description: `Adding ${orderIds.length} selected order${orderIds.length === 1 ? "" : "s"} to the production batch and tagging orders in ShipStation.`, progressLabel: "Saving production batch items and updating ShipStation tags..." });
  addCheckedOrdersToBatchButton.disabled = true;
  setBatchActionLabel(addCheckedOrdersToBatchButton, "Adding...");
  ordersDatabaseMutationInFlight = true;
  render();

  try {
    await persistPendingProductionBatchEdits();
    const accessToken = await resolveProductionBatchMutationAccessToken();
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => addOrdersToProductionBatch({
      batchId,
      orderIds,
      statusFilter: databaseOrdersStatusFilterValue,
      accessToken: requestToken,
    }), accessToken);
    const nextCheckedOrderIds = new Set(
      [...checkedDatabaseOrderIds].filter((orderId) => !orderIds.includes(orderId)),
    );

    await refreshProductionBatchSnapshot(accessToken);
    applyAddedOrderItemsDelta(payload);
    checkedDatabaseOrderIds = nextCheckedOrderIds;
    renderDatabaseOrdersWorkspace();
    updateWorkflowAlert(buildAddedToBatchMessage(payload), "success");
    completeBatchAdditionOperation({ title: "Orders Added", description: buildAddedToBatchMessage(payload), metrics: [{ label: "Selected", value: orderIds.length }, { label: "Added", value: countFromPayload(payload, "addedOrderItemCount") }, { label: "Already in batch", value: Math.max(0, orderIds.length - countFromPayload(payload, "addedOrderItemCount")) }], shipStationTagging: payload.shipStationTagging });
  } catch (error) {
    handleOrdersMutationError(
      error,
      "Unable to add checked orders to the production batch.",
      "Production batch session expired. Sign in again to continue adding orders.",
    );
    showActionOperationError(error, "Unable to add checked orders to the production batch.");
  } finally {
    ordersDatabaseMutationInFlight = false;
    setBatchActionLabel(addCheckedOrdersToBatchButton, "Add Checked to Acrylic Batch");
    renderDatabaseOrdersWorkspace();
    render();
  }
}

/** True when every item in the order resolves to the given production method (no mixed or unknown items). */
function isDatabaseOrderOnlyProductionMethod(order, method) {
  const items = getDatabaseOrderItems(order);
  return items.length > 0 && items.every((item) => getDatabaseOrderItemProduction(item).method === method);
}

function isDatabaseOrderPrintedBatchEligible(order) {
  return getDatabaseOrderItems(order).some((item) => Boolean(item?.id) && !item?.isInPrintedBatch && (item?.status ?? "open") === "open");
}

/** Asks before adding orders whose tag or listing says the other method. */
async function confirmProductionMethodForBatch(orders, method) {
  const other = method === "printed" ? "acrylic" : "printed";
  const mismatched = orders.filter((order) => getDatabaseOrderItems(order)
    .some((item) => getDatabaseOrderItemProduction(item).method === other));
  if (!mismatched.length) return true;
  const numbers = mismatched.map(getDatabaseOrderNumber).slice(0, 6).join(", ");
  return showConfirmationDialog({
    title: "Production Method Differs",
    description: `${mismatched.length} selected order${mismatched.length === 1 ? " is" : "s are"} marked ${PRODUCTION_METHOD_LABELS[other].toLowerCase()} (${numbers}${mismatched.length > 6 ? ", ..." : ""}). Add ${mismatched.length === 1 ? "it" : "them"} to the ${method === "printed" ? "3D printed" : "acrylic"} batch anyway?`,
    confirmLabel: "Add Anyway",
  });
}

async function addCheckedDatabaseOrdersToPrintedBatch() {
  const batchId = getPrintedProductionBatchId();
  if (!batchId) {
    updateWorkflowAlert("Error: the 3D printed batch is not available. Reload the page and try again.", "error");
    return;
  }
  const orders = getVisibleDatabaseOrders()
    .filter((order) => checkedDatabaseOrderIds.has(order.id) && isDatabaseOrderPrintedBatchEligible(order));
  if (!orders.length) {
    updateWorkflowAlert("Select one or more open orders that are not already in the 3D printed batch.", "error");
    return;
  }
  if (!(await confirmProductionMethodForBatch(orders, "printed"))) return;

  const orderIds = orders.map((order) => order.id);
  startOperationDialog({ title: "Adding Orders", description: `Adding ${orderIds.length} selected order${orderIds.length === 1 ? "" : "s"} to the 3D printed batch and tagging orders in ShipStation.`, progressLabel: "Saving 3D printed batch items and updating ShipStation tags..." });
  addCheckedOrdersToPrintedBatchButton.disabled = true;
  setBatchActionLabel(addCheckedOrdersToPrintedBatchButton, "Adding...");
  ordersDatabaseMutationInFlight = true;
  try {
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => addOrdersToProductionBatch({
      batchId,
      orderIds,
      statusFilter: databaseOrdersStatusFilterValue,
      accessToken: requestToken,
    }), productionBatchAccessToken);
    checkedDatabaseOrderIds = new Set([...checkedDatabaseOrderIds].filter((orderId) => !orderIds.includes(orderId)));
    const added = countFromPayload(payload, "addedOrderItemCount");
    const description = `Added ${added} item${added === 1 ? "" : "s"} to the 3D printed batch. Open 3D Printed Batch to choose designs and download STEP files.`;
    completeBatchAdditionOperation({ title: "Orders Added", description, metrics: [{ label: "Selected", value: orderIds.length }, { label: "Added", value: added }], shipStationTagging: payload.shipStationTagging });
    invalidateDatabaseOrders();
    await loadDatabaseOrders({ force: true });
  } catch (error) {
    handleOrdersMutationError(
      error,
      "Unable to add checked orders to the 3D printed batch.",
      "Production batch session expired. Sign in again to continue adding orders.",
    );
    showActionOperationError(error, "Unable to add checked orders to the 3D printed batch.");
  } finally {
    ordersDatabaseMutationInFlight = false;
    setBatchActionLabel(addCheckedOrdersToPrintedBatchButton, "Add Checked to 3D Printed Batch");
    renderDatabaseOrdersWorkspace();
  }
}

const AUTO_BATCH_LABELS = { acrylic: "Acrylic Batch", printed: "3D Printed Batch" };

function listAutoBatchOrders(entry) {
  const shown = Array.isArray(entry?.orders) ? entry.orders : [];
  const more = Math.max(0, (Number(entry?.orderCount) || 0) - shown.length);
  return `${shown.join(", ")}${more ? `, and ${more} more` : ""}`;
}

function describeAutoBatchSkips(result) {
  const parts = [];
  if (result?.skippedUnknown?.orderCount) {
    parts.push(`Skipped ${result.skippedUnknown.orderCount} order${result.skippedUnknown.orderCount === 1 ? "" : "s"} with no production type (${listAutoBatchOrders(result.skippedUnknown)}). Add a ShipStation production tag or set the listing's production method, then run Auto Batch again.`);
  }
  if (result?.skippedNoBatch?.orderCount) {
    parts.push(`Skipped ${result.skippedNoBatch.orderCount} order${result.skippedNoBatch.orderCount === 1 ? "" : "s"} because their production batch is not open (${listAutoBatchOrders(result.skippedNoBatch)}).`);
  }
  return parts.join(" ");
}

/** Combines the acrylic and 3D printed tagging results into one for the summary. */
function mergeAutoBatchTagging(tagging) {
  const results = ["acrylic", "printed"].map((method) => tagging?.[method]).filter(Boolean);
  if (!results.length) return null;
  return {
    status: results.every((result) => result.status === "success") ? "success" : "warning",
    message: results.map((result) => result.message).filter(Boolean).join(" "),
    taggedOrders: results.reduce((sum, result) => sum + (Number(result.taggedOrders) || 0), 0),
    removedTags: results.reduce((sum, result) => sum + (Number(result.removedTags) || 0), 0),
    unmatchedOrders: [...new Set(results.flatMap((result) => result.unmatchedOrders || []))],
    failures: results.flatMap((result) => result.failures || []),
  };
}

/**
 * Auto Batch: adds the open items of the checked orders that are not in a
 * batch to the batch for their production type. Plans first (read only), warns when a target batch
 * already holds items, then adds and shows a summary.
 */
async function autoBatchDatabaseOrders() {
  if (autoBatchInFlight || ordersDatabaseMutationInFlight) return;
  ordersToolsMenu?.removeAttribute("open");
  const acrylicBatchId = getActiveProductionBatchId();
  const printedBatchId = getPrintedProductionBatchId();
  if (!acrylicBatchId && !printedBatchId) {
    updateWorkflowAlert("Error: no production batch is open. Reload the page and try again.", "error");
    return;
  }
  const orderIds = getVisibleCheckedDatabaseOrders().filter(canSkipDatabaseOrder).map((order) => order.id);
  if (!orderIds.length) {
    updateWorkflowAlert("Error: check one or more open orders before using Auto Batch.", "error");
    return;
  }

  autoBatchInFlight = true;
  ordersDatabaseMutationInFlight = true;
  setBatchActionLabel(autoBatchOrdersButton, "Auto Batching...");
  renderDatabaseOrdersWorkspace();
  startOperationDialog({ title: "Auto Batch", description: `Checking ${orderIds.length} checked order${orderIds.length === 1 ? "" : "s"} for items that are not in a batch.`, progressLabel: "Checking orders and production batches..." });
  try {
    await persistPendingProductionBatchEdits();
    const accessToken = await resolveProductionBatchMutationAccessToken();
    const plan = await runProductionBatchRequestWithSessionRefresh((requestToken) => autoBatchOrders({
      acrylicBatchId, printedBatchId, orderIds, execute: false, accessToken: requestToken,
    }), accessToken);

    const methods = ["acrylic", "printed"].filter((method) => plan?.[method]?.itemCount > 0);
    if (!methods.length) {
      const skips = describeAutoBatchSkips(plan);
      completeOperationDialog({
        title: "Auto Batch: Nothing to Add",
        description: `None of the checked orders have open items with a production type that are not already in a batch.${skips ? ` ${skips}` : ""}`,
        metrics: [
          { label: "Skipped, no production type", value: plan?.skippedUnknown?.orderCount },
          { label: "Skipped, batch not open", value: plan?.skippedNoBatch?.orderCount },
        ].filter((metric) => metric.value),
      });
      return;
    }

    const occupied = methods.filter((method) => plan[method].existingItemCount > 0);
    if (occupied.length) {
      closeWorkingOperationDialog();
      const details = occupied
        .map((method) => `the ${AUTO_BATCH_LABELS[method]} already has ${plan[method].existingItemCount} item${plan[method].existingItemCount === 1 ? "" : "s"}`)
        .join(" and ");
      const confirmed = await showConfirmationDialog({
        title: "Batch Not Empty",
        description: `Warning: ${details.charAt(0).toUpperCase()}${details.slice(1)}. Auto Batch will add the new orders alongside ${occupied.length === 1 ? "them" : "those items"}. Continue?`,
        confirmLabel: "Continue Auto Batch",
      });
      if (!confirmed) return;
      startOperationDialog({ title: "Auto Batch", description: "Adding orders to their production batches.", progressLabel: "Saving batch items..." });
    }

    updateOperationProgress("Adding orders to their production batches and updating ShipStation tags...");
    const result = await runProductionBatchRequestWithSessionRefresh((requestToken) => autoBatchOrders({
      acrylicBatchId, printedBatchId, orderIds, execute: true, accessToken: requestToken,
    }), accessToken);

    const acrylicAdded = countFromPayload(result, "addedAcrylicItemCount");
    const printedAdded = countFromPayload(result, "addedPrintedItemCount");
    if (acrylicAdded) await refreshProductionBatchSnapshot(accessToken);
    invalidateDatabaseOrders();
    checkedDatabaseOrderIds = new Set([...checkedDatabaseOrderIds].filter((orderId) => !orderIds.includes(orderId)));
    await loadDatabaseOrders({ force: true });

    const added = [
      acrylicAdded ? `${result.acrylic.orderCount} order${result.acrylic.orderCount === 1 ? "" : "s"} (${acrylicAdded} item${acrylicAdded === 1 ? "" : "s"}) to the Acrylic Batch` : "",
      printedAdded ? `${result.printed.orderCount} order${result.printed.orderCount === 1 ? "" : "s"} (${printedAdded} item${printedAdded === 1 ? "" : "s"}) to the 3D Printed Batch` : "",
    ].filter(Boolean).join(" and ");
    const skips = describeAutoBatchSkips(result);
    completeBatchAdditionOperation({
      title: "Auto Batch Complete",
      description: `${added ? `Added ${added}.` : "No orders were added; they were already batched."}${skips ? ` ${skips}` : ""}`,
      metrics: [
        { label: "Acrylic orders added", value: acrylicAdded ? result.acrylic.orderCount : 0 },
        { label: "3D printed orders added", value: printedAdded ? result.printed.orderCount : 0 },
        { label: "Skipped, no production type", value: result.skippedUnknown?.orderCount },
        ...(result.skippedNoBatch?.orderCount ? [{ label: "Skipped, batch not open", value: result.skippedNoBatch.orderCount }] : []),
      ],
      shipStationTagging: mergeAutoBatchTagging(result.shipStationTagging),
    });
  } catch (error) {
    handleOrdersMutationError(
      error,
      "Unable to auto batch orders.",
      "Production batch session expired. Sign in again to continue.",
    );
    showActionOperationError(error, "Unable to auto batch orders. No changes were made unless the summary says otherwise; reload Orders to check, then try again.");
  } finally {
    autoBatchInFlight = false;
    ordersDatabaseMutationInFlight = false;
    setBatchActionLabel(autoBatchOrdersButton, "Auto Batch");
    renderDatabaseOrdersWorkspace();
  }
}

async function addSelectedDatabaseOrderToBatch() {
  const selectedOrder = getSelectedDatabaseOrder();
  const orderId = typeof selectedOrder?.id === "string" ? selectedOrder.id.trim() : "";
  const batchId = requireActiveProductionBatchId();
  if (!batchId || !orderId || !isDatabaseOrderBatchEligible(selectedOrder)) {
    return;
  }

  startOperationDialog({ title: "Adding Order", description: "Adding the selected order to the production batch and tagging orders in ShipStation.", progressLabel: "Saving production batch items and updating ShipStation tags..." });

  if (addSelectedOrderToBatchButton) {
    addSelectedOrderToBatchButton.disabled = true;
    setBatchActionLabel(addSelectedOrderToBatchButton, "Adding...");
  }
  ordersDatabaseMutationInFlight = true;
  render();

  try {
    await persistPendingProductionBatchEdits();
    const accessToken = await resolveProductionBatchMutationAccessToken();
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => addOrdersToProductionBatch({
      batchId,
      orderIds: [orderId],
      statusFilter: databaseOrdersStatusFilterValue,
      accessToken: requestToken,
    }), accessToken);

    await refreshProductionBatchSnapshot(accessToken);
    applyAddedOrderItemsDelta(payload);
    selectedOrderActionsMenu?.removeAttribute("open");
    updateWorkflowAlert(buildAddedToBatchMessage(payload), "success");
    completeBatchAdditionOperation({ title: "Order Added", description: buildAddedToBatchMessage(payload), metrics: [{ label: "Selected", value: 1 }, { label: "Added", value: countFromPayload(payload, "addedOrderItemCount") }, { label: "Already in batch", value: Math.max(0, 1 - countFromPayload(payload, "addedOrderItemCount")) }], shipStationTagging: payload.shipStationTagging });
  } catch (error) {
    handleOrdersMutationError(
      error,
      "Unable to add the selected order to the production batch.",
      "Production batch session expired. Sign in again to continue adding orders.",
    );
    showActionOperationError(error, "Unable to add the selected order to the production batch.");
  } finally {
    ordersDatabaseMutationInFlight = false;
    if (addSelectedOrderToBatchButton) {
      setBatchActionLabel(addSelectedOrderToBatchButton, "Add to Acrylic Batch");
    }
    renderDatabaseOrdersWorkspace();
    render();
  }
}

async function copyDatabaseOrderItemDesign(item, button = null) {
  const savedBuild = getCopyableSavedBuild(item);
  if (!savedBuild) {
    updateWorkflowAlert("Complete and save this design before copying.", "error");
    return;
  }

  if (!canCopySvgToClipboard()) {
    updateWorkflowAlert("Clipboard copy is not available in this browser context.", "error");
    return;
  }

  if (button) {
    setCopyButtonWorking(button, "Copying...");
    button.disabled = true;
  }
  let copied = false;

  try {
    const svgSourcePromise = requestSvgSource({
      layout: buildExportPayload(savedBuild.layout, savedBuild.analysis, item?.source, item?.design),
    });
    await copySvgSourceToClipboard(svgSourcePromise);
    copied = true;
    updateWorkflowAlert("Copied design SVG to the clipboard.", "success");
  } catch (error) {
    updateWorkflowAlert(
      error instanceof Error ? error.message : "Unable to copy the design SVG.",
      "error",
    );
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      if (copied) {
        showCopyButtonSuccess(button, "Copy Design");
      } else {
        resetCopyButtonState(button, "Copy Design");
      }
    }
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function captureElementScrollState(element) {
  if (!(element instanceof HTMLElement)) {
    return null;
  }

  return {
    left: element.scrollLeft,
    top: element.scrollTop,
  };
}

function restoreElementScrollState(element, state) {
  if (!(element instanceof HTMLElement) || !state) {
    return;
  }

  element.scrollLeft = state.left;
  element.scrollTop = state.top;
}

function captureSelectionScrollState() {
  return {
    pageLeft: window.scrollX,
    pageTop: window.scrollY,
    batch: captureElementScrollState(orderList),
  };
}

function restoreSelectionScrollState(state) {
  if (!state) {
    return;
  }

  restoreElementScrollState(orderList, state.batch);
  window.scrollTo(state.pageLeft, state.pageTop);
}

function updateZoom(nextZoom, anchor = null) {
  const previousZoom = zoom;
  zoom = clamp(nextZoom, 0.4, 14);

  if (lastLayout) {
    preview.style.setProperty("--preview-width", `${lastLayout.previewWidthMm * PX_PER_MM * zoom}px`);
    preview.style.setProperty("--preview-height", `${lastLayout.previewHeightMm * PX_PER_MM * zoom}px`);
  } else {
    preview.style.setProperty("--preview-width", `${DEFAULT_PREVIEW_WIDTH_MM * PX_PER_MM * zoom}px`);
    preview.style.setProperty("--preview-height", `${DEFAULT_PREVIEW_HEIGHT_MM * PX_PER_MM * zoom}px`);
  }

  if (anchor && previousZoom !== zoom) {
    const ratio = zoom / previousZoom;
    previewPanel.scrollLeft = (previewPanel.scrollLeft + anchor.x) * ratio - anchor.x;
    previewPanel.scrollTop = (previewPanel.scrollTop + anchor.y) * ratio - anchor.y;
  } else {
    queueMicrotask(() => {
      centerPreviewViewport();
    });
  }
}

function getPreviewFitRegionMm() {
  const { previewBoxX, previewBoxY, guide } = lastLayout;
  const { top, right, bottom, left } = PREVIEW_FIT_INSETS_MM;
  // Size guide "None" has no box: fit the design itself.
  const regionWidthMm = guide.isNone ? lastLayout.widthMm || 0 : guide.maxWidthMm;
  const regionHeightMm = guide.isNone ? lastLayout.heightMm || 0 : guide.maxHeightMm;
  return {
    x: previewBoxX - left,
    y: previewBoxY - top,
    width: regionWidthMm + left + right,
    height: regionHeightMm + top + bottom,
  };
}

/** Shrinks the preview until the guide and its labels fit the panel, unless the operator chose a zoom. */
function updateAutomaticZoom() {
  if (previewZoomIsManual || !lastLayout?.guide || !previewPanel.clientWidth || !previewPanel.clientHeight) {
    updateZoom(zoom);
    return;
  }

  const region = getPreviewFitRegionMm();
  updateZoom(Math.min(
    DEFAULT_ZOOM,
    previewPanel.clientWidth / (region.width * PX_PER_MM),
    previewPanel.clientHeight / (region.height * PX_PER_MM),
  ));
}

function centerPreviewViewport() {
  if (!previewZoomIsManual && lastLayout?.guide) {
    const region = getPreviewFitRegionMm();
    const scale = PX_PER_MM * zoom;
    const panelRect = previewPanel.getBoundingClientRect();
    const previewRect = preview.getBoundingClientRect();
    previewPanel.scrollLeft += previewRect.left - panelRect.left + (region.x + region.width / 2) * scale - panelRect.width / 2;
    previewPanel.scrollTop += previewRect.top - panelRect.top + (region.y + region.height / 2) * scale - panelRect.height / 2;
    return;
  }

  const hasLayout = Boolean(lastLayout);
  const previewWidthMm = hasLayout ? lastLayout.previewWidthMm : DEFAULT_PREVIEW_WIDTH_MM;
  const previewHeightMm = hasLayout ? lastLayout.previewHeightMm : DEFAULT_PREVIEW_HEIGHT_MM;
  const previewBoxX = hasLayout
    ? lastLayout.previewBoxX
    : (DEFAULT_PREVIEW_WIDTH_MM - PREVIEW_LABEL_RIGHT_MM - PREVIEW_BOX_WIDTH_MM) / 2;
  const previewBoxY = hasLayout
    ? lastLayout.previewBoxY
    : (DEFAULT_PREVIEW_HEIGHT_MM - PREVIEW_BOX_HEIGHT_MM) / 2;
  const guideCenterX = (previewBoxX + PREVIEW_BOX_WIDTH_MM / 2) * PX_PER_MM * zoom;
  const guideCenterY = (previewBoxY + PREVIEW_BOX_HEIGHT_MM / 2) * PX_PER_MM * zoom;
  const maxScrollLeft = Math.max(0, previewWidthMm * PX_PER_MM * zoom - previewPanel.clientWidth);
  const maxScrollTop = Math.max(0, previewHeightMm * PX_PER_MM * zoom - previewPanel.clientHeight);

  previewPanel.scrollLeft = clamp(guideCenterX - previewPanel.clientWidth / 2, 0, maxScrollLeft);
  previewPanel.scrollTop = clamp(guideCenterY - previewPanel.clientHeight / 2, 0, maxScrollTop);
}

function startPreviewMiddlePan(event) {
  if (event.button !== 1) {
    return;
  }

  event.preventDefault();
  previewMiddlePan = {
    clientX: event.clientX,
    clientY: event.clientY,
  };
  previewPanel.classList.add("is-middle-panning");
}

function updatePreviewMiddlePan(event) {
  if (!previewMiddlePan) {
    return;
  }

  const deltaX = event.clientX - previewMiddlePan.clientX;
  const deltaY = event.clientY - previewMiddlePan.clientY;
  previewPanel.scrollLeft -= deltaX;
  previewPanel.scrollTop -= deltaY;
  previewMiddlePan.clientX = event.clientX;
  previewMiddlePan.clientY = event.clientY;
}

function endPreviewMiddlePan() {
  if (!previewMiddlePan) {
    return;
  }

  previewMiddlePan = null;
  previewPanel.classList.remove("is-middle-panning");
}

function getPreviewPinchPoints() {
  return Array.from(previewTouchPointers.entries())
    .sort(([leftId], [rightId]) => leftId - rightId)
    .slice(0, 2)
    .map(([, point]) => point);
}

function measurePreviewPinch(points) {
  const [first, second] = points;
  const deltaX = second.clientX - first.clientX;
  const deltaY = second.clientY - first.clientY;
  const distance = Math.hypot(deltaX, deltaY);
  const panelRect = previewPanel.getBoundingClientRect();

  return {
    distance,
    anchor: {
      x: ((first.clientX + second.clientX) / 2) - panelRect.left,
      y: ((first.clientY + second.clientY) / 2) - panelRect.top,
    },
  };
}

function updatePreviewPinchState() {
  const points = getPreviewPinchPoints();
  if (points.length < 2) {
    previewPinchState = null;
    return;
  }

  const nextPinch = measurePreviewPinch(points);
  if (nextPinch.distance <= 0) {
    previewPinchState = null;
    return;
  }

  if (previewPinchState) {
    previewZoomIsManual = true;
    updateZoom(zoom * (nextPinch.distance / previewPinchState.distance), nextPinch.anchor);
  }

  previewPinchState = nextPinch;
}

function startPreviewTouchPan(event) {
  previewTouchPan = {
    pointerId: event.pointerId,
    clientX: event.clientX,
    clientY: event.clientY,
  };
}

function updatePreviewTouchPan(event) {
  if (!previewTouchPan || previewTouchPan.pointerId !== event.pointerId) {
    return;
  }

  const deltaX = event.clientX - previewTouchPan.clientX;
  const deltaY = event.clientY - previewTouchPan.clientY;
  previewPanel.scrollLeft -= deltaX;
  previewPanel.scrollTop -= deltaY;
  previewTouchPan.clientX = event.clientX;
  previewTouchPan.clientY = event.clientY;
}

function handlePreviewPointerDown(event) {
  if (event.pointerType !== "touch") {
    return;
  }

  event.preventDefault();
  previewTouchPointers.set(event.pointerId, {
    clientX: event.clientX,
    clientY: event.clientY,
  });
  if (typeof previewPanel.setPointerCapture === "function") {
    previewPanel.setPointerCapture(event.pointerId);
  }
  if (previewTouchPointers.size === 1) {
    startPreviewTouchPan(event);
  } else {
    previewTouchPan = null;
  }
  updatePreviewPinchState();
}

function handlePreviewPointerMove(event) {
  if (event.pointerType !== "touch" || !previewTouchPointers.has(event.pointerId)) {
    return;
  }

  event.preventDefault();
  const previousPoint = previewTouchPointers.get(event.pointerId);
  previewTouchPointers.set(event.pointerId, {
    clientX: event.clientX,
    clientY: event.clientY,
  });
  if (!previewTouchPan && previewTouchPointers.size === 1 && previousPoint) {
    previewTouchPan = {
      pointerId: event.pointerId,
      clientX: previousPoint.clientX,
      clientY: previousPoint.clientY,
    };
  }
  updatePreviewTouchPan(event);
  updatePreviewPinchState();
}

function endPreviewPointerGesture(event) {
  if (event.pointerType !== "touch") {
    return;
  }

  previewTouchPointers.delete(event.pointerId);
  if (
    typeof previewPanel.hasPointerCapture === "function"
    && typeof previewPanel.releasePointerCapture === "function"
    && previewPanel.hasPointerCapture(event.pointerId)
  ) {
    previewPanel.releasePointerCapture(event.pointerId);
  }
  if (previewTouchPan?.pointerId === event.pointerId) {
    previewTouchPan = null;
  }
  updatePreviewPinchState();
}

function renderPreviewGuideOnly() {
  const selectedGuide = resolveBoundingSizePreset(boundingSizePresetInput?.value || DEFAULT_BOUNDING_SIZE_PRESET_ID);
  // "None" draws no guide but keeps the empty preview its usual size.
  const guide = selectedGuide.isNone ? resolveBoundingSizePreset(DEFAULT_BOUNDING_SIZE_PRESET_ID) : selectedGuide;
  const previewWidthMm = guide.maxWidthMm + PREVIEW_MARGIN_MM * 2 + PREVIEW_LABEL_RIGHT_MM;
  const previewHeightMm = guide.maxHeightMm + PREVIEW_MARGIN_MM * 2;
  const previewBoxX = (previewWidthMm - PREVIEW_LABEL_RIGHT_MM - guide.maxWidthMm) / 2;
  const previewBoxY = (previewHeightMm - guide.maxHeightMm) / 2;

  preview.replaceChildren();
  preview.setAttribute("viewBox", `0 0 ${previewWidthMm} ${previewHeightMm}`);
  lastLayout = {
    previewWidthMm,
    previewHeightMm,
    previewBoxX,
    previewBoxY,
    guide,
  };
  updateAutomaticZoom();
  appendPreviewGuide(previewBoxX, previewBoxY, selectedGuide);
  if (selectedGuide.isNone) {
    updateConnectionStatus("pending", "No design yet", "Size Guide is None, so design text is not used. Add a fixed design to build this item.");
    return;
  }
  updateConnectionStatus("pending", "Connectedness pending", "Enter text to analyze whether the face layer cuts as one acrylic piece.");
}

function appendPreviewGuide(previewBoxX, previewBoxY, guide = resolveBoundingSizePreset(DEFAULT_BOUNDING_SIZE_PRESET_ID)) {
  if (guide?.isNone) {
    return;
  }

  const guideCenterX = previewBoxX + guide.maxWidthMm / 2;
  const guideCenterY = previewBoxY + guide.maxHeightMm / 2;
  const minBoxX = guideCenterX - guide.minWidthMm / 2;
  const minBoxY = guideCenterY - guide.minHeightMm / 2;
  const topLabel = makeSvgElement("text", {
    class: "preview-guide-label",
    x: guideCenterX,
    y: previewBoxY - 2.6,
    "text-anchor": "middle",
  });
  topLabel.textContent = `${guide.maxWidthIn}"`;

  const sideLabel = makeSvgElement("text", {
    class: "preview-guide-label",
    x: previewBoxX + guide.maxWidthMm + 4.5,
    y: previewBoxY + guide.maxHeightMm / 2,
    "text-anchor": "middle",
    transform: `rotate(90 ${previewBoxX + guide.maxWidthMm + 4.5} ${previewBoxY + guide.maxHeightMm / 2})`,
  });
  sideLabel.textContent = `${guide.maxHeightIn}"`;

  const guideElements = [
    makeSvgElement("rect", {
      class: "preview-guide-box",
      x: previewBoxX,
      y: previewBoxY,
      width: guide.maxWidthMm,
      height: guide.maxHeightMm,
    }),
    makeSvgElement("rect", {
      class: "preview-guide-min-box",
      x: minBoxX,
      y: minBoxY,
      width: guide.minWidthMm,
      height: guide.minHeightMm,
    }),
    makeSvgElement("line", {
      class: "preview-guide-inner-line",
      x1: minBoxX,
      y1: previewBoxY,
      x2: minBoxX,
      y2: previewBoxY + guide.maxHeightMm,
    }),
    makeSvgElement("line", {
      class: "preview-guide-inner-line",
      x1: minBoxX + guide.minWidthMm,
      y1: previewBoxY,
      x2: minBoxX + guide.minWidthMm,
      y2: previewBoxY + guide.maxHeightMm,
    }),
    makeSvgElement("line", {
      class: "preview-guide-inner-line",
      x1: previewBoxX,
      y1: minBoxY,
      x2: previewBoxX + guide.maxWidthMm,
      y2: minBoxY,
    }),
    makeSvgElement("line", {
      class: "preview-guide-inner-line",
      x1: previewBoxX,
      y1: minBoxY + guide.minHeightMm,
      x2: previewBoxX + guide.maxWidthMm,
      y2: minBoxY + guide.minHeightMm,
    }),
  ];

  if (Number.isFinite(guide.circleDiameterMm) && guide.circleDiameterMm > 0) {
    guideElements.push(makeSvgElement("circle", {
      class: "preview-guide-box",
      cx: guideCenterX,
      cy: guideCenterY,
      r: guide.circleDiameterMm / 2,
    }));
  }

  preview.append(
    ...guideElements,
    topLabel,
    sideLabel,
  );
}

function renderAnalysisIndicator(container, analysisSummary) {
  if (!container) {
    return;
  }

  container.replaceChildren();
  container.className = `order-analysis-indicator${analysisSummary ? ` ${analysisSummary.state}` : ""}${analysisSummary ? "" : " is-hidden"}`;
  container.setAttribute("aria-hidden", analysisSummary ? "false" : "true");
  container.removeAttribute("title");
  container.removeAttribute("aria-label");

  if (!analysisSummary) {
    return;
  }

  if (analysisSummary.state === "running") {
    const spinner = document.createElement("span");
    spinner.className = "order-analysis-spinner";
    spinner.setAttribute("aria-hidden", "true");
    container.append(spinner);
  } else if (analysisSummary.state === "ok") {
    const icon = document.createElement("span");
    icon.className = "order-analysis-icon";
    icon.textContent = "\u2713";
    container.append(icon);
  } else if (analysisSummary.state === "warning") {
    const icon = document.createElement("span");
    icon.className = "order-analysis-icon";
    icon.textContent = "\u26A0";
    container.append(icon);

    const count = document.createElement("span");
    count.className = "order-analysis-count";
    count.textContent = analysisSummary.shortLabel;
    container.append(count);
  } else if (analysisSummary.state === "error") {
    const icon = document.createElement("span");
    icon.className = "order-analysis-icon";
    icon.textContent = "!";
    container.append(icon);
  }

  if (analysisSummary.fullLabel) {
    container.setAttribute("title", analysisSummary.fullLabel);
    container.setAttribute("aria-label", analysisSummary.fullLabel);
  }
}

function updateConnectionStatus(state, label, detail, analysisSummary = null) {
  connectionStatus.className = `status-card status-${state}`;
  connectionStatusLabel.textContent = label;
  connectionStatusDetail.textContent = detail;
  renderAnalysisIndicator(connectionStatusIndicator, analysisSummary);
}

function lineValueText(setting, value) {
  if (setting === "fontSizeMm") {
    return `${Number(value).toFixed(0)} mm`;
  }

  if (setting === "verticalScale") {
    return `${Math.round(Number(value) * 100)}%`;
  }

  if (setting === "horizontalScale") {
    return `${Math.round(Number(value) * 100)}%`;
  }

  return `${Number(value).toFixed(1)} mm`;
}

function rangeValueConfig(setting, rangeInput) {
  const isScale = setting === "horizontalScale" || setting === "verticalScale"
    || setting === "globalHorizontalScale" || setting === "globalVerticalScale";
  return {
    factor: isScale ? 100 : 1,
    unit: isScale ? "%" : "mm",
    decimals: setting === "fontSizeMm" || isScale ? 0 : 1,
    min: Number(rangeInput.min) * (isScale ? 100 : 1),
    max: Number(rangeInput.max) * (isScale ? 100 : 1),
    step: Number(rangeInput.step) * (isScale ? 100 : 1),
  };
}

function createRangeValueEditor(rangeInput, setting, value, labelText) {
  const config = rangeValueConfig(setting, rangeInput);
  const wrapper = document.createElement("span");
  wrapper.className = "range-value-editor";
  const input = document.createElement("input");
  input.type = "number";
  input.min = String(config.min);
  input.max = String(config.max);
  input.step = String(config.step);
  input.value = (Number(value) * config.factor).toFixed(config.decimals);
  input.dataset.rangeValueFor = setting;
  input.setAttribute("aria-label", `${labelText} value`);
  const unit = document.createElement("span");
  unit.textContent = config.unit;
  wrapper.append(input, unit);
  return wrapper;
}

function updateRangeValueEditor(rangeInput, { value = rangeInput.value, mixed = false } = {}) {
  const numberInput = rangeInput.parentElement?.querySelector('[data-range-value-for]');
  if (!(numberInput instanceof HTMLInputElement)) return;
  const setting = numberInput.dataset.rangeValueFor || rangeInput.dataset.setting || "";
  const config = rangeValueConfig(setting, rangeInput);
  numberInput.value = mixed ? "" : (Number(value) * config.factor).toFixed(config.decimals);
  numberInput.placeholder = mixed ? "Mixed" : "";
}

function syncRangeFromValueEditor(numberInput, rangeInput) {
  if (numberInput.value === "" || !Number.isFinite(numberInput.valueAsNumber)) return false;
  const setting = numberInput.dataset.rangeValueFor || rangeInput.dataset.setting || "";
  const config = rangeValueConfig(setting, rangeInput);
  let nextValue = numberInput.valueAsNumber / config.factor;
  if (setting === "fontSizeMm") {
    const lineIndex = readLineIndexFromControl(rangeInput);
    const fitScale = Number(lastLayout?.fit?.lineScaleFactors?.[lineIndex]);
    if (Number.isFinite(fitScale) && fitScale > 0 && !isTextHeightInputLocked(rangeInput)) {
      nextValue /= fitScale;
    }
  }
  nextValue = Math.min(Number(rangeInput.max), Math.max(Number(rangeInput.min), nextValue));
  rangeInput.value = String(nextValue);
  return true;
}

function updateBackingOutput() {
  updateRangeValueEditor(backingInput);
}

function updateRangeOutputForInput(input) {
  if (!(input instanceof HTMLInputElement)) {
    return;
  }

  if (input.dataset.rangeValueFor) {
    const rangeInput = input.closest(".range-row")?.querySelector('input[type="range"]');
    if (!(rangeInput instanceof HTMLInputElement) || !syncRangeFromValueEditor(input, rangeInput)) return;
    input = rangeInput;
  }
  if (input.type !== "range") return;

  updateRangeValueEditor(input);
}

function summarizeHorizontalScale(lines = []) {
  const textLines = lines
    .map((line) => normalizeLineSettings(line))
    .filter((line) => !isFixedSvgLineSettings(line));
  if (!textLines.length) {
    return {
      value: DEFAULT_LINE_SETTINGS.horizontalScale,
      mixed: false,
    };
  }

  const values = textLines.map((line) => line.horizontalScale);
  const first = values[0];

  return {
    value: first,
    mixed: values.some((value) => Math.abs(value - first) > 1e-6),
  };
}

function summarizeVerticalScale(lines = []) {
  const textLines = lines
    .map((line) => normalizeLineSettings(line))
    .filter((line) => !isFixedSvgLineSettings(line));
  if (!textLines.length) {
    return {
      value: DEFAULT_LINE_SETTINGS.verticalScale,
      mixed: false,
    };
  }

  const values = textLines.map((line) => line.verticalScale);
  const first = values[0];

  return {
    value: first,
    mixed: values.some((value) => Math.abs(value - first) > 1e-6),
  };
}

function updateGlobalHorizontalScaleControl(settings = getCurrentSettings()) {
  if (!globalHorizontalScaleInput || !globalHorizontalScaleOutput) {
    return;
  }

  const normalized = normalizeSettings(settings);
  const { value, mixed } = summarizeHorizontalScale(normalized.lines);
  globalHorizontalScaleInput.value = String(value);
  updateRangeValueEditor(globalHorizontalScaleInput, { value, mixed });
}

function updateGlobalVerticalScaleControl(settings = getCurrentSettings()) {
  if (!globalVerticalScaleInput || !globalVerticalScaleOutput) {
    return;
  }

  const normalized = normalizeSettings(settings);
  const { value, mixed } = summarizeVerticalScale(normalized.lines);
  globalVerticalScaleInput.value = String(value);
  updateRangeValueEditor(globalVerticalScaleInput, { value, mixed });
}

function setBatchActionLabel(button, label) {
  const labelNode = batchActionLabelByButton.get(button);
  if (labelNode) {
    labelNode.textContent = label;
    return;
  }

  button.textContent = label;
}

function setEditorActionLabel(button, label) {
  const labelNode = editorActionLabelByButton.get(button);
  if (labelNode) {
    labelNode.textContent = label;
    return;
  }

  button.textContent = label;
}
function setActionButtonLabel(button, label) {
  if (!button) {
    return;
  }

  const batchLabel = button.querySelector(".batch-tool-label");
  if (batchLabel) {
    batchLabel.textContent = label;
    return;
  }

  if (batchActionLabelByButton.has(button)) {
    setBatchActionLabel(button, label);
    return;
  }

  setEditorActionLabel(button, label);
}

function clearTransientActionLabel(button) {
  const timerId = transientActionLabelTimerByButton.get(button);
  if (timerId) {
    window.clearTimeout(timerId);
    transientActionLabelTimerByButton.delete(button);
  }
}

function setCopyButtonWorking(button, label) {
  clearTransientActionLabel(button);
  button.dataset.copyState = "copying";
  button.setAttribute("aria-busy", "true");
  setActionButtonLabel(button, label);
}

function resetCopyButtonState(button, defaultLabel) {
  clearTransientActionLabel(button);
  button.removeAttribute("data-copy-state");
  button.removeAttribute("aria-busy");
  setActionButtonLabel(button, defaultLabel);
}

function showCopyButtonSuccess(button, defaultLabel) {
  clearTransientActionLabel(button);
  button.removeAttribute("aria-busy");
  button.dataset.copyState = "success";
  setActionButtonLabel(button, "Copied");
  const timerId = window.setTimeout(() => {
    button.removeAttribute("data-copy-state");
    setActionButtonLabel(button, defaultLabel);
    transientActionLabelTimerByButton.delete(button);
  }, COPY_SUCCESS_LABEL_DURATION_MS);
  transientActionLabelTimerByButton.set(button, timerId);
}

function setExportButtonWorking(button, label) {
  clearTransientActionLabel(button);
  button.dataset.exportState = "exporting";
  button.setAttribute("aria-busy", "true");
  setActionButtonLabel(button, label);
}

function resetExportButtonState(button, defaultLabel) {
  clearTransientActionLabel(button);
  button.removeAttribute("data-export-state");
  button.removeAttribute("aria-busy");
  setActionButtonLabel(button, defaultLabel);
}

function showExportButtonSuccess(button, defaultLabel) {
  clearTransientActionLabel(button);
  button.removeAttribute("aria-busy");
  button.dataset.exportState = "success";
  setActionButtonLabel(button, "Exported");
  const timerId = window.setTimeout(() => {
    button.removeAttribute("data-export-state");
    setActionButtonLabel(button, defaultLabel);
    transientActionLabelTimerByButton.delete(button);
  }, COPY_SUCCESS_LABEL_DURATION_MS);
  transientActionLabelTimerByButton.set(button, timerId);
}

function renderLineControls(settings = getCurrentSettings()) {
  frozenTextHeightOutputLineIndexes.clear();
  const normalized = normalizeSettings(settings);
  lineControlCards.replaceChildren();

  const ignoreDesignText = isNoSizeGuideId(normalized.boundingSizePresetId);
  const appendEmptyState = () => {
    const empty = document.createElement("p");
    empty.className = "line-control-empty";
    empty.textContent = ignoreDesignText
      ? "Size Guide is None, so design text is not used. Add a fixed design to build this item."
      : "Add text lines to generate one font and slider group per line.";
    lineControlCards.append(empty);
  };

  if (!normalized.lines.length || (ignoreDesignText && !normalized.lines.some(isFixedSvgLineSettings))) {
    appendEmptyState();
    return;
  }

  const rawLines = getRawTextLines(normalized.text);
  let textLineIndex = 0;

  normalized.lines.forEach((line, settingsIndex) => {
    const card = document.createElement("section");
    card.className = "line-control-card";
    card.dataset.settingsIndex = String(settingsIndex);

    const header = document.createElement("div");
    header.className = "line-control-header";

    const title = document.createElement("h3");
    title.className = "line-control-title";

    const summary = document.createElement("span");
    summary.className = "line-control-text";

    header.append(title, summary);
    card.append(header);

    const grid = document.createElement("div");
    grid.className = "line-control-grid";

    if (isFixedSvgLineSettings(line)) {
      const fixedDesign = resolveFixedDesignReference(line, fixedDesignRecords);
      card.dataset.lineKind = "fixedSvg";
      title.textContent = `Fixed Design: ${fixedDesign.displayName}`;
      summary.textContent = `v${fixedDesign.version || 1}`;
      header.append(createFixedDesignLineMenu(settingsIndex));
      grid.append(
        createFixedDesignRangeField(settingsIndex, "svgSizeMm", "Vertical Size", 5, 80, 0.5, line.svgSizeMm),
        createFixedDesignRangeField(settingsIndex, "offsetXMm", "Horizontal Offset", -30, 30, 0.1, line.offsetXMm),
        createFixedDesignRangeField(settingsIndex, "offsetYMm", "Vertical Offset From Center", -30, 30, 0.1, line.offsetYMm),
        createFixedSvgLayerField({ settingsIndex: String(settingsIndex) }, getFixedSvgLayerChoice(line)),
      );
      card.append(grid);
      lineControlCards.append(card);
      return;
    }

    if (ignoreDesignText) {
      // Text line settings are kept for when a size guide is picked again.
      textLineIndex += 1;
      return;
    }

    const lineText = rawLines[textLineIndex] ?? "";
    card.dataset.lineKind = "text";
    card.dataset.lineIndex = String(textLineIndex);
    title.textContent = `Line ${textLineIndex + 1}`;
    summary.textContent = lineText.trim() || "Blank line";

    const fields = [
      createFontField(textLineIndex, line.fontId),
      createRangeField(textLineIndex, "bridgeMm", "Letter Bridge", 0, 4, 0.1, line.bridgeMm),
      createRangeField(textLineIndex, "offsetXMm", "Horizontal Offset", -20, 20, 0.1, line.offsetXMm),
      createRangeField(textLineIndex, "fontSizeMm", "Text Height", TEXT_HEIGHT_MIN_MM, 55, 1, line.fontSizeMm),
      createRangeField(textLineIndex, "horizontalScale", "Horizontal Stretch", 0.75, 2, 0.01, line.horizontalScale),
      createRangeField(textLineIndex, "verticalScale", "Vertical Stretch", 0.75, 2, 0.01, line.verticalScale),
      createCheckboxField(textLineIndex, "lockTextHeight", "Lock Text Height", line.lockTextHeight),
    ];

    if (textLineIndex > 0) {
      fields.splice(2, 0, createRangeField(textLineIndex, "lineBridgeMm", "Line Bridge", 0, 8, 0.1, line.lineBridgeMm));
    }

    grid.append(...fields);

    card.append(grid);
    lineControlCards.append(card);
    textLineIndex += 1;
  });
}

function readTextLineSettingsFromControls({ presetId, textLineIndex, listingId, fallbackLineSettings }) {
  const lineCard = lineControlCards.querySelector(`[data-line-index="${textLineIndex}"]`);
  if (!lineCard) {
    return normalizeLineSettings(fallbackLineSettings || createPresetLineSettings(presetId, textLineIndex, { listingId }));
  }

  const fontSelect = lineCard.querySelector('[data-setting="fontId"]');
  const bridgeInput = lineCard.querySelector('[data-setting="bridgeMm"]');
  const lineBridgeInput = lineCard.querySelector('[data-setting="lineBridgeMm"]');
  const offsetXInput = lineCard.querySelector('[data-setting="offsetXMm"]');
  const fontSizeInput = lineCard.querySelector('[data-setting="fontSizeMm"]');
  const horizontalScaleInput = lineCard.querySelector('[data-setting="horizontalScale"]');
  const verticalScaleInput = lineCard.querySelector('[data-setting="verticalScale"]');
  const lockTextHeightInput = lineCard.querySelector('[data-setting="lockTextHeight"]');

  return normalizeLineSettings({
    kind: "text",
    fontId: fontSelect?.value,
    bridgeMm: bridgeInput?.value,
    lineBridgeMm: lineBridgeInput?.value,
    offsetXMm: offsetXInput?.value,
    fontSizeMm: fontSizeInput?.value,
    horizontalScale: horizontalScaleInput?.value,
    verticalScale: verticalScaleInput?.value,
    lockTextHeight: lockTextHeightInput?.checked,
  });
}

function readFixedDesignLineSettingsFromControls({ settingsIndex, fallbackLineSettings }) {
  const fallback = normalizeLineSettings(fallbackLineSettings);
  const lineCard = lineControlCards.querySelector(`[data-line-kind="fixedSvg"][data-settings-index="${settingsIndex}"]`);
  if (!lineCard) {
    return fallback;
  }

  const svgSizeInput = lineCard.querySelector('[data-setting="svgSizeMm"]');
  const offsetXInput = lineCard.querySelector('[data-setting="offsetXMm"]');
  const offsetYInput = lineCard.querySelector('[data-setting="offsetYMm"]');
  const layerSelect = lineCard.querySelector('[data-setting="fixedSvgLayer"]');

  return normalizeLineSettings({
    ...fallback,
    ...fixedSvgLayerSettingsForChoice(layerSelect instanceof HTMLSelectElement ? layerSelect.value : null, fallback),
    svgSizeMm: svgSizeInput instanceof HTMLInputElement ? Number(svgSizeInput.value) : fallback.svgSizeMm,
    offsetXMm: offsetXInput instanceof HTMLInputElement ? Number(offsetXInput.value) : fallback.offsetXMm,
    offsetYMm: offsetYInput instanceof HTMLInputElement ? Number(offsetYInput.value) : fallback.offsetYMm,
  });
}

function createFontField(lineIndex, fontId) {
  const label = document.createElement("label");
  label.className = "field compact-field";

  const span = document.createElement("span");
  span.textContent = "Font";

  const select = document.createElement("select");
  select.dataset.lineIndex = String(lineIndex);
  select.dataset.setting = "fontId";

  getSelectableFontOptions(FONT_OPTIONS, fontId).forEach((font) => {
    const option = document.createElement("option");
    option.value = font.id;
    option.textContent = font.label;
    option.selected = font.id === fontId;
    option.disabled = Boolean(font.isMissing);
    select.append(option);
  });

  label.append(span, select);
  return label;
}

function createRangeField(lineIndex, setting, labelText, min, max, step, value) {
  const label = document.createElement("label");
  label.className = "field compact-field";

  const span = document.createElement("span");
  span.textContent = labelText;

  const row = document.createElement("div");
  row.className = "range-row";

  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.dataset.lineIndex = String(lineIndex);
  input.dataset.setting = setting;

  const valueEditor = createRangeValueEditor(input, setting, value, labelText);
  row.append(input, valueEditor);
  label.append(span, row);

  return label;
}

function createFixedDesignRangeField(settingsIndex, setting, labelText, min, max, step, value) {
  const label = document.createElement("label");
  label.className = "field compact-field";

  const span = document.createElement("span");
  span.textContent = labelText;

  const row = document.createElement("div");
  row.className = "range-row";

  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.dataset.settingsIndex = String(settingsIndex);
  input.dataset.setting = setting;

  const valueEditor = createRangeValueEditor(input, setting, value, labelText);
  row.append(input, valueEditor);
  label.append(span, row);

  return label;
}

function createFixedSvgLayerField(dataset, choice) {
  const label = document.createElement("label");
  label.className = "field compact-field";

  const span = document.createElement("span");
  span.textContent = "Layer";

  const select = document.createElement("select");
  Object.assign(select.dataset, dataset);
  select.dataset.setting = "fixedSvgLayer";

  FIXED_SVG_LAYER_CHOICES.forEach(({ value, label: optionLabel }) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = optionLabel;
    option.selected = value === choice;
    select.append(option);
  });

  label.append(span, select);
  return label;
}

function createFixedDesignLineMenu(settingsIndex) {
  const menu = document.createElement("details");
  menu.className = "line-control-menu fixed-design-line-menu";

  const summary = document.createElement("summary");
  summary.className = "batch-tools-toggle fixed-design-line-toggle";
  summary.setAttribute("aria-label", "Fixed design actions");

  const popover = document.createElement("div");
  popover.className = "line-control-menu-popover";

  const button = document.createElement("button");
  button.className = "batch-tool-button";
  button.type = "button";
  button.dataset.lineAction = "removeFixedDesign";
  button.dataset.settingsIndex = String(settingsIndex);

  const label = document.createElement("span");
  label.className = "batch-tool-label";
  label.textContent = "Remove Fixed Design";
  button.append(label);

  popover.append(button);
  menu.append(summary, popover);
  return menu;
}

function createCheckboxField(lineIndex, setting, labelText, checked) {
  const label = document.createElement("label");
  label.className = "check-field line-control-toggle";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = Boolean(checked);
  input.dataset.lineIndex = String(lineIndex);
  input.dataset.setting = setting;

  const span = document.createElement("span");
  span.textContent = labelText;

  label.append(input, span);
  return label;
}

function applyCustomerFontToNewTextLine(lineSettings, order, textLineIndex, options = {}) {
  const presetId = options.presetId ?? order?.settings?.presetId;
  const listingId = options.listingId ?? order?.source?.listingId ?? null;
  return resolveNewTextLineFontSettings({
    lineSettings,
    textLineIndex,
    firstLineFontId: options.firstLineFontId,
    hasTargetedPresetFont: Boolean(getPresetTargetedLineFontId(presetId, textLineIndex, listingId)),
    selections: order?.source?.customerFontSelections,
    fontOptions: FONT_OPTIONS,
    fontAliases: workspaceFontAliases,
  });
}

function getCurrentSettings() {
  const rawLines = getRawTextLines(textInput.value);
  const presetId = presetInput.value;
  const activeOrder = getActiveOrder();
  const listingId = activeOrder?.source?.listingId ?? null;
  const activeSettings = activeOrder?.settings && typeof activeOrder.settings === "object" ? activeOrder.settings : {};
  const normalizedActiveSettings = normalizeSettings({
    ...activeSettings,
    text: textInput.value,
    presetId,
  });
  const lines = [];
  const existingTextLineCount = Array.isArray(activeSettings.lines)
    ? activeSettings.lines.filter((line) => !isFixedSvgLineSettings(line)).length
    : 0;
  let textLineIndex = 0;

  normalizedActiveSettings.lines.forEach((line, settingsIndex) => {
    if (isFixedSvgLineSettings(line)) {
      lines.push(readFixedDesignLineSettingsFromControls({
        settingsIndex,
        fallbackLineSettings: line,
      }));
      return;
    }

    if (textLineIndex < rawLines.length) {
      const fallbackLineSettings = textLineIndex < existingTextLineCount
        ? line
        : applyCustomerFontToNewTextLine(line, activeOrder, textLineIndex, {
            presetId,
            listingId,
            firstLineFontId: lines.find((candidate) => !isFixedSvgLineSettings(candidate))?.fontId,
          });
      lines.push(readTextLineSettingsFromControls({
        presetId,
        textLineIndex,
        listingId,
        fallbackLineSettings,
      }));
      textLineIndex += 1;
    }
  });

  while (textLineIndex < rawLines.length) {
    const presetLineSettings = createPresetLineSettings(presetId, textLineIndex, { listingId });
    const newLineSettings = applyCustomerFontToNewTextLine(presetLineSettings, activeOrder, textLineIndex, {
      presetId,
      listingId,
      firstLineFontId: lines.find((candidate) => !isFixedSvgLineSettings(candidate))?.fontId,
    });
    lines.push(readTextLineSettingsFromControls({
      presetId,
      textLineIndex,
      listingId,
      fallbackLineSettings: newLineSettings,
    }));
    textLineIndex += 1;
  }

  return normalizeSettings({
    text: textInput.value,
    customNotes: customNotesInput.value,
    presetId,
    boundingSizePresetId: boundingSizePresetInput?.value || DEFAULT_BOUNDING_SIZE_PRESET_ID,
    backingMm: Number(backingInput.value),
    weldExportedDesign: weldExportedDesignInput.checked,
    notchFill: notchFillInput.checked,
    uppercaseText: uppercaseTextInput.checked,
    lines,
  });
}

function updateDesignTextAvailability(sizeGuideId = boundingSizePresetInput?.value) {
  const ignoreText = isNoSizeGuideId(sizeGuideId);
  textInput.disabled = ignoreText;
  textInput.title = ignoreText ? "Size Guide is None, so design text is not used. Pick a size guide to edit it." : "";
  if (designTextNoneHint) {
    designTextNoneHint.hidden = !ignoreText;
  }
}

function applySettings(settings) {
  const normalized = normalizeSettings(settings);
  textInput.value = normalized.text;
  customNotesInput.value = normalized.customNotes;
  presetInput.value = normalized.presetId;
  if (boundingSizePresetInput) {
    boundingSizePresetInput.value = normalized.boundingSizePresetId;
  }
  updateDesignTextAvailability(normalized.boundingSizePresetId);
  weldExportedDesignInput.checked = normalized.weldExportedDesign;
  notchFillInput.checked = normalized.notchFill;
  uppercaseTextInput.checked = normalized.uppercaseText;
  backingInput.value = String(normalized.backingMm);
  updateBackingOutput();
  renderLineControls(normalized);
  updateGlobalHorizontalScaleControl(normalized);
  updateGlobalVerticalScaleControl(normalized);
}

function applyPresetSelection(presetId) {
  const currentSettings = getCurrentSettings();
  const activeOrder = getActiveOrder();
  const nextSettings = buildReloadedPresetSettings({
    settings: currentSettings,
    presetId,
    listingId: activeOrder?.source?.listingId ?? null,
    fixedDesignText: getPresetFixedDesignText(presetId, activeOrder?.source?.listingId ?? null),
    normalizeSettings,
    getPresetBaseSettings,
    buildPresetLines,
    getPresetFixedItems,
    createDefaultLineSettings,
    getRawTextLines,
    applyTextLineOverrides: (lines) => overlayCustomerFontsOnLines(
      lines,
      activeOrder?.source?.customerFontSelections,
      FONT_OPTIONS,
      workspaceFontAliases,
    ),
  });

  const previousSettingsSignature = activeOrder ? buildSettingsSignature(activeOrder.settings) : null;
  if (activeOrder) {
    activeOrder.text = nextSettings.text;
    activeOrder.settings = nextSettings;
    if (buildSettingsSignature(nextSettings) !== previousSettingsSignature) {
      activeOrder.saveErrorMessage = null;
    }
  }
  applySettings(nextSettings);
  render();
  void ensureFixedDesignRecordsForSettings(nextSettings).then((loaded) => {
    if (loaded) {
      renderLineControls(getCurrentSettings());
      render();
    }
  });
  updateActiveOrderFromControls();
}

function getActiveOrder() {
  return orders.find((order) => order.id === activeOrderItemId) || null;
}

function getNextIncompleteOrder(orderId) {
  const activeIndex = orders.findIndex((candidate) => candidate.id === orderId);
  if (activeIndex < 0) {
    return null;
  }

  const orderedCandidates = [...orders.slice(activeIndex + 1), ...orders.slice(0, activeIndex)];
  return orderedCandidates.find((candidate) => candidate.status !== "captured" && candidate.status !== "exported") || null;
}

function summarizeOrderText(text) {
  const summary = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" / ");
  return summary || "No text entered";
}

function buildImportedPresetSettings({ text, presetId, listingId }) {
  const rawLines = getRawTextLines(text);
  return {
    ...getPresetBaseSettings(presetId),
    text,
    presetId,
    lines: buildPresetLines(presetId, rawLines.length, createDefaultLineSettings, { listingId }),
  };
}

// Signed preview URLs last an hour; reuse one for a while, then ask again.
const AMAZON_PREVIEW_CACHE_MS = 45 * 60 * 1000;
const amazonPreviewCache = new Map();
let amazonPreviewOrderId = null;

function showAmazonPreview(url) {
  amazonPreviewCaption.classList.remove("is-error");
  amazonPreviewCaption.textContent = "Amazon preview";
  if (!url) {
    amazonPreviewFigure.hidden = true;
    amazonPreviewImage.removeAttribute("src");
    amazonPreviewLink.removeAttribute("href");
    return;
  }
  amazonPreviewImage.src = url;
  amazonPreviewLink.href = url;
  amazonPreviewFigure.hidden = false;
}

function showAmazonPreviewError() {
  amazonPreviewImage.removeAttribute("src");
  amazonPreviewLink.removeAttribute("href");
  amazonPreviewCaption.classList.add("is-error");
  amazonPreviewCaption.textContent = "Error: Amazon preview could not load. Reselect the order to retry.";
  amazonPreviewFigure.hidden = false;
}

amazonPreviewImage?.addEventListener("error", () => {
  if (!amazonPreviewImage.getAttribute("src")) return;
  if (amazonPreviewOrderId) amazonPreviewCache.delete(amazonPreviewOrderId);
  amazonPreviewOrderId = null;
  showAmazonPreviewError();
});

/** Shows the picture Amazon rendered for the customer, saved when the order was imported. */
async function renderAmazonPreview(order) {
  const orderId = order?.source?.marketplace === "amazon" && typeof order?.id === "string" ? order.id : null;
  if (orderId === amazonPreviewOrderId && orderId) return;
  amazonPreviewOrderId = orderId;
  showAmazonPreview(null);
  if (!orderId) return;

  const cached = amazonPreviewCache.get(orderId);
  if (cached && Date.now() - cached.at < AMAZON_PREVIEW_CACHE_MS) {
    showAmazonPreview(cached.url);
    return;
  }
  try {
    const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
    const url = await fetchAmazonCustomizationPreviewUrl({ orderId, accessToken });
    amazonPreviewCache.set(orderId, { url, at: Date.now() });
    if (amazonPreviewOrderId === orderId) showAmazonPreview(url);
  } catch (error) {
    console.warn("Amazon preview could not load.", error);
    if (amazonPreviewOrderId === orderId) {
      amazonPreviewOrderId = null;
      showAmazonPreviewError();
    }
  }
}

function renderListingReference(order) {
  const hasImportedReference = Boolean(order?.source?.orderNumber || order?.source?.listingId || order?.source?.transactionId || order?.source?.importSource);
  const listingTitle = order?.source?.listingTitle?.trim() || order?.source?.listingId?.trim() || (hasImportedReference ? "Imported Etsy listing" : "Design details");
  const listingImageUrl = order?.source?.listingImageUrl75x75?.trim();
  const colorName = order?.source?.colorName?.trim() || "";
  const quantity = order?.source?.quantity?.trim() || "";
  const hasReference = Boolean(order);

  listingReferenceCard.classList.toggle("is-hidden", !hasReference);
  void renderAmazonPreview(order);

  if (!hasReference) {
    listingReferenceTitle.textContent = "";
    listingReferenceImage.removeAttribute("src");
    listingReferenceImage.alt = "";
    return;
  }

  listingReferenceTitle.textContent = listingTitle;
  if (listingImageUrl) {
    listingReferenceImage.src = listingImageUrl;
    listingReferenceImage.alt = listingTitle;
    listingReferenceImage.classList.remove("is-hidden");
  } else {
    listingReferenceImage.removeAttribute("src");
    listingReferenceImage.alt = "";
    listingReferenceImage.classList.add("is-hidden");
  }
}

function renderImportedColor(order) {
  const colorName = order?.source?.colorName?.trim() || "";
  const hasColor = Boolean(colorName);
  const quantity = order?.source?.quantity?.trim() || "";
  const hasQuantity = Boolean(quantity);

  importedColorField.classList.toggle("is-hidden", !order);
  importedColorValue.classList.toggle("highlight-light-color", hasColor && /\bwhite\b/i.test(colorName));
  importedQuantityField.classList.toggle("is-hidden", !order);
  // Older orders were imported before text color capture; derive the default from the color.
  const textColorName = resolveTextColorName({ textColorName: order?.source?.textColorName, colorName });
  importedTextColorField.classList.toggle("is-hidden", !order);
  importedTextColorValue.classList.toggle("highlight-light-color", textColorName !== DEFAULT_TEXT_COLOR);
  importedTextColorValue.textContent = textColorName;

  importedColorValue.textContent = hasColor ? colorName : "Not set";
  importedQuantityValue.textContent = hasQuantity ? quantity : "1";
}

function clearOrderCompletionState(order, settings = order?.settings) {
  if (!order) {
    return;
  }

  order.settings = normalizeSettings(settings);
  order.text = order.settings.text;
  order.status = "in-progress";
  order.capturedLayout = null;
  order.cachedBuild = null;
  order.previousCompletedBuild = null;
  order.savedSettingsSignature = null;
  order.completedSettingsSignature = null;
  order.analysisBadge = null;
  order.saveErrorMessage = null;
  order.analysisState = "idle";
  order.pendingAnalysisSignature = null;
  order.pendingAnalysisRequestId = null;
}

function saveActiveOrderDraft() {
  const order = getActiveOrder();
  if (!order) {
    return;
  }

  const previousSignature = buildSettingsSignature(normalizeSettings({ ...order.settings, text: order.text }));
  order.text = textInput.value;
  order.settings = getCurrentSettings();
  if (!isAnyOrderMetadataFieldEditing()) {
    updateActiveOrderMetadataFromControls({ persist: false });
  }
  const designChanged = buildSettingsSignature(normalizeSettings({ ...order.settings, text: order.text })) !== previousSignature;
  if (order.status === "not-started" && !designChanged) {
    // Viewing a design without editing it leaves it Not started.
  } else if (order.status !== "captured" && order.status !== "exported") {
    order.status = "in-progress";
    order.analysisBadge = null;
  }
  schedulePersistBatchState();
}

function restoreOrderFromPublishedSnapshot(order) {
  const snapshot = normalizeStoredPublishedSnapshot(order?.publishedSnapshot);
  if (!order || !snapshot) {
    return false;
  }

  order.revision = snapshot.revision;
  order.designId = snapshot.designId;
  order.designRevision = snapshot.designRevision;
  order.updatedAt = snapshot.updatedAt;
  order.updatedBy = snapshot.updatedBy ? structuredClone(snapshot.updatedBy) : null;
  order.text = snapshot.text;
  order.status = snapshot.status;
  order.settings = normalizeSettings(snapshot.settings);
  order.source = snapshot.source ? { ...snapshot.source } : null;
  order.cachedBuild = snapshot.cachedBuild ? structuredClone(snapshot.cachedBuild) : null;
  order.previousCompletedBuild = snapshot.previousCompletedBuild ? structuredClone(snapshot.previousCompletedBuild) : null;
  order.savedSettingsSignature = snapshot.savedSettingsSignature;
  order.completedSettingsSignature = snapshot.completedSettingsSignature;
  order.analysisBadge = snapshot.analysisBadge ? structuredClone(snapshot.analysisBadge) : null;
  order.saveErrorMessage = null;
  order.analysisState = "idle";
  order.pendingAnalysisSignature = null;
  order.pendingAnalysisRequestId = null;
  order.capturedLayout = null;

  const savedBuild = getSavedCachedBuild(order);
  if (savedBuild) {
    order.capturedLayout = {
      ...cloneSerializableData(savedBuild.layout),
      analysis: cloneSerializableData(savedBuild.analysis),
    };
  }

  return true;
}

function cancelActiveOrderChanges() {
  const order = getActiveOrder();
  if (!restoreOrderFromPublishedSnapshot(order)) {
    return;
  }

  applySettings(order.settings);
  suppressBatchSyncLocalNotice = true;
  persistBatchState({ skipRemoteSave: true });
  suppressBatchSyncLocalNotice = false;
  renderOrderList();
  scheduleDeferredPreviewRender();
  updateWorkflowAlert("Reverted to the last saved design.", "success");
}

function canCopyLayoutControls(order) {
  return Boolean(order);
}

function canPasteLayoutControls(order) {
  return Boolean(
    order
    && copiedLayoutControlsSnapshot
    && copiedLayoutControlsSnapshot.sourceOrderId !== order.id,
  );
}

function buildLayoutControlsPasteAlert({
  changed,
  sourceLabel,
  targetLabel,
  sourceLineCount,
  targetLineCount,
  appliedLineCount,
}) {
  const baseMessage = changed
    ? `Pasted layout controls from ${sourceLabel} onto ${targetLabel}.`
    : `Layout controls already match on ${targetLabel}.`;

  if (sourceLineCount > targetLineCount) {
    return `${baseMessage} Applied ${appliedLineCount} of ${sourceLineCount} source lines; extra source lines were not pasted.`;
  }

  return baseMessage;
}

function copyActiveLayoutControls() {
  const order = getActiveOrder();
  if (!canCopyLayoutControls(order)) {
    return;
  }

  order.text = textInput.value;
  order.settings = normalizeSettings(getCurrentSettings());
  copiedLayoutControlsSnapshot = buildLayoutControlsSnapshot({
    id: order.id,
    label: buildBatchOrderNumber(order),
    settings: order.settings,
  });
  updateWorkflowAlert(`Copied layout controls from ${buildBatchOrderNumber(order)}.`, "success");
  renderOrderList();
}

function pasteLayoutControlsIntoActiveOrder() {
  const order = getActiveOrder();
  if (!canPasteLayoutControls(order)) {
    return;
  }

  const currentSettings = normalizeSettings(getCurrentSettings());
  const { settings: nextSettings, appliedLineCount } = applyLayoutControlsSnapshot(currentSettings, copiedLayoutControlsSnapshot);
  const sourceLabel = copiedLayoutControlsSnapshot.sourceOrderLabel || "the copied design";
  const sourceLineCount = Array.isArray(copiedLayoutControlsSnapshot?.settings?.lines)
    ? copiedLayoutControlsSnapshot.settings.lines.length
    : 0;
  const targetLineCount = currentSettings.lines.length;
  const changed = buildSettingsSignature(nextSettings) !== buildSettingsSignature(currentSettings);
  const alertMessage = buildLayoutControlsPasteAlert({
    changed,
    sourceLabel,
    targetLabel: buildBatchOrderNumber(order),
    sourceLineCount,
    targetLineCount,
    appliedLineCount,
  });

  if (order.source) {
    order.source.manualPresetOverride = true;
  }

  order.text = currentSettings.text;
  order.settings = nextSettings;
  applySettings(order.settings);
  updateActiveOrderFromControls();
  render();
  updateWorkflowAlert(alertMessage, "success");
}

function updateActiveOrderFromControls() {
  const order = getActiveOrder();
  if (!order) {
    return;
  }

  const previousSignature = buildSettingsSignature(order.settings);
  order.text = textInput.value;
  order.settings = getCurrentSettings();
  if (!isAnyOrderMetadataFieldEditing()) {
    updateActiveOrderMetadataFromControls({ persist: false });
  }
  const currentSignature = buildSettingsSignature(order.settings);
  if (currentSignature !== previousSignature) {
    order.saveErrorMessage = null;
  }
  const matchingCompletedBuild = getBuildForSignature(order, getSettingsSignatureCandidates(order.settings));
  const savedCompletedBuild = getBuildForSignature(order, order.savedSettingsSignature);
  const preservesPendingGeometry = order.pendingAnalysisSignature === currentSignature && !matchingCompletedBuild;

  if (matchingCompletedBuild) {
    order.savedSettingsSignature = matchingCompletedBuild.signature;
    order.completedSettingsSignature = matchingCompletedBuild.signature;
    order.cachedBuild = structuredClone(matchingCompletedBuild);
    order.capturedLayout = {
      ...cloneSerializableData(matchingCompletedBuild.layout),
      analysis: cloneSerializableData(matchingCompletedBuild.analysis),
    };
    order.status = "captured";
    order.analysisState = "idle";
    order.pendingAnalysisSignature = null;
    order.pendingAnalysisRequestId = null;
    order.analysisBadge = buildCompletedAnalysisBadge(matchingCompletedBuild.analysis);
    if (order.previousCompletedBuild?.signature === matchingCompletedBuild.signature) {
      order.previousCompletedBuild = null;
    }
  } else if (preservesPendingGeometry) {
    order.status = "captured";
    order.analysisState = "running";
    order.completedSettingsSignature = currentSignature;
    order.analysisBadge = {
      state: "running",
      shortLabel: "",
      fullLabel: "Analysis running",
    };
  } else {
    order.status = "in-progress";
    order.analysisState = "idle";
    order.analysisBadge = null;
    if (
      order.completedSettingsSignature
      && settingsSignatureMatches(order.settings, order.completedSettingsSignature)
    ) {
      order.completedSettingsSignature = savedCompletedBuild?.signature || null;
    }
    if (!savedCompletedBuild) {
      order.savedSettingsSignature = null;
    } else if (order.analysisState === "running") {
      order.analysisState = "idle";
    }
  }
  schedulePersistBatchState();
  scheduleRenderOrderList();
}

function getTrackedSettingsSignature(order) {
  if (!order) {
    return null;
  }

  return order.pendingAnalysisSignature || order.savedSettingsSignature;
}

function getPendingAnalysisCompletionSignature(order, fallbackSignature = null) {
  if (!order) {
    return normalizeStoredSignature(fallbackSignature);
  }

  return normalizeStoredSignature(order.pendingAnalysisSignature)
    || normalizeStoredSignature(fallbackSignature);
}

function hasCompletedEditingState(order, settings = getCurrentSettings()) {
  return Boolean(
    order
    && !order.saveErrorMessage
    && typeof order.completedSettingsSignature === "string"
    && settingsSignatureMatches(settings, order.completedSettingsSignature),
  );
}

function canCompleteActiveOrder(order) {
  if (!orderHasRenderableDesign(order) || getSettingsFontRenderingIssue(order.settings)) {
    return false;
  }

  return !hasCompletedEditingState(order);
}

function hasUnsavedRenderChanges(order) {
  if (!orderHasRenderableDesign(order)) {
    return false;
  }

  return !settingsSignatureMatches(getCurrentSettings(), getTrackedSettingsSignature(order));
}

function hasUnsavedPublishedSnapshotChanges(order) {
  if (!order?.publishedSnapshot) {
    return false;
  }

  return buildSettingsSignature(order.settings)
    !== buildSettingsSignature(order.publishedSnapshot.settings);
}

function canCancelActiveOrder(order) {
  return Boolean(order?.publishedSnapshot && hasUnsavedPublishedSnapshotChanges(order));
}

function hasSavedCompletedState(order) {
  return Boolean(
    order
    && typeof order.savedSettingsSignature === "string"
    && (order.status === "captured" || order.status === "exported"),
  );
}

function getSavedCachedBuild(order) {
  if (!orderHasRenderableDesign(order) || !hasSavedCompletedState(order)) {
    return null;
  }

  return getBuildForSignature(order, order.savedSettingsSignature);
}

function isOrderReadyForExport(order) {
  if (order?.saveErrorMessage || getSettingsFontRenderingIssue(order?.settings)) {
    return false;
  }

  if (!getSavedCachedBuild(order)) {
    return false;
  }

  if (order?.id === activeOrderItemId && hasUnsavedRenderChanges(order)) {
    return false;
  }

  return true;
}

function updateCaptureButtonState(activeOrder) {
  setEditorActionLabel(captureButton, "Save");
  setEditorActionLabel(cancelDesignButton, "Cancel");
  setEditorActionLabel(completeNextButton, "Save & Next");

  if (!activeOrder || ordersDatabaseMutationInFlight || productionBatchSaveFailureBlocked) {
    captureButton.disabled = true;
    captureButton.removeAttribute("aria-busy");
    cancelDesignButton.disabled = true;
    completeNextButton.disabled = true;
    completeNextButton.removeAttribute("aria-busy");
    return;
  }

  if (activeOrder.analysisState === "running") {
    captureButton.disabled = true;
    captureButton.removeAttribute("aria-busy");
    cancelDesignButton.disabled = true;
    completeNextButton.disabled = true;
    completeNextButton.removeAttribute("aria-busy");
    return;
  }

  captureButton.removeAttribute("aria-busy");
  completeNextButton.removeAttribute("aria-busy");
  const canComplete = canCompleteActiveOrder(activeOrder);
  const hasNextIncompleteOrder = canComplete && Boolean(getNextIncompleteOrder(activeOrder.id));
  cancelDesignButton.disabled = !canCancelActiveOrder(activeOrder);
  captureButton.disabled = !canComplete;
  completeNextButton.disabled = !hasNextIncompleteOrder;
}

function buildCompletedAnalysisBadge(analysis) {
  if (!analysis || typeof analysis !== "object") {
    return null;
  }

  const fontCoverageSummary = buildFontCoverageSummary(analysis.unsupportedCharacters, analysis);
  if (fontCoverageSummary) {
    return fontCoverageSummary;
  }

  if (analysis.isConnected) {
    return {
      state: "ok",
      shortLabel: "1",
      fullLabel: "Analysis complete: 1 connected face piece",
    };
  }

  const pieceCount = Number.isFinite(Number(analysis.connectedComponentCount))
    ? Math.max(1, Number(analysis.connectedComponentCount))
    : 0;

  return {
    state: "warning",
    shortLabel: pieceCount > 0 ? String(pieceCount) : "",
    fullLabel: `Analysis complete: ${pieceCount || "multiple"} face pieces`,
  };
}

function getBatchAnalysisSummary(order) {
  if (!order) {
    return null;
  }

  if (order.saveErrorMessage) {
    return {
      state: "error",
      shortLabel: "!",
      fullLabel: `Save failed: ${order.saveErrorMessage}`,
    };
  }

  if (order.analysisState === "running") {
    return {
      state: "running",
      shortLabel: "",
      fullLabel: "Analysis running",
    };
  }

  if (order.status !== "captured" && order.status !== "exported") {
    return order.analysisBadge;
  }

  const cachedBuild = getSavedCachedBuild(order);
  const analysis = cachedBuild?.analysis;
  if (!analysis) {
    return order.analysisBadge;
  }

  return buildCompletedAnalysisBadge(analysis);
}

function renderPresetListingIndicator(order) {
  const mappedPresetId = getMappedPresetIdForOrder(order);
  const selectedPresetId = presetInput.value;

  presetListingIndicator.classList.toggle("is-hidden", !mappedPresetId);
  presetListingIndicator.classList.remove("preset-listing-indicator-warning");
  if (!mappedPresetId) {
    presetListingIndicator.textContent = "";
    presetListingIndicator.title = "";
    return;
  }

  const listingId = order?.source?.listingId?.trim() || "this listing";
  if (mappedPresetId === selectedPresetId) {
    presetListingIndicator.textContent = "Linked";
    presetListingIndicator.title = `This listing ID is assigned to the selected preset. Listing ID ${listingId}.`;
    return;
  }

  const mappedPresetName = getPresetDefinitionForEditor(mappedPresetId)?.name || "another preset";
  if (order?.source?.manualPresetOverride) {
    presetListingIndicator.textContent = "Preset overriden";
    presetListingIndicator.title = `This design overrides the linked preset ${mappedPresetName}. Listing ID ${listingId}.`;
    presetListingIndicator.classList.add("preset-listing-indicator-warning");
    return;
  }

  presetListingIndicator.textContent = "Assigned elsewhere";
  presetListingIndicator.title = `Listing ID ${listingId} is assigned to ${mappedPresetName}.`;
}

function getWorkspaceFontAlias(aliasName) {
  const normalizedAlias = normalizeCustomerFontAlias(aliasName);
  return workspaceFontAliases.find((alias) => (
    (normalizeCustomerFontAlias(alias?.normalizedAlias) || normalizeCustomerFontAlias(alias?.aliasName)) === normalizedAlias
  )) || null;
}

function getCustomerFontResolutionDisplay(selection) {
  const alias = getWorkspaceFontAlias(selection?.name);
  const resolution = resolveCustomerFont(selection?.name, FONT_OPTIONS, workspaceFontAliases);
  const font = resolution?.font || (alias?.font && typeof alias.font === "object" ? alias.font : null);
  if (!font) {
    return { alias, font: null, label: "Unmapped", resolved: false };
  }

  const displayName = font.displayName || font.label || font.id || "Unknown font";
  const archived = Boolean(font.isArchived || font.archivedAt || font.deletedAt || resolution?.status === "archived" || resolution?.status === "deleted");
  return {
    alias,
    font,
    label: archived ? `${displayName} — archived` : displayName,
    resolved: true,
    archived,
  };
}

function setFontAliasStatus(message = "", state = "pending") {
  fontAliasStatus.textContent = message;
  fontAliasStatus.hidden = !message;
  fontAliasStatus.dataset.state = state;
}

function getActiveFontAliasTarget() {
  if (!activeFontAliasRequest?.selectedFontId) return null;
  return FONT_BY_ID.get(activeFontAliasRequest.selectedFontId) || null;
}

function updateFontAliasPreview() {
  const target = getActiveFontAliasTarget();
  fontAliasPreview.style.fontFamily = target?.family ? `"${target.family}"` : "";
  fontAliasConfirmButton.disabled = !target || Boolean(activeFontAliasRequest?.submitting);
}

function setFontAliasDialogSubmitting(submitting) {
  if (!activeFontAliasRequest) return;
  activeFontAliasRequest.submitting = Boolean(submitting);
  fontAliasSearchInput.disabled = Boolean(submitting);
  fontAliasFontSelect.disabled = Boolean(submitting);
  cancelFontAliasDialogButton.disabled = Boolean(submitting);
  closeFontAliasDialogButton.disabled = Boolean(submitting);
  updateFontAliasPreview();
}

function renderFontAliasOptions() {
  const requestedSearch = fontAliasSearchInput.value.trim().toLowerCase();
  const selectedId = activeFontAliasRequest?.selectedFontId || "";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select a font";

  const options = FONT_OPTIONS
    .filter((font) => !font.isArchived && !font.archivedAt && !font.deletedAt)
    .filter((font) => !requestedSearch || `${font.displayName || ""} ${font.label || ""}`.toLowerCase().includes(requestedSearch))
    .map((font) => {
      const option = document.createElement("option");
      option.value = font.id;
      option.textContent = font.displayName || font.label || font.id;
      return option;
    });

  fontAliasFontSelect.replaceChildren(placeholder, ...options);
  fontAliasFontSelect.value = options.some((option) => option.value === selectedId) ? selectedId : "";
  if (activeFontAliasRequest) activeFontAliasRequest.selectedFontId = fontAliasFontSelect.value;
  updateFontAliasPreview();
}

function closeFontAliasMappingDialog() {
  if (activeFontAliasRequest?.submitting) return;
  if (fontAliasDialog.open) fontAliasDialog.close();
}

function openFontAliasMappingDialog(selection, actionButton) {
  const order = getActiveOrder();
  if (!order) return;
  const display = getCustomerFontResolutionDisplay(selection);
  const activeResolvedFont = display.font && !display.font.isArchived && !display.font.archivedAt && !display.font.deletedAt
    ? FONT_BY_ID.get(display.font.id)
    : null;
  activeFontAliasRequest = {
    orderId: order.id,
    selection,
    existingAlias: display.alias,
    selectedFontId: activeResolvedFont?.id || "",
    confirmReplacement: false,
    submitting: false,
  };
  fontAliasRestoreFocusTarget = actionButton;
  fontAliasMarketplaceName.textContent = selection.name;
  fontAliasSearchInput.value = "";
  fontAliasPreview.textContent = getRawTextLines(getCurrentSettings().text)[selection.lineIndex] || "No current design line";
  fontAliasConfirmButton.textContent = "Map Font";
  setFontAliasStatus();
  renderFontAliasOptions();
  fontAliasDialog.showModal();
  fontAliasSearchInput.focus();
}

function upsertWorkspaceFontAlias(alias) {
  if (!alias || typeof alias !== "object") return;
  const normalizedAlias = normalizeCustomerFontAlias(alias.normalizedAlias) || normalizeCustomerFontAlias(alias.aliasName);
  const index = workspaceFontAliases.findIndex((candidate) => (
    (normalizeCustomerFontAlias(candidate?.normalizedAlias) || normalizeCustomerFontAlias(candidate?.aliasName)) === normalizedAlias
  ));
  if (index >= 0) workspaceFontAliases.splice(index, 1, alias);
  else workspaceFontAliases.push(alias);
}

function replaceSettingsLine(settings, settingsIndex, savedLine) {
  const normalized = normalizeSettings(settings);
  if (!Number.isInteger(settingsIndex) || settingsIndex < 0 || settingsIndex >= normalized.lines.length || !savedLine) return normalized;
  const lines = normalized.lines.map((line, index) => index === settingsIndex
    ? { ...line, ...savedLine, kind: savedLine.kind === "fixedSvg" ? "fixedSvg" : line.kind }
    : line);
  return normalizeSettings({ ...normalized, lines });
}

function renderReconciledFontAliasOrder(order) {
  if (order?.id !== activeOrderItemId) return;
  applySettings(order.settings);
  renderOrderList();
  renderCustomerFontSelections(order);
  render();
}

function rebaseFontAliasDraftLine({ draftLine, previousLine, authoritativeLine, preserveDraftFont = false }) {
  const rebasedLine = { ...authoritativeLine };
  if (!draftLine || !previousLine) return rebasedLine;

  const fixedLine = draftLine.kind === "fixedSvg" || authoritativeLine.kind === "fixedSvg";
  const draftKeys = fixedLine
    ? ["svgSizeMm", "offsetXMm", "offsetYMm", "backingBorder", "layer"]
    : [
        "bridgeMm",
        "lineBridgeMm",
        "offsetXMm",
        "offsetYMm",
        "fontSizeMm",
        "horizontalScale",
        "verticalScale",
        "lockTextHeight",
        "fontBridgingEnabled",
      ];
  if (!fixedLine && preserveDraftFont) draftKeys.push("fontId");
  for (const key of draftKeys) {
    if (settingsValueChanged(draftLine[key], previousLine[key])) rebasedLine[key] = draftLine[key];
  }
  return rebasedLine;
}

function reconcileMappedDesignLine(order, draftSettings, savedLine, orderRevision, designRevision, designStateInvalidated = false) {
  if (!order || !savedLine || !Number.isInteger(savedLine.lineIndex)) return;
  const draft = normalizeSettings(draftSettings);
  const previousPublishedSettings = normalizeSettings(order.publishedSnapshot?.settings || order.settings);
  const rebasedDraftLine = rebaseFontAliasDraftLine({
    draftLine: draft.lines[savedLine.lineIndex],
    previousLine: previousPublishedSettings.lines[savedLine.lineIndex],
    authoritativeLine: savedLine,
  });
  order.settings = replaceSettingsLine(draft, savedLine.lineIndex, rebasedDraftLine);
  order.text = order.settings.text;
  order.revision = normalizeStoredRevision(orderRevision);
  order.designRevision = normalizeStoredRevision(designRevision);

  if (order.publishedSnapshot) {
    order.publishedSnapshot.settings = replaceSettingsLine(order.publishedSnapshot.settings, savedLine.lineIndex, savedLine);
    order.publishedSnapshot.text = order.publishedSnapshot.settings.text;
    order.publishedSnapshot.revision = order.revision;
    order.publishedSnapshot.designRevision = order.designRevision;
    if (designStateInvalidated) {
      clearOrderCompletionState(order.publishedSnapshot, order.publishedSnapshot.settings);
    }
  }
  if (designStateInvalidated) {
    clearOrderCompletionState(order, order.settings);
  }

  suppressBatchSyncLocalNotice = true;
  persistBatchState({ skipRemoteSave: true });
  suppressBatchSyncLocalNotice = false;
  renderReconciledFontAliasOrder(order);
}

function applyMappedFontToDraftLine(order, draftSettings, selection, fontId) {
  if (!order || !fontId) return false;
  const draft = normalizeSettings(draftSettings);
  const draftLine = getTextLineItemsFromSettings(draft)
    .find((item) => item.textLineIndex === selection?.lineIndex);
  if (!draftLine) return false;

  order.settings = replaceSettingsLine(draft, draftLine.settingsIndex, { fontId });
  order.text = order.settings.text;
  suppressBatchSyncLocalNotice = true;
  persistBatchState({ skipRemoteSave: true });
  suppressBatchSyncLocalNotice = false;
  renderReconciledFontAliasOrder(order);
  return true;
}

function settingsValueChanged(currentValue, previousValue) {
  return JSON.stringify(currentValue) !== JSON.stringify(previousValue);
}

function getFontAliasLineSequence(settings) {
  const normalized = normalizeSettings(settings);
  const textBySettingsIndex = new Map(
    getTextLineItemsFromSettings(normalized).map((item) => [item.settingsIndex, item.text]),
  );
  return normalized.lines.map((line, settingsIndex) => {
    const text = line.kind === "fixedSvg" ? null : textBySettingsIndex.get(settingsIndex) ?? "";
    return {
      settingsIndex,
      kind: line.kind,
      line,
      text,
      identity: line.kind === "fixedSvg"
        ? `fixed:${line.fixedDesignId || ""}:${line.fixedDesignVersion || ""}`
        : `text:${text}`,
    };
  });
}

function countFontAliasLineIdentities(sequence) {
  const counts = new Map();
  for (const item of sequence) counts.set(item.identity, (counts.get(item.identity) || 0) + 1);
  return counts;
}

function buildUnambiguousFontAliasLineRebase(previousSettings, latestSettings) {
  const previous = getFontAliasLineSequence(previousSettings);
  const latest = getFontAliasLineSequence(latestSettings);
  const previousCounts = countFontAliasLineIdentities(previous);
  const latestCounts = countFontAliasLineIdentities(latest);

  const eligibleIdentity = (identity) => previousCounts.get(identity) === 1 && latestCounts.get(identity) === 1;
  const lengths = Array.from({ length: previous.length + 1 }, () => Array(latest.length + 1).fill(0));
  for (let previousIndex = previous.length - 1; previousIndex >= 0; previousIndex -= 1) {
    for (let latestIndex = latest.length - 1; latestIndex >= 0; latestIndex -= 1) {
      const matches = previous[previousIndex].identity === latest[latestIndex].identity
        && eligibleIdentity(previous[previousIndex].identity);
      lengths[previousIndex][latestIndex] = matches
        ? 1 + lengths[previousIndex + 1][latestIndex + 1]
        : Math.max(lengths[previousIndex + 1][latestIndex], lengths[previousIndex][latestIndex + 1]);
    }
  }

  const rebase = new Map();
  let previousIndex = 0;
  let latestIndex = 0;
  while (previousIndex < previous.length && latestIndex < latest.length) {
    const matches = previous[previousIndex].identity === latest[latestIndex].identity
      && eligibleIdentity(previous[previousIndex].identity);
    if (matches) {
      rebase.set(previous[previousIndex].settingsIndex, latest[latestIndex].settingsIndex);
      previousIndex += 1;
      latestIndex += 1;
    } else if (lengths[previousIndex + 1][latestIndex] >= lengths[previousIndex][latestIndex + 1]) {
      previousIndex += 1;
    } else {
      latestIndex += 1;
    }
  }
  return rebase;
}

function getRetainedFontAliasLine(previousSettings, latestSettings, selection, lineRebase = null) {
  const previousLine = getTextLineItemsFromSettings(previousSettings)
    .find((item) => item.textLineIndex === selection?.lineIndex);
  if (!previousLine) return null;
  const mappedSettingsIndex = (lineRebase || buildUnambiguousFontAliasLineRebase(previousSettings, latestSettings))
    .get(previousLine.settingsIndex);
  if (!Number.isInteger(mappedSettingsIndex)) return null;
  return getTextLineItemsFromSettings(latestSettings)
    .find((item) => item.settingsIndex === mappedSettingsIndex) || null;
}

function rebaseFontAliasDraftSettings({ draftSettings, previousPublishedSettings, latestPublishedSettings, selection }) {
  const draft = normalizeSettings(draftSettings);
  const previous = normalizeSettings(previousPublishedSettings);
  const latest = normalizeSettings(latestPublishedSettings);
  const previousSequence = getFontAliasLineSequence(previous);
  const draftSequence = getFontAliasLineSequence(draft);
  const latestSequence = getFontAliasLineSequence(latest);
  const previousToDraft = buildUnambiguousFontAliasLineRebase(previous, draft);
  const previousToLatest = buildUnambiguousFontAliasLineRebase(previous, latest);
  const draftToPrevious = new Map([...previousToDraft].map(([previousIndex, draftIndex]) => [draftIndex, previousIndex]));
  const latestToPrevious = new Map([...previousToLatest].map(([previousIndex, latestIndex]) => [latestIndex, previousIndex]));
  const previousCounts = countFontAliasLineIdentities(previousSequence);
  const draftCounts = countFontAliasLineIdentities(draftSequence);
  const draftItemsByIdentity = new Map();
  for (const item of draftSequence) {
    const matchingItems = draftItemsByIdentity.get(item.identity) || [];
    matchingItems.push(item);
    draftItemsByIdentity.set(item.identity, matchingItems);
  }
  const draftInsertionSettingsIndexes = new Set();
  for (const [identity, matchingItems] of draftItemsByIdentity) {
    const surplusCount = matchingItems.length - (previousCounts.get(identity) || 0);
    if (surplusCount <= 0) continue;
    const unmatchedItems = matchingItems.filter((item) => !draftToPrevious.has(item.settingsIndex));
    for (const item of unmatchedItems.slice(-surplusCount)) {
      draftInsertionSettingsIndexes.add(item.settingsIndex);
    }
  }
  const rebased = { ...latest };
  for (const key of ["presetId", "boundingSizePresetId", "backingMm", "weldExportedDesign", "notchFill", "uppercaseText", "customNotes"]) {
    if (settingsValueChanged(draft[key], previous[key])) rebased[key] = draft[key];
  }

  const selectedPreviousLine = getTextLineItemsFromSettings(previous)
    .find((item) => item.textLineIndex === selection?.lineIndex);
  const selectedSettingsIndex = selectedPreviousLine?.settingsIndex ?? -1;
  const localInsertionsBeforeLatestIndex = new Map();
  for (let draftSequenceIndex = 0; draftSequenceIndex < draftSequence.length; draftSequenceIndex += 1) {
    const draftItem = draftSequence[draftSequenceIndex];
    if (draftToPrevious.has(draftItem.settingsIndex) || !draftInsertionSettingsIndexes.has(draftItem.settingsIndex)) continue;

    let targetLatestIndex = latestSequence.length;
    for (let nextDraftIndex = draftSequenceIndex + 1; nextDraftIndex < draftSequence.length; nextDraftIndex += 1) {
      const nextPreviousIndex = draftToPrevious.get(draftSequence[nextDraftIndex].settingsIndex);
      const nextLatestIndex = previousToLatest.get(nextPreviousIndex);
      if (Number.isInteger(nextLatestIndex)) {
        targetLatestIndex = nextLatestIndex;
        break;
      }
    }
    const insertions = localInsertionsBeforeLatestIndex.get(targetLatestIndex) || [];
    insertions.push({ ...draftItem, line: { ...draftItem.line } });
    localInsertionsBeforeLatestIndex.set(targetLatestIndex, insertions);
  }

  const mergedSequence = [];
  for (let latestSequenceIndex = 0; latestSequenceIndex <= latestSequence.length; latestSequenceIndex += 1) {
    mergedSequence.push(...(localInsertionsBeforeLatestIndex.get(latestSequenceIndex) || []));
    if (latestSequenceIndex === latestSequence.length) break;

    const latestItem = latestSequence[latestSequenceIndex];
    const previousIndex = latestToPrevious.get(latestItem.settingsIndex);
    if (!Number.isInteger(previousIndex)) {
      mergedSequence.push({ ...latestItem, line: { ...latestItem.line } });
      continue;
    }

    const previousItem = previousSequence.find((item) => item.settingsIndex === previousIndex);
    const draftIndex = previousToDraft.get(previousIndex);
    if (!Number.isInteger(draftIndex)) {
      const definitelyDeletedLocally = previousCounts.get(previousItem?.identity) === 1
        && !draftCounts.has(previousItem?.identity);
      if (!definitelyDeletedLocally) mergedSequence.push({ ...latestItem, line: { ...latestItem.line } });
      continue;
    }

    const draftItem = draftSequence.find((item) => item.settingsIndex === draftIndex);
    mergedSequence.push({
      ...latestItem,
      line: rebaseFontAliasDraftLine({
        draftLine: draftItem?.line,
        previousLine: previousItem?.line,
        authoritativeLine: latestItem.line,
        preserveDraftFont: previousIndex !== selectedSettingsIndex,
      }),
    });
  }

  rebased.text = mergedSequence
    .filter((item) => item.kind !== "fixedSvg")
    .map((item) => item.text ?? "")
    .join("\n");
  rebased.lines = mergedSequence.map((item) => item.line);
  return normalizeSettings(rebased);
}

function refreshFontAliasRestoreFocusTarget(selection) {
  const matchingAction = customerFontSelections.querySelector(`[data-font-alias-line-index="${selection?.lineIndex}"]`);
  fontAliasRestoreFocusTarget = matchingAction instanceof HTMLElement ? matchingAction : textInput;
}

async function postFontAliasMapping(payload, accessToken) {
  const response = await fetch("/api/font-aliases", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  let responsePayload = {};
  try {
    responsePayload = await response.json();
  } catch {
    responsePayload = {};
  }
  if (!response.ok) {
    throw Object.assign(new Error(responsePayload.error || "Unable to save this font mapping."), {
      status: response.status,
      code: responsePayload.code || null,
      payload: responsePayload,
    });
  }
  return responsePayload;
}

async function recoverFontAliasConflict(error, request, order) {
  if (Array.isArray(error?.payload?.fontAliases)) workspaceFontAliases = error.payload.fontAliases;
  const selection = request?.selection;
  try {
    const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
    const snapshot = productionBatchContext?.id
      ? await runProductionBatchRequestWithSessionRefresh(
        (requestToken) => fetchProductionBatchSnapshot(productionBatchContext.id, requestToken),
        accessToken,
      )
      : null;
    const remoteOrder = snapshot?.orderItems?.find((candidate) => candidate?.id === order?.id);
    const latestPublishedOrder = normalizeStoredPublishedSnapshot(remoteOrder);
    if (latestPublishedOrder && selection) {
      const retainedLine = getRetainedFontAliasLine(
        request.previousPublishedSettings,
        latestPublishedOrder.settings,
        selection,
      );
      request.omitLineMutation = !retainedLine;
      request.authoritativeLineSettingsIndex = retainedLine?.settingsIndex ?? null;
      order.publishedSnapshot = latestPublishedOrder;
      applyProductionBatchAuditToOrder(order, latestPublishedOrder);
      order.settings = rebaseFontAliasDraftSettings({
        draftSettings: request.draftSettings,
        previousPublishedSettings: request.previousPublishedSettings,
        latestPublishedSettings: latestPublishedOrder.settings,
        selection,
      });
      order.text = order.settings.text;
      suppressBatchSyncLocalNotice = true;
      persistBatchState({ skipRemoteSave: true });
      suppressBatchSyncLocalNotice = false;
      renderReconciledFontAliasOrder(order);
    }
  } catch {
    // The authoritative alias snapshot still lets the operator retry after a batch refresh failure.
  }

  if (activeFontAliasRequest === request) {
    request.existingAlias = getWorkspaceFontAlias(request.selection.name);
    request.confirmReplacement = false;
  }
  if (order?.id === activeOrderItemId) {
    renderCustomerFontSelections(order);
    refreshFontAliasRestoreFocusTarget(selection);
  }
  setFontAliasStatus(error.message, "error");
  fontAliasConfirmButton.textContent = "Map Font";
  updateFontAliasPreview();
}

async function submitFontAliasMapping() {
  const request = activeFontAliasRequest;
  const order = orders.find((candidate) => candidate.id === request?.orderId) || null;
  const target = getActiveFontAliasTarget();
  if (!request || !order || !target || request.submitting) return;

  const existingFont = request.existingAlias
    ? FONT_BY_ID.get(request.existingAlias.fontId) || request.existingAlias.font
    : null;
  if (existingFont && request.existingAlias.fontId !== target.id && !request.confirmReplacement) {
    setFontAliasStatus(`${request.selection.name} is currently mapped to ${existingFont.displayName || existingFont.label || existingFont.id}. Replace this mapping with ${target.displayName || target.label || target.id}?`);
    request.confirmReplacement = true;
    fontAliasConfirmButton.textContent = "Replace Mapping";
    return;
  }

  const publishedSettings = order.publishedSnapshot?.settings || order.settings;
  const publishedLines = getTextLineItemsFromSettings(publishedSettings);
  const persistedLine = request.omitLineMutation
    ? null
    : Number.isInteger(request.authoritativeLineSettingsIndex)
      ? publishedLines.find((item) => item.settingsIndex === request.authoritativeLineSettingsIndex)
      : publishedLines.find((item) => item.textLineIndex === request.selection.lineIndex);
  const payload = {
    aliasName: request.selection.name,
    fontId: target.id,
    expectedAliasRevision: Number.isInteger(request.existingAlias?.revision)
      ? request.existingAlias.revision
      : null,
  };
  if (persistedLine) {
    if (!order.designId || order.revision == null || order.designRevision == null) {
      setFontAliasStatus("This design needs to be refreshed before its font mapping can be changed.", "error");
      return;
    }
    Object.assign(payload, {
      orderItemId: order.id,
      designId: order.designId,
      lineIndex: persistedLine.settingsIndex,
      expectedOrderRevision: order.revision,
      expectedDesignRevision: order.designRevision,
    });
  }

  request.draftSettings = order.id === activeOrderItemId
    ? normalizeSettings(getCurrentSettings())
    : normalizeSettings(order.settings);
  if (typeof request.selectionWasDraftOnly !== "boolean") {
    request.selectionWasDraftOnly = !persistedLine && Boolean(
      getTextLineItemsFromSettings(request.draftSettings)
        .find((item) => item.textLineIndex === request.selection.lineIndex),
    );
  }
  request.previousPublishedSettings = normalizeSettings(publishedSettings);
  setFontAliasDialogSubmitting(true);
  setFontAliasStatus("Saving font mapping…");
  try {
    const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
    const result = await runProductionBatchRequestWithSessionRefresh(
      (requestToken) => postFontAliasMapping(payload, requestToken),
      accessToken,
    );
    upsertWorkspaceFontAlias(result.alias);
    request.existingAlias = result.alias;
    if (result.line) {
      reconcileMappedDesignLine(
        order,
        request.draftSettings,
        result.line,
        result.orderRevision,
        result.designRevision,
        result.designStateInvalidated,
      );
    }
    const appliedToDraftLine = !result.line && request.selectionWasDraftOnly
      ? applyMappedFontToDraftLine(
        order,
        request.draftSettings,
        request.selection,
        result.alias?.fontId || target.id,
      )
      : false;
    if (order.id === activeOrderItemId) {
      renderCustomerFontSelections(order);
      refreshFontAliasRestoreFocusTarget(request.selection);
    }

    if (!result.line) {
      setFontAliasStatus(
        appliedToDraftLine
          ? `Mapping applied to draft Line ${request.selection.lineIndex + 1}. Save this design to persist the line.`
          : `Mapping saved for future Line ${request.selection.lineIndex + 1}. No current design line was changed.`,
        "success",
      );
      fontAliasConfirmButton.textContent = "Map Font";
      setFontAliasDialogSubmitting(false);
      fontAliasConfirmButton.disabled = true;
      return;
    }

    setFontAliasDialogSubmitting(false);
    closeFontAliasMappingDialog();
  } catch (error) {
    if (error?.status === 409 && error?.code === "FONT_ALIAS_CONFLICT") {
      await recoverFontAliasConflict(error, request, order);
      setFontAliasDialogSubmitting(false);
      return;
    }
    setFontAliasDialogSubmitting(false);
    setFontAliasStatus(error instanceof Error ? error.message : "Unable to save this font mapping.", "error");
    updateFontAliasPreview();
  }
}

function renderCustomerFontSelections(order) {
  const selections = normalizeCustomerFontSelections(order?.source?.customerFontSelections);
  const rows = selections.map((selection) => {
    const row = document.createElement("div");
    row.className = "customer-font-selection";
    const display = getCustomerFontResolutionDisplay(selection);
    const copy = document.createElement("span");
    const mapping = document.createElement("span");
    mapping.textContent = ` (${display.label})`;
    // A working mapping is already shown in the line's Font control; only problems need the space.
    mapping.classList.toggle("visually-hidden", display.resolved && !display.archived);
    copy.append(formatCustomerFontSelection(selection), mapping);
    row.title = copy.textContent;
    const action = document.createElement("button");
    action.type = "button";
    action.className = "customer-font-map-button";
    action.dataset.fontAliasLineIndex = String(selection.lineIndex);
    if (display.resolved) {
      action.setAttribute("aria-label", "Change font mapping");
      action.title = "Change font mapping";
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3ZM13.5 8.5 16 11");
      icon.append(path);
      action.append(icon);
    } else {
      action.textContent = "Map font";
    }
    row.append(copy, action);
    return row;
  });
  customerFontSelections.replaceChildren(...rows);
  customerFontSelections.hidden = rows.length === 0;
}

/** Customer choices the app has no field for; order import keeps them only as text. */
function fillUnmatchedOptions(container, options) {
  const rows = (Array.isArray(options) ? options : []).map(({ name, value }) => {
    const row = document.createElement("span");
    row.className = "unmatched-option";
    const strong = document.createElement("strong");
    strong.textContent = value;
    row.append(`${name}: `, strong);
    return row;
  });
  const heading = document.createElement("span");
  heading.className = "unmatched-options-heading";
  const hint = document.createElement("span");
  hint.className = "unmatched-options-hint";
  hint.textContent = "(not used by the app yet)";
  heading.append("Other options ", hint);
  container.replaceChildren(...(rows.length ? [heading, ...rows] : []));
  container.hidden = rows.length === 0;
}

function getVisibleBatchOrders() {
  const searchTerm = orderSearchInput.value.trim().toLowerCase();
  return orders.filter((order) => !searchTerm || `${buildBatchOrderNumber(order)} ${order.text} ${order.source?.orderNumber || ""} ${order.source?.listingId || ""} ${order.source?.buyerName || ""}`.toLowerCase().includes(searchTerm));
}

function renderBatchSelection() {
  const availableIds = new Set(orders.map((order) => order.id));
  for (const id of checkedBatchItemIds) if (!availableIds.has(id)) checkedBatchItemIds.delete(id);
  const visibleOrders = getVisibleBatchOrders();
  const checkedVisibleCount = visibleOrders.filter((order) => checkedBatchItemIds.has(order.id)).length;
  batchSelectedCount.textContent = `${checkedBatchItemIds.size} selected`;
  selectVisibleBatchItems.checked = visibleOrders.length > 0 && checkedVisibleCount === visibleOrders.length;
  selectVisibleBatchItems.indeterminate = checkedVisibleCount > 0 && checkedVisibleCount < visibleOrders.length;
  selectVisibleBatchItems.disabled = selectedBatchActionBusy || !visibleOrders.length;
  for (const { button } of selectedBatchActionButtons) button.disabled = selectedBatchActionBusy || !checkedBatchItemIds.size;
  orderList.querySelectorAll(".batch-item-checkbox").forEach((checkbox) => {
    checkbox.checked = checkedBatchItemIds.has(checkbox.dataset.orderItemId);
    checkbox.disabled = selectedBatchActionBusy;
  });
}

function renderOrderList() {
  const searchTerm = orderSearchInput.value.trim().toLowerCase();
  const visibleOrders = orders.filter((order) => {
    if (!searchTerm) {
      return true;
    }

    return `${buildBatchOrderNumber(order)} ${order.text} ${order.source?.orderNumber || ""} ${order.source?.listingId || ""} ${order.source?.buyerName || ""}`
      .toLowerCase()
      .includes(searchTerm);
  });
  const completeCount = orders.filter((order) => order.status === "captured" || order.status === "exported").length;
  const progressCount = orders.filter((order) => order.status === "in-progress").length;
  const notStartedCount = orders.filter((order) => order.status === "not-started").length;
  const orderItemCount = orders.reduce((total, order) => total + parseColorCountQuantity(order), 0);
  const exportableCount = orders.filter(orderHasRenderableDesign).length;
  const readyToExportCount = orders.filter(isOrderReadyForExport).length;
  const allExportableOrdersReady = exportableCount > 0 && readyToExportCount === exportableCount;

  orderCountOutput.textContent = String(orders.length);
  orderItemCountOutput.textContent = String(orderItemCount);
  // This list redraws often, so only a changed number goes to the menu.
  if (isProductionBatchSyncEnabled() && orderItemCount !== shownAcrylicUnits) {
    shownAcrylicUnits = orderItemCount;
    batchUnitCounts.setLocal("acrylic", orderItemCount);
  }
  completeCountOutput.textContent = `${completeCount} of ${orders.length}`;
  progressCountOutput.textContent = String(progressCount);
  if (notStartedCountOutput) {
    notStartedCountOutput.textContent = String(notStartedCount);
  }
  clearBatchButton.disabled = orders.length === 0;
  tagBatchInShipStationButton.disabled = !canAttemptProductionBatchSave() || tagBatchInShipStationBusy;
  if (showColorCountsButton) {
    showColorCountsButton.disabled = orders.length === 0;
  }
  exportCompletedButton.disabled = !allExportableOrdersReady;
  copyCompletedButton.disabled = !allExportableOrdersReady || !canCopySvgToClipboard();
  sendToLightBurnButton.disabled = !allExportableOrdersReady || sendToLightBurnBusy;
  orderList.replaceChildren();

  if (!orders.length) {
    const empty = document.createElement("p");
    empty.className = "order-empty";
    empty.textContent = "Add a design manually or import Etsy clipboard data. Each personalized line item becomes its own batch row.";
    orderList.append(empty);
  }

  if (orders.length && !visibleOrders.length) {
    const empty = document.createElement("p");
    empty.className = "order-empty";
    empty.textContent = "No designs match the current search.";
    orderList.append(empty);
  }

  visibleOrders.forEach((order) => {
    const row = document.createElement("div");
    row.className = `order-row${order.id === activeOrderItemId ? " active" : ""}`;
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "batch-item-checkbox";
    checkbox.dataset.orderItemId = order.id;
    checkbox.setAttribute("aria-label", `Select ${buildBatchOrderNumber(order)}: ${order.text || "Blank design"}`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) checkedBatchItemIds.add(order.id);
      else checkedBatchItemIds.delete(order.id);
      renderBatchSelection();
    });

    const item = document.createElement("button");
    item.type = "button";
    item.className = "order-item";
    item.setAttribute("role", "listitem");

    const header = document.createElement("div");
    header.className = "order-item-header";

    const title = document.createElement("div");
    title.className = "order-item-title";
    renderBatchOrderNumberInto(title, order, { inButton: true });

    const analysisSummary = getBatchAnalysisSummary(order);
    const analysisIndicator = document.createElement("span");
    renderAnalysisIndicator(analysisIndicator, analysisSummary);

    const status = document.createElement("span");
    status.className = `order-status ${order.status}`;
    status.textContent = statusLabels[order.status];

    const body = document.createElement("div");
    body.className = "order-item-body";

    const productImage = createBatchProductImage(order);
    const copy = document.createElement("div");
    copy.className = "order-item-copy";

    const recipientText = document.createElement("div");
    recipientText.className = "order-item-recipient";
    recipientText.textContent = `Buyer: ${buildBatchRecipient(order)}`;
    recipientText.title = buildBatchRecipient(order);

    const personalizationText = document.createElement("div");
    personalizationText.className = "order-item-personalization";
    personalizationText.textContent = `Personalization: ${buildBatchPersonalization(order)}`;
    personalizationText.title = buildBatchPersonalization(order);

    header.append(title, analysisIndicator, status);
    copy.append(recipientText, personalizationText);
    body.append(productImage, copy);
    item.append(header, body);
    item.addEventListener("click", () => selectOrder(order.id));

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "secondary-action order-delete-button";
    deleteButton.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M9 3h6l1 2h4v2H4V5h4l1-2Zm1 7h2v8h-2v-8Zm4 0h2v8h-2v-8ZM7 10h2v8H7v-8Zm-1 11V8h12v13H6Z" />
      </svg>
    `;
    deleteButton.setAttribute("aria-label", `Delete ${buildBatchOrderNumber(order)}`);
    deleteButton.addEventListener("click", (event) => {
      event.stopPropagation();
      void deleteOrder(order.id);
    });

    row.append(checkbox, item, deleteButton);
    orderList.append(row);
  });

  renderBatchSelection();
  const activeOrder = getActiveOrder();
  editorPanel.classList.toggle("is-hidden", !activeOrder);
  syncOrderMetadataControls(activeOrder);
  renderListingReference(activeOrder);
  renderImportedColor(activeOrder);
  renderPresetListingIndicator(activeOrder);
  renderCustomerFontSelections(activeOrder);
  fillUnmatchedOptions(unmatchedOptions, unmatchedOptionsByOrderId.get(activeOrder?.id));
  renderBatchOrderNumberInto(activeOrderName, activeOrder, { fallback: "No design selected" });
  activeOrderMeta.textContent = buildActiveMeta(activeOrder);
  renderProductionBatchToast(activeOrder);
  updateCaptureButtonState(activeOrder);
  downloadButton.disabled = !activeOrder || !isOrderReadyForExport(activeOrder);
  copyButton.disabled = !activeOrder || !isOrderReadyForExport(activeOrder) || !canCopySvgToClipboard();
  copyLayoutControlsButton.disabled = !canCopyLayoutControls(activeOrder);
  pasteLayoutControlsButton.disabled = !canPasteLayoutControls(activeOrder);
  saveAsFixedDesignButton.disabled = fixedDesignCaptureBusy || !canSaveActiveAsFixedDesign(activeOrder);
  saveAsFixedDesignButton.title = canSaveActiveAsFixedDesign(activeOrder)
    ? "Save the saved face geometry to Fixed Designs"
    : "Save this design first and wait for geometry analysis to finish.";
  insertFixedDesignButton.disabled = !activeOrder;
  saveAsNewPresetButton.disabled = !activeOrder;
  overwritePresetButton.disabled = !activeOrder || !getPresetDefinitionForEditor(presetInput.value);
  assignPresetToListingButton.disabled = !activeOrder?.source?.listingId;
  reloadPresetButton.disabled = !activeOrder;
  renderRefreshButtons();
}

function hideInitialBatchLoading() {
  if (!initialBatchLoading) {
    return;
  }

  initialBatchLoading.hidden = true;
}

function getFontMetaLabel(font) {
  const kind = font.isArchived ? "Archived" : "Available";
  const format = font.fileFormat ? font.fileFormat.toUpperCase() : "font";
  const version = font.version ? `v${font.version}` : "v1";
  return `${kind} · ${format} · ${version}`;
}

function getFixedDesignMetaLabel(fixedDesign) {
  if (!fixedDesign) {
    return "Upload or choose a fixed SVG design.";
  }

  return `${fixedDesign.stateLabel || "Available"} - SVG - v${fixedDesign.version || 1}`;
}

function setFixedDesignEditorStatus(message, state = "pending") {
  if (!fixedDesignEditorStatus) {
    return;
  }

  fixedDesignEditorStatus.textContent = message;
  fixedDesignEditorStatus.dataset.state = state;
}

function setFixedDesignVersionStatus(message = "") {
  if (!fixedDesignVersionStatus) {
    return;
  }

  fixedDesignVersionStatus.textContent = message;
}

function clearFixedDesignVersionPreview() {
  if (stagedFixedDesignVersionPreviewUrl) {
    URL.revokeObjectURL(stagedFixedDesignVersionPreviewUrl);
    stagedFixedDesignVersionPreviewUrl = null;
  }
  if (fixedDesignVersionPreviewImage) {
    fixedDesignVersionPreviewImage.removeAttribute("src");
    fixedDesignVersionPreviewImage.alt = "";
  }
  if (fixedDesignVersionPreview) {
    fixedDesignVersionPreview.hidden = true;
  }
}

function showFixedDesignVersionPreview(file) {
  clearFixedDesignVersionPreview();
  if (!file || !fixedDesignVersionPreview || !fixedDesignVersionPreviewImage) {
    return;
  }

  stagedFixedDesignVersionPreviewUrl = URL.createObjectURL(file);
  fixedDesignVersionPreviewImage.src = stagedFixedDesignVersionPreviewUrl;
  fixedDesignVersionPreviewImage.alt = `Preview of ${file.name || "selected SVG"}`;
  fixedDesignVersionPreview.hidden = false;
}

function handleFixedDesignApiError(error, fallbackMessage, options = {}) {
  if (isProductionBatchAuthenticationError(error)) {
    const detail = options.authDetail || "Production batch session expired. Sign in again to manage fixed designs.";
    handleProductionBatchAuthenticationRequired(detail);
    if (options.versionDialog) {
      setFixedDesignVersionStatus(detail);
    } else {
      setFixedDesignEditorStatus(detail, "pending");
    }
    return;
  }

  const message = error instanceof Error ? error.message : fallbackMessage;
  if (options.versionDialog) {
    setFixedDesignVersionStatus(message);
  } else {
    setFixedDesignEditorStatus(message, "error");
  }
}

function stageFixedDesignVersionFile(file) {
  if (!file) {
    stagedFixedDesignVersionFile = null;
    clearFixedDesignVersionPreview();
    setFixedDesignVersionStatus("");
    if (loadFixedDesignVersionConfirmButton) {
      loadFixedDesignVersionConfirmButton.disabled = true;
    }
    return;
  }

  if (!/\.svg$/i.test(file.name || "")) {
    stagedFixedDesignVersionFile = null;
    clearFixedDesignVersionPreview();
    setFixedDesignVersionStatus("Choose an SVG file to load as the new version.");
    if (loadFixedDesignVersionConfirmButton) {
      loadFixedDesignVersionConfirmButton.disabled = true;
    }
    return;
  }

  stagedFixedDesignVersionFile = file;
  showFixedDesignVersionPreview(file);
  const action = fixedDesignVersionDialogMode === "create" ? "upload" : "load";
  setFixedDesignVersionStatus(`Ready to ${action} ${file.name}.`);
  if (loadFixedDesignVersionConfirmButton) {
    loadFixedDesignVersionConfirmButton.disabled = false;
  }
}

function getSelectedFixedDesign() {
  return fixedDesignRecords.find((record) => record.id === selectedFixedDesignId) || null;
}

function getVisibleFixedDesignRecords() {
  const activeRecords = fixedDesignRecords.filter((record) => !record.isDeleted);
  const query = fixedDesignSearchTerm.trim().toLowerCase();
  if (!query) {
    return activeRecords;
  }

  return activeRecords.filter((record) => (
    record.displayName.toLowerCase().includes(query)
    || String(record.fileName || "").toLowerCase().includes(query)
  ));
}

function getVisibleInsertFixedDesignRecords() {
  const activeRecords = fixedDesignRecords.filter((record) => !record.isDeleted);
  const query = insertFixedDesignSearchTerm.trim().toLowerCase();
  if (!query) {
    return activeRecords;
  }

  return activeRecords.filter((record) => (
    record.displayName.toLowerCase().includes(query)
    || String(record.fileName || "").toLowerCase().includes(query)
  ));
}

function getSelectedInsertFixedDesign() {
  return fixedDesignRecords.find((record) => record.id === insertFixedDesignSelectedId) || null;
}

function setInsertFixedDesignStatus(message = "", state = "pending") {
  insertFixedDesignStatusMessage = message;
  insertFixedDesignStatusState = state;
  if (insertFixedDesignStatus) {
    insertFixedDesignStatus.textContent = message;
    insertFixedDesignStatus.dataset.state = state;
    insertFixedDesignStatus.hidden = !message;
  }
}

function selectFirstInsertFixedDesignIfNeeded() {
  const visibleRecords = getVisibleInsertFixedDesignRecords();
  if (visibleRecords.some((record) => record.id === insertFixedDesignSelectedId)) {
    return;
  }

  insertFixedDesignSelectedId = visibleRecords[0]?.id || null;
}

function selectInsertFixedDesign(fixedDesignId) {
  if (!fixedDesignRecords.some((record) => record.id === fixedDesignId)) {
    return false;
  }

  insertFixedDesignSelectedId = fixedDesignId;
  renderInsertFixedDesignPicker();
  return true;
}

function selectFirstFixedDesignIfNeeded() {
  const activeRecords = fixedDesignRecords.filter((record) => !record.isDeleted);
  if (activeRecords.some((record) => record.id === selectedFixedDesignId)) {
    return;
  }
  if (!fixedDesignsLoaded && selectedFixedDesignId) {
    return;
  }

  selectedFixedDesignId = activeRecords[0]?.id || null;
}

function selectFixedDesign(fixedDesignId, options = {}) {
  const { updateRoute = true, replaceRoute = false } = options;
  if (!fixedDesignRecords.some((record) => record.id === fixedDesignId)) {
    return false;
  }

  selectedFixedDesignId = fixedDesignId;
  renderFixedDesignWorkspace();
  if (updateRoute) {
    writeAppRoute({ replace: replaceRoute, workspace: "fixedDesigns", itemId: selectedFixedDesignId });
  }
  return true;
}

async function refreshWorkspaceFixedDesigns(accessToken = null) {
  if (!accessToken) {
    setFixedDesignEditorStatus("Sign in to load fixed designs.", "pending");
    return;
  }
  if (fixedDesignsLoading) {
    return;
  }

  const loadRequestId = fixedDesignsLoadRequestId + 1;
  fixedDesignsLoadRequestId = loadRequestId;
  fixedDesignsLoading = true;
  setFixedDesignEditorStatus("Loading fixed designs...", "pending");
  try {
    const nextRecords = normalizeFixedDesignRecords(await fetchWorkspaceFixedDesigns({ accessToken, includeDeleted: true }));
    if (loadRequestId !== fixedDesignsLoadRequestId) {
      return;
    }
    fixedDesignRecords = nextRecords;
    fixedDesignsLoaded = true;
    selectFirstFixedDesignIfNeeded();
    renderFixedDesignWorkspace();
    const activeRecordCount = fixedDesignRecords.filter((record) => !record.isDeleted).length;
    setFixedDesignEditorStatus(
      activeRecordCount ? "Choose a fixed SVG design or upload a new one." : "Upload an SVG fixed design to start.",
      "pending",
    );
  } catch (error) {
    if (loadRequestId !== fixedDesignsLoadRequestId) {
      return;
    }
    fixedDesignsLoaded = false;
    renderFixedDesignWorkspace();
    handleFixedDesignApiError(error, "Unable to load fixed designs.");
  } finally {
    if (loadRequestId === fixedDesignsLoadRequestId) {
      fixedDesignsLoading = false;
    }
  }
}

function renderInsertFixedDesignPicker() {
  if (!insertFixedDesignList) {
    return;
  }

  if (insertFixedDesignSearchInput && insertFixedDesignSearchInput.value !== insertFixedDesignSearchTerm) {
    insertFixedDesignSearchInput.value = insertFixedDesignSearchTerm;
  }

  selectFirstInsertFixedDesignIfNeeded();
  const selectedFixedDesign = getSelectedInsertFixedDesign();
  const visibleRecords = getVisibleInsertFixedDesignRecords();

  insertFixedDesignList.replaceChildren();
  if (!fixedDesignsLoaded && fixedDesignsLoading) {
    const empty = document.createElement("p");
    empty.className = "batch-tools-note fixed-design-empty-state";
    empty.textContent = "Loading fixed designs...";
    insertFixedDesignList.append(empty);
  } else if (!visibleRecords.length) {
    const empty = document.createElement("p");
    empty.className = "batch-tools-note fixed-design-empty-state";
    empty.textContent = insertFixedDesignSearchTerm.trim()
      ? "No fixed designs match that search."
      : "No fixed designs are available yet.";
    insertFixedDesignList.append(empty);
  } else {
    visibleRecords.forEach((fixedDesign) => {
      const row = document.createElement("article");
      row.className = "fixed-design-row size-preset-row insert-fixed-design-row";
      row.classList.toggle("is-selected", fixedDesign.id === selectedFixedDesign?.id);
      row.role = "button";
      row.tabIndex = 0;
      row.dataset.fixedDesignId = fixedDesign.id;
      row.innerHTML = `
        <span class="size-preset-name fixed-design-row-name"></span>
        <span class="size-preset-meta fixed-design-row-meta"></span>
      `;
      row.querySelector(".fixed-design-row-name").textContent = fixedDesign.displayName;
      row.querySelector(".fixed-design-row-meta").textContent = `v${fixedDesign.version || 1} - ${fixedDesign.fileName || "SVG"}`;
      row.addEventListener("click", () => {
        selectInsertFixedDesign(fixedDesign.id);
      });
      row.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") {
          return;
        }

        event.preventDefault();
        selectInsertFixedDesign(fixedDesign.id);
      });
      insertFixedDesignList.append(row);
    });
  }

  insertFixedDesignSelectedName.textContent = selectedFixedDesign?.displayName || "None";
  insertFixedDesignSelectedMeta.textContent = selectedFixedDesign ? `v${selectedFixedDesign.version || 1}` : "None";
  insertFixedDesignSelectedFile.textContent = selectedFixedDesign?.fileName || "None";

  if (selectedFixedDesign?.publicUrl) {
    insertFixedDesignPreviewImage.src = selectedFixedDesign.publicUrl;
    insertFixedDesignPreviewImage.alt = `${selectedFixedDesign.displayName} SVG preview`;
    insertFixedDesignPreviewImage.hidden = false;
    insertFixedDesignPreviewEmptyState.hidden = true;
  } else {
    insertFixedDesignPreviewImage.removeAttribute("src");
    insertFixedDesignPreviewImage.alt = "";
    insertFixedDesignPreviewImage.hidden = true;
    insertFixedDesignPreviewEmptyState.hidden = false;
    insertFixedDesignPreviewEmptyState.textContent = selectedFixedDesign
      ? "This fixed design does not have a preview URL."
      : "Choose a fixed design to preview.";
  }

  if (insertFixedDesignConfirmButton) {
    insertFixedDesignConfirmButton.disabled = !selectedFixedDesign || !getActiveOrder();
  }

  setInsertFixedDesignStatus(insertFixedDesignStatusMessage, insertFixedDesignStatusState);
}

async function loadFixedDesignsForInsertPicker() {
  if (fixedDesignsLoaded) {
    const activeRecordCount = fixedDesignRecords.filter((record) => !record.isDeleted).length;
    setInsertFixedDesignStatus(
      activeRecordCount ? "Choose a fixed design to insert." : "No fixed designs are available yet.",
      "pending",
    );
    renderInsertFixedDesignPicker();
    return;
  }

  const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
  if (!accessToken) {
    setInsertFixedDesignStatus("Sign in to load fixed designs.", "error");
    renderInsertFixedDesignPicker();
    return;
  }

  productionBatchAccessToken = accessToken;
  const loadRequestId = fixedDesignsLoadRequestId + 1;
  fixedDesignsLoadRequestId = loadRequestId;
  fixedDesignsLoading = true;
  setInsertFixedDesignStatus("Loading fixed designs...", "pending");
  renderInsertFixedDesignPicker();
  try {
    const nextRecords = normalizeFixedDesignRecords(await fetchWorkspaceFixedDesigns({ accessToken, includeDeleted: true }));
    if (loadRequestId !== fixedDesignsLoadRequestId) {
      return;
    }
    fixedDesignRecords = nextRecords;
    fixedDesignsLoaded = true;
    selectFirstFixedDesignIfNeeded();
    selectFirstInsertFixedDesignIfNeeded();
    renderFixedDesignWorkspace();
    const activeRecordCount = fixedDesignRecords.filter((record) => !record.isDeleted).length;
    setInsertFixedDesignStatus(
      activeRecordCount ? "Choose a fixed design to insert." : "No fixed designs are available yet.",
      "pending",
    );
  } catch (error) {
    if (loadRequestId !== fixedDesignsLoadRequestId) {
      return;
    }
    fixedDesignsLoaded = false;
    const message = error instanceof Error ? error.message : "Unable to load fixed designs.";
    if (isProductionBatchAuthenticationError(error)) {
      handleProductionBatchAuthenticationRequired("Production batch session expired. Sign in again to insert fixed designs.");
    }
    setInsertFixedDesignStatus(message, "error");
  } finally {
    if (loadRequestId === fixedDesignsLoadRequestId) {
      fixedDesignsLoading = false;
      renderInsertFixedDesignPicker();
    }
  }
}

function closeInsertFixedDesignDialog() {
  if (insertFixedDesignDialog?.open) {
    insertFixedDesignDialog.close();
  }
}

function openInsertFixedDesignDialog() {
  const activeFixedDesignRecords = fixedDesignRecords.filter((record) => !record.isDeleted);
  insertFixedDesignSearchTerm = "";
  insertFixedDesignSelectedId = activeFixedDesignRecords.find((record) => record.id === insertFixedDesignSelectedId)?.id
    || activeFixedDesignRecords[0]?.id
    || null;
  setInsertFixedDesignStatus(
    fixedDesignsLoaded
      ? (activeFixedDesignRecords.length ? "Choose a fixed design to insert." : "No fixed designs are available yet.")
      : "Loading fixed designs...",
    "pending",
  );
  presetToolsMenu?.removeAttribute("open");
  renderInsertFixedDesignPicker();
  if (typeof insertFixedDesignDialog?.showModal === "function") {
    insertFixedDesignDialog.showModal();
  }
  insertFixedDesignSearchInput?.focus();
  void loadFixedDesignsForInsertPicker();
}

function insertSelectedFixedDesignIntoActiveOrder() {
  const selectedFixedDesign = getSelectedInsertFixedDesign();
  const activeOrder = getActiveOrder();
  if (!selectedFixedDesign || !activeOrder) {
    return;
  }

  const currentSettings = normalizeSettings(getCurrentSettings());
  const nextSettings = normalizeSettings({
    ...currentSettings,
    lines: [
      ...currentSettings.lines,
      createFixedDesignLineSettings(selectedFixedDesign),
    ],
  });

  activeOrder.text = currentSettings.text;
  activeOrder.settings = nextSettings;
  applySettings(nextSettings);
  updateActiveOrderFromControls();
  render();
  closeInsertFixedDesignDialog();
  updateWorkflowAlert(`Inserted fixed design ${selectedFixedDesign.displayName}.`, "success");
}

function removeFixedDesignLine(settingsIndex) {
  const activeOrder = getActiveOrder();
  const currentSettings = normalizeSettings(getCurrentSettings());
  const removedLine = currentSettings.lines[settingsIndex];
  if (!activeOrder || !isFixedSvgLineSettings(removedLine)) {
    return;
  }

  const removedFixedDesign = resolveFixedDesignReference(removedLine, fixedDesignRecords);
  const nextSettings = normalizeSettings({
    ...currentSettings,
    lines: currentSettings.lines.filter((_, index) => index !== settingsIndex),
  });

  activeOrder.text = currentSettings.text;
  activeOrder.settings = nextSettings;
  applySettings(nextSettings);
  updateActiveOrderFromControls();
  render();
  updateWorkflowAlert(`Removed fixed design ${removedFixedDesign.displayName}.`, "success");
}

function fixedDesignPresetItemUsesDesign(item, fixedDesignId) {
  return item?.fixedDesignId === fixedDesignId;
}

function presetUsesFixedDesign(preset, fixedDesignId) {
  if (!preset || !fixedDesignId) {
    return false;
  }

  if ((preset.fixedItems || []).some((item) => fixedDesignPresetItemUsesDesign(item, fixedDesignId))) {
    return true;
  }

  return (preset.fixedDesigns || []).some((fixedDesign) => (
    (fixedDesign?.items || []).some((item) => fixedDesignPresetItemUsesDesign(item, fixedDesignId))
  ));
}

function renderFixedDesignUsedByPresets() {
  if (!fixedDesignUsedByPresetsList || !fixedDesignUsedByPresetsEmptyState) {
    return;
  }

  const usedByPresets = selectedFixedDesignId
    ? getPresetOptions()
      .filter((preset) => presetUsesFixedDesign(getPresetDefinitionForEditor(preset.id), selectedFixedDesignId))
    : [];

  fixedDesignUsedByPresetsEmptyState.hidden = usedByPresets.length > 0;
  fixedDesignUsedByPresetsList.replaceChildren(...usedByPresets.map((preset) => {
    const link = document.createElement("a");
    link.className = "compact-preset-usage-link";
    link.href = buildAppPath("presets", preset.id);
    link.textContent = preset.label;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      setActiveWorkspace("presets", { routeItemId: preset.id });
      selectPresetEditorRow(preset.id);
    });
    return link;
  }));
}

function renderFixedDesignWorkspace() {
  if (!fixedDesignList) {
    return;
  }

  if (fixedDesignSearchInput && fixedDesignSearchInput.value !== fixedDesignSearchTerm) {
    fixedDesignSearchInput.value = fixedDesignSearchTerm;
  }

  selectFirstFixedDesignIfNeeded();
  const selectedFixedDesign = getSelectedFixedDesign();
  const visibleRecords = getVisibleFixedDesignRecords();

  fixedDesignList.replaceChildren();
  if (!fixedDesignsLoaded && fixedDesignsLoading) {
    const empty = document.createElement("p");
    empty.className = "batch-tools-note fixed-design-empty-state";
    empty.textContent = "Loading fixed designs...";
    fixedDesignList.append(empty);
  } else if (!visibleRecords.length) {
    const empty = document.createElement("p");
    empty.className = "batch-tools-note fixed-design-empty-state";
    empty.textContent = fixedDesignSearchTerm.trim()
      ? "No fixed designs match that search."
      : "Upload an SVG to add the first fixed design.";
    fixedDesignList.append(empty);
  } else {
    visibleRecords.forEach((fixedDesign) => {
      const row = document.createElement("article");
      row.className = "fixed-design-row size-preset-row";
      row.classList.toggle("is-selected", fixedDesign.id === selectedFixedDesign?.id);
      row.role = "button";
      row.tabIndex = 0;
      row.dataset.fixedDesignId = fixedDesign.id;
      row.innerHTML = `
        <span class="size-preset-name fixed-design-row-name"></span>
        <span class="size-preset-meta fixed-design-row-meta"></span>
      `;
      row.querySelector(".fixed-design-row-name").textContent = fixedDesign.displayName;
      row.querySelector(".fixed-design-row-meta").textContent = `v${fixedDesign.version || 1} - ${fixedDesign.fileName || "SVG"}`;
      row.addEventListener("click", () => {
        selectFixedDesign(fixedDesign.id);
      });
      row.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") {
          return;
        }

        event.preventDefault();
        selectFixedDesign(fixedDesign.id);
      });
      fixedDesignList.append(row);
    });
  }

  selectedFixedDesignName.textContent = selectedFixedDesign?.displayName || "No fixed design selected";
  selectedFixedDesignMeta.textContent = getFixedDesignMetaLabel(selectedFixedDesign);
  selectedFixedDesignFileName.textContent = selectedFixedDesign?.fileName || "None";
  selectedFixedDesignVersion.textContent = selectedFixedDesign ? `v${selectedFixedDesign.version || 1}` : "None";
  selectedFixedDesignState.textContent = selectedFixedDesign?.stateLabel || "No selection";
  renderFixedDesignUsedByPresets();

  const hasSelectedDesign = Boolean(selectedFixedDesign);
  [saveFixedDesignButton, loadFixedDesignVersionButton, downloadFixedDesignButton, deleteFixedDesignButton]
    .filter(Boolean)
    .forEach((button) => {
      button.disabled = !hasSelectedDesign;
    });
  downloadFixedDesignButton.disabled = !selectedFixedDesign?.publicUrl;

  if (selectedFixedDesign?.publicUrl) {
    fixedDesignPreviewImage.src = selectedFixedDesign.publicUrl;
    fixedDesignPreviewImage.alt = `${selectedFixedDesign.displayName} SVG preview`;
    fixedDesignPreviewImage.hidden = false;
    fixedDesignPreviewEmptyState.hidden = true;
  } else {
    fixedDesignPreviewImage.removeAttribute("src");
    fixedDesignPreviewImage.alt = "";
    fixedDesignPreviewImage.hidden = true;
    fixedDesignPreviewEmptyState.hidden = false;
    fixedDesignPreviewEmptyState.textContent = selectedFixedDesign
      ? "This fixed design does not have a preview URL."
      : "Select or upload an SVG fixed design.";
  }
}

function renderFontVersions(font) {
  const versions = describeFontVersions(font);
  fontVersionsCard.hidden = versions.length === 0;
  fontVersionsList.replaceChildren(...versions.map(({ version, isCurrent, name, detail }) => {
    const row = document.createElement("li");
    row.className = "font-version-row";
    const title = document.createElement("p");
    title.className = "font-version-title";
    title.textContent = `v${version} · ${name}`;
    if (isCurrent) {
      const badge = document.createElement("span");
      badge.className = "font-version-current";
      badge.textContent = "In use";
      title.append(" ", badge);
    }
    const meta = document.createElement("p");
    meta.className = "font-version-detail";
    meta.textContent = detail;
    row.append(title, meta);
    return row;
  }));
}

function renderFontUsedByPresets() {
  if (!fontUsedByPresetsList || !fontUsedByPresetsEmptyState) {
    return;
  }

  const usedByPresets = getPresetOptions()
    .filter((preset) => presetUsesFont(getPresetDefinitionForEditor(preset.id), selectedFontId));

  fontUsedByPresetsEmptyState.hidden = usedByPresets.length > 0;
  fontUsedByPresetsList.replaceChildren(...usedByPresets.map((preset) => {
    const link = document.createElement("a");
    link.className = "compact-preset-usage-link";
    link.href = buildAppPath("presets", preset.id);
    link.textContent = preset.label;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      setActiveWorkspace("presets", { routeItemId: preset.id });
      selectPresetEditorRow(preset.id);
    });
    return link;
  }));
}

function renderFontWorkspace() {
  if (!fontLibraryList) {
    return;
  }

  const selectedFont = getFontOption(selectedFontId);
  if (showArchivedFontsInput) {
    showArchivedFontsInput.checked = showArchivedFonts;
  }
  fontLibraryList.replaceChildren();
  getFontLibraryOptions(FONT_OPTIONS, { showArchived: showArchivedFonts }).forEach((font) => {
    const row = document.createElement("article");
    row.className = "font-library-row size-preset-row";
    row.classList.toggle("is-selected", font.id === selectedFont.id);
    row.role = "button";
    row.tabIndex = 0;
    row.dataset.fontId = font.id;
    row.innerHTML = `
      <p class="size-preset-name font-library-name"></p>
      <p class="size-preset-meta font-library-preview"></p>
    `;
    row.querySelector(".font-library-name").textContent = font.label;
    const preview = row.querySelector(".font-library-preview");
    preview.textContent = font.label;
    preview.style.fontFamily = `"${font.family}"`;
    row.addEventListener("click", () => {
      selectedFontId = font.id;
      renderFontWorkspace();
      writeAppRoute({ workspace: "fonts", itemId: selectedFontId });
    });
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectedFontId = font.id;
        renderFontWorkspace();
        writeAppRoute({ workspace: "fonts", itemId: selectedFontId });
      }
    });
    fontLibraryList.append(row);
  });

  selectedFontName.textContent = selectedFont.label;
  selectedFontMeta.textContent = getFontMetaLabel(selectedFont);
  const persistedDisplayName = selectedFont.displayName || selectedFont.label;
  fontDisplayNameInput.value = fontDisplayNameDraft?.fontId === selectedFont.id
    ? fontDisplayNameDraft.value
    : persistedDisplayName;
  fontDisplayNameInput.disabled = false;
  updateSaveFontDisplayNameButton();
  if (fontBridgingEnabledInput) {
    fontBridgingEnabledInput.checked = selectedFont.bridgingEnabled !== false;
    fontBridgingEnabledInput.disabled = false;
  }
  if (fontPreviewTextInput.value !== fontPreviewText) {
    fontPreviewTextInput.value = fontPreviewText;
  }
  selectedFontPreview.textContent = fontPreviewText;
  selectedFontPreview.style.fontFamily = `"${selectedFont.family}"`;
  replaceFontButton.disabled = false;
  archiveFontButton.disabled = false;
  archiveFontButton.setAttribute("aria-label", selectedFont.isArchived ? "Restore font" : "Archive font");
  archiveFontButton.querySelector(".editor-action-label").textContent = selectedFont.isArchived ? "Restore Font" : "Archive Font";
  if (fontRegistryLoadError || selectedFont.loadError) {
    setFontEditorStatus(fontRegistryLoadError || selectedFont.loadError, "error");
  } else {
    delete fontEditorStatus.dataset.state;
    fontEditorStatus.textContent = selectedFont.isArchived
      ? "Archived fonts remain available to existing designs and presets. Restore this font to use it in new assignments."
      : "This font can be replaced with a new version or archived from future selections.";
  }
  renderFontVersions(selectedFont);
  renderFontUsedByPresets();
}

function formatFixedDesignDisplayName(fileName) {
  return String(fileName || "")
    .replace(/\.[^.]+$/, "")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
    || "Fixed Design";
}

async function buildFixedDesignUploadPayload(file, displayName = "") {
  if (!file || !/\.svg$/i.test(file.name || "")) {
    throw new Error("Upload an SVG file.");
  }

  const text = await file.text();
  return {
    displayName: displayName.trim() || formatFixedDesignDisplayName(file.name),
    file: {
      name: file.name,
      type: file.type || "image/svg+xml",
      size: file.size,
      text,
    },
  };
}

function upsertFixedDesignRecord(record) {
  const normalized = normalizeFixedDesignRecord(record);
  if (!normalized) {
    return null;
  }

  const existingIndex = fixedDesignRecords.findIndex((candidate) => candidate.id === normalized.id);
  if (existingIndex >= 0) {
    fixedDesignRecords = fixedDesignRecords.map((candidate) => (
      candidate.id === normalized.id ? normalized : candidate
    ));
  } else {
    fixedDesignRecords = [...fixedDesignRecords, normalized];
  }
  fixedDesignRecords.sort((a, b) => a.displayName.localeCompare(b.displayName));
  fixedDesignsLoaded = true;
  return normalized;
}

async function handleFixedDesignUploadSelection() {
  const file = fixedDesignUploadInput?.files?.[0] || null;
  if (fixedDesignUploadInput) {
    fixedDesignUploadInput.value = "";
  }
  if (!file) {
    return;
  }

  try {
    setFixedDesignEditorStatus("Uploading fixed design...", "pending");
    const payload = await buildFixedDesignUploadPayload(file);
    const savedRecord = await createWorkspaceFixedDesign(payload, { accessToken: productionBatchAccessToken });
    const normalized = upsertFixedDesignRecord(savedRecord);
    if (normalized) {
      selectedFixedDesignId = normalized.id;
    }
    renderFixedDesignWorkspace();
    writeAppRoute({ workspace: "fixedDesigns", itemId: selectedFixedDesignId });
    setFixedDesignEditorStatus("Fixed design uploaded.", "success");
  } catch (error) {
    handleFixedDesignApiError(error, "Unable to upload fixed design.");
  }
}

function configureFixedDesignVersionDialog(mode) {
  fixedDesignVersionDialogMode = mode === "create" ? "create" : "replace";
  const isCreateMode = fixedDesignVersionDialogMode === "create";

  if (fixedDesignVersionDialogTitle) {
    fixedDesignVersionDialogTitle.textContent = isCreateMode ? "Upload SVG" : "Load New Version";
  }
  if (closeFixedDesignVersionDialogButton) {
    closeFixedDesignVersionDialogButton.setAttribute(
      "aria-label",
      isCreateMode ? "Close upload SVG dialog" : "Close load new version dialog",
    );
  }
  if (loadFixedDesignVersionConfirmButton) {
    loadFixedDesignVersionConfirmButton.textContent = isCreateMode ? "Upload Design" : "Load Version";
  }
}

function openFixedDesignUploadDialog() {
  configureFixedDesignVersionDialog("create");
  stageFixedDesignVersionFile(null);
  if (fixedDesignVersionInput) {
    fixedDesignVersionInput.value = "";
  }
  if (typeof fixedDesignVersionDialog?.showModal === "function") {
    fixedDesignVersionDialog.showModal();
  }
}

function openFixedDesignVersionDialog() {
  if (!getSelectedFixedDesign()) {
    return;
  }

  configureFixedDesignVersionDialog("replace");
  fixedDesignActionsMenu?.removeAttribute("open");
  stageFixedDesignVersionFile(null);
  if (fixedDesignVersionInput) {
    fixedDesignVersionInput.value = "";
  }
  if (typeof fixedDesignVersionDialog?.showModal === "function") {
    fixedDesignVersionDialog.showModal();
  }
}

function closeFixedDesignVersionDialog() {
  if (fixedDesignVersionDialog?.open) {
    fixedDesignVersionDialog.close();
  }
  stageFixedDesignVersionFile(null);
  if (fixedDesignVersionInput) {
    fixedDesignVersionInput.value = "";
  }
  configureFixedDesignVersionDialog("replace");
}

async function createFixedDesignFromDialog(file) {
  if (!file) {
    setFixedDesignVersionStatus("Choose an SVG file before uploading a fixed design.");
    return;
  }

  try {
    setFixedDesignVersionStatus("Uploading fixed design...");
    const payload = await buildFixedDesignUploadPayload(file);
    const savedRecord = await createWorkspaceFixedDesign(payload, { accessToken: productionBatchAccessToken });
    const normalized = upsertFixedDesignRecord(savedRecord);
    if (normalized) {
      selectedFixedDesignId = normalized.id;
    }
    renderFixedDesignWorkspace();
    writeAppRoute({ workspace: "fixedDesigns", itemId: selectedFixedDesignId });
    setFixedDesignEditorStatus("Fixed design uploaded.", "success");
    closeFixedDesignVersionDialog();
  } catch (error) {
    handleFixedDesignApiError(error, "Unable to upload fixed design.", { versionDialog: true });
  }
}

function submitFixedDesignVersionDialog() {
  if (fixedDesignVersionDialogMode === "create") {
    void createFixedDesignFromDialog(stagedFixedDesignVersionFile);
    return;
  }
  void replaceSelectedFixedDesignVersion(stagedFixedDesignVersionFile);
}

async function replaceSelectedFixedDesignVersion(file) {
  const selectedFixedDesign = getSelectedFixedDesign();
  if (!selectedFixedDesign || !file) {
    setFixedDesignVersionStatus("Choose an SVG file before loading a new version.");
    return;
  }

  try {
    setFixedDesignVersionStatus("Uploading new version...");
    const payload = await buildFixedDesignUploadPayload(file, selectedFixedDesign.displayName);
    const savedRecord = await replaceWorkspaceFixedDesign(selectedFixedDesign.id, payload, { accessToken: productionBatchAccessToken });
    const normalized = upsertFixedDesignRecord(savedRecord);
    if (normalized) {
      selectedFixedDesignId = normalized.id;
    }
    renderFixedDesignWorkspace();
    setFixedDesignEditorStatus("Fixed design version uploaded.", "success");
    closeFixedDesignVersionDialog();
  } catch (error) {
    handleFixedDesignApiError(error, "Unable to upload new version.", { versionDialog: true });
  }
}

function getFixedDesignDownloadFileName(fixedDesign) {
  return fixedDesign.fileName || `${fixedDesign.displayName.replace(/\s+/g, "-").toLowerCase()}.svg`;
}

async function downloadSelectedFixedDesign() {
  const selectedFixedDesign = getSelectedFixedDesign();
  if (!selectedFixedDesign?.publicUrl) {
    setFixedDesignEditorStatus("This fixed design does not have a downloadable SVG URL.", "error");
    return;
  }

  fixedDesignActionsMenu?.removeAttribute("open");
  try {
    setFixedDesignEditorStatus("Preparing SVG download...", "pending");
    const response = await fetch(selectedFixedDesign.publicUrl);
    if (!response.ok) {
      throw new Error("Unable to download SVG file.");
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = getFixedDesignDownloadFileName(selectedFixedDesign);
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 0);
    setFixedDesignEditorStatus("SVG download prepared.", "success");
  } catch (error) {
    setFixedDesignEditorStatus(error instanceof Error ? error.message : "Unable to download SVG file.", "error");
  }
}

async function deleteSelectedFixedDesign() {
  const selectedFixedDesign = getSelectedFixedDesign();
  if (!selectedFixedDesign) {
    return;
  }

  fixedDesignActionsMenu?.removeAttribute("open");
  const confirmed = await showConfirmationDialog({
    title: "Delete Fixed Design?",
    description: `Delete ${selectedFixedDesign.displayName} from future fixed design selections? Existing saved orders may still reference it.`,
    confirmLabel: "Delete",
    isDanger: true,
  });
  if (!confirmed) {
    return;
  }

  try {
    setFixedDesignEditorStatus("Deleting fixed design...", "pending");
    await deleteWorkspaceFixedDesign(selectedFixedDesign.id, { accessToken: productionBatchAccessToken });
    fixedDesignRecords = fixedDesignRecords.filter((record) => record.id !== selectedFixedDesign.id);
    selectedFixedDesignId = null;
    selectFirstFixedDesignIfNeeded();
    renderFixedDesignWorkspace();
    writeAppRoute({ workspace: "fixedDesigns", itemId: selectedFixedDesignId });
    setFixedDesignEditorStatus("Fixed design deleted.", "success");
  } catch (error) {
    handleFixedDesignApiError(error, "Unable to delete fixed design.");
  }
}

function setActiveWorkspace(workspace, options = {}) {
  const { updateRoute = true, replaceRoute = false } = options;
  const hasRouteItemId = Object.prototype.hasOwnProperty.call(options, "routeItemId");
  const amazonAdsPage = readAmazonAdsPage(hasRouteItemId ? options.routeItemId : readAppRoute().itemId);
  activeWorkspace = ["orders", "databaseOrders", "dashboard", "alerts", "todo", "printedBatch", "presets", "fonts", "fixedDesigns", "sizeGuides", "listings", "amazonAds", NOT_FOUND_WORKSPACE].includes(workspace) ? workspace : DEFAULT_WORKSPACE;
  appShell.dataset.workspace = activeWorkspace;
  ordersWorkspace.hidden = activeWorkspace !== "orders";
  databaseOrdersWorkspace.hidden = activeWorkspace !== "databaseOrders";
  if (dashboardWorkspace) dashboardWorkspace.hidden = activeWorkspace !== "dashboard";
  presetsWorkspace.hidden = activeWorkspace !== "presets";
  fontsWorkspace.hidden = activeWorkspace !== "fonts";
  fixedDesignsWorkspace.hidden = activeWorkspace !== "fixedDesigns";
  sizeGuideWorkspace.hidden = activeWorkspace !== "sizeGuides";
  if (listingsWorkspace) listingsWorkspace.hidden = activeWorkspace !== "listings";
  if (alertsWorkspace) alertsWorkspace.hidden = activeWorkspace !== "alerts";
  if (todoWorkspace) todoWorkspace.hidden = activeWorkspace !== "todo";
  if (amazonAdsWorkspace) amazonAdsWorkspace.hidden = activeWorkspace !== "amazonAds";
  if (printedBatchWorkspace) printedBatchWorkspace.hidden = activeWorkspace !== "printedBatch";
  if (notFoundWorkspace) {
    notFoundWorkspace.hidden = activeWorkspace !== NOT_FOUND_WORKSPACE;
  }
  orderWorkspaceButton.classList.toggle("is-active", activeWorkspace === "orders");
  databaseOrdersWorkspaceButton.classList.toggle("is-active", activeWorkspace === "databaseOrders");
  dashboardWorkspaceButton?.classList.toggle("is-active", activeWorkspace === "dashboard");
  presetWorkspaceButton.classList.toggle("is-active", activeWorkspace === "presets");
  fontWorkspaceButton.classList.toggle("is-active", activeWorkspace === "fonts");
  fixedDesignsWorkspaceButton.classList.toggle("is-active", activeWorkspace === "fixedDesigns");
  sizeGuideWorkspaceButton.classList.toggle("is-active", activeWorkspace === "sizeGuides");
  listingsWorkspaceButton?.classList.toggle("is-active", activeWorkspace === "listings");
  alertsWorkspaceButton?.classList.toggle("is-active", activeWorkspace === "alerts");
  todoWorkspaceButton?.classList.toggle("is-active", activeWorkspace === "todo");
  for (const button of amazonAdsPageButtons) {
    const isActive = activeWorkspace === "amazonAds" && button.dataset.adsPage === amazonAdsPage;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  }
  printedBatchWorkspaceButton?.classList.toggle("is-active", activeWorkspace === "printedBatch");
  printedBatchWorkspaceButton?.setAttribute("aria-pressed", String(activeWorkspace === "printedBatch"));
  orderWorkspaceButton.setAttribute("aria-pressed", String(activeWorkspace === "orders"));
  databaseOrdersWorkspaceButton.setAttribute("aria-pressed", String(activeWorkspace === "databaseOrders"));
  dashboardWorkspaceButton?.setAttribute("aria-pressed", String(activeWorkspace === "dashboard"));
  presetWorkspaceButton.setAttribute("aria-pressed", String(activeWorkspace === "presets"));
  fontWorkspaceButton.setAttribute("aria-pressed", String(activeWorkspace === "fonts"));
  fixedDesignsWorkspaceButton.setAttribute("aria-pressed", String(activeWorkspace === "fixedDesigns"));
  sizeGuideWorkspaceButton.setAttribute("aria-pressed", String(activeWorkspace === "sizeGuides"));
  listingsWorkspaceButton?.setAttribute("aria-pressed", String(activeWorkspace === "listings"));
  alertsWorkspaceButton?.setAttribute("aria-pressed", String(activeWorkspace === "alerts"));
  todoWorkspaceButton?.setAttribute("aria-pressed", String(activeWorkspace === "todo"));
  updateMobileNavCurrentLabel();
  setMobileNavOpen(false);
  if (activeWorkspace === "presets") {
    selectFirstPresetEditorRowIfNeeded();
  }
  if (activeWorkspace !== "databaseOrders") {
    resetEtsySessionRequest(null);
    resetAmazonSessionRequest(null);
  }
  if (activeWorkspace === "databaseOrders") {
    renderDatabaseOrdersWorkspace();
    resetEtsySessionRequest(productionBatchAccessToken);
    resetAmazonSessionRequest(productionBatchAccessToken);
    void loadEtsyConnection();
    void loadDatabaseOrders();
  }
  if (activeWorkspace === "fonts") {
    renderFontWorkspace();
  }
  if (activeWorkspace === "fixedDesigns") {
    renderFixedDesignWorkspace();
    if (productionBatchAccessToken) {
      void refreshWorkspaceFixedDesigns(productionBatchAccessToken);
    }
  }
  if (activeWorkspace === "sizeGuides") {
    selectFirstSizePresetIfNeeded({ updateRoute });
  }
  if (activeWorkspace === "listings" && productionBatchAccessToken) {
    void listingsWorkspaceController?.open(options.routeItemId || null);
  }
  if (productionBatchAccessToken) {
    if (activeWorkspace === "alerts") void alertsWorkspaceController?.open();
    else void alertsWorkspaceController?.refresh({ maxAgeMs: ALERTS_MAX_AGE_MS });
    if (activeWorkspace === "todo") void todoWorkspaceController?.open(options.routeItemId || null);
    else void todoWorkspaceController?.refresh({ maxAgeMs: ALERTS_MAX_AGE_MS });
    void amazonAdsWorkspaceController?.refreshCount({ maxAgeMs: ALERTS_MAX_AGE_MS });
    void batchUnitCounts.refresh({ maxAgeMs: ALERTS_MAX_AGE_MS });
  }
  if (activeWorkspace === "amazonAds" && productionBatchAccessToken) {
    void amazonAdsWorkspaceController?.open(amazonAdsPage);
  } else {
    amazonAdsWorkspaceController?.close();
  }
  if (activeWorkspace === "dashboard" && productionBatchAccessToken) {
    void dashboardWorkspaceController?.open();
  }
  if (activeWorkspace === "printedBatch" && productionBatchAccessToken) {
    printedBatchWorkspaceController?.open(options.routeItemId || null);
  }
  if (updateRoute) {
    writeAppRoute({
      replace: replaceRoute,
      itemId: hasRouteItemId ? options.routeItemId : getWorkspaceRouteItemId(activeWorkspace),
    });
  }
}

async function handleFontFileSelection(mode) {
  const file = fontFileInput.files?.[0] || null;
  fontFileInput.value = "";
  if (!file) {
    return;
  }

  const selectedFont = getFontOption(selectedFontId);
  const displayName = fontDisplayNameInput.value.trim() || file.name.replace(/\.[^.]+$/, "");
  try {
    setFontEditorStatus(mode === "replace" ? "Uploading new font version..." : "Uploading font...", "pending");
    const payload = await buildFontUploadPayload(file, displayName);
    const savedFont = mode === "replace"
      ? await replaceWorkspaceFont(selectedFont.id, payload, { accessToken: productionBatchAccessToken })
      : await createWorkspaceFont(payload, { accessToken: productionBatchAccessToken });
    await refreshWorkspaceFonts(productionBatchAccessToken);
    selectedFontId = savedFont?.id || selectedFontId;
    renderFontWorkspace();
    renderLineControls(getActiveOrder()?.settings || getCurrentSettings());
    setFontEditorStatus(mode === "replace" ? "Font version uploaded." : "Font uploaded.", "success");
  } catch (error) {
    setFontEditorStatus(error instanceof Error ? error.message : "Unable to upload font.", "error");
  }
}

async function handleSaveFontDisplayName() {
  const selectedFont = getFontOption(selectedFontId);
  const displayName = getFontDisplayNameDraft();
  const bridgingEnabled = Boolean(fontBridgingEnabledInput?.checked);
  if (!displayName || displayName === String(selectedFont.displayName || selectedFont.label || "").trim()) {
    updateSaveFontDisplayNameButton();
    return;
  }

  try {
    if (saveFontDisplayNameButton) {
      saveFontDisplayNameButton.disabled = true;
    }
    setFontEditorStatus("Saving font display name...", "pending");
    await updateWorkspaceFontSettings(selectedFont.id, { displayName, bridgingEnabled }, {
      accessToken: productionBatchAccessToken,
    });
    fontDisplayNameDraft = null;
    await refreshWorkspaceFonts(productionBatchAccessToken);
    selectedFontId = selectedFont.id;
    renderFontWorkspace();
    renderLineControls(getActiveOrder()?.settings || getCurrentSettings());
    setFontEditorStatus("Font display name saved.", "success");
  } catch (error) {
    updateSaveFontDisplayNameButton();
    setFontEditorStatus(error instanceof Error ? error.message : "Unable to save font display name.", "error");
  }
}

async function handleFontBridgingEnabledChange() {
  const selectedFont = getFontOption(selectedFontId);
  const bridgingEnabled = Boolean(fontBridgingEnabledInput?.checked);

  try {
    setFontEditorStatus("Saving font bridge setting...", "pending");
    await updateWorkspaceFontSettings(selectedFont.id, { bridgingEnabled }, {
      accessToken: productionBatchAccessToken,
    });
    await refreshWorkspaceFonts(productionBatchAccessToken);
    renderFontWorkspace();
    renderLineControls(getActiveOrder()?.settings || getCurrentSettings());
    render();
    updateActiveOrderFromControls();
    setFontEditorStatus("Font bridge setting saved.", "success");
  } catch (error) {
    if (fontBridgingEnabledInput) {
      fontBridgingEnabledInput.checked = selectedFont.bridgingEnabled !== false;
    }
    setFontEditorStatus(error instanceof Error ? error.message : "Unable to save font bridge setting.", "error");
  }
}

async function handleArchiveSelectedFont() {
  const selectedFont = getFontOption(selectedFontId);
  if (selectedFont.isArchived) {
    try {
      setFontEditorStatus("Restoring font...", "pending");
      await restoreWorkspaceFont(selectedFont.id, { accessToken: productionBatchAccessToken });
      await refreshWorkspaceFonts(productionBatchAccessToken);
      renderLineControls(getActiveOrder()?.settings || getCurrentSettings());
      setFontEditorStatus("Font restored.", "success");
    } catch (error) {
      setFontEditorStatus(error instanceof Error ? error.message : "Unable to restore font.", "error");
    }
    return;
  }

  const confirmed = await showConfirmationDialog({
    title: "Archive Font?",
    description: `Archive ${selectedFont.label} from new font selections? Existing saved designs and presets will continue to use it.`,
    confirmLabel: "Archive Font",
    isDanger: true,
  });
  if (!confirmed) {
    return;
  }

  try {
    setFontEditorStatus("Archiving font...", "pending");
    await archiveWorkspaceFont(selectedFont.id, { accessToken: productionBatchAccessToken });
    selectedFontId = "candlepin";
    await refreshWorkspaceFonts(productionBatchAccessToken);
    renderLineControls(getActiveOrder()?.settings || getCurrentSettings());
    setFontEditorStatus("Font archived from future selections.", "success");
  } catch (error) {
    setFontEditorStatus(error instanceof Error ? error.message : "Unable to archive font.", "error");
  }
}

function readNavCollapsedPreference() {
  try {
    return window.localStorage.getItem(WORKSPACE_NAV_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function persistNavCollapsedPreference(nextCollapsed) {
  navCollapsed = Boolean(nextCollapsed);
  try {
    window.localStorage.setItem(WORKSPACE_NAV_COLLAPSED_STORAGE_KEY, String(navCollapsed));
  } catch {
  }
}

function setNavCollapsed(nextCollapsed, options = {}) {
  navCollapsed = Boolean(nextCollapsed);
  appShell.dataset.navCollapsed = String(navCollapsed);
  navCollapseButton.setAttribute("aria-label", navCollapsed ? "Expand navigation" : "Collapse navigation");
  if (options.persist) {
    persistNavCollapsedPreference(navCollapsed);
  }
}

// Alerts change on the server, on a schedule, while this page stays open.
function refreshStaleAlerts() {
  if (document.hidden || !productionBatchAccessToken) return;
  void alertsWorkspaceController?.refresh({ maxAgeMs: ALERTS_MAX_AGE_MS / 2 });
  void todoWorkspaceController?.refresh({ maxAgeMs: ALERTS_MAX_AGE_MS / 2 });
  void amazonAdsWorkspaceController?.refreshCount({ maxAgeMs: ALERTS_MAX_AGE_MS / 2 });
  void batchUnitCounts.refresh({ maxAgeMs: ALERTS_MAX_AGE_MS / 2 });
}

function renderTodoIndicator(count) {
  const badge = document.querySelector("[data-todo-badge]");
  if (badge) {
    badge.hidden = !count;
    badge.textContent = count > 99 ? "99+" : String(count);
  }
  todoWorkspaceButton?.setAttribute("aria-label", count ? `To-Do, ${count} for you` : "To-Do");
}

/** Units in a production batch. The whole number shows, because it is an amount of work, not a reminder. */
function renderBatchUnits(kind, units) {
  const badge = document.querySelector(`[data-batch-badge="${kind}"]`);
  if (!badge) return;
  badge.hidden = !units;
  badge.textContent = String(units);
  const button = badge.closest("button");
  const name = button.querySelector(".workspace-nav-label").textContent;
  button.setAttribute("aria-label", units ? `${name}, ${units} unit${units === 1 ? "" : "s"}` : name);
}

/** Ad changes that wait for this person's Confirm, on Campaigns and on Ad changes. */
function renderAdChangesIndicator(count) {
  document.querySelectorAll("[data-ads-badge]").forEach((badge) => {
    badge.hidden = !count;
    badge.textContent = count > 99 ? "99+" : String(count);
    const button = badge.closest("button");
    const name = button.querySelector(".workspace-nav-label").textContent;
    button.setAttribute("aria-label", count ? `${name}, ${count} to approve` : name);
  });
}

function renderAlertIndicators(count) {
  document.querySelectorAll("[data-alerts-badge]").forEach((badge) => {
    badge.hidden = !count;
    badge.textContent = count > 99 ? "99+" : String(count);
  });
  const label = count ? `Alerts, ${count} open` : "Alerts";
  alertsWorkspaceButton?.setAttribute("aria-label", label);
  mobileAlertsButton?.setAttribute("aria-label", label);
  if (mobileAlertsButton) mobileAlertsButton.hidden = !count;
  if (activeWorkspace === "databaseOrders") renderSelectedDatabaseOrderItems();
}

function updateMobileNavCurrentLabel() {
  if (!mobileNavCurrentLabel) {
    return;
  }
  const activeButton = workspaceNav?.querySelector(".workspace-nav-item.is-active");
  const label = activeButton?.querySelector(".workspace-nav-label")?.textContent?.trim()
    || (activeWorkspace === NOT_FOUND_WORKSPACE ? "Page not found" : "Thankful For You");
  mobileNavCurrentLabel.textContent = label;
}

function setMobileNavOpen(nextOpen, { restoreFocus = false } = {}) {
  const open = Boolean(nextOpen);
  const wasOpen = mobileNavOpen;
  mobileNavOpen = open;
  appShell.dataset.mobileNavOpen = String(open);
  if (mobileNavBackdrop) {
    mobileNavBackdrop.hidden = !open;
  }
  if (mobileNavToggleButton) {
    mobileNavToggleButton.setAttribute("aria-expanded", String(open));
    mobileNavToggleButton.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
  }
  if (open && !wasOpen) {
    workspaceNav?.getBoundingClientRect();
    mobileNavCloseButton?.focus();
  } else if (!open && wasOpen && restoreFocus && mobileNavToggleButton?.isConnected) {
    mobileNavToggleButton.focus();
  }
}

function selectOrder(orderId, options = {}) {
  const { updateRoute = true, replaceRoute = false, persistSelection = true } = options;
  const selectionScrollState = captureSelectionScrollState();
  saveActiveOrderDraft();
  resetOrderMetadataEditState();

  const order = orders.find((candidate) => candidate.id === orderId);
  if (!order) {
    return false;
  }

  activeOrderItemId = order.id;

  syncOrderPresetFromListing(order);
  applySettings(order.settings);
  void ensureFixedDesignRecordsForSettings(order.settings).then((loaded) => {
    if (loaded && order.id === activeOrderItemId) {
      renderLineControls(order.settings);
      render();
    }
  });
  if (persistSelection) {
    persistBatchState();
  }
  renderOrderList();
  if (updateRoute) {
    writeAppRoute({
      replace: replaceRoute,
      workspace: "orders",
      itemId: activeOrderItemId,
    });
  }
  restoreSelectionScrollState(selectionScrollState);
  scheduleDeferredPreviewRender();
  window.requestAnimationFrame(() => {
    restoreSelectionScrollState(selectionScrollState);
  });
  return true;
}

function addOrder() {
  const order = createBatchItem({
    text: "",
    status: "in-progress",
    presetId: getDefaultPresetId(),
    source: null,
  });

  orders.push(order);
  orderSequence += 1;
  selectOrder(order.id);
}

function resetEditorToEmptyState() {
  const defaultPresetId = getDefaultPresetId();
  const presetBaseSettings = getPresetBaseSettings(defaultPresetId);

  applySettings({
    text: "",
    presetId: defaultPresetId,
    backingMm: presetBaseSettings.backingMm,
    weldExportedDesign: presetBaseSettings.weldExportedDesign,
    lines: [],
  });
  resetOrderMetadataEditState();
  syncOrderMetadataControls(null);
  renderImportedColor(null);
  renderPreviewGuideOnly();
}

async function deleteOrder(orderId) {
  if (deleteOrderBusy) return;
  deleteOrderBusy = true;
  try {
  const order = orders.find((candidate) => candidate.id === orderId);
  if (!order) {
    return;
  }

  saveActiveOrderDraft();

  const confirmed = await showConfirmationDialog({
    title: "Delete Design?",
    description: `Delete ${buildBatchOrderNumber(order)} from the current batch?`,
    confirmLabel: "Confirm",
    cancelLabel: "Keep Design",
    isDanger: true,
  });
  if (!confirmed) {
    return;
  }

  const orderIndex = orders.findIndex((candidate) => candidate.id === orderId);
  if (orderIndex < 0) {
    return;
  }

  const nextActiveOrderItemId = activeOrderItemId === orderId
    ? orders[orderIndex + 1]?.id || orders[orderIndex - 1]?.id || null
    : activeOrderItemId;
  let removedRemoteSnapshot = null;
  startOperationDialog({ title: "Removing Design", description: "Saving the removal and synchronizing ShipStation tags.", progressLabel: "Updating the batch and ShipStation tags..." });
  pasteSummaryDialog.addEventListener("close", () => (document.querySelector("#orderList .order-delete-button") || batchToolsMenu?.querySelector("summary"))?.focus(), { once: true });

  if (canAttemptProductionBatchSave() && productionBatchContext?.id) {
    try {
      const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
      if (!accessToken) {
        throw new Error("Authentication required.");
      }
      productionBatchAccessToken = accessToken;
      removedRemoteSnapshot = await runProductionBatchRequestWithSessionRefresh((requestToken) => removeProductionBatchItem(productionBatchContext.id, orderId, {
        accessToken: requestToken,
        activeOrderItemId: nextActiveOrderItemId,
      }), accessToken);
    } catch (error) {
      updateWorkflowAlert(
        error instanceof Error ? error.message : "Unable to delete the design from the shared batch.",
        "error",
      );
      showActionOperationError(error, "Unable to remove the design from the shared batch.");
      return;
    }
  }

  orders.splice(orderIndex, 1);

  if (activeOrderItemId === orderId) {
    activeOrderItemId = nextActiveOrderItemId;
    if (activeOrderItemId) {
      const nextOrder = getActiveOrder();
      applySettings(nextOrder.settings);
    } else {
      orderSequence = 1;
      resetEditorToEmptyState();
    }
  }

  if (removedRemoteSnapshot?.batch) {
    enableProductionBatchSync(removedRemoteSnapshot.batch);
    mergeProductionBatchPublishedStateFromSnapshot(removedRemoteSnapshot);
  }

  if (removedRemoteSnapshot) {
    lastProductionBatchSaveKey = buildProductionBatchSaveKey(buildProductionBatchSnapshot());
  }

  if (!orders.length) {
    activeOrderItemId = null;
    orderSequence = 1;
    persistBatchState({ skipRemoteSave: Boolean(removedRemoteSnapshot) });
    updateWorkflowAlert(isProductionBatchSyncEnabled() ? "Production batch cleared." : "Batch cleared.", "pending");
  } else {
    persistBatchState({ skipRemoteSave: Boolean(removedRemoteSnapshot) });
  }

  renderOrderList();
  if (activeOrderItemId) {
    render();
  }
  completeBatchAdditionOperation({ removal: true, title: "Design Removed", description: "The design was removed from the production batch.", metrics: [{ label: "Remaining in batch", value: orders.length }], shipStationTagging: removedRemoteSnapshot?.shipStationTagging });
  } finally {
    deleteOrderBusy = false;
  }
}

function getIncompleteProductionBatchOrders(items = orders) {
  return items.filter((order) => (
    order.status !== "captured"
    && order.status !== "exported"
  ) || !isOrderReadyForExport(order));
}

async function actOnSelectedBatchItems(operation) {
  if (selectedBatchActionBusy || !checkedBatchItemIds.size) return;
  const selectedOrders = orders.filter((order) => checkedBatchItemIds.has(order.id));
  if (!selectedOrders.length) return;
  selectedBatchActionBusy = true;
  renderBatchSelection();
  batchToolsMenu?.removeAttribute("open");
  const label = { complete: "Mark as Complete", skip: "Skip", remove: "Remove from Batch" }[operation];
  const count = selectedOrders.length;
  const itemLabel = `${count} selected item${count === 1 ? "" : "s"}`;
  const previousAutosaveSuppressed = suppressProductionBatchAutosave;
  saveActiveOrderDraft();
  const incompleteCount = operation === "complete" ? getIncompleteProductionBatchOrders(selectedOrders).length : 0;
  const description = operation === "complete"
    ? `Mark ${itemLabel} complete and remove them from the active batch?${incompleteCount ? ` ${incompleteCount} selected design${incompleteCount === 1 ? " is" : "s are"} not Ready/Exported or lack export-ready geometry. Complete anyway?` : ""}`
    : operation === "skip"
      ? `Skip ${itemLabel} and remove them from the active batch? Already-completed order items remain complete. Saved designs are preserved.`
      : `Remove ${itemLabel} from the active batch? Order items, saved designs, and their lifecycle statuses are preserved.`;
  try {
    const confirmed = await showConfirmationDialog({
      title: incompleteCount ? "Complete Selected Items With Unready Designs?" : `${label}?`,
      description, confirmLabel: label, cancelLabel: "Keep Items", isDanger: operation !== "complete" || incompleteCount > 0,
    });
    if (!confirmed) {
      batchToolsMenu?.querySelector("summary")?.focus();
      return;
    }
    suppressProductionBatchAutosave = true;
    startOperationDialog({ title: `${label}: Selected Items`, description: `Updating ${itemLabel}.`, progressLabel: "Saving pending edits, updating the batch and synchronizing ShipStation tags..." });
    pasteSummaryDialog.addEventListener("close", () => batchToolsMenu?.querySelector("summary")?.focus(), { once: true });
    const batchId = requireActiveProductionBatchId();
    if (!batchId) throw new Error("No active production batch. Reload the batch and try again.");
    clearProductionBatchAutosaveTimeout();
    await waitForProductionBatchAutosaveIdle();
    if (resolveProductionBatchSaveOrderIds() === null) {
      throw Object.assign(new Error("Save newly added designs before updating selected items, then try again."), { safeMessage: "Save newly added designs before updating selected items, then try again. Your edits and selection have been kept." });
    }
    await persistPendingProductionBatchEdits();
    const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
    const selectedIds = selectedOrders.map((order) => order.id);
    const snapshot = await runProductionBatchRequestWithSessionRefresh(
      (requestToken) => mutateSelectedProductionBatchItems(batchId, operation, selectedIds, { accessToken: requestToken }), accessToken,
    );
    const removedIds = new Set(selectedIds);
    const oldIndex = orders.findIndex((order) => order.id === activeOrderItemId);
    const previousById = new Map(orders.map((order) => [order.id, order]));
    const remainingIds = new Set(snapshot.orderItems.map((order) => order.id));
    let recoveredDraftCount = 0;
    for (const order of orders) {
      if (!removedIds.has(order.id) && !remainingIds.has(order.id) && hasUnsavedPublishedSnapshotChanges(order)) {
        removedBatchDrafts.set(`${productionBatchContext.workspaceId}:${order.id}`, structuredClone(order));
        recoveredDraftCount += 1;
      }
    }
    const remainingOrders = snapshot.orderItems.map((order, index) => previousById.get(order.id) || hydrateStoredOrder(order, index)).filter(Boolean);
    orders.splice(0, orders.length, ...remainingOrders);
    if (!remainingIds.has(activeOrderItemId)) {
      activeOrderItemId = orders[Math.min(Math.max(oldIndex, 0), orders.length - 1)]?.id || null;
      if (activeOrderItemId) applySettings(getActiveOrder().settings);
      else resetEditorToEmptyState();
    }
    if (snapshot?.batch) enableProductionBatchSync(snapshot.batch);
    mergeProductionBatchPublishedStateFromSnapshot(snapshot);
    mergeProductionBatchAuditFromSnapshot(snapshot);
    checkedBatchItemIds.clear();
    lastProductionBatchSaveKey = buildProductionBatchSaveKey(snapshot);
    persistBatchState({ skipRemoteSave: true });
    invalidateDatabaseOrders();
    renderOrderList();
    render();
    updateWorkflowAlert(`${label}: ${count} item${count === 1 ? "" : "s"} updated.`, "success");
    completeBatchAdditionOperation({ removal: true, shipStationTagging: snapshot.shipStationTagging, title: "Selected Items Updated", description: `${label} finished successfully.${recoveredDraftCount ? ` Another operator removed ${recoveredDraftCount} unchecked item(s). Their unsaved edits are retained for this browser session. Add those items back from Orders to recover the edits before closing or reloading this page.` : ""}`, metrics: [{ label: "Items updated", value: count }, { label: "Remaining in batch", value: orders.length }] });
  } catch (error) {
    const message = error.safeMessage || (error?.status === 409
      ? "Selection changed. Reload the batch and try again. Your edits and selection have been kept."
      : isProductionBatchAuthenticationError(error)
        ? "Your session expired. Sign in again to update selected items. Your edits and selection have been kept."
        : `Unable to ${label.toLowerCase()}. Your edits and selection have been kept. Try again; if the problem continues, reload the batch.`);
    console.error("Selected production batch operation failed", error);
    updateWorkflowAlert(message, "error");
    showActionOperationError(new Error(message), message);
  } finally {
    suppressProductionBatchAutosave = previousAutosaveSuppressed;
    selectedBatchActionBusy = false;
    renderBatchSelection();
    if (productionBatchAutosavePending && !suppressProductionBatchAutosave) triggerProductionBatchAutosave();
  }
}

async function tagCurrentProductionBatchInShipStation() {
  if (tagBatchInShipStationBusy || !canAttemptProductionBatchSave()) return;
  tagBatchInShipStationBusy = true;
  tagBatchInShipStationButton.disabled = true;
  batchToolsMenu?.removeAttribute("open");
  const previousAutosaveSuppressed = suppressProductionBatchAutosave;
  suppressProductionBatchAutosave = true;
  startOperationDialog({ title: "Tagging Batch in ShipStation", description: "Updating the Current Production Batch tag for packing slip printing.", progressLabel: "Saving pending edits and matching batch orders..." });
  pasteSummaryDialog.addEventListener("close", () => batchToolsMenu?.querySelector("summary")?.focus(), { once: true });
  try {
    saveActiveOrderDraft();
    const batchId = requireActiveProductionBatchId();
    if (!batchId) throw new Error("No active production batch. Reload the batch and try again.");
    clearProductionBatchAutosaveTimeout();
    await waitForProductionBatchAutosaveIdle();
    if (resolveProductionBatchSaveOrderIds() === null) {
      throw new Error("Save newly added designs before tagging the batch, then try again. Your edits have been kept.");
    }
    if (orders.length) await persistPendingProductionBatchEdits();
    const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
    const result = await runProductionBatchRequestWithSessionRefresh(
      requestToken => tagProductionBatchInShipStation(batchId, { accessToken: requestToken }), accessToken,
    );
    const unmatched = Array.isArray(result.unmatchedOrders) ? result.unmatchedOrders : [];
    const failures = Array.isArray(result.failures) ? result.failures : [];
    const partial = result.status === "warning" || unmatched.length > 0 || failures.length > 0;
    const description = partial
      ? `The tag update is incomplete. Resolve these issues and run Tag Batch in ShipStation again before printing packing slips.${unmatched.length ? ` Unmatched orders: ${unmatched.join(", ")}.` : ""}${failures.length ? ` Failed updates: ${failures.map(failure => `${failure.orderNumber}: ${failure.message}`).join("; ")}.` : ""}`
      : !orders.length ? "The saved production batch is empty. Stale Current Production Batch tags were cleared. There are no packing slips to print."
      : `In ShipStation, filter orders by the Current Production Batch tag, select all matching orders, and print packing slips. Whole-order packing slips are included. Run this action again if you change the batch.`;
    completeOperationDialog({ title: partial ? "ShipStation Tagging Needs Attention" : "Batch Tagged in ShipStation", description, metrics: [
      { label: "Orders tagged", value: result.taggedOrders }, { label: "Old tags removed", value: result.removedTags },
      { label: "Unmatched orders", value: unmatched.length }, { label: "Failed updates", value: failures.length },
    ] });
    if (partial) pasteSummaryDialog.querySelector(".batch-summary-card").dataset.operationState = "error";
    updateWorkflowAlert(partial ? "ShipStation tagging is incomplete. Resolve the reported issues before printing packing slips." : !orders.length ? "Empty batch tags cleared in ShipStation. There are no packing slips to print." : "Batch tagged in ShipStation. Filter Current Production Batch to print packing slips.", partial ? "error" : "success");
  } catch (error) {
    const message = isProductionBatchAuthenticationError(error)
      ? "Your session expired. Sign in again and retry tagging the batch before printing packing slips. Your edits have been kept."
      : (error.message || "Unable to tag the batch in ShipStation. Try again before printing packing slips.");
    updateWorkflowAlert(message, "error");
    showActionOperationError(new Error(message), message);
  } finally {
    suppressProductionBatchAutosave = previousAutosaveSuppressed;
    tagBatchInShipStationBusy = false;
    tagBatchInShipStationButton.disabled = !canAttemptProductionBatchSave();
    if (productionBatchAutosavePending && !suppressProductionBatchAutosave) triggerProductionBatchAutosave();
  }
}

async function completeCurrentProductionBatch() {
  saveActiveOrderDraft();
  if (!orders.length) {
    return;
  }

  const incompleteOrders = getIncompleteProductionBatchOrders();
  const tagCleanupDescription = isProductionBatchSyncEnabled()
    ? " This also removes the Current Production Batch tag in ShipStation, leaving other tags unchanged. If tag cleanup fails, the batch will stay open so you can retry."
    : "";
  const confirmed = await showConfirmationDialog({
    title: incompleteOrders.length ? "Complete Acrylic Batch With Incomplete Items?" : "Complete Acrylic Batch?",
    description: (incompleteOrders.length
      ? `${incompleteOrders.length} of ${orders.length} batch item${orders.length === 1 ? "" : "s"} ${incompleteOrders.length === 1 ? "is" : "are"} not Ready/Exported or export-ready. Complete this production batch anyway?`
      : "Mark every order in this production batch complete and remove the batch from the active view?") + tagCleanupDescription,
    confirmLabel: "Complete Batch",
    cancelLabel: "Keep Batch",
    isDanger: incompleteOrders.length > 0,
  });
  if (!confirmed) {
    return;
  }

  const completedOrderCount = orders.length;
  startOperationDialog({ title: "Completing Production Batch", description: `Completing ${completedOrderCount} design${completedOrderCount === 1 ? "" : "s"}.${tagCleanupDescription ? " Removing the Current Production Batch tag in ShipStation first." : ""}`, progressLabel: tagCleanupDescription ? "Removing ShipStation tags and closing the batch..." : "Updating orders and closing the batch..." });
  pasteSummaryDialog.addEventListener("close", () => batchToolsMenu?.querySelector("summary")?.focus(), { once: true });

  const previousOrders = orders.map((order) => structuredClone(order));
  const previousActiveOrderItemId = activeOrderItemId;
  const previousOrderSequence = orderSequence;

  orders.splice(0, orders.length);
  activeOrderItemId = null;
  orderSequence = 1;
  resetEditorToEmptyState();
  renderOrderList();

  let completedRemoteSnapshot = null;
  if (isProductionBatchSyncEnabled()) {
    try {
      const completeBatchId = productionBatchContext.id;
      const accessToken = productionBatchAccessToken || readProductionBatchAccessTokenOverride() || await getAccessToken();
      productionBatchAccessToken = accessToken;
      completedRemoteSnapshot = await runProductionBatchRequestWithSessionRefresh(
        (requestToken) => completeProductionBatch(completeBatchId, { accessToken: requestToken }),
        accessToken,
      );
    } catch (error) {
      orders.splice(0, orders.length, ...previousOrders);
      activeOrderItemId = previousActiveOrderItemId;
      orderSequence = previousOrderSequence;
      if (activeOrderItemId) {
        const restoredOrder = getActiveOrder();
        if (restoredOrder) {
          applySettings(restoredOrder.settings);
        }
      }
      renderOrderList();
      render();
      updateWorkflowAlert(
        error instanceof Error ? error.message : "Unable to complete the production batch.",
        "error",
      );
      if (isProductionBatchAuthenticationError(error)) {
        handleProductionBatchAuthenticationRequired("Production batch session expired. Sign in again to continue.");
      }
      showActionOperationError(error, "Unable to complete the production batch.");
      return;
    }
  }

  productionBatchAutosavePending = false;
  if (completedRemoteSnapshot?.batch) {
    enableProductionBatchSync(completedRemoteSnapshot.batch);
  }
  lastProductionBatchSaveKey = buildProductionBatchSaveKey(completedRemoteSnapshot || buildProductionBatchSnapshot());
  persistBatchState({ skipRemoteSave: true });
  invalidateDatabaseOrders();
  updateWorkflowAlert(
    isProductionBatchSyncEnabled()
      ? "Production batch completed in Supabase."
      : "Production batch completed.",
    "pending",
  );
  renderOrderList();
  const cleanup = completedRemoteSnapshot?.shipStationCleanup;
  completeOperationDialog({ title: "Production Batch Complete", description: cleanup ? "The production batch was completed and its Current Production Batch tags were removed from ShipStation. Other tags were preserved." : "The production batch was completed successfully.", metrics: [{ label: "Designs completed", value: completedOrderCount }, { label: "Incomplete overrides", value: incompleteOrders.length }, { label: "Remaining", value: 0 }, ...(cleanup ? [{ label: "ShipStation tags removed", value: cleanup.removedTags }] : [])] });
}

async function importFromClipboard({ clipboardText: providedClipboardText = null } = {}) {
  if (providedClipboardText === null && !navigator.clipboard?.readText) {
    updateWorkflowAlert("Clipboard import is not available in this browser context.", "error");
    return;
  }

  const batchId = requireActiveProductionBatchId();
  if (!batchId) {
    return;
  }

  startOperationDialog({ title: "Pasting Orders", description: "Adding clipboard orders to the production batch and tagging orders in ShipStation.", progressLabel: "Reading, saving orders and updating ShipStation tags..." });
  importClipboardButton.disabled = true;
  setBatchActionLabel(importClipboardButton, "Pasting...");
  ordersDatabaseMutationInFlight = true;
  render();

  try {
    const clipboardText = providedClipboardText ?? await navigator.clipboard.readText();
    const importedItems = parseImportedItems(clipboardText, {
      getPresetIdForListingId,
      getPresetSettingsForImport: buildImportedPresetSettings,
      fontOptions: FONT_OPTIONS,
      fontAliases: workspaceFontAliases,
    });
    assertImportableItems(importedItems);
    const { filteredItems, skippedCount } = filterNewProductionBatchImportItems(importedItems);
    if (!filteredItems.length) {
      updateWorkflowAlert(buildSkippedBatchImportMessage(skippedCount), "success");
      showPasteSummaryDialog({
        targetLabel: "Production Batch",
        importedCount: 0,
        skippedDuplicateCount: skippedCount,
        addedToBatchCount: 0,
      });
      return;
    }

    const accessToken = await resolveProductionBatchMutationAccessToken();
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => importWorkspaceOrders({
      target: "productionBatch",
      batchId,
      items: filteredItems,
      accessToken: requestToken,
    }), accessToken);
    await refreshOrdersAndProductionBatch({ accessToken: productionBatchAccessToken });
    appendImportedItemsToProductionBatch(filteredItems, {
      maxCount: countFromPayload(payload, "addedOrderItemCount"),
    });
    const message = skippedCount
      ? `${buildProductionBatchImportMessage(payload)} Skipped ${skippedCount} already in the batch.`
      : buildProductionBatchImportMessage(payload);
    updateWorkflowAlert(message, "success");
    showPasteSummaryDialog({
      targetLabel: "Production Batch",
      importedCount: countFromPayload(payload, "importedOrderItemCount"),
      skippedDuplicateCount: skippedCount + countFromPayload(payload, "skippedOrderItemCount"),
      addedToBatchCount: countFromPayload(payload, "addedOrderItemCount"),
      shipStationTagging: payload.shipStationTagging,
    });
  } catch (error) {
    handleOrdersMutationError(
      error,
      "Clipboard import failed.",
      "Production batch session expired. Sign in again to continue importing orders.",
    );
    showOperationErrorDialog(error, "Clipboard import failed.", "productionBatch");
  } finally {
    ordersDatabaseMutationInFlight = false;
    importClipboardButton.disabled = false;
    setBatchActionLabel(importClipboardButton, "Paste");
    render();
  }
}

async function importOrdersFromClipboard({ clipboardText: providedClipboardText = null } = {}) {
  if (providedClipboardText === null && !navigator.clipboard?.readText) {
    updateWorkflowAlert("Clipboard import is not available in this browser context.", "error");
    return;
  }

  if (!pasteOrdersButton) {
    return;
  }

  startOperationDialog({ title: "Pasting Orders", description: "Importing clipboard orders into the Orders workspace.", progressLabel: "Reading and saving orders..." });
  databaseOrdersImporting = true;
  pasteOrdersButton.disabled = true;
  setBatchActionLabel(pasteOrdersButton, "Pasting...");
  ordersDatabaseMutationInFlight = true;
  render();

  try {
    const clipboardText = providedClipboardText ?? await navigator.clipboard.readText();
    const importedItems = parseImportedItems(clipboardText, {
      getPresetIdForListingId,
      getPresetSettingsForImport: buildImportedPresetSettings,
      fontOptions: FONT_OPTIONS,
      fontAliases: workspaceFontAliases,
    });
    assertImportableItems(importedItems);
    const accessToken = await resolveProductionBatchMutationAccessToken();
    const batchId = getActiveProductionBatchId();
    const payload = await runProductionBatchRequestWithSessionRefresh((requestToken) => importWorkspaceOrders({
      target: "orders",
      items: importedItems,
      ...(batchId ? { batchId } : {}),
      accessToken: requestToken,
    }), accessToken);

    await refreshOrdersAndProductionBatch({ payload, accessToken: productionBatchAccessToken });
    updateWorkflowAlert(buildOrdersImportMessage(payload), "success");
    showPasteSummaryDialog({
      targetLabel: "Orders",
      importedCount: countFromPayload(payload, "importedOrderItemCount"),
      skippedDuplicateCount: countFromPayload(payload, "skippedOrderItemCount"),
      addedToBatchCount: countFromPayload(payload, "addedOrderItemCount"),
    });
  } catch (error) {
    handleOrdersMutationError(
      error,
      "Clipboard import failed.",
      "Production batch session expired. Sign in again to continue importing orders.",
    );
    showOperationErrorDialog(error, "Clipboard import failed.", "orders");
  } finally {
    databaseOrdersImporting = false;
    ordersDatabaseMutationInFlight = false;
    pasteOrdersButton.disabled = false;
    setBatchActionLabel(pasteOrdersButton, "Paste");
    renderDatabaseOrdersWorkspace();
    render();
  }
}

async function captureActiveOrder({ advanceToNext = false } = {}) {
  const order = getActiveOrder();
  if (!order) {
    return;
  }

  order.text = textInput.value;
  order.settings = getCurrentSettings();
  if (!orderHasRenderableDesign(order)) {
    return;
  }
  const fontIssue = getSettingsFontRenderingIssue(order.settings);
  if (fontIssue) {
    lastLayout = null;
    renderPreviewGuideOnly();
    updateFittedTextHeightOutputs(null);
    updateConnectionStatusFromFontIssue(fontIssue);
    renderOrderList();
    return;
  }
  const layout = buildOrderLayout(order.settings);
  const signature = buildSettingsSignature(order.settings);
  const requestId = crypto.randomUUID();
  const previousCompletedBuild = getSavedCachedBuild(order);

  order.previousCompletedBuild = previousCompletedBuild ? structuredClone(previousCompletedBuild) : null;
  order.capturedLayout = structuredClone(layout);
  order.analysisState = "running";
  order.completedSettingsSignature = signature;
  order.pendingAnalysisSignature = signature;
  order.pendingAnalysisRequestId = requestId;
  order.analysisBadge = {
    state: "running",
    shortLabel: "",
    fullLabel: "Analysis running",
  };
  order.saveErrorMessage = null;
  order.status = "captured";
  clearProductionBatchAutosaveTimeout();
  productionBatchAutosavePending = false;
  persistBatchState({ skipRemoteSave: true });
  renderOrderList();

  updateConnectionStatus(
    "pending",
    "Analyzing completed layout...",
    "Running face analysis and caching the export-ready geometry for this completed design.",
    {
      state: "running",
      shortLabel: "",
      fullLabel: "Analysis running",
    },
  );

  if (advanceToNext) {
    const nextUncaptured = getNextIncompleteOrder(order.id);
    if (nextUncaptured) {
      selectOrder(nextUncaptured.id);
    }
  }

  try {
    const analysis = await analyzeLayout(layout);
    const isLatestAnalysisRequest = order.pendingAnalysisRequestId === requestId;
    const completionSignature = getPendingAnalysisCompletionSignature(order, signature);
    const shouldApplyCompletedAnalysis = isLatestAnalysisRequest
      && settingsSignatureMatches(order.settings, completionSignature);
    let completedAnalysisPersisted = true;

    if (isLatestAnalysisRequest) {
      storeCachedBuild(order, completionSignature, layout, analysis);
      order.analysisState = "idle";
      order.pendingAnalysisSignature = null;
      order.pendingAnalysisRequestId = null;
    }

    if (shouldApplyCompletedAnalysis) {
      order.savedSettingsSignature = completionSignature;
      order.capturedLayout = {
        ...cloneSerializableData(layout),
        analysis: cloneSerializableData(analysis),
      };
      order.status = "captured";
      order.analysisBadge = buildCompletedAnalysisBadge(analysis);
      if (order.previousCompletedBuild?.signature === completionSignature) {
        order.previousCompletedBuild = null;
      }

      await waitForProductionBatchAutosaveIdle();
      completedAnalysisPersisted = await saveBatchSnapshotToRemote({
        persistActiveDraft: false,
        publishOrderIds: [order.id],
        successMessage: `Production batch saved at ${new Date().toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        })}.`,
        successAlertAutoHideMs: 8000,
      });
      if (!completedAnalysisPersisted && !order.saveErrorMessage) {
        order.saveErrorMessage = "Unable to save this design.";
        renderOrderList();
      }
    }

    persistBatchState();

    if (
      completedAnalysisPersisted
      &&
      shouldApplyCompletedAnalysis
      && activeOrderItemId === order.id
      && settingsSignatureMatches(getCurrentSettings(), completionSignature)
    ) {
      renderPreviewFromLayout({
        ...layout,
        analysis,
      });
      updateConnectionStatusFromAnalysis(analysis);
    }

    renderOrderList();
  } catch (error) {
    const detail = error instanceof Error && error.message ? ` ${error.message}` : "";
    const isLatestAnalysisRequest = order.pendingAnalysisRequestId === requestId;
    const completionSignature = getPendingAnalysisCompletionSignature(order, signature);
    const shouldApplyFailedAnalysis = isLatestAnalysisRequest
      && settingsSignatureMatches(order.settings, completionSignature);

    if (isLatestAnalysisRequest) {
      order.analysisState = "idle";
      order.pendingAnalysisSignature = null;
      order.pendingAnalysisRequestId = null;
    }
    if (shouldApplyFailedAnalysis) {
      order.status = "in-progress";
      order.analysisBadge = null;
      if (order.completedSettingsSignature === completionSignature) {
        order.completedSettingsSignature = getBuildForSignature(order, completionSignature)?.signature || null;
      }
    }
    if (shouldApplyFailedAnalysis && activeOrderItemId === order.id) {
      updateConnectionStatus(
        "warning",
        "Analysis failed",
        `Face analysis could not complete, so this completed design is not ready for export yet.${detail}`,
      );
    }
    persistBatchState();
    renderOrderList();
  } finally {
    if (order.pendingAnalysisRequestId === requestId || order.pendingAnalysisRequestId == null) {
      order.analysisState = order.pendingAnalysisRequestId ? "running" : "idle";
    }
    persistBatchState();
    renderOrderList();
  }
}

function measureCharacter(character, fontSizeMm, fontId, horizontalScale = 1) {
  const fontSizePx = fontSizeMm * PX_PER_MM;
  ctx.font = getCanvasFont(fontSizePx, fontId);
  const metrics = ctx.measureText(character);
  const left = ((metrics.actualBoundingBoxLeft || 0) / PX_PER_MM) * horizontalScale;
  const right = ((metrics.actualBoundingBoxRight || metrics.width) / PX_PER_MM) * horizontalScale;

  return {
    advance: (metrics.width / PX_PER_MM) * horizontalScale,
    left,
    right,
    inkWidth: left + right,
  };
}

function drawScaledText(context, character, x, y, fontSizePx, fontId, horizontalScale, verticalScale, mode = "fill") {
  context.save();
  context.font = getCanvasFont(fontSizePx, fontId);
  context.textBaseline = "alphabetic";
  context.translate(x, y);
  context.scale(horizontalScale, verticalScale);

  if (mode === "stroke" || mode === "both") {
    context.strokeText(character, 0, 0);
  }

  if (mode === "fill" || mode === "both") {
    context.fillText(character, 0, 0);
  }

  context.restore();
}

function createGlyphMask(character, fontSizeMm, fontId, horizontalScale, verticalScale) {
  const fontSizePx = fontSizeMm * PX_PER_MM * MASK_SCALE;
  const maskCanvas = document.createElement("canvas");
  const maskContext = maskCanvas.getContext("2d", { willReadFrequently: true });

  maskContext.font = getCanvasFont(fontSizePx, fontId);
  const metrics = maskContext.measureText(character);
  const left = Math.ceil(metrics.actualBoundingBoxLeft || 0);
  const right = Math.ceil(metrics.actualBoundingBoxRight || metrics.width);
  const ascent = Math.ceil(metrics.actualBoundingBoxAscent || fontSizePx * 0.8);
  const descent = Math.ceil(metrics.actualBoundingBoxDescent || fontSizePx * 0.25);
  const scaledLeft = Math.ceil(left * horizontalScale);
  const scaledRight = Math.ceil(right * horizontalScale);
  const width = Math.max(1, scaledLeft + scaledRight + MASK_PADDING_PX * 2);
  const scaledAscent = Math.ceil(ascent * verticalScale);
  const scaledDescent = Math.ceil(descent * verticalScale);
  const height = Math.max(1, scaledAscent + scaledDescent + MASK_PADDING_PX * 2);
  const baseline = MASK_PADDING_PX + scaledAscent;

  maskCanvas.width = width;
  maskCanvas.height = height;
  maskContext.fillStyle = "#000";
  drawScaledText(maskContext, character, MASK_PADDING_PX + scaledLeft, baseline, fontSizePx, fontId, horizontalScale, verticalScale);

  const imageData = maskContext.getImageData(0, 0, width, height);

  return {
    character,
    data: imageData.data,
    opaqueRows: buildOpaqueRows(imageData, width, height),
    width,
    height,
    baseline,
    leftMm: scaledLeft / MASK_SCALE / PX_PER_MM,
    rightMm: scaledRight / MASK_SCALE / PX_PER_MM,
    ascentMm: scaledAscent / MASK_SCALE / PX_PER_MM,
    descentMm: scaledDescent / MASK_SCALE / PX_PER_MM,
  };
}

function maskHasInk(mask, x, y) {
  if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) {
    return false;
  }

  return mask.data[(y * mask.width + x) * 4 + 3] > 32;
}

function buildOpaqueRows(imageData, width, height) {
  const rows = new Array(height).fill(null);

  for (let y = 0; y < height; y += 1) {
    let row = null;

    for (let x = 0; x < width; x += 1) {
      if (imageData.data[(y * width + x) * 4 + 3] <= 32) {
        continue;
      }

      if (!row) {
        row = [];
        rows[y] = row;
      }

      row.push(x);
    }
  }

  return rows;
}

function findPairOffsetMm(leftMask, rightMask, bridgeMm) {
  const targetPx = Math.max(1, Math.round(bridgeMm * PX_PER_MM * MASK_SCALE));
  const offsetPx = findPairOffsetPx(leftMask, rightMask, targetPx);

  if (Number.isFinite(offsetPx)) {
    return (offsetPx / MASK_SCALE / PX_PER_MM) - OUTLINE_BRIDGE_SAFETY_MM;
  }

  return (leftMask.rightMm + rightMask.leftMm) - bridgeMm - OUTLINE_BRIDGE_SAFETY_MM;
}

function createEmptyLineMask(fontSizeMm, verticalScale) {
  const scale = PX_PER_MM * MASK_SCALE;
  const height = Math.ceil(fontSizeMm * 1.35 * verticalScale * scale) + MASK_PADDING_PX * 2;
  const baseline = MASK_PADDING_PX + Math.ceil(fontSizeMm * verticalScale * scale);
  const scaledHeightMm = fontSizeMm * verticalScale;

  return {
    data: new Uint8ClampedArray(4),
    width: 1,
    height,
    baseline,
    opaqueRows: [null],
    inkLeft: 0,
    inkRight: 0,
    leftMm: 0,
    rightMm: 0,
    topMm: 0,
    bottomMm: scaledHeightMm,
    widthMm: 0,
    heightMm: scaledHeightMm,
    baselineMm: baseline / scale,
    hasInk: false,
  };
}

function createLineMask(letters, fontSizeMm, fontId, horizontalScale, verticalScale) {
  if (!letters.length) {
    return createEmptyLineMask(fontSizeMm, verticalScale);
  }

  const scale = PX_PER_MM * MASK_SCALE;
  const minLeft = Math.min(...letters.map((letter) => letter.leftEdge), 0);
  const maxRight = Math.max(...letters.map((letter) => letter.rightEdge), fontSizeMm);
  const lineMaskMetrics = computeLineMaskMetrics(letters, {
    fontSizeMm,
    verticalScale,
    pixelsPerMm: scale,
    paddingPx: MASK_PADDING_PX,
  });
  const width = Math.ceil((maxRight - minLeft) * scale) + MASK_PADDING_PX * 2;
  const height = lineMaskMetrics.heightPx;
  const baseline = lineMaskMetrics.baselinePx;
  const maskCanvas = document.createElement("canvas");
  const maskContext = maskCanvas.getContext("2d", { willReadFrequently: true });

  maskCanvas.width = width;
  maskCanvas.height = height;
  maskContext.fillStyle = "#000";

  letters.forEach((letter) => {
    drawScaledText(
      maskContext,
      letter.character,
      MASK_PADDING_PX + (letter.x - minLeft) * scale,
      baseline,
      fontSizeMm * scale,
      fontId,
      horizontalScale,
      verticalScale,
    );
  });

  const imageData = maskContext.getImageData(0, 0, width, height);
  let inkLeft = width;
  let inkRight = 0;
  let inkTop = height;
  let inkBottom = 0;
  let hasInk = false;
  const opaqueRows = new Array(height).fill(null);

  for (let y = 0; y < height; y += 1) {
    let row = null;

    for (let x = 0; x < width; x += 1) {
      if (imageData.data[(y * width + x) * 4 + 3] <= 32) {
        continue;
      }

      if (!row) {
        row = [];
        opaqueRows[y] = row;
      }

      row.push(x);
      inkLeft = Math.min(inkLeft, x);
      inkRight = Math.max(inkRight, x);
      inkTop = Math.min(inkTop, y);
      inkBottom = Math.max(inkBottom, y);
      hasInk = true;
    }
  }

  const visualLeftMm = hasInk ? minLeft + (inkLeft - MASK_PADDING_PX) / scale : minLeft;
  const visualRightMm = hasInk ? minLeft + (inkRight - MASK_PADDING_PX) / scale : maxRight;

  const visualTopMm = hasInk ? (inkTop - MASK_PADDING_PX) / scale : 0;
  const visualBottomMm = hasInk ? (inkBottom - MASK_PADDING_PX) / scale : fontSizeMm * verticalScale;

  return {
    data: imageData.data,
    opaqueRows,
    width,
    height,
    baseline,
    inkLeft,
    inkRight,
    leftMm: visualLeftMm,
    rightMm: visualRightMm,
    topMm: visualTopMm,
    bottomMm: visualBottomMm,
    widthMm: visualRightMm - visualLeftMm,
    heightMm: visualBottomMm - visualTopMm,
    baselineMm: baseline / scale,
    hasInk,
  };
}

function getLineOverlapHeightPx(upperMask, lowerMask, dxPx, dyPx) {
  let minY = Infinity;
  let maxY = -Infinity;

  for (let lowerY = 0; lowerY < lowerMask.height; lowerY += 1) {
    const row = lowerMask.opaqueRows?.[lowerY];
    if (!row) {
      continue;
    }

    const upperY = lowerY + dyPx;
    if (upperY < 0 || upperY >= upperMask.height) {
      continue;
    }

    for (const lowerX of row) {
      const upperX = lowerX + dxPx;
      if (maskHasInk(upperMask, upperX, upperY)) {
        minY = Math.min(minY, upperY);
        maxY = Math.max(maxY, upperY);
      }
    }
  }

  return Number.isFinite(minY) ? maxY - minY + 1 : 0;
}

function buildMeasuredLineCacheKey(text, settings) {
  return JSON.stringify([
    text,
    settings.fontId,
    settings.bridgeMm,
    settings.lineBridgeMm,
    settings.fontBridgingEnabled,
    settings.offsetXMm,
    settings.fontSizeMm,
    settings.horizontalScale,
    settings.verticalScale,
    settings.lockTextHeight,
  ]);
}

function findLineOffsetMm(upperMask, lowerMask, bridgeMm) {
  if (!upperMask.hasInk || !lowerMask.hasInk) {
    return upperMask.heightMm - bridgeMm;
  }

  const scale = PX_PER_MM * MASK_SCALE;
  const targetPx = Math.max(1, Math.round(bridgeMm * scale));
  const upperCenter = (upperMask.inkLeft + upperMask.inkRight) / 2;
  const lowerCenter = (lowerMask.inkLeft + lowerMask.inkRight) / 2;
  const dxPx = Math.round(upperCenter - lowerCenter);

  for (let dy = upperMask.height; dy >= -lowerMask.height; dy -= 1) {
    if (getLineOverlapHeightPx(upperMask, lowerMask, dxPx, dy) >= targetPx) {
      return dy / scale;
    }
  }

  return (upperMask.height - MASK_PADDING_PX * 2) / scale - bridgeMm;
}

function layoutCharacters(text, settings) {
  const {
    bridgeMm,
    fontBridgingEnabled,
    fontId,
    fontSizeMm,
    horizontalScale,
    verticalScale,
  } = settings;
  const characters = buildGlyphLayoutRuns(text, fontBridgingEnabled);
  if (!characters.length) {
    return [];
  }

  const masks = characters.map((character) => createGlyphMask(character, fontSizeMm, fontId, horizontalScale, verticalScale));
  const positions = [];

  return characters.map((character, index) => {
    const metrics = measureCharacter(character, fontSizeMm, fontId, horizontalScale);
    const mask = masks[index];
    const maskOrigin = index === 0
      ? 0
      : resolveNextGlyphMaskOrigin({
          bridgeMm,
          findPairOffset: findPairOffsetMm,
          fontBridgingEnabled,
          leftMask: masks[index - 1],
          previousAdvanceMm: positions[index - 1].advance,
          previousMaskOriginMm: positions[index - 1].maskOrigin,
          rightMask: mask,
        });
    positions.push({ advance: metrics.advance, maskOrigin });

    const x = maskOrigin + mask.leftMm;
    const leftEdge = x - metrics.left;
    const rightEdge = x + metrics.right;

    return {
      character,
      index,
      x,
      leftEdge,
      rightEdge,
      ascentMm: mask.ascentMm,
      descentMm: mask.descentMm,
      width: metrics.inkWidth,
      advance: metrics.advance,
    };
  });
}

function buildMeasuredLine(text, settings) {
  const letters = layoutCharacters(text, settings);

  return {
    text,
    settings,
    letters,
    mask: createLineMask(letters, settings.fontSizeMm, settings.fontId, settings.horizontalScale, settings.verticalScale),
    offsetXMm: settings.offsetXMm,
  };
}

function getMeasuredLine(text, settings) {
  const cacheKey = buildMeasuredLineCacheKey(text, settings);
  let measuredLine = measuredLineCache.get(cacheKey);

  if (!measuredLine) {
    measuredLine = buildMeasuredLine(text, settings);
    measuredLineCache.set(cacheKey, measuredLine);
  }

  return measuredLine;
}

function layoutTextLines(text, lineSettings) {
  const textLineItems = getTextLineItemsFromSettings({ text, lines: lineSettings });
  const lines = textLineItems.map(({ text: lineText, line, textLineIndex }) => {
    const measuredLine = getMeasuredLine(lineText, line);

    return {
      index: textLineIndex,
      text: measuredLine.text,
      settings: measuredLine.settings,
      letters: measuredLine.letters,
      mask: measuredLine.mask,
      offsetXMm: measuredLine.offsetXMm,
      y: 0,
    };
  });

  lines.forEach((line, index) => {
    if (index === 0) {
      line.y = 0;
      return;
    }

    const previous = lines[index - 1];
    line.y = previous.y + resolveNextLineOffsetMm({
      bridgeMm: line.settings.lineBridgeMm,
      findLineOffset: findLineOffsetMm,
      fontBridgingEnabled: line.settings.fontBridgingEnabled,
      lowerMask: line.mask,
      upperMask: previous.mask,
    });
  });

  return lines;
}

function measureTextLayoutForFit(text, lineSettings) {
  const lines = layoutTextLines(text, lineSettings);
  if (!lines.length) {
    return {
      lines,
      baseTextWidthMm: 1,
      lineBounds: [],
      minLeftMm: 0,
      maxRightMm: 1,
      minTopMm: 0,
      maxBottomMm: 1,
      textWidthMm: 1,
      textHeightMm: 1,
      fitScale: 1,
    };
  }

  const baseTextWidthMm = Math.max(
    1,
    ...lines.map((line) => line.mask.widthMm),
    ...lines.map((line) => line.settings.fontSizeMm),
  );
  const {
    lineBounds,
    minLeftMm,
    maxRightMm,
    minTopMm,
    maxBottomMm,
  } = measureLineBounds(baseTextWidthMm, lines);
  const textWidthMm = Math.max(1, maxRightMm - minLeftMm);
  const textHeightMm = Math.max(1, maxBottomMm - minTopMm);

  return {
    lines,
    baseTextWidthMm,
    lineBounds,
    minLeftMm,
    maxRightMm,
    minTopMm,
    maxBottomMm,
    textWidthMm,
    textHeightMm,
    fitScale: computeTextFitScale(textWidthMm, textHeightMm),
  };
}

function buildScaledLineSettings(lines, fitScale) {
  return lines.map((line) => {
    const lockTextHeight = Boolean(line?.settings?.lockTextHeight);
    return normalizeLineSettings({
      ...line.settings,
      bridgeMm: Number(line.settings.bridgeMm),
      lineBridgeMm: Number(line.settings.lineBridgeMm),
      offsetXMm: Number(line.settings.offsetXMm) * fitScale,
      fontSizeMm: Number(line.settings.fontSizeMm) * (lockTextHeight ? 1 : fitScale),
    });
  });
}

function faceBoundsFitGuide(faceBounds, guide) {
  const maxWidthMm = Number(guide?.maxWidthMm);
  const maxHeightMm = Number(guide?.maxHeightMm);

  return faceBounds.width <= maxWidthMm + 0.01 && faceBounds.height <= maxHeightMm + 0.01;
}

function hasLockedTextHeight(lines) {
  return Array.isArray(lines) && lines.some((line) => Boolean(line?.settings?.lockTextHeight));
}

function makeSvgElement(name, attributes = {}) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  Object.entries(attributes).forEach(([key, value]) => {
    element.setAttribute(key, String(value));
  });
  return element;
}

function getPreviewFacePath(layout, analysis) {
  if (layout?.weldExportedDesign && typeof analysis?.exportFacePath === "string" && analysis.exportFacePath) {
    return analysis.exportFacePath;
  }

  return analysis?.facePath;
}

async function analyzeLayout(layout) {
  const analysisLayout = await enrichExportLayoutWithFixedSvgText(layout);
  const response = await fetch("/api/layout-analyze", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      mode: "analyze",
      layout: analysisLayout,
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail ? `Layout analysis failed: ${detail}` : "Layout analysis failed");
  }

  return response.json();
}

function fillBackingHoles(imageData, width, height) {
  const data = imageData.data;
  const visited = new Uint8Array(width * height);
  const frontier = [];

  function isTransparent(index) {
    return data[index * 4 + 3] <= 32;
  }

  function addFrontierPixel(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) {
      return;
    }

    const index = y * width + x;
    if (visited[index] || !isTransparent(index)) {
      return;
    }

    visited[index] = 1;
    frontier.push(index);
  }

  for (let x = 0; x < width; x += 1) {
    addFrontierPixel(x, 0);
    addFrontierPixel(x, height - 1);
  }

  for (let y = 0; y < height; y += 1) {
    addFrontierPixel(0, y);
    addFrontierPixel(width - 1, y);
  }

  while (frontier.length) {
    const index = frontier.pop();
    const x = index % width;
    const y = Math.floor(index / width);

    addFrontierPixel(x + 1, y);
    addFrontierPixel(x - 1, y);
    addFrontierPixel(x, y + 1);
    addFrontierPixel(x, y - 1);
  }

  for (let index = 0; index < width * height; index += 1) {
    if (!visited[index]) {
      const offset = index * 4;
      data[offset] = 255;
      data[offset + 1] = 0;
      data[offset + 2] = 0;
      data[offset + 3] = 255;
    }
  }
}

function createBackingImage(letters, widthMm, heightMm, backingMm) {
  const scale = PX_PER_MM * 3;
  const backingCanvas = document.createElement("canvas");
  const backingContext = backingCanvas.getContext("2d", { willReadFrequently: true });
  const widthPx = Math.ceil(widthMm * scale);
  const heightPx = Math.ceil(heightMm * scale);

  backingCanvas.width = widthPx;
  backingCanvas.height = heightPx;
  backingContext.textBaseline = "alphabetic";
  backingContext.lineJoin = "round";
  backingContext.lineCap = "round";
  backingContext.strokeStyle = "rgb(255, 0, 0)";
  backingContext.fillStyle = "rgb(255, 0, 0)";

  if (shouldUsePostStretchBackingOffset({ letters })) {
    const faceCanvas = renderFaceCanvas(letters, widthMm, heightMm).canvas;
    const backingPx = Math.max(0, Math.round(Number(backingMm || 0) * scale));

    for (let dy = -backingPx; dy <= backingPx; dy += 1) {
      const dxLimit = Math.floor(Math.sqrt(Math.max(0, backingPx * backingPx - dy * dy)));
      for (let dx = -dxLimit; dx <= dxLimit; dx += 1) {
        backingContext.drawImage(faceCanvas, dx, dy);
      }
    }

    backingContext.globalCompositeOperation = "source-in";
    backingContext.fillStyle = "rgb(255, 0, 0)";
    backingContext.fillRect(0, 0, widthPx, heightPx);
    backingContext.globalCompositeOperation = "source-over";
  } else {
    letters.forEach((letter) => {
      backingContext.lineWidth = backingMm * 2 * scale;
      drawScaledText(
        backingContext,
        letter.character,
        letter.x * scale,
        letter.y * scale,
        letter.fontSizeMm * scale,
        letter.fontId,
        letter.horizontalScale ?? 1,
        letter.verticalScale ?? 1,
        "both",
      );
    });
  }

  const imageData = backingContext.getImageData(0, 0, widthPx, heightPx);
  fillBackingHoles(imageData, widthPx, heightPx);
  backingContext.putImageData(imageData, 0, 0);

  return backingCanvas.toDataURL("image/png");
}

function measureCanvasInkBounds(canvas, widthMm, heightMm) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] <= 32) {
        continue;
      }

      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }

  if (maxX < minX || maxY < minY) {
    return {
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    };
  }

  return {
    left: (minX / width) * widthMm,
    top: (minY / height) * heightMm,
    width: ((maxX - minX + 1) / width) * widthMm,
    height: ((maxY - minY + 1) / height) * heightMm,
  };
}

function renderFaceCanvas(letters, widthMm, heightMm) {
  const scale = PX_PER_MM * 3;
  const faceCanvas = document.createElement("canvas");
  const faceContext = faceCanvas.getContext("2d");
  const widthPx = Math.ceil(widthMm * scale);
  const heightPx = Math.ceil(heightMm * scale);

  faceCanvas.width = widthPx;
  faceCanvas.height = heightPx;
  faceContext.textBaseline = "alphabetic";
  faceContext.lineJoin = "round";
  faceContext.lineCap = "round";
  faceContext.fillStyle = "#f8fbfc";

  letters.forEach((letter) => {
    drawScaledText(
      faceContext,
      letter.character,
      letter.x * scale,
      letter.y * scale,
      letter.fontSizeMm * scale,
      letter.fontId,
      letter.horizontalScale ?? 1,
      letter.verticalScale ?? 1,
    );
  });

  return {
    canvas: faceCanvas,
    boundsMm: measureCanvasInkBounds(faceCanvas, widthMm, heightMm),
  };
}

function createFaceImage(letters, widthMm, heightMm) {
  const facePreview = renderFaceCanvas(letters, widthMm, heightMm);

  return {
    href: facePreview.canvas.toDataURL("image/png"),
    boundsMm: facePreview.boundsMm,
  };
}

function svgIdToken(value) {
  return String(value || "fixed")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "fixed";
}

function fixedSvgBackingPath(fixedSvg) {
  const backingMm = Number(fixedSvg.backingMm || 0);
  if (!fixedSvg.backingBorder || backingMm <= 0) {
    return "";
  }

  const x = fixedSvg.xMm - backingMm;
  const y = fixedSvg.yMm - backingMm;
  const width = fixedSvg.widthMm + backingMm * 2;
  const height = fixedSvg.heightMm + backingMm * 2;
  const radius = Math.min(backingMm, width / 2, height / 2);
  const right = x + width;
  const bottom = y + height;

  if (radius <= 0) {
    return `M${x.toFixed(3)} ${y.toFixed(3)} H${right.toFixed(3)} V${bottom.toFixed(3)} H${x.toFixed(3)} Z`;
  }

  return [
    `M${(x + radius).toFixed(3)} ${y.toFixed(3)}`,
    `H${(right - radius).toFixed(3)}`,
    `Q${right.toFixed(3)} ${y.toFixed(3)} ${right.toFixed(3)} ${(y + radius).toFixed(3)}`,
    `V${(bottom - radius).toFixed(3)}`,
    `Q${right.toFixed(3)} ${bottom.toFixed(3)} ${(right - radius).toFixed(3)} ${bottom.toFixed(3)}`,
    `H${(x + radius).toFixed(3)}`,
    `Q${x.toFixed(3)} ${bottom.toFixed(3)} ${x.toFixed(3)} ${(bottom - radius).toFixed(3)}`,
    `V${(y + radius).toFixed(3)}`,
    `Q${x.toFixed(3)} ${y.toFixed(3)} ${(x + radius).toFixed(3)} ${y.toFixed(3)}`,
    "Z",
  ].join(" ");
}

function getFixedSvgBackingPreviewCacheKey(fixedSvg, backingMm) {
  return [
    fixedSvg.layer || "top",
    fixedSvg.publicUrl || "",
    fixedSvg.widthMm,
    fixedSvg.heightMm,
    backingMm,
  ].join("|");
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Unable to load fixed SVG preview image: ${src}`));
    image.src = src;
  });
}

function createFixedSvgBackingImageHref(fixedSvg, backingMm) {
  const scale = PX_PER_MM * 3;
  const widthPx = Math.max(1, Math.ceil((fixedSvg.widthMm + backingMm * 2) * scale));
  const heightPx = Math.max(1, Math.ceil((fixedSvg.heightMm + backingMm * 2) * scale));
  const artworkWidthPx = Math.max(1, Math.round(fixedSvg.widthMm * scale));
  const artworkHeightPx = Math.max(1, Math.round(fixedSvg.heightMm * scale));
  const backingPx = Math.max(0, Math.round(backingMm * scale));

  return loadImageElement(fixedSvg.publicUrl).then((image) => {
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = artworkWidthPx;
    sourceCanvas.height = artworkHeightPx;
    const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
    sourceContext.drawImage(image, 0, 0, artworkWidthPx, artworkHeightPx);
    sourceContext.globalCompositeOperation = "source-in";
    sourceContext.fillStyle = "rgb(255, 0, 0)";
    sourceContext.fillRect(0, 0, artworkWidthPx, artworkHeightPx);
    sourceContext.globalCompositeOperation = "source-over";

    const backingCanvas = document.createElement("canvas");
    backingCanvas.width = widthPx;
    backingCanvas.height = heightPx;
    const backingContext = backingCanvas.getContext("2d", { willReadFrequently: true });

    for (let dy = -backingPx; dy <= backingPx; dy += 1) {
      const dxLimit = Math.floor(Math.sqrt(Math.max(0, backingPx * backingPx - dy * dy)));
      for (let dx = -dxLimit; dx <= dxLimit; dx += 1) {
        backingContext.drawImage(sourceCanvas, backingPx + dx, backingPx + dy);
      }
    }

    const imageData = backingContext.getImageData(0, 0, widthPx, heightPx);
    fillBackingHoles(imageData, widthPx, heightPx);
    backingContext.putImageData(imageData, 0, 0);

    return backingCanvas.toDataURL("image/png");
  });
}

// Backing-layer artwork keeps its own holes. Fill it the same way as the export
// (fixed_svg_filled_geometry in tools/export_svg.py): outline-only contours
// together by even-odd parity, filled artwork by its authored fill rules.
function createFixedSvgBackingLayerImageHref(fixedSvg) {
  const loadSvgText = fixedSvg.svgText
    ? Promise.resolve(fixedSvg.svgText)
    : fetch(fixedSvg.publicUrl).then((response) => {
      if (!response.ok) throw new Error(`Unable to load fixed SVG preview image: ${fixedSvg.publicUrl}`);
      return response.text();
    });

  return loadSvgText.then((svgText) => {
    const root = new DOMParser().parseFromString(svgText, "image/svg+xml").documentElement;
    const viewBox = root.viewBox?.baseVal;
    const source = viewBox?.width > 0 && viewBox.height > 0
      ? viewBox
      : { x: 0, y: 0, width: root.width?.baseVal.value || 1, height: root.height?.baseVal.value || 1 };
    const scale = PX_PER_MM * 3;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(fixedSvg.widthMm * scale));
    canvas.height = Math.max(1, Math.round(fixedSvg.heightMm * scale));
    const context = canvas.getContext("2d");
    const sourceScale = Math.min(canvas.width / source.width, canvas.height / source.height);
    context.setTransform(sourceScale, 0, 0, sourceScale, -source.x * sourceScale, -source.y * sourceScale);
    context.fillStyle = "rgb(255, 0, 0)";

    const outlines = new Path2D();
    for (const shape of root.querySelectorAll("path,polygon,polyline,rect,circle,ellipse")) {
      if (shape.closest("defs,clipPath,mask,symbol,pattern,marker")) continue;
      let fill;
      let fillRule;
      let matrix = new DOMMatrix();
      for (let node = shape; node; node = node.parentElement) {
        fill ||= node.style?.getPropertyValue("fill") || node.getAttribute("fill");
        fillRule ||= node.style?.getPropertyValue("fill-rule") || node.getAttribute("fill-rule");
        const transform = node === root ? null : node.transform?.baseVal.consolidate();
        if (transform) matrix = DOMMatrix.fromMatrix(transform.matrix).multiply(matrix);
      }

      const read = (name) => shape[name]?.baseVal.value || 0;
      let local = new Path2D();
      if (shape.localName === "path") {
        local = new Path2D(shape.getAttribute("d") || "");
      } else if (shape.localName === "rect") {
        local.rect(read("x"), read("y"), read("width"), read("height"));
      } else if (shape.localName === "circle") {
        local.arc(read("cx"), read("cy"), read("r"), 0, Math.PI * 2);
      } else if (shape.localName === "ellipse") {
        local.ellipse(read("cx"), read("cy"), read("rx"), read("ry"), 0, 0, Math.PI * 2);
      } else {
        local = new Path2D(`M${shape.getAttribute("points") || ""}Z`);
      }

      if (fill?.trim().toLowerCase() === "none") {
        outlines.addPath(local, matrix);
      } else {
        const placed = new Path2D();
        placed.addPath(local, matrix);
        context.fill(placed, fillRule?.trim() === "evenodd" ? "evenodd" : "nonzero");
      }
    }
    context.fill(outlines, "evenodd");
    return canvas.toDataURL("image/png");
  });
}

function resolveFixedSvgBackingPreviewHref(fixedSvg, backingMm, imageElement, cacheKey) {
  const cached = fixedSvgBackingPreviewCache.get(cacheKey);
  if (typeof cached === "string") {
    imageElement.setAttribute("href", cached);
    return;
  }

  if (cached instanceof Promise) {
    cached.then((href) => {
      if (imageElement.isConnected && imageElement.dataset.backingCacheKey === cacheKey) {
        imageElement.setAttribute("href", href);
      }
    }).catch(() => {});
    return;
  }

  const pending = (fixedSvg.layer === "backing"
    ? createFixedSvgBackingLayerImageHref(fixedSvg)
    : createFixedSvgBackingImageHref(fixedSvg, backingMm))
    .then((href) => {
      fixedSvgBackingPreviewCache.set(cacheKey, href);
      if (imageElement.isConnected && imageElement.dataset.backingCacheKey === cacheKey) {
        imageElement.setAttribute("href", href);
      }
      return href;
    })
    .catch((error) => {
      fixedSvgBackingPreviewCache.delete(cacheKey);
      console.warn(error);
      return TRANSPARENT_PREVIEW_PIXEL;
    });
  fixedSvgBackingPreviewCache.set(cacheKey, pending);
}

function findFixedSvgBackingAnalysisPath(analysis, fixedSvg) {
  const paths = Array.isArray(analysis?.fixedSvgBackingPaths) ? analysis.fixedSvgBackingPaths : [];
  return paths.find((candidate) => candidate?.id === fixedSvg.id && typeof candidate.path === "string" && candidate.path.trim())?.path || "";
}
function createFixedSvgBackingPreviewElements(fixedSvgs = [], frame, analysis = null) {
  return fixedSvgs.flatMap((fixedSvg) => {
    if (fixedSvg.layer === "backing") {
      // Backing-layer artwork is cut as part of the backing silhouette, so it
      // previews filled in the backing color, with its own holes, beneath the face layer.
      if (!fixedSvg.publicUrl) return [];
      const cacheKey = getFixedSvgBackingPreviewCacheKey(fixedSvg, 0);
      const backingArtwork = makeSvgElement("image", {
        "data-fixed-svg-backing-id": fixedSvg.id,
        "data-fixed-svg-layer": "backing",
        "data-backing-cache-key": cacheKey,
        href: TRANSPARENT_PREVIEW_PIXEL,
        x: frame.designX + fixedSvg.xMm,
        y: frame.designY + fixedSvg.yMm,
        width: fixedSvg.widthMm,
        height: fixedSvg.heightMm,
      });
      resolveFixedSvgBackingPreviewHref(fixedSvg, 0, backingArtwork, cacheKey);
      return [backingArtwork];
    }

    const backingMm = Number(fixedSvg.backingMm || 0);
    if (!fixedSvg.backingBorder || backingMm <= 0) {
      return [];
    }

    const analyzedBackingPath = findFixedSvgBackingAnalysisPath(analysis, fixedSvg);
    if (analyzedBackingPath) {
      return [makeSvgElement("path", {
        "data-fixed-svg-backing-id": fixedSvg.id,
        d: analyzedBackingPath,
        fill: "rgb(255, 0, 0)",
        transform: `translate(${frame.designX} ${frame.designY})`,
      })];
    }

    if (fixedSvg.publicUrl) {
      const cacheKey = getFixedSvgBackingPreviewCacheKey(fixedSvg, backingMm);
      const backingImage = makeSvgElement("image", {
        "data-fixed-svg-backing-id": fixedSvg.id,
        "data-backing-cache-key": cacheKey,
        href: TRANSPARENT_PREVIEW_PIXEL,
        x: frame.designX + fixedSvg.xMm - backingMm,
        y: frame.designY + fixedSvg.yMm - backingMm,
        width: fixedSvg.widthMm + backingMm * 2,
        height: fixedSvg.heightMm + backingMm * 2,
      });
      resolveFixedSvgBackingPreviewHref(fixedSvg, backingMm, backingImage, cacheKey);
      return [backingImage];
    }

    const backingPath = fixedSvgBackingPath(fixedSvg);
    if (!backingPath) {
      return [];
    }

    return [makeSvgElement("path", {
      "data-fixed-svg-backing-id": fixedSvg.id,
      d: backingPath,
      fill: "rgb(255, 0, 0)",
      transform: `translate(${frame.designX} ${frame.designY})`,
    })];
  });
}

function createWhiteFilledFixedSvgHref(svgText) {
  if (typeof svgText !== "string" || !svgText.trim()) {
    return "";
  }

  const parsed = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const sourceRoot = parsed.documentElement;
  if (sourceRoot.localName !== "svg" || parsed.querySelector("parsererror")) {
    return "";
  }

  // Keep the geometry hierarchy: paths can rely on transforms and fill rules
  // inherited from several enclosing groups, including the saved origin shift.
  const output = sourceRoot.cloneNode(true);
  const shapeNames = new Set(["path", "circle", "ellipse", "line", "polygon", "polyline", "rect"]);
  // Laser-cut outline SVGs can put each counter in a separate path, with no
  // winding convention. Fill those contours together using even-odd parity.
  // Keep already-filled artwork separate so its overlaps and fill rules survive.
  const outlineGroups = new Map();
  for (const path of output.querySelectorAll("path[d]")) {
    let fill;
    const transforms = [];
    for (let node = path; node; node = node.parentElement) {
      fill ??= node.style?.getPropertyValue("fill") || node.getAttribute("fill") || undefined;
      if (node !== output && node.hasAttribute("transform")) {
        transforms.unshift(node.getAttribute("transform"));
      }
    }
    if (fill?.trim().toLowerCase() !== "none") continue;
    const transform = transforms.join(" ");
    const paths = outlineGroups.get(transform) || [];
    paths.push(path);
    outlineGroups.set(transform, paths);
  }
  for (const [transform, paths] of outlineGroups) {
    const compound = document.createElementNS("http://www.w3.org/2000/svg", "path");
    compound.setAttribute("d", paths.map(path => `M0 0 ${path.getAttribute("d")}`).join(" "));
    compound.setAttribute("fill-rule", "evenodd");
    if (transform) compound.setAttribute("transform", transform);
    for (const path of paths) path.remove();
    output.append(compound);
  }
  for (const node of [output, ...output.querySelectorAll("*")]) {
    if (!shapeNames.has(node.localName) && !["svg", "g", "title", "desc"].includes(node.localName)) {
      node.remove();
      continue;
    }
    const styledFillRule = node.style?.getPropertyValue("fill-rule");
    if (styledFillRule) node.setAttribute("fill-rule", styledFillRule);
    for (const attribute of [...node.attributes]) {
      if (/^on/i.test(attribute.name) || attribute.localName === "href"
        || attribute.name === "style" || /url\s*\(/i.test(attribute.value)) {
        node.removeAttributeNode(attribute);
      }
    }
    node.setAttribute("fill", "#f8fbfc");
    node.setAttribute("stroke", "#f8fbfc");
    if (shapeNames.has(node.localName)) {
      node.setAttribute("stroke-width", "0.05mm");
    }
  }

  if (!output.querySelector("path,circle,ellipse,line,polygon,polyline,rect")) {
    return "";
  }

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(output))}`;
}

function resolveFixedSvgWhitePreviewHref(fixedSvg, imageElement) {
  const cacheKey = fixedSvg.publicUrl || fixedSvg.id || fixedSvg.name;
  const applyHref = (href) => {
    if (href) {
      imageElement.setAttribute("href", href);
    }
  };

  if (fixedSvg.svgText) {
    const href = createWhiteFilledFixedSvgHref(fixedSvg.svgText);
    fixedSvgWhitePreviewCache.set(cacheKey, href);
    applyHref(href);
    return;
  }

  const cached = fixedSvgWhitePreviewCache.get(cacheKey);
  if (typeof cached === "string") {
    applyHref(cached);
    return;
  }
  if (cached instanceof Promise) {
    cached.then(applyHref);
    return;
  }
  if (!fixedSvg.publicUrl) {
    return;
  }

  const pending = fetch(fixedSvg.publicUrl)
    .then((response) => response.ok ? response.text() : "")
    .then(createWhiteFilledFixedSvgHref)
    .then((href) => {
      fixedSvgWhitePreviewCache.set(cacheKey, href);
      applyHref(href);
      return href;
    })
    .catch(() => {
      fixedSvgWhitePreviewCache.delete(cacheKey);
      return "";
    });
  fixedSvgWhitePreviewCache.set(cacheKey, pending);
}

function createFixedSvgPreviewElements(fixedSvgs = [], frame) {
  // Backing-layer artwork is drawn by createFixedSvgBackingPreviewElements.
  const topLayerFixedSvgs = fixedSvgs.filter((fixedSvg) => !(fixedSvg.layer === "backing" && fixedSvg.publicUrl));
  // When the design has backing-layer artwork, top-layer artwork previews as
  // white acrylic over it. Otherwise the original outline keeps it visible.
  const designHasBackingArtwork = fixedSvgs.some((fixedSvg) => fixedSvg.layer === "backing" && fixedSvg.publicUrl);
  return topLayerFixedSvgs.map((fixedSvg) => {
    const commonAttributes = {
      "data-fixed-svg-id": fixedSvg.id,
      "data-fixed-svg-name": fixedSvg.name,
    };
    const x = frame.designX + fixedSvg.xMm;
    const y = frame.designY + fixedSvg.yMm;

    if (fixedSvg.publicUrl) {
      const image = makeSvgElement("image", {
        ...commonAttributes,
        href: fixedSvg.publicUrl,
        x,
        y,
        width: fixedSvg.widthMm,
        height: fixedSvg.heightMm,
      });
      if (fixedSvg.backingBorder || designHasBackingArtwork) {
        resolveFixedSvgWhitePreviewHref(fixedSvg, image);
      }
      return image;
    }

    const group = makeSvgElement("g", {
      ...commonAttributes,
      transform: `translate(${x} ${y})`,
    });
    const rect = makeSvgElement("rect", {
      width: fixedSvg.widthMm,
      height: fixedSvg.heightMm,
      fill: "none",
      stroke: "#9ca3af",
      "stroke-dasharray": "2 1.5",
    });
    const label = makeSvgElement("text", {
      x: fixedSvg.widthMm / 2,
      y: fixedSvg.heightMm / 2,
      "text-anchor": "middle",
      "dominant-baseline": "middle",
      fill: "#6b7280",
      "font-size": "3",
    });
    label.textContent = fixedSvg.stateLabel || "Missing";
    group.append(rect, label);
    return group;
  });
}

function readLineIndexFromControl(control) {
  const lineIndex = Number(control?.dataset?.lineIndex);
  return Number.isFinite(lineIndex) ? lineIndex : null;
}

function isTextHeightInputLocked(input) {
  const card = input.closest('.line-control-card[data-line-kind="text"]');
  const lockInput = card?.querySelector('[data-setting="lockTextHeight"]');
  return lockInput instanceof HTMLInputElement && lockInput.checked;
}

function updateFittedTextHeightOutputs(layout = null) {
  const numberInputs = lineControlCards.querySelectorAll('[data-range-value-for="fontSizeMm"]');
  if (!numberInputs.length) {
    return;
  }

  const settings = normalizeSettings(getCurrentSettings());
  const textLines = settings.lines.filter((line) => !isFixedSvgLineSettings(line));
  const lineScaleFactors = Array.isArray(layout?.fit?.lineScaleFactors) ? layout.fit.lineScaleFactors : [];

  numberInputs.forEach((numberInput) => {
    const input = numberInput.closest(".range-row")?.querySelector('input[type="range"]');
    const lineIndex = input instanceof HTMLInputElement ? Number(input.dataset.lineIndex) : NaN;
    if (frozenTextHeightOutputLineIndexes.has(lineIndex)) {
      return;
    }

    const line = textLines[lineIndex];
    const scaleFactor = lineScaleFactors[lineIndex];
    const fittedHeightMm = Number(line?.fontSizeMm) * Number(scaleFactor);

    if (!Number.isFinite(fittedHeightMm) || fittedHeightMm <= 0) {
      numberInput.value = "";
      numberInput.placeholder = "--";
      return;
    }

    numberInput.value = fittedHeightMm.toFixed(0);
    numberInput.placeholder = "";
  });
}

function renderPreviewFromLayout(layout) {
  const analysis = layout.analysis || null;
  const useRasterTextPreview = shouldUseRasterTextPreview(layout);
  const facePreview = createFaceImage(layout.letters, layout.widthMm, layout.heightMm);
  const previewBounds = facePreview.boundsMm.width > 0 && facePreview.boundsMm.height > 0
    ? facePreview.boundsMm
    : analysis?.faceBoundsMm || layout.textBoundsMm;
  const frame = computePreviewFrame(layout, previewBounds, layout.guide);

  lastLayout = {
    ...layout,
    previewWidthMm: frame.previewWidthMm,
    previewHeightMm: frame.previewHeightMm,
    previewBoxX: frame.previewBoxX,
    previewBoxY: frame.previewBoxY,
  };

  preview.replaceChildren();
  preview.setAttribute("viewBox", `0 0 ${frame.previewWidthMm} ${frame.previewHeightMm}`);
  updateAutomaticZoom();

  const backingLayer = analysis && !useRasterTextPreview
    ? makeSvgElement("path", {
        d: analysis.backingPath,
        fill: "rgb(255, 0, 0)",
        transform: `translate(${frame.designX} ${frame.designY})`,
      })
    : makeSvgElement("image", {
        href: createBackingImage(layout.letters, layout.widthMm, layout.heightMm, layout.backingMm),
        x: frame.designX,
        y: frame.designY,
        width: layout.widthMm,
        height: layout.heightMm,
      });
  const faceLayer = analysis && !useRasterTextPreview
    ? makeSvgElement("path", {
        class: "face-layer",
        d: getPreviewFacePath(layout, analysis),
        fill: "#f8fbfc",
        transform: `translate(${frame.designX} ${frame.designY})`,
      })
    : makeSvgElement("image", {
        class: "face-layer",
        href: facePreview.href,
        x: frame.designX,
        y: frame.designY,
        width: layout.widthMm,
        height: layout.heightMm,
      });

  preview.append(
    backingLayer,
    ...createFixedSvgBackingPreviewElements(layout.fixedSvgs || [], frame, analysis),
    faceLayer,
    ...createFixedSvgPreviewElements(layout.fixedSvgs || [], frame),
  );
  appendPreviewGuide(frame.previewBoxX, frame.previewBoxY, layout.guide);
  updateFittedTextHeightOutputs(layout);
}

function updateConnectionStatusFromAnalysis(analysis) {
  const analysisBadge = buildCompletedAnalysisBadge(analysis);
  const fontCoverageWarning = formatUnsupportedCharacters(analysis.unsupportedCharacters);

  if (fontCoverageWarning) {
    const connectedness = analysis.isConnected
      ? "Connectedness analysis found one face piece."
      : `Connectedness analysis found ${analysis.connectedComponentCount} face pieces.`;
    updateConnectionStatus(
      "warning",
      "Manual font correction needed",
      `${fontCoverageWarning} ${connectedness}`,
      analysisBadge,
    );
    return;
  }

  if (analysis.isConnected) {
    updateConnectionStatus(
      "ok",
      "Single connected face piece",
      "The current face-layer analysis reads as one connected acrylic component.",
      analysisBadge,
    );
    return;
  }

  updateConnectionStatus(
    "warning",
    `${analysis.connectedComponentCount} separate face pieces`,
    "The current face-layer analysis still contains disconnected acrylic pieces. Adjust the bridges or line layout before export.",
    analysisBadge,
  );
}

function render() {
  updateBackingOutput();
  const settings = getCurrentSettings();
  const activeOrder = getActiveOrder();
  const signature = buildSettingsSignature(settings);

  if (!getEffectiveDesignText(settings).trim() && !settingsIncludeFixedSvg(settings)) {
    lastLayout = null;
    renderPreviewGuideOnly();
    updateFittedTextHeightOutputs(null);
    return;
  }

  const fontIssue = getSettingsFontRenderingIssue(settings);
  if (fontIssue) {
    lastLayout = null;
    renderPreviewGuideOnly();
    updateFittedTextHeightOutputs(null);
    updateConnectionStatusFromFontIssue(fontIssue);
    updateCaptureButtonState(activeOrder);
    downloadButton.disabled = true;
    copyButton.disabled = true;
    return;
  }

  const cachedBuild = getCachedBuild(activeOrder, getSettingsSignatureCandidates(settings), settings);
  if (cachedBuild) {
    renderPreviewFromLayout({
      ...cachedBuild.layout,
      analysis: cachedBuild.analysis,
    });
    updateConnectionStatusFromAnalysis(cachedBuild.analysis);
    return;
  }

  const savedBuild = getSavedCachedBuild(activeOrder);
  if (savedBuild && savedBuild.signature === signature) {
    renderPreviewFromLayout({
      ...savedBuild.layout,
      analysis: savedBuild.analysis,
    });
    updateConnectionStatusFromAnalysis(savedBuild.analysis);
    return;
  }

  const layout = buildOrderLayout(settings);
  renderPreviewFromLayout(layout);
  if (layout.fit.overflowsGuide) {
    updateConnectionStatus(
      "warning",
      "Guide overflow",
      "One or more locked lines are preserving their text height, so this design extends beyond the 2.2 in by 1.5 in guide.",
    );
    return;
  }
  updateConnectionStatus(
    "pending",
    "Save to analyze connectedness",
    "Face analysis and cached export geometry run only when you click Save.",
  );
}

async function downloadSvg() {
  const order = getActiveOrder();
  if (!order || !lastLayout) {
    return;
  }

  setExportButtonWorking(downloadButton, "Exporting...");
  downloadButton.disabled = true;
  let exported = false;

  try {
    order.text = textInput.value;
    order.settings = getCurrentSettings();
    const cachedBuild = getSavedCachedBuild(order);
    if (!cachedBuild) {
      updateConnectionStatus(
        "warning",
        "Save before exporting",
        "Click Save to run face analysis and cache the export-ready geometry for this design.",
      );
      return;
    }

    await requestSvgExport({
      layout: buildExportPayload(cachedBuild.layout, cachedBuild.analysis, order.source, order.settings),
      filename: "badge-reel-layout.svg",
    });
    order.status = "exported";
    order.capturedLayout = structuredClone({
      ...cachedBuild.layout,
      analysis: cachedBuild.analysis,
    });
    persistBatchState();
    renderOrderList();
    exported = true;
  } catch {
  } finally {
    downloadButton.disabled = false;
    if (exported) {
      showExportButtonSuccess(downloadButton, "Export This Design");
    } else {
      resetExportButtonState(downloadButton, "Export This Design");
    }
    renderOrderList();
  }
}

async function copyCurrentSvg() {
  const order = getActiveOrder();
  if (!order || !lastLayout || !canCopySvgToClipboard()) {
    return;
  }

  setCopyButtonWorking(copyButton, "Copying...");
  copyButton.disabled = true;
  let copied = false;

  try {
    order.text = textInput.value;
    order.settings = getCurrentSettings();
    const cachedBuild = getSavedCachedBuild(order);
    if (!cachedBuild) {
      updateConnectionStatus(
        "warning",
        "Save before copying",
        "Click Save to run face analysis and cache the export-ready geometry for this design.",
      );
      return;
    }

    const svgSourcePromise = requestSvgSource({
      layout: buildExportPayload(cachedBuild.layout, cachedBuild.analysis, order.source, order.settings),
    });
    await copySvgSourceToClipboard(svgSourcePromise);
    copied = true;
  } catch {
  } finally {
    const copyDisabled = !orderHasRenderableDesign(order) || !canCopySvgToClipboard();
    copyButton.disabled = copyDisabled;
    copyButton.removeAttribute("aria-busy");
    if (copied) {
      showCopyButtonSuccess(copyButton, "Copy This Design");
    } else {
      resetCopyButtonState(copyButton, "Copy This Design");
    }
    renderOrderList();
  }
}

function canSaveActiveAsFixedDesign(order) {
  return Boolean(order?.publishedSnapshot && !hasUnsavedPublishedSnapshotChanges(order)
    && !isOrderAwaitingPublishedSave(order) && isOrderReadyForExport(order));
}

function setFixedDesignCaptureBusy(busy, label = "") {
  fixedDesignCaptureBusy = busy;
  saveFixedDesignProgress.hidden = !busy;
  saveFixedDesignProgress.querySelector("p").textContent = label;
  saveFixedDesignDialog.setAttribute("aria-busy", String(busy));
  saveFixedDesignDialog.querySelectorAll("button, input").forEach(node => { node.disabled = busy; });
}

function showFixedDesignCaptureError(message) {
  saveFixedDesignError.textContent = `Error: ${message}`;
  saveFixedDesignError.hidden = false;
  updateWorkflowAlert(`Error: ${message}`, "error", { autoHideMs: 0 });
}

function closeFixedDesignCaptureDialog() {
  if (fixedDesignCaptureBusy) return;
  saveFixedDesignDialog.close();
}

async function prepareFixedDesignCapture() {
  setFixedDesignCaptureBusy(true, "Preparing fixed design geometry…");
  saveFixedDesignError.hidden = true;
  try {
    const svg = await requestSvgSource({ layout: fixedDesignCapture.payload, outputMode: "fixed-design" });
    fixedDesignCapture.svg = svg;
    fixedDesignCapturePreviewUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    saveFixedDesignPreview.querySelector("img").src = fixedDesignCapturePreviewUrl;
    saveFixedDesignPreview.hidden = false;
    return true;
  } catch (error) {
    showFixedDesignCaptureError(error?.fixedDesignPreparationMessage
      || "Unable to prepare the geometry. Check your connection, then press Save Fixed Design to retry.");
    return false;
  } finally {
    setFixedDesignCaptureBusy(false);
    saveFixedDesignName.focus();
    renderOrderList();
  }
}

async function openFixedDesignCaptureDialog() {
  const order = getActiveOrder();
  if (!canSaveActiveAsFixedDesign(order) || fixedDesignCaptureBusy) return;
  fixedDesignCaptureFocus = presetToolsMenu?.querySelector("summary") || saveAsFixedDesignButton;
  presetToolsMenu?.removeAttribute("open");
  const build = structuredClone(getSavedCachedBuild(order));
  fixedDesignCapture = { payload: buildExportPayload(build.layout, build.analysis), svg: null };
  saveFixedDesignName.value = String(order.text || "").replace(/[\r\n]+/g, " ").trim();
  saveFixedDesignName.removeAttribute("aria-invalid");
  saveFixedDesignPreview.hidden = true;
  saveFixedDesignError.hidden = true;
  saveFixedDesignDialog.showModal();
  await prepareFixedDesignCapture();
  saveFixedDesignName.select();
}

async function saveCapturedFixedDesign(event) {
  event.preventDefault();
  if (fixedDesignCaptureBusy || !fixedDesignCapture) return;
  const displayName = saveFixedDesignName.value.trim();
  if (!displayName || /[\r\n]/.test(displayName)) {
    saveFixedDesignName.setAttribute("aria-invalid", "true");
    showFixedDesignCaptureError("Enter a fixed design name on one line.");
    saveFixedDesignName.focus();
    return;
  }
  saveFixedDesignName.removeAttribute("aria-invalid");
  if (!fixedDesignCapture.svg && !await prepareFixedDesignCapture()) return;
  setFixedDesignCaptureBusy(true, "Saving fixed design…");
  saveFixedDesignError.hidden = true;
  try {
    const svg = fixedDesignCapture.svg;
    const record = await createWorkspaceFixedDesign({ displayName, file: {
      name: "fixed-design.svg", type: "image/svg+xml", size: new Blob([svg]).size, text: svg,
    } }, { accessToken: productionBatchAccessToken, signal: AbortSignal.timeout(120000) });
    const libraryWasLoaded = fixedDesignsLoaded;
    const normalized = upsertFixedDesignRecord(record);
    // A single new record does not represent a complete library snapshot.
    fixedDesignsLoaded = libraryWasLoaded;
    if (normalized) selectedFixedDesignId = normalized.id;
    renderFixedDesignWorkspace();
    setFixedDesignCaptureBusy(false);
    closeFixedDesignCaptureDialog();
    updateWorkflowAlert(`Fixed design “${displayName}” saved.`, "success", {
      actionLabel: "View Fixed Design",
      onAction: () => setActiveWorkspace("fixedDesigns"),
    });
  } catch (error) {
    const message = /already exists/i.test(error?.message || "")
      ? error.message
      : isProductionBatchAuthenticationError(error)
        ? "Your session expired. Sign in again, then retry. Your name and geometry are preserved."
        : "Unable to save the fixed design. Check your connection and try again. If the request timed out, check Fixed Designs before retrying.";
    showFixedDesignCaptureError(message);
  } finally {
    setFixedDesignCaptureBusy(false);
    if (saveFixedDesignDialog.open) saveFixedDesignName.focus();
    renderOrderList();
  }
}

async function requestSvgSource({ layout = null, layouts = null, outputMode = null }) {
  const payload = layouts ? { layouts } : layout;
  // Bound preparation as well as the export request so missing artwork cannot leave the dialog busy.
  const signal = outputMode ? AbortSignal.timeout(120000) : undefined;
  let exportPayload;
  if (outputMode && Array.isArray(payload.fixedSvgs)) {
    exportPayload = { ...payload, fixedSvgs: await Promise.all(payload.fixedSvgs.map(async fixedSvg => {
      if (fixedSvg.svgText || !fixedSvg.publicUrl) return fixedSvg;
      const response = await fetch(fixedSvg.publicUrl, { signal });
      if (!response.ok) throw new Error("Fixed artwork is unavailable.");
      const svgText = await response.text();
      if (!svgText.trim()) throw new Error("Fixed artwork is empty.");
      return { ...fixedSvg, svgText };
    })) };
  } else {
    exportPayload = await enrichExportPayloadWithFixedSvgText(payload);
  }
  if (outputMode) exportPayload.outputMode = outputMode;
  const response = await fetch("/api/export-svg", {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(exportPayload),
  });

  if (!response.ok) {
    if (outputMode === "fixed-design") {
      const detail = await response.text();
      const message = /unsupported artwork/i.test(detail)
        ? "The inserted artwork contains SVG features that cannot be captured safely. Convert that artwork to SVG outlines and load a new version, then save this batch design and retry."
        : /no face geometry/i.test(detail)
          ? "This design has no face geometry to save. Add text or fixed artwork, save the design, and retry."
          : null;
      if (message) throw Object.assign(new Error("Fixed design preparation failed"), { fixedDesignPreparationMessage: message });
    }
    throw new Error("Vector SVG export failed");
  }

  return response.text();
}

function downloadFile(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

async function requestSvgExport({ layout = null, layouts = null, filename }) {
  downloadFile(await requestSvgSource({ layout, layouts }), filename, "image/svg+xml");
}

function canCopySvgToClipboard() {
  if (!navigator.clipboard) {
    return false;
  }

  return Boolean(navigator.clipboard.write || navigator.clipboard.writeText);
}

async function copySvgSourceToClipboard(svgSourceOrPromise) {
  if (!canCopySvgToClipboard()) {
    throw new Error("Clipboard copy is not available in this browser context.");
  }

  const svgSourcePromise = Promise.resolve(svgSourceOrPromise);
  if (navigator.clipboard.write && typeof ClipboardItem !== "undefined") {
    const svgBlobPromise = svgSourcePromise.then((svgSource) => new Blob([svgSource], { type: "image/svg+xml" }));
    const textBlobPromise = svgSourcePromise.then((svgSource) => new Blob([svgSource], { type: "text/plain" }));
    const clipboardItem = new ClipboardItem({
      "image/svg+xml": svgBlobPromise,
      "text/plain": textBlobPromise,
    });
    await navigator.clipboard.write([clipboardItem]);
    await svgSourcePromise;
    return;
  }

  await navigator.clipboard.writeText(await svgSourcePromise);
}

async function copySvgToClipboard(svgSource) {
  await copySvgSourceToClipboard(svgSource);
}

// Artwork on the backing layer is cut with the border, so a design made only of
// that artwork has no separate name piece.
function layoutHasNamePiece(layout) {
  return Boolean(String(layout?.text || "").trim())
    || (Array.isArray(layout?.fixedSvgs) && layout.fixedSvgs.some((fixedSvg) => fixedSvg.layer !== "backing"));
}

function buildBatchExportLayouts(builtLayouts) {
  const builtByOrder = new Map(builtLayouts.map((built) => [built.order, built]));
  return buildBatchExportRows(builtLayouts.map(({ order }) => order), {
    hasNamePiece: (order) => layoutHasNamePiece(builtByOrder.get(order).layout),
  }).map(({ design: order, exportPart, source }) => {
    const { layout, analysis } = builtByOrder.get(order);
    const payload = buildExportPayload(layout, analysis, source, order.settings);
    if (!exportPart) return payload;
    return { ...payload, exportPart, ...(exportPart === "name" ? { backingColorName: order.source?.colorName?.trim() || "" } : {}) };
  });
}

async function exportAllOrders() {
  saveActiveOrderDraft();
  renderOrderList();

  const exportableOrders = orders.filter(orderHasRenderableDesign);
  if (!exportableOrders.length) {
    return;
  }

  const unsavedOrders = exportableOrders.filter((order) => !isOrderReadyForExport(order));
  if (unsavedOrders.length) {
    updateWorkflowAlert(
      `Save ${unsavedOrders.length} design${unsavedOrders.length === 1 ? "" : "s"} before batch export. Face analysis now runs only on Save.`,
      "error",
    );
    renderOrderList();
    return;
  }

  setExportButtonWorking(exportCompletedButton, "Exporting...");
  exportCompletedButton.disabled = true;
  let exported = false;

  try {
    const builtLayouts = exportableOrders.map((order) => {
      const cachedBuild = getSavedCachedBuild(order);
      return {
        order,
        layout: cachedBuild.layout,
        analysis: cachedBuild.analysis,
      };
    });

    await requestSvgExport({
      layouts: buildBatchExportLayouts(builtLayouts),
      filename: "badge-reel-layout-batch.svg",
    });

    builtLayouts.forEach(({ order, layout, analysis }) => {
      order.status = "exported";
      order.capturedLayout = structuredClone(analysis ? { ...layout, analysis } : layout);
    });
    persistBatchState();
    exported = true;
  } catch {
  } finally {
    exportCompletedButton.disabled = false;
    if (exported) {
      showExportButtonSuccess(exportCompletedButton, "Export All Designs");
    } else {
      resetExportButtonState(exportCompletedButton, "Export All Designs");
    }
    renderOrderList();
  }
}

async function copyAllOrders() {
  saveActiveOrderDraft();
  renderOrderList();

  const exportableOrders = orders.filter(orderHasRenderableDesign);
  if (!exportableOrders.length || !canCopySvgToClipboard()) {
    return;
  }

  const unsavedOrders = exportableOrders.filter((order) => !isOrderReadyForExport(order));
  if (unsavedOrders.length) {
    updateWorkflowAlert(
      `Save ${unsavedOrders.length} design${unsavedOrders.length === 1 ? "" : "s"} before batch copy. Face analysis now runs only on Save.`,
      "error",
    );
    renderOrderList();
    return;
  }

  setCopyButtonWorking(copyCompletedButton, "Copying...");
  copyCompletedButton.disabled = true;
  let copied = false;

  try {
    const builtLayouts = exportableOrders.map((order) => {
      const cachedBuild = getSavedCachedBuild(order);
      return {
        order,
        layout: cachedBuild.layout,
        analysis: cachedBuild.analysis,
      };
    });

    const svgSourcePromise = requestSvgSource({
      layouts: buildBatchExportLayouts(builtLayouts),
    });
    await copySvgSourceToClipboard(svgSourcePromise);
    copied = true;
  } catch {
  } finally {
    copyCompletedButton.disabled = exportableOrders.length === 0 || !canCopySvgToClipboard();
    copyCompletedButton.removeAttribute("aria-busy");
    if (copied) {
      showCopyButtonSuccess(copyCompletedButton, "Copy All Designs");
    } else {
      resetCopyButtonState(copyCompletedButton, "Copy All Designs");
    }
    renderOrderList();
  }
}

function getLightBurnOrderLabel(order) {
  const text = String(order.settings?.text || "").trim().replace(/\s+/g, " ");
  const orderNumber = order.source?.orderNumber;
  return [orderNumber ? `#${orderNumber}` : buildManualDesignName(order), text].filter(Boolean).join(" ");
}

async function requestLightBurnProject(exportableOrders) {
  const layoutByOrder = new Map(exportableOrders.map((order) => [order, getSavedCachedBuild(order)]));
  const pages = buildLightBurnPages(exportableOrders, {
    hasNamePiece: (order) => layoutHasNamePiece(layoutByOrder.get(order).layout),
  });
  const payload = await enrichExportPayloadWithFixedSvgText({
    outputMode: "lightburn",
    layouts: exportableOrders.map((order) => {
      const { layout, analysis } = layoutByOrder.get(order);
      return { ...buildExportPayload(layout, analysis, order.source, order.settings), orderLabel: getLightBurnOrderLabel(order) };
    }),
    pages: pages.map((page) => ({
      ...page,
      pieces: page.pieces.map(({ design, ...piece }) => ({ ...piece, layout: exportableOrders.indexOf(design) })),
    })),
  });

  let response;
  try {
    response = await fetch("/api/export-svg", {
      method: "POST",
      signal: AbortSignal.timeout(120000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("The app couldn't reach its server to make the LightBurn file. Check your connection, then try again.");
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    // The server marks the problems the operator can fix.
    if (response.status === 413) {
      throw new Error("This batch is too large to send at once. Remove some designs from the batch, send it, then send the rest.");
    }
    const problem = detail.match(/LightBurn file: (.+)/)?.[1];
    throw new Error(problem
      || "The app couldn't make the LightBurn file. Try again. If it keeps failing, use Export All Designs for this batch.");
  }
  return response.text();
}

async function sendBatchToLightBurn() {
  if (sendToLightBurnBusy) return;
  saveActiveOrderDraft();
  renderOrderList();

  const exportableOrders = orders.filter(orderHasRenderableDesign);
  const unsavedCount = exportableOrders.filter((order) => !isOrderReadyForExport(order)).length;
  if (!exportableOrders.length) return;
  if (unsavedCount) {
    updateWorkflowAlert(`Save ${unsavedCount} ${designNoun(unsavedCount)} before sending the batch to LightBurn.`, "error");
    return;
  }

  const confirmed = await showConfirmationDialog({
    title: "Send to LightBurn?",
    description: "The batch opens in LightBurn with one page for each acrylic color, in place of the project that is open there now. Save that project in LightBurn first if you want to keep it.",
    confirmLabel: "Send",
  });
  if (!confirmed || sendToLightBurnBusy) return;

  sendToLightBurnBusy = true;
  sendToLightBurnButton.disabled = true;
  sendToLightBurnButton.setAttribute("aria-busy", "true");
  startOperationDialog({
    title: "Sending to LightBurn",
    description: "Putting each acrylic color on its own page.",
    progressLabel: "Making the LightBurn file...",
  });

  const filename = "batch-by-color.lbrn2";
  try {
    const project = await requestLightBurnProject(exportableOrders);
    updateOperationProgress("Opening it in LightBurn. If LightBurn asks a question, answer it there.");
    let outcome;
    try {
      const { confirmed: opened } = await sendFileToLightBurn({ content: project, filename, mode: "replace" });
      outcome = opened
        ? { title: "Sent to LightBurn", description: "The batch is open in LightBurn, with one page for each acrylic color." }
        : { title: "Check LightBurn", description: "LightBurn received the file but didn't confirm that it opened. Check LightBurn before you send it again." };
    } catch (error) {
      if (!error?.notReceived) throw error;
      // Without the helper, such as on another computer, the file still opens by hand.
      downloadFile(project, filename, "application/octet-stream");
      outcome = {
        title: "Not Sent, File Downloaded",
        description: `${error.message} The file was downloaded instead: open ${filename} from your Downloads folder in LightBurn.`,
        isError: true,
        offerLightBurnHelper: Boolean(error.helperMissing),
      };
    }
    exportableOrders.forEach((order) => {
      const { layout, analysis } = getSavedCachedBuild(order) || {};
      if (!layout) return;
      order.status = "exported";
      order.capturedLayout = structuredClone(analysis ? { ...layout, analysis } : layout);
    });
    persistBatchState();
    completeOperationDialog(outcome);
  } catch (error) {
    showActionOperationError(error, "The batch could not be sent to LightBurn. Try again.");
  } finally {
    sendToLightBurnBusy = false;
    sendToLightBurnButton.removeAttribute("aria-busy");
    renderOrderList();
  }
}

function getRenderedDesignText(normalized) {
  return normalized.uppercaseText ? normalized.text.toUpperCase() : normalized.text;
}

function assembleOrderLayout(normalized, sourceLines, fitScale, fitted, guide) {
  const text = getRenderedDesignText(normalized).trim();
  const lineScaleFactors = computeLineScaleFactors(sourceLines, fitScale);
  const {
    lines: fittedLines,
    baseTextWidthMm,
    lineBounds,
    minLeftMm,
    minTopMm,
    textWidthMm,
    textHeightMm,
  } = fitted;
  const backingMm = normalized.backingMm;
  const overflowsGuide = computeGuideOverflow(sourceLines, textWidthMm, textHeightMm, guide);
  const textBoundsMm = buildScaledTextBounds(textWidthMm, textHeightMm, backingMm, 1);
  const widthMm = textBoundsMm.width + textBoundsMm.left * 2;
  const heightMm = textBoundsMm.height + textBoundsMm.top * 2;
  const absoluteLetters = lineBounds.flatMap(({ line, centeredLeftMm }, lineIndex) => {
    const font = getFontOption(line.settings.fontId);
    const rawLineX = textBoundsMm.left + centeredLeftMm - minLeftMm - line.mask.leftMm;
    const rawBaselineY = textBoundsMm.top + (line.y - minTopMm) + line.mask.baselineMm;

    return line.letters.map((letter) => ({
      character: letter.character,
      x: rawLineX + letter.x,
      y: rawBaselineY,
      fontId: line.settings.fontId,
      fontName: font.displayName || font.label || line.settings.fontId,
      fontPath: font.exportPath,
      lineIndex,
      fontSizeMm: line.settings.fontSizeMm,
      horizontalScale: line.settings.horizontalScale,
      verticalScale: line.settings.verticalScale,
    }));
  });
  const fixedSvgs = buildFixedSvgLayoutItems(normalized.lines, widthMm, heightMm, normalized.backingMm);
  const expanded = expandLayoutForFixedSvgs({
    widthMm,
    heightMm,
    textBoundsMm,
    letters: absoluteLetters,
    fixedSvgs,
  });

  return {
    text,
    widthMm: expanded.widthMm,
    heightMm: expanded.heightMm,
    backingMm,
    weldExportedDesign: normalized.weldExportedDesign,
    notchFill: normalized.notchFill,
    boundingSizePresetId: normalized.boundingSizePresetId,
    guide,
    textBoundsMm: expanded.textBoundsMm,
    fit: {
      fitScale,
      lineScaleFactors,
      overflowsGuide,
    },
    letters: expanded.letters,
    fixedSvgs: expanded.fixedSvgs,
  };
}

function buildOrderLayout(settings) {
  const normalized = normalizeSettings(getLayoutSourceSettings(settings));
  const displayGuide = resolveBoundingSizePreset(normalized.boundingSizePresetId);
  // With no size guide there is no text to fit; keep the fit math on a real guide.
  const guide = displayGuide.isNone ? resolveBoundingSizePreset(DEFAULT_BOUNDING_SIZE_PRESET_ID) : displayGuide;
  const renderedText = getRenderedDesignText(normalized);
  const { lines } = measureTextLayoutForFit(renderedText, normalized.lines);
  let fitScale = computeMixedFitScale(lines, guide);
  let scaledLineSettings = buildScaledLineSettings(lines, fitScale);
  let fitted = measureTextLayoutForFit(renderedText, scaledLineSettings);
  let layout = assembleOrderLayout(normalized, lines, fitScale, fitted, guide);

  for (let index = 0; index < 8; index += 1) {
    if (layout.fit.overflowsGuide && hasLockedTextHeight(lines)) {
      break;
    }

    const faceBounds = renderFaceCanvas(layout.letters, layout.widthMm, layout.heightMm).boundsMm;
    const residualFitScale = computeTextFitScale(faceBounds.width, faceBounds.height, guide);

    if (!Number.isFinite(residualFitScale) || Math.abs(residualFitScale - 1) < 0.001) {
      break;
    }

    const nextFitScale = fitScale * residualFitScale;
    const nextScaledLineSettings = buildScaledLineSettings(lines, nextFitScale);
    const nextFitted = measureTextLayoutForFit(renderedText, nextScaledLineSettings);
    const nextLayout = assembleOrderLayout(normalized, lines, nextFitScale, nextFitted, guide);

    if (residualFitScale > 1) {
      const nextFaceBounds = renderFaceCanvas(nextLayout.letters, nextLayout.widthMm, nextLayout.heightMm).boundsMm;
      if (!faceBoundsFitGuide(nextFaceBounds, guide)) {
        break;
      }
    }

    fitScale = nextFitScale;
    scaledLineSettings = nextScaledLineSettings;
    fitted = nextFitted;
    layout = nextLayout;
  }

  return displayGuide.isNone ? { ...layout, guide: displayGuide } : layout;
}

function handleTextInput() {
  const nextSettings = normalizeSettings(getCurrentSettings());
  renderLineControls(nextSettings);
  updateGlobalHorizontalScaleControl(nextSettings);
  updateGlobalVerticalScaleControl(nextSettings);
  updateActiveOrderFromControls();
  render();
}

function updatePreviewForControlEvent({ defer = false } = {}) {
  if (defer) {
    scheduleDeferredPreviewRender();
    return;
  }

  render();
}

function handleLineControlsChange(event) {
  let target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) {
    return;
  }

  if (target instanceof HTMLInputElement && target.dataset.rangeValueFor) {
    const rangeInput = target.closest(".range-row")?.querySelector('input[type="range"]');
    if (!(rangeInput instanceof HTMLInputElement) || !syncRangeFromValueEditor(target, rangeInput)) return;
    target = rangeInput;
  }

  if (target instanceof HTMLSelectElement && target.dataset.setting === "fontId") {
    const order = getActiveOrder();
    if (order?.source) {
      order.source.manualPresetOverride = true;
    }
  }

  if (target instanceof HTMLInputElement && target.dataset.setting === "lockTextHeight") {
    const lineIndex = readLineIndexFromControl(target);
    if (lineIndex != null) {
      frozenTextHeightOutputLineIndexes.delete(lineIndex);
    }
  }

  if (target instanceof HTMLInputElement && target.type === "range") {
    if (target.dataset.setting === "fontSizeMm") {
      const lineIndex = readLineIndexFromControl(target);
      const locked = isTextHeightInputLocked(target);

      if (lineIndex != null && event.type === "input" && !locked) {
        frozenTextHeightOutputLineIndexes.add(lineIndex);
      } else if (lineIndex != null) {
        frozenTextHeightOutputLineIndexes.delete(lineIndex);
      }

      if (locked) {
        updateRangeValueEditor(target);
      } else if (event.type !== "input") {
        const numberInput = target.parentElement?.querySelector('[data-range-value-for="fontSizeMm"]');
        if (numberInput instanceof HTMLInputElement) numberInput.placeholder = "--";
      }
    } else {
      updateRangeValueEditor(target);
    }
  }

  updateGlobalHorizontalScaleControl();
  updateGlobalVerticalScaleControl();
  const isDeferredSliderInput = target instanceof HTMLInputElement
    && target.type === "range"
    && event.type === "input";
  updatePreviewForControlEvent({ defer: isDeferredSliderInput });
  updateActiveOrderFromControls();
}

function applyGlobalHorizontalScale(value, options = {}) {
  const { deferPreview = false } = options;
  const currentSettings = normalizeSettings(getCurrentSettings());
  const nextValue = Number(value);
  const nextSettings = normalizeSettings({
    ...currentSettings,
    lines: currentSettings.lines.map((line) => ({
      ...line,
      horizontalScale: nextValue,
    })),
  });

  applySettings(nextSettings);
  updatePreviewForControlEvent({ defer: deferPreview });
  updateActiveOrderFromControls();
}

function applyGlobalVerticalScale(value, options = {}) {
  const { deferPreview = false } = options;
  const currentSettings = normalizeSettings(getCurrentSettings());
  const nextValue = Number(value);
  const nextSettings = normalizeSettings({
    ...currentSettings,
    lines: currentSettings.lines.map((line) => ({
      ...line,
      verticalScale: nextValue,
    })),
  });

  applySettings(nextSettings);
  updatePreviewForControlEvent({ defer: deferPreview });
  updateActiveOrderFromControls();
}

textInput.addEventListener("input", handleTextInput);
customNotesInput.addEventListener("input", () => {
  updateActiveOrderFromControls();
  renderOrderList();
});
editOrderColorButton?.addEventListener("click", () => beginOrderMetadataFieldEdit("colorName"));
saveOrderColorButton?.addEventListener("click", () => void saveOrderMetadataFieldEdit("colorName"));
cancelOrderColorButton?.addEventListener("click", () => cancelOrderMetadataFieldEdit("colorName"));
editOrderQuantityButton?.addEventListener("click", () => beginOrderMetadataFieldEdit("quantity"));
saveOrderQuantityButton?.addEventListener("click", () => void saveOrderMetadataFieldEdit("quantity"));
cancelOrderQuantityButton?.addEventListener("click", () => cancelOrderMetadataFieldEdit("quantity"));
orderColorInput?.addEventListener("input", () => {
  if (orderMetadataEditing.colorName) orderColorEditIntentOrderId = getActiveOrder()?.id ?? null;
  renderOrderMetadataFieldEditState("colorName");
});
editOrderTextColorButton?.addEventListener("click", () => beginOrderMetadataFieldEdit("textColorName"));
saveOrderTextColorButton?.addEventListener("click", () => void saveOrderMetadataFieldEdit("textColorName"));
cancelOrderTextColorButton?.addEventListener("click", () => cancelOrderMetadataFieldEdit("textColorName"));
orderTextColorInput?.addEventListener("input", () => {
  if (orderMetadataEditing.textColorName) orderTextColorEditIntentOrderId = getActiveOrder()?.id ?? null;
  renderOrderMetadataFieldEditState("textColorName");
});
orderQuantityInput?.addEventListener("input", () => {
  sanitizeOrderQuantityInput();
  renderOrderMetadataFieldEditState("quantity");
});
presetInput.addEventListener("change", () => {
  const order = getActiveOrder();
  if (order?.source) {
    order.source.manualPresetOverride = true;
  }
  applyPresetSelection(presetInput.value);
});
boundingSizePresetInput?.addEventListener("change", () => {
  updateDesignTextAvailability();
  updateActiveOrderFromControls();
  renderLineControls();
  render();
});
reloadPresetButton?.addEventListener("click", () => {
  const order = getActiveOrder();
  if (order?.source) {
    order.source.manualPresetOverride = true;
  }
  applyPresetSelection(presetInput.value);
});
lineControls.addEventListener("input", handleLineControlsChange);
lineControls.addEventListener("change", handleLineControlsChange);
lineControls.addEventListener("click", (event) => {
  const actionButton = event.target instanceof Element
    ? event.target.closest("[data-line-action]")
    : null;
  if (!(actionButton instanceof HTMLButtonElement)) {
    return;
  }

  if (actionButton.dataset.lineAction === "removeFixedDesign") {
    const settingsIndex = Number(actionButton.dataset.settingsIndex);
    if (Number.isInteger(settingsIndex)) {
      removeFixedDesignLine(settingsIndex);
    }
  }
});
globalHorizontalScaleInput?.addEventListener("input", () => {
  applyGlobalHorizontalScale(globalHorizontalScaleInput.value, { deferPreview: true });
});
globalHorizontalScaleInput?.addEventListener("change", () => {
  applyGlobalHorizontalScale(globalHorizontalScaleInput.value);
});
globalHorizontalScaleOutput?.addEventListener("input", () => {
  if (syncRangeFromValueEditor(globalHorizontalScaleOutput, globalHorizontalScaleInput)) {
    applyGlobalHorizontalScale(globalHorizontalScaleInput.value, { deferPreview: true });
  }
});
globalHorizontalScaleOutput?.addEventListener("change", () => {
  if (syncRangeFromValueEditor(globalHorizontalScaleOutput, globalHorizontalScaleInput)) {
    applyGlobalHorizontalScale(globalHorizontalScaleInput.value);
  }
});
globalVerticalScaleInput?.addEventListener("input", () => {
  applyGlobalVerticalScale(globalVerticalScaleInput.value, { deferPreview: true });
});
globalVerticalScaleInput?.addEventListener("change", () => {
  applyGlobalVerticalScale(globalVerticalScaleInput.value);
});
globalVerticalScaleOutput?.addEventListener("input", () => {
  if (syncRangeFromValueEditor(globalVerticalScaleOutput, globalVerticalScaleInput)) {
    applyGlobalVerticalScale(globalVerticalScaleInput.value, { deferPreview: true });
  }
});
globalVerticalScaleOutput?.addEventListener("change", () => {
  if (syncRangeFromValueEditor(globalVerticalScaleOutput, globalVerticalScaleInput)) {
    applyGlobalVerticalScale(globalVerticalScaleInput.value);
  }
});
backingInput.addEventListener("input", () => {
  updateBackingOutput();
  updatePreviewForControlEvent({ defer: true });
  updateActiveOrderFromControls();
});
backingInput.addEventListener("change", () => {
  updateBackingOutput();
  render();
  updateActiveOrderFromControls();
});
backingOutput.addEventListener("input", () => {
  if (!syncRangeFromValueEditor(backingOutput, backingInput)) return;
  updatePreviewForControlEvent({ defer: true });
  updateActiveOrderFromControls();
});
backingOutput.addEventListener("change", () => {
  if (!syncRangeFromValueEditor(backingOutput, backingInput)) return;
  updateBackingOutput();
  render();
  updateActiveOrderFromControls();
});
weldExportedDesignInput.addEventListener("input", () => {
  render();
  updateActiveOrderFromControls();
});
notchFillInput.addEventListener("input", () => {
  render();
  updateActiveOrderFromControls();
});
uppercaseTextInput.addEventListener("input", () => {
  render();
  updateActiveOrderFromControls();
});
orderWorkspaceButton.addEventListener("click", () => {
  setActiveWorkspace("orders", { routeItemId: null });
});
databaseOrdersWorkspaceButton.addEventListener("click", () => {
  setActiveWorkspace("databaseOrders", { routeItemId: null });
});
dashboardWorkspaceButton?.addEventListener("click", () => {
  setActiveWorkspace("dashboard", { routeItemId: null });
});
pasteOrdersButton?.addEventListener("click", () => {
  ordersToolsMenu?.removeAttribute("open");
  void importOrdersFromClipboard();
});
refreshOrdersButton?.addEventListener("click", () => {
  void refreshWorkspaceData({ source: "orders" });
});
refreshAcrylicBatchButton?.addEventListener("click", () => {
  void refreshWorkspaceData({ source: "acrylicBatch" });
});
etsyImportButton.addEventListener("click", () => {
  ordersToolsMenu?.removeAttribute("open");
  void startMarketplaceImport();
});
addCheckedOrdersToBatchButton?.addEventListener("click", () => {
  void addCheckedDatabaseOrdersToBatch();
});
addCheckedOrdersToPrintedBatchButton?.addEventListener("click", () => {
  void addCheckedDatabaseOrdersToPrintedBatch();
});
autoBatchOrdersButton?.addEventListener("click", () => {
  void autoBatchDatabaseOrders();
});
etsyImportDismissButton.addEventListener("click", () => {
  etsyImportResult = null;
  renderEtsyImportUi();
  etsyImportButton.focus();
});
presetWorkspaceButton.addEventListener("click", () => {
  setActiveWorkspace("presets", { routeItemId: null });
});
fontWorkspaceButton.addEventListener("click", () => {
  setActiveWorkspace("fonts", { routeItemId: null });
});
fixedDesignsWorkspaceButton.addEventListener("click", () => {
  setActiveWorkspace("fixedDesigns", { routeItemId: null });
});
newFontUploadButton?.addEventListener("click", () => {
  fontFileInput.dataset.mode = "create";
  fontFileInput.click();
});
replaceFontButton?.addEventListener("click", () => {
  fontFileInput.dataset.mode = "replace";
  fontFileInput.click();
});
fontFileInput?.addEventListener("change", () => {
  void handleFontFileSelection(fontFileInput.dataset.mode === "replace" ? "replace" : "create");
});
fontPreviewTextInput?.addEventListener("input", () => {
  fontPreviewText = fontPreviewTextInput.value;
  selectedFontPreview.textContent = fontPreviewText;
});
fontDisplayNameInput?.addEventListener("input", () => {
  fontDisplayNameDraft = { fontId: selectedFontId, value: fontDisplayNameInput.value };
  updateSaveFontDisplayNameButton();
});
saveFontDisplayNameButton?.addEventListener("click", () => {
  void handleSaveFontDisplayName();
});
fontBridgingEnabledInput?.addEventListener("change", () => {
  void handleFontBridgingEnabledChange();
});
showArchivedFontsInput?.addEventListener("change", () => {
  showArchivedFonts = Boolean(showArchivedFontsInput.checked);
  renderFontWorkspace();
});
archiveFontButton?.addEventListener("click", () => {
  void handleArchiveSelectedFont();
});
fixedDesignUploadButton?.addEventListener("click", () => {
  openFixedDesignUploadDialog();
});
fixedDesignUploadInput?.addEventListener("change", () => {
  void handleFixedDesignUploadSelection();
});
fixedDesignSearchInput?.addEventListener("input", () => {
  fixedDesignSearchTerm = fixedDesignSearchInput.value;
  renderFixedDesignWorkspace();
});
saveFixedDesignButton?.addEventListener("click", () => {
  fixedDesignActionsMenu?.removeAttribute("open");
  setFixedDesignEditorStatus("Fixed design details are current.", "success");
});
loadFixedDesignVersionButton?.addEventListener("click", openFixedDesignVersionDialog);
downloadFixedDesignButton?.addEventListener("click", downloadSelectedFixedDesign);
deleteFixedDesignButton?.addEventListener("click", () => {
  void deleteSelectedFixedDesign();
});
chooseFixedDesignVersionButton?.addEventListener("click", () => {
  fixedDesignVersionInput?.click();
});
fixedDesignVersionInput?.addEventListener("change", () => {
  const file = fixedDesignVersionInput.files?.[0] || null;
  stageFixedDesignVersionFile(file);
});
cancelFixedDesignVersionButton?.addEventListener("click", closeFixedDesignVersionDialog);
loadFixedDesignVersionConfirmButton?.addEventListener("click", () => {
  submitFixedDesignVersionDialog();
});
closeFixedDesignVersionDialogButton?.addEventListener("click", closeFixedDesignVersionDialog);
fixedDesignVersionDialog?.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeFixedDesignVersionDialog();
});
fixedDesignVersionDialog?.addEventListener("click", (event) => {
  if (event.target === fixedDesignVersionDialog) {
    closeFixedDesignVersionDialog();
  }
});
customerFontSelections?.addEventListener("click", (event) => {
  const action = event.target instanceof Element
    ? event.target.closest("[data-font-alias-line-index]")
    : null;
  if (!(action instanceof HTMLButtonElement)) return;
  const lineIndex = Number(action.dataset.fontAliasLineIndex);
  const selection = normalizeCustomerFontSelections(getActiveOrder()?.source?.customerFontSelections)
    .find((candidate) => candidate.lineIndex === lineIndex);
  if (selection) openFontAliasMappingDialog(selection, action);
});
fontAliasSearchInput?.addEventListener("input", renderFontAliasOptions);
fontAliasFontSelect?.addEventListener("change", () => {
  if (!activeFontAliasRequest) return;
  activeFontAliasRequest.selectedFontId = fontAliasFontSelect.value;
  activeFontAliasRequest.confirmReplacement = false;
  fontAliasConfirmButton.textContent = "Map Font";
  setFontAliasStatus();
  updateFontAliasPreview();
});
fontAliasConfirmButton?.addEventListener("click", () => {
  void submitFontAliasMapping();
});
closeFontAliasDialogButton?.addEventListener("click", closeFontAliasMappingDialog);
cancelFontAliasDialogButton?.addEventListener("click", closeFontAliasMappingDialog);
fontAliasDialog?.addEventListener("click", (event) => {
  if (event.target === fontAliasDialog) closeFontAliasMappingDialog();
});
fontAliasDialog?.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  closeFontAliasMappingDialog();
});
fontAliasDialog?.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeFontAliasMappingDialog();
});
fontAliasDialog?.addEventListener("close", () => {
  const restoreTarget = fontAliasRestoreFocusTarget;
  activeFontAliasRequest = null;
  fontAliasRestoreFocusTarget = null;
  if (restoreTarget instanceof HTMLElement && restoreTarget.isConnected) restoreTarget.focus();
});
fixedDesignDropZone?.addEventListener("dragover", (event) => {
  event.preventDefault();
  fixedDesignDropZone.classList.add("is-dragging");
});
fixedDesignDropZone?.addEventListener("dragleave", () => {
  fixedDesignDropZone.classList.remove("is-dragging");
});
fixedDesignDropZone?.addEventListener("drop", (event) => {
  event.preventDefault();
  fixedDesignDropZone.classList.remove("is-dragging");
  const file = event.dataTransfer?.files?.[0] || null;
  stageFixedDesignVersionFile(file);
});
sizeGuideWorkspaceButton.addEventListener("click", () => {
  setActiveWorkspace("sizeGuides", { routeItemId: null });
});
listingsWorkspaceButton?.addEventListener("click", () => {
  setActiveWorkspace("listings", { routeItemId: null });
});
for (const button of [alertsWorkspaceButton, mobileAlertsButton]) {
  button?.addEventListener("click", () => {
    setActiveWorkspace("alerts", { routeItemId: null });
  });
}
document.addEventListener("visibilitychange", refreshStaleAlerts);
window.setInterval(refreshStaleAlerts, ALERTS_MAX_AGE_MS);
todoWorkspaceButton?.addEventListener("click", () => {
  setActiveWorkspace("todo", { routeItemId: null });
});
for (const button of amazonAdsPageButtons) {
  button.addEventListener("click", () => {
    setActiveWorkspace("amazonAds", { routeItemId: button.dataset.adsPage });
  });
}
printedBatchWorkspaceButton?.addEventListener("click", () => {
  setActiveWorkspace("printedBatch", { routeItemId: null });
});
productionBatchLogoutButton?.addEventListener("click", () => {
  void handleProductionBatchSignOut();
});
newPresetDraftButton?.addEventListener("click", () => {
  selectPresetEditorRow("");
  setPresetEditorStatus("Started a new preset draft.", "pending");
});
presetDraftNameInput?.addEventListener("input", () => {
  syncPresetEditorDraftFromInputs();
  updatePresetSaveButtonState();
});
savePresetButton?.addEventListener("click", () => {
  void savePresetEditorDraft();
});
cancelPresetButton?.addEventListener("click", cancelPresetEditorChanges);
deletePresetButton?.addEventListener("click", () => {
  void deletePresetEditorDraft();
});
presetBackingInput?.addEventListener("input", () => {
  updatePresetBackingOutput();
  updatePresetSaveButtonState();
});
presetBoundingSizePresetInput?.addEventListener("change", () => {
  syncPresetEditorDraftFromControls();
  updatePresetSaveButtonState();
});
presetGlobalHorizontalScaleInput?.addEventListener("input", () => {
  updatePresetGlobalHorizontalScaleOutput();
  updatePresetSaveButtonState();
});
presetGlobalVerticalScaleInput?.addEventListener("input", () => {
  updatePresetGlobalVerticalScaleOutput();
  updatePresetSaveButtonState();
});
[
  [presetBackingOutput, presetBackingInput, updatePresetBackingOutput],
  [presetGlobalHorizontalScaleOutput, presetGlobalHorizontalScaleInput, updatePresetGlobalHorizontalScaleOutput],
  [presetGlobalVerticalScaleOutput, presetGlobalVerticalScaleInput, updatePresetGlobalVerticalScaleOutput],
].forEach(([numberInput, rangeInput, updateOutput]) => {
  numberInput?.addEventListener("input", () => {
    if (!syncRangeFromValueEditor(numberInput, rangeInput)) return;
    updateOutput();
    updatePresetSaveButtonState();
  });
});
presetWeldExportedDesignInput?.addEventListener("input", () => {
  updatePresetSaveButtonState();
});
presetUppercaseTextInput?.addEventListener("input", () => {
  updatePresetSaveButtonState();
});
newSizePresetButton?.addEventListener("click", startNewSizePresetDraft);
[sizePresetNameInput, sizePresetDisplayNameInput, sizePresetMaxWidthInput, sizePresetMaxHeightInput, sizePresetMinWidthInput, sizePresetMinHeightInput, sizePresetCircleDiameterInput]
  .forEach((input) => {
    input?.addEventListener("input", () => {
      renderSizePresetEditorPreview();
      renderSizePresetList();
      updateSizePresetSaveButtonState();
    });
  });
saveSizePresetButton?.addEventListener("click", () => {
  void saveSizePresetFromEditor();
});
cancelSizePresetButton?.addEventListener("click", cancelSizePresetEditorChanges);
deleteSizePresetButton?.addEventListener("click", () => {
  void deleteSelectedSizePreset();
});
presetLineRuleControls?.addEventListener("input", (event) => {
  updateRangeOutputForInput(event.target);
  updatePresetSaveButtonState();
});
presetLineRuleControls?.addEventListener("change", () => {
  updatePresetSaveButtonState();
});
presetFixedItemList?.addEventListener("input", (event) => {
  updateRangeOutputForInput(event.target);
  updatePresetSaveButtonState();
});
presetFixedItemList?.addEventListener("change", () => {
  updatePresetSaveButtonState();
});
presetAssignmentsList?.addEventListener("click", (event) => {
  const button = event.target instanceof Element
    ? event.target.closest("[data-listing-assignment-id]")
    : null;
  const listingId = button?.getAttribute("data-listing-assignment-id") || "";
  if (!listingId) {
    return;
  }

  void unassignListingFromPreset(listingId);
});
navCollapseButton.addEventListener("click", () => {
  setNavCollapsed(!navCollapsed, { persist: true });
});
mobileNavToggleButton?.addEventListener("click", () => {
  setMobileNavOpen(!mobileNavOpen, { restoreFocus: mobileNavOpen });
});
mobileNavCloseButton?.addEventListener("click", () => {
  setMobileNavOpen(false, { restoreFocus: true });
});
mobileNavBackdrop?.addEventListener("click", () => {
  setMobileNavOpen(false, { restoreFocus: true });
});
workspaceNav?.addEventListener("click", (event) => {
  if (!mobileNavOpen) return;
  const navItem = event.target instanceof Element ? event.target.closest(".workspace-nav-item") : null;
  if (navItem) {
    setMobileNavOpen(false);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && mobileNavOpen) {
    event.preventDefault();
    setMobileNavOpen(false, { restoreFocus: true });
  }
});
const mobileNavMediaQuery = window.matchMedia("(max-width: 820px)");
mobileNavMediaQuery.addEventListener?.("change", (event) => {
  if (!event.matches && mobileNavOpen) {
    setMobileNavOpen(false);
  }
});

addOrderButton.addEventListener("click", addOrder);
importClipboardButton.addEventListener("click", importFromClipboard);
clearBatchButton.addEventListener("click", completeCurrentProductionBatch);
tagBatchInShipStationButton.addEventListener("click", tagCurrentProductionBatchInShipStation);
databaseOrdersSearchInput?.addEventListener("input", () => {
  databaseOrdersSearchTerm = databaseOrdersSearchInput.value;
  resetDatabaseOrdersQuery({ debounce: true });
});
databaseOrdersLoadMoreButton?.addEventListener("click", () => {
  void loadDatabaseOrders({ append: true });
});
databaseOrdersRetryButton?.addEventListener("click", () => {
  void retryDatabaseOrdersLoad();
});
presetSearchInput?.addEventListener("input", () => {
  presetLibrarySearchTerm = presetSearchInput.value;
  const selectedPresetId = presetEditorDraft?.previousId && isValidPresetId(presetEditorDraft.previousId)
    ? presetEditorDraft.previousId
    : "";
  renderPresetLibraryRows(selectedPresetId);
});
databaseOrdersStatusFilter?.addEventListener("change", () => {
  databaseOrdersStatusFilterValue = databaseOrdersStatusFilter.value;
  selectedDatabaseOrderId = null;
  checkedDatabaseOrderIds.clear();
  invalidateDatabaseOrders();
  resetDatabaseOrdersQuery();
});
databaseOrdersBatchFilter?.addEventListener("change", () => {
  databaseOrdersBatchFilterValue = databaseOrdersBatchFilter.value;
  selectedDatabaseOrderId = null;
  checkedDatabaseOrderIds.clear();
  invalidateDatabaseOrders();
  resetDatabaseOrdersQuery();
});
databaseOrdersTypeFilter?.addEventListener("change", () => {
  databaseOrdersTypeFilterValue = databaseOrdersTypeFilter.value;
  selectedDatabaseOrderId = null;
  checkedDatabaseOrderIds.clear();
  invalidateDatabaseOrders();
  resetDatabaseOrdersQuery();
});

function formatLocalDateOffset(dayOffset) {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function resetDatabaseOrdersForShipByFilter() {
  selectedDatabaseOrderId = null;
  checkedDatabaseOrderIds.clear();
  invalidateDatabaseOrders();
  resetDatabaseOrdersQuery();
}

databaseOrdersShipByFilter?.addEventListener("change", () => {
  databaseOrdersShipByFilterValue = databaseOrdersShipByFilter.value;
  databaseOrdersCustomDateRange.hidden = databaseOrdersShipByFilterValue !== "custom";
  if (databaseOrdersShipByFilterValue === "today" || databaseOrdersShipByFilterValue === "tomorrow") {
    const date = formatLocalDateOffset(databaseOrdersShipByFilterValue === "tomorrow" ? 1 : 0);
    databaseOrdersShipByFromValue = date;
    databaseOrdersShipByToValue = date;
  } else if (databaseOrdersShipByFilterValue === "all") {
    databaseOrdersShipByFromValue = "";
    databaseOrdersShipByToValue = "";
  } else {
    databaseOrdersShipByFromValue = databaseOrdersShipByFrom.value;
    databaseOrdersShipByToValue = databaseOrdersShipByTo.value;
  }
  resetDatabaseOrdersForShipByFilter();
});

function updateDatabaseOrdersCustomDateRange() {
  databaseOrdersShipByFromValue = databaseOrdersShipByFrom.value;
  databaseOrdersShipByToValue = databaseOrdersShipByTo.value;
  resetDatabaseOrdersForShipByFilter();
}

databaseOrdersShipByFrom?.addEventListener("change", updateDatabaseOrdersCustomDateRange);
databaseOrdersShipByTo?.addEventListener("change", updateDatabaseOrdersCustomDateRange);
addSelectedOrderToBatchButton?.addEventListener("click", () => {
  void addSelectedDatabaseOrderToBatch();
});
skipSelectedOrderButton?.addEventListener("click", () => {
  void skipSelectedDatabaseOrder();
});
reopenSelectedOrderButton?.addEventListener("click", () => {
  void reopenSelectedDatabaseOrder();
});
skipCheckedOrdersButton?.addEventListener("click", () => {
  void skipCheckedDatabaseOrders();
});
reopenCheckedOrdersButton?.addEventListener("click", () => {
  void reopenCheckedDatabaseOrders();
});
selectVisibleOrdersInput?.addEventListener("change", () => {
  const visibleOrderIds = getVisibleDatabaseOrders().map((order) => order.id);
  if (selectVisibleOrdersInput.checked) {
    visibleOrderIds.forEach((orderId) => checkedDatabaseOrderIds.add(orderId));
  } else {
    visibleOrderIds.forEach((orderId) => checkedDatabaseOrderIds.delete(orderId));
  }
  renderDatabaseOrdersWorkspace();
});
showColorCountsButton?.addEventListener("click", openBatchColorCountsDialog);
exportCompletedButton.addEventListener("click", exportAllOrders);
copyCompletedButton.addEventListener("click", copyAllOrders);
sendToLightBurnButton.addEventListener("click", sendBatchToLightBurn);
saveAsNewPresetButton?.addEventListener("click", () => {
  void saveActiveOrderAsNewPreset();
});
overwritePresetButton?.addEventListener("click", () => {
  void overwriteSelectedPresetFromActiveOrder();
});
assignPresetToListingButton?.addEventListener("click", () => {
  void assignSelectedPresetToActiveListing();
});
insertFixedDesignButton?.addEventListener("click", openInsertFixedDesignDialog);
insertFixedDesignSearchInput?.addEventListener("input", () => {
  insertFixedDesignSearchTerm = insertFixedDesignSearchInput.value;
  renderInsertFixedDesignPicker();
});
insertFixedDesignConfirmButton?.addEventListener("click", insertSelectedFixedDesignIntoActiveOrder);
cancelInsertFixedDesignButton?.addEventListener("click", closeInsertFixedDesignDialog);
closeInsertFixedDesignDialogButton?.addEventListener("click", closeInsertFixedDesignDialog);
insertFixedDesignDialog?.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeInsertFixedDesignDialog();
});
insertFixedDesignDialog?.addEventListener("click", (event) => {
  if (event.target === insertFixedDesignDialog) {
    closeInsertFixedDesignDialog();
  }
});
[addOrderButton, importClipboardButton, clearBatchButton, showColorCountsButton]
  .filter(Boolean)
  .forEach((button) => {
    button.addEventListener("click", () => {
      batchToolsMenu?.removeAttribute("open");
    });
  });
[pasteOrdersButton, addCheckedOrdersToBatchButton, skipCheckedOrdersButton, reopenCheckedOrdersButton]
  .filter(Boolean)
  .forEach((button) => {
    button.addEventListener("click", () => {
      ordersToolsMenu?.removeAttribute("open");
    });
  });
[addSelectedOrderToBatchButton, skipSelectedOrderButton, reopenSelectedOrderButton]
  .filter(Boolean)
  .forEach((button) => {
    button.addEventListener("click", () => {
      selectedOrderActionsMenu?.removeAttribute("open");
    });
  });
[saveFixedDesignButton, loadFixedDesignVersionButton, downloadFixedDesignButton, deleteFixedDesignButton]
  .filter(Boolean)
  .forEach((button) => {
    button.addEventListener("click", () => {
      fixedDesignActionsMenu?.removeAttribute("open");
    });
  });
[]
  .filter(Boolean)
  .forEach((button) => {
    button.addEventListener("click", () => {
      editorToolsMenu?.removeAttribute("open");
    });
  });
[copyLayoutControlsButton, pasteLayoutControlsButton, insertFixedDesignButton, saveAsNewPresetButton, overwritePresetButton, assignPresetToListingButton, reloadPresetButton]
  .filter(Boolean)
  .forEach((button) => {
    button.addEventListener("click", () => {
      presetToolsMenu?.removeAttribute("open");
    });
  });
registerOutsideDismissableDetailsMenu(batchToolsMenu);
registerOutsideDismissableDetailsMenu(ordersToolsMenu);
registerOutsideDismissableDetailsMenu(selectedOrderActionsMenu);
registerOutsideDismissableDetailsMenu(fixedDesignActionsMenu);
registerOutsideDismissableDetailsMenu(presetToolsMenu);
registerDatabaseOrderItemMenuDismissal(databaseOrdersWorkspace);
closeColorCountsButton?.addEventListener("click", closeBatchColorCountsDialog);
colorCountsDialog?.addEventListener("click", (event) => {
  if (event.target === colorCountsDialog) {
    closeBatchColorCountsDialog();
  }
});
closePasteSummaryButton?.addEventListener("click", closePasteSummaryDialog);
pasteSummaryDoneButton?.addEventListener("click", closePasteSummaryDialog);
pasteFallbackImportButton?.addEventListener("click", () => {
  void importManualPasteFallback();
});
pasteSummaryDialog?.addEventListener("cancel", (event) => { if (pasteSummaryDialog.querySelector(".batch-summary-card")?.dataset.operationState === "progress") event.preventDefault(); });
pasteSummaryDialog?.addEventListener("click", (event) => {
  if (event.target === pasteSummaryDialog) {
    closePasteSummaryDialog();
  }
});
confirmationDialogCancelButton?.addEventListener("click", () => {
  finishConfirmationDialog(false);
});
confirmationDialogCloseButton?.addEventListener("click", () => {
  finishConfirmationDialog(false);
});
confirmationDialogConfirmButton?.addEventListener("click", () => {
  finishConfirmationDialog(true);
});
confirmationDialogElement?.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target.closest("[data-a11y-dialog-hide]") : null;
  if (!target) {
    return;
  }

  finishConfirmationDialog(false);
});
confirmationDialogElement?.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") {
    return;
  }

  event.preventDefault();
  finishConfirmationDialog(false);
});
keepProductionBatchSaveFailureOpenButton?.addEventListener("click", closeProductionBatchSaveFailureDialog);
reloadProductionBatchAfterSaveFailureButton?.addEventListener("click", reloadProductionBatchFromToast);
productionBatchSaveFailureDialog?.addEventListener("cancel", (event) => {
  event.preventDefault();
});
savePresetAsForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const presetName = savePresetAsNameInput?.value.trim() || "";
  if (!presetName) {
    setSavePresetAsStatus("Preset name is required.");
    savePresetAsNameInput?.focus();
    return;
  }

  finishSavePresetAsDialog(presetName);
});
savePresetAsCancelButton?.addEventListener("click", () => {
  finishSavePresetAsDialog(null);
});
savePresetAsCloseButton?.addEventListener("click", () => {
  finishSavePresetAsDialog(null);
});
savePresetAsDialog?.addEventListener("cancel", (event) => {
  event.preventDefault();
  finishSavePresetAsDialog(null);
});
savePresetAsDialog?.addEventListener("click", (event) => {
  if (event.target === savePresetAsDialog) {
    finishSavePresetAsDialog(null);
  }
});
closePresetAssignmentDialogButton?.addEventListener("click", closePresetAssignmentDialog);
presetAssignmentDialog?.addEventListener("click", (event) => {
  if (event.target === presetAssignmentDialog) {
    closePresetAssignmentDialog();
  }
});
document.addEventListener("pointerdown", (event) => {
  if (!batchToolsMenu?.hasAttribute("open")) {
    if (!editorToolsMenu?.hasAttribute("open")) {
      return;
    }
  }

  if (event.target instanceof Node && batchToolsMenu?.hasAttribute("open") && batchToolsMenu.contains(event.target)) {
    return;
  }

  if (event.target instanceof Node && editorToolsMenu?.hasAttribute("open") && editorToolsMenu.contains(event.target)) {
    return;
  }

  batchToolsMenu?.removeAttribute("open");
  editorToolsMenu?.removeAttribute("open");
});
orderSearchInput.addEventListener("input", renderOrderList);
selectVisibleBatchItems.addEventListener("change", () => {
  for (const order of getVisibleBatchOrders()) {
    if (selectVisibleBatchItems.checked) checkedBatchItemIds.add(order.id);
    else checkedBatchItemIds.delete(order.id);
  }
  renderBatchSelection();
});
for (const { operation, button } of selectedBatchActionButtons) {
  button.addEventListener("click", () => { void actOnSelectedBatchItems(operation); });
}
captureButton.addEventListener("click", () => {
  captureActiveOrder();
});
cancelDesignButton?.addEventListener("click", cancelActiveOrderChanges);
completeNextButton.addEventListener("click", () => {
  captureActiveOrder({ advanceToNext: true });
});
downloadButton.addEventListener("click", downloadSvg);
copyButton.addEventListener("click", copyCurrentSvg);
copyLayoutControlsButton.addEventListener("click", copyActiveLayoutControls);
saveAsFixedDesignButton.addEventListener("click", openFixedDesignCaptureDialog);
document.querySelector("#saveFixedDesignForm").addEventListener("submit", saveCapturedFixedDesign);
["#closeSaveFixedDesignButton", "#cancelSaveFixedDesignButton"].forEach(selector => {
  document.querySelector(selector).addEventListener("click", closeFixedDesignCaptureDialog);
});
saveFixedDesignDialog.addEventListener("cancel", event => {
  if (fixedDesignCaptureBusy) event.preventDefault();
});
saveFixedDesignDialog.addEventListener("close", () => {
  if (fixedDesignCapturePreviewUrl) URL.revokeObjectURL(fixedDesignCapturePreviewUrl);
  fixedDesignCapturePreviewUrl = null;
  saveFixedDesignPreview.querySelector("img").removeAttribute("src");
  fixedDesignCapture = null;
  fixedDesignCaptureFocus?.focus();
});
pasteLayoutControlsButton.addEventListener("click", pasteLayoutControlsIntoActiveOrder);
workflowAlertActionButton?.addEventListener("click", () => {
  if (typeof workflowAlertActionHandler === "function") {
    workflowAlertActionHandler();
  }
});
productionBatchSignInForm?.addEventListener("submit", (event) => {
  void handleProductionBatchSignInSubmit(event);
});
productionBatchSetPasswordForm?.addEventListener("submit", (event) => {
  void handleProductionBatchSetPasswordSubmit(event);
});
previewPanel.addEventListener("mousedown", startPreviewMiddlePan);
previewPanel.addEventListener("pointerdown", handlePreviewPointerDown);
previewPanel.addEventListener("pointermove", handlePreviewPointerMove);
previewPanel.addEventListener("pointerup", endPreviewPointerGesture);
previewPanel.addEventListener("pointercancel", endPreviewPointerGesture);
previewPanel.addEventListener("lostpointercapture", endPreviewPointerGesture);
previewPanel.addEventListener("auxclick", (event) => {
  if (event.button === 1) {
    event.preventDefault();
  }
});
previewPanel.addEventListener("wheel", (event) => {
  event.preventDefault();
  const rect = previewPanel.getBoundingClientRect();
  const anchor = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
  const direction = event.deltaY < 0 ? 1.12 : 1 / 1.12;
  previewZoomIsManual = true;
  updateZoom(zoom * direction, anchor);
}, { passive: false });
new ResizeObserver(() => {
  if (!previewZoomIsManual) {
    updateAutomaticZoom();
  }
}).observe(previewPanel);
window.addEventListener("mousemove", updatePreviewMiddlePan);
window.addEventListener("mouseup", (event) => {
  if (event.button === 1) {
    endPreviewMiddlePan();
  }
});
window.addEventListener("blur", endPreviewMiddlePan);
window.addEventListener("popstate", () => {
  void applyCurrentAppRoute();
});
window.addEventListener("pagehide", () => {
  flushPersistBatchState({ keepalive: true });
});

startOperationDialog({ title: "Loading Workspace", description: "Loading fonts, presets, orders, and the active production batch.", progressLabel: "Preparing your production workspace...", modal: false });
initializeEtsyImportUi();
initializeAmazonImportUi();
consumeEtsyOAuthReturnStatus();
setActiveWorkspace(activeWorkspace, { updateRoute: false });
setNavCollapsed(navCollapsed);
renderProductionBatchLogoutButton();
productionBatchAccessToken = await bootstrapProductionBatchAccess();
if (productionBatchAccessToken) {
  await loadPresetRegistry(undefined, { runRequest: runProductionBatchRequestWithSessionRefresh });
}
renderPresetOptions();
renderBoundingSizePresetOptions(boundingSizePresetInput);
renderBoundingSizePresetOptions(presetBoundingSizePresetInput);
renderSizePresetList();
renderSizePresetEditorPreview();
renderPresetEditorDraft();
updateBackingOutput();
await refreshWorkspaceFonts(productionBatchAccessToken);
const startupTasks = [
  productionBatchAccessToken
    ? restoreInitialBatchState(productionBatchAccessToken)
    : Promise.resolve({ source: null, count: 0 }),
];
if (initialAppRoute.workspace === "fixedDesigns") {
  startupTasks.push(refreshWorkspaceFixedDesigns(productionBatchAccessToken));
}
const [restoredBatch] = await Promise.all(startupTasks);
if (productionBatchAccessToken && !fixedDesignsLoaded && restoredOrdersIncludeFixedSvgs()) {
  await refreshWorkspaceFixedDesigns(productionBatchAccessToken);
}
if (appRouteWriteCount === 0) {
  await applyCurrentAppRoute({
    replaceRoute: window.location.pathname === "/",
    route: initialAppRoute,
  });
} else if (activeWorkspace === "dashboard" && productionBatchAccessToken) {
  void dashboardWorkspaceController?.open();
}
completeOperationDialog({ title: "Workspace Ready", description: "The production workspace finished loading.", metrics: [{ label: "Batch designs", value: orders.length }, { label: "Orders loaded", value: databaseOrders.length }] });
const workspaceReadyDialogVersion = operationDialogVersion;
setTimeout(() => {
  if (operationDialogVersion === workspaceReadyDialogVersion) closePasteSummaryDialog();
}, 1200);
if ((!restoredBatch.source || restoredBatch.count === 0) && workflowAlert.dataset.state !== "error") {
  updateWorkflowAlert("", "pending");
}
const defaultPresetId = getDefaultPresetId();
const defaultPresetBaseSettings = getPresetBaseSettings(defaultPresetId);

renderLineControls(normalizeSettings({
  text: "",
  presetId: defaultPresetId,
  backingMm: defaultPresetBaseSettings.backingMm,
  weldExportedDesign: defaultPresetBaseSettings.weldExportedDesign,
  lines: [],
}));
updateGlobalHorizontalScaleControl(normalizeSettings({
  text: "",
  presetId: defaultPresetId,
  backingMm: defaultPresetBaseSettings.backingMm,
  weldExportedDesign: defaultPresetBaseSettings.weldExportedDesign,
  lines: [],
}));
updateGlobalVerticalScaleControl(normalizeSettings({
  text: "",
  presetId: defaultPresetId,
  backingMm: defaultPresetBaseSettings.backingMm,
  weldExportedDesign: defaultPresetBaseSettings.weldExportedDesign,
  lines: [],
}));
if (activeOrderItemId) {
  const activeOrder = getActiveOrder();
  if (activeOrder) {
    applySettings(activeOrder.settings);
  }
}
renderPreviewGuideOnly();
render();
renderOrderList();
hideInitialBatchLoading();
