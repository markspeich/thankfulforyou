import { createHash } from "node:crypto";
import { AMAZON_IMAGE_BUCKET } from "./listing-amazon-image-delivery.js";
import { amazonPhotoPositions, normalizeAmazonDetail } from "./listing-catalog.js";
import { comparePhoto, fetchAmazonPhoto, readPhotoPrint } from "./listing-photo-match.js";
import { listingError } from "./listing-store.js";
import { colorsOf, groupEntries, photoDeletionProblem } from "../../src/amazon-colors.js";

// Takes one photo of a draft off the Amazon listings that show it. Each listing is checked with Amazon first, which
// changes nothing, and sent only after someone confirmed. The draft keeps the photo until every listing is done.

// Amazon can take an hour or more to show photos it accepted.
const PROCESSING_MS = 6 * 60 * 60_000;
const CHECK_VALID_MS = 30 * 60_000;
const USE_PREVIEW = 'Nothing was changed. Use "Preview new photos" on this draft instead.';
const SENT = ["accepted", "unknown", "running"];

const attributeName = (position) => (position ? `other_product_image_locator_${position}` : "main_product_image_locator");
const removalOf = (attempt) => attempt.result?.removal || null;
const ageOf = (attempt) => Date.now() - Date.parse(attempt.createdAt);

/**
 * What Amazon accepted for one listing but may not show yet: position to photo ID, or to null for an emptied position.
 * `isUnknown` means a recent send did not record its photos.
 */
export function pendingPhotos(log, sku, imageId = null) {
  const pending = new Map(); let isUnknown = false;
  const recent = log.filter((attempt) => attempt.sku === sku && ["submit", "submit_images"].includes(attempt.action) && SENT.includes(attempt.status) && ageOf(attempt) < PROCESSING_MS)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const attempt of recent) {
    const removal = removalOf(attempt);
    if (!removal) {
      if (!attempt.result?.imageIds) isUnknown = true;
      (attempt.result?.imageIds || []).forEach((id, position) => pending.set(position, id));
    } else if (removal.plan && (attempt.status === "accepted" || removal.imageId !== imageId)) {
      if (removal.plan.mainId) pending.set(0, removal.plan.mainId);
      if (attempt.status === "accepted") for (const position of removal.plan.cleared) pending.set(position, null);
    }
  }
  return { pending, isUnknown };
}
/** The photos on Amazon, without the ones it already agreed to take off. */
export const shownPhotos = (item, pending) => amazonPhotoPositions(item).filter(({ position }) => pending.get(position) !== null);

