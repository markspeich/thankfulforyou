import { describe, expect, test } from "vitest";
import { buildBatchExportRows, buildLightBurnPages } from "../../src/production-batch-export-order.js";

// White names keep every design on one row, which isolates border ordering.
const withWhiteName = (design) => ({ ...design, source: { ...design.source, textColorName: "White" } });
const sortBorders = (designs) => buildBatchExportRows(designs.map(withWhiteName)).map(({ design }) => design);
const colorLabels = (designs) => buildBatchExportRows(designs.map(withWhiteName)).map(({ source }) => source.colorName);

describe("production batch export ordering", () => {
  test("groups solids before glitter before mirror before missing colors without changing the queue", () => {
    const designs = [
      { id: "mirrorZ", source: { colorName: " Z MIRROR " } },
      { id: "blank", source: { colorName: "  " } },
      { id: "glitterZ", source: { colorName: "Z gLiTtEr" } },
      { id: "solidZ", source: { colorName: "Zebra" } },
      { id: "mirrorA", source: { colorName: "A mirror" } },
      { id: "missing" },
      { id: "glitterA", source: { colorName: " A GLITTER " } },
      { id: "solidA", source: { colorName: "Amber" } },
      { id: "glitterTie", source: { colorName: "a glitter" } },
      { id: "null", source: { colorName: null } },
      { id: "empty", source: { colorName: "" } },
    ];
    const original = structuredClone(designs);

    expect(sortBorders(designs).map(({ id }) => id)).toEqual([
      "solidA", "solidZ", "glitterA", "glitterTie", "glitterZ",
      "mirrorA", "mirrorZ", "blank", "missing", "null", "empty",
    ]);
    expect(designs).toEqual(original);
  });

  test("puts colors starting with Pattern after mirror and before missing colors", () => {
    const designs = [
      { id: "patternZ", source: { colorName: "Pattern: Zebra" } },
      { id: "blank", source: { colorName: "" } },
      { id: "patternGlitter", source: { colorName: " pattern: Glitter Leopard" } },
      { id: "mirror", source: { colorName: "Mirror Gold" } },
      { id: "glitter", source: { colorName: "Glitter Pink" } },
      { id: "solidMentionsPattern", source: { colorName: "Blue Pattern" } },
      { id: "solid", source: { colorName: "Amber" } },
    ];

    expect(sortBorders(designs).map(({ id }) => id)).toEqual([
      "solid", "solidMentionsPattern", "glitter", "mirror", "patternGlitter", "patternZ", "blank",
    ]);
  });

  test("sorts design instances by trimmed case-insensitive color while keeping blanks last and ties stable", () => {
    const designs = [
      { id: "first", source: { colorName: "  blue  " } },
      { id: "blank", source: { colorName: "  " } },
      { id: "tie", source: { colorName: "BLUE" } },
      { id: "number10", source: { colorName: "Red 10" } },
      { id: "number2", source: { colorName: "red 2" } },
      { id: "missing" },
      { id: "amber", source: { colorName: " amber" } },
    ];

    expect(sortBorders(designs).map(({ id }) => id)).toEqual([
      "amber",
      "first",
      "tie",
      "number2",
      "number10",
      "blank",
      "missing",
    ]);
  });
});

describe("production batch export color labels", () => {
  test("counts purchased items across same-color designs rather than design rows", () => {
    const designs = [
      { source: { colorName: "Pink", quantity: "2" } },
      { source: { colorName: " pink ", quantity: "3" } },
      { source: { colorName: "Blue", quantity: "4" } },
    ];

    expect(colorLabels(designs)).toEqual(["Blue x4", "Pink x5", "pink x5"]);
    expect(designs[0].source.colorName).toBe("Pink");
  });

  test("defaults missing or invalid quantities to one item", () => {
    const designs = [undefined, "", "invalid", "0", "-2", " 2 ", 3].map((quantity) => ({
      source: { colorName: "Pink", quantity },
    }));

    expect(colorLabels(designs)).toEqual(Array(7).fill("Pink x10"));
  });

  test("leaves single and blank colors without a count", () => {
    const designs = [{ source: { colorName: "Blue" } }, { source: { colorName: "  " } }, {}];

    expect(colorLabels(designs)).toEqual(["Blue", "", ""]);
  });
});

