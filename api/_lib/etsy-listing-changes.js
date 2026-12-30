// Changes to live Etsy listings. Any member prepares a change; only a confirmer sends it.
// Every step reads the listing again, so what is confirmed is what Etsy has at that moment.
import { createEtsyClient } from "./etsy-client.js";
import { getEtsyConnectionCredentials, markEtsyConnectionReconnectRequired } from "./etsy-connection-store.js";
import { createEtsyListingChangeStore } from "./etsy-listing-change-store.js";
import { buildChanges, isApplied, readEditableFields, rebaseChanges, toListingUpdate } from "./etsy-listing-fields.js";
import { createEtsyPhotoFiles, etsyPhotoFolder } from "./etsy-photo-files.js";
import { PHOTOS, hasPhotos, photoWarnings, sendPhotos } from "./etsy-listing-photos.js";
import { OPTIONS, applyOptions, hasOptions, optionWarnings, sameLinks, toPhotoLinks } from "./etsy-listing-options.js";
import { hasPrices, isPriceField, readPriceFields, toInventoryUpdate, unexpectedDifferences, variationCount } from "./etsy-listing-prices.js";
import { refreshEtsyAuthorization } from "./etsy-oauth.js";
import { normalizeEtsyListing } from "./listing-catalog.js";
import { settleSentChanges } from "./listing-change-store.js";
import { listingError } from "./listing-store.js";
import { withoutChangeFailure } from "./amazon-listing-changes.js";

const SENDING_TIMEOUT_MS = 5 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EDIT_SCOPE = "listings_w";
const CONFIRM_DENIED = "Your sign-in can prepare Etsy changes but not send them. Ask someone who can confirm Etsy changes to review this one.";
export const EDIT_RECONNECT = "Etsy has not given this app permission to edit listings yet. Reconnect Etsy once and approve it there.";
const OPTIONS_ON_DRAFTS_ONLY = "Changing options here works only on draft listings while it is being tested. Change this listing's options on Etsy for now.";
const READ_ERRORS = {
  reauthorize: [409, "Etsy needs to be reconnected."],
  rate_limited: [503, "Etsy is limiting requests. Wait a minute and try again."],
};
const WRITE_ERRORS = {
  reauthorize: "Etsy did not allow this change. Reconnect Etsy, approve editing listings, and try again.",
  rate_limited: "Etsy is limiting requests, so nothing was changed. Wait a minute and try again.",
};

