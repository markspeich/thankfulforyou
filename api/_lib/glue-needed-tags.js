// Adds the "Glue Needed" ShipStation tag to active shipments when any item has a
// heavy-duty badge reel or a mirror color. Runs as part of the scheduled order import.
import { createShipStationClient, ShipStationError } from "./shipstation-client.js";
import { createSupabaseAdminClient } from "./supabase-admin.js";
import { orderNumbers } from "./production-batch-shipstation.js";
import { badgeReelTypeLabel, findBadgeReelTypeCandidate } from "../../src/badge-reel-types.js";

export const GLUE_NEEDED_TAG = "Glue Needed";

const HEAVY_DUTY_PATTERN = /heavy[\s-]+duty/i;
const MIRROR_PATTERN = /mirror/i;
const REEL_LABEL_PATTERN = /\breel\b/i;
const COLOR_LABEL_PATTERN = /\bcolou?r\b|\bpattern\b/i;
const ORDER_QUERY_CHUNK_SIZE = 100;
const GLUE_NEEDED_TAG_LOWER = GLUE_NEEDED_TAG.toLowerCase();

const text = (value) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
const publicError = (statusCode, message) => Object.assign(new Error(message), { statusCode, expose: true });

function hasGlueNeededTag(shipment) {
  return (shipment?.tags || []).some((tag) => {
    const name = typeof tag === "string" ? tag : tag?.name;
    return text(name).toLowerCase() === GLUE_NEEDED_TAG_LOWER;
  });
}

function anyValueMatches(values, pattern) {
  return values.some((value) => pattern.test(text(value)));
}

function anyEntryMatches(entries, { labelKey, valueKey, labelPattern, valuePattern, shouldInclude = () => true }) {
  if (!Array.isArray(entries)) return false;
  return entries.some((entry) => (
    entry
    && typeof entry === "object"
    && shouldInclude(entry)
    && labelPattern.test(text(entry[labelKey]))
    && valuePattern.test(text(entry[valueKey]))
  ));
}

function orderItemHasHeavyDutyReel(row, source) {
  if (anyValueMatches([
    row?.badge_reel_type_id,
    badgeReelTypeLabel(row?.badge_reel_type_id),
    source.badgeReelTypeId,
    badgeReelTypeLabel(source.badgeReelTypeId),
    findBadgeReelTypeCandidate(source.variations, { label: "formatted_name", value: "formatted_value" })?.rawValue,
    findBadgeReelTypeCandidate(source.personalizationResponses, { label: "name", value: "value" })?.rawValue,
  ], HEAVY_DUTY_PATTERN)) {
    return true;
  }

  return anyEntryMatches(source.variations, {
    labelKey: "formatted_name",
    valueKey: "formatted_value",
    labelPattern: REEL_LABEL_PATTERN,
    valuePattern: HEAVY_DUTY_PATTERN,
    shouldInclude: (entry) => text(entry.property_id) !== "54",
  }) || anyEntryMatches(source.personalizationResponses, {
    labelKey: "name",
    valueKey: "value",
    labelPattern: REEL_LABEL_PATTERN,
    valuePattern: HEAVY_DUTY_PATTERN,
    shouldInclude: (entry) => entry.kind !== "file",
  });
}

function orderItemHasMirrorColor(row, source) {
  if (anyValueMatches([
    row?.imported_color,
    row?.text_color,
    source.colorName,
    source.textColorName,
  ], MIRROR_PATTERN)) {
    return true;
  }

  return anyEntryMatches(source.variations, {
    labelKey: "formatted_name",
    valueKey: "formatted_value",
    labelPattern: COLOR_LABEL_PATTERN,
    valuePattern: MIRROR_PATTERN,
    shouldInclude: (entry) => text(entry.property_id) !== "54",
  }) || anyEntryMatches(source.personalizationResponses, {
    labelKey: "name",
    valueKey: "value",
    labelPattern: COLOR_LABEL_PATTERN,
    valuePattern: MIRROR_PATTERN,
    shouldInclude: (entry) => entry.kind !== "file",
  });
}

/** Returns true when a persisted order_items row requires the "Glue Needed" ShipStation tag. */
export function orderItemNeedsGlue(row) {
  const source = row?.source_json && typeof row.source_json === "object" ? row.source_json : {};
  return orderItemHasHeavyDutyReel(row, source) || orderItemHasMirrorColor(row, source);
}