export function createListingPhotoRemoval({ attempts, api, sellerId, imageDelivery, fetchPhoto = fetchAmazonPhoto }) {
  const readLog = ({ workspaceId, draft }) => attempts.list({ workspaceId, draftId: draft.id, sellerId: sellerId(), limit: 400 });

  /** The Amazon listings this draft created. A single listing has no name. */
  async function sentListings({ workspaceId, draft }) {
    const sent = new Set((await attempts.sent({ workspaceId, draftId: draft.id, sellerId: sellerId() })).map((entry) => entry.sku));
    if (!colorsOf(draft)) return [...sent].map((sku) => ({ sku, name: "", mainId: draft.images.find((image) => image.main)?.id || null }));
    const entries = groupEntries(draft).filter((entry) => sent.has(entry.sku)).map(({ sku, name, imageId }) => ({ sku, name, mainId: imageId }));
    return [...entries, ...[...sent].filter((sku) => !entries.some((entry) => entry.sku === sku)).map((sku) => ({ sku, name: sku, mainId: null }))];
  }

  // Sends of whole photo sets, newest first. Taking one photo off is not one of them.
  const photoSends = (log, sku) => log.filter((attempt) => attempt.sku === sku && ["submit", "submit_images"].includes(attempt.action) && SENT.includes(attempt.status) && !removalOf(attempt));

  // "removed", "absent", or "check": what the app already knows about the photo on one listing.
  function stateOf({ log, sku, draft, imageId }) {
    const [lastSend] = photoSends(log, sku);
    const own = log.filter((attempt) => attempt.sku === sku && removalOf(attempt)?.imageId === imageId && (!lastSend || attempt.createdAt > lastSend.createdAt));
    if (own.some((attempt) => attempt.action === "submit_images" && attempt.status === "accepted")) return "removed";
    const check = own.find((attempt) => attempt.action === "validate_images");
    return check?.status === "checked" && !removalOf(check).plan && check.revision === draft.revision && ageOf(check) < CHECK_VALID_MS ? "absent" : "check";
  }

  async function describe({ workspaceId, draft, imageId }) {
    const [log, listings] = await Promise.all([readLog({ workspaceId, draft }), sentListings({ workspaceId, draft })]);
    return listings.map(({ sku, name }) => ({ sku, name, state: stateOf({ log, sku, draft, imageId }) }));
  }

  async function matchPositions({ workspaceId, draft, sku, shown, files, sends }) {
    const isOurs = (url) => url.includes(`/${AMAZON_IMAGE_BUCKET}/`);
    const pictures = await Promise.all(shown.map(async ({ position, url }) => {
      let reason = "no usable link";
      try {
        const bytes = !url ? null : isOurs(url) ? await imageDelivery.read({ workspaceId, draft, url }) : await fetchPhoto(url);
        if (bytes) { reason = "unreadable file"; return await readPhotoPrint(bytes); }
        if (url) reason = "file not found";
      } catch (error) {
        if (reason !== "unreadable file") reason = error.message;
        console.error("Amazon photo was not read", { position, reason, cause: error.cause?.message || error.message });
      }
      const name = position ? `photo ${position + 1}` : "the main photo";
      throw listingError(502, `The app could not load ${name} of SKU ${sku} from Amazon to compare it (${reason}). Nothing was changed. Try again in a few minutes.`);
    }));
    // Before the app kept which photos it created a listing with, a photo that existed by then may have been one of them.
    const wasSent = (file) => sends.some((send) => (send.result?.imageIds ? send.result.imageIds.includes(file.id) : file.createdAt < send.createdAt));
    const photos = files.map((file) => ({ id: file.id, print: file.print, wasSent: wasSent(file) }));
    return (id) => shown.map(({ position }, index) => ({ position, answer: comparePhoto({ shown: pictures[index], photos, id, sentId: sends[0]?.result?.imageIds?.[position] || null }) }));
  }

  /** What has to change on one listing, or null when it does not show the photo. */
  async function planRemoval({ workspaceId, draft, imageId, listing, readPhotos, log }) {
    const { sku, mainId } = listing;
    const sends = photoSends(log, sku);
    const { pending, isUnknown } = pendingPhotos(log, sku, imageId);
    // Whether Amazon is about to show this photo somewhere else, or another photo where this one is now.
    const isChanging = (id, positions) => isUnknown || [...pending].some(([position, pendingId]) => pendingId === id && !positions.includes(position)) || positions.some((position) => pending.get(position) && pending.get(position) !== id);
    const waiting = () => listingError(409, "Amazon is still working on photos sent earlier, so the app can't tell yet where this one shows. Nothing was changed. Try again in a few hours.");
    const item = await api().read({ sku });
    const live = normalizeAmazonDetail(item || {});
    if (!live.sku) { if (isChanging(imageId, [])) throw waiting(); return null; }
    if (!live.productType) throw listingError(409, `Amazon did not return all details of SKU ${sku}. Nothing was changed. Try again in a few minutes.`);
    const shown = shownPhotos(item, pending);
    if (!shown.some(({ position }) => position === 0) && live.images.length) throw listingError(409, `Amazon did not say which position its photo of SKU ${sku} has. ${USE_PREVIEW}`);
    const files = await readPhotos({ workspaceId, draftId: draft.id, read: async ({ id, createdAt, bytes }) => ({ id, createdAt, print: await readPhotoPrint(bytes) }) });
    if (!files.some((file) => file.id === imageId)) throw listingError(409, "That photo is not in this draft any more. Reload the draft.");
    const match = await matchPositions({ workspaceId, draft, sku, shown, files, sends });
    const answers = match(imageId);
    if (answers.some(({ answer }) => answer === "unclear")) throw listingError(409, `The app can't tell for sure whether a photo on Amazon (SKU ${sku}) is this one. ${USE_PREVIEW}`);
    const positions = answers.filter(({ answer }) => answer === "yes").map(({ position }) => position);
    if (isChanging(imageId, positions)) throw waiting();
    if (!positions.length) return null;
    const plan = { cleared: positions.filter((position) => position > 0), mainId: null };
    if (positions.includes(0)) {
      const main = draft.images.find((image) => image.id === mainId);
      if (!main?.selected || !main.approved) throw listingError(422, "This photo is the main photo on Amazon. Include and approve the main image that replaces it, save the draft, and try again.");
      // The new main photo moves up, so it does not show twice.
      const own = match(main.id).filter(({ position }) => !positions.includes(position));
      if (own.some(({ answer }) => answer === "unclear")) throw listingError(409, `The app can't tell for sure where the new main photo is on Amazon (SKU ${sku}). ${USE_PREVIEW}`);
      const ownPositions = own.filter(({ answer }) => answer === "yes").map(({ position }) => position);
      if (isChanging(main.id, ownPositions)) throw waiting();
      plan.mainId = main.id;
      plan.cleared.push(...ownPositions);
      plan.cleared.sort((a, b) => a - b);
    }
    return { plan, shown, productType: live.productType };
  }

  async function stageMain({ workspaceId, draft, mainId }) {
    if (!imageDelivery.configured()) throw listingError(422, "Configure cloud image storage first. Amazon cannot download local images.");
    const images = draft.images.filter((image) => image.id === mainId);
    try { return (await imageDelivery.prepare({ workspaceId, draft: { ...draft, images } })).images[0].url; }
    catch { throw listingError(422, "The new main photo could not be made ready for Amazon. Nothing was changed. Try again."); }
  }

  /** Checks one listing with Amazon, or after a check, takes the photo off it. */
  async function run({ workspaceId, draft, imageId, sku, readPhotos, isSending = false, confirmed = false }) {
    if (isSending && confirmed !== true) throw listingError(400, "Confirm deleting this photo from Amazon.");
    const problem = photoDeletionProblem(draft, imageId);
    if (problem) throw listingError(409, problem);
    const listing = (await sentListings({ workspaceId, draft })).find((entry) => entry.sku === sku);
    if (!listing) throw listingError(409, "That listing was not sent to Amazon from this draft. Reload the draft and try again.");
    const hash = createHash("sha256").update(JSON.stringify({ kind: "removal", revision: draft.revision, imageId })).digest("hex");
    const claim = await attempts.claim({ workspaceId, draftId: draft.id, revision: draft.revision, action: isSending ? "submit_images" : "validate_images", hash, sellerId: sellerId(), sku });
    let status = "failed"; let issues = []; let isSent = false; let failure = null; let answer = null;
    const removal = { imageId, plan: null };
    const result = { sku, removal };
    try {
      const log = (await readLog({ workspaceId, draft })).filter((attempt) => attempt.id !== claim.id);
      const planned = await planRemoval({ workspaceId, draft, imageId, listing, readPhotos, log });
      if (!planned) {
        if (isSending) throw listingError(409, "Amazon does not show this photo any more. Nothing was sent. Try deleting it again.");
        status = "checked"; answer = { sku, name: listing.name, onAmazon: false };
      } else {
        const { plan, shown, productType } = planned;
        removal.plan = { ...plan, shown: shown.map(({ position, url }) => ({ position, url })) };
        const checked = log.find((attempt) => attempt.sku === sku && attempt.action === "validate_images" && removalOf(attempt)?.imageId === imageId);
        if (isSending && JSON.stringify(removalOf(checked || {})?.plan) !== JSON.stringify(removal.plan)) throw listingError(409, "The photos on Amazon changed since you looked at them. Nothing was sent. Try deleting the photo again.");
        const mainUrl = plan.mainId ? await stageMain({ workspaceId, draft, mainId: plan.mainId }) : null;
        const request = { sku, productType, mainUrl, clearedPositions: plan.cleared };
        const amazon = api();
        isSent = isSending;
        const response = await (isSending ? amazon.submitPhotoRemoval(request) : amazon.previewPhotoRemoval(request));
        issues = response.issues || [];
        Object.assign(result, { status: response.status || null, submissionId: response.submissionId || null, requestId: response.requestId || null, previousImages: shown.map(({ url }) => url) });
        const touched = new Set([...(mainUrl ? [0] : []), ...plan.cleared].map(attributeName));
        // Problems elsewhere on the listing do not stop this.
        if (response.status === "INVALID" || issues.some((issue) => issue.severity === "ERROR" && (issue.attributeNames || []).some((name) => touched.has(name)))) status = "invalid";
        else if (["ACCEPTED", "VALID"].includes(response.status)) status = isSending ? "accepted" : "checked";
        else { status = isSending ? "unknown" : "failed"; issues = [...issues, { code: "UNEXPECTED_STATUS", severity: "ERROR", message: "Unexpected Amazon response. Check the photos on Amazon before you try again." }]; }
        const kept = shown.filter(({ position }) => position > 0 && !plan.cleared.includes(position)).map(({ url }) => url);
        answer = { sku, name: listing.name, onAmazon: true, replacesMain: Boolean(plan.mainId), current: shown.map(({ url }) => url), next: [mainUrl || shown.find(({ position }) => position === 0)?.url, ...kept].filter(Boolean) };
      }
    } catch (error) {
      status = isSent && error.uncertain !== false ? "unknown" : "failed";
      issues = [{ code: status === "unknown" ? "UNCERTAIN_SUBMISSION" : "PRODUCTION_REQUEST_FAILED", severity: "ERROR", message: error.expose ? error.message : "The Amazon photo request failed. Nothing was deleted from the draft. Try again in a few minutes." }];
      failure = listingError(error.expose ? error.statusCode || 502 : 502, issues[0].message);
      if (!error.expose) console.error("Photo removal error", error?.name || "Error");
    }
    await attempts.finish({ workspaceId, id: claim.id, status, issues, result });
    if (failure) throw failure;
    if (!["checked", "accepted"].includes(status)) {
      const reasons = issues.filter((issue) => issue.severity === "ERROR").map((issue) => issue.message).join(" ");
      throw listingError(422, reasons || "Amazon did not accept this change.");
    }
    return answer;
  }

  /** Stops unless every Amazon listing of this draft is known not to show the photo. */
  async function assertOffAmazon({ workspaceId, draft, imageId }) {
    const open = (await describe({ workspaceId, draft, imageId })).filter((entry) => entry.state === "check");
    if (open.length) throw listingError(409, "The photo was not taken off every Amazon listing yet, so it stays in the draft. Try deleting it again.");
  }

  return { describe, run, assertOffAmazon };
}
