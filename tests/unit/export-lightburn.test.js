import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";

const pythonCommand = process.env.PYTHON || (process.platform === "win32" ? "py" : "python3");
const versionArgs = !process.env.PYTHON && process.platform === "win32" ? ["-3.11"] : [];

function run(payload) {
  return spawnSync(pythonCommand, [...versionArgs, "tools/export_svg.py"], {
    cwd: process.cwd(), encoding: "utf8", maxBuffer: 20 * 1024 * 1024, input: JSON.stringify({ outputMode: "lightburn", ...payload }),
  });
}

function build(payload) {
  const result = run(payload);
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

const box = (x, y, width, height) => `M${x} ${y} L${x + width} ${y} L${x + width} ${y + height} L${x} ${y + height} Z`;

// The name is a right triangle, so that mirroring it shows.
function layout({ width = 60, height = 30, ...rest } = {}) {
  return {
    text: "Mia", orderLabel: "#1 Mia", widthMm: width, heightMm: height, quantity: "1", letters: [], fixedSvgs: [],
    analysis: {
      fontResolutionVersion: 1, connectedComponentCount: 1,
      exportFacePath: "M10 5 L40 5 L10 25 Z", backingPath: box(0, 0, width, height),
    },
    ...rest,
  };
}

const page = (name, pieces, material = "solid") => ({ name, material, pieces });
const border = { layout: 0, part: "border", mirrored: false };
const name = { layout: 0, part: "name", mirrored: false };

function paths(xml) {
  return [...xml.matchAll(/CutIndex="(\d+)".*?<VertList>(.*?)<\/VertList><PrimList>(.*?)<\/PrimList>/gs)].map(([, cut, vertices, lines]) => {
    const points = [...vertices.matchAll(/V(\S+) (\S+?)c0x1c1x1/g)].map(([, x, y]) => [Number(x), Number(y)]);
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    return { cut: Number(cut), points, lines, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
}

const pageNames = (xml) => [...xml.matchAll(/(?:Page0Name|SubType="Page" Name)="([^"]*)"/g)].map((match) => match[1]);

describe("LightBurn project", () => {
  test("links layers to the material library and never sets speed or power", () => {
    const xml = build({ layouts: [layout()], pages: [page("Black", [border])] });
    expect(xml).toContain('<LinkPath Value="1/8&quot; Acrylic/0.0000/Cut Solid"/>');
    expect(xml).toContain("Cut Glitter");
    expect(xml).toContain("Cut Detailed");
    expect(xml).toMatch(/<CutSetting type="Scan"><index Value="2"\/>.*?<doOutput Value="0"\/>/);
    expect(xml).not.toMatch(/speed|power|numPasses/i);
  });

  test("starts at the top right and puts the red name on the border as designed", () => {
    const xml = build({ layouts: [layout()], pages: [page("Black", [border])] });
    const [outline, guide] = paths(xml);
    // x is the distance from the right edge.
    expect(outline).toMatchObject({ cut: 0, box: [5, 5, 65, 35] });
    expect(guide).toMatchObject({ cut: 2, box: [25, 10, 55, 30] });
  });

  test("mirrors a name only when asked", () => {
    const [plain] = paths(build({ layouts: [layout()], pages: [page("White", [name], "white")] }));
    const [mirrored] = paths(build({ layouts: [layout()], pages: [page("White ADHESIVE", [{ ...name, mirrored: true }], "white")] }));
    expect(plain.cut).toBe(4);
    // The upright edge is on the left as designed, and on the right when mirrored.
    expect(plain.points).toEqual([[35, 5], [5, 5], [35, 25]]);
    expect(mirrored.points).toEqual([[5, 5], [35, 5], [5, 25]]);
  });

  test("fills columns from top to bottom, then to the left, then a second page", () => {
    const xml = build({
      layouts: [layout({ width: 100, height: 90, quantity: "14" })],
      pages: [page("Black", [border]), page("Teal & Blue", [border], "glitter")],
    });
    expect(pageNames(xml)).toEqual(["Black", "Black 2", "Teal &amp; Blue", "Teal &amp; Blue 2"]);
    const outlines = paths(xml).filter(({ cut }) => cut === 0).map(({ box: bounds }) => bounds);
    expect(outlines).toHaveLength(14);
    expect(outlines.slice(0, 4)).toEqual([
      [5, 5, 105, 95], [5, 98, 105, 188], [5, 191, 105, 281], [108, 5, 208, 95],
    ]);
    expect(outlines[12]).toEqual([5, 5, 105, 95]);
    outlines.forEach(([, , right, bottom]) => {
      expect(right).toBeLessThanOrEqual(19 * 25.4 - 5);
      expect(bottom).toBeLessThanOrEqual(12 * 25.4 - 5);
    });
  });

  const isNote = ({ cut, box: [left] }, pieceLeft) => cut === 2 && left > pieceLeft;
  const around = (shapes) => [
    Math.min(...shapes.map(({ box: bounds }) => bounds[0])), Math.min(...shapes.map(({ box: bounds }) => bounds[1])),
    Math.max(...shapes.map(({ box: bounds }) => bounds[2])), Math.max(...shapes.map(({ box: bounds }) => bounds[3])),
  ];

  test("keeps an oversized piece in the file with a note beside it", () => {
    const xml = build({ layouts: [layout({ width: 500 })], pages: [page("Black", [border])] });
    expect(pageNames(xml)).toEqual(["Black"]);
    expect(paths(xml).filter((shape) => isNote(shape, 505)).length).toBeGreaterThan(10);
  });

  test("puts notes on the uncut layer to the left of their piece, clear of the next column", () => {
    const xml = build({
      layouts: [layout({ width: 100, height: 90, quantity: "4", customNotes: 'Fix "i" é' })],
      pages: [page("Black", [border])],
    });
    const outlines = paths(xml).filter(({ cut }) => cut === 0).map(({ box: bounds }) => bounds);
    const nextColumn = outlines[3][0];
    const notes = around(paths(xml).filter((shape) => isNote(shape, 105) && shape.box[2] < nextColumn && shape.box[1] < 95));
    // x is the distance from the right edge, so a larger x is further left.
    expect(notes[0]).toBeGreaterThanOrEqual(108);
    expect(notes[2]).toBeLessThanOrEqual(nextColumn - 2.5);
    expect((notes[1] + notes[3]) / 2).toBeCloseTo(50, -1);
    // All four copies have the note, and the project opens without a pop-up.
    expect(paths(xml).filter(({ cut }) => cut === 2).length % 4).toBe(0);
    expect(xml).toContain('<Notes ShowOnLoad="0" Notes=""/>');
  });

  test("does not let a note push a piece that fits onto another page", () => {
    const xml = build({ layouts: [layout({ width: 470, customNotes: "Check this one" })], pages: [page("Black", [border])] });
    expect(pageNames(xml)).toEqual(["Black"]);
  });

  test("keeps long and tall notes clear of the pieces after them", () => {
    const customNotes = Array.from({ length: 12 }, () => "Supercalifragilisticexpialidociousandthensomemore").join("\n");
    const xml = build({ layouts: [layout({ quantity: "2", customNotes })], pages: [page("Black", [border])] });
    const [first, second] = paths(xml).filter(({ cut }) => cut === 0).map(({ box: bounds }) => bounds);
    const noteShapes = paths(xml).filter((shape) => isNote(shape, 65));
    const firstNote = around(noteShapes.slice(0, noteShapes.length / 2));
    expect(firstNote[2] - firstNote[0]).toBeLessThanOrEqual(42);
    expect(second[1]).toBeGreaterThan(firstNote[3]);
    expect(first[1]).toBe(5);
  });

  test("shows each note beside the piece it is about", () => {
    const guideCount = (piece, rest) => paths(build({ layouts: [layout(rest)], pages: [page("Black", [piece])] })).filter(({ cut }) => cut === 2).length;
    const plainBorder = guideCount(border, {});
    expect(guideCount(name, {})).toBe(0);
    expect(guideCount(name, { isKeychain: true })).toBe(0);
    expect(guideCount(border, { isKeychain: true })).toBeGreaterThan(plainBorder);
    for (const rest of [{ weldExportedDesign: false }, { customNotes: "Fix i" }]) {
      expect(guideCount(name, rest)).toBeGreaterThan(0);
      expect(guideCount(border, rest)).toBeGreaterThan(plainBorder);
    }
  });

  test("scales fixed artwork, keeps it with the name and joins its border to the backing", () => {
    const artwork = {
      id: "star", name: "Star", svgText: '<svg viewBox="0 0 10 10"><g transform="translate(5 0)"><rect width="5" height="10"/></g></svg>',
      widthMm: 20, heightMm: 20, xMm: 45, yMm: 5, layer: "top", backingBorder: true, backingMm: 2,
    };
    const xml = build({ layouts: [layout({ fixedSvgs: [artwork] })], pages: [page("White", [name], "white"), page("Black", [border])] });
    const names = paths(xml).filter(({ cut }) => cut === 4);
    expect(names).toHaveLength(2);
    expect(names[1].box[2] - names[1].box[0]).toBeCloseTo(10);
    expect(names[1].box[3] - names[1].box[1]).toBeCloseTo(20);
    const outlines = paths(xml).filter(({ cut }) => cut === 0);
    expect(outlines).toHaveLength(1);
    expect(outlines[0].box[2] - outlines[0].box[0]).toBeCloseTo(67, 1);
  });

  test("refuses to make a file without its artwork", () => {
    const missing = { id: "a", svgText: "<not-svg/>", widthMm: 5, heightMm: 5, xMm: 0, yMm: 0 };
    const result = run({ layouts: [layout({ fixedSvgs: [missing] })], pages: [page("Black", [border])] });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("LightBurn file: The artwork in #1 Mia could not be loaded.");
  });
});
