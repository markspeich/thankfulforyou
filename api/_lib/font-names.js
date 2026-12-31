import { aliasesForFontValue, normalizeCustomerFontAlias, resolveCustomerFont } from "../../src/amazon-customer-fonts.js";

/**
 * Why a font cannot have this name, or null. Orders find their font by its name, so a name
 * must not lead to two fonts, or start to catch a choice that did not lead to this font before.
 */
export function findFontNameCollision({ displayName, fontId = null, fonts, aliases, customerNames }) {
  const wanted = new Set(aliasesForFontValue(displayName));
  const hits = (value) => aliasesForFontValue(value).some((name) => wanted.has(name));

  const other = fonts.find((font) => font.id !== fontId && (hits(font.display_name) || hits(font.id)));
  if (other) return `This name collides with the font "${other.display_name}"${other.archived_at ? ", which is archived" : ""}.`;

  const mapped = aliases.find((alias) => alias.fontId !== fontId && hits(alias.aliasName));
  if (mapped) {
    const target = fonts.find((font) => font.id === mapped.fontId);
    return `The customer font choice "${mapped.aliasName}" is mapped to ${target ? `the font "${target.display_name}"` : "another font"}.`;
  }

  const options = fonts.map((font) => ({ id: font.id, displayName: font.display_name }));
  const picked = customerNames.find((name) => wanted.has(normalizeCustomerFontAlias(name)) && (!fontId || resolveCustomerFont(name, options, aliases)?.font?.id !== fontId));
  return picked ? `Customers pick "${picked}" on Etsy or Amazon orders, so those orders would use this font by themselves.` : null;
}
