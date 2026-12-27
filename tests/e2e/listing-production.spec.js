import { expect, test } from "playwright/test";
const attempt = (status, action = "validate", revision = 1) => ({ id: `${action}-${status}`, sku: 'test-sku', action, status, revision, createdAt: "2026-09-17T00:00:00Z", issues: [] });
const productionDetails = { packageLengthInches: 3, packageWidthInches: 2, packageHeightInches: 1, packageWeightOunces: 1.1, manufacturer: "Thankful For You", partNumber: "TFY-4357670739", specialFeature: "Personalized", closureType: "Clip" };
const draft = (attempts = [], revision = 1) => ({ id: "prod-test", revision, title: "Badge", description: "Description", bullets: ["One", "Two", "Three", "Four", "Five"], copyApproved: true, images: [{ id: "i1", url: "https://example.com/image.jpg", selected: true, main: true, approved: true }], amazonProductionDetails: productionDetails, amazonProduction: { sku: "test-sku", attempts, localIssues: [] } });
async function mount(page, current, respond) {
 await page.route("**/api/listings", route => ["POST", "PATCH"].includes(route.request().method()) ? respond(route) : route.fulfill({ json: { drafts: [current], capabilities: { amazonProduction: true } } }));
 await page.goto("/index.html");
 await page.evaluate(async () => { const { createListingsWorkspace } = await import("/src/listings-workspace.js"); document.body.innerHTML = '<main></main>'; window.workspace = createListingsWorkspace({ root: document.querySelector('main'), getAccessToken: () => 'test-token' }); await window.workspace.open(); });
}
test("production validation working and success; creation requires confirmation and reports acceptance", async ({ page }) => {
 let release; let count = 0;
 await mount(page, draft(), async route => {
  count++;
  const body = route.request().postDataJSON();
  if (body.action === 'validateAmazonProduction') { await new Promise(resolve => { release = resolve; }); return route.fulfill({ json: { draft: draft([attempt('checked')]) } }); }
  expect(body).toMatchObject({ action: 'submitAmazonProduction', confirmProduction: true, revision: 1 });
  return route.fulfill({ json: { draft: draft([attempt('checked'), attempt('accepted','submit')]) } });
 });
 await expect(page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true })).toBeDisabled();
 await page.getByRole('button', { name: 'Validate with Amazon', exact: true }).click();
 await expect(page.getByRole('dialog')).toContainText('Validating with Amazon');
 release();
 await expect(page.getByRole('dialog')).toContainText('validation passed');
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true }).click();
 await page.getByRole('button', { name: 'Cancel', exact: true }).click();
 expect(count).toBe(1);
 await page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true }).click();
 await page.getByRole('button', { name: 'Create inactive listing', exact: true }).click();
 await expect(page.getByRole('dialog')).toContainText('does not yet confirm an inactive listing');
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await expect(page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true })).toBeDisabled();
 await expect(page.getByRole('button', { name: 'Check Amazon status', exact: true })).toBeEnabled();
});
test('production remote validation errors appear in dialog and field', async ({ page }) => {
 const invalid = { ...attempt('invalid'), issues: [{ severity: 'ERROR', message: 'Description too long. Shorten it.', attributeNames: ['product_description'] }] };
 await mount(page, draft(), route => route.fulfill({ json: { draft: draft([invalid]) } }));
 await page.getByRole('button', { name: 'Validate with Amazon', exact: true }).click();
 await expect(page.getByRole('dialog')).toContainText('Description too long');
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await expect(page.locator('[data-field=description]')).toHaveAttribute('aria-invalid','true');
 await page.locator('[data-field=description]').fill('Shortened description');
 await expect(page.locator('[data-field=description]')).not.toHaveAttribute('aria-invalid','true');
});
test('stale revision cannot submit and HTTP failure recovers', async ({ page }) => {
 await mount(page, draft([attempt('checked')],2), route => route.fulfill({ status: 503, json: { error: 'Amazon unavailable. Retry later.' } }));
 await expect(page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true })).toBeDisabled();
 await page.getByRole('button', { name: 'Validate with Amazon', exact: true }).click();
 await expect(page.getByRole('dialog')).toContainText('Amazon unavailable');
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await expect(page.getByRole('button', { name: 'Validate with Amazon', exact: true })).toBeEnabled();
});
test('production facts save with the draft and stale validation does not unlock creation', async ({ page }) => {
 let saved = null;
 await mount(page, draft([attempt('checked')]), route => {
  const body = route.request().postDataJSON();
  if (route.request().method() === 'PATCH') {
   saved = body;
   return route.fulfill({ json: { draft: { ...draft([attempt('checked')], 2), amazonProductionDetails: body.changes.amazonProductionDetails } } });
  }
  return route.fulfill({ json: { draft: draft() } });
 });
 await expect(page.getByRole('heading', { name: 'Amazon production details' })).toBeVisible();
 await page.locator('[data-production-detail="manufacturer"]').fill('Thankful For You LLC');
 await expect(page.getByRole('button', { name: 'Validate with Amazon', exact: true })).toBeDisabled();
 await page.getByRole('button', { name: 'Save draft', exact: true }).click();
 await expect.poll(() => saved).not.toBeNull();
 expect(saved.changes.amazonProductionDetails).toMatchObject({ manufacturer: 'Thankful For You LLC', packageWeightOunces: 1.1 });
 await expect(page.locator('[data-production-detail="manufacturer"]')).toHaveValue('Thankful For You LLC');
 await expect(page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true })).toBeDisabled();
});
test('missing production facts block validation locally and recover field errors', async ({ page }) => {
 let apiCalls = 0;
 await mount(page, { ...draft(), amazonProductionDetails: { ...productionDetails, manufacturer: '' } }, route => {
  apiCalls++;
  return route.fulfill({ json: { draft: draft() } });
 });
 const manufacturer = page.locator('[data-production-detail="manufacturer"]');
 await page.getByRole('button', { name: 'Validate with Amazon', exact: true }).click();
 await expect(page.getByRole('dialog')).toContainText('highlighted Amazon production details');
 expect(apiCalls).toBe(0);
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await expect(manufacturer).toHaveAttribute('aria-invalid', 'true');
 await expect(manufacturer).toBeFocused();
 await manufacturer.fill('Thankful For You');
 await expect(manufacturer).not.toHaveAttribute('aria-invalid', 'true');
});
test('a listing with several Etsy SKUs needs one chosen, and validation counts only for that SKU', async ({ page }, testInfo) => {
 const several = attempts => { const value = draft(attempts); return { ...value, amazonProduction: { ...value.amazonProduction, sku: '', skuChoices: ['BAT', 'PUMPKIN'] } }; };
 const bodies = [];
 await mount(page, several([]), route => { bodies.push(route.request().postDataJSON()); return route.fulfill({ json: { draft: several([{ ...attempt('checked'), sku: 'PUMPKIN' }]) } }); });
 const create = page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true });
 await page.getByRole('button', { name: 'Validate with Amazon', exact: true }).click();
 await expect(page.getByRole('dialog')).toContainText('Choose the Amazon SKU');
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await page.getByLabel(/Amazon SKU/).selectOption('PUMPKIN');
 await page.screenshot({ path: testInfo.outputPath('sku.png'), fullPage: true });
 await page.getByRole('button', { name: 'Validate with Amazon', exact: true }).click();
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 expect(bodies).toEqual([expect.objectContaining({ action: 'validateAmazonProduction', sku: 'PUMPKIN' })]);
 await expect(create).toBeEnabled();
 await page.getByLabel(/Amazon SKU/).selectOption('BAT');
 await expect(create).toBeDisabled();
});

