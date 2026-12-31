import { readFileSync } from "node:fs";
import { expect, test } from "playwright/test";
import { installSeededFontRoute, SEEDED_FONT_RECORDS } from "./font-test-routes.js";
import { applyProductionBatchSaveRequest, buildProductionBatchSaveResponse } from "./production-batch-save-mock.js";

test.describe.configure({ mode: "serial" });

const PRODUCTION_BATCH_REMOTE_RESTORE_TEST_TITLE = "restores the production batch from the backend before stale local cache";
const PRODUCTION_BATCH_CONFLICT_TEST_TITLE = "keeps shared sync enabled on revision conflict";
const PRODUCTION_BATCH_PAGEHIDE_TEST_TITLE = "pagehide keepalive saves even while a shared autosave is in flight";
const PRODUCTION_BATCH_AMAZON_LABEL_TEST_TITLE = "labels imported Amazon orders as Amazon in the production batch editor";
const PRODUCTION_BATCH_AMAZON_FONT_TEST_TITLE = "shows supplied Amazon fonts on the production batch screen";
const PRODUCTION_BATCH_INHERITED_FONT_TEST_TITLE = "inherits an imported line 1 font when splitting text without a line 2 preset font";
const PRODUCTION_BATCH_EMPTY_ALIAS_IMPORT_TEST_TITLE = "applies a loaded alias to the first clipboard import in an empty production batch";
const FONT_ALIAS_DIALOG_TEST_TITLE = "shows marketplace font resolution and an accessible active-font mapping dialog";
const PENDING_SAVE_RESELECT_TEST_TITLE = "preserves listing design edits when returning after Save and Next before analysis finishes";
const SAMPLE_CLIPBOARD_URL = new URL("../../docs/sample-clipboard.txt", import.meta.url);
const AMAZON_CUSTOMIZATION_FIXTURE_URL = new URL("../fixtures/amazon-customization-166136048232641.json", import.meta.url);
const productionBatchSnapshots = new WeakMap();

function getSampleClipboardItemForBatchRow() {
  const payload = JSON.parse(readFileSync(SAMPLE_CLIPBOARD_URL, "utf8"));
  const item = payload.items.find((candidate) => (
    typeof candidate?.listingTitle === "string"
    && candidate.listingTitle.trim()
    && typeof candidate?.listingImageUrl75x75 === "string"
    && candidate.listingImageUrl75x75.trim()
    && typeof candidate?.personalization === "string"
    && candidate.personalization.trim()
  ));

  if (!item) {
    throw new Error("docs/sample-clipboard.txt needs at least one item with a listing title, image, and personalization.");
  }

  return item;
}

function completeButton(page) {
  return page.locator("#captureButton");
}

function completeAndNextButton(page) {
  return page.locator("#completeNextButton");
}

function cancelButton(page) {
  return page.locator("#cancelDesignButton");
}

function copyDesignButton(page) {
  return page.locator("#copyButton");
}

function exportDesignButton(page) {
  return page.locator("#downloadButton");
}

function queueToolsToggle(page) {
  return page.locator(".batch-header .batch-tools-toggle");
}

function editorToolsToggle(page) {
  return page.locator(".editor-tools-toggle");
}

async function openBatchTools(page) {
  const menu = page.locator(".batch-header .batch-tools-menu");
  if (await menu.evaluate((node) => node.hasAttribute("open"))) {
    return;
  }

  await menu.evaluate((node) => {
    node.setAttribute("open", "");
  });
  await expect(menu).toHaveAttribute("open", "");
}

async function clickBatchAction(page, name) {
  await openBatchTools(page);
  await page.evaluate((actionName) => {
    const button = Array.from(document.querySelectorAll(".batch-tools-menu .batch-tool-button, .batch-quick-actions .batch-tool-button"))
      .find((candidate) => candidate.textContent?.includes(actionName));
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error(`Batch action not found: ${actionName}`);
    }
    button.click();
  }, name);
}

async function openEditorTools(page) {
  const menu = page.locator(".editor-tools-menu");
  if (await menu.evaluate((node) => node.hasAttribute("open"))) {
    return;
  }

  await menu.evaluate((node) => {
    node.setAttribute("open", "");
  });
  await expect(menu).toHaveAttribute("open", "");
}

async function clickEditorToolButton(page, selector) {
  await openEditorTools(page);
  await page.evaluate((buttonSelector) => {
    const button = document.querySelector(buttonSelector);
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error(`Editor tool button not found: ${buttonSelector}`);
    }
    button.click();
  }, selector);
}

async function clickButtonBySelector(page, selector) {
  await page.evaluate((buttonSelector) => {
    const button = document.querySelector(buttonSelector);
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error(`Button not found: ${buttonSelector}`);
    }
    button.click();
  }, selector);
}

async function clickOrderItemByText(page, text) {
  await page.evaluate((targetText) => {
    const button = Array.from(document.querySelectorAll("#orderList .order-row .order-item"))
      .find((candidate) => candidate.textContent?.includes(targetText));
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error(`Order item not found: ${targetText}`);
    }
    button.click();
  }, text);
}

async function setDesignText(page, value) {
  await page.evaluate((nextValue) => {
    const input = document.querySelector("#textInput");
    if (!(input instanceof HTMLTextAreaElement)) {
      throw new Error("Design text input not found");
    }
    input.value = nextValue;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

function presetToolsToggle(page) {
  return page.locator(".preset-tools-toggle");
}

async function openPresetTools(page) {
  const menu = page.locator(".preset-tools-menu");
  if (await menu.evaluate((node) => node.hasAttribute("open"))) {
    return;
  }

  await presetToolsToggle(page).click();
  await expect(menu).toHaveAttribute("open", "");
}

async function clickPresetAction(page, name) {
  await openPresetTools(page);
  await page.getByRole("button", { name }).click();
}

async function confirmBatchDialog(page, expectedTitle) {
  const dialog = page.locator("#confirmationDialog");

  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#confirmationDialogTitle")).toHaveText(expectedTitle);
  await dialog.locator("#confirmationDialogConfirmButton").click();
  await expect(dialog).not.toBeVisible();
}

async function readPressedStateStyles(locator) {
  return locator.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      color: style.color,
      backgroundColor: style.backgroundColor,
      borderColor: style.borderColor,
      boxShadow: style.boxShadow,
      transform: style.transform,
    };
  });
}

async function measurePressedState(page, selector, assertedProperties) {
  const locator = page.locator(selector);
  await expect(locator).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  await page.mouse.move(1, 1);
  await expect.poll(async () => locator.evaluate((element) => element.matches(":hover"))).toBe(false);
  await expect.poll(async () => locator.evaluate((element) => element.matches(":active"))).toBe(false);

  const before = await readPressedStateStyles(locator);

  const box = await locator.boundingBox();
  if (!box) {
    throw new Error(`Expected ${selector} to have a bounding box`);
  }

  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  await page.mouse.move(centerX, centerY);
  await expect.poll(async () => locator.evaluate((element) => element.matches(":hover"))).toBe(true);
  await page.mouse.down();
  await expect.poll(async () => locator.evaluate((element) => element.matches(":active"))).toBe(true);
  await expect.poll(async () => {
    const style = await readPressedStateStyles(locator);

    return assertedProperties.every((property) => style[property] !== before[property])
      ? style
      : null;
  }).not.toBeNull();
  const active = await readPressedStateStyles(locator);

  await page.mouse.move(1, 1);
  await page.mouse.up();
  await expect.poll(async () => locator.evaluate((element) => element.matches(":active"))).toBe(false);
  await expect.poll(async () => locator.evaluate((element) => element.matches(":hover"))).toBe(false);

  await expect.poll(async () => {
    const style = await readPressedStateStyles(locator);

    return assertedProperties.every((property) => style[property] === before[property])
      ? style
      : null;
  }).not.toBeNull();
  const released = await readPressedStateStyles(locator);

  return {
    before,
    active,
    released,
    changedProperties: assertedProperties.filter((property) => active[property] !== before[property]),
    releasedProperties: assertedProperties.filter((property) => released[property] === before[property]),
  };
}

async function completeDesign(page, queueLabel) {
  const row = page.locator("#orderList .order-row").filter({ hasText: queueLabel });

  await clickButtonBySelector(page, "#captureButton");
  await expect(row).toContainText("Ready");
  await expect.poll(async () => {
    return row.locator(".order-analysis-indicator.ok, .order-analysis-indicator.warning").count();
  }, { timeout: 20000 }).toBe(1);
}

function buildMockAnalysisResponse(overrides = {}) {
  return {
    isConnected: true,
    connectedComponentCount: 1,
    facePath: "M0 0 L10 0 L10 10 L0 10 Z",
    exportFacePath: "M0 0 L10 0 L10 10 L0 10 Z",
    backingPath: "M-1 -1 L11 -1 L11 11 L-1 11 Z",
    faceBoundsMm: {
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    },
    ...overrides,
  };
}

function installSupabaseSession(page) {
  return page.addInitScript(({ providedSession }) => {
    window.__APP_CONFIG__ = {
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-key",
    };
    window.__TFU_TEST_PRODUCTION_BATCH_ACCESS_TOKEN__ = providedSession.access_token;
    window.__TFU_TEST_SUPABASE_CLIENT__ = {
      auth: {
        getSession: async () => ({
          data: { session: providedSession },
          error: null,
        }),
        signInWithPassword: async () => ({
          data: {
            session: providedSession,
          },
          error: null,
        }),
        signOut: async () => ({ error: null }),
        onAuthStateChange: () => ({
          data: {
            subscription: {
              unsubscribe() {},
            },
          },
        }),
      },
    };
  }, {
    providedSession: {
      access_token: "token-1",
      user: {
        id: "user-1",
        email: "mark@example.com",
      },
    },
  });
}

async function installDefaultProductionBatchRoutes(page) {
  let savedProductionBatchSnapshot = {
    batch: { id: "batch-1", workspaceId: "workspace-1" },
    activeOrderItemId: null,
    orderItems: [],
  };
  productionBatchSnapshots.set(page, savedProductionBatchSnapshot);

  await page.route("**/api/batch-session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch**", async (route) => {
    const method = route.request().method();
    if (method === "PUT") {
      savedProductionBatchSnapshot = applyProductionBatchSaveRequest(savedProductionBatchSnapshot, route.request().postDataJSON());
    } else if (method === "POST") {
      const requestBody = route.request().postDataJSON();
      if (requestBody?.action === "remove-item") {
        const orderItems = savedProductionBatchSnapshot.orderItems
          .filter((order) => order.id !== requestBody.orderItemId);
        savedProductionBatchSnapshot = {
          ...savedProductionBatchSnapshot,
          activeOrderItemId: orderItems.some((order) => order.id === requestBody.activeOrderItemId)
            ? requestBody.activeOrderItemId
            : orderItems[0]?.id || null,
          orderItems,
        };
      } else {
        savedProductionBatchSnapshot = {
          ...savedProductionBatchSnapshot,
          activeOrderItemId: null,
          orderItems: [],
        };
      }
    }

    productionBatchSnapshots.set(page, savedProductionBatchSnapshot);
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(method === "PUT"
        ? buildProductionBatchSaveResponse(savedProductionBatchSnapshot, route.request().postDataJSON())
        : savedProductionBatchSnapshot),
    });
  });
  await page.route("**/api/orders**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ orders: [] }),
      });
      return;
    }

    const requestBody = route.request().postDataJSON();
    const itemCount = Array.isArray(requestBody?.items) ? requestBody.items.length : 0;
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        importedOrderItemCount: itemCount,
        addedOrderItemCount: requestBody?.target === "productionBatch" ? itemCount : 0,
        orders: [],
      }),
    });
  });
}

async function expectSavedProductionBatchSnapshot(page, predicate) {
  await expect.poll(() => Boolean(predicate(productionBatchSnapshots.get(page)))).toBe(true);
}

async function waitForProductionBatchStartup(page) {
  await expect(page.locator("#initialBatchLoading")).toBeHidden();
  await expect.poll(async () => {
    const value = await page.locator("#importStatus").textContent();
    return value === null
      || value === ""
      || value.includes("Restored");
  }).toBe(true);
}

async function expectWorkflowAlertMessage(page, ...messageParts) {
  const alert = page.locator("#importStatus");
  await expect(alert).toBeVisible();
  for (const messagePart of messageParts) {
    await expect(alert).toContainText(messagePart);
  }
}

async function expectWorkflowAlertSuccess(page, ...messageParts) {
  const alert = page.locator("#importStatus");
  await expectWorkflowAlertMessage(page, ...messageParts);
  await expect(alert).toHaveAttribute("data-state", "success");
}

async function measureVisibleTextBounds(page) {
  return page.evaluate(async () => {
    const guide = document.querySelector("#preview .preview-guide-box");
    const face = document.querySelector("#preview .face-layer");
    if (!(guide instanceof SVGRectElement) || !face) {
      return null;
    }

    const guideX = Number(guide.getAttribute("x"));
    const guideY = Number(guide.getAttribute("y"));
    const guideWidthMm = Number(guide.getAttribute("width"));
    const guideHeightMm = Number(guide.getAttribute("height"));
    let textLeftMm = 0;
    let textRightMm = 0;
    let textTopMm = 0;
    let textBottomMm = 0;

    if (face instanceof SVGPathElement) {
      const faceRect = face.getBoundingClientRect();
      const guideRect = guide.getBoundingClientRect();
      const scaleX = guideWidthMm / guideRect.width;
      const scaleY = guideHeightMm / guideRect.height;

      textLeftMm = guideX + (faceRect.left - guideRect.left) * scaleX;
      textRightMm = guideX + (faceRect.right - guideRect.left) * scaleX;
      textTopMm = guideY + (faceRect.top - guideRect.top) * scaleY;
      textBottomMm = guideY + (faceRect.bottom - guideRect.top) * scaleY;
    } else if (face instanceof SVGImageElement) {
      const href = face.getAttribute("href");
      const imageWidthMm = Number(face.getAttribute("width"));
      const imageHeightMm = Number(face.getAttribute("height"));
      const imageX = Number(face.getAttribute("x"));
      const imageY = Number(face.getAttribute("y"));
      const image = new Image();
      image.src = href;
      await image.decode();

      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);

      let minX = width;
      let maxX = -1;
      let minY = height;
      let maxY = -1;

      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const alpha = data[(y * width + x) * 4 + 3];
          if (alpha <= 32) {
            continue;
          }

          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }

      textLeftMm = imageX + (minX / width) * imageWidthMm;
      textRightMm = imageX + ((maxX + 1) / width) * imageWidthMm;
      textTopMm = imageY + (minY / height) * imageHeightMm;
      textBottomMm = imageY + ((maxY + 1) / height) * imageHeightMm;
    } else {
      return null;
    }

    return {
      guideWidthMm,
      guideHeightMm,
      textWidthMm: textRightMm - textLeftMm,
      textHeightMm: textBottomMm - textTopMm,
      deltaX: (textLeftMm + textRightMm) / 2 - (guideX + guideWidthMm / 2),
      deltaY: (textTopMm + textBottomMm) / 2 - (guideY + guideHeightMm / 2),
    };
  });
}

function measureSvgPathPointExtents(pathData) {
  const tokens = String(pathData || "").match(/[AaCcHhLlMmQqSsTtVvZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  let index = 0;
  let command = null;
  let currentX = 0;
  let currentY = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  function isCommand(token) {
    return /^[A-Za-z]$/.test(token);
  }

  function readNumber() {
    return Number(tokens[index++]);
  }

  function recordPoint(x, y) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  function consumePoint(relative = false) {
    const x = readNumber();
    const y = readNumber();
    currentX = relative ? currentX + x : x;
    currentY = relative ? currentY + y : y;
    recordPoint(currentX, currentY);
  }

  function consumeControlPoint(relative = false) {
    const x = readNumber();
    const y = readNumber();
    recordPoint(relative ? currentX + x : x, relative ? currentY + y : y);
  }

  while (index < tokens.length) {
    if (isCommand(tokens[index])) {
      command = tokens[index++];
    }
    if (!command) {
      break;
    }

    const relative = command === command.toLowerCase();
    const normalizedCommand = command.toUpperCase();
    if (normalizedCommand === "M" || normalizedCommand === "L" || normalizedCommand === "T") {
      while (index + 1 < tokens.length && !isCommand(tokens[index])) {
        consumePoint(relative);
      }
    } else if (normalizedCommand === "H") {
      while (index < tokens.length && !isCommand(tokens[index])) {
        const x = readNumber();
        currentX = relative ? currentX + x : x;
        recordPoint(currentX, currentY);
      }
    } else if (normalizedCommand === "V") {
      while (index < tokens.length && !isCommand(tokens[index])) {
        const y = readNumber();
        currentY = relative ? currentY + y : y;
        recordPoint(currentX, currentY);
      }
    } else if (normalizedCommand === "Q" || normalizedCommand === "S") {
      while (index + 3 < tokens.length && !isCommand(tokens[index])) {
        consumeControlPoint(relative);
        consumePoint(relative);
      }
    } else if (normalizedCommand === "C") {
      while (index + 5 < tokens.length && !isCommand(tokens[index])) {
        consumeControlPoint(relative);
        consumeControlPoint(relative);
        consumePoint(relative);
      }
    } else if (normalizedCommand === "A") {
      while (index + 6 < tokens.length && !isCommand(tokens[index])) {
        readNumber();
        readNumber();
        readNumber();
        readNumber();
        readNumber();
        consumePoint(relative);
      }
    } else if (normalizedCommand === "Z") {
      continue;
    } else {
      break;
    }
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
  };
}

async function measurePreviewImageEdges(page, selector) {
  return page.evaluate(async (imageSelector) => {
    const svgImage = document.querySelector(imageSelector);
    if (!(svgImage instanceof SVGImageElement)) {
      return null;
    }

    const href = svgImage.getAttribute("href");
    if (!href) {
      return null;
    }

    const image = new Image();
    image.src = href;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let topCount = 0;
    let bottomCount = 0;
    let leftCount = 0;
    let rightCount = 0;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const alpha = data[(y * width + x) * 4 + 3];
        if (alpha <= 32) {
          continue;
        }

        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        if (y === 0) {
          topCount += 1;
        }
        if (y === height - 1) {
          bottomCount += 1;
        }
        if (x === 0) {
          leftCount += 1;
        }
        if (x === width - 1) {
          rightCount += 1;
        }
      }
    }

    return {
      width,
      height,
      edgeCounts: {
        topCount,
        bottomCount,
        leftCount,
        rightCount,
      },
      paddingPx: {
        top: minY,
        bottom: height - 1 - maxY,
        left: minX,
        right: width - 1 - maxX,
      },
    };
  }, selector);
}
test.beforeEach(async ({ page, request }, testInfo) => {
  await installSeededFontRoute(page);
  if (
    testInfo.title === PRODUCTION_BATCH_REMOTE_RESTORE_TEST_TITLE
    || testInfo.title === PRODUCTION_BATCH_CONFLICT_TEST_TITLE
    || testInfo.title === PRODUCTION_BATCH_PAGEHIDE_TEST_TITLE
    || testInfo.title === PRODUCTION_BATCH_AMAZON_LABEL_TEST_TITLE
    || testInfo.title === PRODUCTION_BATCH_AMAZON_FONT_TEST_TITLE
    || testInfo.title === PRODUCTION_BATCH_INHERITED_FONT_TEST_TITLE
    || testInfo.title === PRODUCTION_BATCH_EMPTY_ALIAS_IMPORT_TEST_TITLE
    || testInfo.title === FONT_ALIAS_DIALOG_TEST_TITLE
    || testInfo.title === PENDING_SAVE_RESELECT_TEST_TITLE
  ) {
    return;
  }

  await installSupabaseSession(page);
  await installDefaultProductionBatchRoutes(page);
  await request.delete("/api/batch-snapshot?workspaceKey=primary").catch(() => null);
  await page.goto("/production-batch");
  await waitForProductionBatchStartup(page);
  await page.evaluate(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  await page.reload();
  await waitForProductionBatchStartup(page);

  const orderCount = page.locator("#orderCountOutput");

  if ((await orderCount.textContent()) !== "0") {
    await clickBatchAction(page, "Complete Batch");
    await confirmBatchDialog(page, /Complete Acrylic Batch/);
    await expect(orderCount).toHaveText("0");
  }

  await clickBatchAction(page, "Add Design");
});

test("shows the production defaults", async ({ page }) => {
  await expect(page.locator("#saveBatchButton")).toHaveCount(0);
  await expect(completeButton(page)).toHaveText("Save");
  await expect(completeAndNextButton(page)).toHaveText("Save & Next");
  await expect(page.locator("#globalHorizontalScaleInput")).toHaveValue("1");
  await expect(page.locator("#globalHorizontalScaleInput")).toHaveAttribute("max", "2");
  await expect(page.locator("#globalHorizontalScaleOutput")).toHaveValue("100");
  await expect(page.locator("#globalVerticalScaleInput")).toHaveValue("1");
  await expect(page.locator("#globalVerticalScaleInput")).toHaveAttribute("max", "2");
  await expect(page.locator("#globalVerticalScaleOutput")).toHaveValue("100");
  await expect(page.locator("#backingInput")).toHaveValue("3.1");
  await expect(page.locator("#backingInput")).toHaveAttribute("min", "0");
  await expect(page.locator("#backingInput")).toHaveAttribute("step", "0.1");
  await expect(page.locator("#backingOutput")).toHaveValue("3.1");
  await expect(page.locator("#weldExportedDesignInput")).toBeChecked();
  await expect(page.locator("#preview .preview-guide-label").first()).toHaveText('2.2"');
  await expect(page.locator("#preview circle.preview-guide-box")).toHaveCount(1);

  const guideMetrics = await page.evaluate(() => {
    const guide = document.querySelector("#preview rect.preview-guide-box");
    const circle = document.querySelector("#preview circle.preview-guide-box");
    const labels = Array.from(document.querySelectorAll("#preview .preview-guide-label"));
    if (!(guide instanceof SVGRectElement) || !(circle instanceof SVGCircleElement) || labels.length !== 2) {
      return null;
    }

    return {
      guideCenterX: Number(guide.getAttribute("x")) + Number(guide.getAttribute("width")) / 2,
      guideCenterY: Number(guide.getAttribute("y")) + Number(guide.getAttribute("height")) / 2,
      circleCenterX: Number(circle.getAttribute("cx")),
      circleCenterY: Number(circle.getAttribute("cy")),
      circleDiameter: Number(circle.getAttribute("r")) * 2,
      labelFills: labels.map((label) => window.getComputedStyle(label).fill),
    };
  });

  expect(guideMetrics.guideCenterX).toBeCloseTo(guideMetrics.circleCenterX, 6);
  expect(guideMetrics.guideCenterY).toBeCloseTo(guideMetrics.circleCenterY, 6);
  expect(guideMetrics.circleDiameter).toBeCloseTo(1.25 * 25.4, 6);
  expect(guideMetrics.labelFills).toEqual(["rgb(12, 150, 217)", "rgb(12, 150, 217)"]);

  await page.locator("#textInput").fill("Ada");
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]')).toHaveAttribute("min", "5");
});

