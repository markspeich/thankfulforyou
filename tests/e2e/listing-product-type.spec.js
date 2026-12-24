import { expect, test } from "playwright/test";
import { describeRequirements } from "../../api/_lib/amazon-product-requirements.js";
import { definitionsFor, nameTagSchema } from "../helpers/amazon-schema.js";

const REEL = { packageLengthInches: 2, packageWidthInches: 3, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "Thankful For You", partNumber: "TFY-010", specialFeature: "Personalized", closureType: "Clip", quantity: 500 };
const attempt = (status, action = "validate", values = {}) => ({ id: `${action}-${status}`, sku: "sku", action, status, revision: 1, createdAt: "2026-12-24T00:00:00Z", issues: [], ...values });
const draft = (values = {}) => ({ id: "d1", etsyListingId: "4357670739", revision: 1, title: "Personalized nurse name tag", description: "Description", bullets: ["1", "2", "3", "4", "5"], copyApproved: true, images: [{ id: "i1", url: "https://example.com/image.jpg", selected: true, main: true, approved: true }], amazonProductionDetails: REEL, amazonProduction: { sku: "sku", attempts: [], localIssues: [] }, ...values });
const fieldsFor = (type, options, include) => ({ requirements: describeRequirements(definitionsFor(nameTagSchema(options), type), { include }) });

async function mount(page, current, { readTypes, readFields, respond = (route) => route.abort() } = {}) {
  const reads = { types: [], fields: [] };
  await page.route("**/api/listings?**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("view") === "amazonProductTypes") {
      reads.types.push(query.get("title"));
      return readTypes ? readTypes(route, query) : route.fulfill({ json: { types: [{ name: "NAME_TAG", label: "Name Tag" }, { name: "BADGE_HOLDER", label: "Badge Holder" }] } });
    }
    if (query.get("view") === "amazonProductFields") {
      reads.fields.push(query.get("productType"));
      return readFields ? readFields(route, query) : route.fulfill({ json: fieldsFor(query.get("productType")) });
    }
    return route.fulfill({ json: { offer: { sku: "sku", found: false } } });
  });
  await page.route("**/api/listings", (route) => (["POST", "PATCH"].includes(route.request().method()) ? respond(route, route.request().postDataJSON()) : route.fulfill({ json: { drafts: [current], capabilities: { amazonProduction: true } } })));
  await page.goto("/index.html");
  await page.evaluate(async () => {
    const { createListingsWorkspace } = await import("/src/listings-workspace.js");
    document.body.innerHTML = "<main></main>";
    window.workspace = createListingsWorkspace({ root: document.querySelector("main"), getAccessToken: () => "test-token" });
    await window.workspace.open();
  });
  return reads;
}
const detail = (page, key) => page.locator(`[data-production-detail="${key}"]`);
const amazonField = (page, name) => page.locator(`[data-amazon-attribute="${name}"]`);
const type = (page) => page.getByLabel(/^Product type/);

test("choosing another type shows its Amazon fields, clears reel values, and saves the answers", async ({ page }, testInfo) => {
  let saved = null;
  const reads = await mount(page, draft(), { respond: (route, body) => { saved = body; return route.fulfill({ json: { draft: draft({ revision: 2, ...body.changes }) } }); } });
  await expect(page.getByText("Amazon suggests: Name Tag, Badge Holder.")).toBeVisible();
  expect(reads.types).toEqual(["Personalized nurse name tag"]);
  await expect(detail(page, "closureType")).toHaveValue("Clip");
  await expect(type(page)).toHaveValue("BADGE_HOLDER");
  await detail(page, "packageWeightOunces").fill("2.5");
  await type(page).selectOption("NAME_TAG");
  await expect(type(page)).toBeFocused();
  await expect(amazonField(page, "material")).toBeVisible();
  await expect(detail(page, "closureType")).toHaveCount(0);
  await expect(detail(page, "packageLengthInches")).toHaveValue("");
  await expect(detail(page, "packageWeightOunces")).toHaveValue("2.5");
  await expect(detail(page, "partNumber")).toHaveValue("TFY-4357670739");
  await expect(detail(page, "manufacturer")).toHaveValue("Thankful For You");
  await expect(page.locator("[data-production-issues]")).toContainText("Material: This field is required.");
  await page.screenshot({ path: testInfo.outputPath("name-tag.png"), fullPage: true });
  await amazonField(page, "material").fill("Walnut");
  await expect(page.locator("[data-production-issues]")).not.toContainText("Material");
  await amazonField(page, "is_customizable").selectOption({ label: "Yes" });
  for (const [key, value] of [["packageLengthInches", "4"], ["packageWidthInches", "3"], ["packageHeightInches", "1"]]) await detail(page, key).fill(value);
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator("[data-product-panel]").screenshot({ path: testInfo.outputPath("name-tag-phone.png") });
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Saved draft", { exact: true })).toBeVisible();
  expect(saved.changes.amazonProductionDetails).toMatchObject({ productType: "NAME_TAG", closureType: "", packageLengthInches: 4, packageWeightOunces: 2.5, attributes: { material: { value: "Walnut" }, is_customizable: { value: "true" } } });
  await expect(amazonField(page, "material")).toHaveValue("Walnut");
  await type(page).selectOption("BADGE_HOLDER");
  await expect(detail(page, "closureType")).toHaveValue("Clip");
  await expect(detail(page, "packageLengthInches")).toHaveValue("4");
});

