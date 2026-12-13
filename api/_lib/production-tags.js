// Reads the production-method tags ("Laser Cut Acrylic", "3d Printed") from
// ShipStation onto open order items that do not have one yet. The Import
// button runs this, so an operator can add a missing tag in ShipStation and
// press Import again to pick it up.
import { createShipStationClient } from "./shipstation-client.js";
import { createSupabaseAdminClient } from "./supabase-admin.js";
import { orderNumbers } from "./production-batch-shipstation.js";
import { PRODUCTION_TAGS, productionMethodForTag } from "../../src/production-method.js";

const DAY_MS = 24 * 60 * 60 * 1000;
// Shipments are looked up from a little before the oldest unchecked order, but
// never more than a year back.
const LOOKBACK_MARGIN_DAYS = 14;
const MAX_LOOKBACK_DAYS = 365;

const text = (value) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const publicError = (statusCode, message) => Object.assign(new Error(message), { statusCode, expose: true });

function shipmentTagNames(shipment) {
  return (shipment.tags || [])
    .map((tag) => (typeof tag === "string" ? tag : tag?.name))
    .filter((name) => productionMethodForTag(name));
}

/**
 * Checks ShipStation for open items with no production tag. Returns counts:
 * { checkedOrders, taggedOrders, untaggedOrders }.
 */
export async function refreshOrderProductionTags({ workspaceId, client, env = process.env, supabase, now = Date.now } = {}) {
  supabase ??= createSupabaseAdminClient();
  const { data: rows, error } = await supabase
    .from("order_items")
    .select("id, order_number, order_date, production_tags")
    .eq("workspace_id", workspaceId)
    .eq("status", "open");
  if (error) throw error;

  // Items whose tag set names exactly one method are settled; the rest
  // (unchecked, untagged, or tagged both ways) are checked again.
  const pending = (rows || []).filter((row) => {
    const methods = new Set((row.production_tags || []).map(productionMethodForTag).filter(Boolean));
    return methods.size !== 1 && text(row.order_number);
  });
  if (!pending.length) return { checkedOrders: 0, taggedOrders: 0, untaggedOrders: 0 };

  if (!client) {
    const apiKey = text(env.SHIPSTATION_API_KEY);
    if (!apiKey) throw publicError(503, "ShipStation is not configured, so production tags could not be checked. Configure the ShipStation API key and import again.");
    client = createShipStationClient({ apiKey });
  }

  const oldest = Math.min(...pending.map((row) => Date.parse(row.order_date) || now()));
  const startMs = Math.max(oldest - LOOKBACK_MARGIN_DAYS * DAY_MS, now() - MAX_LOOKBACK_DAYS * DAY_MS);
  const createdAtStart = new Date(startMs).toISOString();

  const wanted = new Set(pending.map((row) => text(row.order_number)));
  const tagsByOrder = new Map();
  try {
    for (const tag of Object.values(PRODUCTION_TAGS)) {
      for await (const shipment of client.iterateShipments({ tag, createdAtStart })) {
        if (shipment.shipment_status === "cancelled") continue;
        for (const number of orderNumbers(shipment)) {
          if (!wanted.has(number)) continue;
          const tags = tagsByOrder.get(number) || new Set();
          shipmentTagNames(shipment).forEach((name) => tags.add(name));
          tagsByOrder.set(number, tags);
        }
      }
    }
  } catch {
    throw publicError(502, "Orders were imported, but ShipStation production tags could not be read. Check the ShipStation connection and import again.");
  }

  // One update per distinct tag set keeps this to a few round trips.
  const idsByTags = new Map();
  for (const row of pending) {
    const tags = [...(tagsByOrder.get(text(row.order_number)) || [])].sort();
    const key = JSON.stringify(tags);
    if (!idsByTags.has(key)) idsByTags.set(key, { tags, ids: [] });
    idsByTags.get(key).ids.push(row.id);
  }
  const checkedAt = new Date(now()).toISOString();
  for (const { tags, ids } of idsByTags.values()) {
    const { error: updateError } = await supabase
      .from("order_items")
      .update({ production_tags: tags, production_tags_checked_at: checkedAt })
      .eq("workspace_id", workspaceId)
      .in("id", ids);
    if (updateError) throw updateError;
  }

  const orders = new Set(pending.map((row) => text(row.order_number)));
  const tagged = [...orders].filter((number) => (tagsByOrder.get(number) || new Set()).size > 0);
  return { checkedOrders: orders.size, taggedOrders: tagged.length, untaggedOrders: orders.size - tagged.length };
}
