import { expect, test } from "playwright/test";

const field = (id, label, kind, group, value, values = {}) => ({ id, label, kind, group, value, maxLength: 500, maxItems: 10, ...values });
const fields = () => [
  field("title", "Title", "text", "copy", "Teacher Badge Reel, Personalized", { maxLength: 200 }),
  field("bullets", "Bullet points", "list", "copy", ["Personalized with a name", "Made of plastic"]),
  field("description", "Description", "longText", "copy", "A badge reel for teachers.", { maxLength: 10000 }),
  field("material", "Material", "list", "details", ["Plastic"]), field("theme", "Theme", "list", "details", []),
  field("price", "Regular price", "money", "offer", 1999), field("listPrice", "List price", "money", "offer", null),
  field("salePrice", "Sale price", "money", "offer", null), field("saleStart", "Sale starts", "date", "offer", null), field("saleEnd", "Sale ends", "date", "offer", null), field("quantity", "Quantity", "integer", "offer", 25),
];
const change = (values = {}) => ({
  id: "c1", sku: "TEACH", revision: 1, status: "ready", issues: [], preparedBy: "assistant@example.com", confirmedBy: null, createdAt: "2026-12-24T16:00:00Z", confirmedAt: null, appliedAt: null, needsCustomizationCheck: false,
  changes: [{ field: "bullets", label: "Bullet points", kind: "list", before: ["Personalized with a name", "Made of plastic"], after: ["Personalized with a name", "Made of laser-cut acrylic"] }, { field: "price", label: "Regular price", kind: "money", before: 1999, after: 2199 }], ...values,
});

// A stand-in for the server: `state` is what the listing request returns next.
async function openListing(page, editing = {}, respond = {}) {
  const posts = [];
  const state = { fields: fields(), canConfirm: true, changes: [], ...editing };
  await page.addInitScript(() => { window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = "test-access-token"; });
  await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/batch-session", (route) => route.fulfill({ json: { workspace: { id: "w" }, batch: { id: "b", workspaceId: "w" } } }));
  await page.route("**/api/production-batch**", (route) => route.fulfill({ json: { batch: { id: "b", workspaceId: "w" }, orderItems: [] } }));
  await page.route("**/api/listings**", (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      posts.push(body);
      return respond[body.action](route, state, body);
    }
    if (url.searchParams.get("view") === "amazonConfirmers") return route.fulfill({ json: { members: [{ userId: "m", email: "mark@example.com", canConfirm: true, isYou: true }, { userId: "a", email: "assistant@example.com", canConfirm: false, isYou: false }] } });
    if (url.searchParams.get("view") === "catalog") return route.fulfill({ json: { rows: [], etsyListings: [], sources: [], warnings: [] } });
    return route.fulfill({ json: { listing: { sku: "TEACH", asin: "B0TEST", title: "Teacher Badge Reel, Personalized", productType: "BADGE_HOLDER", buyable: true, regularPriceCents: 1999, listPriceCents: null, salePriceCents: null, saleState: null, quantity: 25, fulfilledByAmazon: false, bullets: ["Personalized with a name", "Made of plastic"], description: "A badge reel for teachers.", images: [], attributes: [], issues: [], suggestions: [], checkedAt: "2026-12-24T18:00:00Z", etsy: null, draftId: null, editing: state } } });
  });
  await page.goto("/listings/amazon%3ATEACH");
  await expect(page.getByRole("heading", { name: "Teacher Badge Reel, Personalized" })).toBeVisible();
  // The startup dialog can cover the page.
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  return { posts, state };
}
const shot = async (page, testInfo, name) => { await page.waitForTimeout(250); await page.screenshot({ path: testInfo.outputPath(`${name}.png`) }); };

