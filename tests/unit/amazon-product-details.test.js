import { describe, expect, it, vi } from "vitest";
import { applyRequirements, describeRequirements } from "../../api/_lib/amazon-product-requirements.js";
import { createListingAmazonProductionService } from "../../api/_lib/listing-amazon-production.js";
import { changeProductType, detailIssues, detailProblems } from "../../src/amazon-product-details.js";
import { definitionsFor, nameTagSchema } from "../helpers/amazon-schema.js";

const reel = { packageLengthInches: 2, packageWidthInches: 3, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "Thankful For You", partNumber: "TFY-010", specialFeature: "Personalized", closureType: "Clip", quantity: 500 };
const tag = {
  ...reel, productType: "NAME_TAG", partNumber: "TFY-99", specialFeature: "", closureType: "", packageLengthInches: 4,
  attributes: { material: { value: "Walnut" }, is_customizable: { value: "true" }, number_of_items: { value: "1" }, attachment: { "type.value": "magnet" } },
};
const MARKETPLACE = { marketplace_id: "ATVPDKIKX0DER" };

describe("changing the product type", () => {
  it("clears reel values nobody edited and keeps the rest", () => {
    expect(changeProductType({ ...reel, packageWeightOunces: 2 }, "NAME_TAG", "99")).toEqual({ ...reel, productType: "NAME_TAG", packageLengthInches: "", packageWidthInches: "", packageHeightInches: "", packageWeightOunces: 2, partNumber: "TFY-99", specialFeature: "", closureType: "" });
  });
  it("gives a badge reel its starting values back, without touching typed ones", () => {
    const other = changeProductType(reel, "NAME_TAG", "99");
    expect(changeProductType(other, "BADGE_HOLDER", "99")).toEqual(reel);
    expect(changeProductType({ ...other, specialFeature: "Magnetic" }, "BADGE_HOLDER", "99").specialFeature).toBe("Magnetic");
    expect(changeProductType({ ...other, packageLengthInches: 2 }, "KEYCHAIN", "99").packageLengthInches).toBe(2);
  });
});