test('photos on Amazon are replaced only after a preview and confirmation', async ({ page }, testInfo) => {
 const picture = color => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="${color}"/></svg>`)}`;
 const actions = []; let previewStatus = 'invalid';
 const sent = [attempt('accepted', 'submit')];
 await mount(page, draft(sent), route => {
  const body = route.request().postDataJSON(); actions.push(body);
  if (body.action === 'sendAmazonImages') return route.fulfill({ json: { draft: draft([...sent, attempt('accepted', 'submit_images')]), imagePreview: null } });
  const issues = previewStatus === 'invalid' ? [{ severity: 'ERROR', message: 'The photo is too small.', attributeNames: ['main_product_image_locator'] }] : [];
  return route.fulfill({ json: { draft: draft([...sent, { ...attempt(previewStatus, 'validate_images'), issues }]), imagePreview: previewStatus === 'checked' ? { sku: 'test-sku', current: [picture('tomato'), picture('gold'), picture('gray')], next: [{ id: 'i1', url: picture('teal') }, { id: 'i2', url: picture('plum') }] } : null } });
 });
 const open = page.getByRole('button', { name: 'Preview new photos' });
 await open.click();
 await expect(page.getByRole('dialog')).toContainText('The photo is too small.');
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 previewStatus = 'checked';
 await open.click();
 const dialog = page.getByRole('dialog', { name: 'Replace the photos on Amazon?' });
 await expect(dialog.getByRole('button', { name: 'View new photo 1 full screen' })).toBeVisible();
 await expect(dialog).toContainText('Amazon will have 1 photo fewer than now.');
 await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
 await page.waitForTimeout(300);
 await page.screenshot({ path: testInfo.outputPath('photos.png') });
 await page.setViewportSize({ width: 390, height: 780 });
 await expect(dialog.getByRole('button', { name: 'Send photos to Amazon' })).toBeInViewport();
 await page.screenshot({ path: testInfo.outputPath('photos-phone.png') });
 await page.keyboard.press('Escape');
 await expect(open).toBeFocused();
 expect(actions.some(body => body.action === 'sendAmazonImages')).toBe(false);
 await open.click();
 await dialog.getByRole('button', { name: 'Send photos to Amazon' }).click();
 await expect(page.getByRole('dialog')).toContainText('Amazon accepted the photos');
 expect(actions.at(-1)).toMatchObject({ action: 'sendAmazonImages', confirmImages: true, revision: 1 });
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await expect(page.locator('.amazon-sandbox-history')).toContainText('photos sent');
});
test('photos cannot be sent before the listing is on Amazon', async ({ page }) => {
 await mount(page, draft([attempt('checked')]), route => route.abort());
 await expect(page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true })).toBeVisible();
 await expect(page.getByRole('button', { name: 'Preview new photos' })).toHaveCount(0);
});