test("only edited fields are checked, reviewed side by side, and sent after Confirm", async ({ page }, testInfo) => {
  const { posts } = await openListing(page, {}, {
    prepareAmazonChange: (route, state) => { state.changes = [change()]; return route.fulfill({ json: { changeId: "c1" } }); },
    confirmAmazonChange: (route, state) => { state.changes = [change({ status: "accepted", confirmedBy: "mark@example.com", confirmedAt: "2026-12-24T18:00:00Z" })]; return route.fulfill({ json: { changeId: "c1", status: "accepted" } }); },
  });
  await page.getByRole("button", { name: "Edit listing" }).click();
  await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Review changes" }).click();
  await expect(page.getByRole("alert")).toHaveText("Nothing has changed yet.");
  await page.getByLabel("Bullet point 2").fill("Made of laser-cut acrylic");
  await expect(page.locator("[data-edit-error]")).toBeHidden();
  await page.getByLabel("Regular price (USD)").fill("21.99");
  await shot(page, testInfo, "form");
  await page.getByRole("button", { name: "Review changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Send this change to Amazon?" });
  await expect(dialog.getByRole("row", { name: /Regular price/ })).toContainText("$19.99$21.99");
  await expect(dialog.getByRole("button", { name: "Not now" })).toBeFocused();
  expect(posts).toEqual([{ action: "prepareAmazonChange", amazonSku: "TEACH", fields: { bullets: ["Personalized with a name", "Made of laser-cut acrylic"], price: "21.99" } }]);
  await shot(page, testInfo, "review");
  await dialog.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByText("Amazon accepted the change.")).toBeVisible();
  expect(posts.at(-1)).toEqual({ action: "confirmAmazonChange", id: "c1", revision: 1, confirmAmazonChange: true, customizationReady: false });
  await expect(page.getByText("Sent, not showing yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Check Amazon again" })).toBeVisible();
  await shot(page, testInfo, "sent");
});

test("a list price is set next to the regular price", async ({ page }, testInfo) => {
  const listPrice = change({ changes: [{ field: "listPrice", label: "List price", kind: "money", before: null, after: 1999 }] });
  const { posts } = await openListing(page, {}, { prepareAmazonChange: (route, state) => { state.changes = [listPrice]; return route.fulfill({ json: { changeId: "c1" } }); } });
  await expect(page.locator(".catalog-facts").first()).toContainText("List priceNot set");
  await shot(page, testInfo, "facts");
  await page.getByRole("button", { name: "Edit listing" }).click();
  expect((await page.locator("[data-edit-field]").evaluateAll((nodes) => nodes.map((node) => node.dataset.editField))).join()).toContain("price,listPrice,salePrice");
  await page.getByLabel("List price (USD)").fill("19.99");
  await shot(page, testInfo, "form");
  await page.getByRole("button", { name: "Review changes" }).click();
  await expect(page.getByRole("dialog", { name: "Send this change to Amazon?" }).getByRole("row", { name: /List price/ })).toContainText("Not set$19.99");
  expect(posts[0].fields).toEqual({ listPrice: "19.99" });
  await shot(page, testInfo, "review");
});

test("a refused edit keeps the form", async ({ page }) => {
  await openListing(page, {}, { prepareAmazonChange: (route) => route.fulfill({ status: 422, json: { error: "The sale price, $99.00, must be lower than the regular price." } }) });
  await page.getByRole("button", { name: "Edit listing" }).click();
  await page.getByLabel("Sale price (USD)").fill("99");
  await page.getByRole("button", { name: "Review changes" }).click();
  await expect(page.getByRole("dialog")).toContainText("must be lower than the regular price");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Sale price (USD)")).toHaveValue("99");
  await expect(page.getByRole("alert")).toContainText("must be lower than the regular price");
});

