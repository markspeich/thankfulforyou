import { describe, expect, it } from "vitest";
import {
  keychainColorsFor,
  keychainFileName,
  keychainJobFor,
  keychainNameFor,
} from "../../src/keychains/keychain-orders.js";
import { resolveProductionMethod } from "../../src/production-method.js";

describe("keychain names", () => {
  it("prefers the operator's correction, then the design text", () => {
    expect(keychainNameFor({ keychainName: " Zoe ", text: "Zoë\nRN" })).toBe("Zoe");
    expect(keychainNameFor({ text: "\n Raelynn \nRN" })).toBe("Raelynn");
  });

  it("falls back to the first text personalization answer", () => {
    expect(keychainNameFor({ text: "", source: { personalizationResponses: [{ kind: "text", name: "Name", value: "Wyatt" }] } })).toBe("Wyatt");
  });
});

describe("keychain colors", () => {
  it("uses the order color as backing with a white name when no name color is given", () => {
    expect(keychainColorsFor({ source: { colorName: "Purple" } }))
      .toEqual({ nameColor: "White", backingColor: "Purple", nameColorSpecified: false });
  });

  it("treats the other color as the backing when a name color is given", () => {
    const item = { source: { colorName: "Black", variations: [
      { formatted_name: "Name Color", formatted_value: "Pink" },
      { formatted_name: "Color", formatted_value: "Black" },
    ] } };
    expect(keychainColorsFor(item)).toEqual({ nameColor: "Pink", backingColor: "Black", nameColorSpecified: true });
  });

  it("reads Amazon customization fields too", () => {
    const item = { source: { colorName: "", personalizationResponses: [
      { name: "Text Color", value: "Gold" }, { name: "Backing Color", value: "Navy" },
    ] } };
    expect(keychainColorsFor(item)).toEqual({ nameColor: "Gold", backingColor: "Navy", nameColorSpecified: true });
  });
});

describe("keychain file names", () => {
  it("includes order, design, name and colors, and numbers copies", () => {
    expect(keychainFileName({ orderNumber: "4241446592", designKey: "bat", name: "Mary Ann", nameColor: "White", backingColor: "Glow Green" }))
      .toBe("4241446592_bat_Mary-Ann_White-on-Glow-Green.step");
    expect(keychainFileName({ orderNumber: "114-1234567-7654321", designKey: "name", name: "Zoë", nameColor: "White", backingColor: "Black", copy: 2, copies: 3 }))
      .toBe("114-1234567-7654321_name_Zoe_White-on-Black_copy-2-of-3.step");
  });
});

describe("keychain jobs", () => {
  const item = { id: "i1", text: "Jo", source: { orderNumber: "77", listingId: "555", colorName: "Black", quantity: "2" } };

  it("asks for a design until the listing has one", () => {
    expect(keychainJobFor(item).issue).toMatch(/Choose the 3D design/);
  });

  it("builds one file name per copy once the listing has a design", () => {
    const methods = new Map([["listing:555", { productionMethod: "printed", keychainDesign: "bat" }]]);
    const job = keychainJobFor(item, methods);
    expect(job.issue).toBeNull();
    expect(job.fileNames).toEqual(["77_bat_Jo_White-on-Black_copy-1-of-2.step", "77_bat_Jo_White-on-Black_copy-2-of-2.step"]);
  });

  it("keys Amazon items by SKU", () => {
    const methods = new Map([["sku:KC-BAT", { productionMethod: "printed", keychainDesign: "bat" }]]);
    expect(keychainJobFor({ id: "a", text: "Max", source: { sku: "KC-BAT", listingId: "B0ASIN", orderNumber: "1" } }, methods).designKey).toBe("bat");
  });
});

describe("production method", () => {
  it("uses an unambiguous tag first", () => {
    expect(resolveProductionMethod({ productionTags: ["3d Printed"], listingMethod: "acrylic" }))
      .toMatchObject({ method: "printed", source: "tag", tagState: "tagged" });
  });

  it("falls back to the listing mapping when untagged or tagged both ways", () => {
    expect(resolveProductionMethod({ productionTags: [], listingMethod: "printed" }))
      .toMatchObject({ method: "printed", source: "listing", tagState: "untagged" });
    expect(resolveProductionMethod({ productionTags: ["3d Printed", "Laser Cut Acrylic"], listingMethod: "acrylic" }))
      .toMatchObject({ method: "acrylic", tagState: "conflict" });
  });

  it("asks the operator when there is neither", () => {
    expect(resolveProductionMethod({ productionTags: null })).toMatchObject({ method: null, needsChoice: true, tagState: "unchecked" });
  });
});
