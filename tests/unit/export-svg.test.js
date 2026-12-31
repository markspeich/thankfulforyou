import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { resolveTextColorName } from "../../src/text-color.js";
import { describe, expect, test } from "vitest";

const pythonCommand = process.env.PYTHON || (process.platform === "win32" ? "py" : "python3");
const pythonScriptArgs = process.env.PYTHON
  ? ["tools/export_svg.py"]
  : process.platform === "win32"
    ? ["-3.11", "tools/export_svg.py"]
    : ["tools/export_svg.py"];

function analyzeLayout(layout) {
  const result = spawnSync(pythonCommand, pythonScriptArgs, {
    cwd: process.cwd(),
    encoding: "utf8",
    input: JSON.stringify({
      mode: "analyze",
      layout,
    }),
  });

  if (result.status !== 0) {
    throw new Error(result.stderr || "export_svg.py failed");
  }

  return JSON.parse(result.stdout);
}

function exportSvg(payload) {
  const result = spawnSync(pythonCommand, pythonScriptArgs, {
    cwd: process.cwd(),
    encoding: "utf8",
    input: JSON.stringify(payload),
  });

  if (result.status !== 0) {
    throw new Error(result.stderr || "export_svg.py failed");
  }

  return result.stdout;
}

function runPythonSnippet(source, input) {
  const args = process.env.PYTHON
    ? ["-c", source]
    : process.platform === "win32"
      ? ["-3.11", "-c", source]
      : ["-c", source];
  const result = spawnSync(pythonCommand, args, {
    cwd: process.cwd(),
    encoding: "utf8",
    input,
  });

  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "python snippet failed");
  }

  return result.stdout;
}

function countPathCommands(path, command) {
  const matches = path.match(new RegExp(command, "g"));
  return matches ? matches.length : 0;
}

function pathBounds(path) {
  const numbers = Array.from(path.matchAll(/-?\d+(?:\.\d+)?/g), (match) => Number(match[0]));
  const xs = [];
  const ys = [];

  for (let index = 0; index + 1 < numbers.length; index += 2) {
    xs.push(numbers[index]);
    ys.push(numbers[index + 1]);
  }

  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

describe("export_svg fixed SVG layers", () => {
  const backingLayerPayload = (xMm) => ({
    text: "Morgan", widthMm: 60, heightMm: 30, backingMm: 3,
    analysis: { exportFacePath: "M5 5 H25 V25 H5 Z", backingPath: "M2 2 H28 V2 V28 H2 Z", connectedComponentCount: 1 },
    fixedSvgs: [{ id: "heart", name: "Heart", xMm, yMm: 10, widthMm: 10, heightMm: 10,
      layer: "backing", backingBorder: true, backingMm: 3,
      svgText: '<svg viewBox="0 0 10 10"><path d="M0 0 H10 V10 H0 Z M3 3 V7 H7 V3 Z" fill-rule="evenodd"/></svg>' }],
  });

  function backingBorderPath(svg) {
    return svg.match(/id="order-1-copy-1-mirror-backing-border" d="([^"]+)"/)?.[1] || "";
  }

  test("merges backing-layer artwork into the backing border instead of the top layer", () => {
    const svg = exportSvg(backingLayerPayload(24));

    expect(svg).not.toContain("fixed-svg-heart");
    const backing = pathBounds(backingBorderPath(svg));
    expect(backing.left).toBeCloseTo(2, 3);
    expect(backing.right).toBeCloseTo(34, 3);
    expect(backing.bottom).toBeCloseTo(28, 3);
    // One merged outline plus the artwork's own hole, with no extra offset border traced.
    expect(countPathCommands(backingBorderPath(svg), "M")).toBe(2);
    expect(svg).not.toContain("CHECK BACKING");
  });

  test.each([
    ["separate outline paths", '<g style="fill:none" stroke="black"><path d="M0 0 H10 V10 H0 Z"/><path transform="translate(2 2)" d="M4 4 H7 V7 H4 Z"/></g>', 2],
    ["outline circle", '<g fill="none"><path d="M0 0 H10 V10 H0 Z"/><circle cx="7.5" cy="7.5" r="1.5"/></g>', 2],
    ["filled overlapping shapes", '<path d="M0 0 H10 V10 H0 Z"/><path d="M6 6 H9 V9 H6 Z"/>', 1],
    ["hole covered by the text backing", '<g fill="none"><path d="M0 0 H10 V10 H0 Z"/><path d="M1 1 H3 V3 H1 Z"/></g>', 1],
  ])("keeps only open artwork holes in the backing: %s", (_kind, contours, outlines) => {
    const payload = backingLayerPayload(24);
    payload.fixedSvgs[0].svgText = `<svg viewBox="0 0 10 10">${contours}</svg>`;
    const svg = exportSvg(payload);

    expect(countPathCommands(backingBorderPath(svg), "M")).toBe(outlines);
    expect(svg).not.toContain("CHECK BACKING");
  });

  test.each([
    ["absolute", "M6 7.5 A1.5 1.5 0 1 0 9 7.5 A1.5 1.5 0 1 0 6 7.5 Z"],
    ["minified relative", "M6 7.5a1.5 1.5 0 103 0 1.5 1.5 0 10-3 0z"],
    ["large arc", "M7.5 6 A1.5 1.5 0 1 1 6 7.5 A1.5 1.5 0 0 1 7.5 6 Z"],
    ["rotated ellipse", "M6 7.5 A1.5 0.5 0 1 0 9 7.5 A0.5 1.5 90 1 0 6 7.5 Z", 0.5],
    ["undersized radii", "M6 7.5 A0.1 0.1 0 1 0 9 7.5 A0.1 0.1 0 1 0 6 7.5 Z"],
  ])("keeps holes drawn with arcs at their true size: %s arcs", (_kind, arcs, halfHeight = 1.5) => {
    const payload = backingLayerPayload(24);
    payload.fixedSvgs[0].svgText = `<svg viewBox="0 0 10 10"><g fill="none"><path d="M0 0 H10 V10 H0 Z"/><path d="${arcs}"/></g></svg>`;
    const contours = backingBorderPath(exportSvg(payload)).split("M").filter(Boolean);

    expect(contours).toHaveLength(2);
    const hole = pathBounds(contours[1]);
    expect(hole.left).toBeCloseTo(30, 1);
    expect(hole.right).toBeCloseTo(33, 1);
    expect(hole.top).toBeCloseTo(17.5 - halfHeight, 1);
    expect(hole.bottom).toBeCloseTo(17.5 + halfHeight, 1);
  });

  test("flags backing-layer artwork that does not touch the rest of the backing", () => {
    const svg = exportSvg(backingLayerPayload(40));

    expect(countPathCommands(backingBorderPath(svg), "M")).toBe(3);
    expect(svg).toContain(">CHECK BACKING</text>");
    expect(svg).toContain(">2 pieces</text>");
  });

  test("keeps top-layer artwork in the design columns", () => {
    const payload = backingLayerPayload(24);
    payload.fixedSvgs[0].layer = "top";
    payload.fixedSvgs[0].backingBorder = false;
    const svg = exportSvg(payload);

    expect(svg).toContain('id="order-1-copy-1-fixed-svg-heart"');
    expect(svg).toContain('id="order-1-copy-1-mirror-fixed-svg-heart"');
    expect(backingBorderPath(svg)).toBe("M2 2 H28 V2 V28 H2 Z");
  });
});

