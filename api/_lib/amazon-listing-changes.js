// Changes to live Amazon listings. Any member prepares a change; only a confirmer sends it.
// Every step reads the listing again, so what is confirmed is what Amazon has at that moment.
import { createAmazonListingChangeStore } from "./amazon-listing-change-store.js";
import { attributeNames, buildChanges, buildPatches, isApplied, priceProblem, readEditableFields, rebaseChanges, willStartSelling } from "./amazon-listing-fields.js";
import { createAmazonAlertService } from "./amazon-alerts.js";
import { createAmazonProductionClient, hasAmazonProductionConfig } from "./amazon-production-client.js";
import { databaseErrorLogArgs } from "./database-error-log.js";
import { normalizeAmazonDetail } from "./listing-catalog.js";
import { listingError } from "./listing-store.js";

const SENDING_TIMEOUT_MS = 5 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CONFIRM_DENIED = "Your sign-in can prepare Amazon changes but not send them. Ask someone who can confirm Amazon changes to review this one.";

const toIssue = (issue) => ({ code: issue.code, severity: issue.severity, message: issue.message, attributes: issue.attributeNames || issue.attributes || [] });

export function createAmazonListingChangeService({
  store = createAmazonListingChangeStore(),
  createAmazon = () => createAmazonProductionClient({ env: process.env }),
  configured = () => hasAmazonProductionConfig(process.env),
  getNeedsCustomization = async ({ workspaceId, sku }) => (await createAmazonAlertService().getCustomization({ workspaceId, amazonSku: sku })).needsCustomization,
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
  // Without its text box in Amazon Custom, a personalized product sells with nothing to engrave.
  async function needsCustomizationCheck({ workspaceId, sku, item, changes }) {
    return willStartSelling(item, changes) && await getNeedsCustomization({ workspaceId, sku }) !== false;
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
    const needsCustomizationCheckIds = new Set();
    for (const change of changes) if (change.status === "ready" && await needsCustomizationCheck({ workspaceId, sku, item, changes: change.changes })) needsCustomizationCheckIds.add(change.id);
    return {
      fields: readEditableFields(item), canConfirm,
      changes: changes.map(({ createdBy, confirmedBy, productType, submissionId, ...change }) => ({ ...change, preparedBy: emails.get(createdBy) || null, confirmedBy: emails.get(confirmedBy) || null, needsCustomizationCheck: needsCustomizationCheckIds.has(change.id) })),
    };
  }

  return {
    describe,
    recordLive,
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
      const { item, productType, title } = await readLive(client, sku);
      const changes = buildChanges(item, fields);
      if (!changes.length) throw listingError(422, "Amazon already has these values, so there is nothing to change.");
      assertPrice(item, changes);
      const preview = await client.previewPatches({ sku, productType, patches: buildPatches(item, changes) });
      const names = new Set(attributeNames(changes));
      const related = preview.issues.filter((issue) => issue.attributeNames.some((name) => names.has(name)));
      const refused = related.filter((issue) => issue.severity === "ERROR");
      if (!["VALID", "ACCEPTED"].includes(preview.status) || refused.length) {
        const reasons = (refused.length ? refused : preview.issues.filter((issue) => issue.severity === "ERROR")).map((issue) => issue.message);
        throw listingError(422, `Amazon would not accept this change. Nothing was sent. ${[...new Set(reasons)].slice(0, 5).join(" ") || "Amazon gave no reason. Try again in a few minutes."}`);
      }
      const change = await store.addChange({ workspaceId, userId, sku, title, productType, changes, issues: related.map(toIssue) });
      return { changeId: change.id };
    },
    async confirm({ workspaceId, userId, id, revision, confirmed, customizationReady = false }) {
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
      if (customizationReady !== true && await needsCustomizationCheck({ workspaceId, sku, item, changes: change.changes })) throw listingError(422, "This change puts the listing on sale. Check its customization in Seller Central first, then tick the box.");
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