test("saves design notes beside text and includes corresponding notes in every production export and copy", async ({ page }, testInfo) => {
  await page.route("**/api/layout-analyze", route => route.fulfill({ json: buildMockAnalysisResponse() }));
  await page.addInitScript(() => {
    window.__copiedSvgPayloads = [];
    window.ClipboardItem = class { constructor(data) { this.data = data; } };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      write: async ([item]) => window.__copiedSvgPayloads.push(await (await item.data["image/svg+xml"]).text()),
    } });
  });
  const exportPayloads = [];
  page.on("request", request => {
    if (request.url().endsWith("/api/export-svg")) exportPayloads.push(request.postDataJSON());
  });
  await setDesignText(page, "Alpha");
  const notes = page.getByRole("textbox", { name: "Notes", exact: true });
  await notes.fill("Pack separately\nCheck clasp & clip");
  const textBounds = await page.locator("#textInput").boundingBox();
  const notesBounds = await notes.boundingBox();
  expect(notesBounds.x).toBeGreaterThan(textBounds.x + textBounds.width);
  expect(notesBounds.y).toBe(textBounds.y);
  expect(notesBounds.height).toBe(textBounds.height);
  const topBounds = await page.locator(".editor-top-grid").boundingBox();
  expect(notesBounds.x + notesBounds.width).toBeLessThanOrEqual(topBounds.x + topBounds.width);
  const railBounds = await page.locator(".line-controls-rail").boundingBox();
  expect(notesBounds.x + notesBounds.width).toBeLessThanOrEqual(railBounds.x);
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("White");
  await page.locator("#saveOrderColorButton").click();
  await completeDesign(page, "Design 1");
  await expectSavedProductionBatchSnapshot(page, snapshot => snapshot.orderItems.some(item => item.settings.customNotes === "Pack separately\nCheck clasp & clip"));
  await expect(completeButton(page)).toBeDisabled();
  await notes.fill("Discard this edit");
  await expect(completeButton(page)).toBeEnabled();
  await expect(cancelButton(page)).toBeEnabled();
  await cancelButton(page).click();
  await expect(notes).toHaveValue("Pack separately\nCheck clasp & clip");
  await clickBatchAction(page, "Add Design");
  await expect(notes).toHaveValue("");
  await setDesignText(page, "Beta");
  await completeDesign(page, "Design 2");
  await clickOrderItemByText(page, "Design 1");
  await expect(notes).toHaveValue("Pack separately\nCheck clasp & clip");
  await page.reload();
  await waitForProductionBatchStartup(page);
  await expect(notes).toHaveValue("Pack separately\nCheck clasp & clip");
  if (await page.locator("#pasteSummaryDialog").isVisible()) await page.locator("#pasteSummaryDoneButton").click();
  await page.screenshot({ path: testInfo.outputPath("design-notes-desktop.png"), fullPage: true });
  await clickEditorToolButton(page, "#copyButton");
  await expect.poll(() => page.evaluate(() => window.__copiedSvgPayloads.length)).toBe(1);
  const download = page.waitForEvent("download");
  await clickEditorToolButton(page, "#downloadButton");
  await (await download).saveAs(testInfo.outputPath("design-notes-export.svg"));
  await clickBatchAction(page, "Copy All Designs");
  await expect.poll(() => page.evaluate(() => window.__copiedSvgPayloads.length)).toBe(2);
  const batchDownload = page.waitForEvent("download");
  await clickBatchAction(page, "Export All Designs");
  await (await batchDownload).saveAs(testInfo.outputPath("design-notes-batch-export.svg"));
  expect(exportPayloads).toHaveLength(4);
  expect(exportPayloads.slice(0, 2).map(payload => payload.customNotes))
    .toEqual(["Pack separately\nCheck clasp & clip", "Pack separately\nCheck clasp & clip"]);
  for (const payload of exportPayloads.slice(2)) {
    // The black name on Alpha's white border gets its own row in the Black group.
    expect(payload.layouts[0].backingColorName).toBe("White");
    expect(payload.layouts.map(layout => [layout.text, layout.exportPart, layout.colorName, layout.customNotes])).toEqual([
      ["Alpha", "name", "Black", "Pack separately\nCheck clasp & clip"],
      ["Alpha", "border", "White", "Pack separately\nCheck clasp & clip"],
      ["Beta", undefined, "", ""],
    ]);
  }
  const copied = await page.evaluate(() => window.__copiedSvgPayloads);
  expect(copied[0].indexOf("Text Color: Black")).toBeLessThan(copied[0].indexOf("Pack separately"));
  expect(copied[1]).not.toContain("Text Color: Black");
  for (const svg of copied) {
    expect(svg).toContain("Check clasp &amp; clip");
  }
  const exportPreview = await page.context().newPage();
  await exportPreview.setContent(copied[1]);
  const noteBoxes = await exportPreview.locator('[id="order-2-copy-1-important-notes"] text').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom };
  }));
  expect(noteBoxes).toHaveLength(2);
  expect(noteBoxes[1].top).toBeGreaterThanOrEqual(noteBoxes[0].bottom);
  await exportPreview.screenshot({ path: testInfo.outputPath("export-rendered.png"), fullPage: true });
  await exportPreview.close();
});

for (const textFallback of [false, true]) {
  test(`clipboard color labels render at 9 mm in ${textFallback ? "plain text fallback" : "SVG and text"}`, async ({ page }) => {
    await page.route("**/api/layout-analyze", route => route.fulfill({ json: buildMockAnalysisResponse() }));
    await page.evaluate(({ textFallback }) => {
      window.__copiedFormats = null;
      window.ClipboardItem = class { constructor(data) { this.data = data; } };
      const clipboard = textFallback ? {
        writeText: async text => { window.__copiedFormats = { "text/plain": text }; },
      } : {
        write: async ([item]) => {
          const formats = {};
          for (const [type, blob] of Object.entries(item.data)) formats[type] = await (await blob).text();
          window.__copiedFormats = formats;
        },
      };
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
    }, { textFallback });
    await setDesignText(page, "Mark");
    await page.locator("#customNotesInput").fill("Check clasp");
    await page.locator("#editOrderColorButton").click();
    await page.locator("#orderColorInput").fill("White");
    await page.locator("#saveOrderColorButton").click();
    await completeDesign(page, "Design 1");
    await clickEditorToolButton(page, "#copyButton");
    await expect.poll(() => page.evaluate(() => Boolean(window.__copiedFormats))).toBe(true);
    const formats = await page.evaluate(() => window.__copiedFormats);
    if (!textFallback) expect(formats["image/svg+xml"]).toBe(formats["text/plain"]);
    const svg = formats["text/plain"];
    expect(svg).toContain("Text Color: Black");
    expect(svg).toContain("Check clasp");
    const rendered = await page.context().newPage();
    await rendered.setContent(svg);
    const metrics = await rendered.locator('[id$="-color-label"]').first().evaluate(node => {
      const root = node.ownerSVGElement;
      const cssPxPerUserUnit = root.width.baseVal.value / root.viewBox.baseVal.width;
      return {
        fontSizeMm: parseFloat(getComputedStyle(node).fontSize) * cssPxPerUserUnit / (96 / 25.4),
        notesFontSize: getComputedStyle(root.querySelector('[id$="-important-note-1"]')).fontSize,
      };
    });
    expect(metrics.fontSizeMm).toBeCloseTo(9, 2);
    expect(metrics.notesFontSize).toBe("7px");
    await rendered.close();
  });
}

test("edits slider values through compact stepped number fields", async ({ page }) => {
  await page.locator("#textInput").fill("Ada");

  const bridgeSlider = page.locator('.line-control-card[data-line-index="0"] [data-setting="bridgeMm"]');
  const bridgeNumber = page.locator('.line-control-card[data-line-index="0"] [data-range-value-for="bridgeMm"]');
  await expect(bridgeNumber).toHaveAttribute("type", "number");
  await expect(bridgeNumber).toHaveAttribute("step", "0.1");
  await bridgeNumber.fill("2.3");
  await bridgeNumber.press("Enter");
  await expect(bridgeSlider).toHaveValue("2.3");

  const globalNumber = page.locator('[data-range-value-for="globalHorizontalScale"]');
  await globalNumber.fill("125");
  await globalNumber.press("Enter");
  await expect(page.locator("#globalHorizontalScaleInput")).toHaveValue("1.25");
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]')).toHaveValue("1.25");

  const backingNumber = page.locator("#backingOutput");
  await backingNumber.fill("4.2");
  await backingNumber.press("ArrowUp");
  await expect(page.locator("#backingInput")).toHaveValue("4.3");
});

test("keeps slider units clear of the number spinner lane", async ({ page }) => {
  const spacing = await page.locator("#backingOutput").evaluate((input) => {
    const wrapper = input.closest(".range-value-editor");
    const unit = wrapper?.querySelector("span");
    if (!wrapper || !unit) return null;
    const wrapperRect = wrapper.getBoundingClientRect();
    const inputRect = input.getBoundingClientRect();
    const unitRect = unit.getBoundingClientRect();
    return {
      fieldWidth: wrapperRect.width,
      inputRight: Math.round(inputRect.right),
      unitLeft: Math.round(unitRect.left),
    };
  });

  expect(spacing.fieldWidth).toBe(70);
  expect(spacing.inputRight).toBeLessThanOrEqual(spacing.unitLeft);
});

test("shows mixed global stretch as a compact editable placeholder", async ({ page }) => {
  await page.locator("#textInput").fill("Ada\nRN");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]').fill("1.12");

  const globalNumber = page.locator('[data-range-value-for="globalHorizontalScale"]');
  await expect(globalNumber).toHaveValue("");
  await expect(globalNumber).toHaveAttribute("placeholder", "Mixed");
  await expect(globalNumber).toHaveAttribute("type", "number");
});

test("shows a size guide control in global settings", async ({ page }) => {
  await expect(page.locator("#boundingSizePresetInput")).toBeVisible();
  await expect(page.locator("#boundingSizePresetInput")).toHaveValue("size-2-2x1-5");
  await expect(page.locator("#preview .preview-guide-label").first()).toHaveText('2.2"');
  await expect(page.locator("#preview .preview-guide-min-box")).toHaveCount(1);
  await expect(page.locator("#preview .preview-guide-min-box")).toHaveCSS("stroke-width", "0.05px");
  await expect(page.locator("#preview rect.preview-guide-box")).not.toHaveAttribute("rx", /.+/);
  await expect(page.locator("#preview .preview-guide-min-box")).not.toHaveAttribute("rx", /.+/);
});

test("previews welded face geometry when welded export is enabled", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(buildMockAnalysisResponse({
        facePath: "M0 0 L4 0 L4 10 L0 10 Z M8 0 L12 0 L12 10 L8 10 Z",
        exportFacePath: "M0 0 L12 0 L12 10 L0 10 Z",
      })),
    });
  });

  await page.locator("#textInput").fill("Test\nLPN");
  await expect(page.locator("#weldExportedDesignInput")).toBeChecked();
  await clickButtonBySelector(page, "#captureButton");

  await expect(page.locator("#connectionStatusLabel")).toHaveText("Single connected face piece");
  await expect(page.locator("#preview path.face-layer")).toHaveAttribute("d", "M0 0 L12 0 L12 10 L0 10 Z");
});

test("sends the per-design Notch fill setting with layout analysis and defaults it on", async ({ page }) => {
  const analyzedNotchFill = [];
  await page.route("**/api/layout-analyze", async (route) => {
    analyzedNotchFill.push(route.request().postDataJSON()?.layout?.notchFill);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  const globalSettingsCard = page.locator(".global-control-card");
  const notchFillInput = globalSettingsCard.locator("#notchFillInput");
  await expect(globalSettingsCard.getByText("Notch fill", { exact: true })).toBeVisible();
  await expect(notchFillInput).toBeChecked();

  await page.locator("#textInput").fill("Test\nLPN");
  await clickButtonBySelector(page, "#captureButton");
  await expect.poll(() => analyzedNotchFill.length).toBe(1);
  expect(analyzedNotchFill[0]).toBe(true);

  await notchFillInput.uncheck();
  await expect(page.locator("#captureButton")).toBeEnabled();
  await clickButtonBySelector(page, "#captureButton");
  await expect.poll(() => analyzedNotchFill.length).toBe(2);
  expect(analyzedNotchFill[1]).toBe(false);
  await expect(notchFillInput).not.toBeChecked();
});

test("shows piece totals and explicit ready design counts in the design status summary", async ({ page }) => {
  const statusSummary = page.getByLabel("Design status summary");
  const orderItemsCard = statusSummary.locator("div").filter({ hasText: "Pieces" });

  const readyCard = statusSummary.locator("div").filter({ hasText: "Ready" });
  await expect(orderItemsCard.locator("strong")).toHaveText("1");
  await expect(readyCard.locator("strong")).toHaveText("0 of 1");

  await clickBatchAction(page, "Add Design");

  await expect(orderItemsCard.locator("strong")).toHaveText("2");
  await expect(readyCard.locator("strong")).toHaveText("0 of 2");
  const progressCard = statusSummary.locator("div").filter({ hasText: "In progress" });
  const notStartedCard = statusSummary.locator("div").filter({ hasText: "Not started" });
  const progress = Number(await progressCard.locator("strong").textContent());
  const notStarted = Number(await notStartedCard.locator("strong").textContent());
  expect(progress + notStarted).toBe(2);
});

test("All Candlepin keeps the What / do you / mean layout to at most two outline pieces", async ({ page }) => {
  let analysisResponse = null;

  await page.route("**/api/layout-analyze", async (route) => {
    const response = await route.fetch();
    analysisResponse = await response.json();
    await route.fulfill({ response });
  });

  await setDesignText(page, "What\ndo you\nmean?");
  await completeDesign(page, "Design 1");

  await expect.poll(() => analysisResponse, { timeout: 20000 }).not.toBeNull();
  expect(analysisResponse.connectedComponentCount).toBeLessThanOrEqual(2);

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("applies the global horizontal stretch slider to every line and persists the result", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await expectSavedProductionBatchSnapshot(page, (snapshot) => snapshot?.orderItems?.[0]?.text === "Savannah\nRN");

  const firstLineHorizontalStretch = page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]');
  const secondLineHorizontalStretch = page.locator('.line-control-card[data-line-index="1"] [data-setting="horizontalScale"]');
  const globalHorizontalStretch = page.locator("#globalHorizontalScaleInput");
  const globalHorizontalStretchOutput = page.locator("#globalHorizontalScaleOutput");

  await firstLineHorizontalStretch.fill("1.12");
  await expect(globalHorizontalStretchOutput).toHaveValue("");
  await expect(globalHorizontalStretchOutput).toHaveAttribute("placeholder", "Mixed");

  await globalHorizontalStretch.fill("2");

  await expect(globalHorizontalStretchOutput).toHaveValue("200");
  await expect(firstLineHorizontalStretch).toHaveValue("2");
  await expect(secondLineHorizontalStretch).toHaveValue("2");

  await completeDesign(page, "Design 1");
  await expectSavedProductionBatchSnapshot(page, (snapshot) => (
    snapshot?.orderItems?.[0]?.text === "Savannah\nRN"
    && snapshot.orderItems[0].settings?.lines?.every((line) => line.horizontalScale === 2)
  ));
  await page.reload();

  await expect(page.locator("#textInput")).toHaveValue("Savannah\nRN");
  await expect(globalHorizontalStretchOutput).toHaveValue("200");
  await expect(firstLineHorizontalStretch).toHaveValue("2");
  await expect(secondLineHorizontalStretch).toHaveValue("2");
});

test("applies the global vertical stretch slider to every line and persists the result", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await expectSavedProductionBatchSnapshot(page, (snapshot) => snapshot?.orderItems?.[0]?.text === "Savannah\nRN");

  const firstLineVerticalStretch = page.locator('.line-control-card[data-line-index="0"] [data-setting="verticalScale"]');
  const secondLineVerticalStretch = page.locator('.line-control-card[data-line-index="1"] [data-setting="verticalScale"]');
  const globalVerticalStretch = page.locator("#globalVerticalScaleInput");
  const globalVerticalStretchOutput = page.locator("#globalVerticalScaleOutput");

  await firstLineVerticalStretch.fill("1.12");
  await expect(globalVerticalStretchOutput).toHaveValue("");
  await expect(globalVerticalStretchOutput).toHaveAttribute("placeholder", "Mixed");

  await globalVerticalStretch.fill("2");

  await expect(globalVerticalStretchOutput).toHaveValue("200");
  await expect(firstLineVerticalStretch).toHaveValue("2");
  await expect(secondLineVerticalStretch).toHaveValue("2");

  await completeDesign(page, "Design 1");
  await expectSavedProductionBatchSnapshot(page, (snapshot) => (
    snapshot?.orderItems?.[0]?.text === "Savannah\nRN"
    && snapshot.orderItems[0].settings?.lines?.every((line) => line.verticalScale === 2)
  ));
  await page.reload();

  await expect(page.locator("#textInput")).toHaveValue("Savannah\nRN");
  await expect(globalVerticalStretchOutput).toHaveValue("200");
  await expect(firstLineVerticalStretch).toHaveValue("2");
  await expect(secondLineVerticalStretch).toHaveValue("2");
});

test("coalesces rapid slider input into a single deferred preview rebuild", async ({ page }) => {
  await page.addInitScript(() => {
    const originalToDataUrl = HTMLCanvasElement.prototype.toDataURL;
    let toDataUrlCount = 0;

    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      toDataUrlCount += 1;
      return originalToDataUrl.apply(this, args);
    };

    window.__previewPerf = {
      read() {
        return { toDataUrlCount };
      },
      reset() {
        toDataUrlCount = 0;
      },
    };
  });

  await page.reload();
  await waitForProductionBatchStartup(page);

  const orderCount = page.locator("#orderCountOutput");
  if ((await orderCount.textContent()) !== "0") {
    await clickBatchAction(page, "Complete Batch");
    await confirmBatchDialog(page, /Complete Acrylic Batch/);
    await expect(orderCount).toHaveText("0");
  }

  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Savannah\nRN");
  await page.waitForTimeout(250);
  await page.evaluate(() => window.__previewPerf.reset());

  await page.evaluate(async () => {
    const slider = document.querySelector('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]');
    if (!(slider instanceof HTMLInputElement)) {
      throw new Error("Expected the first line horizontal stretch slider.");
    }

    for (const value of ["1.05", "1.1", "1.2", "1.35"]) {
      slider.value = value;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    }

    await new Promise((resolve) => window.setTimeout(resolve, 300));
  });

  const perf = await page.evaluate(() => window.__previewPerf.read());
  expect(perf.toDataUrlCount).toBeLessThanOrEqual(6);
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]')).toHaveValue("1.35");
});

test("avoids redundant preview image encodes during a settled slider render", async ({ page }) => {
  await page.addInitScript(() => {
    const originalToDataUrl = HTMLCanvasElement.prototype.toDataURL;
    let toDataUrlCount = 0;

    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      toDataUrlCount += 1;
      return originalToDataUrl.apply(this, args);
    };

    window.__previewPerf = {
      read() {
        return { toDataUrlCount };
      },
      reset() {
        toDataUrlCount = 0;
      },
    };
  });

  await page.reload();
  await waitForProductionBatchStartup(page);

  const orderCount = page.locator("#orderCountOutput");
  if ((await orderCount.textContent()) !== "0") {
    await clickBatchAction(page, "Complete Batch");
    await confirmBatchDialog(page, /Complete Acrylic Batch/);
    await expect(orderCount).toHaveText("0");
  }

  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Savannah\nRN");
  await page.waitForTimeout(250);
  await page.evaluate(() => window.__previewPerf.reset());

  await page.evaluate(async () => {
    const slider = document.querySelector('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]');
    if (!(slider instanceof HTMLInputElement)) {
      throw new Error("Expected the first line horizontal stretch slider.");
    }

    slider.value = "1.35";
    slider.dispatchEvent(new Event("input", { bubbles: true }));

    await new Promise((resolve) => window.setTimeout(resolve, 300));
  });

  const perf = await page.evaluate(() => window.__previewPerf.read());
  expect(perf.toDataUrlCount).toBeLessThanOrEqual(3);
});

test("refines auto-fit against the rendered face ink bounds", async ({ page }) => {
  await page.locator("#textInput").fill("PT\nCyndie");
  await page.locator("#presetInput").selectOption("preset-d9b4f2a6c731");

  const bounds = await measureVisibleTextBounds(page);

  expect(bounds).not.toBeNull();
  expect(bounds.textHeightMm).toBeGreaterThan(bounds.guideHeightMm - 0.25);
  expect(bounds.textHeightMm).toBeLessThanOrEqual(bounds.guideHeightMm);
});

test("shows fitted text height as the primary text height value", async ({ page }) => {
  await page.locator("#textInput").fill("PT\nCyndie");
  await page.locator("#presetInput").selectOption("preset-d9b4f2a6c731");

  const firstLineHeight = page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]');
  const firstLineHeightOutput = page.locator('.line-control-card[data-line-index="0"] [data-range-value-for="fontSizeMm"]');

  await expect(firstLineHeight).toHaveValue("34");
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-fitted-setting="fontSizeMm"]')).toHaveCount(0);
  await expect(firstLineHeightOutput).toHaveValue(/^\d+$/);

  const displayedHeightMm = Number(await firstLineHeightOutput.inputValue());

  expect(displayedHeightMm).toBeGreaterThan(0);
  expect(displayedHeightMm).toBeLessThan(34);
  await expect(firstLineHeight).toHaveValue("34");
});