test("a sign-in without permission saves the change for review and can't confirm", async ({ page }, testInfo) => {
  await openListing(page, { canConfirm: false }, { prepareAmazonChange: (route, state) => { state.changes = [change()]; return route.fulfill({ json: { changeId: "c1" } }); } });
  await page.getByRole("button", { name: "Edit listing" }).click();
  await page.getByLabel("Bullet point 2").fill("Made of laser-cut acrylic");
  await page.getByRole("button", { name: "Review changes" }).click();
  await expect(page.getByText("The change is saved for review. Nothing was sent to Amazon.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "1 change waiting" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  for (const name of ["Review and confirm", "Who can confirm"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
  await shot(page, testInfo, "assistant");
});

test("a waiting change can be edited again, and a changed listing needs a new review", async ({ page }, testInfo) => {
  const { posts } = await openListing(page, { changes: [change()] }, {
    confirmAmazonChange: (route, state) => { state.changes = [change({ revision: 2, needsCustomizationCheck: true })]; return route.fulfill({ status: 409, json: { error: "This listing changed on Amazon after the change was prepared, so nothing was sent." } }); },
    discardAmazonChange: (route, state) => { state.changes = [change({ status: "discarded" })]; return route.fulfill({ json: { changeId: "c1" } }); },
  });
  await shot(page, testInfo, "waiting");
  await page.getByRole("button", { name: "Review and confirm" }).click();
  await page.getByRole("button", { name: "Confirm and send" }).click();
  await expect(page.getByRole("dialog")).toContainText("nothing was sent");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Review and confirm" }).click();
  const dialog = page.getByRole("dialog", { name: "Send this change to Amazon?" });
  await expect(dialog.getByRole("button", { name: "Confirm and send" })).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await expect(dialog.getByRole("button", { name: "Confirm and send" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Regular price (USD)")).toHaveValue("21.99");
  await expect(page.getByLabel("Bullet point 2")).toHaveValue("Made of laser-cut acrylic");
  expect(posts.map((post) => post.action)).toEqual(["confirmAmazonChange", "discardAmazonChange"]);
});

test("a sale is set with its dates, and removed in one click", async ({ page }, testInfo) => {
  const sale = (before, after) => ["Sale price", "Sale starts", "Sale ends"].map((label, index) => ({ field: ["salePrice", "saleStart", "saleEnd"][index], label, kind: index ? "date" : "money", before: before[index], after: after[index] }));
  const none = [null, null, null];
  const planned = [1599, "2026-12-26", "2027-01-02"];
  const { posts, state } = await openListing(page, {}, { prepareAmazonChange: (route, current, { fields: sent }) => { current.changes = [change({ changes: sent.salePrice ? sale(none, planned) : sale(planned, none) })]; return route.fulfill({ json: { changeId: "c1" } }); } });
  await page.getByRole("button", { name: "Edit listing" }).click();
  await expect(page.getByRole("button", { name: "Remove sale" })).toHaveCount(0);
  await page.getByLabel("Sale price (USD)").fill("15.99");
  await page.getByLabel("Sale starts").fill("2026-12-26");
  await page.getByLabel("Sale ends").fill("2027-01-02");
  await shot(page, testInfo, "sale-form");
  await page.getByRole("button", { name: "Review changes" }).click();
  expect(posts.at(-1).fields).toEqual({ salePrice: "15.99", saleStart: "2026-12-26", saleEnd: "2027-01-02" });
  const dialog = page.getByRole("dialog", { name: "Send this change to Amazon?" });
  await expect(dialog.getByRole("row", { name: /Sale ends/ })).toContainText("Not setJanuary 2, 2027");
  await shot(page, testInfo, "sale-review");
  await dialog.getByRole("button", { name: "Not now" }).click();
  state.fields = state.fields.map((entry) => ({ ...entry, value: { salePrice: planned[0], saleStart: planned[1], saleEnd: planned[2] }[entry.id] ?? entry.value }));
  await page.reload();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Edit listing" }).click();
  await expect(page.getByLabel("Sale starts")).toHaveValue("2026-12-26");
  await page.getByRole("button", { name: "Remove sale" }).click();
  await expect(page.getByLabel("Sale price (USD)")).toBeFocused();
  await page.getByRole("button", { name: "Review changes" }).click();
  expect(posts.at(-1).fields).toEqual({ salePrice: "", saleStart: "", saleEnd: "" });
  await expect(dialog.getByRole("row", { name: /Sale price/ })).toContainText("$15.99Not set");
});

test("permissions can be set", async ({ page }) => {
  await openListing(page, {}, {
    setAmazonConfirmer: (route) => route.fulfill({ status: 500, json: { error: "Could not save." } }),
  });
  await page.getByRole("button", { name: "Who can confirm" }).click();
  const dialog = page.getByRole("dialog", { name: "Who can confirm Amazon changes" });
  await expect(dialog.getByLabel("mark@example.com (you)")).toBeDisabled();
  await dialog.getByLabel("assistant@example.com").click();
  await expect(page.getByText("Could not save.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.getByLabel("assistant@example.com")).not.toBeChecked();
});

test("the form and the comparison fit a phone", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await openListing(page, { changes: [change()] });
  await page.getByRole("button", { name: "Review and confirm" }).click();
  await shot(page, testInfo, "phone-review");
  await page.getByRole("button", { name: "Not now" }).click();
  await page.getByRole("button", { name: "Edit listing" }).click();
  await shot(page, testInfo, "phone-form");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
