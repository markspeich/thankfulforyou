// Saved production method (and 3D keychain design) per listing or SKU, and the
// operator's corrected keychain name per order item.
import { createSupabaseAdminClient } from "./supabase-admin.js";
import { KEYCHAIN_DESIGN_KEYS } from "../../src/keychains/keychain-designs.js";

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400, expose: true });
const text = (value) => (typeof value === "string" ? value.trim() : "");
const MAX_NAME_LENGTH = 40;

function normalizeMethodRow(row) {
  return {
    listingKey: row.listing_key,
    productionMethod: row.production_method,
    keychainDesign: row.keychain_design ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export async function listListingProductionMethods({ workspaceId, supabase = createSupabaseAdminClient() }) {
  const { data, error } = await supabase
    .from("listing_production_methods")
    .select("listing_key, production_method, keychain_design, updated_at")
    .eq("workspace_id", workspaceId);
  if (error) throw error;
  return (data || []).map(normalizeMethodRow);
}

export async function setListingProductionMethod({
  workspaceId, userId, listingKey, productionMethod, keychainDesign = null,
  supabase = createSupabaseAdminClient(),
}) {
  const key = text(listingKey);
  if (!/^(sku|listing):.+/.test(key)) throw badRequest("A listing id or SKU is required.");
  if (productionMethod !== "acrylic" && productionMethod !== "printed") {
    throw badRequest("Production method must be acrylic or printed.");
  }
  const design = text(keychainDesign) || null;
  if (design && !KEYCHAIN_DESIGN_KEYS.includes(design)) throw badRequest("Unknown keychain design.");

  const { data, error } = await supabase
    .from("listing_production_methods")
    .upsert({
      workspace_id: workspaceId,
      listing_key: key,
      production_method: productionMethod,
      keychain_design: productionMethod === "printed" ? design : null,
      updated_at: new Date().toISOString(),
      updated_by: userId || null,
    }, { onConflict: "workspace_id,listing_key" })
    .select("listing_key, production_method, keychain_design, updated_at")
    .single();
  if (error) throw error;
  return normalizeMethodRow(data);
}

/** Blank clears the correction, so the personalization name is used again. */
export async function setOrderItemKeychainName({
  workspaceId, userId, orderItemId, keychainName,
  supabase = createSupabaseAdminClient(),
}) {
  const id = text(orderItemId);
  if (!id) throw badRequest("orderItemId is required.");
  const name = text(keychainName).replace(/\s+/g, " ");
  if (name.length > MAX_NAME_LENGTH) throw badRequest(`Keychain names can be at most ${MAX_NAME_LENGTH} characters.`);

  const { data, error } = await supabase
    .from("order_items")
    .update({ keychain_name: name || null, updated_by: userId || null, updated_at: new Date().toISOString() })
    .eq("workspace_id", workspaceId)
    .eq("id", id)
    .select("id, keychain_name, revision")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error("That order item no longer exists. Refresh the batch."), { statusCode: 404, expose: true });
  return { id: data.id, keychainName: data.keychain_name ?? null, revision: data.revision ?? null };
}