test("updates displayed text height on release unless text height is locked", async ({ page }) => {
  await page.locator("#textInput").fill("PT\nCyndie");
  await page.locator("#presetInput").selectOption("preset-d9b4f2a6c731");

  const firstLineCard = page.locator('.line-control-card[data-line-index="0"]');
  const firstLineHeight = firstLineCard.locator('[data-setting="fontSizeMm"]');
  const firstLineHeightOutput = firstLineCard.locator('[data-range-value-for="fontSizeMm"]');
  const firstLineLock = firstLineCard.locator('[data-setting="lockTextHeight"]');

  await expect(firstLineHeightOutput).toHaveValue(/^\d+$/);
  const initialDisplay = await firstLineHeightOutput.inputValue();

  await firstLineHeight.evaluate((input) => {
    input.value = "40";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForTimeout(150);

  await expect(firstLineHeight).toHaveValue("40");
  await expect(firstLineHeightOutput).toHaveValue(initialDisplay);

  await firstLineHeight.evaluate((input) => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(firstLineHeightOutput).toHaveValue(/^\d+$/);

  await firstLineLock.check();
  await firstLineHeight.evaluate((input) => {
    input.value = "29";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  await expect(firstLineHeightOutput).toHaveValue("29");
});
test("does not render a queue sync status card in the queue tools menu", async ({ page }) => {
  await expect(page.locator("#queueSyncStatus")).toHaveCount(0);
  await expect(page.locator(".order-batch-card")).toHaveCount(0);
  await expect(page.locator("#orderSearchInput")).toBeVisible();
});

test(PRODUCTION_BATCH_REMOTE_RESTORE_TEST_TITLE, async ({ page }) => {
  await installSupabaseSession(page);
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  const staleLocalSnapshot = {
    version: 1,
    orderSequence: 2,
    activeOrderItemId: "local-order-1",
    orderItems: [
      {
        id: "local-order-1",
        text: "Stale Local",
        status: "in-progress",
        settings: {
          text: "Stale Local",
          presetId: "preset-oval",
          backingMm: 2.2,
          weldExportedDesign: true,
          lines: [
            {
              fontId: "candlepin",
              bridgeMm: 0.5,
              lineBridgeMm: 0.5,
              offsetXMm: 0,
              fontSizeMm: 34,
              horizontalScale: 1,
              verticalScale: 1,
              lockTextHeight: false,
            },
          ],
        },
      },
    ],
  };
  const remoteSnapshot = {
    batch: { id: "batch-1",
      workspaceId: "workspace-1",
    },
    activeOrderItemId: "remote-order-1",
    orderItems: [
      {
        id: "remote-order-1",
        revision: 3,
        text: "Remote Shared",
        status: "in-progress",
        settings: {
          text: "Remote Shared",
          presetId: "preset-oval",
          backingMm: 2.2,
          weldExportedDesign: true,
          lines: [
            {
              fontId: "candlepin",
              bridgeMm: 0.5,
              lineBridgeMm: 0.5,
              offsetXMm: 0,
              fontSizeMm: 34,
              horizontalScale: 1,
              verticalScale: 1,
              lockTextHeight: false,
            },
          ],
        },
      },
    ],
  };
  let batchSessionRequests = 0;
  let productionBatchRequests = 0;
  const productionBatchSavePayloads = [];
  let storedRemoteSnapshot = structuredClone(remoteSnapshot);

  await page.route("**/api/batch-session", async (route) => {
    batchSessionRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    productionBatchRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(remoteSnapshot),
    });
  });
  await page.route("**/api/production-batch", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.fallback();
      return;
    }

    const requestSnapshot = route.request().postDataJSON()?.snapshot;
    productionBatchSavePayloads.push(requestSnapshot);
    storedRemoteSnapshot = applyProductionBatchSaveRequest(storedRemoteSnapshot, route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildProductionBatchSaveResponse(storedRemoteSnapshot, route.request().postDataJSON())),
    });
  });
  await page.addInitScript(({ storageKey, snapshot }) => {
    window.localStorage.setItem(storageKey, JSON.stringify(snapshot));
  }, {
    storageKey: "thankfulforyou.designBatch",
    snapshot: staleLocalSnapshot,
  });

  await page.goto("/production-batch");

  await expect.poll(() => batchSessionRequests).toBe(1);
  await expect.poll(() => productionBatchRequests).toBe(1);
  await expect(page.locator("#textInput")).toHaveValue("Remote Shared");
  await expect(page.locator("#orderList")).toContainText("Remote Shared");
  await expect(page.locator("#orderList")).not.toContainText("Stale Local");

  await page.locator("#textInput").fill("Remote Shared Updated");
  await page.waitForTimeout(300);
  await expect.poll(() => productionBatchSavePayloads.length).toBe(0);

  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect.poll(() => productionBatchSavePayloads.length).toBeGreaterThan(0);
  await expect
    .poll(() => productionBatchSavePayloads.at(-1)?.orderItems?.[0]?.text ?? null)
    .toBe("Remote Shared Updated");
});

test(PRODUCTION_BATCH_CONFLICT_TEST_TITLE, async ({ page }) => {
  await installSupabaseSession(page);
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  const remoteSnapshot = {
    batch: { id: "batch-1",
      workspaceId: "workspace-1",
    },
    activeOrderItemId: "remote-order-1",
    orderItems: [
      {
        id: "remote-order-1",
        revision: 3,
        text: "Remote Shared",
        status: "in-progress",
        settings: {
          text: "Remote Shared",
          presetId: "preset-oval",
          backingMm: 2.2,
          weldExportedDesign: true,
          lines: [
            {
              fontId: "candlepin",
              bridgeMm: 0.5,
              lineBridgeMm: 0.5,
              offsetXMm: 0,
              fontSizeMm: 34,
              horizontalScale: 1,
              verticalScale: 1,
              lockTextHeight: false,
            },
          ],
        },
      },
    ],
  };
  const productionBatchSavePayloads = [];

  await page.route("**/api/batch-session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(remoteSnapshot),
    });
  });
  await page.route("**/api/production-batch", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.fallback();
      return;
    }

    productionBatchSavePayloads.push(route.request().postDataJSON()?.snapshot);
    await route.fulfill({
      status: 409,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        error: "Revision conflict",
        details: { orderItemId: "remote-order-1", revision: 3 },
      }),
    });
  });

  await page.goto("/production-batch");
  await expect(page.locator("#textInput")).toHaveValue("Remote Shared");

  await page.locator("#textInput").fill("Remote Shared Updated");
  await page.waitForTimeout(300);
  await expect.poll(() => productionBatchSavePayloads.length).toBe(0);
  await expect(page.locator("#queueSyncStatus")).toHaveCount(0);

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => productionBatchSavePayloads.length).toBeGreaterThan(0);
  const savesAfterFirstClick = productionBatchSavePayloads.length;

  await page.locator("#textInput").fill("Remote Shared Updated Again");
  await page.waitForTimeout(300);
  await expect.poll(() => productionBatchSavePayloads.length).toBe(savesAfterFirstClick);

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => productionBatchSavePayloads.length).toBeGreaterThan(savesAfterFirstClick);
});

test(PRODUCTION_BATCH_PAGEHIDE_TEST_TITLE, async ({ page }) => {
  await installSupabaseSession(page);
  const remoteSnapshot = {
    batch: { id: "batch-1",
      workspaceId: "workspace-1",
    },
    activeOrderItemId: "remote-order-1",
    orderItems: [
      {
        id: "remote-order-1",
        revision: 3,
        text: "Remote Shared",
        status: "in-progress",
        settings: {
          text: "Remote Shared",
          presetId: "preset-oval",
          backingMm: 2.2,
          weldExportedDesign: true,
          lines: [
            {
              fontId: "candlepin",
              bridgeMm: 0.5,
              lineBridgeMm: 0.5,
              offsetXMm: 0,
              fontSizeMm: 34,
              horizontalScale: 1,
              verticalScale: 1,
              lockTextHeight: false,
            },
          ],
        },
      },
    ],
  };
  const productionBatchSavePayloads = [];
  let storedRemoteSnapshot = structuredClone(remoteSnapshot);
  let releaseFirstSave = null;
  const firstSaveBlocked = new Promise((resolve) => {
    releaseFirstSave = resolve;
  });

  await page.route("**/api/batch-session", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        operator: { id: "user-1", email: "mark@example.com" },
        workspace: { id: "workspace-1", name: "Thankful For You" },
        batch: { id: "batch-1", workspaceId: "workspace-1" },
      }),
    });
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(remoteSnapshot),
    });
  });
  await page.route("**/api/production-batch", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.fallback();
      return;
    }

    const requestSnapshot = route.request().postDataJSON()?.snapshot;
    productionBatchSavePayloads.push(requestSnapshot);

    if (productionBatchSavePayloads.length === 1) {
      await firstSaveBlocked;
    }

    storedRemoteSnapshot = applyProductionBatchSaveRequest(storedRemoteSnapshot, route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildProductionBatchSaveResponse(storedRemoteSnapshot, route.request().postDataJSON())),
    });
  });

  await page.goto("/production-batch");
  await expect(page.locator("#textInput")).toHaveValue("Remote Shared");

  await page.locator("#textInput").fill("Remote Shared Draft 1");
  await page.waitForTimeout(300);
  await expect.poll(() => productionBatchSavePayloads.length).toBe(0);

  await page.locator("#textInput").fill("Remote Shared Draft 2");
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
  });

  await page.waitForTimeout(300);
  await expect.poll(() => productionBatchSavePayloads.length).toBe(0);

  releaseFirstSave();
});

test("keeps the preview pane scrollable without a floating title", async ({ page }) => {
  const previewPanel = page.locator(".preview-panel");

  await expect(previewPanel).toBeVisible();
  await expect(page.locator(".preview-title")).toHaveCount(0);
  const previewSizeBefore = await page.locator("#preview").evaluate((element) => element.getBoundingClientRect().width);

  await previewPanel.hover();
  await page.mouse.wheel(0, -800);

  await expect.poll(async () => {
    return page.locator("#preview").evaluate((element) => element.getBoundingClientRect().width);
  }).toBeGreaterThan(previewSizeBefore);
});

test("uses the refined desktop B1 workspace proportions", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });

  const layout = await page.evaluate(() => {
    const workspace = document.querySelector(".production-workspace");
    const queue = document.querySelector(".orders-panel");
    const topCard = document.querySelector(".editor-top-card");
    const editorWorkspace = document.querySelector(".editor-workspace");
    const previewWorkspace = document.querySelector(".preview-workspace");
    const lineRail = document.querySelector(".line-controls-rail");
    const previewPanel = document.querySelector(".preview-panel");
    const queueMenu = document.querySelector(".batch-tools-menu");
    const stats = Array.from(document.querySelectorAll(".order-stats > div"));
    const rect = (node) => {
      if (!(node instanceof HTMLElement)) {
        return null;
      }

      const box = node.getBoundingClientRect();
      return { width: box.width, height: box.height, top: box.top, left: box.left };
    };

    return {
      workspace: rect(workspace),
      queue: rect(queue),
      topCard: rect(topCard),
      editorWorkspace: rect(editorWorkspace),
      previewWorkspace: rect(previewWorkspace),
      lineRail: rect(lineRail),
      previewPanel: rect(previewPanel),
      hasBatchMenu: queueMenu instanceof HTMLElement,
      visibleStatCount: stats.length,
      statTops: stats.map((node) => Math.round(node.getBoundingClientRect().top)),
    };
  });

  expect(layout.workspace).not.toBeNull();
  expect(layout.queue.width / layout.workspace.width).toBeGreaterThan(0.24);
  expect(layout.queue.width / layout.workspace.width).toBeLessThan(0.31);
  expect(layout.previewWorkspace.width).toBeGreaterThan(layout.lineRail.width);
  expect(layout.previewPanel.height).toBeGreaterThan(420);
  expect(layout.visibleStatCount).toBe(4);
  expect(new Set(layout.statTops).size).toBe(1);
  expect(layout.hasBatchMenu).toBe(true);
});

test("keeps the queue tools popover inside the queue panel near the tablet breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 830, height: 900 });
  await openBatchTools(page);

  const popoverBounds = await page.evaluate(() => {
    const popover = document.querySelector(".batch-tools-popover");
    const queueHeader = document.querySelector(".batch-header");
    const queuePanel = document.querySelector(".orders-panel");
    const rect = (node) => {
      const box = node.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        width: box.width,
      };
    };

    return {
      popover: rect(popover),
      queueHeader: rect(queueHeader),
      queuePanel: rect(queuePanel),
    };
  });

  expect(popoverBounds.popover.left).toBeGreaterThanOrEqual(popoverBounds.queueHeader.left);
  expect(popoverBounds.popover.right).toBeLessThanOrEqual(popoverBounds.queuePanel.right);
  expect(popoverBounds.popover.width).toBeLessThanOrEqual(popoverBounds.queueHeader.width);
});

test("keeps the editor tools popover inside the editor panel near the tablet breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 830, height: 900 });
  await openEditorTools(page);

  const popoverBounds = await page.evaluate(() => {
    const popover = document.querySelector(".editor-tools-popover");
    const editorPanel = document.querySelector(".editor-panel");
    const rect = (node) => {
      const box = node.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        width: box.width,
      };
    };

    return {
      popover: rect(popover),
      editorPanel: rect(editorPanel),
      viewportWidth: window.innerWidth,
    };
  });

  expect(popoverBounds.popover.left).toBeGreaterThanOrEqual(popoverBounds.editorPanel.left);
  expect(popoverBounds.popover.right).toBeLessThanOrEqual(popoverBounds.editorPanel.right);
  expect(popoverBounds.popover.right).toBeLessThanOrEqual(popoverBounds.viewportWidth);
  expect(popoverBounds.popover.width).toBeGreaterThan(160);
});

test("grows the preview area when the browser viewport gets taller", async ({ page }) => {
  const measurePreviewPanelHeight = async () => {
    return page.locator(".preview-panel").evaluate((element) => element.getBoundingClientRect().height);
  };

  await page.setViewportSize({ width: 1500, height: 1000 });
  const shorterHeight = await measurePreviewPanelHeight();

  await page.setViewportSize({ width: 1500, height: 1400 });
  const tallerHeight = await measurePreviewPanelHeight();

  expect(tallerHeight).toBeGreaterThan(shorterHeight + 120);
});

test("keeps the preview panel large and the connection status compact", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1000 });

  const layout = await page.evaluate(() => {
    const previewPanel = document.querySelector(".preview-panel");
    const connectionStatus = document.querySelector("#connectionStatus");

    if (!previewPanel || !connectionStatus) {
      throw new Error("Expected preview panel and connection status to exist");
    }

    return {
      previewHeight: previewPanel.getBoundingClientRect().height,
      statusHeight: connectionStatus.getBoundingClientRect().height,
      previewBottom: previewPanel.getBoundingClientRect().bottom,
      statusTop: connectionStatus.getBoundingClientRect().top,
    };
  });

  expect(layout.previewHeight).toBeGreaterThan(300);
  expect(layout.statusHeight).toBeLessThan(180);
  expect(layout.previewHeight).toBeGreaterThan(layout.statusHeight * 3);
  expect(layout.statusTop).toBeGreaterThanOrEqual(layout.previewBottom);
  expect(layout.statusTop - layout.previewBottom).toBeLessThanOrEqual(16);
});

test("keeps additional line control groups reachable in the right-side inspector", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.locator("#textInput").fill("DPT\nRN\nBSN");

  const lineTitles = page.locator(".line-control-title");
  await expect(lineTitles).toHaveCount(3);
  await expect(lineTitles.nth(2)).toHaveText("Line 3");

  const inspector = page.locator("#lineControls");
  const beforeScrollTop = await inspector.evaluate((node) => node.scrollTop);
  await lineTitles.nth(2).scrollIntoViewIfNeeded();
  await expect(lineTitles.nth(2)).toBeVisible();
  await expect.poll(async () => {
    return inspector.evaluate((node) => node.scrollTop);
  }).toBeGreaterThanOrEqual(beforeScrollTop);

  const inspectorMetrics = await inspector.evaluate((node) => ({
    clientHeight: node.clientHeight,
    scrollHeight: node.scrollHeight,
    overflowY: getComputedStyle(node).overflowY,
  }));

  expect(inspectorMetrics.overflowY).toBe("auto");
  expect(inspectorMetrics.scrollHeight).toBeGreaterThanOrEqual(inspectorMetrics.clientHeight);
});

test("keeps wheel zoom without rendering floating zoom controls", async ({ page }) => {
  await expect(page.locator(".zoom-controls")).toHaveCount(0);
  await expect(page.locator("#zoomOutButton")).toHaveCount(0);
  await expect(page.locator("#zoomInButton")).toHaveCount(0);
  await expect(page.locator("#zoomResetButton")).toHaveCount(0);
  await expect(page.locator("#zoomOutput")).toHaveCount(0);

  const previewPanel = page.locator(".preview-panel");
  const previewSizeBefore = await page.locator("#preview").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
    };
  });

  await previewPanel.hover();
  await page.mouse.wheel(0, -500);

  await expect.poll(async () => {
    return page.locator("#preview").evaluate((element) => element.getBoundingClientRect().width);
  }).toBeGreaterThan(previewSizeBefore.width);

  const previewSizeAfter = await page.locator("#preview").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
    };
  });

  expect(previewSizeAfter.height).toBeGreaterThan(previewSizeBefore.height);
});

test("supports zooming the preview up to the higher production ceiling", async ({ page }) => {
  const previewPanel = page.locator(".preview-panel");
  const preview = page.locator("#preview");
  const previewWidthBefore = await preview.evaluate((element) => element.getBoundingClientRect().width);

  await previewPanel.hover();
  for (let step = 0; step < 20; step += 1) {
    await page.mouse.wheel(0, -1000);
  }

  await expect.poll(async () => {
    return preview.evaluate((element) => element.getBoundingClientRect().width);
  }).toBeGreaterThan(previewWidthBefore * 4);
});

test("zooms the preview with a two-finger pinch gesture", async ({ page }) => {
  const previewPanel = page.locator(".preview-panel");
  const preview = page.locator("#preview");
  const previewWidthBefore = await preview.evaluate((element) => element.getBoundingClientRect().width);
  const panelBox = await previewPanel.boundingBox();
  expect(panelBox).not.toBeNull();

  const centerX = panelBox.x + panelBox.width / 2;
  const centerY = panelBox.y + panelBox.height / 2;

  await previewPanel.dispatchEvent("pointerdown", {
    bubbles: true,
    cancelable: true,
    pointerId: 11,
    pointerType: "touch",
    isPrimary: true,
    clientX: centerX - 35,
    clientY: centerY,
  });
  await previewPanel.dispatchEvent("pointerdown", {
    bubbles: true,
    cancelable: true,
    pointerId: 12,
    pointerType: "touch",
    isPrimary: false,
    clientX: centerX + 35,
    clientY: centerY,
  });
  await previewPanel.dispatchEvent("pointermove", {
    bubbles: true,
    cancelable: true,
    pointerId: 11,
    pointerType: "touch",
    isPrimary: true,
    clientX: centerX - 70,
    clientY: centerY,
  });
  await previewPanel.dispatchEvent("pointermove", {
    bubbles: true,
    cancelable: true,
    pointerId: 12,
    pointerType: "touch",
    isPrimary: false,
    clientX: centerX + 70,
    clientY: centerY,
  });

  await expect.poll(async () => {
    return preview.evaluate((element) => element.getBoundingClientRect().width);
  }).toBeGreaterThan(previewWidthBefore * 1.25);
});

test("pans the zoomed preview with a one-finger drag gesture", async ({ page }) => {
  const previewPanel = page.locator(".preview-panel");

  await previewPanel.hover();
  await page.mouse.wheel(0, -1000);

  const panelBox = await previewPanel.boundingBox();
  expect(panelBox).not.toBeNull();

  await previewPanel.evaluate((element) => {
    element.scrollLeft = 220;
    element.scrollTop = 180;
  });

  const beforePan = await previewPanel.evaluate((element) => ({
    scrollLeft: element.scrollLeft,
    scrollTop: element.scrollTop,
  }));

  const startX = panelBox.x + (panelBox.width * 0.55);
  const startY = panelBox.y + (panelBox.height * 0.55);

  await previewPanel.dispatchEvent("pointerdown", {
    bubbles: true,
    cancelable: true,
    pointerId: 21,
    pointerType: "touch",
    isPrimary: true,
    clientX: startX,
    clientY: startY,
  });
  await previewPanel.dispatchEvent("pointermove", {
    bubbles: true,
    cancelable: true,
    pointerId: 21,
    pointerType: "touch",
    isPrimary: true,
    clientX: startX + 80,
    clientY: startY + 60,
  });
  await previewPanel.dispatchEvent("pointerup", {
    bubbles: true,
    cancelable: true,
    pointerId: 21,
    pointerType: "touch",
    isPrimary: true,
    clientX: startX + 80,
    clientY: startY + 60,
  });

  const afterPan = await previewPanel.evaluate((element) => ({
    scrollLeft: element.scrollLeft,
    scrollTop: element.scrollTop,
  }));

  expect(afterPan.scrollLeft).toBeLessThan(beforePan.scrollLeft);
});

test("pans the preview with middle-click drag", async ({ page }) => {
  const previewPanel = page.locator(".preview-panel");

  await previewPanel.hover();
  await page.mouse.wheel(0, -1000);

  const panelBox = await previewPanel.boundingBox();
  expect(panelBox).not.toBeNull();

  const beforePan = await previewPanel.evaluate((element) => ({
    cursor: window.getComputedStyle(element).cursor,
    scrollLeft: element.scrollLeft,
    scrollTop: element.scrollTop,
  }));

  const startX = panelBox.x + (panelBox.width * 0.65);
  const startY = panelBox.y + (panelBox.height * 0.65);

  await page.mouse.move(startX, startY);
  await page.mouse.down({ button: "middle" });

  await expect.poll(async () => {
    return previewPanel.evaluate((element) => window.getComputedStyle(element).cursor);
  }).toBe("grabbing");

  await page.mouse.move(startX - 120, startY - 90, { steps: 8 });

  await expect.poll(async () => {
    return previewPanel.evaluate((element) => ({
      scrollLeft: element.scrollLeft,
      scrollTop: element.scrollTop,
    }));
  }).not.toEqual({
    scrollLeft: beforePan.scrollLeft,
    scrollTop: beforePan.scrollTop,
  });

  await page.mouse.up({ button: "middle" });

  await expect.poll(async () => {
    return previewPanel.evaluate((element) => window.getComputedStyle(element).cursor);
  }).toBe(beforePan.cursor);
});

test("allows the backing border slider to reach 0 mm", async ({ page }) => {
  await page.locator("#backingInput").fill("0");
  await expect(page.locator("#backingInput")).toHaveValue("0");
  await expect(page.locator("#backingOutput")).toHaveValue("0.0");
});

test("renders lock text height inline without its own bordered section", async ({ page }) => {
  await page.locator("#textInput").fill("Savannah\nRN");

  const firstLineLockStyles = await page.locator('.line-control-card[data-line-index="0"] .line-control-toggle').evaluate((element) => {
    const styles = window.getComputedStyle(element);
    return {
      backgroundColor: styles.backgroundColor,
      borderTopWidth: styles.borderTopWidth,
      borderRightWidth: styles.borderRightWidth,
      borderBottomWidth: styles.borderBottomWidth,
      borderLeftWidth: styles.borderLeftWidth,
      paddingTop: styles.paddingTop,
      paddingRight: styles.paddingRight,
      paddingBottom: styles.paddingBottom,
      paddingLeft: styles.paddingLeft,
    };
  });

  expect(firstLineLockStyles).toEqual({
    backgroundColor: "rgba(0, 0, 0, 0)",
    borderTopWidth: "0px",
    borderRightWidth: "0px",
    borderBottomWidth: "0px",
    borderLeftWidth: "0px",
    paddingTop: "0px",
    paddingRight: "0px",
    paddingBottom: "0px",
    paddingLeft: "0px",
  });
});

