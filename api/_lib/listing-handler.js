import { databaseErrorLogArgs } from "./database-error-log.js";
import { resolveProductionBatchAuth } from "./production-batch-auth.js";
import { cleanCopyPrompt, createListingStore, draftQuantity, listingError, parseEtsyListingSource } from "./listing-store.js";
import { getListingCapabilities, generateListingCopy, prepareListingImage, withoutCopyFindings, ListingProviderError } from "./listing-providers.js";
import { createListingImportService } from "./listing-import-service.js";
import { getEtsyConnectionCredentials } from "./etsy-connection-store.js";
import { createEtsyClient } from "./etsy-client.js";
import { createListingAmazonSandboxService } from "./listing-amazon-sandbox.js";
import { createListingAmazonProductionService } from "./listing-amazon-production.js";
import { hasAmazonProductionConfig } from "./amazon-production-client.js";
import { createListingCatalogService } from "./listing-catalog-service.js";
import { createAmazonAlertService } from "./amazon-alerts.js";
import { createAmazonListingChangeService, withoutChangeFailure } from "./amazon-listing-changes.js";
import { createEtsyListingChangeService } from "./etsy-listing-changes.js";
import { hasAmazonSandboxConfig } from "./amazon-sandbox-client.js";
import { colorsOf, photoDeletionProblem } from "../../src/amazon-colors.js";
import { isAttributeName } from "../../src/amazon-product-details.js";

