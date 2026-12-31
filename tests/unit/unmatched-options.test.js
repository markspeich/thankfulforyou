import { describe, expect, it } from "vitest";
import { normalizeShipStationItem } from "../../api/_lib/amazon-customization-normalizer.js";
import { unmatchedOptionsForRow } from "../../api/_lib/unmatched-options.js";
import { buildSnapshotFromProductionBatchRows } from "../../api/_lib/production-batch-mapper.js";
import { unmatchedKeychainOptions } from "../../src/keychains/keychain-orders.js";

const variation = (formatted_name, formatted_value, property_id = 513, value_id = 1) => ({ formatted_name, formatted_value, property_id, value_id });
const nameTag = [
  variation("Text Color", "White"),
  variation("Pattern", "Blue Stripes", 514),
  variation("Badge Shape", "Rectangle", 516),
  variation("Personalization", "KRISSY", 54, null),
  variation("Font Choice", "Candlepin", 54, 7),
];
const asDiagnostics = (variations) => ({ variations: variations.map((entry) => ({
  propertyId: String(entry.property_id), valueId: entry.value_id && String(entry.value_id), name: entry.formatted_name, value: entry.formatted_value,
})) });

describe("unmatched customer options", () => {
  it("lists only the Etsy choice no field uses", () => {
    expect(unmatchedOptionsForRow({ source_json: { variations: nameTag } })).toEqual([{ name: "Badge Shape", value: "Rectangle" }]);
  });

  it("still finds it after a batch save dropped the variations", () => {
    const orderItem = { id: "item-1", source_json: { colorName: "Pattern: Blue Stripes" }, etsy_import_diagnostics: asDiagnostics(nameTag) };
    const snapshot = buildSnapshotFromProductionBatchRows({
      batch: { id: "batch-1" }, batchItems: [{ order_item_id: "item-1", batch_position: 0 }], orderItems: [orderItem],
      designs: [{ id: "design-1", order_item_id: "item-1" }],
    });
    expect(snapshot.orderItems[0].unmatchedOptions).toEqual([{ name: "Badge Shape", value: "Rectangle" }]);
    expect(JSON.stringify(snapshot)).not.toContain("propertyId");
  });

  it("keeps a second color, an unknown reel type and an uploaded file; drops a known reel type", () => {
    const variations = [
      variation("Color", "Teal"), variation("Pattern", "Dots"), variation("Badge Reel", "Magnet"),
      variation("Photo", "https://files.test/a", 54, null), variation("Notes", "", 54, null),
    ];
    expect(unmatchedOptionsForRow({ source_json: { variations } }).map(({ name }) => name)).toEqual(["Pattern", "Badge Reel", "Photo"]);
    expect(unmatchedOptionsForRow({ source_json: { variations: [variation("Badge Reel", "Belt Clip")] } })).toEqual([]);
  });

  it("lists unused Amazon choices saved by the import", () => {
    const text = (label, value) => ({ customizationType: "TextPrinting", label, text: value });
    const option = (label, optionValue) => ({ customizationType: "Options", label, optionValue });
    const areas = [text("Name", "Ada"), option("Name Font", "Skywalk"), option("Color", "Pink"), option("Badge Reel Type", "Belt Clip"), option("Badge Shape", "Oval")];
    const customization = { "version3.0": { customizationInfo: { surfaces: [{ areas }] } } };
    const { source } = normalizeShipStationItem({ item: { external_order_item_id: "1" }, customization });
    expect(unmatchedOptionsForRow({ source_json: source })).toEqual([{ name: "Badge Shape", value: "Oval" }]);
  });

  it("is empty for items without marketplace choices", () => {
    expect(unmatchedOptionsForRow({ source_json: null })).toEqual([]);
  });

  it("leaves out choices the 3D printed page uses itself", () => {
    const unmatchedOptions = [{ name: "Title", value: "RN" }, { name: "Backing Color", value: "Black" }, { name: "Ring", value: "Gold" }];
    expect(unmatchedKeychainOptions({ unmatchedOptions })).toEqual([{ name: "Ring", value: "Gold" }]);
    expect(unmatchedKeychainOptions({})).toEqual([]);
  });
});