test("renders the preview guide with thin solid blue outer and inner lines", async ({ page }) => {
  await expect(page.locator("#preview rect.preview-guide-box")).toHaveCount(1);
  await expect(page.locator("#preview circle.preview-guide-box")).toHaveCount(1);

  const guideStyles = await page.evaluate(() => {
    const box = document.querySelector("#preview rect.preview-guide-box");
    const circle = document.querySelector("#preview circle.preview-guide-box");
    const innerLines = Array.from(document.querySelectorAll("#preview line.preview-guide-inner-line"));
    if (!(box instanceof SVGRectElement) || !(circle instanceof SVGCircleElement)) {
      return null;
    }

    const boxStyle = window.getComputedStyle(box);
    const circleStyle = window.getComputedStyle(circle);
    const lineStyle = innerLines.length ? window.getComputedStyle(innerLines[0]) : null;
    const verticalLines = innerLines
      .filter((line) => line.getAttribute("x1") === line.getAttribute("x2"))
      .sort((left, right) => Number(left.getAttribute("x1")) - Number(right.getAttribute("x1")));
    const horizontalLines = innerLines
      .filter((line) => line.getAttribute("y1") === line.getAttribute("y2"))
      .sort((top, bottom) => Number(top.getAttribute("y1")) - Number(bottom.getAttribute("y1")));

    return {
      boxStroke: boxStyle.stroke,
      circleStroke: circleStyle.stroke,
      boxDashArray: boxStyle.strokeDasharray,
      circleDashArray: circleStyle.strokeDasharray,
      boxStrokeWidth: boxStyle.strokeWidth,
      circleStrokeWidth: circleStyle.strokeWidth,
      innerLineCount: innerLines.length,
      innerLineStroke: lineStyle?.stroke ?? null,
      innerLineDashArray: lineStyle?.strokeDasharray ?? null,
      innerLineStrokeWidth: lineStyle?.strokeWidth ?? null,
      verticalSpacingMm: verticalLines.length === 2
        ? Number(verticalLines[1].getAttribute("x1")) - Number(verticalLines[0].getAttribute("x1"))
        : null,
      horizontalSpacingMm: horizontalLines.length === 2
        ? Number(horizontalLines[1].getAttribute("y1")) - Number(horizontalLines[0].getAttribute("y1"))
        : null,
    };
  });

  expect(guideStyles.boxStroke).toBe("rgb(12, 150, 217)");
  expect(guideStyles.circleStroke).toBe("rgb(12, 150, 217)");
  expect(guideStyles.boxDashArray).toBe("none");
  expect(guideStyles.circleDashArray).toBe("none");
  expect(guideStyles.boxStrokeWidth).toBe("0.05px");
  expect(guideStyles.circleStrokeWidth).toBe("0.05px");
  expect(guideStyles.innerLineCount).toBe(4);
  expect(guideStyles.innerLineStroke).toBe("rgb(12, 150, 217)");
  expect(guideStyles.innerLineDashArray).toBe("none");
  expect(guideStyles.innerLineStrokeWidth).toBe("0.05px");
  expect(guideStyles.verticalSpacingMm).toBeCloseTo(1.6 * 25.4, 6);
  expect(guideStyles.horizontalSpacingMm).toBeCloseTo(1.1 * 25.4, 6);
});

test("renders the analyzed backing preview in red", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah");
  await completeDesign(page, "Design 1");

  const backingFill = await page.evaluate(() => {
    const paths = Array.from(document.querySelectorAll("#preview path"));
    const backing = paths.find((path) => !path.classList.contains("face-layer"));
    return backing?.getAttribute("fill") ?? null;
  });

  expect(backingFill).toBe("rgb(255, 0, 0)");

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("renders the live backing preview in red while editing", async ({ page }) => {
  await page.locator("#textInput").fill("Savannah");
  await expect(page.locator("#connectionStatusLabel")).not.toHaveText("Analyzing layout...", { timeout: 15000 });

  const backingPixel = await page.evaluate(async () => {
    const backingImage = document.querySelector("#preview image");
    if (!(backingImage instanceof SVGImageElement)) {
      return null;
    }

    const href = backingImage.getAttribute("href");
    if (!href) {
      return null;
    }

    const image = new Image();
    image.src = href;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        if (data[offset + 3] < 240) {
          continue;
        }

        return [data[offset], data[offset + 1], data[offset + 2], data[offset + 3]];
      }
    }

    return null;
  });

  expect(backingPixel).toEqual([255, 0, 0, 255]);
});

test("keeps stretched live backing preview away from raster image edges", async ({ page }) => {
  await page.locator("#textInput").fill("DPMOT");
  await page.locator("#globalVerticalScaleInput").fill("1.5");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="verticalScale"]').fill("1.5");
  await expect(page.locator("#preview image:not(.face-layer)")).toHaveCount(1);

  const backingEdges = await measurePreviewImageEdges(page, "#preview image:not(.face-layer)");

  expect(backingEdges).not.toBeNull();
  expect(backingEdges.edgeCounts).toEqual({
    topCount: 0,
    bottomCount: 0,
    leftCount: 0,
    rightCount: 0,
  });
  expect(backingEdges.paddingPx.top).toBeGreaterThan(0);
  expect(backingEdges.paddingPx.bottom).toBeGreaterThan(0);
  expect(backingEdges.paddingPx.left).toBeGreaterThan(0);
  expect(backingEdges.paddingPx.right).toBeGreaterThan(0);
});

test("keeps stretched cached backing SVG inside the analyzed layout bounds", async ({ page }) => {
  await page.locator("#textInput").fill("DPMOT");
  await page.locator("#globalVerticalScaleInput").fill("1.5");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="verticalScale"]').fill("1.5");

  await completeDesign(page, "Design 1");
  await expect(page.locator("#preview path:not(.face-layer)")).toHaveCount(1);

  const savedSnapshot = productionBatchSnapshots.get(page);
  const savedBuild = savedSnapshot?.orderItems?.[0]?.cachedBuild;
  const savedLayout = savedBuild?.layout;
  const backingPath = savedBuild?.analysis?.backingPath;

  expect(typeof backingPath).toBe("string");
  expect(backingPath.length).toBeGreaterThan(0);

  const backingExtents = measureSvgPathPointExtents(backingPath);
  expect(backingExtents.maxY).toBeLessThan(savedLayout.heightMm - 0.5);
});
test("keeps descenders inside the live face preview image", async ({ page }) => {
  await page.locator("#textInput").fill("Mackenzie");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]').fill("28");
  await expect(page.locator("#preview .face-layer")).toHaveCount(1);

  const edgeContact = await page.evaluate(async () => {
    const face = document.querySelector("#preview .face-layer");
    if (!(face instanceof SVGImageElement)) {
      return null;
    }

    const href = face.getAttribute("href");
    if (!href) {
      return null;
    }

    const image = new Image();
    image.src = href;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);

    let maxY = -1;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (data[(y * width + x) * 4 + 3] <= 32) {
          continue;
        }

        maxY = Math.max(maxY, y);
      }
    }

    return {
      height,
      maxY,
      touchesBottom: maxY === height - 1,
    };
  });

  expect(edgeContact).not.toBeNull();
  expect(edgeContact.touchesBottom).toBe(false);
});

test("keeps text inside the guide and centered for Mark RN", async ({ page }) => {
  await page.locator("#textInput").fill("Mark\nRN");
  await expect(page.locator("#connectionStatusLabel")).not.toHaveText("Analyzing layout...", { timeout: 15000 });

  const metrics = await measureVisibleTextBounds(page);

  expect(metrics.textWidthMm).toBeLessThanOrEqual(metrics.guideWidthMm + 0.01);
  expect(metrics.textHeightMm).toBeLessThanOrEqual(metrics.guideHeightMm + 0.01);
  expect(Math.abs(metrics.deltaX)).toBeLessThanOrEqual(0.05);
  expect(Math.abs(metrics.deltaY)).toBeLessThanOrEqual(0.05);
});

test("keeps a longer two-line layout inside the guide", async ({ page }) => {
  await page.locator("#textInput").fill("Christopher\nMSN RN");
  await expect(page.locator("#connectionStatusLabel")).not.toHaveText("Analyzing layout...", { timeout: 15000 });

  const metrics = await measureVisibleTextBounds(page);

  expect(metrics.textWidthMm).toBeLessThanOrEqual(metrics.guideWidthMm + 0.01);
  expect(metrics.textHeightMm).toBeLessThanOrEqual(metrics.guideHeightMm + 0.01);
});

test("restores the current batch after refresh and completes it when requested", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await page.locator("#backingInput").fill("4.2");
  await page.locator("#weldExportedDesignInput").uncheck();
  await expect(page.locator("#orderCountOutput")).toHaveText("1");
  await completeDesign(page, "Design 1");

  await page.reload();

  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 1");
  await expect(page.locator("#textInput")).toHaveValue("Savannah\nRN");
  await expect(page.locator("#backingInput")).toHaveValue("4.2");
  await expect(page.locator("#weldExportedDesignInput")).not.toBeChecked();

  await clickBatchAction(page, "Complete Batch");
  await expect(page.locator("#confirmationDialogDescription")).toContainText(
    /Mark every order in this production batch complete|not Ready\/Exported or export-ready/,
  );
  await confirmBatchDialog(page, /Complete Acrylic Batch/);

  await expect(page.locator("#orderCountOutput")).toHaveText("0");
  await expect(page.getByLabel("Selected design editor")).toHaveClass(/is-hidden/);
});

test("keeps the production batch scroll position when selecting a row", async ({ page }) => {
  for (let index = 0; index < 14; index += 1) {
    await clickBatchAction(page, "Add Design");
  }

  await expect(page.locator("#orderCountOutput")).toHaveText("15");

  const queue = page.locator("#orderList");
  const targetRow = page.locator("#orderList .order-row").filter({ hasText: "Design 13" });

  await targetRow.scrollIntoViewIfNeeded();

  const scrollTopBefore = await queue.evaluate((node) => {
    node.scrollTop = Math.max(0, node.scrollTop - 40);
    return node.scrollTop;
  });

  expect(scrollTopBefore).toBeGreaterThan(0);

  await targetRow.getByRole("button").click();

  const scrollTopAfter = await queue.evaluate((node) => node.scrollTop);

  expect(scrollTopAfter).toBeGreaterThan(0);
  expect(Math.abs(scrollTopAfter - scrollTopBefore)).toBeLessThanOrEqual(4);
});

test("uses a lighter hover color for inactive production batch rows", async ({ page }) => {
  await clickBatchAction(page, "Add Design");

  const firstRow = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  const secondRow = page.locator("#orderList .order-row").filter({ hasText: "Design 2" });
  const secondItem = secondRow.locator(".order-item");

  await firstRow.locator(".order-item").click();

  const activeBackground = await firstRow.evaluate((element) => window.getComputedStyle(element).backgroundColor);
  await secondItem.hover();
  await expect.poll(async () => {
    return secondRow.evaluate((element) => window.getComputedStyle(element).backgroundColor);
  }).toBe("rgb(244, 251, 250)");
  const hoveredBackground = await secondRow.evaluate((element) => window.getComputedStyle(element).backgroundColor);
  const hoveredItemBackground = await secondItem.evaluate((element) => window.getComputedStyle(element).backgroundColor);

  expect(activeBackground).toBe("rgb(234, 247, 246)");
  expect(hoveredBackground).not.toBe(activeBackground);
  expect(hoveredItemBackground).toBe("rgba(0, 0, 0, 0)");
});

test("applies a pressed-state hook to editor and queue command buttons", async ({ page }) => {
  await page.locator("#textInput").fill("Savannah");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("RN");
  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();

  const editorProperties = ["transform"];
  await expect(measurePressedState(page, "#captureButton", editorProperties)).resolves.toMatchObject({
    changedProperties: editorProperties,
    releasedProperties: editorProperties,
  });
  await expect(measurePressedState(page, "#completeNextButton", editorProperties)).resolves.toMatchObject({
    changedProperties: editorProperties,
    releasedProperties: editorProperties,
  });

  await openBatchTools(page);

  const queueProperties = ["transform"];
  await expect(measurePressedState(page, "#importClipboardButton", queueProperties)).resolves.toMatchObject({
    changedProperties: queueProperties,
    releasedProperties: queueProperties,
  });

  await openBatchTools(page);

  const dangerProperties = ["transform"];
  await expect(measurePressedState(page, "#clearBatchButton", dangerProperties)).resolves.toMatchObject({
    changedProperties: dangerProperties,
    releasedProperties: dangerProperties,
  });
});

test("persists per-line lock text height state across refresh for multi-line designs", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");

  const firstLineCard = page.locator('.line-control-card[data-line-index="0"]');
  const secondLineCard = page.locator('.line-control-card[data-line-index="1"]');
  const firstLineLock = firstLineCard.locator('[data-setting="lockTextHeight"]');
  const secondLineLock = secondLineCard.locator('[data-setting="lockTextHeight"]');
  const firstLineHeight = firstLineCard.locator('[data-setting="fontSizeMm"]');
  const secondLineHeight = secondLineCard.locator('[data-setting="fontSizeMm"]');

  await firstLineLock.check();
  await expect(firstLineHeight).toBeEnabled();
  await firstLineHeight.fill("41");
  await secondLineHeight.fill("29");
  await expect(secondLineLock).not.toBeChecked();
  await completeDesign(page, "Design 1");

  await page.reload();

  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(page.locator("#textInput")).toHaveValue("Savannah\nRN");
  await expect(firstLineLock).toBeChecked();
  await expect(secondLineLock).not.toBeChecked();
  await expect(firstLineHeight).toBeEnabled();
  await expect(firstLineHeight).toHaveValue("41");
  await expect(secondLineHeight).toHaveValue("29");
});

test("requires re-complete when lock text height changes a scaled design", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeDesign(page, "Design 1");

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  const firstLineLock = page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]');

  await expect(exportDesignButton(page)).toBeEnabled();
  await firstLineLock.check();

  await expect(firstLineLock).toBeChecked();
  await expect(row).toContainText("In progress");
  await expect(completeButton(page)).toBeEnabled();
  await expect(exportDesignButton(page)).toBeDisabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("shows a preset overflow menu above Global Settings with layout and preset actions inside it", async ({ page }) => {
  const presetsCard = page.locator('[aria-label="Preset selection controls"]');
  const globalSettingsCard = page.locator('[aria-label="Global settings controls"]');
  const presetNameLabel = presetsCard.getByText("Preset Name", { exact: true });
  const presetsInput = page.locator("#presetInput");
  const presetToolsMenu = page.locator(".preset-tools-menu");
  const presetToolsToggle = page.locator(".preset-tools-toggle");
  const copyLayoutButton = page.locator("#copyLayoutPlacementButton");
  const pasteLayoutButton = page.locator("#pasteLayoutPlacementButton");
  const saveAsNewPresetButton = page.locator("#saveAsNewPresetButton");
  const overwritePresetButton = page.locator("#overwritePresetButton");
  const assignPresetToListingButton = page.locator("#assignPresetToListingButton");
  const reloadPresetButton = page.locator("#reloadPresetButton");
  const weldExportedDesignInput = page.locator("#weldExportedDesignInput");
  const globalHorizontalStretch = page.locator("#globalHorizontalScaleInput");
  const globalVerticalStretch = page.locator("#globalVerticalScaleInput");
  const backingBorderInput = page.locator("#backingInput");

  await expect(presetsCard).toBeVisible();
  await expect(globalSettingsCard).toBeVisible();
  await expect(presetsCard.locator(".section-heading > span")).toHaveText("Preset");
  await expect(globalSettingsCard.getByText("Global Settings", { exact: true })).toBeVisible();
  await expect(presetNameLabel).toBeVisible();
  await expect(presetsInput).toBeVisible();
  await expect(presetToolsMenu).toBeVisible();
  await expect(presetToolsToggle).toBeVisible();
  await expect(copyLayoutButton).toBeHidden();
  await expect(pasteLayoutButton).toBeHidden();
  await expect(saveAsNewPresetButton).toBeHidden();
  await expect(overwritePresetButton).toBeHidden();
  await expect(assignPresetToListingButton).toBeHidden();
  await expect(reloadPresetButton).toBeHidden();

  await openPresetTools(page);
  await expect(copyLayoutButton).toBeVisible();
  await expect(pasteLayoutButton).toBeVisible();
  await expect(copyLayoutButton).toHaveText("Copy Layout");
  await expect(pasteLayoutButton).toHaveText("Paste Layout");
  await expect(copyLayoutButton).toBeEnabled();
  await expect(pasteLayoutButton).toBeDisabled();

  await expect(saveAsNewPresetButton).toBeVisible();
  await expect(saveAsNewPresetButton).toHaveText("Save as New Preset");
  await expect(overwritePresetButton).toBeVisible();
  await expect(overwritePresetButton).toHaveText("Overwrite");
  await expect(assignPresetToListingButton).toBeVisible();
  await expect(reloadPresetButton).toBeVisible();
  await expect(weldExportedDesignInput).toBeVisible();
  await expect(globalHorizontalStretch).toBeVisible();
  await expect(globalVerticalStretch).toBeVisible();
  await expect(backingBorderInput).toBeVisible();

  const completeButtonBox = await completeButton(page).boundingBox();
  const presetToolsToggleBox = await presetToolsToggle.boundingBox();
  const copyLayoutButtonBox = await copyLayoutButton.boundingBox();
  const pasteLayoutButtonBox = await pasteLayoutButton.boundingBox();
  const presetsCardBox = await presetsCard.boundingBox();
  const globalSettingsCardBox = await globalSettingsCard.boundingBox();
  const presetsInputBox = await presetsInput.boundingBox();
  const saveAsNewPresetButtonBox = await saveAsNewPresetButton.boundingBox();
  const overwritePresetButtonBox = await overwritePresetButton.boundingBox();
  const assignPresetToListingButtonBox = await assignPresetToListingButton.boundingBox();
  const weldExportedDesignInputBox = await weldExportedDesignInput.boundingBox();

  expect(copyLayoutButtonBox).not.toBeNull();
  expect(pasteLayoutButtonBox).not.toBeNull();
  expect(completeButtonBox).not.toBeNull();
  expect(presetToolsToggleBox).not.toBeNull();
  expect(presetsCardBox).not.toBeNull();
  expect(globalSettingsCardBox).not.toBeNull();
  expect(presetsInputBox).not.toBeNull();
  expect(saveAsNewPresetButtonBox).not.toBeNull();
  expect(overwritePresetButtonBox).not.toBeNull();
  expect(assignPresetToListingButtonBox).not.toBeNull();
  expect(weldExportedDesignInputBox).not.toBeNull();

  expect(presetToolsToggleBox.y).toBeGreaterThanOrEqual(presetsCardBox.y);
  expect(presetToolsToggleBox.y).toBeLessThan(presetsInputBox.y);
  expect(copyLayoutButtonBox.y).toBeGreaterThanOrEqual(presetToolsToggleBox.y);
  expect(pasteLayoutButtonBox.y).toBeGreaterThanOrEqual(presetToolsToggleBox.y);
  expect(presetsCardBox.y).toBeLessThan(globalSettingsCardBox.y);
  expect(presetsInputBox.y).toBeLessThan(globalSettingsCardBox.y);
  expect(saveAsNewPresetButtonBox.x).toBeGreaterThanOrEqual(copyLayoutButtonBox.x);
  expect(overwritePresetButtonBox.x).toBeGreaterThanOrEqual(copyLayoutButtonBox.x);
  expect(assignPresetToListingButtonBox.x).toBeGreaterThanOrEqual(copyLayoutButtonBox.x);
  expect(globalSettingsCardBox.y).toBeLessThan(weldExportedDesignInputBox.y);
  expect(copyLayoutButtonBox.height).toBeLessThan(completeButtonBox.height);
  expect(pasteLayoutButtonBox.height).toBeLessThan(completeButtonBox.height);
});

test("closes queue and preset overflow menus when clicking outside them", async ({ page }) => {
  const queueMenu = page.locator(".batch-header .batch-tools-menu");
  const presetMenu = page.locator(".preset-tools-menu");

  await openBatchTools(page);
  await expect(queueMenu).toHaveAttribute("open", "");
  await page.locator("#activeOrderName").click();
  await expect(queueMenu).not.toHaveAttribute("open", "");

  await openPresetTools(page);
  await expect(presetMenu).toHaveAttribute("open", "");
  await page.locator("#textInput").click();
  await expect(presetMenu).not.toHaveAttribute("open", "");
});