/** Returns true when any ShipStation shipment item option indicates heavy-duty reel or mirror color. */
export function shipmentOptionsNeedGlue(shipment) {
  const items = Array.isArray(shipment?.items) ? shipment.items : [];
  for (const item of items) {
    const options = Array.isArray(item?.options) ? item.options : [];
    for (const option of options) {
      if (!option || typeof option !== "object") continue;
      const optionName = text(option.name);
      const optionValue = text(option.value);
      if (REEL_LABEL_PATTERN.test(optionName) && HEAVY_DUTY_PATTERN.test(optionValue)) return true;
      if (COLOR_LABEL_PATTERN.test(optionName) && MIRROR_PATTERN.test(optionValue)) return true;
    }
  }
  return false;
}

async function loadOrderItemsByNumber({ supabase, workspaceId, numbers }) {
  const itemsByOrderNumber = new Map();
  if (!numbers.length) return itemsByOrderNumber;

  for (let start = 0; start < numbers.length; start += ORDER_QUERY_CHUNK_SIZE) {
    const chunk = numbers.slice(start, start + ORDER_QUERY_CHUNK_SIZE);
    const { data, error } = await supabase
      .from("order_items")
      .select("id, order_number, imported_color, text_color, badge_reel_type_id, source_json")
      .eq("workspace_id", workspaceId)
      .in("order_number", chunk);
    if (error) throw error;

    for (const row of data || []) {
      const orderNumber = text(row?.order_number);
      if (!orderNumber) continue;
      const existing = itemsByOrderNumber.get(orderNumber);
      if (existing) existing.push(row);
      else itemsByOrderNumber.set(orderNumber, [row]);
    }
  }

  return itemsByOrderNumber;
}

/**
 * Adds the "Glue Needed" tag in ShipStation to active (pending/processing)
 * shipments whose order items or ShipStation item options have a heavy-duty
 * badge reel or mirror color. Returns counts without removing existing tags.
 */
export async function applyGlueNeededShipStationTags({
  workspaceId,
  client,
  env = process.env,
  supabase,
  signal,
  logError = console.error,
} = {}) {
  if (!client) {
    const apiKey = text(env?.SHIPSTATION_API_KEY);
    if (!apiKey) {
      throw publicError(503, "ShipStation is not configured, so Glue Needed tags could not be checked.");
    }
    client = createShipStationClient({ apiKey });
  }

  const activeShipments = new Map();
  try {
    for (const shipmentStatus of ["pending", "processing"]) {
      for await (const shipment of client.iterateShipments({ shipmentStatus, signal })) {
        if (!shipment?.shipment_id || shipment.shipment_status === "cancelled") continue;
        activeShipments.set(shipment.shipment_id, shipment);
      }
    }
  } catch (error) {
    if (error instanceof ShipStationError && error.code === "aborted") throw error;
    throw publicError(502, "Unable to read ShipStation orders for Glue Needed tagging.");
  }

  const alreadyTagged = [];
  const untagged = [];
  for (const shipment of activeShipments.values()) {
    if (hasGlueNeededTag(shipment)) alreadyTagged.push(shipment);
    else untagged.push(shipment);
  }

  if (!untagged.length) {
    return {
      tagName: GLUE_NEEDED_TAG,
      checkedShipments: activeShipments.size,
      alreadyTaggedShipments: alreadyTagged.length,
      taggedShipments: 0,
      failedShipments: 0,
    };
  }

  const allOrderNumbers = [...new Set(untagged.flatMap((shipment) => orderNumbers(shipment)))];
  let itemsByOrderNumber = new Map();
  if (allOrderNumbers.length > 0) {
    supabase ??= createSupabaseAdminClient();
    itemsByOrderNumber = await loadOrderItemsByNumber({
      supabase,
      workspaceId,
      numbers: allOrderNumbers,
    });
  }

  const shipmentsToTag = untagged.filter((shipment) => {
    if (shipmentOptionsNeedGlue(shipment)) return true;
    return orderNumbers(shipment).some((number) => (
      (itemsByOrderNumber.get(number) || []).some((row) => orderItemNeedsGlue(row))
    ));
  });

  let taggedShipments = 0;
  let failedShipments = 0;
  for (const shipment of shipmentsToTag) {
    try {
      await client.addShipmentTag({
        shipmentId: shipment.shipment_id,
        tagName: GLUE_NEEDED_TAG,
        signal,
      });
      taggedShipments += 1;
    } catch (error) {
      if (error instanceof ShipStationError && error.code === "aborted") throw error;
      failedShipments += 1;
      logError("Scheduled ShipStation Glue Needed tag update failed", {
        workspaceId,
        shipmentId: shipment.shipment_id,
        code: error?.code || "request_failed",
        statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : null,
      });
    }
  }

  return {
    tagName: GLUE_NEEDED_TAG,
    checkedShipments: activeShipments.size,
    alreadyTaggedShipments: alreadyTagged.length,
    taggedShipments,
    failedShipments,
  };
}