describe("the fields Amazon requires", () => {
  const read = (options, include) => describeRequirements(definitionsFor(nameTagSchema(options)), { include });
  it("lists required fields the app does not fill in, with Amazon's names and answers", () => {
    const { fields, details, unsupported } = read();
    expect(fields.map((field) => field.attribute)).toEqual(["material", "is_customizable", "number_of_items", "attachment"]);
    expect(fields[0]).toMatchObject({ label: "Material", help: "What it is made of.", inputs: [{ path: "value", isClosed: false, options: [{ value: "acrylic", label: "Acrylic" }, { value: "metal", label: "Metal" }] }] });
    expect(fields[1].inputs[0]).toMatchObject({ isClosed: true, options: [{ value: "false", label: "No" }, { value: "true", label: "Yes" }] });
    expect(fields[3].inputs[0]).toMatchObject({ path: "type.value", isClosed: true });
    expect(details.packageLengthInches.required).toBe(true);
    expect(details.partNumber.required).toBe(false);
    // This type has neither, so the page must not ask for them.
    expect(details).not.toHaveProperty("closureType");
    expect(details).not.toHaveProperty("specialFeature");
    expect(unsupported).toEqual([]);
  });
  it("asks for a closure's type when Amazon marks none of its parts as required", () => {
    const { attachment } = nameTagSchema().properties;
    const closure = { ...attachment, title: "Closure", items: { type: "object", properties: { type: { ...attachment.items.properties.type, items: { type: "object", properties: attachment.items.properties.type.items.properties } }, note: { type: "string" } } } };
    const { details, unsupported } = read({ properties: { closure }, required: ["closure"] });
    expect(unsupported).toEqual([]);
    expect(details.closureType).toMatchObject({ required: true, isClosed: true });
  });
  it("shows an optional field once Amazon asks for it or it has an answer", () => {
    expect(read({}, ["color", "unknown_field", "item_name"]).fields.at(-1)).toMatchObject({ attribute: "color", required: false });
  });
  it.each([
    ["several values", { type: "array", minUniqueItems: 2, items: { type: "object", required: ["value"], properties: { value: { type: "string" } } } }],
    ["nothing to fill in", { type: "array", items: { type: "object", properties: { odd: { type: "string" }, even: { type: "string" } } } }],
    ["a broken reference", { type: "array", items: { $ref: "#/$defs/missing" } }],
    ["a reference to itself", { $ref: "#/$defs/loop" }],
  ])("names a required field with %s", (_name, layout) => {
    const schema = nameTagSchema({ properties: { layered: { title: "Layered", ...layout } }, required: ["layered"] });
    schema.$defs.loop = { $ref: "#/$defs/loop" };
    const requirements = describeRequirements(definitionsFor(schema));
    expect(requirements.unsupported).toEqual([{ attribute: "layered", label: "Layered" }]);
    expect(detailProblems(tag, requirements)).toEqual([expect.stringContaining("Seller Central")]);
  });
  it("follows Amazon's conditions, including ones an answer sets off", () => {
    const schema = nameTagSchema({ properties: { parentage_level: { title: "Parentage" }, magnet_type: { ...nameTagSchema().properties.color, title: "Magnet Type" } } });
    const { required } = schema;
    const has = (name, value) => ({ required: [name], properties: { [name]: { contains: { required: ["value"], properties: { value: { enum: [value] } } } } } });
    delete schema.required;
    schema.allOf = [
      { if: has("parentage_level", "parent"), then: { required: ["never"] }, else: { required } },
      { if: { not: { required: ["supplier_declared_has_product_identifier_exemption"] } }, then: { required: ["never"] } },
      { if: { required: ["attachment"], properties: { attachment: { contains: { properties: { type: { contains: { properties: { value: { const: "magnet" } } } } } } } } }, then: { required: ["magnet_type"] } },
      { anyOf: [{ required: ["either"] }, { required: ["or"] }] },
    ];
    const definitions = definitionsFor(schema);
    const payload = { attributes: { supplier_declared_has_product_identifier_exemption: [{ value: true }] } };
    const names = (details) => { const { fields, unsupported } = describeRequirements(definitions, { payload, details }); expect(unsupported).toEqual([]); return fields.map((field) => field.attribute); };
    expect(names(undefined)).toEqual(["material", "is_customizable", "number_of_items", "attachment"]);
    expect(names(tag)).toEqual(["material", "is_customizable", "number_of_items", "attachment", "magnet_type"]);
    expect(describeRequirements(definitions, { payload }).details.packageLengthInches.required).toBe(true);
  });
  it("never sends offer data for a required field, and never blocks a badge reel", () => {
    const schema = nameTagSchema({ properties: { list_price: { title: "List Price", type: "array", items: { type: "object", required: ["value"], properties: { value: { type: "number" } } } } }, required: ["list_price"] });
    expect(describeRequirements(definitionsFor(schema)).unsupported).toHaveLength(1);
    const badge = describeRequirements(definitionsFor(schema, "BADGE_HOLDER"));
    expect(badge).toMatchObject({ details: {}, unsupported: [] });
    expect(detailIssues(reel, badge)).toEqual({});
  });
  it("reports what is missing or not one of Amazon's answers", () => {
    const requirements = read();
    expect(detailIssues(tag, requirements)).toEqual({});
    expect(detailIssues({ ...tag, packageHeightInches: "", attributes: { ...tag.attributes, attachment: { "type.value": "glue" }, number_of_items: { value: "1.5" }, material: {} } }, requirements)).toEqual({
      packageHeightInches: "This field is required.", "material.value": "This field is required.", "number_of_items.value": "Enter a whole number.", "attachment.type.value": "Choose one of Amazon's answers.",
    });
    expect(detailProblems({ ...tag, attributes: { ...tag.attributes, material: {} } }, requirements)).toEqual(["Material: This field is required."]);
  });
  it("builds the structure the schema asks for, with typed values", () => {
    const definitions = definitionsFor(nameTagSchema());
    const { attributes } = applyRequirements({ payload: { attributes: { item_name: [], batteries_required: [{ value: false }] } }, details: tag, definitions, requirements: describeRequirements(definitions) });
    expect(attributes).toEqual({
      item_name: [],
      material: [{ value: "Walnut", language_tag: "en_US", ...MARKETPLACE }], is_customizable: [{ value: true, ...MARKETPLACE }], number_of_items: [{ value: 1, ...MARKETPLACE }],
      attachment: [{ type: [{ value: "magnet", language_tag: "en_US" }], ...MARKETPLACE }],
      item_package_dimensions: [{ length: { value: 4, unit: "inches" }, width: { value: 3, unit: "inches" }, height: { value: 1, unit: "inches" }, ...MARKETPLACE }],
      item_package_weight: [{ value: 1.1, unit: "ounces", ...MARKETPLACE }],
      manufacturer: [{ value: "Thankful For You", language_tag: "en_US", ...MARKETPLACE }], part_number: [{ value: "TFY-99", ...MARKETPLACE }],
    });
  });
});