test("copies layout controls onto another design without copying text", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  const copyLayoutButton = page.locator("#copyLayoutPlacementButton");
  const pasteLayoutButton = page.locator("#pasteLayoutPlacementButton");

  await page.locator("#textInput").fill("Savannah\nRN");
  await page.locator("#presetInput").selectOption("preset-d9b4f2a6c731");
  await page.locator("#backingInput").fill("3.4");
  await page.locator("#weldExportedDesignInput").uncheck();
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]').fill("1.27");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]').fill("40");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="lineBridgeMm"]').fill("2.2");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="verticalScale"]').fill("1.18");

  await openPresetTools(page);
  await expect(copyLayoutButton).toBeEnabled();
  await clickPresetAction(page, "Copy Layout");
  await expectWorkflowAlertSuccess(page, "Copied layout controls from Design 1.");
  await openPresetTools(page);
  await expect(pasteLayoutButton).toBeDisabled();

  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Taylor\nDNP\nFNP");
  await page.locator("#presetInput").selectOption("preset-c3e8a1d7f520");
  await page.locator('.line-control-card[data-line-index="2"] [data-setting="fontSizeMm"]').fill("28");
  await page.locator('.line-control-card[data-line-index="2"] [data-setting="horizontalScale"]').fill("1.77");

  await completeDesign(page, "Design 2");
  const targetRow = page.locator("#orderList .order-row").filter({ hasText: "Design 2" });
  await expect(targetRow).toContainText("Ready");
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();
  await openPresetTools(page);
  await expect(pasteLayoutButton).toBeDisabled();
  await clickPresetAction(page, "Copy Layout");
  await expectWorkflowAlertSuccess(page, "Copied layout controls from Design 1.");

  await targetRow.locator(".order-item").click();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 2");
  await openPresetTools(page);
  await expect(pasteLayoutButton).toBeEnabled();

  await clickPresetAction(page, "Paste Layout");

  await expectWorkflowAlertSuccess(page, "Pasted layout controls from Design 1 onto Design 2.");
  await expect(page.locator("#textInput")).toHaveValue("Taylor\nDNP\nFNP");
  await expect(page.locator("#presetInput")).toHaveValue("preset-d9b4f2a6c731");
  await expect(page.locator("#backingInput")).toHaveValue("3.4");
  await expect(page.locator("#weldExportedDesignInput")).not.toBeChecked();
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="fontId"]')).toHaveValue("skywalk");
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]')).toHaveValue("1.27");
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]')).toHaveValue("40");
  await expect(page.locator('.line-control-card[data-line-index="1"] [data-setting="fontId"]')).toHaveValue("candlepin");
  await expect(page.locator('.line-control-card[data-line-index="1"] [data-setting="lineBridgeMm"]')).toHaveValue("2.2");
  await expect(page.locator('.line-control-card[data-line-index="1"] [data-setting="verticalScale"]')).toHaveValue("1.18");
  await expect(page.locator('.line-control-card[data-line-index="2"] [data-setting="fontId"]')).toHaveValue("somekind");
  await expect(page.locator('.line-control-card[data-line-index="2"] [data-setting="fontSizeMm"]')).toHaveValue("28");
  await expect(page.locator('.line-control-card[data-line-index="2"] [data-setting="horizontalScale"]')).toHaveValue("1.77");
  await expect(targetRow).toContainText("In progress");
  await expect(targetRow.locator(".order-analysis-indicator.ok")).toHaveCount(0);
  await expect(targetRow.locator(".order-analysis-indicator.warning")).toHaveCount(0);
  await expect(targetRow.locator(".order-analysis-indicator.running")).toHaveCount(0);
  await expect(completeButton(page)).toBeEnabled();
  await expect(exportDesignButton(page)).toBeDisabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("preserves completed export-ready state when a pasted layout is unchanged", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  const copyLayoutButton = page.locator("#copyLayoutPlacementButton");
  const pasteLayoutButton = page.locator("#pasteLayoutPlacementButton");

  await page.locator("#textInput").fill("Savannah\nRN");
  await page.locator("#presetInput").selectOption("preset-d9b4f2a6c731");
  await page.locator("#backingInput").fill("3.4");
  await page.locator("#weldExportedDesignInput").uncheck();
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]').fill("1.27");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]').fill("40");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="lineBridgeMm"]').fill("2.2");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="verticalScale"]').fill("1.18");
  await clickPresetAction(page, "Copy Layout");

  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Taylor\nDNP");
  await page.locator("#presetInput").selectOption("preset-d9b4f2a6c731");
  await page.locator("#backingInput").fill("3.4");
  await page.locator("#weldExportedDesignInput").uncheck();
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]').fill("1.27");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]').fill("40");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="lineBridgeMm"]').fill("2.2");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="verticalScale"]').fill("1.18");

  await completeDesign(page, "Design 2");
  const targetRow = page.locator("#orderList .order-row").filter({ hasText: "Design 2" });
  await expect(targetRow).toContainText("Ready");
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();
  await clickPresetAction(page, "Copy Layout");
  await targetRow.locator(".order-item").click();
  await openPresetTools(page);
  await expect(pasteLayoutButton).toBeEnabled();

  await clickPresetAction(page, "Paste Layout");

  await expectWorkflowAlertSuccess(page, "Layout controls already match on Design 2.");
  await expect(targetRow).toContainText("Ready");
  await expect(targetRow.locator(".order-analysis-indicator.ok, .order-analysis-indicator.warning")).toHaveCount(1);
  await expect(completeButton(page)).toBeDisabled();
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("restores complete and export state when pasted controls return to a previously completed layout", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  const copyLayoutButton = page.locator("#copyLayoutPlacementButton");
  const pasteLayoutButton = page.locator("#pasteLayoutPlacementButton");

  await page.locator("#textInput").fill("Savannah\nRN");
  await page.locator("#presetInput").selectOption("preset-d9b4f2a6c731");
  await page.locator("#backingInput").fill("3.4");
  await page.locator("#weldExportedDesignInput").uncheck();
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]').fill("1.27");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]').fill("40");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="lineBridgeMm"]').fill("2.2");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="verticalScale"]').fill("1.18");
  await clickPresetAction(page, "Copy Layout");

  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Taylor\nDNP");
  await page.locator("#presetInput").selectOption("preset-d9b4f2a6c731");
  await page.locator("#backingInput").fill("3.4");
  await page.locator("#weldExportedDesignInput").uncheck();
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]').fill("1.27");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="fontSizeMm"]').fill("40");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="lineBridgeMm"]').fill("2.2");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="verticalScale"]').fill("1.18");

  await completeDesign(page, "Design 2");
  const targetRow = page.locator("#orderList .order-row").filter({ hasText: "Design 2" });
  await expect(targetRow).toContainText("Ready");
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]').fill("1.11");
  await expect(targetRow).toContainText("In progress");
  await expect(completeButton(page)).toBeEnabled();
  await expect(exportDesignButton(page)).toBeDisabled();

  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();
  await clickPresetAction(page, "Copy Layout");
  await targetRow.locator(".order-item").click();
  await openPresetTools(page);
  await expect(pasteLayoutButton).toBeEnabled();

  await clickPresetAction(page, "Paste Layout");

  await expectWorkflowAlertSuccess(page, "Pasted layout controls from Design 1 onto Design 2.");
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]')).toHaveValue("1.27");
  await expect(targetRow).toContainText("Ready");
  await expect(targetRow.locator(".order-analysis-indicator.ok, .order-analysis-indicator.warning")).toHaveCount(1);
  await expect(completeButton(page)).toBeDisabled();
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("warns when a pasted layout cannot include extra source lines", async ({ page }) => {
  const copyLayoutButton = page.locator("#copyLayoutPlacementButton");
  const pasteLayoutButton = page.locator("#pasteLayoutPlacementButton");

  await page.locator("#textInput").fill("Taylor\nDNP\nFNP");
  await page.locator("#presetInput").selectOption("preset-c3e8a1d7f520");
  await page.locator('.line-control-card[data-line-index="2"] [data-setting="fontSizeMm"]').fill("28");
  await page.locator('.line-control-card[data-line-index="2"] [data-setting="horizontalScale"]').fill("1.77");
  await clickPresetAction(page, "Copy Layout");

  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Savannah\nRN");
  await page.locator("#presetInput").selectOption("preset-a1f4c8e2b601");
  await page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]').fill("1.05");
  await page.locator('.line-control-card[data-line-index="1"] [data-setting="fontSizeMm"]').fill("31");
  await openPresetTools(page);
  await expect(pasteLayoutButton).toBeEnabled();

  await clickPresetAction(page, "Paste Layout");

  await expectWorkflowAlertMessage(
    page,
    "Pasted layout controls from Design 1 onto Design 2.",
    "Applied 2 of 3 source lines",
  );
  await expect(page.locator("#textInput")).toHaveValue("Savannah\nRN");
  await expect(page.locator("#presetInput")).toHaveValue("preset-c3e8a1d7f520");
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="fontId"]')).toHaveValue("skywalk");
  await expect(page.locator('.line-control-card[data-line-index="1"] [data-setting="fontId"]')).toHaveValue("somekind");
  await expect(completeButton(page)).toBeEnabled();
  await expect(page.locator('.line-control-card[data-line-index="0"] [data-setting="horizontalScale"]')).toHaveValue("1");
  await expect(page.locator('.line-control-card[data-line-index="1"] [data-setting="fontSizeMm"]')).toHaveValue("23");
});

test(PENDING_SAVE_RESELECT_TEST_TITLE, async ({ page }) => {
  await installSupabaseSession(page);
  await installDefaultProductionBatchRoutes(page);
  await page.route("**/api/preset-snapshot**", route => route.fulfill({
    json: {
      workspaceKey: "primary",
      snapshot: {
        version: 1,
        defaultPresetId: "preset-pending-save",
        presets: [{
          schemaVersion: 1,
          id: "preset-pending-save",
          name: "Pending save regression",
          globalDefaults: { backingMm: 3.1, weldExportedDesign: true },
          lineDefaults: { fontId: "candlepin", bridgeMm: 0.5 },
          lineRules: [],
          listingAssignments: [{ listingId: "listing-pending-save", lineOverrides: [] }],
        }],
      },
    },
  }));
  let snapshot = {
    batch: { id: "batch-1", workspaceId: "workspace-1" },
    activeOrderItemId: "pending-save-1",
    orderItems: ["Avery", "Taylor"].map((text, index) => ({
      id: `pending-save-${index + 1}`,
      revision: 1,
      text,
      status: "in-progress",
      source: { listingId: "listing-pending-save", orderNumber: `pending-${index + 1}` },
      settings: { text, presetId: "preset-pending-save", backingMm: 3.1, lines: [{ fontId: "candlepin", bridgeMm: 0.5 }] },
    })),
  };
  await page.route("**/api/production-batch**", async route => {
    if (route.request().method() === "PUT") {
      snapshot = applyProductionBatchSaveRequest(snapshot, route.request().postDataJSON());
    }
    productionBatchSnapshots.set(page, snapshot);
    await route.fulfill({ json: snapshot });
  });
  let releaseAnalysis;
  const analysisGate = new Promise(resolve => { releaseAnalysis = resolve; });
  await page.route("**/api/layout-analyze", async route => {
    await analysisGate;
    await route.fulfill({ json: buildMockAnalysisResponse() });
  });

  try {
    await page.goto("/production-batch");
    await waitForProductionBatchStartup(page);
    await expect(page.locator("#textInput")).toHaveValue("Avery");
    await page.locator("#textInput").fill("Avery\nRN");
    await page.locator("#backingInput").fill("3.7");
    await completeAndNextButton(page).click();
    await expect(page.locator("#textInput")).toHaveValue("Taylor");

    const row = page.locator("#orderList .order-row").filter({ hasText: "Avery" });
    await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();
    await row.click();
    await expect(page.locator("#textInput")).toHaveValue("Avery\nRN");
    await expect(page.locator("#backingInput")).toHaveValue("3.7");
    await expect(completeButton(page)).toBeDisabled();
    await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();

    releaseAnalysis();
    await expectSavedProductionBatchSnapshot(page, saved => saved?.orderItems?.some(order => (
      order.id === "pending-save-1"
      && order.text === "Avery\nRN"
      && order.settings.backingMm === 3.7
      && order.status === "captured"
      && order.cachedBuild?.analysis?.connectedComponentCount === 1
    )));
    await page.reload();
    await waitForProductionBatchStartup(page);
    await expect(page.locator("#textInput")).toHaveValue("Avery\nRN");
    await expect(page.locator("#backingInput")).toHaveValue("3.7");
    await expect(exportDesignButton(page)).toBeEnabled();
  } finally {
    releaseAnalysis();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("does not restore a stale completed analysis badge after geometry changes during analysis", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeButton(page).click();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  const card = page.locator("#connectionStatus");
  await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(card.locator(".order-analysis-indicator.running")).toBeVisible();

  await page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]').check();
  await expect(row).toContainText("In progress");
  await expect(completeButton(page)).toBeEnabled();
  await expect(row.locator(".order-analysis-indicator.running")).toHaveCount(0);
  await expect(card.locator(".order-analysis-indicator.running")).toHaveCount(0);
  await expect(card.locator(".order-analysis-indicator.ok")).toHaveCount(0);
  await expect(card.locator(".order-analysis-indicator.warning")).toHaveCount(0);

  await expect(row.locator(".order-analysis-indicator.ok")).toHaveCount(0, { timeout: 20000 });
  await expect(row.locator(".order-analysis-indicator.warning")).toHaveCount(0);
  await expect(row.locator(".order-analysis-indicator.running")).toHaveCount(0);

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("downgrades an abandoned first-time in-flight analysis to a retryable draft after refresh", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeButton(page).click();
  await page.reload();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(row).toContainText("In progress");
  await expect(completeButton(page)).toBeEnabled();
  await expect(exportDesignButton(page)).toBeDisabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("does not publish first-time in-flight analysis as a completed remote design", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeButton(page).click();

  await expectSavedProductionBatchSnapshot(page, (snapshot) => {
    const [order] = snapshot?.orderItems || [];
    return order
      && order.text === "Savannah\nRN"
      && order.status === "in-progress"
      && order.cachedBuild === null
      && order.savedSettingsSignature === null
      && order.completedSettingsSignature === null
      && order.analysisBadge === null
      && order.pendingAnalysisSignature === null;
  });

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(row).toContainText("Ready", { timeout: 20000 });
  await expectSavedProductionBatchSnapshot(page, (snapshot) => {
    const [order] = snapshot?.orderItems || [];
    return order
      && order.status === "captured"
      && order.cachedBuild?.analysis?.connectedComponentCount === 1
      && typeof order.savedSettingsSignature === "string"
      && order.pendingAnalysisSignature === null;
  });

  await page.reload();
  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(row).toContainText("Ready");
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("keeps completed save newer than a delayed draft autosave", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });
  await page.unroute("**/api/production-batch");
  await page.unroute("**/api/production-batch**");

  let savedProductionBatchSnapshot = productionBatchSnapshots.get(page);
  const productionBatchSavePayloads = [];
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(savedProductionBatchSnapshot),
    });
  });
  await page.route("**/api/production-batch**", async (route) => {
    if (route.request().method() === "POST") {
      savedProductionBatchSnapshot = {
        ...savedProductionBatchSnapshot,
        activeOrderItemId: null,
        orderItems: [],
      };
      productionBatchSnapshots.set(page, savedProductionBatchSnapshot);
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(savedProductionBatchSnapshot),
      });
      return;
    }

    if (route.request().method() !== "PUT") {
      await route.fallback();
      return;
    }

    const requestSnapshot = route.request().postDataJSON()?.snapshot;
    productionBatchSavePayloads.push(requestSnapshot);
    if (productionBatchSavePayloads.length === 1) {
      await page.waitForTimeout(700);
    }
    savedProductionBatchSnapshot = applyProductionBatchSaveRequest(savedProductionBatchSnapshot, route.request().postDataJSON());
    productionBatchSnapshots.set(page, savedProductionBatchSnapshot);
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(savedProductionBatchSnapshot),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await expect.poll(() => productionBatchSavePayloads.length).toBe(1);
  await completeButton(page).click();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(row).toContainText("Ready", { timeout: 20000 });
  await expect.poll(() => productionBatchSavePayloads.length).toBe(2);
  await expectSavedProductionBatchSnapshot(page, (snapshot) => {
    const [order] = snapshot?.orderItems || [];
    return order
      && order.status === "captured"
      && order.cachedBuild?.analysis?.connectedComponentCount === 1
      && typeof order.savedSettingsSignature === "string"
      && order.pendingAnalysisSignature === null;
  });

  await page.reload();
  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(row).toContainText("Ready");
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("downgrades stale exported state when restored settings no longer match saved geometry", async ({ page }) => {
  await page.locator("#textInput").fill("Savannah\nRN");
  await completeDesign(page, "Design 1");
  const currentSnapshot = productionBatchSnapshots.get(page);
  const [savedOrder] = currentSnapshot.orderItems;
  const staleExportedOrder = {
    ...savedOrder,
    status: "exported",
    text: "Savannah\nRN",
    settings: {
      ...savedOrder.settings,
      text: "Savannah\nRN",
      backingMm: Number(savedOrder.settings.backingMm) + 0.4,
    },
  };
  productionBatchSnapshots.set(page, {
    ...currentSnapshot,
    orderItems: [staleExportedOrder],
  });
  await page.route("**/api/production-batch?batchId=batch-1", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(productionBatchSnapshots.get(page)),
    });
  });

  await page.reload();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(row).toContainText("In progress");
  await expect(row).not.toContainText("Exported");
  await expect(completeButton(page)).toBeEnabled();
  await expect(exportDesignButton(page)).toBeDisabled();
});

test("restores modified exported designs as complete rather than exported after saving", async ({ page }) => {
  await page.route("**/api/export-svg", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "image/svg+xml; charset=utf-8",
      body: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    });
  });
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeDesign(page, "Design 1");
  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await clickEditorToolButton(page, "#downloadButton");
  await expect(row).toContainText("Exported");

  await page.locator("#backingInput").fill("3.7");
  await expect(row).toContainText("In progress");
  await completeButton(page).click();
  await expect(row).toContainText("Ready", { timeout: 20000 });
  await expect(row).not.toContainText("Exported");
  await expectSavedProductionBatchSnapshot(page, (snapshot) => {
    const [order] = snapshot?.orderItems || [];
    return order
      && order.status === "captured"
      && order.settings?.backingMm === 3.7
      && order.cachedBuild?.analysis?.connectedComponentCount === 1;
  });

  await page.reload();
  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(row).toContainText("Ready");
  await expect(row).not.toContainText("Exported");
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("silently retries a transient completed-design save failure", async ({ page }) => {
  let putAttempts = 0;
  const consoleMessages = [];
  page.on("console", (message) => {
    consoleMessages.push(message.text());
  });
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });
  await page.route("**/api/production-batch**", async (route) => {
    const snapshot = route.request().postDataJSON()?.snapshot;
    if (route.request().method() !== "PUT" || snapshot?.orderItems?.[0]?.status !== "captured") {
      await route.fallback();
      return;
    }

    putAttempts += 1;
    if (putAttempts === 1) {
      await route.fulfill({
        status: 503,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ error: "temporary persistence failure" }),
      });
      return;
    }

    await route.fallback();
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeButton(page).click();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect.poll(() => putAttempts >= 2, { timeout: 20000 }).toBe(true);
  await expect(row.locator(".order-analysis-indicator.ok")).toBeVisible();
  await expect(row.locator(".order-analysis-indicator.error")).toHaveCount(0);
  await expect(page.locator("#productionBatchSaveFailureDialog")).not.toBeVisible();
  await expect.poll(() => consoleMessages.some((message) => (
    message.includes("Production batch save attempt failed")
    && message.includes("temporary persistence failure")
  ))).toBe(true);
  await expectSavedProductionBatchSnapshot(page, (snapshot) => snapshot?.orderItems?.[0]?.text === "Savannah\nRN");

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("treats a committed save with a lost response as successfully saved", async ({ page }) => {
  let capturedPutAttempts = 0;
  let committedSnapshot = null;
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });
  await page.route("**/api/production-batch**", async (route) => {
    if (route.request().method() === "GET" && committedSnapshot) {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(committedSnapshot),
      });
      return;
    }

    const requestSnapshot = route.request().postDataJSON()?.snapshot;
    if (route.request().method() !== "PUT" || requestSnapshot?.orderItems?.[0]?.status !== "captured") {
      await route.fallback();
      return;
    }

    capturedPutAttempts += 1;
    if (capturedPutAttempts === 1) {
      committedSnapshot = structuredClone(requestSnapshot);
      committedSnapshot.orderItems[0].revision = 2;
      committedSnapshot.orderItems[0].designRevision = 2;
      productionBatchSnapshots.set(page, committedSnapshot);
      await route.abort("connectionreset");
      return;
    }

    if (capturedPutAttempts === 2) {
      await route.fulfill({
        status: 409,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          error: "Revision conflict",
          details: {
            orderItemId: committedSnapshot.orderItems[0].id,
            revision: 2,
            designRevision: 2,
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(committedSnapshot),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeButton(page).click();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect.poll(() => capturedPutAttempts >= 2, { timeout: 20000 }).toBe(true);
  await expect(row.locator(".order-analysis-indicator.ok")).toBeVisible();
  await expect(row.locator(".order-analysis-indicator.error")).toHaveCount(0);
  await expect(page.locator("#productionBatchSaveFailureDialog")).not.toBeVisible();
  await expect(page.locator("#importStatus")).not.toContainText("newer version");
  await expect(completeButton(page)).toBeDisabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("shows reload guidance and blocks later saves when completed analysis cannot be persisted", async ({ page }) => {
  let putAttempts = 0;
  const consoleMessages = [];
  page.on("console", (message) => {
    consoleMessages.push(message.text());
  });
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });
  await page.route("**/api/production-batch**", async (route) => {
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON() || {};
      if (payload.action === "complete") {
        savedProductionBatchSnapshot = {
          ...savedProductionBatchSnapshot,
          activeOrderItemId: null,
          orderItems: [],
        };
      } else if (payload.action === "remove-item") {
        const remainingOrderItems = savedProductionBatchSnapshot.orderItems
          .filter((order) => order.id !== payload.orderItemId);
        savedProductionBatchSnapshot = {
          ...savedProductionBatchSnapshot,
          activeOrderItemId: payload.activeOrderItemId || remainingOrderItems[0]?.id || null,
          orderItems: remainingOrderItems,
        };
      } else {
        await route.fulfill({
          status: 400,
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({ error: "Unsupported production batch action." }),
        });
        return;
      }

      productionBatchSnapshots.set(page, savedProductionBatchSnapshot);
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(savedProductionBatchSnapshot),
      });
      return;
    }

    const snapshot = route.request().postDataJSON()?.snapshot;
    if (route.request().method() !== "PUT" || snapshot?.orderItems?.[0]?.status !== "captured") {
      await route.fallback();
      return;
    }

    putAttempts += 1;
    await route.fulfill({
      status: 500,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "forced persistence failure" }),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeButton(page).click();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(row.locator(".order-analysis-indicator.error")).toBeVisible({ timeout: 20000 });
  await expect(row.locator(".order-analysis-indicator.ok")).toHaveCount(0);
  await expect(row.locator(".order-analysis-indicator.error")).toHaveAttribute("title", /Save failed:/);
  await expect(completeButton(page)).toBeDisabled();
  await expect(exportDesignButton(page)).toBeDisabled();
  await expect(page.locator("#importStatus")).toContainText("forced persistence failure");
  await expect(page.locator("#importStatus")).toHaveAttribute("data-state", "error");
  await expect.poll(() => putAttempts >= 2).toBe(true);

  const dialog = page.locator("#productionBatchSaveFailureDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#productionBatchSaveFailureTitle")).toHaveText("Design Could Not Be Saved");
  await expect(dialog.locator("#productionBatchSaveFailureDescription")).toContainText("Reload the app before continuing");
  await expect(dialog.locator("#reloadProductionBatchAfterSaveFailureButton")).toHaveText("Reload App");
  await expect(dialog.locator("#keepProductionBatchSaveFailureOpenButton")).toHaveText("Keep App Open");
  await dialog.locator("#keepProductionBatchSaveFailureOpenButton").click();
  await expect(dialog).not.toBeVisible();
  const attemptsAfterBlocking = putAttempts;
  await page.waitForTimeout(500);
  expect(putAttempts).toBe(attemptsAfterBlocking);
  await expect(completeButton(page)).toBeDisabled();
  await expect(completeAndNextButton(page)).toBeDisabled();
  await expect(page.locator("#textInput")).toHaveValue("Savannah\nRN");
  await expect.poll(() => consoleMessages.some((message) => (
    message.includes("Production batch save failed after recovery")
    && message.includes("forced persistence failure")
  ))).toBe(true);

  await page.evaluate(() => {
    document.querySelector("#productionBatchSaveFailureDialog")?.showModal();
  });
  await Promise.all([
    page.waitForEvent("load"),
    dialog.locator("#reloadProductionBatchAfterSaveFailureButton").click(),
  ]);
  await waitForProductionBatchStartup(page);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType("navigation")[0]?.type)).toBe("reload");
  await expect(dialog).not.toBeVisible();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("preserves uploaded-font settings and allows fresh Save for old font geometry", async ({ page }) => {
  const fontUrl = new URL("/public/fonts/Somekind.ttf", page.url()).href;
  await page.route("**/api/fonts**", route => route.fulfill({
    json: { fonts: SEEDED_FONT_RECORDS.map(font => font.id === "somekind" ? { ...font, public_url: fontUrl } : font) },
  }));
  await page.reload();
  await waitForProductionBatchStartup(page);
  await page.route("**/api/layout-analyze", route => route.fulfill({ json: buildMockAnalysisResponse({ fontResolutionVersion: 1 }) }));
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Example\nRN");
  await page.locator('[data-line-index="1"] select[data-setting="fontId"]').selectOption("somekind");
  await completeButton(page).click();
  await expect(exportDesignButton(page)).toBeEnabled();
  const snapshot = productionBatchSnapshots.get(page);
  const saved = snapshot.orderItems.find(order => order.settings.text === "Example\nRN");
  expect(saved).toBeTruthy();
  delete saved.cachedBuild.analysis.fontResolutionVersion;
  saved.source = { listingId: "uploaded-font-listing", manualPresetOverride: false };
  await page.route("**/api/preset-snapshot**", route => route.fulfill({ json: { snapshot: {
    version: 1,
    defaultPresetId: saved.settings.presetId,
    presets: [{ schemaVersion: 1, id: saved.settings.presetId, name: "Mapped preset", lineDefaults: { fontId: "candlepin" },
      globalDefaults: { backingMm: 3.1 }, lineRules: [],
      listingAssignments: [{ listingId: "uploaded-font-listing", lineOverrides: [] }] }],
  } } }));
  await page.reload();
  await waitForProductionBatchStartup(page);
  await expect(page.locator('[data-line-index="1"] select[data-setting="fontId"]')).toHaveValue("somekind");
  await expect(completeButton(page)).toBeEnabled();
  await expect(exportDesignButton(page)).toBeDisabled();
  await completeButton(page).click();
  await expect(exportDesignButton(page)).toBeEnabled();
  await expect(completeButton(page)).toBeDisabled();
});