test("validation stops at the first missing Amazon field, then shows a field Amazon asks for afterwards", async ({ page }) => {
  const tag = { ...REEL, productType: "NAME_TAG", closureType: "", specialFeature: "" };
  const answers = { material: { value: "Walnut" }, is_customizable: { value: "true" }, number_of_items: { value: "1" }, attachment: { "type.value": "magnet" } };
  let asked = false; const posts = [];
  await mount(page, draft({ amazonProductionDetails: { ...tag, attributes: { ...answers, material: {} } } }), {
    readFields: (route) => route.fulfill({ json: fieldsFor("NAME_TAG", {}, asked ? ["color"] : []) }),
    respond: (route, body) => {
      if (body.changes) return route.fulfill({ json: { draft: draft(body.changes) } });
      posts.push(body.action); asked = true;
      return route.fulfill({ json: { draft: draft({ amazonProductionDetails: { ...tag, attributes: answers }, amazonProduction: { sku: "sku", localIssues: [], attempts: [attempt("invalid", "validate", { issues: [{ severity: "ERROR", message: "Color is required.", attributeNames: ["color"] }] })] } }) } });
    },
  });
  await expect(amazonField(page, "material")).toBeVisible();
  const validate = page.getByRole("button", { name: "Validate with Amazon" });
  await validate.click();
  await expect(page.getByRole("dialog")).toContainText("highlighted");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(amazonField(page, "material")).toBeFocused();
  await expect(amazonField(page, "material")).toHaveAttribute("aria-invalid", "true");
  expect(posts).toEqual([]);
  await amazonField(page, "material").fill("Walnut");
  await expect(amazonField(page, "material")).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Save draft" }).click();
  await validate.click();
  await expect(page.getByRole("dialog")).toContainText("Color is required.");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(amazonField(page, "color")).toHaveAttribute("aria-invalid", "true");
});

test("a badge reel keeps its fields and can be validated when Amazon's answers fail to load", async ({ page }) => {
  let failing = true;
  const reads = await mount(page, draft(), {
    readTypes: (route) => route.fulfill({ status: 502, json: { error: "No suggestions now." } }),
    readFields: (route, query) => (failing ? route.fulfill({ status: 502, json: { error: "No fields now." } }) : route.fulfill({ json: fieldsFor(query.get("productType")) })),
    respond: (route) => route.fulfill({ json: { draft: draft({ amazonProduction: { sku: "sku", localIssues: [], attempts: [attempt("checked")] } }) } }),
  });
  await expect(page.getByText("No suggestions now.")).toBeVisible();
  await expect(page.getByText("No fields now.")).toBeVisible();
  await expect(page.locator("[data-production-issues]")).toBeHidden();
  await page.getByRole("button", { name: "Validate with Amazon" }).click();
  await expect(page.getByRole("dialog")).toContainText("validation passed");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.getByRole("button", { name: "Create inactive Amazon listing", exact: true })).toBeEnabled();
  failing = false;
  await page.getByRole("button", { name: "Load Amazon's fields again" }).click();
  await expect(page.getByText("No fields now.")).toHaveCount(0);
  expect(reads.fields.every((name) => name === "BADGE_HOLDER")).toBe(true);
});

test("another type waits for its fields, and one this page can't show is named", async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await mount(page, draft({ amazonProductionDetails: { ...REEL, productType: "NAME_TAG" } }), {
    readFields: async (route) => { await gate; return route.fulfill({ json: fieldsFor("NAME_TAG", { properties: { layered: { title: "Layered", type: "object" } }, required: ["layered"] }) }); },
  });
  const validate = page.getByRole("button", { name: "Validate with Amazon" });
  await validate.click();
  await expect(page.getByRole("dialog")).toContainText("not loaded yet");
  await page.getByRole("button", { name: "OK", exact: true }).click();
  release();
  await expect(page.getByRole("alert")).toContainText('Amazon requires "Layered"');
  await validate.click();
  await expect(page.getByRole("dialog")).toContainText("Seller Central");
});

test("searching for a type keeps the typing place, and a created listing's type is locked", async ({ page }) => {
  let release; let gate = null;
  const reads = await mount(page, draft(), { readTypes: async (route, query) => { if (gate) await gate; return route.fulfill({ json: { types: query.get("title") === "keychain" ? [{ name: "KEYCHAIN", label: "Keychain" }] : [] } }); } });
  await expect(page.getByText("Amazon has no suggestion")).toBeVisible();
  gate = new Promise((resolve) => { release = resolve; });
  const search = page.getByLabel("Find a type by title or words");
  await search.fill("keychain");
  await search.press("Enter");
  await detail(page, "manufacturer").fill("Thankful");
  await page.keyboard.press("ArrowLeft");
  release();
  await expect(page.getByText("Amazon suggests: Keychain.")).toBeVisible();
  await expect(detail(page, "manufacturer")).toBeFocused();
  await page.keyboard.type("X");
  await expect(detail(page, "manufacturer")).toHaveValue("ThankfuXl");
  expect(reads.types).toEqual(["Personalized nurse name tag", "keychain"]);

  await page.unrouteAll();
  const sent = await mount(page, draft({ amazonProduction: { sku: "sku", localIssues: [], attempts: [attempt("accepted", "submit")] } }));
  await expect(page.getByText(/It can't be changed here after the listing is created/)).toBeVisible();
  await expect(type(page)).toHaveCount(0);
  expect(sent).toEqual({ types: [], fields: [] });
});