describe("validating another product type", () => {
  const draft = { id: "d", etsyListingId: "99", revision: 1, title: "Tag", description: "D", bullets: ["1", "2", "3", "4", "5"], copyApproved: true, images: [{ id: "i", url: "https://x.example.com/a.jpg", selected: true, main: true, approved: true }], amazonProductionDetails: tag };
  function setup(attemptsList = []) {
    const client = { definitions: vi.fn(async ({ productType }) => definitionsFor(nameTagSchema(), productType)), preview: vi.fn(async () => ({ status: "VALID", issues: [] })) };
    const attempts = { submittedSku: async () => null, list: async () => attemptsList, claim: vi.fn(async () => ({ id: "a" })), finish: vi.fn() };
    return { client, attempts, service: createListingAmazonProductionService({ attempts, client, configured: () => true, sellerId: () => "s", imageDelivery: { configured: () => true, prepare: async ({ draft: value }) => value }, getEtsySkus: async () => [] }) };
  }
  const validate = (service, details = tag) => service.run({ workspaceId: "w", draft: { ...draft, amazonProductionDetails: details }, action: "validate" });
  it("checks against the chosen type and sends no reel facts", async () => {
    const { service, client, attempts } = setup();
    await validate(service);
    expect(client.definitions).toHaveBeenCalledWith({ productType: "NAME_TAG" });
    const { payload } = client.preview.mock.calls[0][0];
    expect(payload.productType).toBe("NAME_TAG");
    expect(payload.attributes).not.toHaveProperty("closure");
    expect(payload.attributes).not.toHaveProperty("special_feature");
    expect(attempts.finish.mock.calls[0][0]).toMatchObject({ status: "checked", result: { productType: "NAME_TAG" } });
  });
  it("stops with the missing fields, and an answer changes what was checked", async () => {
    const { service, client, attempts } = setup();
    await validate(service, { ...tag, attributes: {} });
    expect(client.preview).not.toHaveBeenCalled();
    expect(attempts.finish.mock.calls[0][0]).toMatchObject({ status: "failed", issues: [{ message: expect.stringContaining("Material: This field is required.") }] });
    await validate(service);
    expect(attempts.claim.mock.calls[0][0].hash).not.toBe(attempts.claim.mock.calls[1][0].hash);
  });
  it("adds the fields Amazon refused the last check for, only for the same type", async () => {
    const attempt = (productType) => ({ action: "validate", result: { productType }, issues: [{ severity: "ERROR", attributeNames: ["color"] }] });
    const names = async (list) => (await setup(list).service.describeProductType({ workspaceId: "w", draft, productType: "NAME_TAG" })).fields.map((field) => field.attribute);
    expect(await names([attempt("NAME_TAG")])).toContain("color");
    expect(await names([attempt("BADGE_HOLDER")])).not.toContain("color");
  });
});