test("clears stale saved geometry signatures that have no completed build after refresh", async ({ page }) => {
  await page.locator("#textInput").fill("Savannah\nRN");
  await page.evaluate(() => {
    const raw = window.localStorage.getItem("thankfulforyou.designBatch");
    if (!raw) {
      return;
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.orderItems) || !parsed.orderItems.length) {
      return;
    }

    const [order] = parsed.orderItems;
    order.savedSettingsSignature = JSON.stringify(order.settings);
    order.pendingAnalysisSignature = null;
    order.analysisBadge = null;
    order.cachedBuild = null;
    order.previousCompletedBuild = null;
    order.status = "in-progress";
    window.localStorage.setItem("thankfulforyou.designBatch", JSON.stringify(parsed));
  });

  await page.reload();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(row).toContainText("In progress");
  await expect(completeButton(page)).toBeEnabled();
  await expect(exportDesignButton(page)).toBeDisabled();
});

test("keeps the newest analysis request authoritative when Complete is clicked twice", async ({ page }) => {
  let requestCount = 0;
  await page.route("**/api/layout-analyze", async (route) => {
    requestCount += 1;
    await new Promise((resolve) => setTimeout(resolve, requestCount === 1 ? 700 : 1400));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  const firstLineLock = page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]');

  await completeButton(page).click();
  await firstLineLock.check();
  await completeButton(page).click();
  await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();

  await page.waitForTimeout(900);
  await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();

  await expect(row).toContainText("Ready", { timeout: 20000 });
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("keeps the newest same-geometry analysis retry authoritative", async ({ page }) => {
  let requestCount = 0;
  await page.route("**/api/layout-analyze", async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fulfill({
        status: 500,
        contentType: "text/plain; charset=utf-8",
        body: "forced analysis failure",
      });
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });

  await completeButton(page).click();
  await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(completeButton(page)).toBeDisabled();
  await expect(page.locator("#connectionStatusLabel")).toContainText("Analysis failed", { timeout: 20000 });
  await expect(completeButton(page)).toBeEnabled();

  await completeButton(page).click();
  await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(page.locator("#connectionStatusLabel")).not.toContainText("Analysis failed", { timeout: 2000 });

  await expect(row).toContainText("Ready", { timeout: 20000 });
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("restores the completed state when geometry is reverted before analysis finishes", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeButton(page).click();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  const firstLineLock = page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]');

  await firstLineLock.check();
  await expect(row).toContainText("In progress");

  await firstLineLock.uncheck();

  await expect(row).toContainText("Ready");
  await expect(exportDesignButton(page)).toBeEnabled({ timeout: 20000 });
  await expect(completeButton(page)).toBeDisabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("ignores an abandoned analysis failure after reverting to a completed geometry", async ({ page }) => {
  let requestCount = 0;
  await page.route("**/api/layout-analyze", async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(buildMockAnalysisResponse()),
      });
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 500,
      contentType: "text/plain; charset=utf-8",
      body: "forced analysis failure",
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeDesign(page, "Design 1");
  await expect(exportDesignButton(page)).toBeEnabled();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  const firstLineLock = page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]');

  await firstLineLock.check();
  await completeButton(page).click();
  await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();

  await firstLineLock.uncheck();
  await expect(row).toContainText("Ready");
  await expect(exportDesignButton(page)).toBeEnabled();
  await expect(page.locator("#connectionStatusLabel")).not.toContainText("Analysis failed", { timeout: 20000 });

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("restores the previous completed geometry after refresh during a newer in-flight analysis", async ({ page }) => {
  let requestCount = 0;
  await page.route("**/api/layout-analyze", async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(buildMockAnalysisResponse()),
      });
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeDesign(page, "Design 1");

  const firstLineLock = page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]');
  await firstLineLock.check();
  await completeButton(page).click();
  await page.reload();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  const restoredFirstLineLock = page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]');
  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(row).toContainText("Ready");
  await expect(completeButton(page)).toBeDisabled();
  await expect(exportDesignButton(page)).toBeEnabled();

  await restoredFirstLineLock.uncheck();
  await expect(row).toContainText("Ready");
  await expect(completeButton(page)).toBeDisabled();
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("preserves the newest completed geometry across refresh after the operator moves on to a newer draft", async ({ page }) => {
  let requestCount = 0;
  await page.route("**/api/layout-analyze", async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(buildMockAnalysisResponse()),
      });
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeDesign(page, "Design 1");

  const firstLineLock = page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]');
  const secondLineHeight = page.locator('.line-control-card[data-line-index="1"] [data-setting="fontSizeMm"]');

  await firstLineLock.check();
  await completeButton(page).click();
  await secondLineHeight.fill("29");
  await page.waitForTimeout(1200);
  await page.reload();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(page.locator("#importStatus")).toBeHidden();
  await expect(row).toContainText("Ready");
  await expect(completeButton(page)).toBeDisabled();
  await expect(exportDesignButton(page)).toBeEnabled();

  await secondLineHeight.fill("34");
  await expect(row).toContainText("Ready", { timeout: 20000 });
  await expect(completeButton(page)).toBeDisabled();
  await expect(exportDesignButton(page)).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("restores the previous completed geometry when a newer in-flight analysis is abandoned", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Savannah\nRN");
  await completeDesign(page, "Design 1");
  await expect(exportDesignButton(page)).toBeEnabled();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  const firstLineLock = page.locator('.line-control-card[data-line-index="0"] [data-setting="lockTextHeight"]');

  await firstLineLock.check();
  await expect(row).toContainText("In progress");
  await completeButton(page).click();
  await expect(row.locator(".order-analysis-indicator.running")).toBeVisible();

  await firstLineLock.uncheck();
  await expect(row).toContainText("Ready", { timeout: 20000 });
  await expect(completeButton(page)).toBeDisabled();
  await expect(exportDesignButton(page)).toBeEnabled();
  await expect(page.locator("#connectionStatusLabel")).toContainText("Single connected face piece");
  await expect(page.locator("#connectionStatus .order-analysis-indicator.ok")).toBeVisible();

  await clickBatchAction(page, "Add Design");
  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();
  await expect(page.locator("#connectionStatusLabel")).toContainText("Single connected face piece");
  await expect(exportDesignButton(page)).toBeEnabled();
  await expect(page.locator("#connectionStatus .order-analysis-indicator.ok")).toBeVisible();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("shows guide overflow when a locked line prevents fit", async ({ page }) => {
  await page.locator("#textInput").fill("Mark\nRN");

  const firstLineCard = page.locator('.line-control-card[data-line-index="0"]');
  const secondLineCard = page.locator('.line-control-card[data-line-index="1"]');
  await firstLineCard.locator('[data-setting="lockTextHeight"]').check();
  await firstLineCard.locator('[data-setting="fontSizeMm"]').fill("55");
  await secondLineCard.locator('[data-setting="fontSizeMm"]').fill("30");

  await expect.poll(async () => {
    return page.evaluate(() => document.body.innerText);
  }).toContain("Guide overflow");
});

test("deletes a single design from the queue", async ({ page }) => {
  await clickBatchAction(page, "Add Design");
  await expect(page.locator("#orderCountOutput")).toHaveText("2");

  await page.getByRole("button", { name: "Delete Design 1" }).click();
  await expect(page.locator("#confirmationDialogDescription")).toContainText("Delete Design 1");
  await confirmBatchDialog(page, "Delete Design?");

  await expect(page.locator("#orderCountOutput")).toHaveText("1");
  await expect(page.locator("#orderList .order-row")).toHaveCount(1);
  await expect(page.locator("#activeOrderName")).toHaveText("Design 1");
});

test(PRODUCTION_BATCH_AMAZON_LABEL_TEST_TITLE, async ({ page }) => {
  const amazonOrderNumber = "114-0233450-6206634";
  await installSupabaseSession(page);
  await page.route("**/api/batch-session", route => route.fulfill({
    json: {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1", name: "Thankful For You" },
      batch: { id: "batch-1", workspaceId: "workspace-1" },
    },
  }));
  await page.route("**/api/production-batch**", route => route.fulfill({
    json: {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "amazon-item-1",
      orderItems: [{
        id: "amazon-item-1",
        revision: 1,
        text: "Anna\nRN",
        status: "in-progress",
        source: {
          marketplace: "amazon",
          orderNumber: amazonOrderNumber,
          buyerName: "Anna K WengerKeller",
        },
        settings: {
          text: "Anna\nRN",
          presetId: "preset-oval",
          backingMm: 2.2,
          weldExportedDesign: true,
          lines: [
            { fontId: "candlepin", bridgeMm: 0.5, lineBridgeMm: 0.5, offsetXMm: 0, fontSizeMm: 34, horizontalScale: 1, verticalScale: 1, lockTextHeight: false },
            { fontId: "somekind", bridgeMm: 0.5, lineBridgeMm: 0.5, offsetXMm: 0, fontSizeMm: 24, horizontalScale: 1, verticalScale: 1, lockTextHeight: false },
          ],
        },
      }],
    },
  }));
  await page.route("**/api/orders**", route => route.fulfill({ json: { orders: [] } }));
  await page.route("**/api/layout-analyze", route => route.fulfill({
    json: buildMockAnalysisResponse(),
  }));

  await page.goto("/production-batch");
  await waitForProductionBatchStartup(page);

  await expect(page.locator("#activeOrderMeta")).toContainText(`Amazon #${amazonOrderNumber}`);
  await expect(page.locator("#activeOrderMeta")).not.toContainText("Etsy");
});

test(PRODUCTION_BATCH_AMAZON_FONT_TEST_TITLE, async ({ page }) => {
  const customization = JSON.parse(readFileSync(AMAZON_CUSTOMIZATION_FIXTURE_URL, "utf8"));
  await installSupabaseSession(page);
  await page.route("**/api/batch-session", route => route.fulfill({
    json: {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1", name: "Thankful For You" },
      batch: { id: "batch-1", workspaceId: "workspace-1" },
    },
  }));
  await page.route("**/api/production-batch**", route => route.fulfill({
    json: {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: `amazon-order-item:${customization.orderItemId}`,
      orderItems: [{
        id: `amazon-order-item:${customization.orderItemId}`,
        revision: 1,
        text: "Alicia\nRN",
        unmatchedOptions: [{ name: "Badge Shape", value: "Rectangle" }],
        status: "in-progress",
        source: {
          marketplace: "amazon",
          orderNumber: customization.orderId,
          buyerName: "Alicia",
          listingTitle: customization.title,
          quantity: customization.quantity,
          colorName: "Glitter Blue",
          customerFontSelections: [
            { lineIndex: 0, name: "Skywalk" },
            { lineIndex: 1, name: "Somekind" },
          ],
        },
        settings: {
          text: "Alicia\nRN",
          presetId: "preset-a1f4c8e2b601",
          backingMm: 3.1,
          weldExportedDesign: true,
          lines: [
            { fontId: "skywalk", bridgeMm: 0.5, lineBridgeMm: 0.5, offsetXMm: 0, fontSizeMm: 34, horizontalScale: 1, verticalScale: 1, lockTextHeight: false },
            { fontId: "somekind", bridgeMm: 0.5, lineBridgeMm: 0.5, offsetXMm: 0, fontSizeMm: 34, horizontalScale: 1, verticalScale: 1, lockTextHeight: false },
          ],
        },
      }],
    },
  }));
  await page.route("**/api/orders**", route => route.fulfill({ json: { orders: [] } }));
  await page.route("**/api/layout-analyze", route => route.fulfill({
    json: buildMockAnalysisResponse(),
  }));

  await page.goto("/production-batch");
  await waitForProductionBatchStartup(page);

  await expect(page.locator("#activeOrderName")).toHaveText(`#${customization.orderId}`);
  await expect(page.locator("#customerFontSelections")).toHaveText([
    "Line 1 Font: Skywalk (Skywalk Laser)",
    "Line 2 Font: Somekind (Somekind)",
  ].join(""));
  await expect(page.locator("#customerFontSelections + #unmatchedOptions")).toContainText("Badge Shape: Rectangle");
  await expect(page.locator('.line-control-card[data-line-index="0"] select[data-setting="fontId"]')).toHaveValue("skywalk");
  await expect(page.locator('.line-control-card[data-line-index="1"] select[data-setting="fontId"]')).toHaveValue("somekind");

  const box = (selector) => page.locator(selector).boundingBox();
  await page.setViewportSize({ width: 1920, height: 912 });
  const details = await box(".listing-reference-details");
  const text = await box("#textInput");
  expect(details.x + details.width).toBeLessThanOrEqual(text.x);
  expect((await box(".editor-top-card")).height).toBeLessThan(240);
  const status = await box("#connectionStatus");
  expect(status.y + status.height).toBeLessThanOrEqual(912);
  const expectGuideLabelsInsidePanel = () => expect.poll(() => page.evaluate(() => {
    const panel = document.querySelector(".preview-panel").getBoundingClientRect();
    return Array.from(document.querySelectorAll("#preview .preview-guide-label, #preview .preview-guide-box")).every((node) => {
      const rect = node.getBoundingClientRect();
      return rect.top >= panel.top && rect.bottom <= panel.bottom && rect.left >= panel.left && rect.right <= panel.right;
    });
  })).toBe(true);
  await expectGuideLabelsInsidePanel();

  await page.setViewportSize({ width: 1536, height: 730 });
  const narrowDetails = await box(".listing-reference-details");
  const narrowText = await box("#textInput");
  const narrowNotes = await box("#customNotesInput");
  expect(narrowText.y).toBeGreaterThan(narrowDetails.y + narrowDetails.height);
  expect(narrowNotes.y).toBe(narrowText.y);
  await expectGuideLabelsInsidePanel();
});

test(FONT_ALIAS_DIALOG_TEST_TITLE, async ({ page }) => {
  // Break caught: imported font values are rendered without resolution context or a safe, keyboard-friendly mapper.
  await installSupabaseSession(page);
  await page.route("**/api/fonts**", route => route.fulfill({
    json: {
      fonts: [
        { id: "candlepin", display_name: "Candlepin Laser", family_name: "CandlepinLaser", public_url: "public/fonts/Candlepin-Laser.otf", file_format: "otf", version: 1 },
        { id: "skywalk", display_name: "Crushed Lemonade", family_name: "SkywalkLaser", public_url: "public/fonts/SkywalkLaserRegular.otf", file_format: "otf", version: 1 },
        { id: "somekind", display_name: "Somekind", family_name: "Somekind", public_url: "public/fonts/Somekind.ttf", file_format: "ttf", version: 1 },
        { id: "super-boys", display_name: "Super Boys", family_name: "Somekind", public_url: "public/fonts/Somekind.ttf", file_format: "ttf", version: 1, archived_at: "2026-08-01T00:00:00.000Z" },
      ],
    },
  }));
  await page.route("**/api/batch-session", route => route.fulfill({
    json: { operator: { id: "user-1", email: "mark@example.com" }, workspace: { id: "workspace-1", name: "Thankful For You" }, batch: { id: "batch-1", workspaceId: "workspace-1" } },
  }));
  await page.route("**/api/production-batch**", route => route.fulfill({
    json: {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "order-1",
      fontAliases: [
        { id: "alias-1", aliasName: "Lemonade", normalizedAlias: "lemonade", fontId: "skywalk", font: { id: "skywalk", displayName: "Crushed Lemonade", archivedAt: null, deletedAt: null } },
        { id: "alias-2", aliasName: "Super Boy", normalizedAlias: "super boy", fontId: "super-boys", font: { id: "super-boys", displayName: "Super Boys", archivedAt: "2026-08-01T00:00:00.000Z", deletedAt: null } },
      ],
      orderItems: [{
        id: "order-1", revision: 7, designId: "design-1", designRevision: 11, text: "Avery\nRN\nBSN", status: "in-progress",
        source: { customerFontSelections: [{ lineIndex: 0, name: "Lemonade" }, { lineIndex: 1, name: "<img src=x onerror=alert(1)>" }, { lineIndex: 2, name: "Super Boy" }] },
        settings: { text: "Avery\nRN\nBSN", presetId: "preset-a1f4c8e2b601", backingMm: 3.1, weldExportedDesign: true, lines: [{ fontId: "skywalk" }, { fontId: "somekind" }, { fontId: "super-boys" }] },
      }],
    },
  }));
  await page.route("**/api/orders**", route => route.fulfill({ json: { orders: [] } }));
  await page.route("**/api/layout-analyze", route => route.fulfill({ json: buildMockAnalysisResponse() }));

  await page.goto("/production-batch");
  await waitForProductionBatchStartup(page);

  const rows = page.locator("#customerFontSelections .customer-font-selection");
  await expect(rows.nth(0)).toContainText("Line 1 Font: Lemonade (Crushed Lemonade)");
  await expect(rows.nth(1)).toContainText("Line 2 Font: <img src=x onerror=alert(1)> (Unmapped)");
  await expect(rows.nth(2)).toContainText("Line 3 Font: Super Boy (Super Boys — archived)");
  await expect(rows.nth(1).locator("img")).toHaveCount(0);
  await expect(rows.nth(0).getByRole("button", { name: "Change font mapping" })).toBeVisible();

  const mapButton = rows.nth(1).getByRole("button", { name: "Map font" });
  await mapButton.click();
  const dialog = page.getByRole("dialog", { name: "Map Marketplace Font" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#fontAliasMarketplaceName")).toHaveText("<img src=x onerror=alert(1)>");
  await expect(dialog.locator("#fontAliasConfirmButton")).toBeDisabled();
  await expect(dialog.locator("#fontAliasPreview")).toContainText("RN");
  await dialog.locator("#fontAliasSearchInput").fill("Some");
  await expect(dialog.locator("#fontAliasFontSelect option")).toHaveText(["Select a font", "Somekind"]);
  await dialog.locator("#fontAliasFontSelect").selectOption("somekind");
  await expect(dialog.locator("#fontAliasConfirmButton")).toBeEnabled();
  await expect(dialog.locator("#fontAliasPreview")).toHaveCSS("font-family", /WorkspaceFont_736f6d656b696e64/i);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(mapButton).toBeFocused();
});

test("applies a loaded alias when a later imported text line is materialized", async ({ page }) => {
  // Break caught: later line creation ignores aliases loaded with the production batch snapshot.
  await installSupabaseSession(page);
  await page.route("**/api/batch-session", route => route.fulfill({
    json: {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1", name: "Thankful For You" },
      batch: { id: "batch-1", workspaceId: "workspace-1" },
    },
  }));
  await page.route("**/api/production-batch**", route => route.fulfill({
    json: {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "amazon-item-1",
      fontAliases: [{ aliasName: "Lemonade", normalizedAlias: "lemonade", fontId: "skywalk" }],
      orderItems: [{
        id: "amazon-item-1",
        revision: 1,
        text: "Maria",
        status: "in-progress",
        source: {
          marketplace: "amazon",
          orderNumber: "114-0233450-6206634",
          customerFontSelections: [{ lineIndex: 1, name: "Lemonade" }],
        },
        settings: {
          text: "Maria",
          presetId: "preset-a1f4c8e2b601",
          backingMm: 3.1,
          weldExportedDesign: true,
          lines: [{ fontId: "candlepin", bridgeMm: 0.5, lineBridgeMm: 0.5, offsetXMm: 0, fontSizeMm: 34, horizontalScale: 1, verticalScale: 1, lockTextHeight: false }],
        },
      }],
    },
  }));
  await page.route("**/api/orders**", route => route.fulfill({ json: { orders: [] } }));
  await page.route("**/api/layout-analyze", route => route.fulfill({ json: buildMockAnalysisResponse() }));

  await page.goto("/production-batch");
  await waitForProductionBatchStartup(page);
  await page.locator("#textInput").fill("Maria\nRN");

  await expect(page.locator('.line-control-card[data-line-index="1"] select[data-setting="fontId"]')).toHaveValue("skywalk");
  await expect(page.locator("#customerFontSelections")).toContainText("Line 2 Font: Lemonade");
});

test(PRODUCTION_BATCH_INHERITED_FONT_TEST_TITLE, async ({ page }) => {
  await installSupabaseSession(page);
  await page.route("**/api/preset-snapshot**", route => route.fulfill({
    json: {
      workspaceKey: "primary",
      snapshot: {
        version: 1,
        defaultPresetId: "preset-line-one-font",
        presets: [{
          schemaVersion: 1,
          id: "preset-line-one-font",
          name: "Line one font",
          globalDefaults: { backingMm: 3.1, weldExportedDesign: true },
          lineDefaults: { fontId: "candlepin", bridgeMm: 0.5 },
          lineRules: [],
          listingAssignments: [{ listingId: "listing-4159641554", lineOverrides: [] }],
        }],
      },
    },
  }));
  await page.route("**/api/batch-session", route => route.fulfill({
    json: {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1", name: "Thankful For You" },
      batch: { id: "batch-1", workspaceId: "workspace-1" },
    },
  }));
  await page.route("**/api/production-batch**", route => route.fulfill({
    json: {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: "etsy-item-4159641554",
      orderItems: [{
        id: "etsy-item-4159641554",
        revision: 1,
        text: "Avery RN",
        status: "in-progress",
        source: {
          marketplace: "etsy",
          orderNumber: "4159641554",
          listingId: "listing-4159641554",
          customerFontSelections: [{ lineIndex: 0, name: "Skywalk" }],
        },
        settings: {
          text: "Avery RN",
          presetId: "preset-line-one-font",
          backingMm: 3.1,
          weldExportedDesign: true,
          lines: [{ fontId: "skywalk", bridgeMm: 0.5 }],
        },
      }],
    },
  }));
  await page.route("**/api/orders**", route => route.fulfill({ json: { orders: [] } }));
  await page.route("**/api/layout-analyze", route => route.fulfill({ json: buildMockAnalysisResponse() }));

  await page.goto("/production-batch");
  await waitForProductionBatchStartup(page);
  await page.locator("#textInput").fill("Avery\nRN");

  await expect(page.locator('.line-control-card[data-line-index="0"] select[data-setting="fontId"]')).toHaveValue("skywalk");
  await expect(page.locator('.line-control-card[data-line-index="1"] select[data-setting="fontId"]')).toHaveValue("skywalk");
});

test(PRODUCTION_BATCH_EMPTY_ALIAS_IMPORT_TEST_TITLE, async ({ page }) => {
  // Break caught: an empty remote batch loses aliases before its first clipboard order is normalized.
  await installSupabaseSession(page);
  await page.route("**/api/batch-session", route => route.fulfill({
    json: {
      operator: { id: "user-1", email: "mark@example.com" },
      workspace: { id: "workspace-1", name: "Thankful For You" },
      batch: { id: "batch-1", workspaceId: "workspace-1" },
    },
  }));
  await page.route("**/api/production-batch**", route => route.fulfill({
    json: {
      batch: { id: "batch-1", workspaceId: "workspace-1" },
      activeOrderItemId: null,
      orderItems: [],
      fontAliases: [{ aliasName: "Lemonade", normalizedAlias: "lemonade", fontId: "skywalk" }],
    },
  }));
  await page.route("**/api/orders**", route => route.fulfill({
    json: { importedOrderItemCount: 1, addedOrderItemCount: 1, orders: [] },
  }));
  await page.route("**/api/layout-analyze", route => route.fulfill({ json: buildMockAnalysisResponse() }));
  await page.goto("/production-batch");
  await waitForProductionBatchStartup(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => JSON.stringify({
          source: "thankfulforyou-amazon-clipboard",
          version: 1,
          items: [{
            orderNumber: "114-0233450-6206634",
            listingId: "B0H6ND1TL3",
            transactionId: "amazon-item-1",
            personalization: "Maria",
            customerFontSelections: [{ lineIndex: 0, name: "Lemonade" }],
          }],
        }),
      },
    });
  });

  await clickButtonBySelector(page, "#importClipboardButton");

  await expect(page.locator('.line-control-card[data-line-index="0"] select[data-setting="fontId"]')).toHaveValue("skywalk");
  await expect(page.locator("#customerFontSelections")).toContainText("Line 1 Font: Lemonade");
});

test("skips already imported Etsy line items when importing another batch", async ({ page }) => {
  const firstPayload = JSON.stringify({
    items: [
      {
        orderNumber: "4057600528",
        listingId: "1884223710",
        transactionId: "5078093505",
        buyerName: "Marilyn Lopez",
        personalization: "Yohanna APN",
      },
      {
        orderNumber: "4057629148",
        listingId: "1884223710",
        transactionId: "5078133859",
        buyerName: "Mallory Braun",
        personalization: "Mallory R.T.(R)",
      },
    ],
  });

  const secondPayload = JSON.stringify({
    items: [
      {
        orderNumber: "4057629148",
        listingId: "1884223710",
        transactionId: "5078133859",
        buyerName: "Mallory Braun",
        personalization: "Mallory R.T.(R)",
      },
      {
        orderNumber: "4062879351",
        listingId: "4465975709",
        transactionId: "5077938715",
        buyerName: "Lori Morgan",
        personalization: "Lori",
      },
    ],
  });

  await page.evaluate((payload) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => payload,
      },
    });
  }, firstPayload);

  await clickButtonBySelector(page, "#importClipboardButton");

  await expect(page.locator("#orderCountOutput")).toHaveText("3");
  await expect(page.locator(".batch-header .batch-tools-menu")).not.toHaveAttribute("open", "");
  await expect(page.locator("#importStatus")).toBeVisible();
  await expect(page.locator("#importStatus")).toContainText("Imported 2 Etsy designs and added 2 to the production batch.");
  await expect.poll(async () => {
    return page.evaluate(() => {
      const alert = document.querySelector("#importStatus");
      if (!(alert instanceof HTMLElement)) {
        return null;
      }

      const alertRect = alert.getBoundingClientRect();
      const style = window.getComputedStyle(alert);
      return {
        position: style.position,
        horizontallyCentered: Math.abs(alertRect.left + alertRect.width / 2 - window.innerWidth / 2) <= 1,
        nearViewportBottom: window.innerHeight - alertRect.bottom <= 24,
      };
    });
  }).toEqual({
    position: "fixed",
    horizontallyCentered: true,
    nearViewportBottom: true,
  });
  await expect(page.locator("#importStatus")).toBeHidden({ timeout: 8000 });

  await page.evaluate((payload) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => payload,
      },
    });
  }, secondPayload);

  await clickButtonBySelector(page, "#importClipboardButton");

  await expect(page.locator("#orderCountOutput")).toHaveText("4");
  await expect(page.locator(".batch-header .batch-tools-menu")).not.toHaveAttribute("open", "");
  await expect(page.locator("#importStatus")).toBeVisible();
  await expect(page.locator("#importStatus")).toContainText("Imported 1 Etsy design and added 1 to the production batch. Skipped 1 already in the batch.");
  await expect(page.locator("#orderList .order-row")).toContainText([
    "#4057600528",
    "#4057629148",
    "#4062879351",
  ]);
  await expect(page.locator("#importStatus")).toBeHidden({ timeout: 8000 });
});