describe("production batch export name rows", () => {
  const summarize = (rows) => rows.map(({ design, exportPart, source }) => [design.id, exportPart, source.colorName]);

  test("files a colored name under its own color, after that color's borders", () => {
    const designs = [
      { id: "sam", source: { colorName: "Black", textColorName: "Teal" } },
      { id: "nora", source: { colorName: "White" } },
      { id: "grace", source: { colorName: "Teal", textColorName: "white" } },
      { id: "olivia", source: { colorName: "Black" } },
    ];
    const original = structuredClone(designs);

    const rows = buildBatchExportRows(designs);
    expect(summarize(rows)).toEqual([
      ["sam", "border", "Black x3"],
      ["olivia", "", "Black x3"],
      ["nora", "name", "Black x3"],
      ["grace", "", "Teal x2"],
      ["sam", "name", "Teal x2"],
      ["nora", "border", "White"],
    ]);
    // Without its own text color, a name on white is black. Both rows say so.
    expect(rows.filter(({ design }) => design.id === "nora").map(({ source }) => source.textColorName))
      .toEqual(["Black", "Black"]);
    expect(designs).toEqual(original);
  });

  test("separates names that need adhesive from the rest of their color", () => {
    const rows = buildBatchExportRows([
      { id: "dots", source: { colorName: "Pattern: Blue Dots", textColorName: "Navy Blue", quantity: "2" } },
      { id: "plainName", source: { colorName: "Red", textColorName: "navy blue" } },
      { id: "border", source: { colorName: "Navy Blue", textColorName: "White", quantity: "3" } },
      { id: "coral", source: { colorName: "Pattern: Blue Dots", textColorName: "Coral" } },
    ]);

    expect(summarize(rows)).toEqual([
      ["coral", "name", "Coral"],
      ["border", "", "Navy Blue x4"],
      ["plainName", "name", "navy blue x4"],
      ["dots", "name", "Navy Blue x2"],
      ["plainName", "border", "Red"],
      ["dots", "border", "Pattern: Blue Dots x3"],
      ["coral", "border", "Pattern: Blue Dots x3"],
    ]);
  });

  test("counts every copy of a colored name", () => {
    const rows = buildBatchExportRows([
      { id: "a", source: { colorName: "Teal", textColorName: "White", quantity: "2" } },
      { id: "b", source: { colorName: "Red", textColorName: " teal ", quantity: "3" } },
    ]);

    expect(summarize(rows)).toEqual([["b", "border", "Red x3"], ["a", "", "Teal x5"], ["b", "name", "teal x5"]]);
  });

  test("gives a name its own group when no border shares its color", () => {
    const rows = buildBatchExportRows([
      { id: "a", source: { colorName: "Red", textColorName: "Mirror Gold" } },
      { id: "b", source: { colorName: "Zebra", textColorName: "Glitter Pink" } },
      { id: "c", source: { textColorName: "Blue" } },
    ]);

    expect(summarize(rows)).toEqual([
      ["c", "name", "Blue"], ["a", "border", "Red"], ["b", "border", "Zebra"],
      ["b", "name", "Glitter Pink"], ["a", "name", "Mirror Gold"], ["c", "border", ""],
    ]);
  });

  test("keeps one row for a design with nothing on its top layer", () => {
    const rows = buildBatchExportRows([{ id: "a", source: { colorName: "White" } }], { hasNamePiece: () => false });

    expect(summarize(rows)).toEqual([["a", "", "White"]]);
  });
});

describe("LightBurn pages", () => {
  const design = (id, colorName, textColorName) => ({ id, source: { colorName, textColorName } });
  const summarize = (designs, options) => buildLightBurnPages(designs, options).map(({ name, material, pieces }) => [
    name, material, pieces.map((piece) => `${piece.design.id} ${piece.part}${piece.mirrored ? " mirrored" : ""}`),
  ]);

  test("puts each acrylic color on its own page and mirrors only names that need adhesive", () => {
    expect(summarize([
      design("a", "Pattern: Leopard", "White"),
      design("b", "Pink Glitter", "Navy Blue"),
      design("c", "Black", "White"),
      design("d", "Pattern: Leopard", "navy blue"),
      design("e", "Navy Blue", "White"),
      design("f", "White", ""),
      design("g", "Mirror Gold", "White"),
      design("h", "", "White"),
    ])).toEqual([
      ["White", "white", ["c name", "e name", "g name", "h name", "f border"]],
      ["White ADHESIVE", "white", ["a name mirrored"]],
      ["Black", "solid", ["c border", "f name"]],
      ["Navy Blue", "solid", ["e border", "b name"]],
      ["navy blue ADHESIVE", "solid", ["d name mirrored"]],
      ["Pink Glitter", "glitter", ["b border"]],
      ["Mirror Gold", "solid", ["g border"]],
      ["Pattern: Leopard", "solid", ["a border", "d border"]],
      ["No color", "solid", ["h border"]],
    ]);
  });

  test("gives a design without a name piece only a border and lets glitter win over white", () => {
    expect(summarize([design("a", "White Glitter", "Black")], { hasNamePiece: () => false })).toEqual([
      ["White Glitter", "glitter", ["a border"]],
    ]);
  });
});