for (const [connected, name] of [[true, "hidden when Amazon is connected"], [false, "shown when Amazon is not connected"]]) {
  test(`the Amazon connection notice is ${name}`, async ({ page }) => {
    await mount(page, draft());
    await page.route("**/api/listings", (route) => route.fulfill({ json: { drafts: [draft()], capabilities: { amazonProduction: connected } } }));
    await page.evaluate(async () => { window.workspace.reset(); await window.workspace.open(); });
    const notice = page.locator(".listings-status");
    if (connected) await expect(notice).toBeHidden(); else await expect(notice).toHaveText("Amazon is not connected, so this draft cannot be sent to Amazon yet.");
    await page.locator("[data-price]").fill("0");
    await expect(notice).toHaveText("Enter a valid Amazon price.");
    await page.locator("[data-price]").fill("19.99");
    if (connected) await expect(notice).toBeHidden(); else await expect(notice).toContainText("Amazon is not connected");
  });
}

const offerChange = (values = {}) => ({ id: 'c1', revision: 1, status: 'ready', issues: [], needsCustomizationCheck: false, isFirstUnit: true, changes: [{ field: 'price', label: 'Regular price', kind: 'money', before: null, after: 1999 }, { field: 'listPrice', label: 'List price', kind: 'money', before: null, after: 1999 }, { field: 'quantity', label: 'Quantity', kind: 'integer', before: null, after: 1 }, { field: 'condition', label: 'Condition', kind: 'text', before: '', after: 'New' }], ...values });
const offerState = (values = {}) => ({ sku: 'test-sku', found: true, buyable: false, priceCents: null, quantity: null, missing: ['price', 'quantity'], sendsListPrice: true, step: 'first', sendQuantity: 1, needsCustomization: true, problems: [], canConfirm: true, change: null, ...values });
const raiseState = (values = {}) => offerState({ missing: [], sendsListPrice: false, step: 'raise', sendQuantity: 500, priceCents: 1999, quantity: 1, buyable: true, ...values });
const raiseChange = (values = {}) => offerChange({ id: 'c2', needsCustomizationCheck: true, isFirstUnit: false, changes: [{ field: 'quantity', label: 'Quantity', kind: 'integer', before: 1, after: 500 }], ...values });
async function mountOffer(page, first, respond, attempts = [attempt('accepted', 'submit')]) {
 const state = { offer: first, reads: 0, posts: [] };
 await page.route('**/api/listings?view=amazonOffer**', route => { state.reads++; return state.offer.error ? route.fulfill({ status: 502, json: state.offer }) : route.fulfill({ json: { offer: state.offer } }); });
 await mount(page, draft(attempts), route => { const body = route.request().postDataJSON(); state.posts.push(body); return respond(route, body, state); });
 return state;
}
test('one unit is offered first, and the quantity is raised only after the customization tick', async ({ page }, testInfo) => {
 const state = await mountOffer(page, offerState(), (route, body, current) => {
  const raising = current.offer.step === 'raise';
  if (body.action === 'prepareAmazonOffer') { current.offer = raising ? raiseState({ change: raiseChange() }) : offerState({ change: offerChange() }); return route.fulfill({ json: { offer: current.offer } }); }
  current.offer = raising ? raiseState({ step: null, change: raiseChange({ status: 'accepted' }) }) : offerState({ change: offerChange({ status: 'accepted' }) });
  return route.fulfill({ json: { changeId: 'c1', status: 'accepted' } });
 });
 const panel = page.getByRole('region', { name: 'Offer for sale' });
 const start = panel.getByRole('button', { name: 'Offer for sale' });
 await expect(page.getByLabel('Quantity')).toHaveValue('500');
 await expect(panel).toContainText('This sends the price $19.99, the same amount as the list price, and a quantity of 1.');
 await expect(panel).toContainText('starts with 1 unit');
 await page.getByLabel('Quantity').fill('40');
 await expect(start).toBeDisabled();
 await page.getByLabel('Quantity').fill('500');
 await panel.scrollIntoViewIfNeeded();
 await page.screenshot({ path: testInfo.outputPath('panel.png'), fullPage: true });
 await start.click();
 const dialog = page.getByRole('dialog', { name: 'Offer this listing for sale?' });
 await expect(dialog.getByRole('row', { name: /Quantity/ })).toContainText('1');
 await expect(dialog).toContainText('A customer could buy this 1 unit before its customization is set up');
 await expect(dialog.getByRole('checkbox')).toHaveCount(0);
 await expect(dialog.getByRole('button', { name: 'Not now' })).toBeFocused();
 await page.screenshot({ path: testInfo.outputPath('review.png') });
 await page.keyboard.press('Escape');
 await expect(start).toBeFocused();
 expect(state.posts.map(body => body.action)).toEqual(['prepareAmazonOffer']);
 await start.click();
 await dialog.getByRole('button', { name: 'Confirm and send' }).click();
 await expect(page.getByRole('dialog')).toContainText('Once it shows, set up the customization in Seller Central');
 expect(state.posts.at(-1)).toMatchObject({ action: 'confirmAmazonChange', id: 'c1', confirmAmazonChange: true, customizationReady: false });
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await expect(panel).toContainText('does not show them yet');
 await expect(start).toHaveCount(0);

 state.offer = raiseState();
 await panel.getByRole('button', { name: 'Check price and stock' }).click();
 await expect(panel).toContainText('Set up the customization now. A customer could buy this 1 unit');
 await page.screenshot({ path: testInfo.outputPath('waiting.png'), fullPage: true });
 const raise = panel.getByRole('button', { name: 'Raise the quantity to 500' });
 await raise.click();
 const review = page.getByRole('dialog', { name: 'Raise the quantity?' });
 await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeDisabled();
 await review.getByRole('checkbox').check();
 await page.setViewportSize({ width: 390, height: 780 });
 await expect(review.getByRole('button', { name: 'Confirm and send' })).toBeInViewport();
 await page.screenshot({ path: testInfo.outputPath('raise-phone.png') });
 await review.getByRole('button', { name: 'Confirm and send' }).click();
 await expect(page.getByRole('dialog')).toContainText('Amazon accepted the quantity');
 expect(state.posts.at(-1)).toMatchObject({ action: 'confirmAmazonChange', id: 'c2', revision: 1, customizationReady: true });
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await expect(raise).toHaveCount(0);
 state.offer = offerState({ missing: [], step: null, priceCents: 1999, quantity: 500, problems: ['The main photo was rejected.'] });
 await panel.getByRole('button', { name: 'Check price and stock' }).click();
 await expect(panel).toContainText('The main photo was rejected.');
 state.offer = offerState({ missing: [], step: null, priceCents: 1999, quantity: 499, buyable: true });
 await panel.getByRole('button', { name: 'Check price and stock' }).click();
 await expect(panel).toContainText('Customers can buy this listing.');
});
test('a published listing goes straight to the review of its price and first unit', async ({ page }) => {
 const sent = [attempt('accepted', 'submit')];
 const state = await mountOffer(page, { sku: 'test-sku', found: false }, (route, body, current) => {
  if (body.action === 'reconcileAmazonProduction') { current.offer = current.next; return route.fulfill({ json: { draft: draft([...sent, attempt('inactive', 'reconcile')]) } }); }
  return route.fulfill({ json: { offer: offerState({ change: offerChange() }) } });
 }, sent);
 state.next = offerState();
 const check = page.getByRole('button', { name: 'Check Amazon status', exact: true });
 await check.click();
 const review = page.getByRole('dialog', { name: 'Offer this listing for sale?' });
 for (const name of [/^Regular price/, /^List price/]) await expect(review.getByRole('row', { name })).toContainText('$19.99');
 await review.getByRole('button', { name: 'Not now' }).click();
 expect(state.posts.map(body => body.action)).toEqual(['reconcileAmazonProduction', 'prepareAmazonOffer']);
 // Later checks don't raise the quantity by themselves.
 state.next = raiseState();
 await check.click();
 await expect(page.getByRole('dialog')).toContainText('shows what is left to do');
 expect(state.posts).toHaveLength(3);
});
test('someone who cannot confirm only saves the price and quantity for review', async ({ page }) => {
 const state = await mountOffer(page, offerState({ canConfirm: false }), route => route.fulfill({ json: { offer: offerState({ canConfirm: false, change: offerChange() }) } }));
 await page.getByRole('button', { name: 'Offer for sale', exact: true }).click();
 await expect(page.getByRole('dialog')).toContainText('Nothing was sent to Amazon');
 expect(state.posts).toHaveLength(1);
});
test('failures to read or check the price and quantity keep the draft usable', async ({ page }) => {
 const state = await mountOffer(page, { error: 'Amazon is busy. Try again.' }, route => route.fulfill({ status: 422, json: { error: 'Amazon would not accept this change.' } }));
 await expect(page.getByRole('alert')).toHaveText('Amazon is busy. Try again.');
 state.offer = offerState();
 await page.getByRole('button', { name: 'Check price and stock' }).click();
 await page.getByRole('button', { name: 'Offer for sale', exact: true }).click();
 await expect(page.getByRole('dialog')).toContainText('Amazon would not accept this change.');
 await page.getByRole('button', { name: 'OK', exact: true }).click();
 await expect(page.getByRole('button', { name: 'Offer for sale', exact: true })).toBeEnabled();
});
test('a draft that is not on Amazon has no Offer for sale step and reads nothing', async ({ page }) => {
 const state = await mountOffer(page, offerState(), route => route.abort(), [attempt('checked')]);
 await expect(page.getByRole('button', { name: 'Create inactive Amazon listing', exact: true })).toBeVisible();
 await expect(page.getByRole('region', { name: 'Offer for sale' })).toHaveCount(0);
 expect(state.reads).toBe(0);
});