test("shows product image, buyer, and emphasized personalization in batch rows without listing title", async ({ page }) => {
  const sampleItem = getSampleClipboardItemForBatchRow();
  const payload = JSON.stringify({
    source: "thankfulforyou-etsy-clipboard",
    version: 1,
    items: [sampleItem],
  });

  await page.evaluate((clipboardPayload) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => clipboardPayload,
      },
    });
  }, payload);

  await clickButtonBySelector(page, "#importClipboardButton");

  const row = page.locator("#orderList .order-row").filter({ hasText: `#${sampleItem.orderNumber}` });
  const productImage = row.locator(".order-item-product-image");
  const buyerLine = row.locator(".order-item-recipient");
  const personalizationLine = row.locator(".order-item-personalization");

  await expect(row).toContainText(`#${sampleItem.orderNumber}`);
  await expect(productImage).toBeVisible();
  await expect(productImage).toHaveAttribute("alt", sampleItem.listingTitle);
  await expect(productImage).toHaveAttribute("src", sampleItem.listingImageUrl75x75);
  await expect(buyerLine).toHaveText(`Buyer: ${sampleItem.buyerName}`);
  await expect(row.locator(".order-item-listing")).toHaveCount(0);
  await expect(row).not.toContainText(sampleItem.listingTitle);
  await expect(personalizationLine).toHaveText(`Personalization: ${sampleItem.personalization.replace(/\r?\n/g, " / ")}`);

  const lineMetrics = await page.evaluate(() => {
    const buyerLine = document.querySelector(".order-item-recipient");
    const personalizationLine = document.querySelector(".order-item-personalization");

    if (!(buyerLine instanceof HTMLElement) || !(personalizationLine instanceof HTMLElement)) {
      return null;
    }

    return {
      buyerSize: window.getComputedStyle(buyerLine).fontSize,
      personalizationSize: window.getComputedStyle(personalizationLine).fontSize,
    };
  });

  expect(lineMetrics).toEqual({
    buyerSize: "12.8px",
    personalizationSize: "14.4px",
  });
});

test("shows imported Etsy color and quantity below design text and highlights white colors", async ({ page }) => {
  const payload = JSON.stringify({
    items: [
      {
        orderNumber: "4057600528",
        listingId: "1884223710",
        transactionId: "5078093505",
        buyerName: "Marilyn Lopez",
        colorName: "White Glitter",
        quantity: "2",
        personalization: "Yohanna APN",
      },
      {
        orderNumber: "4057629148",
        listingId: "1884223710",
        transactionId: "5078133859",
        buyerName: "Mallory Braun",
        colorName: "Red",
        quantity: "1",
        personalization: "Mallory R.T.(R)",
      },
    ],
  });

  await page.evaluate((clipboardPayload) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => clipboardPayload,
      },
    });
  }, payload);

  await clickButtonBySelector(page, "#importClipboardButton");

  await expect(page.getByLabel("Design status summary").locator("div").filter({ hasText: "Pieces" }).locator("strong")).toHaveText("4");
  await expect(page.locator("#importedColorField")).toBeVisible();
  await expect(page.locator("#importedColorValue")).toHaveText("White Glitter");
  await expect(page.locator("#importedColorValue")).toHaveClass(/highlight-light-color/);
  await expect(page.locator("#importedQuantityField")).toBeVisible();
  await expect(page.locator("#importedQuantityValue")).toHaveText("2");

  await page.locator("#pasteSummaryDoneButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await page.locator("#orderList .order-row").filter({ hasText: "#4057629148" }).click();

  await expect(page.locator("#importedColorField")).toBeVisible();
  await expect(page.locator("#importedColorValue")).toHaveText("Red");
  await expect(page.locator("#importedColorValue")).not.toHaveClass(/highlight-light-color/);
  await expect(page.locator("#importedQuantityField")).toBeVisible();
  await expect(page.locator("#importedQuantityValue")).toHaveText("1");

  await expectSavedProductionBatchSnapshot(page, (snapshot) => snapshot.orderItems.some((order) => (
    order.source?.orderNumber === "4057629148"
    && order.source?.colorName === "Red"
    && order.source?.quantity === "1"
  )));

  await page.reload();

  await expect(page.locator("#importedColorField")).toBeVisible();
  await expect(page.locator("#importedColorValue")).toHaveText("Red");
  await expect(page.locator("#importedQuantityField")).toBeVisible();
  await expect(page.locator("#importedQuantityValue")).toHaveText("1");
});

test("edits color and quantity for manual and imported designs", async ({ page }) => {
  await expect(page.locator("#orderColorInput")).toBeHidden();
  await expect(page.locator("#orderQuantityInput")).toBeHidden();
  await expect(page.locator("#saveOrderColorButton")).toBeHidden();
  await expect(page.locator("#cancelOrderColorButton")).toBeHidden();
  await expect(page.locator("#saveOrderQuantityButton")).toBeHidden();
  await expect(page.locator("#cancelOrderQuantityButton")).toBeHidden();
  await expect(page.locator("#importedColorValue")).toHaveText("Not set");
  await expect(page.locator("#importedQuantityValue")).toHaveText("1");

  await page.locator("#editOrderColorButton").click();
  await expect(page.locator("#orderColorInput")).toBeVisible();
  await expect(page.locator("#saveOrderColorButton")).toBeVisible();
  await expect(page.locator("#saveOrderColorButton")).toBeDisabled();
  await expect(page.locator("#cancelOrderColorButton")).toBeVisible();
  await expect(page.locator("#cancelOrderQuantityButton")).toBeHidden();
  await page.locator("#orderColorInput").fill("Glitter Pink");
  await expect(page.locator("#saveOrderColorButton")).toBeEnabled();
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#importedColorValue")).toHaveText("Glitter Pink");

  await page.locator("#editOrderQuantityButton").click();
  await expect(page.locator("#orderQuantityInput")).toBeVisible();
  await expect(page.locator("#orderQuantityInput")).toHaveAttribute("type", "number");
  await expect(page.locator("#orderQuantityInput")).toHaveAttribute("min", "1");
  await expect(page.locator("#orderQuantityInput")).toHaveAttribute("step", "1");
  await expect(page.locator("#saveOrderQuantityButton")).toBeDisabled();
  await expect(page.locator("#cancelOrderQuantityButton")).toBeVisible();
  await expect(page.locator("#cancelOrderColorButton")).toBeHidden();
  await page.locator("#orderQuantityInput").fill("2");
  await page.locator("#orderQuantityInput").press("ArrowUp");
  await expect(page.locator("#orderQuantityInput")).toHaveValue("3");
  await expect(page.locator("#saveOrderQuantityButton")).toBeEnabled();
  await page.locator("#saveOrderQuantityButton").click();
  await setDesignText(page, "Manual RN");

  await expect(page.locator("#orderColorInput")).toBeHidden();
  await expect(page.locator("#orderQuantityInput")).toBeHidden();
  await expect(page.locator("#importedColorValue")).toHaveText("Glitter Pink");
  await expect(page.locator("#importedQuantityValue")).toHaveText("3");
  await expectSavedProductionBatchSnapshot(page, (snapshot) => snapshot.orderItems.some((order) => (
    order.source?.colorName === "Glitter Pink"
    && order.source?.quantity === "3"
  )));

  const payload = JSON.stringify({
    items: [
      {
        orderNumber: "4057600528",
        listingId: "1884223710",
        transactionId: "5078093505",
        buyerName: "Marilyn Lopez",
        colorName: "White Glitter",
        quantity: "2",
        personalization: "Yohanna APN",
      },
    ],
  });

  await page.evaluate((clipboardPayload) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => clipboardPayload,
      },
    });
  }, payload);

  await clickButtonBySelector(page, "#importClipboardButton");
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();

  await clickOrderItemByText(page, "#4057600528");
  await expect(page.locator("#importedColorValue")).toHaveText("White Glitter");
  await expect(page.locator("#importedQuantityValue")).toHaveText("2");

  await page.locator("#editOrderColorButton").click();
  await expect(page.locator("#orderColorInput")).toHaveValue("White Glitter");
  await page.locator("#orderColorInput").fill("Temporary Blue");
  await expect(page.locator("#saveOrderColorButton")).toBeEnabled();
  await page.locator("#cancelOrderColorButton").click();
  await expect(page.locator("#importedColorValue")).toHaveText("White Glitter");

  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("Opal White");
  await page.locator("#saveOrderColorButton").click();
  await page.locator("#editOrderQuantityButton").click();
  await page.locator("#orderQuantityInput").fill("4");
  await page.locator("#saveOrderQuantityButton").click();
  await expect(page.locator("#importedColorValue")).toHaveText("Opal White");
  await expect(page.locator("#importedQuantityValue")).toHaveText("4");

  await page.reload();
  await waitForProductionBatchStartup(page);
  await clickOrderItemByText(page, "Design 1");
  await expect(page.locator("#importedColorValue")).toHaveText("Glitter Pink");
  await expect(page.locator("#importedQuantityValue")).toHaveText("3");

  await clickOrderItemByText(page, "#4057600528");
  await expect(page.locator("#importedColorValue")).toHaveText("Opal White");
  await expect(page.locator("#importedQuantityValue")).toHaveText("4");

  await clickBatchAction(page, "View Color Counts");
  const rows = page.locator("#colorCountsDialog tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Glitter Pink" }).locator("td").nth(1)).toHaveText("3");
  await expect(rows.filter({ hasText: "Opal White" }).locator("td").nth(1)).toHaveText("4");
});
test("shows batch color counts from the queue tools menu", async ({ page }) => {
  const payload = JSON.stringify({
    items: [
      {
        orderNumber: "4057600528",
        listingId: "1884223710",
        transactionId: "5078093505",
        buyerName: "Marilyn Lopez",
        colorName: "White Glitter",
        quantity: "2",
        personalization: "Yohanna APN",
      },
      {
        orderNumber: "4057629148",
        listingId: "1884223710",
        transactionId: "5078133859",
        buyerName: "Mallory Braun",
        colorName: "Red",
        quantity: "1",
        personalization: "Mallory R.T.(R)",
      },
      {
        orderNumber: "4057630001",
        listingId: "1884223710",
        transactionId: "5078133999",
        buyerName: "Casey Rogers",
        colorName: "Red",
        quantity: "3",
        personalization: "Casey RN",
      },
    ],
  });

  await page.evaluate((clipboardPayload) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => clipboardPayload,
      },
    });
  }, payload);

  await clickButtonBySelector(page, "#importClipboardButton");
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await clickBatchAction(page, "View Color Counts");

  const dialog = page.locator("#colorCountsDialog");
  const rows = dialog.locator("tbody tr");

  await expect(dialog).toBeVisible();
  await expect(page.locator(".batch-header .batch-tools-menu")).not.toHaveAttribute("open", "");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator("td").nth(0)).toHaveText("Red");
  await expect(rows.nth(0).locator("td").nth(1)).toHaveText("4");
  await expect(rows.nth(1).locator("td").nth(0)).toHaveText("White Glitter");
  await expect(rows.nth(1).locator("td").nth(1)).toHaveText("2");

  await page.getByRole("button", { name: "Close color counts" }).click();
  await expect(dialog).not.toBeVisible();
});

test("includes imported color, quantity, and Keychain flag without the product title in the export payload", async ({ page }) => {
  const payload = JSON.stringify({
    items: [
      {
        orderNumber: "4057600528",
        listingId: "1884223710",
        transactionId: "5078093505",
        buyerName: "Marilyn Lopez",
        colorName: "White Glitter",
        quantity: "2",
        personalization: "Yohanna APN",
        listingTitle: "Personalized KEYCHAIN gift",
      },
    ],
  });
  let exportPayload = null;

  await page.evaluate((clipboardPayload) => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => clipboardPayload,
      },
    });
  }, payload);

  await page.route("**/api/export-svg", async (route) => {
    exportPayload = route.request().postDataJSON();
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    await route.fulfill({
      status: 200,
      contentType: "image/svg+xml; charset=utf-8",
      body: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    });
  });
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await clickButtonBySelector(page, "#importClipboardButton");
  await expect(page.locator("#importStatus")).toContainText("Imported 1 Etsy design and added 1 to the production batch.");
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#orderList .order-row").filter({ hasText: "#4057600528" })).toContainText("Not started");
  await page.locator("#backingInput").fill("3.2");
  await completeDesign(page, "#4057600528");
  await clickOrderItemByText(page, "#4057600528");
  await clickEditorToolButton(page, "#downloadButton");

  await expect(page.locator(".editor-tools-menu")).toHaveAttribute("open", "");
  await expect(exportDesignButton(page)).toBeVisible();
  await expect(exportDesignButton(page)).toContainText("Exporting...");
  await expect(exportDesignButton(page)).toHaveAttribute("data-export-state", "exporting");
  await expect(exportDesignButton(page)).toContainText("Exported");
  await expect(exportDesignButton(page)).toHaveAttribute("data-export-state", "success");

  await expect.poll(() => exportPayload, { timeout: 20000 }).not.toBeNull();
  expect(exportPayload.colorName).toBe("White Glitter");
  expect(exportPayload.quantity).toBe("2");
  expect(exportPayload.isKeychain).toBe(true);
  expect(JSON.stringify(exportPayload)).not.toContain("Personalized KEYCHAIN gift");

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("copies the current design and all batched designs to the clipboard", async ({ page }) => {
  await page.evaluate(() => {
    window.__copiedSvgPayloads = [];
    window.ClipboardItem = class ClipboardItem {
      constructor(data) {
        this.data = data;
      }
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => "",
        write: async (items) => {
          const [item] = items;
          const svgBlob = await item.data["image/svg+xml"];
          const svgText = await svgBlob.text();
          window.__copiedSvgPayloads.push(svgText);
        },
      },
    });
  });

  await page.route("**/api/export-svg", async (route) => {
    const postData = route.request().postDataJSON();
    const body = postData.layouts
      ? "<svg xmlns=\"http://www.w3.org/2000/svg\" data-export-kind=\"batch\"></svg>"
      : "<svg xmlns=\"http://www.w3.org/2000/svg\" data-export-kind=\"single\"></svg>";

    await route.fulfill({
      status: 200,
      contentType: "image/svg+xml; charset=utf-8",
      body,
    });
  });
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await setDesignText(page, "Alpha");
  await completeDesign(page, "Design 1");
  await clickEditorToolButton(page, "#copyButton");

  await clickBatchAction(page, "Add Design");
  await setDesignText(page, "Beta");
  await completeDesign(page, "Design 2");
  await clickBatchAction(page, "Copy All Designs");
  await expect(page.locator(".batch-header .batch-tools-menu")).toHaveAttribute("open", "");
  await expect(page.locator("#copyCompletedButton")).toBeVisible();
  await expect(page.locator("#copyCompletedButton")).toHaveAttribute("data-copy-state", "success");


  await expect.poll(async () => {
    return page.evaluate(() => window.__copiedSvgPayloads);
  }, { timeout: 20000 }).toEqual([
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-export-kind=\"single\"></svg>",
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-export-kind=\"batch\"></svg>",
  ]);

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("offers the LightBurn Helper installer in the batch tools menu", async ({ page }) => {
  await openBatchTools(page);
  const downloadStarted = page.waitForEvent("download");
  await page.getByRole("link", { name: "Get LightBurn Helper" }).click();
  expect((await downloadStarted).suggestedFilename()).toBe("LightBurn-Helper-Setup.exe");
});

