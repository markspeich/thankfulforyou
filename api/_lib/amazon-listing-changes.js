// Changes to live Amazon listings. Any member prepares a change; only a confirmer sends it.
// Every step reads the listing again, so what is confirmed is what Amazon has at that moment.
import { createAmazonListingChangeStore } from "./amazon-listing-change-store.js";
import { attributeNames, buildChanges, buildPatches, FIRST_QUANTITY, firstOfferFields, hasOnlyFirstUnit, isApplied, isOfferChange, isOfferPending, missingOffer, priceProblem, readEditableFields, rebaseChanges, sameValue, startsSelling, toPreviewPatches } from "./amazon-listing-fields.js";
import { createAmazonAlertService } from "./amazon-alerts.js";
import { createAmazonProductionClient, hasAmazonProductionConfig } from "./amazon-production-client.js";
import { databaseErrorLogArgs } from "./database-error-log.js";
import { amazonProblemEntries, normalizeAmazonDetail, saleState } from "./listing-catalog.js";
import { listingError } from "./listing-store.js";

const SENDING_TIMEOUT_MS = 5 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CONFIRM_DENIED = "Your sign-in can prepare Amazon changes but not send them. Ask someone who can confirm Amazon changes to review this one.";

const toIssue = (issue) => ({ code: issue.code, severity: issue.severity, message: issue.message, attributes: issue.attributeNames || issue.attributes || [] });

