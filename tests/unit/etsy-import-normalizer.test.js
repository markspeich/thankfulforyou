import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { createAmazonItemEnricher } from "../../api/_lib/amazon-import-enrichment.js";
import { normalizeEtsyTransaction } from "../../api/_lib/etsy-import-normalizer.js";

const capturedFontChoiceTransaction = JSON.parse(readFileSync(
  new URL("../fixtures/etsy-font-choice-transaction.json", import.meta.url),
  "utf8",
));

describe("Etsy transaction normalizer", () => {
  it("creates the imported item contract with text and file personalization", () => {
    const result = normalizeEtsyTransaction({
      receipt: { receipt_id: 1234567890, name: "Buyer", create_timestamp: 10 },
      transaction: { transaction_id: 987, listing_id: 456, quantity: 2, title: "Badge", expected_ship_date: 1783400340, variations: [
        { property_id: 200, formatted_name: "Color", formatted_value: "Teal" },
        { property_id: 54, formatted_name: "Name", formatted_value: "Jamie" },
        { property_id: "54", formatted_name: "Credentials", formatted_value: "RN" },
        { property_id: 54, formatted_name: "Upload", formatted_value: "https://files.test/a" },
      ] },
      image: { url_75x75: "https://image.test/75" }, getPresetIdForListingId: (id) => `preset-${id}`,
    });
    expect(result).toMatchObject({ id: "transaction:987", text: "Jamie\nRN", presetId: "preset-456", source: { orderNumber: "1234567890", transactionId: "987", listingId: "456", colorName: "Teal", quantity: "2", expected_ship_date: 1783400340, shipByDate: "2026-07-06", orderDate: "1970-01-01T00:00:10.000Z", listingImageUrl75x75: "https://image.test/75" } });
    expect(result.source).not.toHaveProperty("customizationNeeded");
    expect(result.source.personalizationResponses).toEqual([
      { kind: "text", name: "Name", value: "Jamie" }, { kind: "text", name: "Credentials", value: "RN" }, { kind: "file", name: "Upload", value: "https://files.test/a" },
    ]);
  });

  it("retains a missing Etsy expected ship date as null", () => {
    const result = normalizeEtsyTransaction({
      receipt: { receipt_id: 123 },
      transaction: { transaction_id: 456, listing_id: 789, variations: [] },
    });

    expect(result.source.expected_ship_date).toBeNull();
    expect(result.source.shipByDate).toBe("");
  });

  it("imports Heart Color as the Etsy item color", () => {
    const result = normalizeEtsyTransaction({
      receipt: { receipt_id: 4159559713 },
      transaction: {
        transaction_id: 987,
        variations: [
          { property_id: 513, formatted_name: "Heart Color", formatted_value: "Pink" },
        ],
      },
    });

    expect(result.source.colorName).toBe("Pink");
  });

  it("imports Pattern as the item color and keeps the listing Text Color", () => {
    // Break caught: order 4241446592 names its backing color "Pattern", which imported as blank.
    const result = normalizeEtsyTransaction({
      receipt: { receipt_id: 4241446592 },
      transaction: {
        transaction_id: 988,
        variations: [
          { property_id: 514, formatted_name: "Pattern", formatted_value: "Leopard" },
          { property_id: 515, formatted_name: "Text Color", formatted_value: "Pink" },
        ],
      },
    });

    expect(result.source.colorName).toBe("Pattern: Leopard");
    expect(result.source.textColorName).toBe("Pink");
  });

  it("prefixes colors from any label containing Pattern, but not from Color labels", () => {
    const fromPatternChoice = normalizeEtsyTransaction({
      receipt: {},
      transaction: { transaction_id: 990, variations: [{ formatted_name: "Pattern Choice", formatted_value: "Cow Print" }] },
    });
    const alreadyPrefixed = normalizeEtsyTransaction({
      receipt: {},
      transaction: { transaction_id: 991, variations: [{ formatted_name: "pattern", formatted_value: "Pattern: Leopard" }] },
    });
    const fromColor = normalizeEtsyTransaction({
      receipt: {},
      transaction: { transaction_id: 992, variations: [
        { formatted_name: "Color", formatted_value: "Pink" },
        { formatted_name: "Pattern", formatted_value: "Leopard" },
      ] },
    });
    const blankPattern = normalizeEtsyTransaction({
      receipt: {},
      transaction: { transaction_id: 993, variations: [{ formatted_name: "Pattern", formatted_value: "" }] },
    });

    expect(fromPatternChoice.source.colorName).toBe("Pattern: Cow Print");
    expect(alreadyPrefixed.source.colorName).toBe("Pattern: Leopard");
    expect(fromColor.source.colorName).toBe("Pink");
    expect(blankPattern.source.colorName).toBe("");
  });

  it.each(["Name Color", "Font Color", "Lettering Colour"])("imports %s as the text color", (label) => {
    // Break caught: order 4295283651 names its text color "Name Color", so Mint was saved as the White default.
    const result = normalizeEtsyTransaction({
      receipt: { receipt_id: 4295283651 },
      transaction: { transaction_id: 5370961325, variations: [
        { property_id: 513, formatted_name: "Heart Color", formatted_value: "Glitter Pink" },
        { property_id: 514, formatted_name: label, formatted_value: "Mint" },
        { property_id: 54, formatted_name: "Personalization", formatted_value: "Jessica" },
      ] },
    });

    expect(result.source.colorName).toBe("Glitter Pink");
    expect(result.source.textColorName).toBe("Mint");
    expect(result.text).toBe("Jessica");
  });

  it("does not read a name tag's own color as the text color", () => {
    const result = normalizeEtsyTransaction({
      receipt: {},
      transaction: { transaction_id: 994, variations: [{ formatted_name: "Name Tag Color", formatted_value: "Pink" }] },
    });

    expect(result.source.textColorName).toBe("");
  });

  it("leaves text color blank when the listing does not specify one", () => {
    const result = normalizeEtsyTransaction({
      receipt: {},
      transaction: { transaction_id: 989, variations: [{ formatted_name: "Color", formatted_value: "White Marble" }] },
    });

    expect(result.source.textColorName).toBe("");
  });

  it("supports renamed questions/dropdowns, excludes ordinary variations, and cleans imported text", () => {
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
      { property_id: "54", formatted_name: "Who is this for?", formatted_value: "JosÃ© &amp; Ana" },
      { property_id: 54, formatted_name: "Badge choice", formatted_value: "PICU" },
      { property_id: 20, formatted_name: "Font", formatted_value: "Skywalk" },
    ] } });
    expect(result.text).toBe("José & Ana\nPICU");
    expect(result.source.variations).toHaveLength(3);
  });

  it("allows missing, blank, or URL-only Etsy personalization without requesting review", () => {
    for (const variations of [
      [],
      [{ property_id: 54, formatted_name: "Name", formatted_value: " " }],
      [{ property_id: 54, formatted_name: "Upload", formatted_value: "https://x.test/a" }],
    ]) {
      const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: 1, variations } });
      expect(result.text).toBe("");
      expect(result.source).not.toHaveProperty("customizationNeeded");
    }
  });

  it("classifies captured Etsy font dropdown selections without adding them to design text", () => {
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: capturedFontChoiceTransaction });

    expect(result.text).toBe("CPL EDWARDS");
    expect(result.source.badgeReelTypeId).toBe("swivel-alligator");
    expect(result.source.customerFontSelections).toEqual([{ lineIndex: 0, name: "Candlepin" }]);
    expect(result.source.variations).toEqual([
      {
        property_id: 514,
        value_id: 114393148710,
        formatted_name: "Badge Reel",
        formatted_value: "Swivel Alligator",
      },
      {
        property_id: 513,
        value_id: 52625096996,
        formatted_name: "Color",
        formatted_value: "Pink",
      },
      {
        property_id: 54,
        value_id: null,
        formatted_name: "Personalization",
        formatted_value: "CPL EDWARDS",
      },
      {
        property_id: 54,
        value_id: 1463105574344,
        formatted_name: "Font Choice",
        formatted_value: "Candlepin",
      },
    ]);
  });

  it("leaves the canonical badge-reel type unset when the first Etsy selection is unrecognized or malformed", () => {
    // Break caught: a later recognized selection overrides the first marketplace variation, or invalid values fail import.
    for (const formatted_value of ["Unknown Clip", " ", 42]) {
      const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
        { formatted_name: "Badge Reel", formatted_value },
        { formatted_name: "Badge Reel Type", formatted_value: "Swivel Alligator" },
      ] } });

      expect(result.source).not.toHaveProperty("badgeReelTypeId");
      expect(result.source.variations).toEqual([
        { property_id: undefined, value_id: undefined, formatted_name: "Badge Reel", formatted_value },
        { property_id: undefined, value_id: undefined, formatted_name: "Badge Reel Type", formatted_value: "Swivel Alligator" },
      ]);
    }
  });

  it("leaves the canonical badge-reel type unset when Etsy variations have no badge-reel field", () => {
    // Break caught: absent marketplace fields invent a canonical badge-reel type.
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
      { formatted_name: "Color", formatted_value: "Teal" },
    ] } });

    expect(result.source).not.toHaveProperty("badgeReelTypeId");
    expect(result.source.variations).toEqual([
      { property_id: undefined, value_id: undefined, formatted_name: "Color", formatted_value: "Teal" },
    ]);
  });

  it("retains non-font dropdown and font-labeled free-text responses as design text", () => {
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
      { property_id: 54, formatted_name: "Badge Choice", formatted_value: "PICU", value_id: "badge-choice" },
      { property_id: 54, formatted_name: "Font notes", formatted_value: "Use block letters", value_id: null },
    ] } });

    expect(result.text).toBe("PICU\nUse block letters");
    expect(result.source).not.toHaveProperty("customerFontSelections");
  });

  it("does not classify empty or URL-valued font dropdown responses as customer font selections", () => {
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
      { property_id: 54, formatted_name: "Font Choice", formatted_value: " ", value_id: 100 },
      { property_id: 54, formatted_name: "Font Choice", formatted_value: "https://files.test/font", value_id: 101 },
      { property_id: 54, formatted_name: "Personalization", formatted_value: "Avery", value_id: null },
    ] } });

    expect(result.text).toBe("Avery");
    expect(result.source).not.toHaveProperty("customerFontSelections");
  });

  it("reads a font offered as a regular listing option rather than a personalization question", () => {
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
      { property_id: 513, formatted_name: "Color", formatted_value: "Glitter Teal", value_id: 91294869186 },
      { property_id: 514, formatted_name: "Font", formatted_value: "Lemon Cake", value_id: 155512812097 },
      { property_id: 54, formatted_name: "Personalization", formatted_value: "Jeanne", value_id: null, question_id: 1463215352328 },
    ] } });

    expect(result.text).toBe("Jeanne");
    expect(result.source.colorName).toBe("Glitter Teal");
    expect(result.source.customerFontSelections).toEqual([{ lineIndex: 0, name: "Lemon Cake" }]);
    expect(result.etsyImportDiagnostics.variations).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Font", classification: "font_selection", reason: "font_listing_option" }),
    ]));
  });

  it("does not treat a Font Color listing option as a font choice", () => {
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
      { property_id: 514, formatted_name: "Font Color", formatted_value: "White", value_id: 7 },
      { property_id: 54, formatted_name: "Personalization", formatted_value: "Avery", value_id: null },
    ] } });

    expect(result.source).not.toHaveProperty("customerFontSelections");
  });

  it("maps line-labeled customer font dropdowns to their explicit zero-based design lines", () => {
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
      { property_id: 54, formatted_name: "Name", formatted_value: "Maria", value_id: null },
      { property_id: 54, formatted_name: "Credentials", formatted_value: "RN", value_id: null },
      { property_id: 54, formatted_name: "Font Choice Line 2", formatted_value: "Somekind", value_id: "font-2" },
      { property_id: 54, formatted_name: "Font Choice Line 1", formatted_value: "Skywalk", value_id: "font-1" },
      { property_id: 54, formatted_name: "Font Choice Line 3", formatted_value: "Unmatched Font", value_id: "font-3" },
    ] } });

    expect(result.text).toBe("Maria\nRN");
    expect(result.source.customerFontSelections).toEqual([
      { lineIndex: 0, name: "Skywalk" },
      { lineIndex: 1, name: "Somekind" },
      { lineIndex: 2, name: "Unmatched Font" },
    ]);
    expect(result.etsyImportDiagnostics).toEqual(expect.objectContaining({
      schemaVersion: 1,
      fontSelections: [
        { selectionIndex: 0, name: "Somekind", lineIndex: 1, outcome: "paired", mappingSource: "label_line_number", labelLineNumber: 2 },
        { selectionIndex: 1, name: "Skywalk", lineIndex: 0, outcome: "paired", mappingSource: "label_line_number", labelLineNumber: 1 },
        { selectionIndex: 2, name: "Unmatched Font", lineIndex: 2, outcome: "stored_without_design_line", mappingSource: "label_line_number", labelLineNumber: 3 },
      ],
    }));
    expect(result.etsyImportDiagnostics.variations).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Name", classification: "design_text", reason: "text_personalization" }),
      expect.objectContaining({ name: "Font Choice Line 2", classification: "font_selection", reason: "font_dropdown" }),
    ]));
  });

  it("preserves an explicit Etsy font selection when its numbered line has no design text", () => {
    const result = normalizeEtsyTransaction({ receipt: {}, transaction: { transaction_id: "1", variations: [
      { property_id: 54, formatted_name: "Personalization", formatted_value: "Kiara  MA", value_id: null },
      { property_id: 54, formatted_name: "Font Choice Line 1", formatted_value: "Quincy", value_id: "font-1" },
      { property_id: 54, formatted_name: "Font Choice Line 2", formatted_value: "Super Boy", value_id: "font-2" },
    ] } });

    expect(result.text).toBe("Kiara  MA");
    expect(result.source.customerFontSelections).toEqual([
      { lineIndex: 0, name: "Quincy" },
      { lineIndex: 1, name: "Super Boy" },
    ]);
    expect(result.etsyImportDiagnostics.fontSelections).toEqual([
      { selectionIndex: 0, name: "Quincy", lineIndex: 0, outcome: "paired", mappingSource: "label_line_number", labelLineNumber: 1 },
      { selectionIndex: 1, name: "Super Boy", lineIndex: 1, outcome: "stored_without_design_line", mappingSource: "label_line_number", labelLineNumber: 2 },
    ]);
  });

  it("applies a general Etsy font to every nonblank text line", () => {
    const result = normalizeEtsyTransaction({ transaction: { variations: [
      { property_id: 54, formatted_name: "Personalization", formatted_value: "Jamie\n\nRN\nBSN" },
      { property_id: 54, value_id: 123, formatted_name: "Font Choice", formatted_value: "Skywalk" },
    ] } });
    expect(result.text).toBe("Jamie\nRN\nBSN");
    const enrich = createAmazonItemEnricher({
      presetSnapshot: { presets: [{ id: "preset", lineDefaults: { fontId: "candlepin", bridgeMm: 0.5 } }] },
      fontOptions: [{ id: "skywalk", displayName: "Skywalk" }],
    });
    expect(enrich(result).settings.lines).toEqual([
      { fontId: "skywalk", bridgeMm: 0.5 },
      { fontId: "skywalk", bridgeMm: 0.5 },
      { fontId: "skywalk", bridgeMm: 0.5 },
    ]);

    expect(result.source.customerFontSelections).toEqual([
      { lineIndex: 0, name: "Skywalk" },
      { lineIndex: 1, name: "Skywalk" },
      { lineIndex: 2, name: "Skywalk" },
    ]);
  });

  it.each([false, true])("gives numbered fonts precedence over a general choice (reverse: %s)", (reverse) => {
    const fonts = [
      { property_id: 54, value_id: 123, formatted_name: "Font Choice", formatted_value: "Skywalk" },
      { property_id: 54, value_id: 456, formatted_name: "Font Choice Line 2", formatted_value: "Somekind" },
    ];
    const result = normalizeEtsyTransaction({ transaction: { variations: [
      { property_id: 54, formatted_name: "Personalization", formatted_value: "Jamie\nRN\nBSN" },
      ...(reverse ? fonts.reverse() : fonts),
    ] } });
    expect(result.source.customerFontSelections).toEqual([
      { lineIndex: 0, name: "Skywalk" },
      { lineIndex: 1, name: "Somekind" },
      { lineIndex: 2, name: "Skywalk" },
    ]);
  });
});