function readBody(req) {
  let payload = req.body ?? {};
  if (typeof payload === "string") {
    try { payload = JSON.parse(payload); } catch { throw listingError(400, "Invalid request body."); }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw listingError(400, "Invalid request body.");
  return payload;
}

function safeError(res, error) {
  if (error instanceof ListingProviderError || (error?.statusCode && error?.expose)) return res.status(error.statusCode || 502).json({ error: error.message });
  console.error("Listings API error", error?.name || "Error", ...databaseErrorLogArgs(error));
  return res.status(500).json({ error: "Unable to manage listing drafts." });
}

export function createListingsHandler({
  resolveAuth = resolveProductionBatchAuth,
  store = createListingStore(),
  getCapabilities = getListingCapabilities,
  generateCopy = generateListingCopy,
  prepareImage = prepareListingImage,
  importer = createListingImportService({ getConnection: getEtsyConnectionCredentials, createClient: createEtsyClient }),
  sandboxService = null,
  productionService = null,
  catalogService = null,
  alertService = null,
  changeService = null,
  etsyChangeService = null,
} = {}) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (!["GET", "POST", "PATCH"].includes(req.method)) {
        res.setHeader("Allow", "GET, POST, PATCH");
        return res.status(405).json({ error: "Method not allowed." });
      }
      const { workspaceId, userId } = await resolveAuth(req);
      const catalog = () => catalogService || createListingCatalogService();
      const alerts = () => alertService || createAmazonAlertService();
      const changes = () => changeService || createAmazonListingChangeService();
      const etsyChanges = () => etsyChangeService || createEtsyListingChangeService();
      if (req.method === "GET" && req.query?.view === "etsyConfirmers") return res.status(200).json(await etsyChanges().listConfirmers({ workspaceId, userId }));
      if (req.method === "GET" && typeof req.query?.etsyListing === "string") return res.status(200).json({ listing: await etsyChanges().getListing({ workspaceId, userId, listingId: req.query.etsyListing }) });
      if (req.method === "GET" && req.query?.view === "amazonConfirmers") return res.status(200).json(await changes().listConfirmers({ workspaceId, userId }));
      if (req.method === "GET" && req.query?.view === "alerts") return res.status(200).json(await alerts().listAlerts({ workspaceId }));
      if (req.method === "GET" && req.query?.view === "customization") return res.status(200).json(await alerts().getCustomization({ workspaceId, draftId: req.query.draftId }));
      if (req.method === "GET" && req.query?.view === "catalog") return res.status(200).json(await catalog().describe({ workspaceId }));
      if (req.method === "GET" && req.query?.view === "details") return res.status(200).json(await catalog().readDetails({ workspaceId, file: req.query.file }));
      if (req.method === "GET" && typeof req.query?.amazonSku === "string") return res.status(200).json({ listing: await catalog().getAmazonListing({ workspaceId, userId, sku: req.query.amazonSku }) });
      const sandboxEnabled = sandboxService ? sandboxService.configured() : hasAmazonSandboxConfig(process.env);
      const sandbox = sandboxEnabled ? (sandboxService || createListingAmazonSandboxService()) : null;
      const productionEnabled = productionService ? productionService.configured() : hasAmazonProductionConfig(process.env);
      const production = productionEnabled ? (productionService || createListingAmazonProductionService()) : null;
      const capabilities = { ...getCapabilities(process.env), amazon: false, amazonSandbox: sandboxEnabled, amazonProduction: productionEnabled };
      if (production && req.method === "GET") capabilities.amazonConfirm = await withoutChangeFailure(() => changes().canConfirm({ workspaceId, userId }), false);
      const withSandbox = async (draft) => {
        if (!draft) return draft;
        return { ...draft, ...(sandbox ? { amazonSandbox: await sandbox.describe({workspaceId,draft}) } : {}), ...(production ? { amazonProduction: await production.describe({workspaceId,draft}) } : {}) };
      };
      // The draft must be on Amazon before it can have a price and stock there.
      // `priceCents`, `quantity`, and the customization tick are the color's own when the draft has colors.
      const requireSubmitted = async (id, requestedSku = null) => {
        if (!production) throw listingError(409, "Amazon production credentials are not configured.");
        const draft = await store.getDraft({ workspaceId, id });
        if (!draft) throw listingError(404, "Listing draft not found.");
        if (colorsOf(draft)) {
          const color = colorsOf(draft).items.find((item) => item.sku && item.sku === requestedSku);
          const isSent = color && (await production.sentEntries({ workspaceId, draft })).some((entry) => entry.role === "color" && entry.sku === color.sku);
          if (!isSent) throw listingError(409, "This variation has not been sent to Amazon yet. Create it first.");
          return { draft, sku: color.sku, checkSku: color.sku, priceCents: color.priceCents ?? draft.basePriceCents, quantity: color.quantity ?? draftQuantity(draft.amazonProductionDetails), customizationCheck: draft.colorChecks?.[color.sku] || null };
        }
        const sku = await production.submittedSku({ workspaceId, draft });
        if (!sku) throw listingError(409, "This draft has not been sent to Amazon yet. Create the listing first.");
        return { draft, sku, checkSku: null, priceCents: draft.basePriceCents, quantity: draftQuantity(draft.amazonProductionDetails), customizationCheck: draft.customizationCheck || null };
      };
      if (req.method === "GET" && req.query?.view === "amazonOffer") {
        const { sku, quantity, customizationCheck } = await requireSubmitted(req.query.draftId, req.query.sku);
        return res.status(200).json({ offer: await changes().getOffer({ workspaceId, userId, sku, quantity }), customizationCheck });
      }
      if (req.method === "GET" && ["amazonProductTypes", "amazonProductFields"].includes(req.query?.view)) {
        if (!production) throw listingError(409, "Amazon production credentials are not configured.");
        if (req.query.view === "amazonProductTypes") return res.status(200).json({ types: await production.suggestProductTypes({ title: req.query.title }) });
        const draft = await store.getDraft({ workspaceId, id: req.query.draftId });
        if (!draft) throw listingError(404, "Listing draft not found.");
        const include = typeof req.query.fields === "string" ? req.query.fields.split(",").filter(isAttributeName).slice(0, 100) : [];
        return res.status(200).json({ requirements: await production.describeProductType({ workspaceId, draft, productType: req.query.productType, include }) });
      }
      if (req.method === "GET") {
        if (req.query?.setting === "copyPrompt") return res.status(200).json({ prompt: await store.getCopyPrompt({ workspaceId }) });
        const id = typeof req.query?.id === "string" ? req.query.id.trim() : "";
        if (!id) return res.status(200).json({ drafts: await Promise.all((await store.listDrafts({ workspaceId })).map(withSandbox)), capabilities });
        const draft = await store.getDraft({ workspaceId, id });
        if (!draft) throw listingError(404, "Listing draft not found.");
        return res.status(200).json({ draft: await withSandbox(draft), capabilities });
      }
      const payload = readBody(req);
      if (req.method === "PATCH") {
        return res.status(200).json({ draft: await withSandbox(await store.updateDraft({ workspaceId, id: payload.id, revision: payload.revision, changes: payload.changes, ...(production ? { isTypeLocked: async (draft) => Boolean(await production.submittedSku({ workspaceId, draft })), sentEntries: (draft) => production.sentEntries({ workspaceId, draft }) } : {}) })) });
      }
      if (payload.action === "import") {
        const result = await store.runOperation({ workspaceId, sourceKey: parseEtsyListingSource(payload.source), type: "import", run: async () => {
          const imported = await importer.importOwnedListing({ workspaceId, source: payload.source, signal: req.signal });
          return store.importDraft({ workspaceId, ...imported });
        } });
        return res.status(result.existing ? 200 : 201).json({ ...result, draft: await withSandbox(result.draft) });
      }
      if (payload.action === "readEtsyOptions") {
        const draft = await store.getDraft({ workspaceId, id: payload.id });
        if (!draft) throw listingError(404, "Listing draft not found.");
        return res.status(200).json({ options: await importer.readOptions({ workspaceId, etsyListingId: draft.etsyListingId, signal: req.signal }) });
      }
      if (payload.action === "refreshCatalog") return res.status(200).json(await catalog().refresh({ workspaceId }));
      if (payload.action === "saveMatch") {
        const { amazonSku, choice, etsyListingId } = payload;
        return res.status(200).json(await catalog().saveMatch({ workspaceId, userId, amazonSku, choice, etsyListingId }));
      }
      if (payload.action === "prepareAmazonChange") return res.status(200).json(await changes().prepare({ workspaceId, userId, sku: payload.amazonSku, fields: payload.fields }));
      if (payload.action === "saveCustomizationCheck") {
        const { draft, checkSku } = await requireSubmitted(payload.id, payload.sku);
        return res.status(200).json({ customizationCheck: await store.setCustomizationCheck({ workspaceId, id: draft.id, userId, checked: payload.checked, sku: checkSku }) });
      }
      if (payload.action === "confirmAmazonChange") {
        const change = { workspaceId, userId, id: payload.id, revision: payload.revision, confirmed: payload.confirmAmazonChange, customizationReady: payload.customizationReady };
        if (!payload.draftId) return res.status(200).json(await changes().confirm(change));
        // Offer for sale and the draft's checklist share one customization tick, so nobody is asked twice.
        await changes().requireConfirmer({ workspaceId, userId });
        const { draft, sku, checkSku, customizationCheck: saved } = await requireSubmitted(payload.draftId, payload.sku);
        const customizationCheck = saved || (payload.customizationReady === true ? await store.setCustomizationCheck({ workspaceId, id: draft.id, userId, checked: true, sku: checkSku }) : null);
        return res.status(200).json({ ...await changes().confirm({ ...change, customizationReady: false, checkedSku: customizationCheck ? sku : null }), customizationCheck });
      }
      if (payload.action === "discardAmazonChange") return res.status(200).json(await changes().discard({ workspaceId, id: payload.id }));
      if (payload.action === "setAmazonConfirmer") return res.status(200).json(await changes().setConfirmer({ workspaceId, userId, memberId: payload.memberId, allowed: payload.allowed }));
      if (payload.action === "prepareEtsyChange") return res.status(200).json(await etsyChanges().prepare({ workspaceId, userId, listingId: payload.etsyListingId, fields: payload.fields }));
      if (payload.action === "startEtsyPhoto") return res.status(200).json(await etsyChanges().startPhoto({ workspaceId, listingId: payload.etsyListingId, type: payload.type, size: payload.size }));
      if (payload.action === "confirmEtsyChange") return res.status(200).json(await etsyChanges().confirm({ workspaceId, userId, id: payload.id, revision: payload.revision, confirmed: payload.confirmEtsyChange }));
      if (payload.action === "discardEtsyChange") return res.status(200).json(await etsyChanges().discard({ workspaceId, id: payload.id }));
      if (payload.action === "setEtsyConfirmer") return res.status(200).json(await etsyChanges().setConfirmer({ workspaceId, userId, memberId: payload.memberId, allowed: payload.allowed }));
      if (payload.action === "dismissAlerts") return res.status(200).json(await alerts().dismiss({ workspaceId, userId, keys: payload.keys }));
      if (payload.action === "saveCustomization") {
        const { draftId, amazonSku, customizationType } = payload;
        return res.status(200).json(await alerts().saveCustomization({ workspaceId, userId, draftId, amazonSku, customizationType }));
      }
      if (payload.action === "saveCopyPrompt") {
        return res.status(200).json({ prompt: await store.saveCopyPrompt({ workspaceId, prompt: cleanCopyPrompt(payload.prompt) }) });
      }
      if (payload.action === "submitAmazon") throw listingError(409, "Amazon submission is not available yet.");
      // Everything that writes to Amazon needs the same permission. Checks and previews do not.
      if (["submitAmazonProduction", "sendAmazonImages"].includes(payload.action)) await changes().requireConfirmer({ workspaceId, userId });
      const productionAction = { validateAmazonProduction: "validate", submitAmazonProduction: "submit", reconcileAmazonProduction: "reconcile" }[payload.action];
      if (productionAction) {
        if (!production) throw listingError(409, "Amazon production credentials are not configured.");
        const draft = await store.getDraft({ workspaceId, id: payload.id });
        if (!draft) throw listingError(404, "Listing draft not found.");
        if (Number(payload.revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again.");
        await production.run({ workspaceId, draft, action: productionAction, confirmed: payload.confirmProduction === true, sku: typeof payload.sku === "string" ? payload.sku : null });
        return res.status(200).json({ draft: await withSandbox(await store.getDraft({workspaceId,id:draft.id})) });
      }
      if (payload.action === "prepareAmazonOffer") {
        const { draft, sku, priceCents, quantity, customizationCheck } = await requireSubmitted(payload.id, payload.sku);
        if (Number(payload.revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again.");
        return res.status(200).json({ offer: await changes().prepareOffer({ workspaceId, userId, sku, priceCents, quantity }), customizationCheck });
      }
      const imageAction = { previewAmazonImages: "validate_images", sendAmazonImages: "submit_images" }[payload.action];
      if (imageAction) {
        if (!production) throw listingError(409, "Amazon production credentials are not configured.");
        const draft = await store.getDraft({ workspaceId, id: payload.id });
        if (!draft) throw listingError(404, "Listing draft not found.");
        if (Number(payload.revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again.");
        const { imagePreview } = await production.runImages({ workspaceId, draft, action: imageAction, confirmed: payload.confirmImages === true, sku: typeof payload.sku === "string" ? payload.sku : null });
        return res.status(200).json({ draft: await withSandbox(await store.getDraft({ workspaceId, id: draft.id })), imagePreview });
      }
      if (payload.action === "deleteDraft") {
        if (payload.confirmDelete !== true) throw listingError(400, "Confirm deleting this draft.");
        const draft = await store.getDraft({ workspaceId, id: payload.id });
        if (!draft) throw listingError(404, "Listing draft not found.");
        if (Number(payload.revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again.");
        await store.deleteDraft({ workspaceId, id: draft.id, revision: draft.revision });
        await production?.deleteStagedPhotos({ workspaceId, draftId: draft.id });
        return res.status(200).json({ deleted: true });
      }
      if (["checkPhotoRemoval", "sendPhotoRemoval", "deleteImage", "restoreImage"].includes(payload.action)) {
        const { action, imageId, sku = null } = payload;
        if (typeof imageId !== "string" || !/^[0-9a-f-]{36}$/i.test(imageId)) throw listingError(400, "imageId is required.");
        const draft = await store.getDraft({ workspaceId, id: payload.id });
        if (!draft) throw listingError(404, "Listing draft not found.");
        if (Number(payload.revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again.");
        const context = { workspaceId, draftId: draft.id, revision: draft.revision, imageId };
        if (action === "restoreImage") return res.status(200).json({ draft: await withSandbox(await store.restoreAsset(context)) });
        const problem = photoDeletionProblem(draft, imageId);
        if (problem) throw listingError(409, problem);
        if (action === "deleteImage") {
          if (payload.confirmDelete !== true) throw listingError(400, "Confirm deleting this photo.");
          if (production) await production.photoRemoval.assertOffAmazon({ workspaceId, draft, imageId });
          return res.status(200).json({ draft: await withSandbox(await store.deleteAsset({ ...context, isOffAmazon: Boolean(production) })) });
        }
        // Without a SKU this only says which Amazon listings have to be checked.
        if (action === "checkPhotoRemoval" && sku === null) return res.status(200).json({ listings: production ? await production.photoRemoval.describe({ workspaceId, draft, imageId }) : [] });
        if (!production) throw listingError(409, "Amazon production credentials are not configured.");
        const isSending = action === "sendPhotoRemoval";
        if (isSending) await changes().requireConfirmer({ workspaceId, userId });
        return res.status(200).json({ removal: await production.photoRemoval.run({ workspaceId, draft, imageId, sku, readPhotos: store.readAssetFiles, isSending, confirmed: payload.confirmRemoval === true }) });
      }
      const sandboxAction = { validateAmazonSandbox: "validate", submitAmazonSandbox: "submit", reconcileAmazonSandbox: "reconcile" }[payload.action];
      if (sandboxAction) {
        if (!sandbox) throw listingError(409, "Amazon sandbox credentials are not configured.");
        const draft = await store.getDraft({ workspaceId, id: payload.id });
        if (!draft) throw listingError(404, "Listing draft not found.");
        if (Number(payload.revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again.");
        await sandbox.run({ workspaceId, draft, action: sandboxAction });
        return res.status(200).json({ draft: await withSandbox(await store.getDraft({ workspaceId, id: draft.id })) });
      }
      if (!["generateCopy", "prepareImage", "uploadImage"].includes(payload.action)) throw listingError(400, "Unsupported listing action.");
      const draft = await store.getDraft({ workspaceId, id: payload.id });
      if (!draft) throw listingError(404, "Listing draft not found.");
      if (Number(payload.revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again.");
      const context = { workspaceId, draftId: draft.id, revision: draft.revision };
      if (payload.action === "uploadImage") {
        return res.status(200).json({ draft: await withSandbox(await store.uploadAsset({ ...context, file: payload.file })) });
      }
      if (payload.action === "generateCopy") {
        if (!capabilities.copyGeneration) throw listingError(409, "Copy generation is not configured.");
        const saved = await store.runOperation({ ...context, type: "copy_generation", run: async () => {
          const prompt = await store.getCopyPrompt({ workspaceId });
          const images = await store.getCopyImages({ workspaceId, draftId: draft.id });
          const generated = await generateCopy({ draft, prompt, images, env: process.env, fetchImpl: fetch });
          return store.updateDraft({ workspaceId, id: draft.id, revision: draft.revision,
            changes: { title: generated.title, description: generated.description, bullets: generated.bullets },
            internalWarnings: [...new Set([...withoutCopyFindings(draft.warnings), ...(generated.warnings || [])])],
          });
        } });
        return res.status(200).json({ draft: await withSandbox(saved) });
      }
      if (!capabilities.imagePreparation) throw listingError(409, "Image preparation is not configured.");
      if (typeof payload.imageId !== "string" || !payload.imageId.trim()) throw listingError(400, "imageId is required.");
      const saved = await store.runOperation({ ...context, type: "image_preparation", run: () => store.prepareAsset({
        ...context, imageId: payload.imageId.trim(),
        prepare: ({ bytes, mimeType }) => prepareImage({ bytes, mimeType, env: process.env, fetchImpl: fetch }),
      }) });
      return res.status(200).json({ draft: await withSandbox(saved) });
    } catch (error) { return safeError(res, error); }
  };
}

export default async function listingHandler(req, res) {
  try { return await createListingsHandler()(req, res); }
  catch (error) { res.setHeader("Cache-Control", "no-store"); return safeError(res, error); }
}