describe("export_svg face tracing", () => {
  test("fixed-design export preserves one face and artwork with holes, without production backing or copies", () => {
    const face = "M5 8 H15 V18 H5 Z M7 10 V16 H13 V10 Z";
    const svg = exportSvg({
      outputMode: "fixed-design", text: "Saved", widthMm: 50, heightMm: 40,
      quantity: 4, colorName: "Red", isKeychain: true,
      analysis: { exportFacePath: face, backingPath: "M0 0 H50 V40 H0 Z", connectedComponentCount: 1 },
      fixedSvgs: [{ id: "art", name: "Artwork", xMm: 25, yMm: 10, widthMm: 10, heightMm: 5,
        backingBorder: true, backingMm: 3,
        svgText: '<svg viewBox="0 0 20 10"><g transform="translate(2 1)"><path d="M0 0 H16 V8 H0 Z M4 2 V6 H12 V2 Z" fill-rule="evenodd"/></g></svg>' }],
    });
    expect(svg).toContain('width="29.000mm" height="10.000mm" viewBox="0 0 29.000 10.000"');
    expect(svg).toContain('transform="translate(-5.000 -8.000)"');
    expect(svg.split(`d="${face}"`)).toHaveLength(2);
    expect(svg).toContain('transform="translate(25.000 10.000) scale(0.500000 0.500000)"');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).not.toContain("backing-border");
    expect(svg).not.toContain("M0 0 H50 V40 H0 Z");
    expect(svg).not.toContain("scale(-1");
    expect(svg).not.toContain("color-label");
    expect(svg).not.toContain("important-notes");
  });

  test("fixed-design outline presentation overrides nested artwork while preserving geometry", () => {
    const svg = exportSvg({ outputMode: "fixed-design", text: "A", widthMm: 40, heightMm: 40,
      analysis: { exportFacePath: "M2 3 H8 V9 H2 Z", backingPath: "M0 0 H40 V40 H0 Z" },
      fixedSvgs: [{ id: "art", xMm: 10, yMm: 10, widthMm: 10, heightMm: 10,
        svgText: '<svg viewBox="0 0 10 10" fill="green"><g style="fill:blue;stroke:red;stroke-width:2" transform="translate(1 1)"><path d="M0 0 H8 V8 H0 Z" fill="yellow" stroke="purple" fill-rule="evenodd"/></g></svg>' }],
    });
    expect(svg).not.toMatch(/fill="(?:green|blue|yellow|rgb\(255, 0, 0\))"/);
    expect(svg).not.toMatch(/stroke="(?:red|purple|none)"/);
    expect(svg).toContain('fill="none" stroke="black" stroke-width="0.05"');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).toContain('transform="translate(1 1)"');
    expect(svg).toContain('d="M0 0 H8 V8 H0 Z"');
  });

  test("saved outline SVG can be inserted with a backing and saved again", () => {
    const svg = exportSvg({ outputMode: "fixed-design", text: "Saved", widthMm: 50, heightMm: 40,
      analysis: { exportFacePath: "M5 8 H25 V18 H5 Z M7 10 V16 H23 V10 Z", backingPath: "M0 0 H50 V40 H0 Z" },
      fixedSvgs: [{ id: "art", xMm: 25, yMm: 18, widthMm: 10, heightMm: 10,
        svgText: '<svg viewBox="0 0 10 10"><path d="M0 0 H10 V10 H0 Z"/></svg>' }],
    });
    const fixedSvg = { id: "saved", name: "Saved", svgText: svg, xMm: 0, yMm: 0,
      widthMm: 48, heightMm: 32, backingBorder: true, backingMm: 3.1 };
    const layout = { text: "", letters: [], widthMm: 56, heightMm: 38, backingMm: 3.1, fixedSvgs: [fixedSvg] };
    const analysis = analyzeLayout(layout);
    const backing = pathBounds(analysis.fixedSvgBackingPaths[0].path);
    expect(backing.left).toBeLessThan(-2.5);
    expect(backing.top).toBeLessThan(-2.5);
    expect(backing.right).toBeGreaterThan(50.5);
    expect(backing.bottom).toBeGreaterThan(34.5);
    const savedAgain = exportSvg({ ...layout, outputMode: "fixed-design", analysis });
    expect(savedAgain).toContain('d="M5 8 H25 V18 H5 Z M7 10 V16 H23 V10 Z"');
    expect(savedAgain).toContain('d="M0 0 H10 V10 H0 Z"');
    expect(savedAgain).not.toContain('backing-border');
  });

  test("batch export keeps a fixed design with an opening grouped for LightBurn", () => {
    const layout = { text: "", letters: [], widthMm: 30, heightMm: 30, backingMm: 3,
      fixedSvgs: [{ id: "frame", name: "Frame", xMm: 5, yMm: 5, widthMm: 20, heightMm: 20, backingBorder: true, backingMm: 3,
        svgText: '<svg viewBox="0 0 20 20"><path d="M0 0 H20 V20 H0 Z"/><path d="M5 5 H15 V15 H5 Z"/></svg>' }] };
    const svg = exportSvg({ ...layout, analysis: analyzeLayout(layout) });
    // Each column is one group, so both outlines move together after paste.
    expect(svg).toMatch(/<g id="order-1-copy-1-name-group"[^>]*>\s*<path d=""\/>\s*<g id="order-1-copy-1-fixed-svg-frame"[^>]*>\s*<path d="M0 0 H20 V20 H0 Z" \/>\s*<path d="M5 5 H15 V15 H5 Z" \/>\s*<\/g>\s*<\/g>/);
    expect(svg).toMatch(/<g id="order-1-copy-1-mirror-backing-group"[^>]*>\s*<path id="order-1-copy-1-mirror-fixed-svg-frame-backing-border"[^>]*\/>\s*<path id="order-1-copy-1-mirror-backing-border"[^>]*\/>\s*<\/g>/);
  });

  test("fixed-design bounds follow curved outlines rather than their control points", () => {
    const svg = exportSvg({
      outputMode: "fixed-design", text: "Curve", widthMm: 40, heightMm: 40,
      analysis: { exportFacePath: "M2 5 Q12 -15 22 5 L22 15 H2 Z", backingPath: "M0 0 H40 V40 H0 Z" },
    });
    expect(svg).toContain('width="20.000mm" height="20.000mm" viewBox="0 0 20.000 20.000"');
    expect(svg).toContain('transform="translate(-2.000 5.000)"');
    expect(svg).toContain('d="M2 5 Q12 -15 22 5 L22 15 H2 Z"');
  });

  test("fixed-design export also supports artwork-only designs", () => {
    const svg = exportSvg({
      outputMode: "fixed-design", text: "", widthMm: 40, heightMm: 40, backingMm: 3, letters: [],
      fixedSvgs: [{ id: "ring", xMm: 7, yMm: 9, widthMm: 12, heightMm: 12,
        svgText: '<svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="5"/></svg>' }],
    });
    expect(svg).toContain('width="10.000mm" height="10.000mm" viewBox="0 0 10.000 10.000"');
    expect(svg).toContain('transform="translate(-8.000 -10.000)"');
    expect(svg).toContain('<circle cx="6" cy="6" r="5"');
    expect(svg).not.toContain("backing-border");
  });

  test("fixed-design export retains inherited stroked artwork without clipping", () => {
    const svg = exportSvg({ outputMode: "fixed-design", text: "", widthMm: 40, heightMm: 40, backingMm: 3, letters: [],
      fixedSvgs: [{ id: "ring", xMm: 7, yMm: 9, widthMm: 12, heightMm: 12,
        svgText: '<svg viewBox="0 0 12 12" fill="none"><g style="stroke:blue;stroke-width:2;stroke-linejoin:round"><circle cx="6" cy="6" r="5"/></g></svg>' }],
    });
    expect(svg).toContain('fill="none"');
    expect(svg).not.toContain('stroke="blue"');
    expect(svg).toContain('stroke="black"');
    expect(svg).not.toContain('stroke-width="2"');
    expect(svg).toContain('stroke-width="0.05"');
    expect(svg).toContain('width="12.000mm" height="12.000mm"');
    expect(svg).toContain('transform="translate(-7.000 -9.000)"');
  });

  test("fixed-design export rejects unsupported artwork instead of silently dropping it", () => {
    expect(() => exportSvg({ outputMode: "fixed-design", text: "A", widthMm: 40, heightMm: 40,
      analysis: { exportFacePath: "M0 0 H5 V5 H0 Z", backingPath: "M0 0 H10 V10 H0 Z" },
      fixedSvgs: [{ id: "unsupported", xMm: 10, yMm: 10, widthMm: 10, heightMm: 10,
        svgText: '<svg viewBox="0 0 10 10"><text x="0" y="8">Artwork</text></svg>' }],
    })).toThrow("unsupported artwork");
  });

  test("browser export preserves uploaded-font cache validity and skips reanalysis", () => {
    const source = readFileSync("src/app.js", "utf8");
    const start = source.indexOf("function buildExportPayload(");
    const end = source.indexOf("async function fetchFixedSvgText", start);
    const buildExportPayload = runInNewContext(`${source.slice(start, end)}; buildExportPayload`, { resolveTextColorName });
    const layout = {
      text: "A", widthMm: 40, heightMm: 40, backingMm: 3.1,
      letters: [{ character: "A", fontPath: "https://example.invalid/uploaded.ttf" }],
    };
    const analysis = {
      fontResolutionVersion: 1,
      exportFacePath: "M0 0 L1 0 L1 1 Z",
      backingPath: "M0 0 L2 0 L2 2 Z",
      connectedComponentCount: 1,
    };
    const payload = buildExportPayload(layout, analysis);
    const result = runPythonSnippet(`
import json, sys
from unittest.mock import patch
from tools.export_svg import build_svg
with patch('tools.export_svg.analyze_single_layout', side_effect=AssertionError('Export unnecessarily recalculated saved geometry')):
    print(build_svg(json.load(sys.stdin)))
`, JSON.stringify({ layouts: [payload] }));
    expect(result).toContain(analysis.exportFacePath);
    expect(buildExportPayload(layout, { ...analysis, fontResolutionVersion: undefined }).analysis.fontResolutionVersion).toBeUndefined();
  });

  test("analyzes an uploaded font using its outlines instead of bundled Candlepin", { timeout: 15000 }, () => {
    const result = JSON.parse(runPythonSnippet(`
import functools, json, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tools.export_svg import build_analysis, build_single_order_paths

class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(Path.cwd())))
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    local = {'text': 'A', 'widthMm': 40, 'heightMm': 40, 'backingMm': 3.1,
             'letters': [{'character': 'A', 'lineIndex': 0, 'fontId': 'uploaded',
                          'fontPath': 'public/fonts/Somekind.ttf', 'fontSizeMm': 20,
                          'x': 5, 'y': 25, 'horizontalScale': 1, 'verticalScale': 1}]}
    remote = json.loads(json.dumps(local))
    remote['letters'][0]['fontPath'] = f'http://127.0.0.1:{server.server_port}/public/fonts/Somekind.ttf'
    local_analysis = json.loads(build_analysis(local))
    remote_analysis = json.loads(build_analysis(remote))
    remote['analysis'] = {'exportFacePath': 'M0 0 L1 0 L1 1 Z', 'backingPath': 'M0 0 L2 0 L2 2 Z'}
    exported = build_single_order_paths(Path.cwd(), remote)
    print(json.dumps({'localPath': local_analysis['facePath'], 'remotePath': remote_analysis['facePath'],
                      'exportPath': exported['face_path'], 'expectedExportPath': local_analysis['exportFacePath'],
                      'resolutionVersion': remote_analysis.get('fontResolutionVersion')}))
finally:
    server.shutdown()
    server.server_close()
`));
    expect(result.remotePath).toBe(result.localPath);
    expect(result.resolutionVersion).toBe(1);
    expect(result.exportPath).toBe(result.expectedExportPath);
  });

  test("fails explicitly when a requested font is missing instead of using Candlepin", () => {
    expect(() => runPythonSnippet(`
from pathlib import Path
from tools.export_svg import load_outline_font
load_outline_font(Path.cwd(), 'public/fonts/nonexistent-upload.ttf', {})
`)).toThrow(/Could not locate outline font/);
  });

  test("reports accented characters that silently reuse an unaccented glyph", { timeout: 15000 }, () => {
    const analysis = analyzeLayout({
      text: "Nañez",
      widthMm: 60,
      heightMm: 40,
      backingMm: 3.1,
      letters: Array.from("Nañez", (character, index) => ({
        character,
        lineIndex: 0,
        fontId: "candlepin",
        fontName: "Candlepin",
        fontPath: "public/fonts/Candlepin-Laser.otf",
        fontSizeMm: 20,
        x: 5 + index * 8,
        y: 28,
      })),
    });

    expect(analysis.unsupportedCharacters).toEqual([{
      character: "ñ",
      fontId: "candlepin",
      fontName: "Candlepin",
      lineNumber: 1,
      reason: "uses-base-glyph",
    }]);
  });

  test("accepts an accented character with a distinct glyph", { timeout: 15000 }, () => {
    const analysis = analyzeLayout({
      text: "Nañez",
      widthMm: 60,
      heightMm: 40,
      backingMm: 3.1,
      letters: Array.from("Nañez", (character, index) => ({
        character,
        lineIndex: 0,
        fontId: "somekind",
        fontName: "Somekind",
        fontPath: "public/fonts/Somekind.ttf",
        fontSizeMm: 20,
        x: 5 + index * 8,
        y: 28,
      })),
    });

    expect(analysis.unsupportedCharacters).toEqual([]);
  });

  test("normalizes decomposed accents before checking font coverage", { timeout: 15000 }, () => {
    const text = "Nan\u0303ez";
    const analysis = analyzeLayout({
      text,
      widthMm: 60,
      heightMm: 40,
      backingMm: 3.1,
      letters: Array.from(text, (character, index) => ({
        character,
        lineIndex: 0,
        fontId: "candlepin",
        fontName: "Candlepin",
        fontPath: "public/fonts/Candlepin-Laser.otf",
        fontSizeMm: 20,
        x: 5 + index * 8,
        y: 28,
      })),
    });

    expect(analysis.unsupportedCharacters).toEqual([{
      character: "ñ",
      fontId: "candlepin",
      fontName: "Candlepin",
      lineNumber: 1,
      reason: "uses-base-glyph",
    }]);
  });

  test("builds Candlepin face paths directly from font outlines", { timeout: 15000 }, () => {
    const analysis = analyzeLayout({
      text: "T",
      widthMm: 40,
      heightMm: 40,
      backingMm: 3.1,
      letters: [
        {
          character: "T",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 20,
          x: 5,
          y: 28,
        },
      ],
    });

    expect(analysis.facePath).toContain("M");
    expect(analysis.facePath).toContain("C");
    expect(analysis.facePath).not.toContain("Q");
  });

  test("switches exported face geometry between welded and direct outlines", { timeout: 30000 }, () => {
    const baseLayout = {
      text: "T",
      widthMm: 40,
      heightMm: 40,
      backingMm: 3.1,
      letters: [
        {
          character: "T",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 20,
          x: 5,
          y: 28,
        },
      ],
    };

    const welded = analyzeLayout({
      ...baseLayout,
      weldExportedDesign: true,
    });
    const unwelded = analyzeLayout({
      ...baseLayout,
      weldExportedDesign: false,
    });

    expect(welded.exportFacePath).toContain("L");
    expect(welded.exportFacePath).not.toContain("C");
    expect(unwelded.exportFacePath).toContain("C");
    expect(unwelded.exportFacePath).toBe(unwelded.facePath);
  });

  test("simplifies welded export paths without materially changing face bounds", { timeout: 15000 }, () => {
    const layout = {
      text: "RN",
      widthMm: 40,
      heightMm: 20,
      backingMm: 3.1,
      weldExportedDesign: true,
      letters: [
        {
          character: "R",
          fontId: "somekind",
          fontPath: "public/fonts/Somekind.ttf",
          fontSizeMm: 16,
          x: 4,
          y: 16,
        },
        {
          character: "N",
          fontId: "somekind",
          fontPath: "public/fonts/Somekind.ttf",
          fontSizeMm: 16,
          x: 14,
          y: 16,
        },
      ],
    };

    const simplified = analyzeLayout(layout);
    const baseline = analyzeLayout({
      ...layout,
      traceProfileOverrides: {
        faceToleranceMm: 0.012,
      },
    });

    const simplifiedSegments = countPathCommands(simplified.exportFacePath, "L");
    const baselineSegments = countPathCommands(baseline.exportFacePath, "L");
    const simplifiedBounds = pathBounds(simplified.exportFacePath);
    const baselineBounds = pathBounds(baseline.exportFacePath);

    expect(simplifiedSegments).toBeLessThan(baselineSegments * 0.2);
    expect(Math.abs(simplifiedBounds.left - baselineBounds.left)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(simplifiedBounds.top - baselineBounds.top)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(simplifiedBounds.right - baselineBounds.right)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(simplifiedBounds.bottom - baselineBounds.bottom)).toBeLessThanOrEqual(0.05);
  });

  test("uses gentler one-pass smoothing for standard backing borders", { timeout: 30000 }, () => {
    const layout = {
      text: "MOM",
      widthMm: 60,
      heightMm: 30,
      backingMm: 3.1,
      letters: [
        {
          character: "M",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 4,
          y: 22,
        },
        {
          character: "O",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 16,
          y: 22,
        },
        {
          character: "M",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 28,
          y: 22,
        },
      ],
    };

    const standard = analyzeLayout(layout);
    const onePass = analyzeLayout({
      ...layout,
      traceProfileOverrides: {
        backingSmoothIterations: 1,
      },
    });
    const twoPass = analyzeLayout({
      ...layout,
      traceProfileOverrides: {
        backingSmoothIterations: 2,
      },
    });

    expect(standard.backingEngine).toBe("shapely");
    expect(onePass.backingEngine).toBe("shapely");
    expect(twoPass.backingEngine).toBe("shapely");
    expect(standard.backingPath).toBe(onePass.backingPath);
    expect(standard.backingPath).toBe(twoPass.backingPath);
  });

  test("applies per-letter vertical stretch without widening outline bounds", { timeout: 30000 }, () => {
    const baseLayout = {
      text: "T",
      widthMm: 40,
      heightMm: 40,
      backingMm: 3.1,
      letters: [
        {
          character: "T",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 20,
          verticalScale: 1,
          x: 5,
          y: 28,
        },
      ],
    };

    const base = analyzeLayout(baseLayout);
    const stretched = analyzeLayout({
      ...baseLayout,
      letters: [
        {
          ...baseLayout.letters[0],
          verticalScale: 1.35,
        },
      ],
    });

    expect(base.faceBoundsMm).toBeTruthy();
    expect(stretched.faceBoundsMm).toBeTruthy();
    expect(stretched.faceBoundsMm.height).toBeGreaterThan(base.faceBoundsMm.height * 1.25);
    expect(stretched.faceBoundsMm.width).toBeLessThan(base.faceBoundsMm.width * 1.05);
    expect(stretched.facePath).not.toBe(base.facePath);
  });

  test("keeps vertically stretched backing border at its physical size", { timeout: 30000 }, () => {
    const analysis = analyzeLayout({
      text: "T",
      widthMm: 60,
      heightMm: 60,
      backingMm: 3.1,
      letters: [
        {
          character: "T",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 20,
          horizontalScale: 1,
          verticalScale: 1.35,
          x: 20,
          y: 35,
        },
      ],
    });

    const face = pathBounds(analysis.exportFacePath);
    const backing = pathBounds(analysis.backingPath);

    expect(Math.abs(face.top - backing.top - 3.1)).toBeLessThanOrEqual(0.12);
    expect(Math.abs(backing.bottom - face.bottom - 3.1)).toBeLessThanOrEqual(0.12);
  });

  test("keeps the backing border following concave pockets between touching lines", { timeout: 60000 }, () => {
    // Overlapping Skywalk + Somekind lines merge into one dense outline; GEOS
    // buffering that merged outline used to drop the pocket left of the "E",
    // leaving a straight chord up to ~4.7 mm from the face.
    const layout = JSON.parse(readFileSync("tests/fixtures/backing-concave-pocket-layout.json", "utf8"));
    const analysis = analyzeLayout(layout);
    expect(analysis.backingEngine).toBe("shapely");

    const maxDistance = Number(runPythonSnippet(`
import json, sys
sys.path.insert(0, "tools")
from export_svg import parse_svg_path_to_subpaths, shapely_solid_geometry_from_path
from shapely import segmentize
from shapely.geometry import LinearRing, Point
analysis = json.load(sys.stdin)
face = shapely_solid_geometry_from_path(analysis["facePath"], tolerance_mm=0.01)
worst = 0.0
for ring in parse_svg_path_to_subpaths(analysis["backingPath"], tolerance_mm=0.01):
    if len(ring) < 3:
        continue
    for coord in segmentize(LinearRing(ring), 0.2).coords:
        worst = max(worst, face.distance(Point(coord)))
print(worst)
`, JSON.stringify(analysis)));

    expect(maxDistance).toBeGreaterThan(3.0);
    expect(maxDistance).toBeLessThanOrEqual(layout.backingMm + 0.05);
  });

  test("notch fill closes deep notches between glyph offsets without filleting inside corners", { timeout: 60000 }, () => {
    const candlepinLetter = (character, x) => ({
      character,
      fontId: "candlepin",
      fontPath: "public/fonts/Candlepin-Laser.otf",
      fontSizeMm: 24,
      x,
      y: 30,
    });
    const measure = (letters, notchFill) => {
      const analysis = analyzeLayout({
        text: letters.map((letter) => letter.character).join(""),
        widthMm: 70,
        heightMm: 40,
        backingMm: 3.1,
        weldExportedDesign: true,
        ...(notchFill === undefined ? {} : { notchFill }),
        letters,
      });
      const [area, maxDistance] = runPythonSnippet(`
import json, sys
sys.path.insert(0, "tools")
from export_svg import parse_svg_path_to_subpaths, shapely_solid_geometry_from_path
from shapely import segmentize
from shapely.geometry import LinearRing, Point, Polygon
from shapely.ops import unary_union
analysis = json.load(sys.stdin)
face = shapely_solid_geometry_from_path(analysis["facePath"], tolerance_mm=0.01)
rings = [ring for ring in parse_svg_path_to_subpaths(analysis["backingPath"], tolerance_mm=0.01) if len(ring) >= 3]
worst = 0.0
for ring in rings:
    for coord in segmentize(LinearRing(ring), 0.2).coords:
        worst = max(worst, face.distance(Point(coord)))
print(unary_union([Polygon(ring) for ring in rings]).area, worst)
`, JSON.stringify(analysis)).trim().split(/\s+/).map(Number);
      return { analysis, area, maxDistance };
    };

    // Two Os whose 3.1 mm offsets overlap only partway leave deep V notches.
    const twoOs = [candlepinLetter("O", 6), candlepinLetter("O", 21.5)];
    const plain = measure(twoOs, false);
    const filled = measure(twoOs, true);
    const defaulted = measure(twoOs, undefined);
    expect(plain.analysis.notchFill).toBe(false);
    expect(plain.maxDistance).toBeLessThanOrEqual(3.1 + 0.05);
    expect(filled.analysis.notchFill).toBe(true);
    expect(filled.maxDistance).toBeGreaterThan(3.1 + 1);
    expect(filled.area).toBeGreaterThan(plain.area + 5);
    expect(defaulted.analysis.backingPath).toBe(filled.analysis.backingPath);

    // An ordinary inside corner keeps exactly the plain offset.
    const corner = [candlepinLetter("L", 10)];
    expect(measure(corner, true).analysis.backingPath).toBe(measure(corner, false).analysis.backingPath);
  });

  test("uses Shapely backing offset for unscaled text geometry", { timeout: 30000 }, () => {
    const analysis = analyzeLayout({
      text: "III",
      widthMm: 90,
      heightMm: 80,
      backingMm: 3.1,
      weldExportedDesign: true,
      letters: [
        {
          character: "I",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 48,
          x: 8,
          y: 62,
        },
        {
          character: "I",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 48,
          x: 32,
          y: 62,
        },
        {
          character: "I",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 48,
          x: 56,
          y: 62,
        },
      ],
    });

    expect(analysis.backingEngine).toBe("shapely");
    expect(analysis.backingPath).not.toContain("Q");
  });
  test("keeps stretched backing offset as solid polylines instead of smoothing into curves", { timeout: 30000 }, () => {
    const analysis = analyzeLayout({
      text: "O",
      widthMm: 80,
      heightMm: 80,
      backingMm: 3.1,
      letters: [
        {
          character: "O",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 48,
          horizontalScale: 1,
          verticalScale: 1.35,
          x: 20,
          y: 60,
        },
      ],
    });

    expect(analysis.backingEngine).toBe("shapely");
    expect(analysis.backingPath).not.toContain("Q");
    expect(countPathCommands(analysis.backingPath, "M")).toBe(1);
  });

  test("applies per-letter horizontal stretch without meaningfully increasing outline height", { timeout: 15000 }, () => {
    const baseLayout = {
      text: "T",
      widthMm: 40,
      heightMm: 40,
      backingMm: 3.1,
      letters: [
        {
          character: "T",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 20,
          horizontalScale: 1,
          verticalScale: 1,
          x: 5,
          y: 28,
        },
      ],
    };

    const base = analyzeLayout(baseLayout);
    const stretched = analyzeLayout({
      ...baseLayout,
      letters: [
        {
          ...baseLayout.letters[0],
          horizontalScale: 1.35,
        },
      ],
    });

    expect(base.faceBoundsMm).toBeTruthy();
    expect(stretched.faceBoundsMm).toBeTruthy();
    expect(stretched.faceBoundsMm.width).toBeGreaterThan(base.faceBoundsMm.width * 1.25);
    expect(stretched.faceBoundsMm.height).toBeLessThan(base.faceBoundsMm.height * 1.05);
    expect(stretched.facePath).not.toBe(base.facePath);
  });

  test("keeps horizontally stretched backing anchored to the glyph origin", { timeout: 15000 }, () => {
    const baseLayout = {
      text: "S",
      widthMm: 25,
      heightMm: 25,
      backingMm: 3.1,
      letters: [
        {
          character: "S",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          horizontalScale: 1,
          verticalScale: 1,
          x: 5,
          y: 18,
        },
      ],
    };

    const base = pathBounds(analyzeLayout(baseLayout).backingPath);
    const stretched = pathBounds(analyzeLayout({
      ...baseLayout,
      letters: [
        {
          ...baseLayout.letters[0],
          horizontalScale: 1.25,
        },
      ],
    }).backingPath);

    expect(stretched.left).toBeLessThanOrEqual(base.left + 0.01);
    expect(stretched.right).toBeGreaterThan(base.right);
  });

  test("analyzes multi-character letter tokens without crashing outline export", { timeout: 15000 }, () => {
    const analysis = analyzeLayout({
      text: "Chuck!",
      widthMm: 60,
      heightMm: 30,
      backingMm: 3.1,
      weldExportedDesign: false,
      letters: [
        {
          character: "Ch",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 4,
          y: 22,
        },
        {
          character: "u",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 18,
          y: 22,
        },
        {
          character: "ck!",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 28,
          y: 22,
        },
      ],
    });

    expect(analysis.facePath).toContain("M");
    expect(analysis.exportFacePath).toContain("M");
    expect(analysis.faceBoundsMm.width).toBeGreaterThan(0);
    expect(analysis.faceBoundsMm.height).toBeGreaterThan(0);
  });

  test("ignores hidden format characters inside analyzed letter tokens", { timeout: 15000 }, () => {
    const base = analyzeLayout({
      text: "j",
      widthMm: 30,
      heightMm: 30,
      backingMm: 3.1,
      weldExportedDesign: false,
      letters: [
        {
          character: "j",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 10,
          y: 22,
        },
      ],
    });

    const hidden = analyzeLayout({
      text: "j",
      widthMm: 30,
      heightMm: 30,
      backingMm: 3.1,
      weldExportedDesign: false,
      letters: [
        {
          character: "\u200Bj",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 10,
          y: 22,
        },
      ],
    });

    expect(hidden.facePath).toBe(base.facePath);
    expect(hidden.faceBoundsMm).toEqual(base.faceBoundsMm);
  });

  test("preserves utf-8 smart punctuation in analyzed payloads", { timeout: 15000 }, () => {
    const analysis = analyzeLayout({
      text: "That’s",
      widthMm: 40,
      heightMm: 20,
      backingMm: 3.1,
      weldExportedDesign: false,
      letters: [
        {
          character: "T",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 2,
          y: 16,
        },
        {
          character: "h",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 9,
          y: 16,
        },
        {
          character: "a",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 14,
          y: 16,
        },
        {
          character: "t",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 19,
          y: 16,
        },
        {
          character: "’",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 24,
          y: 16,
        },
        {
          character: "s",
          fontId: "candlepin",
          fontPath: "public/fonts/Candlepin-Laser.otf",
          fontSizeMm: 18,
          x: 26,
          y: 16,
        },
      ],
    });

    expect(analysis.text).toBe("That’s");
    expect(analysis.facePath).not.toContain("â");
  });

  test("reuses precomputed export geometry without rebuilding outlines", () => {
    const svg = exportSvg({
      text: "Cached",
      widthMm: 40,
      heightMm: 20,
      fixedSvgs: [
        {
          id: "nurse-cross",
          name: "Nurse Cross",
          svgText: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 20 10\"><path id=\"cross-mark\" d=\"M8 0 H12 V4 H20 V6 H12 V10 H8 V6 H0 V4 H8 Z\"/></svg>",
          xMm: 17,
          yMm: 4,
          widthMm: 16,
          heightMm: 8,
        },
      ],
      colorName: "Red",
      quantity: "2",
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M20 0 L30 0 L30 10 Z",
        connectedComponentCount: 1,
      },
    });

    expect(svg).toContain('d="M0 0 L10 0 L10 10 Z"');
    expect(svg).toContain('d="M20 0 L30 0 L30 10 Z"');
    expect(svg).toContain('fill="rgb(255, 0, 0)"');
    expect(svg).toContain('stroke="none"');
    expect(svg).toContain("Text: Cached");
    expect(svg).toContain('width="257.810mm"');
    expect(svg).toContain('height="103.124mm"');
    expect(svg).toContain('id="order-1-copy-1-mirror-name-group" transform="translate(97.343 15.781) scale(-1 1)"');
    expect(svg).toContain('id="order-1-copy-1-name-group" transform="translate(108.905 15.781)"');
    // Fixed artwork sits inside the face group so LightBurn pastes it as one group.
    expect(svg).toMatch(/id="order-1-copy-1-name-group" transform="translate\(108\.905 15\.781\)"[^>]*>\s*<path [^>]*\/>\s*<g id="order-1-copy-1-fixed-svg-nurse-cross"[^>]*transform="translate\(17\.000 4\.000\) scale\(0\.800000 0\.800000\)"/);
    expect(svg).toContain('id="cross-mark"');
    expect(svg).toContain('id="order-1-copy-1-mirror-backing-border" d="M20 0 L30 0 L30 10 Z" transform="translate(200.467 15.781) scale(-1 1)"');
    expect(svg).not.toContain('id="order-1-copy-1-backing-border"');
    expect(svg).toContain('id="order-1-copy-2-mirror-name-group" transform="translate(97.343 67.343) scale(-1 1)"');
    expect(svg).toContain('id="order-1-copy-2-name-group" transform="translate(108.905 67.343)"');
    expect(svg).toMatch(/id="order-1-copy-2-name-group" transform="translate\(108\.905 67\.343\)"[^>]*>\s*<path [^>]*\/>\s*<g id="order-1-copy-2-fixed-svg-nurse-cross"/);
    expect(svg).toMatch(/<g id="order-1-copy-1-mirror-backing-group"[^>]*>\s*<path id="order-1-copy-1-mirror-backing-border"/);
    expect(svg).toContain('id="order-1-copy-2-mirror-backing-border" d="M20 0 L30 0 L30 10 Z" transform="translate(200.467 67.343) scale(-1 1)"');
    expect(svg).toContain('id="order-1-copy-1-color-label"');
    expect(svg).toContain('font-family="Arial"');
    expect(svg).toContain(">Red</text>");
  });

  test("exports patterned backing borders unmirrored", () => {
    const svg = exportSvg({
      text: "Leopard",
      widthMm: 40,
      heightMm: 20,
      colorName: "Pattern: Leopard x2",
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M20 0 L30 0 L30 10 Z",
        connectedComponentCount: 1,
      },
    });

    expect(svg).toContain('id="order-1-copy-1-mirror-name-group" transform="translate(97.343 15.781) scale(-1 1)"');
    expect(svg).toContain('id="order-1-copy-1-backing-border" d="M20 0 L30 0 L30 10 Z" transform="translate(160.467 15.781)"');
    expect(svg).not.toContain("mirror-backing-border");
  });

  test("analyzes fixed SVG backing borders into reusable vector paths", () => {
    const analysis = analyzeLayout({
      text: "",
      widthMm: 40,
      heightMm: 24,
      backingMm: 3.1,
      letters: [],
      fixedSvgs: [
        {
          id: "badge-star",
          name: "Badge Star",
          svgText: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M10 0 L12 8 L20 8 L13 12 L16 20 L10 15 L4 20 L7 12 L0 8 L8 8 Z"/></svg>`,
          xMm: 8,
          yMm: 4,
          widthMm: 12,
          heightMm: 12,
          backingBorder: true,
          backingMm: 3.1,
        },
      ],
    });

    expect(analysis.fixedSvgBackingPaths).toEqual([
      expect.objectContaining({
        id: "badge-star",
        path: expect.stringMatching(/^M/),
      }),
    ]);
    expect(analysis.fixedSvgBackingPaths[0].path).toContain("Q");
  });

  test("fills enclosed holes in fixed SVG backing borders", () => {
    const analysis = analyzeLayout({
      text: "",
      widthMm: 20,
      heightMm: 20,
      backingMm: 1,
      letters: [],
      fixedSvgs: [
        {
          id: "square-frame",
          name: "Square Frame",
          svgText: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">
            <rect x="2" y="2" width="16" height="2"/>
            <rect x="2" y="16" width="16" height="2"/>
            <rect x="2" y="4" width="2" height="12"/>
            <rect x="16" y="4" width="2" height="12"/>
          </svg>`,
          xMm: 0,
          yMm: 0,
          widthMm: 20,
          heightMm: 20,
          backingBorder: true,
          backingMm: 1,
        },
      ],
    });

    const backingPath = analysis.fixedSvgBackingPaths[0]?.path || "";
    expect(countPathCommands(backingPath, "M")).toBe(1);
  });

  test("traces fixed SVG backing across smooth curves without clipping at layout edges", () => {
    const analysis = analyzeLayout({
      text: "",
      widthMm: 20,
      heightMm: 20,
      backingMm: 3,
      letters: [],
      fixedSvgs: [
        {
          id: "smooth-edge",
          name: "Smooth Edge",
          svgText: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M1 10 C4 0 8 0 10 10 S16 20 19 10 Q19 4 12 2 T1 10 Z"/></svg>`,
          xMm: 0,
          yMm: 0,
          widthMm: 20,
          heightMm: 20,
          backingBorder: true,
          backingMm: 3,
        },
      ],
    });

    const backingPath = analysis.fixedSvgBackingPaths[0]?.path || "";
    const bounds = pathBounds(backingPath);

    expect(backingPath).toContain("Q");
    expect(bounds.left).toBeLessThan(0);
    expect(bounds.top).toBeLessThan(0);
    expect(bounds.right).toBeGreaterThan(20);
    expect(bounds.bottom).toBeGreaterThan(20);
  });

  test("exports backing borders for fixed SVG artwork when enabled", () => {
    const svg = exportSvg({
      text: "Fixed Border",
      widthMm: 40,
      heightMm: 20,
      fixedSvgs: [
        {
          id: "badge-star",
          name: "Badge Star",
          svgText: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path id="star-path" d="M10 0 L12 8 L20 8 L13 12 L16 20 L10 15 L4 20 L7 12 L0 8 L8 8 Z"/></svg>`,
          xMm: 8,
          yMm: 4,
          widthMm: 12,
          heightMm: 12,
          backingBorder: true,
          backingMm: 3,
        },
      ],
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M20 0 L30 0 L30 10 Z",
        connectedComponentCount: 1,
      },
    });

    expect(svg).toContain('id="order-1-copy-1-fixed-svg-badge-star"');
    expect(svg).toContain('id="order-1-copy-1-mirror-fixed-svg-badge-star-backing-border"');
    expect(svg).not.toContain('d="M8.000 1.000 H20.000 Q23.000 1.000 23.000 4.000 V16.000 Q23.000 19.000 20.000 19.000 H8.000 Q5.000 19.000 5.000 16.000 V4.000 Q5.000 1.000 8.000 1.000 Z"');
    expect(svg).toMatch(/fixed-svg-badge-star-backing-border" d="[^"]*Q/);
    expect(svg).toContain('transform="translate(200.467 15.781) scale(-1 1)"');
  });

  test("sanitizes fixed SVG vector markup before export", () => {
    const svg = exportSvg({
      text: "Safe",
      widthMm: 40,
      heightMm: 20,
      fixedSvgs: [
        {
          id: "unsafe-art",
          name: "Unsafe Art",
          svgText: `
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10" onload="alert(1)">
              <style>path { fill: url(javascript:alert(1)); }</style>
              <g onclick="alert(2)" style="fill: url(https://evil.example/pattern.svg); stroke: blue">
                <script>alert(3)</script>
                <foreignObject><div>html</div></foreignObject>
                <image href="https://evil.example/pixel.png" />
                <path id="safe-path" d="M0 0 H20 V10 Z" fill="blue" stroke="green" onmouseover="alert(4)" />
              </g>
            </svg>`,
          xMm: 1,
          yMm: 2,
          widthMm: 20,
          heightMm: 10,
        },
      ],
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M20 0 L30 0 L30 10 Z",
        connectedComponentCount: 1,
      },
    });

    expect(svg).toContain('id="safe-path"');
    expect(svg).not.toMatch(/script/i);
    expect(svg).not.toMatch(/foreignObject/i);
    expect(svg).not.toMatch(/<style/i);
    expect(svg).not.toMatch(/<image/i);
    expect(svg).not.toMatch(/\son[a-z]+=/i);
    expect(svg).not.toMatch(/javascript:/i);
    expect(svg).not.toMatch(/url\(/i);
    expect(svg).not.toContain('fill="blue"');
    expect(svg).not.toContain('stroke="green"');
    expect(svg).not.toContain('style=');
    expect(svg).toContain('fill="rgb(255, 0, 0)" stroke="none"');
  });

  test("skips fixed SVG public URLs that are not allowed for server-side fetch", () => {
    const svg = exportSvg({
      text: "Urls",
      widthMm: 40,
      heightMm: 20,
      fixedSvgs: [
        {
          id: "plain-http",
          name: "Plain HTTP",
          publicUrl: "http://127.0.0.1:9/internal.svg",
          xMm: 1,
          yMm: 2,
          widthMm: 20,
          heightMm: 10,
        },
        {
          id: "internal-https",
          name: "Internal HTTPS",
          publicUrl: "https://127.0.0.1/internal.svg",
          xMm: 1,
          yMm: 2,
          widthMm: 20,
          heightMm: 10,
        },
      ],
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M20 0 L30 0 L30 10 Z",
        connectedComponentCount: 1,
      },
    });

    expect(svg).not.toContain("fixed-svg-plain-http");
    expect(svg).not.toContain("fixed-svg-internal-https");
  });

  test("rejects fixed SVG redirects before following them", () => {
    const stdout = runPythonSnippet(`
import urllib.error
import urllib.request
from email.message import Message
from tools.export_svg import FixedSvgNoRedirectHandler

request = urllib.request.Request("https://allowed.example/redirect.svg")
headers = Message()
headers["Location"] = "http://169.254.169.254/latest/meta-data"
try:
    FixedSvgNoRedirectHandler().http_error_302(
        request,
        None,
        302,
        "Found",
        headers,
    )
except urllib.error.HTTPError as error:
    print(f"{error.code} {error.headers.get('Location')}")
else:
    raise SystemExit("redirect was followed")
`);

    expect(stdout.trim()).toBe("302 http://169.254.169.254/latest/meta-data");
  });

  test("preserves rectangular fixed SVG aspect ratio with uniform export scaling", () => {
    const svg = exportSvg({
      text: "Rect",
      widthMm: 40,
      heightMm: 20,
      fixedSvgs: [
        {
          id: "wide-art",
          name: "Wide Art",
          svgText: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 40 20\"><rect id=\"wide-rect\" width=\"40\" height=\"20\" /></svg>",
          xMm: 4,
          yMm: 5,
          widthMm: 24,
          heightMm: 24,
        },
      ],
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M20 0 L30 0 L30 10 Z",
        connectedComponentCount: 1,
      },
    });

    expect(svg).toContain('id="order-1-copy-1-fixed-svg-wide-art"');
    expect(svg).toContain('transform="translate(4.000 5.000) scale(0.600000 0.600000)"');
    expect(svg).toContain('id="wide-rect"');
  });

  test("stacks batch exports on a 2.03 inch start-to-start pitch", () => {
    const svg = exportSvg({
      layouts: [
        {
          text: "First",
          widthMm: 40,
          heightMm: 20,
          analysis: {
            exportFacePath: "M0 0 L10 0 L10 10 Z",
            backingPath: "M20 0 L30 0 L30 10 Z",
            connectedComponentCount: 1,
          },
          colorName: "Sage Green",
          quantity: "2",
        },
        {
          text: "Second",
          widthMm: 40,
          heightMm: 20,
          analysis: {
            exportFacePath: "M0 0 L10 0 L10 10 Z",
            backingPath: "M20 0 L30 0 L30 10 Z",
            connectedComponentCount: 1,
          },
          colorName: "Red",
          quantity: "1",
        },
      ],
    });

    expect(svg).toContain('height="154.686mm"');
    expect(svg).toContain('width="257.810mm"');
    expect(svg).toContain('id="order-1-copy-1-mirror-name-group" transform="translate(97.343 15.781) scale(-1 1)"');
    expect(svg).toContain('id="order-1-copy-1-name-group" transform="translate(108.905 15.781)"');
    expect(svg).toContain('id="order-1-copy-2-mirror-name-group" transform="translate(97.343 67.343) scale(-1 1)"');
    expect(svg).toContain('id="order-1-copy-2-name-group" transform="translate(108.905 67.343)"');
    expect(svg).toContain('id="order-2-copy-1-mirror-name-group" transform="translate(97.343 118.905) scale(-1 1)"');
    expect(svg).toContain('id="order-2-copy-1-name-group" transform="translate(108.905 118.905)"');
    expect(svg).toContain('id="order-2-copy-1-mirror-backing-border" d="M20 0 L30 0 L30 10 Z" transform="translate(200.467 118.905) scale(-1 1)"');
    expect(svg).toContain(">Sage Green</text>");
    expect(svg).toContain(">Red</text>");
  });

  test("centers batch export items in fixed-width text backing and color columns", () => {
    const svg = exportSvg({
      layouts: [
        {
          text: "First",
          widthMm: 40,
          heightMm: 20,
          analysis: {
            exportFacePath: "M0 0 L10 0 L10 10 Z",
            backingPath: "M20 0 L30 0 L30 10 Z",
            connectedComponentCount: 1,
          },
          colorName: "Sage Green",
        },
        {
          text: "Second",
          widthMm: 30,
          heightMm: 20,
          analysis: {
            exportFacePath: "M0 0 L10 0 L10 10 Z",
            backingPath: "M20 0 L30 0 L30 10 Z",
            connectedComponentCount: 1,
          },
          colorName: "Red",
        },
      ],
    });

    expect(svg).toContain('width="257.810mm"');
    expect(svg).toContain('height="103.124mm"');
    expect(svg).toContain('id="order-1-copy-1-mirror-name-group" transform="translate(97.343 15.781) scale(-1 1)"');
    expect(svg).toContain('id="order-1-copy-1-name-group" transform="translate(108.905 15.781)"');
    expect(svg).toContain('id="order-1-copy-1-mirror-backing-border" d="M20 0 L30 0 L30 10 Z" transform="translate(200.467 15.781) scale(-1 1)"');
    expect(svg).toContain('id="order-2-copy-1-mirror-name-group" transform="translate(92.343 67.343) scale(-1 1)"');
    expect(svg).toContain('id="order-2-copy-1-name-group" transform="translate(113.905 67.343)"');
    expect(svg).toContain('id="order-2-copy-1-mirror-backing-border" d="M20 0 L30 0 L30 10 Z" transform="translate(195.467 67.343) scale(-1 1)"');
    expect(svg).toContain('id="order-1-copy-1-color-label" x="232.029" y="25.781"');
    expect(svg).toContain('id="order-2-copy-1-color-label" x="232.029" y="77.343"');
    expect(svg).toContain('font-size="9.000"');
    expect(svg).toContain('text-anchor="middle"');
    expect(svg).toContain('dominant-baseline="middle"');
  });

  test("adds only Keychain to each matching instance alongside existing notes", () => {
    const layout = {
      text: "Ada", widthMm: 40, heightMm: 20, isKeychain: true,
      colorName: "White", weldExportedDesign: false, quantity: 2,
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M0 0 L12 0 L12 12 Z",
        connectedComponentCount: 1,
      },
    };
    for (const payload of [layout, { layouts: [layout, { ...layout, isKeychain: false, quantity: 1 }] }]) {
      const svg = exportSvg(payload);
      expect(svg.match(/>Keychain<\/text>/g)).toHaveLength(2);
      expect(svg).toContain('>Text Color: Black</text>');
      expect(svg).toContain('>NOT WELDED</text>');
    }
    for (const isKeychain of [undefined, false, "true"]) {
      expect(exportSvg({ ...layout, isKeychain })).not.toContain('>Keychain</text>');
    }
  });

  test("adds ADHESIVE only when the backing color is patterned", () => {
    const layout = {
      text: "Ada", widthMm: 40, heightMm: 20, colorName: "Black",
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M0 0 L12 0 L12 12 Z",
        connectedComponentCount: 1,
      },
    };
    const notesFor = (textColorName, colorName = layout.colorName) => {
      const match = exportSvg({ ...layout, textColorName, colorName }).match(/<g id="order-1-copy-1-important-notes">([\s\S]*?)<\/g>/);
      return match ? Array.from(match[1].matchAll(/>([^<]*)<\/text>/g), (line) => line[1]) : [];
    };
    expect(notesFor("Pattern: Leopard")).toEqual(["Text Color: Pattern: Leopard"]);
    expect(notesFor("pattern - plaid")).toEqual(["Text Color: pattern - plaid"]);
    expect(notesFor("Gold")).toEqual(["Text Color: Gold"]);
    expect(notesFor("Leopard Pattern")).toEqual(["Text Color: Leopard Pattern"]);
    // Order 4283668802: Etsy "Pattern" variation stored on the backing color.
    expect(notesFor("Light Pink", "Pattern: Rose Garden")).toEqual(["Text Color: Light Pink", "ADHESIVE"]);
    expect(notesFor("", "Pattern: Rose Garden")).toEqual(["ADHESIVE"]);
    expect(notesFor("Light Pink", "Rose Pattern")).toEqual(["Text Color: Light Pink"]);
  });

  test("appends escaped multiline custom notes after generated notes for each exported instance", () => {
    const layout = {
      text: "Ada", widthMm: 40, heightMm: 20, quantity: 2,
      colorName: "White", isKeychain: true, weldExportedDesign: false,
      customNotes: ' Handle <carefully> & check\r\nSecond line ',
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M0 0 L12 0 L12 12 Z",
        connectedComponentCount: 1,
        unsupportedCharacters: [{ character: "?", fontName: "Candlepin", lineNumber: 1 }],
      },
    };
    for (const payload of [layout, { layouts: [layout, { ...layout, quantity: 1, customNotes: "Other design" }] }]) {
      const svg = exportSvg(payload);
      for (const copy of [1, 2]) {
        const group = svg.match(new RegExp(`<g id="order-1-copy-${copy}-important-notes">([\\s\\S]*?)</g>`))[1];
        const lines = Array.from(group.matchAll(/<text[^>]*x="([^"]+)" y="([^"]+)"[^>]*>([^<]*)<\/text>/g));
        expect(lines.map((line) => line[3])).toEqual([
          "Keychain", "Text Color: Black", "NOT WELDED", "CHECK FONT: Candlepin missing ? (Line 1)",
          "Handle &lt;carefully&gt; &amp; check", "Second line",
        ]);
        expect(new Set(lines.map((line) => line[1]))).toEqual(new Set(["25.781"]));
        for (let index = 1; index < lines.length; index += 1) {
          expect(Number(lines[index][2]) - Number(lines[index - 1][2])).toBeCloseTo(8.4);
        }
      }
      expect(svg).not.toContain("<tspan");
      if (payload.layouts) expect(svg).toContain(">Other design</text>");
    }
  });

  test("ignores blank custom notes and renders custom-only notes without generated notes", () => {
    const layout = { text: "Ada", widthMm: 40, heightMm: 20,
      analysis: { exportFacePath: "M0 0 H10 V10 Z", backingPath: "M0 0 H12 V12 Z" } };
    const unchanged = exportSvg(layout);
    for (const customNotes of [undefined, null, "", " \r\n\t ", 123]) {
      expect(exportSvg({ ...layout, customNotes })).toBe(unchanged);
    }
    const svg = exportSvg({ ...layout, customNotes: "Pack separately\nInspect edge" });
    expect(svg).toContain('important-note-1" x="25.781" y="21.581"');
    expect(svg).toContain(">Pack separately</text>");
    expect(svg).toContain('important-note-2" x="25.781" y="29.981"');
    expect(svg).toContain(">Inspect edge</text>");
  });

  test("retains custom notes when export calculates geometry instead of using cached paths", () => {
    const svg = exportSvg({
      text: "A", widthMm: 40, heightMm: 40, backingMm: 3.1,
      customNotes: "Inspect fresh geometry",
      letters: [{ character: "A", lineIndex: 0, fontId: "somekind",
        fontPath: "public/fonts/Somekind.ttf", fontSizeMm: 20,
        x: 5, y: 25, horizontalScale: 1, verticalScale: 1 }],
    });
    expect(svg).toContain(">Inspect fresh geometry</text>");
  });

  test("adds text-color and not-welded notes in the leading batch export column", () => {
    const svg = exportSvg({
      layouts: [
        {
          text: "Both notes",
          widthMm: 40,
          heightMm: 20,
          weldExportedDesign: false,
          colorName: "Bright WHITE Marble",
          analysis: {
            exportFacePath: "M0 0 L10 0 L10 10 Z",
            backingPath: "M20 0 L30 0 L30 10 Z",
            connectedComponentCount: 1,
          },
        },
        {
          text: "No notes",
          widthMm: 40,
          heightMm: 20,
          weldExportedDesign: true,
          colorName: "Black",
          analysis: {
            exportFacePath: "M0 0 L10 0 L10 10 Z",
            backingPath: "M20 0 L30 0 L30 10 Z",
            connectedComponentCount: 1,
          },
        },
      ],
    });

    expect(svg).toContain('id="order-1-copy-1-important-notes"');
    expect(svg).toContain('id="order-1-copy-1-important-note-1" x="25.781" y="21.581"');
    expect(svg).toContain('>Text Color: Black</text>');
    expect(svg).toContain('id="order-1-copy-1-important-note-2" x="25.781" y="29.981"');
    expect(svg).toContain('>NOT WELDED</text>');
    expect(svg).not.toContain('id="order-2-copy-1-important-notes"');
  });

  test("notes any text color other than White, preferring the listing text color", () => {
    const layout = {
      text: "Ada", widthMm: 40, heightMm: 20,
      analysis: { exportFacePath: "M0 0 H10 V10 Z", backingPath: "M0 0 H12 V12 Z" },
    };
    const notesFor = (fields) => {
      const group = exportSvg({ ...layout, ...fields }).match(/<g id="order-1-copy-1-important-notes">([\s\S]*?)<\/g>/);
      return group ? Array.from(group[1].matchAll(/>([^<]*)<\/text>/g), (match) => match[1]) : [];
    };

    expect(notesFor({ colorName: "Teal", textColorName: "Gold" })).toEqual(["Text Color: Gold"]);
    expect(notesFor({ colorName: "White Marble", textColorName: "Pink" })).toEqual(["Text Color: Pink"]);
    expect(notesFor({ colorName: "White Marble", textColorName: "white" })).toEqual([]);
    expect(notesFor({ colorName: "Pearl White" })).toEqual(["Text Color: Black"]);
    expect(notesFor({ colorName: "Teal" })).toEqual([]);
    expect(notesFor({ colorName: "Whitewater" })).toEqual([]);
  });

  test("places not-welded and font warnings on separate absolute SVG text lines", () => {
    const svg = exportSvg({
      text: "Nañez",
      widthMm: 40,
      heightMm: 20,
      backingMm: 3.1,
      weldExportedDesign: false,
      letters: [],
      analysis: {
        exportFacePath: "M0 0 L10 0 L10 10 Z",
        backingPath: "M0 0 L12 0 L12 12 Z",
        connectedComponentCount: 1,
        unsupportedCharacters: [{
          character: "ñ",
          fontId: "candlepin",
          fontName: "Candlepin",
          lineNumber: 1,
          reason: "uses-base-glyph",
        }],
      },
    });

    expect(svg).toContain('id="order-1-copy-1-important-note-1" x="25.781" y="21.581"');
    expect(svg).toContain('id="order-1-copy-1-important-note-2" x="25.781" y="29.981"');
    expect(svg).toContain('>NOT WELDED</text>');
    expect(svg).toContain('>CHECK FONT: Candlepin missing &#241; (Line 1)</text>');
    expect(svg).not.toContain("<tspan");
  });
});

describe("export_svg colored name rows", () => {
  const layout = (overrides) => ({
    text: "Sam", widthMm: 30, heightMm: 20, backingMm: 3, colorName: "Black x2", textColorName: "Teal",
    isKeychain: true, weldExportedDesign: false, customNotes: "Rush",
    analysis: { exportFacePath: "M5 5 H25 V15 H5 Z", backingPath: "M2 2 H28 V18 H2 Z", connectedComponentCount: 1 },
    ...overrides,
  });
  const names = { ...layout(), exportPart: "name", colorName: "Teal" };

  test("leaves the name columns empty on the border row and puts the name in the border column", () => {
    const svg = exportSvg({ layouts: [layout({ exportPart: "border" }), names] });
    const border = svg.match(/id="order-1-copy-1-mirror-backing-border"[^>]*transform="translate\(([\d.]+)/)[1];
    const name = svg.match(/id="order-2-copy-1-mirror-name-group" transform="translate\(([\d.]+) [\d.]+\) scale\(-1 1\)/)[1];

    expect(name).toBe(border);
    expect(svg).not.toMatch(/id="order-1-copy-1-(mirror-)?name-group"/);
    expect(svg).not.toMatch(/id="order-2-copy-1-(name-group|mirror-backing-group|backing-group)"/);
  });

  test("keeps only the notes about cutting the name on the name row", () => {
    const analysis = {
      ...names.analysis, unsupportedCharacters: [{ character: "Q", fontName: "Somekind", lineNumber: 1 }],
    };
    const svg = exportSvg({ layouts: [layout({ exportPart: "border", analysis }), { ...names, analysis }] });
    const notes = (order) => Array.from(
      svg.matchAll(new RegExp(`id="order-${order}-copy-1-important-note-\\d+"[^>]*>([^<]*)<`, "g")), (match) => match[1],
    );

    expect(notes(1)).toEqual(["Keychain", "Rush"]);
    expect(notes(2)).toEqual(["NOT WELDED", "CHECK FONT: Somekind missing Q (Line 1)"]);
  });

  test("puts ADHESIVE on the name row only when the border is patterned", () => {
    const cases = [
      { border: "Pattern: Blue Dots", name: "Orange", adhesive: 1 },
      { border: "Pattern: Blue Dots", name: "Pattern: Leopard", adhesive: 1 },
      { border: "Red", name: "Pattern: Leopard", adhesive: 0 },
      { border: "", name: "Pattern: Leopard", adhesive: 0 },
    ];
    for (const { border, name, adhesive } of cases) {
      const shared = { textColorName: name, weldExportedDesign: true, isKeychain: false, customNotes: "" };
      const svg = exportSvg({ layouts: [
        layout({ ...shared, exportPart: "border", colorName: border }),
        layout({ ...shared, exportPart: "name", colorName: name, backingColorName: border }),
      ] });

      expect(svg).not.toContain('id="order-1-copy-1-important-notes"');
      expect(svg.match(/id="order-2-copy-1-important-note-\d+"[^>]*>ADHESIVE</g) || []).toHaveLength(adhesive);
      expect(svg).not.toContain("Text Color:");
    }
  });

  test("does not flip a name cut from patterned acrylic", () => {
    const svg = exportSvg({ layouts: [{ ...names, colorName: "Pattern: Leopard", textColorName: "Pattern: Leopard" }] });

    expect(svg).toContain('id="order-1-copy-1-name-group"');
    expect(svg).not.toContain("scale(-1 1)");
  });

  test("keeps whole designs unchanged", () => {
    const svg = exportSvg({ layouts: [layout()] });

    for (const id of ["mirror-name-group", "name-group", "mirror-backing-group"]) {
      expect(svg).toContain(`id="order-1-copy-1-${id}"`);
    }
  });
});