test("starts SVG clipboard writes during the copy button activation and shows copy progress", async ({ page }) => {
  await page.evaluate(() => {
    window.__copiedSvgPayloads = [];
    window.__clipboardWriteOutsideActivation = false;
    window.__copyActivationOpen = false;
    window.ClipboardItem = class ClipboardItem {
      constructor(data) {
        this.data = data;
      }
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => "",
        write: async (items) => {
          if (!window.__copyActivationOpen) {
            window.__clipboardWriteOutsideActivation = true;
          }
          const [item] = items;
          const svgBlob = await item.data["image/svg+xml"];
          const svgText = await svgBlob.text();
          window.__copiedSvgPayloads.push(svgText);
        },
      },
    });
  });

  await page.route("**/api/export-svg", async (route) => {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    await route.fulfill({
      status: 200,
      contentType: "image/svg+xml; charset=utf-8",
      body: "<svg xmlns=\"http://www.w3.org/2000/svg\" data-export-kind=\"single\"></svg>",
    });
  });
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await setDesignText(page, "Alpha");
  await completeDesign(page, "Design 1");
  await openEditorTools(page);
  await page.evaluate(() => {
    const button = document.querySelector("#copyButton");
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error("Copy button not found");
    }
    window.__copyActivationOpen = true;
    button.click();
    window.__copyActivationOpen = false;
  });

  await expect(page.locator(".editor-tools-menu")).toHaveAttribute("open", "");
  await expect(copyDesignButton(page)).toBeVisible();
  await expect(copyDesignButton(page)).toContainText("Copying...");
  await expect(copyDesignButton(page)).toHaveAttribute("data-copy-state", "copying");
  await expect(copyDesignButton(page)).toContainText("Copied");
  await expect(copyDesignButton(page)).toHaveAttribute("data-copy-state", "success");
  await expect.poll(async () => {
    return page.evaluate(() => window.__copiedSvgPayloads);
  }, { timeout: 20000 }).toEqual([
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-export-kind=\"single\"></svg>",
  ]);
  await expect.poll(async () => {
    return page.evaluate(() => window.__clipboardWriteOutsideActivation);
  }).toBe(false);

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("sends the batch to LightBurn after a confirmation, and downloads it when the helper is missing", async ({ page }) => {
  const project = "<LightBurnProject/>";
  const exportPayloads = [];
  const helperRequests = [];
  let helperReply = { status: 200, json: { status: "imported" } };
  let exportReply = { status: 200, contentType: "application/xml", body: project };
  await page.route("**/api/layout-analyze", (route) => route.fulfill({ json: buildMockAnalysisResponse() }));
  await page.route("**/api/export-svg", async (route) => {
    exportPayloads.push(route.request().postDataJSON());
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    await route.fulfill(exportReply);
  });
  await page.route("http://localhost:47613/send", async (route) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    helperRequests.push({ mode: route.request().headers()["x-mode"], body: route.request().postData() });
    return helperReply ? route.fulfill({ ...helperReply, headers }) : route.abort();
  });

  const send = page.locator("#sendToLightBurnButton");
  const confirm = page.locator("#confirmationDialogConfirmButton");
  const dialog = page.locator("#pasteSummaryDialog");
  await expect(page.locator(".batch-quick-actions").first().locator("button").nth(1)).toHaveId("copyCompletedButton");
  await setDesignText(page, "Alpha");
  await expect(send).toBeDisabled();
  await completeDesign(page, "Design 1");

  await send.click();
  await page.locator("#confirmationDialogCancelButton").click();
  expect(exportPayloads).toHaveLength(0);

  await send.click();
  await confirm.click();
  await expect(dialog).toContainText("Making the LightBurn file...");
  await expect(send).toBeDisabled();
  await expect(dialog).toContainText("The batch is open in LightBurn");
  expect(helperRequests).toEqual([{ mode: "replace", body: project }]);
  expect(exportPayloads[0]).toMatchObject({
    outputMode: "lightburn",
    layouts: [{ text: "Alpha", orderLabel: "Design 1 Alpha" }],
    pages: [
      { name: "White", material: "white", pieces: [{ layout: 0, part: "name", mirrored: false }] },
      { name: "No color", material: "solid", pieces: [{ layout: 0, part: "border", mirrored: false }] },
    ],
  });
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(send).toBeEnabled();

  helperReply = null;
  await send.click();
  const downloading = page.waitForEvent("download");
  await confirm.click();
  expect((await downloading).suggestedFilename()).toBe("batch-by-color.lbrn2");
  await expect(dialog).toContainText("Not Sent, File Downloaded");
  await expect(dialog.getByRole("link", { name: "Get LightBurn Helper" })).toHaveAttribute("href", /LightBurn-Helper-Setup\.exe$/);
  await expect(dialog).toContainText(/couldn't reach .*LightBurn helper/i);
  await page.locator("#pasteSummaryDoneButton").click();

  exportReply = { status: 500, contentType: "text/plain", body: "LightBurn file: The artwork in Design 1 could not be loaded." };
  await send.click();
  await confirm.click();
  await expect(dialog).toContainText("Operation Failed");
  await expect(dialog).toContainText("The artwork in Design 1 could not be loaded.");
  await expect(page.locator("#operationHelperDownload")).toBeHidden();
  await page.locator("#pasteSummaryDoneButton").click();
  await expect(send).toBeEnabled();
  expect(helperRequests).toHaveLength(2);

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("runs face analysis only when completing", async ({ page }) => {
  const analyzeCounts = new Map();

  await page.route("**/api/layout-analyze", async (route) => {
    const postData = route.request().postDataJSON();
    const text = postData?.layout?.text || "";
    analyzeCounts.set(text, (analyzeCounts.get(text) || 0) + 1);

    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await page.waitForTimeout(400);
  expect(Object.fromEntries(analyzeCounts)).toEqual({});

  await completeDesign(page, "Design 1");
  await expect.poll(() => Object.fromEntries(analyzeCounts), { timeout: 20000 }).toEqual({
    Alpha: 1,
  });

  await page.locator("#textInput").fill("Alpha RN");
  await page.waitForTimeout(400);
  expect(Object.fromEntries(analyzeCounts)).toEqual({
    Alpha: 1,
  });

  await completeDesign(page, "Design 1");
  await expect.poll(() => Object.fromEntries(analyzeCounts), { timeout: 20000 }).toEqual({
    Alpha: 1,
    "Alpha RN": 1,
  });

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("keeps Complete button state independent from background analysis", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Beta");

  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();
  await completeAndNextButton(page).click();

  const completedRow = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(completedRow).toContainText("Ready");
  await expect(completedRow.locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 2");
  await expect(completeButton(page)).toBeEnabled();
  await expect(completeButton(page)).not.toHaveText(/Saving/);
  await expect(completedRow.locator(".order-analysis-indicator.ok")).toBeVisible({ timeout: 20000 });

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Complete marks the active design finished without advancing to the next design", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Beta");
  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();

  await completeButton(page).click();

  const firstRow = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(firstRow).toContainText("Ready");
  await expect(firstRow.locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 1");
  await expect(completeButton(page)).toBeDisabled();
  await expect(completeAndNextButton(page)).toBeDisabled();
  await expect(firstRow.locator(".order-analysis-indicator.ok")).toBeVisible({ timeout: 20000 });

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Complete & Next marks the current design finished and advances to the next design", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Beta");
  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();

  await completeAndNextButton(page).click();

  const firstRow = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(firstRow).toContainText("Ready");
  await expect(firstRow.locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 2");
  await expect(completeButton(page)).toBeEnabled();
  await expect(completeAndNextButton(page)).toBeDisabled();
  await expect(firstRow.locator(".order-analysis-indicator.ok")).toBeVisible({ timeout: 20000 });

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("disables Complete & Next when every other design is already complete", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Beta");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Gamma");

  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();
  await completeAndNextButton(page).click();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 2");

  await completeButton(page).click();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 2");

  await page.locator("#orderList .order-row").filter({ hasText: "Design 3" }).locator(".order-item").click();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 3");
  await expect(completeButton(page)).toBeEnabled();
  await expect(completeAndNextButton(page)).toBeDisabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("disables Complete while the active design analysis is still running", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await completeButton(page).click();

  const activeRow = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(activeRow.locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(page.locator("#captureButton")).toBeDisabled();
  await expect(page.locator("#captureButton")).toHaveText("Save");
  await expect(activeRow.locator(".order-analysis-indicator.ok")).toBeVisible({ timeout: 20000 });
  await expect(page.locator("#captureButton")).toBeDisabled();
  await expect(page.locator("#captureButton")).toHaveText("Save");

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("keeps Complete disabled when reselecting a design whose analysis is still running", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Beta");

  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();
  await completeAndNextButton(page).click();

  const firstRow = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(firstRow.locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 2");

  await firstRow.locator(".order-item").click();
  await expect(page.locator("#activeOrderName")).toHaveText("Design 1");
  await expect(page.locator("#captureButton")).toBeDisabled();
  await expect(page.locator("#captureButton")).toHaveText("Save");
  await expect
    .poll(() => page.locator("#captureButton").evaluate((element) => window.getComputedStyle(element).cursor))
    .toBe("not-allowed");
  await expect(firstRow.locator(".order-analysis-indicator.ok")).toBeVisible({ timeout: 20000 });
  await expect(page.locator("#captureButton")).toBeDisabled();
  await expect(page.locator("#captureButton")).toHaveText("Save");

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("does not allow a second Complete run while the same design analysis is still running", async ({ page }) => {
  let analyzeCalls = 0;

  await page.route("**/api/layout-analyze", async (route) => {
    analyzeCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Beta");

  await page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-item").click();
  await completeAndNextButton(page).click();

  const firstRow = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await firstRow.locator(".order-item").click();
  await expect(page.locator("#captureButton")).toBeDisabled();
  await expect(page.locator("#captureButton")).toHaveText("Save");
  await expect.poll(() => analyzeCalls).toBe(1);
  await expect(firstRow.locator(".order-analysis-indicator.ok")).toBeVisible({ timeout: 20000 });
  await expect.poll(() => analyzeCalls).toBe(1);

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("shows queue analysis indicators for running, connected, and multi-piece completions", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    const postData = route.request().postDataJSON();
    const text = postData?.layout?.text || "";

    if (text === "Alpha") {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(buildMockAnalysisResponse()),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse({
        isConnected: false,
        connectedComponentCount: 3,
      })),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  const saveAlpha = completeButton(page).click();
  await expect(page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-analysis-indicator.running")).toBeVisible();
  await expect(page.locator("#connectionStatus .order-analysis-indicator.running")).toBeVisible();
  await saveAlpha;
  await expect(page.locator("#orderList .order-row").filter({ hasText: "Design 1" }).locator(".order-analysis-indicator.ok")).toBeVisible({ timeout: 20000 });
  await expect(page.locator("#connectionStatus .order-analysis-indicator.ok")).toBeVisible();

  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Beta");
  await completeDesign(page, "Design 2");

  const betaIndicator = page.locator("#orderList .order-row").filter({ hasText: "Design 2" }).locator(".order-analysis-indicator.warning");
  await expect(betaIndicator).toHaveAttribute("aria-label", "Analysis complete: 3 face pieces");
  await expect(betaIndicator).toContainText("3");
  const betaCardIndicator = page.locator("#connectionStatus .order-analysis-indicator.warning");
  await expect(betaCardIndicator).toBeVisible();
  await expect(betaCardIndicator).toContainText("3");

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("recovers queue analysis indicators from cached analysis when a stale running badge is stored", async ({ page }) => {
  await page.route("**/api/layout-analyze", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await completeDesign(page, "Design 1");

  await page.evaluate(() => {
    const raw = window.localStorage.getItem("thankfulforyou.designBatch");
    if (!raw) {
      return;
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.orderItems) || !parsed.orderItems.length) {
      return;
    }

    parsed.orderItems[0].analysisBadge = {
      state: "running",
      shortLabel: "",
      fullLabel: "Analysis running",
    };
    window.localStorage.setItem("thankfulforyou.designBatch", JSON.stringify(parsed));
  });

  await page.reload();
  await expect(page.locator("#importStatus")).toBeHidden();

  const row = page.locator("#orderList .order-row").filter({ hasText: "Design 1" });
  await expect(row.locator(".order-analysis-indicator.ok")).toBeVisible({ timeout: 20000 });
  await expect(row.locator(".order-analysis-indicator.running")).toHaveCount(0);

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("exports completed designs without re-running analysis", async ({ page }) => {
  const analyzeCounts = new Map();
  let exportRequested = false;
  let exportAnalyzeCounts = null;

  await page.route("**/api/layout-analyze", async (route) => {
    const postData = route.request().postDataJSON();
    const text = postData?.layout?.text || "";
    analyzeCounts.set(text, (analyzeCounts.get(text) || 0) + 1);

    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(buildMockAnalysisResponse()),
    });
  });

  await page.route("**/api/export-svg", async (route) => {
    exportRequested = true;
    exportAnalyzeCounts = Object.fromEntries(analyzeCounts);
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    await route.fulfill({
      status: 200,
      contentType: "image/svg+xml; charset=utf-8",
      body: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    });
  });

  await page.locator("#textInput").fill("Alpha");
  await completeDesign(page, "Design 1");
  await clickBatchAction(page, "Add Design");
  await page.locator("#textInput").fill("Beta");
  await completeDesign(page, "Design 2");
  await clickBatchAction(page, "Export All Designs");

  await expect(page.locator(".batch-header .batch-tools-menu")).toHaveAttribute("open", "");
  await expect(page.locator("#exportCompletedButton")).toBeVisible();
  await expect(page.locator("#exportCompletedButton")).toContainText("Exporting...");
  await expect(page.locator("#exportCompletedButton")).toHaveAttribute("data-export-state", "exporting");
  await expect(page.locator("#exportCompletedButton")).toContainText("Exported");
  await expect(page.locator("#exportCompletedButton")).toHaveAttribute("data-export-state", "success");

  await expect.poll(() => exportRequested, { timeout: 20000 }).toBe(true);
  expect(exportAnalyzeCounts).toEqual({
    Alpha: 1,
    Beta: 1,
  });

  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a color save waits for an in-flight batch save instead of failing with a revision conflict", async ({ page }) => {
  // Break caught: the color save went out while a slow save was still running, carried a stale
  // revision, and was rejected until the operator refreshed the page.
  await page.route("**/api/layout-analyze", route => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify(buildMockAnalysisResponse({ facePath: "M0 0 L10 0 L10 10 L0 10 Z", exportFacePath: "M0 0 L10 0 L10 10 L0 10 Z" })),
  }));
  await setDesignText(page, "Alpha");
  await completeDesign(page, "Design 1");

  // From here on, enforce revisions the way the server does and hold the next ordinary save open.
  let stored = productionBatchSnapshots.get(page);
  const revisions = new Map(stored.orderItems.map(order => [order.id, Number(order.revision) || 0]));
  const puts = [];
  let releaseHeldSave;
  const heldSaveReleased = new Promise(resolve => { releaseHeldSave = resolve; });
  await page.route("**/api/production-batch**", async route => {
    if (route.request().method() !== "PUT") return route.fallback();
    const body = route.request().postDataJSON();
    const put = { body, status: null };
    puts.push(put);
    if (puts.length === 1) await heldSaveReleased;
    const changed = Array.isArray(body.changedOrderItemIds) ? body.changedOrderItemIds : body.snapshot.orderItems.map(order => order.id);
    for (const order of body.snapshot.orderItems.filter(item => changed.includes(item.id))) {
      if (revisions.has(order.id) && (Number(order.revision) || 0) !== revisions.get(order.id)) {
        put.status = 409;
        return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Revision conflict", details: { orderItemId: order.id, revision: revisions.get(order.id) } }) });
      }
    }
    stored = applyProductionBatchSaveRequest(stored, body);
    stored = { ...stored, orderItems: stored.orderItems.map(order => {
      if (!changed.includes(order.id)) return order;
      const revision = (revisions.get(order.id) ?? 0) + 1;
      revisions.set(order.id, revision);
      const colorUpdate = body.colorUpdates?.find(update => update.orderItemId === order.id);
      const source = colorUpdate ? { ...order.source, colorName: colorUpdate.colorName || "" } : order.source;
      return { ...order, revision, source };
    }) };
    productionBatchSnapshots.set(page, stored);
    put.status = 200;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(buildProductionBatchSaveResponse(stored, body)) });
  });

  // Adding a design saves only the new design, not the whole batch.
  await clickBatchAction(page, "Add Design");
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0].body.changedOrderItemIds).toHaveLength(1);
  expect(puts[0].body.snapshot.orderItems.map(order => order.id)).toEqual(puts[0].body.changedOrderItemIds);
  expect(puts[0].body.changedOrderItemIds).not.toContain(stored.orderItems[0].id);

  await clickOrderItemByText(page, "Design 1");
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("Hot Pink");
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).toBeVisible();
  await page.waitForTimeout(300);
  expect(puts).toHaveLength(1);

  releaseHeldSave();
  await expect.poll(() => puts.find(put => put.body.colorUpdates?.length)?.status ?? null).toBe(200);
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#importedColorValue")).toHaveText("Hot Pink");
  expect(puts.every(put => put.status === 200)).toBe(true);
  expect(stored.orderItems.map(order => order.id)).toHaveLength(2);
});

test("preserves color through stale inputs, item switches and repeated saves; clears only explicitly", async ({ page }) => {
  await page.route("**/api/layout-analyze", route => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify(buildMockAnalysisResponse({ facePath: "M0 0 L10 0 L10 10 L0 10 Z", exportFacePath: "M0 0 L10 0 L10 10 L0 10 Z" })),
  }));
  const requests = [];
  page.on("request", request => {
    if (request.url().includes("/api/production-batch") && request.method() === "PUT") requests.push(request.postDataJSON());
  });
  await expect(page.locator("#clearOrderColorButton")).toHaveCount(0);
  await page.locator("#editOrderColorButton").click();
  await expect(page.locator("#saveOrderColorButton")).toBeDisabled();
  await page.locator("#orderColorInput").fill("Hot Pink");
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#importedColorValue")).toHaveText("Hot Pink");
  expect(requests.some(r => r.colorUpdates?.[0]?.action === "set" && r.colorUpdates[0].colorName === "Hot Pink")).toBe(true);
  requests.length = 0;
  // An ordinary draft update must not consume hidden, stale editor metadata.
  await page.locator("#orderColorInput").evaluate(input => { input.value = ""; });
  await setDesignText(page, "TUTOR\nMENTOR");
  await expect(page.locator("#importedColorValue")).toHaveText("Hot Pink");
  await page.locator("#backingInput").fill("4.1");
  await page.locator("#backingInput").dispatchEvent("input");
  await page.locator("#captureButton").click();
  await expectSavedProductionBatchSnapshot(page, snapshot => snapshot.orderItems.some(item => item.settings.backingMm === 4.1 && item.source?.colorName === "Hot Pink"));
  await clickBatchAction(page, "Add Design");
  await expect(page.locator("#importedColorValue")).toHaveText("Not set");
  await clickOrderItemByText(page, "Design 1");
  await expect(page.locator("#importedColorValue")).toHaveText("Hot Pink");
  await setDesignText(page, "TUTOR\nMENTOR!");
  await page.locator("#captureButton").click();
  await expectSavedProductionBatchSnapshot(page, snapshot => snapshot.orderItems.some(item => item.text.includes("MENTOR!") && item.source.colorName === "Hot Pink"));
  expect(requests.every(r => !r.colorUpdates)).toBe(true);
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("");
  await expect(page.locator("#saveOrderColorButton")).toBeEnabled();
  await page.locator("#cancelOrderColorButton").click();
  await expect(page.locator("#importedColorValue")).toHaveText("Hot Pink");
  await page.locator("#editOrderColorButton").click();
  // A stale DOM value without an input edit cannot authorize clearing.
  await page.locator("#orderColorInput").evaluate(input => { input.value = ""; });
  await expect(page.locator("#saveOrderColorButton")).toBeDisabled();
  await page.locator("#cancelOrderColorButton").click();
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("");
  await clickOrderItemByText(page, "Design 2");
  await clickOrderItemByText(page, "Design 1");
  await expect(page.locator("#importedColorValue")).toHaveText("Hot Pink");
  expect(requests.every(r => !r.colorUpdates)).toBe(true);
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("");
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#importedColorValue")).toHaveText("Not set");
  expect(requests.some(r => r.colorUpdates?.[0]?.action === "clear")).toBe(true);
  requests.length = 0;
  await page.locator("#editOrderColorButton").click();
  await expect(page.locator("#saveOrderColorButton")).toBeDisabled();
  await page.locator("#cancelOrderColorButton").click();
  await page.locator("#orderColorInput").evaluate(input => { input.value = "Hot Pink"; });
  await setDesignText(page, "TUTOR\nMENTOR");
  await expect(page.locator("#importedColorValue")).toHaveText("Not set");
  await page.locator("#captureButton").click();
  await expectSavedProductionBatchSnapshot(page, snapshot => snapshot.orderItems.some(item => item.text === "TUTOR\nMENTOR" && (item.source?.colorName || "") === ""));
  expect(requests.every(r => !r.colorUpdates)).toBe(true);
  await page.reload();
  await waitForProductionBatchStartup(page);
  await clickOrderItemByText(page, "Design 1");
  await expect(page.locator("#importedColorValue")).toHaveText("Not set");
});

test("failed explicit color save preserves the prior color and the attempted edit", async ({ page }) => {
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("Hot Pink");
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await page.route("**/api/production-batch**", async route => {
    if (route.request().method() !== "PUT" || !route.request().postDataJSON()?.colorUpdates?.length) return route.fallback();
    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Color save rejected. Try again." }) });
  });
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("Purple");
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#importedColorValue")).toHaveText("Hot Pink");
  await expect(page.locator("#orderColorInput")).toBeVisible();
  await expect(page.locator("#orderColorInput")).toHaveValue("Purple");
  await expect(page.getByText("Color save rejected. Try again.", { exact: false }).first()).toBeVisible();
});

test("failed deliberate color deletion preserves the stored color and empty retry", async ({ page }) => {
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("Hot Pink");
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await page.route("**/api/production-batch**", async route => {
    if (route.request().method() !== "PUT" || !route.request().postDataJSON()?.colorUpdates?.length) return route.fallback();
    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Color save rejected. Try again." }) });
  });
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("");
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#importedColorValue")).toHaveText("Hot Pink");
  await expect(page.locator("#orderColorInput")).toBeVisible();
  await expect(page.locator("#orderColorInput")).toHaveValue("");
  await expect(page.getByText("Color save rejected. Try again.", { exact: false }).first()).toBeVisible();
});

test("edits text color explicitly and resets it to the color-based default", async ({ page }) => {
  await page.route("**/api/layout-analyze", route => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify(buildMockAnalysisResponse({ facePath: "M0 0 L10 0 L10 10 L0 10 Z", exportFacePath: "M0 0 L10 0 L10 10 L0 10 Z" })),
  }));
  const requests = [];
  page.on("request", request => {
    if (request.url().includes("/api/production-batch") && request.method() === "PUT") requests.push(request.postDataJSON());
  });
  await expect(page.locator("#importedTextColorValue")).toHaveText("White");
  await expect(page.locator("#orderTextColorInput")).toBeHidden();
  await expect(page.locator("#saveOrderTextColorButton")).toBeHidden();
  await expect(page.locator("#cancelOrderTextColorButton")).toBeHidden();

  await page.locator("#editOrderTextColorButton").click();
  await expect(page.locator("#orderTextColorInput")).toBeVisible();
  await expect(page.locator("#orderTextColorInput")).toHaveValue("White");
  await expect(page.locator("#saveOrderTextColorButton")).toBeDisabled();
  await page.locator("#orderTextColorInput").fill("Temporary Red");
  await page.locator("#cancelOrderTextColorButton").click();
  await expect(page.locator("#importedTextColorValue")).toHaveText("White");

  await page.locator("#editOrderTextColorButton").click();
  await page.locator("#orderTextColorInput").fill("Navy Blue");
  await expect(page.locator("#saveOrderTextColorButton")).toBeEnabled();
  await page.locator("#saveOrderTextColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#orderTextColorInput")).toBeHidden();
  await expect(page.locator("#importedTextColorValue")).toHaveText("Navy Blue");
  await expect(page.locator("#importedTextColorValue")).toHaveClass(/highlight-light-color/);
  expect(requests.some(r => r.textColorUpdates?.[0]?.action === "set" && r.textColorUpdates[0].textColorName === "Navy Blue")).toBe(true);
  expect(requests.every(r => !r.colorUpdates)).toBe(true);

  // Ordinary design saves do not send text color intent.
  requests.length = 0;
  await setDesignText(page, "TUTOR\nMENTOR");
  await page.locator("#captureButton").click();
  await expectSavedProductionBatchSnapshot(page, snapshot => snapshot.orderItems.some(item => item.text === "TUTOR\nMENTOR"));
  expect(requests.every(r => !r.textColorUpdates)).toBe(true);
  await expect(page.locator("#importedTextColorValue")).toHaveText("Navy Blue");

  // Clearing the field resets to the default derived from Color.
  await page.locator("#editOrderColorButton").click();
  await page.locator("#orderColorInput").fill("White Glitter");
  await page.locator("#saveOrderColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#importedTextColorValue")).toHaveText("Navy Blue");
  await page.locator("#editOrderTextColorButton").click();
  await page.locator("#orderTextColorInput").fill("");
  await page.locator("#saveOrderTextColorButton").click();
  await expect(page.locator("#pasteSummaryDialog")).not.toBeVisible();
  await expect(page.locator("#importedTextColorValue")).toHaveText("Black");
  expect(requests.some(r => r.textColorUpdates?.[0]?.action === "clear")).toBe(true);
});

test("failed text color save preserves the prior text color and the attempted edit", async ({ page }) => {
  await page.route("**/api/production-batch**", async route => {
    if (route.request().method() !== "PUT" || !route.request().postDataJSON()?.textColorUpdates?.length) return route.fallback();
    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Text color save rejected. Try again." }) });
  });
  await page.locator("#editOrderTextColorButton").click();
  await page.locator("#orderTextColorInput").fill("Gold");
  await page.locator("#saveOrderTextColorButton").click();
  await expect(page.locator("#importedTextColorValue")).toHaveText("White");
  await expect(page.locator("#orderTextColorInput")).toBeVisible();
  await expect(page.locator("#orderTextColorInput")).toHaveValue("Gold");
  await expect(page.getByText("Text color save rejected. Try again.", { exact: false }).first()).toBeVisible();
});