export function createEtsyListingChangeService({
  store = createEtsyListingChangeStore(),
  getConnection = getEtsyConnectionCredentials,
  refreshAccess = refreshEtsyAuthorization,
  markReconnect = markEtsyConnectionReconnectRequired,
  createClient = createEtsyClient,
  photoFiles = null,
  clock = () => new Date(),
  // Until option changes have been tested on a real draft, listings that customers can see are left alone.
  optionsOnDraftsOnly = true,
} = {}) {
  const optionsLocked = (listing) => optionsOnDraftsOnly && listing.state !== "draft";
  const files = () => (photoFiles ||= createEtsyPhotoFiles());
  async function connect({ workspaceId }) {
    const connection = await getConnection({ workspaceId });
    if (!connection || connection.status !== "connected" || !connection.etsyShopId || !connection.accessToken) throw listingError(409, "Etsy needs to be reconnected.");
    let token = connection.accessToken;
    if (Date.parse(connection.accessTokenExpiresAt) <= clock().getTime() + 300_000) {
      try { token = (await refreshAccess({ workspaceId, refreshToken: connection.refreshToken, now: clock() })).accessToken; } catch { throw listingError(502, "Etsy did not renew this app's access. Try again in a few minutes. If this keeps happening, reconnect Etsy."); }
    }
    return { client: createClient({ getAccessToken: async () => token }), shopId: String(connection.etsyShopId), canEdit: Boolean(connection.scopes?.includes(EDIT_SCOPE)) };
  }
  async function readLive({ workspaceId, client, shopId, listingId }) {
    if (typeof listingId !== "string" || !/^\d{1,20}$/.test(listingId)) throw listingError(400, "Choose an Etsy listing.");
    let listing;
    try { listing = await client.getListing({ listingId }); } catch (error) {
      if (error?.code === "reauthorize") await markReconnect({ workspaceId });
      console.error("Etsy listing unavailable", error?.code || error?.name || "Error", error?.detail || "");
      if (/^HTTP 404/.test(error?.detail || "")) throw listingError(404, "Etsy has no listing with that number.");
      throw listingError(...(READ_ERRORS[error?.code] || [502, "Etsy did not respond. Try again in a few minutes."]));
    }
    if (String(listing.shop_id) !== shopId || String(listing.listing_id) !== listingId) throw listingError(403, "That Etsy listing does not belong to the connected shop.");
    return listing;
  }
  // The prices are read apart from the listing. Without them its text can still be changed.
  async function readInventory({ client, listingId }) {
    try { return await client.getInventoryRecord({ listingId }); } catch (error) {
      console.warn("Etsy listing prices unavailable", error?.code || error?.name || "Error", error?.detail || "");
      return null;
    }
  }
  // A choice with a new name also gets a new number from Etsy, so the links are made once the numbers are known.
  async function linkPhotos({ client, shopId, listingId, options }) {
    const [inventory, current] = await Promise.all([client.getInventoryRecord({ listingId }), client.getVariationImages({ shopId, listingId })]);
    const links = toPhotoLinks(options, inventory);
    if (!sameLinks(links, current)) await client.updateVariationImages({ shopId, listingId, links });
  }
  async function requireInventory({ client, listingId }) {
    const inventory = await readInventory({ client, listingId });
    if (!inventory) throw listingError(502, "Etsy did not share this listing's prices, so nothing was sent. Try again in a few minutes.");
    return inventory;
  }
  async function withPhotos({ client, listing }) {
    try { return { ...listing, images: await client.getListingImages({ listingId: String(listing.listing_id) }) }; } catch { throw listingError(502, "Etsy did not share this listing's photos, so nothing was sent. Try again in a few minutes."); }
  }
  async function withLinks({ client, shopId, listing }) {
    if (optionsLocked(listing)) throw listingError(409, OPTIONS_ON_DRAFTS_ONLY);
    try { return { ...listing, links: await client.getVariationImages({ shopId, listingId: String(listing.listing_id) }) }; } catch { throw listingError(502, "Etsy did not share which photo belongs to which choice, so nothing was sent. Try again in a few minutes."); }
  }
  async function requireConfirmer({ workspaceId, userId }) {
    if (!await store.isConfirmer({ workspaceId, userId })) throw listingError(403, CONFIRM_DENIED);
  }
  async function getChange({ workspaceId, id }) {
    const change = typeof id === "string" && UUID.test(id) ? await store.getChange({ workspaceId, id }) : null;
    if (!change) throw listingError(404, "That change was not found. Reload the listing.");
    return change;
  }

  /**
   * Marks sent changes as applied once the listing shows them. `listings` are listings as Etsy returned them, and
   * `client` reads the prices and photos of the ones that wait for one to show.
   */
  async function recordLive({ workspaceId, listings, client, inventories = new Map() }) {
    const known = new Map(listings.map((listing) => [String(listing.listing_id), listing]));
    for (const { listingId, changes } of await store.listByStatus({ workspaceId, statuses: ["accepted", "unknown", "sending"] })) {
      if (client && (hasPrices(changes) || hasOptions(changes)) && known.has(listingId) && !inventories.has(listingId)) inventories.set(listingId, await readInventory({ client, listingId }));
      if (client && hasPhotos(changes) && known.has(listingId)) known.set(listingId, { ...known.get(listingId), images: await client.getListingImages({ listingId }).catch(() => null) });
    }
    return settleSentChanges({
      store, key: "listingId", workspaceId, isApplied: (listing, entry) => isApplied(listing, entry, inventories.get(String(listing.listing_id))), issuesFor: (_listing, change) => change.issues,
      listings: known, sendingBefore: new Date(clock().getTime() - SENDING_TIMEOUT_MS).toISOString(),
    });
  }

  async function describe({ workspaceId, userId, listing, inventory, canEdit }) {
    const listingId = String(listing.listing_id);
    await recordLive({ workspaceId, listings: [listing], inventories: new Map([[listingId, inventory]]) });
    const [changes, canConfirm, members] = await Promise.all([store.listChanges({ workspaceId, listingId }), store.isConfirmer({ workspaceId, userId }), store.listMembers({ workspaceId })]);
    // New photos are private files until Etsy has them, so each needs a link to be shown.
    const showPhotos = async ({ inventory: _inventory, previous, ...rest }) => { const entry = previous ? { ...rest, isUndo: true } : rest; return (entry.kind === PHOTOS.kind ? { ...entry, after: await Promise.all(entry.after.map(async (photo) => (photo.upload ? { ...photo, url: await files().link(photo.upload) } : photo))) } : entry); };
    const shown = await Promise.all(changes.map(async (change) => ({ ...change, changes: await Promise.all(change.changes.map(showPhotos)) })));
    const emails = new Map(members.map((member) => [member.userId, member.email]));
    return {
      fields: readEditableFields(listing, inventory).filter((field) => field.id !== OPTIONS.id || (listing.links && listing.images && !optionsLocked(listing))),
      optionNote: optionsLocked(listing) ? OPTIONS_ON_DRAFTS_ONLY : listing.links && listing.images && inventory ? null : "Etsy did not share this listing's options, so they can't be changed here right now.", photoNote: listing.images ? null : "Etsy did not share this listing's photos, so they can't be changed here right now.", priceNote: readPriceFields(inventory).note, canConfirm, reconnect: canEdit ? null : EDIT_RECONNECT,
      changes: shown.map(({ createdBy, confirmedBy, ...change }) => ({ ...change, preparedBy: emails.get(createdBy) || null, confirmedBy: emails.get(confirmedBy) || null })),
    };
  }

  return {
    recordLive,
    async getListing({ workspaceId, userId = null, listingId }) {
      const { client, shopId, canEdit } = await connect({ workspaceId });
      const listing = await readLive({ workspaceId, client, shopId, listingId });
      const [images, inventory, links] = await Promise.all([
        // Photos are only shown here, so the page works without them.
        client.getListingImages({ listingId }).catch(() => null),
        readInventory({ client, listingId }),
        optionsLocked(listing) ? null : client.getVariationImages({ shopId, listingId }).catch(() => null),
      ]);
      const editing = await withoutChangeFailure(() => describe({ workspaceId, userId, listing: { ...listing, images, links }, inventory, canEdit }), null, "Etsy");
      const values = Object.fromEntries(readEditableFields({ ...listing, images: null }).map((field) => [field.id, field.value]));
      const { priceCents, quantity, skus, url } = normalizeEtsyListing(listing);
      return {
        listingId, url, ...values, state: listing.state || null, priceCents, quantity, skus, hasVariations: listing.has_variations === true,
        images: images && images.map((image) => image.url_fullxfull || image.url_570xN).filter((source) => typeof source === "string" && source.startsWith("https://")),
        checkedAt: clock().toISOString(), editing,
      };
    },
    /** How many changes wait for a Confirm, by listing ID. */
    async countWaiting({ workspaceId }) {
      const counts = new Map();
      for (const { listingId } of await store.listByStatus({ workspaceId, statuses: ["ready"] })) counts.set(listingId, (counts.get(listingId) || 0) + 1);
      return counts;
    },
    /** Saves a change for a confirmer. Etsy has nothing to check it with, so only the app's own rules apply. */
    async prepare({ workspaceId, userId = null, listingId, fields }) {
      const { client, shopId } = await connect({ workspaceId });
      let listing = await readLive({ workspaceId, client, shopId, listingId });
      const knownPhotos = new Map();
      const editsOptions = Object.hasOwn(fields || {}, OPTIONS.id);
      if (Object.hasOwn(fields || {}, PHOTOS.id) || editsOptions) {
        listing = await withPhotos({ client, listing });
        // Etsy keeps removed photos, so any photo in this listing's change log can be put back.
        for (const change of await store.listChanges({ workspaceId, listingId })) for (const entry of change.changes) if (entry.kind === PHOTOS.kind) for (const photo of [...entry.before, ...entry.after]) if (photo.id) knownPhotos.set(photo.id, photo);
      }
      if (editsOptions) listing = await withLinks({ client, shopId, listing });
      // Going back needs what the change kept, because removed choices are gone from Etsy.
      const undoId = editsOptions ? fields[OPTIONS.id]?.undo : null;
      const undo = undoId ? (await getChange({ workspaceId, id: undoId })) : null;
      if (undo && undo.listingId !== listingId) throw listingError(404, "That change was not found. Reload the listing.");
      const inventory = editsOptions || Object.keys(fields || {}).some(isPriceField) ? await requireInventory({ client, listingId }) : null;
      const changes = buildChanges(listing, fields, inventory, { knownPhotos, uploadFolder: etsyPhotoFolder({ workspaceId, listingId }), undo: undo?.changes.find((entry) => entry.kind === OPTIONS.kind) || null });
      if (!changes.length) throw listingError(422, "Etsy already has these values, so there is nothing to change.");
      const photos = changes.find((change) => change.kind === PHOTOS.kind);
      for (const photo of photos?.after || []) if (photo.upload) await files().read(photo.upload);
      const issues = photos ? photoWarnings(await client.getVariationImages({ shopId, listingId }).catch(() => []), photos.before, photos.after) : [];
      const options = changes.find((change) => change.kind === OPTIONS.kind);
      if (options) issues.push(...optionWarnings(options));
      const title = readEditableFields(listing).find((field) => field.id === "title").value;
      return { changeId: (await store.addChange({ workspaceId, userId, listingId, title, changes, issues })).id };
    },
    async confirm({ workspaceId, userId, id, revision, confirmed }) {
      if (confirmed !== true) throw listingError(400, "Confirm this change before it is sent to Etsy.");
      await requireConfirmer({ workspaceId, userId });
      const change = await getChange({ workspaceId, id });
      if (change.status !== "ready" || change.revision !== revision) throw listingError(409, "This change is no longer waiting, or it was updated. Reload the listing and review it again.");
      const { listingId } = change;
      const { client, shopId, canEdit } = await connect({ workspaceId });
      if (!canEdit) throw listingError(409, `${EDIT_RECONNECT} The change keeps waiting.`);
      let live = await readLive({ workspaceId, client, shopId, listingId });
      const options = change.changes.find((entry) => entry.kind === OPTIONS.kind);
      if (hasPhotos(change.changes) || options) live = await withPhotos({ client, listing: live });
      if (options) live = await withLinks({ client, shopId, listing: live });
      // Read last, so what is sent back with the new prices is as fresh as it can be.
      const inventory = hasPrices(change.changes) || options ? await requireInventory({ client, listingId }) : null;
      const rebased = rebaseChanges(live, change.changes, inventory);
      if (!rebased.changes.length) {
        await store.discardChange({ workspaceId, id, issues: [{ code: "ALREADY_SET", message: "Etsy already had these values, so nothing was sent." }] });
        throw listingError(409, "Etsy already has these values, so nothing was sent.");
      }
      if (rebased.moved) {
        await store.reviseChange({ workspaceId, id, revision, changes: rebased.changes });
        throw listingError(409, "This listing changed on Etsy after the change was prepared, so nothing was sent. The old values are updated. Review it again.");
      }
      if (!await store.claimChange({ workspaceId, id, revision, userId })) throw listingError(409, "This change was already sent, or another change to this listing is being sent. Reload the listing.");
      let status = "failed";
      let issues = [];
      // The parts Etsy has already taken, for when a later one fails.
      const taken = new Set();
      let changes = change.changes;
      try {
        const sent = options ? applyOptions(inventory, options.edit, options.previous) : inventory && toInventoryUpdate(inventory, change.changes);
        const values = toListingUpdate(change.changes);
        // Prices go first: when Etsy refuses them, nothing else has changed yet.
        if (sent) { await client.updateInventory({ listingId, inventory: sent, variations: Math.max(variationCount(inventory), variationCount(sent)) }); taken.add(options ? "options" : "prices"); }
        if (options) await linkPhotos({ client, shopId, listingId, options });
        const photos = changes.find((entry) => entry.kind === PHOTOS.kind);
        if (photos) {
          const after = await sendPhotos({ client, shopId, listingId, before: photos.before, after: photos.after, download: (path) => files().read(path), onProgress: () => taken.add("photos") });
          // From here on the new photos are known by the numbers Etsy gave them.
          changes = changes.map((entry) => (entry === photos ? { ...entry, after } : entry));
        }
        if (Object.keys(values).length) await client.updateListing({ shopId, listingId, values });
        // What counts is what the listing shows afterward, not what the answer to the update says.
        const [after, inventoryAfter, images, links] = await Promise.all([client.getListing({ listingId }).catch(() => null), sent ? readInventory({ client, listingId }) : null, photos || options ? client.getListingImages({ listingId }).catch(() => null) : null, options ? client.getVariationImages({ shopId, listingId }).catch(() => null) : null]);
        status = after && changes.every((entry) => isApplied({ ...after, images, links }, entry, inventoryAfter)) ? "applied" : "accepted";
        const differences = inventoryAfter ? unexpectedDifferences(sent, inventoryAfter, { ignorePrices: status !== "applied" }) : [];
        if (differences.length) {
          status = "incomplete";
          // The old values stay in the log, so they can be put back.
          issues = [{ code: "INVENTORY_CHANGED", message: `${options ? "Etsy has something other than what was sent" : "More than the price changed on Etsy"}. Check the listing's options there. ${differences.slice(0, 5).join("; ")}${differences.length > 5 ? `; and ${differences.length - 5} more` : ""}.`, before: toInventoryUpdate(inventory, []) }];
        }
      } catch (error) {
        console.error("Etsy listing update failed", error?.code || error?.name || "Error", error?.detail || "", error?.reason || "");
        status = error?.uncertain === false || error?.expose ? "failed" : "unknown";
        issues = [{ code: "REQUEST_FAILED", message: status === "unknown" ? "Etsy did not answer clearly. Check the listing before sending this again." : WRITE_ERRORS[error.code] || (error.reason ? `Etsy said: ${error.reason}` : "Etsy gave no reason.") }];
        if (error?.statusCode && error.expose) issues[0].message = error.message;
        if (taken.size) {
          status = status === "failed" ? "incomplete" : status;
          issues[0].message = `Only part of this change is on Etsy: ${[...taken].join(" and ")} were changed, at least partly. Check the listing. ${issues[0].message}`;
        }
      }
      await store.finishChange({ workspaceId, id, status, issues, ...(changes === change.changes ? {} : { changes }) });
      const uploads = change.changes.flatMap((entry) => (entry.kind === PHOTOS.kind ? entry.after.flatMap((photo) => photo.upload || []) : []));
      if (status === "applied" && uploads.length) await files().remove(uploads).catch((error) => console.warn("Etsy photo files not removed", error?.name || "Error"));
      return { changeId: id, status };
    },
    /** A one-time link for the browser to upload a new photo. It is sent to Etsy only with a confirmed change. */
    async startPhoto({ workspaceId, listingId, type, size }) {
      if (typeof listingId !== "string" || !/^\d{1,20}$/.test(listingId)) throw listingError(400, "Choose an Etsy listing.");
      return files().start({ workspaceId, listingId, type, size });
    },
    async discard({ workspaceId, id }) {
      await getChange({ workspaceId, id });
      if (!await store.discardChange({ workspaceId, id })) throw listingError(409, "This change is no longer waiting. Reload the listing.");
      return { changeId: id, status: "discarded" };
    },
    async listConfirmers({ workspaceId, userId }) {
      await requireConfirmer({ workspaceId, userId });
      return { members: (await store.listMembers({ workspaceId })).map((member) => ({ ...member, isYou: member.userId === userId })) };
    },
    async setConfirmer({ workspaceId, userId, memberId, allowed }) {
      await requireConfirmer({ workspaceId, userId });
      if (typeof allowed !== "boolean" || !(await store.listMembers({ workspaceId })).some((member) => member.userId === memberId)) throw listingError(400, "Choose someone who uses this app.");
      // Otherwise nobody might be left who can give the permission back.
      if (memberId === userId) throw listingError(400, "You can't remove your own permission.");
      await store.setConfirmer({ workspaceId, userId, memberId, allowed });
      return this.listConfirmers({ workspaceId, userId });
    },
  };
}
