import crypto from "node:crypto";
import { createSupabaseAdminClient } from "./supabase-admin.js";
import { LISTING_ASSET_BUCKET, deleteFolderFiles, listingAssetFolder, listingAssetPath, readBase64Raster, validateRasterBytes } from "./listing-assets.js";
import { DEFAULT_LISTING_COPY_PROMPT } from "./listing-copy-prompt.js";
import { MAX_COLORS, hasNewTitles } from "../../src/amazon-colors.js";
import { BADGE_HOLDER, NUMBER_KEYS, TEXT_KEYS, isAttributeName, isBlank, isProductType, productTypeOf } from "../../src/amazon-product-details.js";

const COPY_FIELDS = new Set(["title", "description", "bullets", "basePriceCents"]);
const EDITABLE_FIELDS = new Set(["title", "description", "bullets", "basePriceCents", "copyApproved", "images", "amazonProductionDetails"]);
const ETSY_HOSTS = new Set(["etsy.com", "www.etsy.com"]);
const COPY_OPERATION_LEASE_MS = 170_000;

export function listingError(statusCode, message) { return Object.assign(new Error(message), { statusCode, expose: true }); }
export function cleanCopyPrompt(value) {
  if (typeof value !== "string") throw listingError(400, "copy prompt must be text.");
  const prompt = value.trim();
  if (!prompt || prompt.length > 20_000) throw listingError(400, "copy prompt is invalid.");
  return prompt;
}
export function parseEtsyListingSource(source) {
  const text = String(source || "").trim();
  if (/^\d+$/.test(text)) return text;
  let url; try { url = new URL(text); } catch { throw listingError(400, "Enter an Etsy listing URL or ID."); }
  if (url.protocol !== "https:" || !ETSY_HOSTS.has(url.hostname.toLowerCase())) throw listingError(400, "Enter an Etsy listing URL or ID.");
  const match = url.pathname.match(/^\/listing\/(\d+)(?:\/|$)/i);
  if (!match) throw listingError(400, "Enter an Etsy listing URL or ID.");
  return match[1];
}
function cleanText(value, field, { max = 10000, allowEmpty = true } = {}) {
  if (typeof value !== "string") throw listingError(400, `${field} must be text.`);
  const text = value.trim(); if ((!allowEmpty && !text) || text.length > max) throw listingError(400, `${field} is invalid.`); return text;
}
const DEFAULT_QUANTITY = 500;
/** The quantity to offer for sale. Drafts saved before this setting existed have none, so they get the default. */
export function draftQuantity(details) {
  const quantity = details?.quantity ?? DEFAULT_QUANTITY;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99_999) throw listingError(400, "Enter the quantity as a whole number from 1 to 99,999.");
  return quantity;
}
const MAX_ANSWERED_ATTRIBUTES = 100;
/** Answers to the fields Amazon requires for one product type: attribute, then the part of it, then the text. */
function normalizeAttributeAnswers(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > MAX_ANSWERED_ATTRIBUTES) throw listingError(400, "The Amazon fields are invalid.");
  const attributes = {};
  for (const [attribute, answers] of Object.entries(value)) {
    if (!isAttributeName(attribute) || !answers || typeof answers !== "object" || Array.isArray(answers) || Object.keys(answers).length > 12) throw listingError(400, "The Amazon fields are invalid.");
    const filled = Object.entries(answers).map(([path, answer]) => {
      if (!/^[a-z0-9_]+(\.[a-z0-9_]+){0,8}$/.test(path)) throw listingError(400, "The Amazon fields are invalid.");
      return [path, cleanText(answer, attribute.replaceAll("_", " "), { max: 2000 })];
    }).filter(([, answer]) => answer);
    if (filled.length) attributes[attribute] = Object.fromEntries(filled);
  }
  return attributes;
}
/** Colors can be saved unfinished. What is missing is checked before anything goes to Amazon. */
function normalizeColors(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.items) || value.items.length > MAX_COLORS) throw listingError(400, `Use at most ${MAX_COLORS} variations.`);
  const sku = (entry) => cleanText(entry, "SKU", { max: 40 });
  return {
    parentSku: sku(value.parentSku),
    items: value.items.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw listingError(400, "The variations are invalid.");
      const { priceCents = null, quantity = null, imageId = null } = item;
      const name = cleanText(item.name, "variation name", { max: 100 });
      const title = cleanText(item.title ?? "", "variation title", { max: 200 });
      if (priceCents !== null && (!Number.isInteger(priceCents) || priceCents < 1 || priceCents > 1_000_000)) throw listingError(400, `Enter a valid price for ${name || "each variation"}.`);
      if (quantity !== null) draftQuantity({ quantity });
      if (imageId !== null && typeof imageId !== "string") throw listingError(400, "The variation photo is invalid.");
      return { name, sku: sku(item.sku), imageId, priceCents, quantity, ...(title ? { title } : {}) };
    }),
  };
}
/** Badge reels need every fact. Other types can be saved unfinished, because each type needs different ones. */
export function normalizeAmazonProductionDetails(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw listingError(400, "amazonProductionDetails is invalid.");
  const allowed = new Set([...NUMBER_KEYS, ...TEXT_KEYS]);
  const { quantity: _quantity, productType = BADGE_HOLDER, attributes = {}, colors = null, ...facts } = value;
  if (!isProductType(productType)) throw listingError(400, "The Amazon product type is invalid.");
  const allowEmpty = productType !== BADGE_HOLDER;
  if (Object.keys(facts).length !== allowed.size || Object.keys(facts).some((key) => !allowed.has(key))) throw listingError(400, "amazonProductionDetails is invalid.");
  const details = {};
  for (const key of NUMBER_KEYS) {
    if (allowEmpty && isBlank(value[key])) { details[key] = null; continue; }
    if (!Number.isFinite(value[key]) || value[key] <= 0) throw listingError(400, `${key} is invalid.`);
    details[key] = value[key];
  }
  for (const key of TEXT_KEYS) details[key] = cleanText(value[key], key, { max: 200, allowEmpty });
  details.quantity = draftQuantity(value);
  if (productType !== BADGE_HOLDER) details.productType = productType;
  const answers = normalizeAttributeAnswers(attributes);
  if (Object.keys(answers).length) details.attributes = answers;
  if (colors) details.colors = normalizeColors(colors);
  return details;
}
export function normalizeListingChanges(changes, ownedImages = []) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw listingError(400, "changes must be an object.");
  const output = {}; const ids = new Set(ownedImages.map((image) => String(image.id)));
  for (const [key, value] of Object.entries(changes)) {
    if (!EDITABLE_FIELDS.has(key)) throw listingError(400, `Unsupported draft field: ${key}.`);
    if (key === "title") output.title = cleanText(value, "title", { max: 200 });
    if (key === "description") output.description = cleanText(value, "description");
    if (key === "bullets") { if (!Array.isArray(value) || value.length !== 5) throw listingError(400, "bullets must contain exactly five items."); output.bullets = value.map((item) => cleanText(item, "bullet", { max: 1000 })); }
    if (key === "basePriceCents") { if (!Number.isInteger(value) || value < 1 || value > 1000000) throw listingError(400, "basePriceCents is invalid."); output.basePriceCents = value; }
    if (key === "copyApproved") { if (typeof value !== "boolean") throw listingError(400, "copyApproved must be true or false."); output.copyApproved = value; }
    if (key === "amazonProductionDetails") output.amazonProductionDetails = normalizeAmazonProductionDetails(value);
    if (key === "images") {
      if (!Array.isArray(value)) throw listingError(400, "images must be an array.");
      output.images = value.map((image) => {
        if (!image || typeof image !== "object" || !ids.has(String(image.id))) throw listingError(400, "Each image must already belong to this draft.");
        const next = { id: String(image.id) }; for (const key of ["selected", "main", "approved"]) { if (key in image) { if (typeof image[key] !== "boolean") throw listingError(400, `image ${key} must be true or false.`); next[key] = image[key]; } } return next;
      });
    }
  }
  return output;
}
/** What Amazon already has can't be renamed, retitled, or dropped here, or the app would lose track of it. */
function assertSentColorsKept(next, sent, current) {
  if (!sent.length) return;
  if (sent.some((entry) => !entry.role)) throw listingError(409, "This listing was already sent to Amazon by itself, so it can't get variations.");
  const itemOf = (colors, sku) => colors?.items.find((color) => color.sku === sku);
  const nameOf = (colors, sku) => itemOf(colors, sku)?.name;
  for (const { role, sku } of sent) {
    if (role === "parent" ? next?.parentSku !== sku : nameOf(next, sku) === undefined || nameOf(next, sku) !== nameOf(current, sku)) throw listingError(409, `SKU ${sku} was already sent to Amazon, so it can't be renamed or removed here.`);
    if (role !== "parent" && (itemOf(next, sku).title || "") !== (itemOf(current, sku)?.title || "")) throw listingError(409, `SKU ${sku} was already sent to Amazon, so its title can't change here. Use Edit listing on the live listing.`);
  }
}
export function applyListingChanges(draft, changes) {
  const next = { ...draft, ...changes };
  if (Object.keys(changes).some((key) => COPY_FIELDS.has(key))) next.copyApproved = false;
  if (changes.amazonProductionDetails && hasNewTitles(draft.amazonProductionDetails?.colors, changes.amazonProductionDetails.colors)) next.copyApproved = false;
  if (changes.images) {
    const byId = new Map(changes.images.map((image) => [image.id, image]));
    next.images = (draft.images || []).map((image) => ({ ...image, ...(byId.get(image.id) || {}) }));
    // The whole list also sets the order. A partial one changes only the photos it names.
    if (byId.size === next.images.length) { const order = [...byId.keys()]; next.images.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)); }
    if (next.images.filter((image) => image.main).length > 1) throw listingError(400, "Choose only one main image.");
    for (const image of next.images) { const before = (draft.images || []).find((candidate) => candidate.id === image.id); if (before && (before.selected !== image.selected || before.main !== image.main)) image.approved = false; }
  }
  return next;
}
const assetToImage = (asset) => ({ id: asset.id, url: asset.delivery_url || null, sourceUrl: asset.source_url || null, kind: asset.kind, alt: asset.alt || "", selected: asset.selected, main: asset.main, approved: asset.approved });
const idsOf = (images) => images.map((image) => image.id);
/** Photos in the order someone chose. Photos added since then go last, in their usual order. */
const inPhotoOrder = (images, order) => { const placeOf = ({ id }) => (order.includes(id) ? order.indexOf(id) : order.length); return images.sort((a, b) => placeOf(a) - placeOf(b)); };
// The chosen order is kept with the Amazon details, so `source_rank` keeps Etsy's order for the copy and the Etsy photos.
// `images` are the photos for Amazon. `etsyPhotos` also has the Etsy photos someone removed from them.
function rowToDraft(row, assets = []) { if (!row) return null; const { customizationCheck = null, colorChecks = {}, photoOrder = [], ...productionDetails } = row.amazon_production_details || {}; return { customizationCheck, colorChecks, photoOrder, id: row.id, revision: Number(row.revision), etsyListingId: row.etsy_listing_id, sourceUrl: row.source_url, sourceTitle: row.source_title, sourceDescription: row.source_description, title: row.title, description: row.description, bullets: row.bullets_json || ["", "", "", "", ""], basePriceCents: row.base_price_cents, facts: row.facts_json || {}, amazonProductionDetails: productionDetails, warnings: row.warnings_json || [], images: inPhotoOrder(assets.filter((asset) => !asset.removed_at).map(assetToImage), photoOrder), etsyPhotos: assets.filter((asset) => asset.kind === "original").map((asset) => ({ id: asset.id, url: asset.delivery_url || null, removed: Boolean(asset.removed_at) })), copyApproved: row.copy_approved, createdAt: row.created_at, updatedAt: row.updated_at }; }
async function loadAssets(supabase, draftId) { const { data, error } = await supabase.from("listing_assets").select("*").eq("draft_id", draftId).order("source_rank", { ascending: true }); if (error) throw error; return Promise.all((data || []).map(async (asset) => { const { data: signed, error: signedError } = await supabase.storage.from(asset.storage_bucket).createSignedUrl(asset.storage_path, 3600); if (signedError) throw signedError; return { ...asset, delivery_url: signed?.signedUrl || null }; })); }
export function createListingStore({ supabase = createSupabaseAdminClient(), now = () => new Date().toISOString(), randomUUID = crypto.randomUUID } = {}) {
  async function cleanupUnreferenced(paths) {
    if (!paths.length) return;
    const { data, error } = await supabase.from("listing_assets").select("storage_path").in("storage_path", paths);
    // A timed-out RPC may have committed. Retain objects when commit status is unknown.
    if (error) return;
    const referenced = new Set((data || []).map((asset) => asset.storage_path));
    const orphaned = paths.filter((path) => !referenced.has(path));
    if (orphaned.length) await supabase.storage.from(LISTING_ASSET_BUCKET).remove(orphaned);
  }
  async function getDraft({ workspaceId, id }) { const { data, error } = await supabase.from("listing_drafts").select("*").eq("workspace_id", workspaceId).eq("id", id).maybeSingle(); if (error) throw error; return data ? rowToDraft(data, await loadAssets(supabase, data.id)) : null; }
  return {
    async getCopyImages({ workspaceId, draftId }) {
      const { data, error } = await supabase.from("listing_assets").select("*").eq("workspace_id", workspaceId).eq("draft_id", draftId).eq("kind", "original").order("source_rank", { ascending: true }).limit(10);
      if (error) throw error;
      const images = [];
      let totalBytes = 0;
      for (const asset of data || []) {
        const { data: downloaded, error: downloadError } = await supabase.storage.from(asset.storage_bucket).download(asset.storage_path);
        if (downloadError || !downloaded) throw listingError(502, "Unable to load an imported Etsy photo. Try generating copy again.");
        if (downloaded.size > 10 * 1024 * 1024) throw listingError(400, "An imported Etsy photo is too large for copy generation.");
        const image = validateRasterBytes({ bytes: Buffer.from(await downloaded.arrayBuffer()), mimeType: asset.mime_type });
        totalBytes += image.bytes.length;
        if (totalBytes > 24 * 1024 * 1024) throw listingError(400, "Imported Etsy photos exceed the copy generation size limit.");
        images.push({ bytes: image.bytes, mimeType: image.mimeType });
      }
      return images;
    },
    async getCopyPrompt({ workspaceId }) {
      const { data, error } = await supabase.from("workspace_listing_copy_prompts").select("prompt").eq("workspace_id", workspaceId).maybeSingle();
      if (error) throw error;
      return data?.prompt || DEFAULT_LISTING_COPY_PROMPT;
    },
    async saveCopyPrompt({ workspaceId, prompt }) {
      const { data, error } = await supabase.from("workspace_listing_copy_prompts")
        .upsert({ workspace_id: workspaceId, prompt: cleanCopyPrompt(prompt), updated_at: now() }, { onConflict: "workspace_id" }).select("prompt").single();
      if (error) throw error;
      return data.prompt;
    },
    async listDrafts({ workspaceId }) { const { data, error } = await supabase.from("listing_drafts").select("*").eq("workspace_id", workspaceId).order("updated_at", { ascending: false }); if (error) throw error; return Promise.all((data || []).map(async (row) => rowToDraft(row, await loadAssets(supabase, row.id)))); },
    getDraft,
    async runOperation({ workspaceId, draftId = null, revision = 0, sourceKey = null, type, run }) {
      if (type === "import" ? !sourceKey : !draftId) throw listingError(400, "Invalid listing operation.");
      const cutoff = new Date(Date.now() - (type === "image_preparation" ? 300000 : type === "copy_generation" ? COPY_OPERATION_LEASE_MS : 120000)).toISOString();
      let expiry = supabase.from("listing_operations").update({ status: "failed", safe_error_code: "expired", completed_at: now() })
        .eq("workspace_id", workspaceId).eq("operation_type", type).eq("status", "running").lt("created_at", cutoff);
      expiry = type === "import" ? expiry.eq("source_key", sourceKey) : expiry.eq("draft_id", draftId).eq("expected_revision", revision);
      const { error: expiryError } = await expiry;
      if (expiryError) throw expiryError;
      const operationId = randomUUID();
      const { error: claimError } = await supabase.from("listing_operations").insert({ id: operationId, workspace_id: workspaceId, draft_id: draftId, source_key: sourceKey, expected_revision: revision, operation_type: type, status: "running" });
      if (claimError) {
        if (claimError.code === "23505") throw listingError(409, "That listing operation is already running.");
        throw claimError;
      }
      try {
        const result = await run();
        const { error } = await supabase.from("listing_operations").update({ status: "completed", completed_at: now(), ...(type === "import" && result?.draft?.id ? { draft_id: result.draft.id } : {}) }).eq("id", operationId).eq("workspace_id", workspaceId);
        if (error) throw error;
        return result;
      } catch (error) {
        await supabase.from("listing_operations").update({ status: "failed", safe_error_code: error?.statusCode === 409 ? "conflict" : "failed", completed_at: now() }).eq("id", operationId).eq("workspace_id", workspaceId);
        throw error;
      }
    },
    async importDraft({ workspaceId, etsyShopId, etsyListingId, source }) {
      const listingId = String(etsyListingId);
      const { data: existing, error: lookupError } = await supabase.from("listing_drafts").select("*").eq("workspace_id", workspaceId).eq("etsy_shop_id", String(etsyShopId)).eq("etsy_listing_id", listingId).eq("target_marketplace", "amazon").maybeSingle();
      if (lookupError) throw lookupError;
      if (existing) return { draft: rowToDraft(existing, await loadAssets(supabase, existing.id)), existing: true };
      const draftId = randomUUID();
      const uploaded = [];
      const assets = [];
      const row = { id: draftId, workspaceId, etsyShopId: String(etsyShopId), etsyListingId: listingId, sourceUrl: source.sourceUrl || null, sourceTitle: source.title, sourceDescription: source.description, title: source.title, description: source.description, bullets: ["", "", "", "", ""], basePriceCents: 1999, facts: source.facts || {}, warnings: source.warnings || [] };
      let committed = false;
      const cleanup = () => cleanupUnreferenced(uploaded);
      try {
        for (const [index, original] of (source.images || []).entries()) {
          const image = validateRasterBytes({ bytes: original.bytes, mimeType: original.mimeType });
          const id = randomUUID();
          const storagePath = listingAssetPath({ workspaceId, draftId, extension: image.extension, id });
          const { error } = await supabase.storage.from(LISTING_ASSET_BUCKET).upload(storagePath, image.bytes, { contentType: image.mimeType, cacheControl: "31536000", upsert: false });
          if (error) throw error;
          uploaded.push(storagePath);
          assets.push({ id, kind: "original", sourceUrl: original.sourceUrl, storageBucket: LISTING_ASSET_BUCKET, storagePath, mimeType: image.mimeType, byteSize: image.bytes.length, width: image.width, height: image.height, sourceRank: original.sourceRank ?? index, alt: original.alt || "", main: Boolean(original.main) });
        }
        const { data, error } = await supabase.rpc("import_listing_draft_atomic", { p_draft: row, p_assets: assets });
        if (error) throw error;
        const result = data?.[0];
        if (!result?.draft_id) throw new Error("Missing imported draft");
        committed = !result.existing;
        if (result.existing) await cleanup();
        return { draft: await getDraft({ workspaceId, id: result.draft_id }), existing: result.existing };
      } catch (error) {
        // Never remove originals once the database committed their references.
        if (!committed) await cleanup();
        throw error;
      }
    },
    async updateDraft({ workspaceId, id, revision, changes, internalWarnings = null, isTypeLocked = async () => false, sentEntries = async () => [] }) { const current = await getDraft({ workspaceId, id }); if (!current) throw listingError(404, "Listing draft not found."); if (Number(revision) !== current.revision) throw listingError(409, "This draft changed. Reload it and try again."); const normalized = normalizeListingChanges(changes, current.images); if (normalized.amazonProductionDetails && productTypeOf(normalized.amazonProductionDetails) !== productTypeOf(current.amazonProductionDetails) && await isTypeLocked(current)) throw listingError(409, "This listing was already sent to Amazon, so its product type can't change here."); if (normalized.amazonProductionDetails && JSON.stringify(normalized.amazonProductionDetails.colors) !== JSON.stringify(current.amazonProductionDetails.colors)) assertSentColorsKept(normalized.amazonProductionDetails.colors, await sentEntries(current), current.amazonProductionDetails.colors); const next = applyListingChanges(current, normalized); const photoOrder = idsOf(next.images).join() === idsOf(current.images).join() ? current.photoOrder : idsOf(next.images); const { data: applied, error } = await supabase.rpc("update_listing_draft_atomic_v2", { p_workspace_id: workspaceId, p_draft_id: id, p_revision: current.revision, p_title: next.title, p_description: next.description, p_bullets: next.bullets, p_base_price_cents: next.basePriceCents, p_copy_approved: next.copyApproved, p_amazon_production_details: { ...next.amazonProductionDetails, ...(current.customizationCheck ? { customizationCheck: current.customizationCheck } : {}), ...(Object.keys(current.colorChecks).length ? { colorChecks: current.colorChecks } : {}), ...(photoOrder.length ? { photoOrder } : {}) }, p_images: normalized.images ? next.images.map(({ id: imageId, selected, main, approved }) => ({ id: imageId, selected, main, approved })) : null, p_warnings: internalWarnings }); if (error) throw error; if (!applied) throw listingError(409, "This draft changed. Reload it and try again."); return getDraft({ workspaceId, id }); },
    // The "Customization done in Seller Central" tick. It is kept with the Amazon details but is not part of
    // the listing, so it leaves the revision alone and a passed validation stays valid.
    async setCustomizationCheck({ workspaceId, id, userId, checked, sku = null }) {
      if (typeof checked !== "boolean") throw listingError(400, "Tick or clear the customization box.");
      const read = await supabase.from("listing_drafts").select("amazon_production_details, revision").eq("workspace_id", workspaceId).eq("id", id).maybeSingle();
      if (read.error) throw read.error;
      if (!read.data) throw listingError(404, "Listing draft not found.");
      // Each color has its own customization in Seller Central, so each has its own tick.
      const { customizationCheck: single = null, colorChecks = {}, ...details } = read.data.amazon_production_details || {};
      const saved = sku ? colorChecks[sku] || null : single;
      if (Boolean(saved) === checked) return saved;
      const withChecks = (check) => {
        const colors = Object.fromEntries(Object.entries({ ...colorChecks, ...(sku ? { [sku]: check } : {}) }).filter(([, entry]) => entry));
        const one = sku ? single : check;
        return { ...(one ? { customizationCheck: one } : {}), ...(Object.keys(colors).length ? { colorChecks: colors } : {}) };
      };
      let customizationCheck = null;
      if (checked) {
        const { data } = await supabase.auth.admin.getUserById(userId);
        customizationCheck = { userId, by: data?.user?.email || "", at: now() };
      }
      const { data, error } = await supabase.from("listing_drafts").update({ amazon_production_details: { ...details, ...withChecks(customizationCheck) } })
        .eq("workspace_id", workspaceId).eq("id", id).eq("revision", read.data.revision).select("id").maybeSingle();
      // The database locks a draft while a request to Amazon is running.
      if (error?.code === "P0001") throw listingError(409, "A request to Amazon is still running for this draft. Wait a moment, then try again.");
      if (error) throw error;
      if (!data) throw listingError(409, "This draft changed. Reload it and try again.");
      return customizationCheck;
    },
    async prepareAsset({ workspaceId, draftId, revision, imageId, prepare }) { const draft = await getDraft({ workspaceId, id: draftId }); if (!draft) throw listingError(404, "Listing draft not found."); if (Number(revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again."); const { data: source, error: sourceError } = await supabase.from("listing_assets").select("*").eq("workspace_id", workspaceId).eq("draft_id", draftId).eq("id", imageId).maybeSingle(); if (sourceError) throw sourceError; if (!source) throw listingError(404, "Listing image not found."); const { data: downloaded, error: downloadError } = await supabase.storage.from(source.storage_bucket).download(source.storage_path); if (downloadError) throw downloadError; const prepared = await prepare({ bytes: Buffer.from(await downloaded.arrayBuffer()), mimeType: source.mime_type }); const image = validateRasterBytes({ bytes: prepared.bytes, mimeType: prepared.mimeType }); const id = randomUUID(), storagePath = listingAssetPath({ workspaceId, draftId, extension: image.extension, id }); const { error: uploadError } = await supabase.storage.from(LISTING_ASSET_BUCKET).upload(storagePath, image.bytes, { contentType: image.mimeType, cacheControl: "31536000", upsert: false }); if (uploadError) throw uploadError; const { data: added, error: assetError } = await supabase.rpc("add_listing_asset_atomic", { p_workspace_id: workspaceId, p_draft_id: draftId, p_revision: revision, p_asset: { id, kind: "prepared", sourceUrl: "", storageBucket: LISTING_ASSET_BUCKET, storagePath, mimeType: image.mimeType, byteSize: image.bytes.length, width: image.width, height: image.height, sourceRank: source.source_rank, alt: source.alt || "", selected: false, main: false } }); if (assetError || !added) { await cleanupUnreferenced([storagePath]); if (assetError) throw assetError; throw listingError(409, "This draft changed. Reload it and try again."); } return getDraft({ workspaceId, id: draftId }); },
    /** Every photo file of a draft, each turned into what `read` returns, a few at a time because they are large. */
    async readAssetFiles({ workspaceId, draftId, read }) {
      const { data, error } = await supabase.from("listing_assets").select("*").eq("workspace_id", workspaceId).eq("draft_id", draftId).order("source_rank", { ascending: true });
      if (error) throw error;
      const results = [];
      for (let start = 0; start < data.length; start += 4) {
        results.push(...await Promise.all(data.slice(start, start + 4).map(async (asset) => {
          const { data: file, error: fileError } = await supabase.storage.from(asset.storage_bucket).download(asset.storage_path);
          if (fileError || !file) throw listingError(502, "Unable to read a photo of this draft. Nothing was changed. Try again.");
          return read({ id: asset.id, createdAt: asset.created_at, bytes: Buffer.from(await file.arrayBuffer()) });
        })));
      }
      return results;
    },
    /** Deletes an uploaded or prepared photo for good, or takes an Etsy photo out of the photos for Amazon. */
    async deleteAsset({ workspaceId, draftId, revision, imageId, isOffAmazon }) {
      const { data, error } = await supabase.rpc("delete_listing_asset_atomic", { p_workspace_id: workspaceId, p_draft_id: draftId, p_revision: revision, p_asset_id: imageId, p_off_amazon: isOffAmazon });
      if (error?.code === "P0001") throw listingError(409, error.message);
      if (error) throw error;
      if (!data) throw listingError(409, "This draft changed. Reload it and try again.");
      if (data.kind !== "original") {
        // The photo is gone from the draft either way; a file left behind is not shown anywhere.
        const { error: fileError } = await supabase.storage.from(data.storageBucket).remove([data.storagePath]);
        if (fileError) console.error("Listing photo file was not deleted", fileError.name || "Error");
      }
      return getDraft({ workspaceId, id: draftId });
    },
    /** Deletes a draft that was never sent to Amazon, for good. The database refuses when it was sent, or may have been. */
    async deleteDraft({ workspaceId, id, revision }) {
      const { data: deleted, error } = await supabase.rpc("delete_listing_draft_atomic", { p_workspace_id: workspaceId, p_draft_id: id, p_revision: revision });
      if (error?.code === "P0001") throw listingError(409, error.message);
      if (error) throw error;
      if (!deleted) throw listingError(409, "This draft changed. Reload it and try again.");
      await deleteFolderFiles(supabase.storage.from(LISTING_ASSET_BUCKET), listingAssetFolder({ workspaceId, draftId: id }));
    },
    async restoreAsset({ workspaceId, draftId, revision, imageId }) {
      const { data, error } = await supabase.rpc("restore_listing_asset_atomic", { p_workspace_id: workspaceId, p_draft_id: draftId, p_revision: revision, p_asset_id: imageId });
      if (error?.code === "P0001") throw listingError(409, error.message);
      if (error) throw error;
      if (!data) throw listingError(409, "This draft changed. Reload it and try again.");
      return getDraft({ workspaceId, id: draftId });
    },
    async uploadAsset({ workspaceId, draftId, revision, file }) { const draft = await getDraft({ workspaceId, id: draftId }); if (!draft) throw listingError(404, "Listing draft not found."); if (Number(revision) !== draft.revision) throw listingError(409, "This draft changed. Reload it and try again."); const image = readBase64Raster(file); const id = randomUUID(); const storagePath = listingAssetPath({ workspaceId, draftId, extension: image.extension, id }); const { error: uploadError } = await supabase.storage.from(LISTING_ASSET_BUCKET).upload(storagePath, image.bytes, { contentType: image.mimeType, cacheControl: "31536000", upsert: false }); if (uploadError) throw uploadError; const { data: added, error: assetError } = await supabase.rpc("add_listing_asset_atomic", { p_workspace_id: workspaceId, p_draft_id: draftId, p_revision: revision, p_asset: { id, kind: "uploaded", sourceUrl: "", storageBucket: LISTING_ASSET_BUCKET, storagePath, mimeType: image.mimeType, byteSize: image.bytes.length, width: image.width, height: image.height, sourceRank: draft.images.length, alt: "", selected: true, main: !draft.images.some((item) => item.main) } }); if (assetError || !added) { await cleanupUnreferenced([storagePath]); if (assetError) throw assetError; throw listingError(409, "This draft changed. Reload it and try again."); } return getDraft({ workspaceId, id: draftId }); },
  };
}
export const listingStore = createListingStore;