export function createAmazonListingChangeService({
  store = createAmazonListingChangeStore(),
  createAmazon = () => createAmazonProductionClient({ env: process.env }),
  configured = () => hasAmazonProductionConfig(process.env),
  getCustomizationType = async ({ workspaceId, sku }) => (await createAmazonAlertService().getCustomization({ workspaceId, amazonSku: sku })).customizationType,
  clock = () => new Date(),
} = {}) {
  function amazon() {
    if (!configured()) throw listingError(409, "Amazon is not connected.");
    return createAmazon();
  }
  async function readLive(client, sku) {
    const item = await client.read({ sku });
    if (!item) throw listingError(404, "Amazon has no listing with that SKU.");
    const { productType, title } = normalizeAmazonDetail({ ...item, sku });
    if (!productType) throw listingError(409, "Amazon did not say what type of product this is, so it can't be changed here. Change it in Seller Central.");
    return { item: { ...item, sku }, productType, title };
  }
  async function requireConfirmer({ workspaceId, userId }) {
    if (!await store.isConfirmer({ workspaceId, userId })) throw listingError(403, CONFIRM_DENIED);
  }
  async function getChange({ workspaceId, id }) {
    const change = typeof id === "string" && UUID.test(id) ? await store.getChange({ workspaceId, id }) : null;
    if (!change) throw listingError(404, "That change was not found. Reload the listing.");
    return change;
  }
  function assertPrice(item, changes) {
    const problem = priceProblem(item, changes, clock());
    if (problem) throw listingError(422, problem);
  }
  const usesCustomization = async ({ workspaceId, sku }) => await getCustomizationType({ workspaceId, sku }) !== "none";
  // Without its text box in Amazon Custom, a personalized product sells with nothing to engrave.
  async function customizationRule({ workspaceId, sku, item, changes }) {
    const starts = startsSelling(item, changes);
    return starts && await usesCustomization({ workspaceId, sku }) ? starts : null;
  }

  /** Marks sent changes as applied once the listing shows them. `items` are listings as Amazon returned them. */
  async function recordLive({ workspaceId, items }) {
    await store.expireSending({ workspaceId, before: new Date(clock().getTime() - SENDING_TIMEOUT_MS).toISOString() });
    const open = await store.listByStatus({ workspaceId, statuses: ["accepted", "unknown"] });
    const itemBySku = new Map(items.map((item) => [item.sku, item]));
    for (const sku of new Set(open.map((change) => change.sku))) {
      const item = itemBySku.get(sku);
      if (!item) continue;
      // A later change to the same field replaces an earlier one, so only the latest can still show.
      const replaced = new Set();
      for (const change of await store.listChanges({ workspaceId, sku })) {
        if (!["accepted", "unknown", "applied"].includes(change.status)) continue;
        const current = change.changes.filter(({ field }) => !replaced.has(field));
        for (const { field } of change.changes) replaced.add(field);
        if (change.status === "applied") continue;
        const attributes = new Set(attributeNames(change.changes));
        const issues = (Array.isArray(item.issues) ? item.issues : []).filter((issue) => issue?.message && (issue.attributeNames || []).some((name) => attributes.has(name))).map(toIssue);
        const applied = current.every((entry) => isApplied(item, entry));
        await store.recordCheck({ workspaceId, id: change.id, status: applied ? "applied" : change.status, issues });
      }
    }
  }

  async function describe({ workspaceId, userId, sku, item }) {
    await recordLive({ workspaceId, items: [{ ...item, sku }] });
    const [changes, canConfirm, members] = await Promise.all([store.listChanges({ workspaceId, sku }), store.isConfirmer({ workspaceId, userId }), store.listMembers({ workspaceId })]);
    const emails = new Map(members.map((member) => [member.userId, member.email]));
    const rules = new Map();
    for (const change of changes) if (change.status === "ready") rules.set(change.id, await customizationRule({ workspaceId, sku, item, changes: change.changes }));
    return {
      fields: readEditableFields(item), canConfirm,
      changes: changes.map(({ createdBy, confirmedBy, productType, submissionId, ...change }) => ({ ...change, preparedBy: emails.get(createdBy) || null, confirmedBy: emails.get(confirmedBy) || null, needsCustomizationCheck: rules.get(change.id) === "stock", isFirstUnit: rules.get(change.id) === "firstUnit" })),
    };
  }

  async function prepareItem({ workspaceId, userId, client, live, fields }) {
    const { item, productType, title } = live;
    const { sku } = item;
    const changes = buildChanges(item, fields);
    if (!changes.length) throw listingError(422, "Amazon already has these values, so there is nothing to change.");
    assertPrice(item, changes);
    const preview = await client.previewPatches({ sku, productType, patches: toPreviewPatches(item, buildPatches(item, changes)) });
    const names = new Set(attributeNames(changes));
    const related = preview.issues.filter((issue) => issue.attributeNames.some((name) => names.has(name)));
    const refused = related.filter((issue) => issue.severity === "ERROR");
    if (!["VALID", "ACCEPTED"].includes(preview.status) || refused.length) {
      const reasons = (refused.length ? refused : preview.issues.filter((issue) => issue.severity === "ERROR")).map((issue) => issue.message);
      throw listingError(422, `Amazon would not accept this change. Nothing was sent. ${[...new Set(reasons)].slice(0, 5).join(" ") || "Amazon gave no reason. Try again in a few minutes."}`);
    }
    return store.addChange({ workspaceId, userId, sku, title, productType, changes, issues: related.map(toIssue) });
  }

  /**
   * The next price and quantity step of a draft. "first" offers 1 unit, because Amazon takes customization only
   * after that; "raise" brings it to the draft's quantity. Null when nothing is left to send.
   */
  async function nextStep({ workspaceId, sku, item, changes, quantity }) {
    const step = missingOffer(item).length ? "first" : hasOnlyFirstUnit(item, changes) && quantity > FIRST_QUANTITY ? "raise" : null;
    if (!step) return { step, sendQuantity: null, needsCustomization: false };
    const needsCustomization = await usesCustomization({ workspaceId, sku });
    return { step, sendQuantity: step === "first" && needsCustomization ? FIRST_QUANTITY : quantity, needsCustomization };
  }

  /** Where a listing's price and quantity stand: what Amazon has, what is missing, the next step, and the last change to them. */
  async function describeOffer({ workspaceId, userId, sku, item, quantity }) {
    const listing = normalizeAmazonDetail({ ...item, sku });
    const { changes, canConfirm } = await describe({ workspaceId, userId, sku, item });
    const last = changes.find((change) => isOfferChange(change) && change.status !== "discarded") || null;
    return {
      ...await nextStep({ workspaceId, sku, item, changes, quantity }),
      sku, asin: listing.asin, found: true, checkedAt: clock().toISOString(), buyable: listing.buyable, photos: { count: listing.images.length, mainShown: Boolean(listing.imageUrl) }, priceCents: listing.regularPriceCents, quantity: listing.quantity,
      sale: listing.salePriceCents == null ? null : { state: saleState(listing, clock()), priceCents: listing.salePriceCents, startsAt: listing.saleStartsAt, endsAt: listing.saleEndsAt },
      missing: missingOffer(item), sendsListPrice: firstOfferFields(item).includes("listPrice"), problems: amazonProblemEntries(listing).map((problem) => problem.message), canConfirm,
      // Here only the price and quantity count. The change log keeps saying that a list price is not showing yet.
      change: last?.status === "accepted" && !isOfferPending(item, last) ? { ...last, status: "applied" } : last,
    };
  }

  return {
    describe,
    recordLive,
    /** The same, read from Amazon now. A listing Amazon is still creating is not an error. */
    async getOffer({ workspaceId, userId, sku, quantity }) {
      const item = await amazon().read({ sku });
      return item ? describeOffer({ workspaceId, userId, sku, item, quantity }) : { sku, found: false, checkedAt: clock().toISOString() };
    },
    /** Prepares the draft's next price and quantity step, using the same review as any other change. */
    async prepareOffer({ workspaceId, userId = null, sku, priceCents, quantity }) {
      const client = amazon();
      const live = await readLive(client, sku);
      const log = await store.listChanges({ workspaceId, sku });
      const { step, sendQuantity } = await nextStep({ workspaceId, sku, item: live.item, changes: log, quantity });
      const price = (priceCents / 100).toFixed(2);
      const wanted = { price, listPrice: price, quantity: String(sendQuantity) };
      const missing = step === "raise" ? ["quantity"] : firstOfferFields(live.item);
      if (!step) throw listingError(409, "Amazon already has a price and quantity for this listing. Change them with Edit listing on its page.");
      const fields = Object.fromEntries(missing.map((id) => [id, wanted[id]]));
      const planned = buildChanges(live.item, fields);
      const isSame = (change) => change.changes.length === planned.length && planned.every((entry) => change.changes.some((other) => other.field === entry.field && sameValue(other.after, entry.after)));
      const offers = log.filter(isOfferChange);
      if (offers.some((change) => isOfferPending(live.item, change))) throw listingError(409, "A price or quantity was already sent and Amazon does not show it yet. If it still does not after a day, use Edit listing on the listing's page.");
      const waiting = offers.filter((change) => change.status === "ready");
      const kept = waiting.find(isSame);
      if (!kept) await prepareItem({ workspaceId, userId, client, live, fields });
      // Only the values on the draft now may still be confirmed.
      for (const change of waiting) if (change !== kept) await store.discardChange({ workspaceId, id: change.id });
      return describeOffer({ workspaceId, userId, sku, item: live.item, quantity });
    },
    requireConfirmer,
    canConfirm: ({ workspaceId, userId }) => store.isConfirmer({ workspaceId, userId }),
    /** How many changes wait for a Confirm, by SKU. */
    async countWaiting({ workspaceId }) {
      const counts = new Map();
      for (const { sku } of await store.listByStatus({ workspaceId, statuses: ["ready"] })) counts.set(sku, (counts.get(sku) || 0) + 1);
      return counts;
    },
    /** Checks a change with Amazon without making it, and saves it for a confirmer. */
    async prepare({ workspaceId, userId = null, sku, fields }) {
      const client = amazon();
      const change = await prepareItem({ workspaceId, userId, client, live: await readLive(client, sku), fields });
      return { changeId: change.id };
    },
    async confirm({ workspaceId, userId, id, revision, confirmed, customizationReady = false, checkedSku = null }) {
      if (confirmed !== true) throw listingError(400, "Confirm this change before it is sent to Amazon.");
      await requireConfirmer({ workspaceId, userId });
      const change = await getChange({ workspaceId, id });
      if (change.status !== "ready" || change.revision !== revision) throw listingError(409, "This change is no longer waiting, or it was updated. Reload the listing and review it again.");
      const { sku } = change;
      const client = amazon();
      const { item, productType } = await readLive(client, sku);
      const rebased = rebaseChanges(item, change.changes);
      if (!rebased.changes.length) {
        await store.discardChange({ workspaceId, id, issues: [{ code: "ALREADY_SET", severity: "INFO", message: "Amazon already had these values, so nothing was sent.", attributes: [] }] });
        throw listingError(409, "Amazon already has these values, so nothing was sent.");
      }
      if (rebased.moved) {
        await store.reviseChange({ workspaceId, id, revision, changes: rebased.changes });
        throw listingError(409, "This listing changed on Amazon after the change was prepared, so nothing was sent. The old values are updated. Review it again.");
      }
      assertPrice(item, change.changes);
      // `checkedSku` is a listing whose draft already has the customization tick.
      if (customizationReady !== true && checkedSku !== sku && await customizationRule({ workspaceId, sku, item, changes: change.changes }) === "stock") throw listingError(422, "This change offers more than 1 unit for sale. Check its customization in Seller Central first, then tick the box.");
      if (!await store.claimChange({ workspaceId, id, revision, userId })) throw listingError(409, "This change was already sent, or another change to this listing is being sent. Reload the listing.");
      let status = "failed";
      let issues = [];
      let submissionId = null;
      try {
        const response = await client.submitPatches({ sku, productType, patches: buildPatches(item, change.changes) });
        submissionId = response.submissionId;
        issues = response.issues.map(toIssue);
        status = response.status === "ACCEPTED" ? "accepted" : response.status === "INVALID" ? "failed" : "unknown";
      } catch (error) {
        status = error?.expose && error.uncertain !== true ? "failed" : "unknown";
        issues = [{ code: "REQUEST_FAILED", severity: "ERROR", message: error?.expose ? error.message : "The request to Amazon failed. Check the listing before sending this again.", attributes: [] }];
      }
      await store.finishChange({ workspaceId, id, status, issues, submissionId });
      return { changeId: id, status };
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

/** Listing pages keep working when the change log can't be read. */
export async function withoutChangeFailure(operation, fallback) {
  try { return await operation(); } catch (error) {
    console.error("Amazon listing changes unavailable", error?.name || "Error", ...databaseErrorLogArgs(error));
    return fallback;
  }
}
