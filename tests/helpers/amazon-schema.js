// A small product type schema in the shape Amazon publishes: arrays with one entry per
// marketplace, shared definitions, and known answers listed next to free text.
const refs = { marketplace_id: { $ref: "#/$defs/marketplace_id" }, language_tag: { $ref: "#/$defs/language_tag" } };
const attribute = (title, properties, required = Object.keys(properties), extra = {}) => ({ title, type: "array", minUniqueItems: 1, maxUniqueItems: 1, items: { type: "object", required, properties: { ...properties, marketplace_id: refs.marketplace_id }, additionalProperties: false }, ...extra });
const text = (title, value = {}) => attribute(title, { value: { title, type: "string", maxLength: 100, ...value }, language_tag: refs.language_tag }, ["value", "language_tag"]);
const measure = (title, units) => ({ title, type: "object", required: ["value", "unit"], properties: { value: { title: `${title} Value`, type: "number" }, unit: { title: `${title} Unit`, type: "string", enum: units, enumNames: units.map((unit) => unit.toUpperCase()) } } });
const lengths = ["centimeters", "inches"];

export function nameTagSchema({ properties = {}, required = [] } = {}) {
  return {
    $defs: { marketplace_id: { type: "string", enum: ["ATVPDKIKX0DER"] }, language_tag: { type: "string", enum: ["en_US"] } },
    type: "object",
    required: ["item_name", "brand", "country_of_origin", "material", "is_customizable", "number_of_items", "attachment", "item_package_dimensions", "item_package_weight", "manufacturer", "externally_assigned_product_identifier", ...required],
    properties: {
      item_name: text("Item Name"), brand: text("Brand"), product_description: text("Description"), bullet_point: text("Bullet"), main_product_image_locator: attribute("Image", {}),
      supplier_declared_has_product_identifier_exemption: attribute("Exemption", {}), country_of_origin: text("Country"),
      material: { ...text("Material", { type: undefined, anyOf: [{ type: "string" }, { type: "string", enum: ["acrylic", "metal"], enumNames: ["Acrylic", "Metal"] }] }), description: "What it is made of." },
      is_customizable: attribute("Is Customizable", { value: { type: "boolean", enum: [false, true], enumNames: ["No", "Yes"] } }),
      number_of_items: attribute("Number of Items", { value: { type: "integer" } }),
      attachment: attribute("Attachment", { type: { title: "Attachment Type", type: "array", items: { type: "object", required: ["value"], properties: { value: { title: "Attachment Type", type: "string", enum: ["magnet", "pin"], enumNames: ["Magnet", "Pin"] }, language_tag: refs.language_tag } } } }),
      item_package_dimensions: attribute("Package", { length: measure("Length", lengths), width: measure("Width", lengths), height: measure("Height", lengths) }),
      item_package_weight: attribute("Package Weight", { value: { type: "number" }, unit: { type: "string", enum: ["ounces", "pounds"] } }),
      manufacturer: text("Manufacturer"), part_number: attribute("Part Number", { value: { type: "string" } }),
      color: text("Color"),
      ...properties,
    },
  };
}
export const definitionsFor = (schema, productType = "NAME_TAG") => ({ productType, requirements: "LISTING_PRODUCT_ONLY", attributeNames: Object.keys(schema.properties), schema });
