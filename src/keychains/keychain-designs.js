// 3D printed keychain designs, ported from the reference keychain generator
// (C:\Users\Mark\code\keychain-generator\make_keychain.py). Each design builds a
// single solid: a 3 mm body (z = -3 .. 0) with the name raised 2 mm on top.
//
// Geometry runs on OpenCascade's WebAssembly build (replicad) for solids and
// on GEOS for 2D fit checks, so the same code runs in the browser and in Node.
// Units are millimetres throughout.

import {
  KeychainFont,
  MissingCharacterError,
  bezierPoint,
  contourBounds,
  mapContours,
  rotateContours,
  sampleByLength,
} from "./font-layout.js";
import { createGeosScope } from "./geos-shapes.js";

export { MissingCharacterError };

const PX_TO_MM = 25.4 / 96; // SVG px imported at 96 dpi, as in text-to-svg
const SHRINK_STEP = 0.99; // font size is multiplied by this until the name fits

// ------------------------------------------------------------- name keychain
// Measured from the Nicole.step example.
const NAME = {
  fontPoints: 57,
  ptToMm: (25.4 / 72) * 1.0494,
  maxNameWidth: 100, // mm, ink width of the name; wider names are squeezed
  textHeight: 2.0,
  backingThick: 3.0,
  backingOffset: 2.8, // border around the letters
  gapFillR: 10.0, // radius of the curves that fill deep dips
  gapMinArea: 4.0, // smaller dips (normal letter notches) stay as-is
  holeR: 2.6, // keyring hole radius
  ringR: 4.4, // outer radius of the loop around the hole
  ringGapX: 4.65, // hole centre is this far left of the name's left edge
  ringY: 8.85, // hole centre height above the text baseline
};

// ------------------------------------------------------------- template designs
const NURSE_RN_PX_TO_MM = PX_TO_MM * 0.806; // Raeanne's SVG was scaled to 80.6%
const NURSE_MA_PX_TO_MM = PX_TO_MM * 1.3055; // Mari's SVG was scaled to 130.55%
// LVN: measured from the sample name (JARED) on the LVN model, which is
// 14.468 mm Somekind; 47 px is the RN size, so this scale gives 14.468 mm.
const NURSE_LVN_PX_TO_MM = PX_TO_MM * 1.16344;
// Nurse stethoscope badge reel: its sample "RN" is Barn House at 26.851 mm
// (ink 16.57 mm tall, 20.86 mm wide), centred at x 26.25 on baseline 18.185.
const BADGE_REEL_STETHOSCOPE_PX_TO_MM = 26.851 / 100;
// DR: its sample is "Sinclair-Parris" on two lines of 8.206 mm Somekind, 6.1 mm
// apart, centred across the stem of the D at x = 7.70.
const DR_TWO_LINE_MM = 8.2063;
const DR_LINE_PITCH = 6.1 / DR_TWO_LINE_MM; // baseline to baseline, per mm of font size
const DR_ONE_LINE_MM = 14.468; // one-line names start at the LVN name size

/**
 * Every design, in the order the design menu lists them (keychains, gift
 * tags, badge reels). `font` and `template` are asset names the caller's loader
 * resolves (see KEYCHAIN_ASSETS).
 */
export const KEYCHAIN_DESIGNS = {
  name: {
    key: "name",
    label: "Keychain - Name",
    filePrefix: "",
    font: "RetroGroovy.ttf",
  },
  nurse_rn: {
    key: "nurse_rn",
    label: "Keychain - Nurse (RN)",
    filePrefix: "nurse_rn",
    font: "Somekind.ttf",
    template: "nurse_rn_blank.step",
    fontPx: 47,
    pxToMm: NURSE_RN_PX_TO_MM,
    rotation: 90, // reads bottom to top up the stem of the R
    textHeight: 2.0,
    centerX: 1.81,
    baseline: (font, size) => 11.3 - font.inkHeight("Ac", size) / 2,
    region: openingsRegion(1.0, 2.0),
  },
  nurse_lvn: {
    key: "nurse_lvn",
    label: "Keychain - Nurse (LVN)",
    filePrefix: "nurse_lvn",
    font: "Somekind.ttf",
    // LVN.step from Fusion, turned face-up and with its sample name (JARED)
    // cut off, so the plate top is z = 0 like the other templates.
    template: "nurse_lvn_blank.step",
    fontPx: 47,
    pxToMm: NURSE_LVN_PX_TO_MM,
    rotation: 90, // reads bottom to top up the stem of the L
    textHeight: 2.0,
    centerX: 21.14, // JARED's centre along the stem (y 2.354..39.927)
    baseline: (font, size) => -7.498 - font.inkHeight("Ac", size) / 2, // JARED spans x 2.875..12.236
    region: openingsRegion(1.0, 2.0),
  },
  nurse_ma: {
    key: "nurse_ma",
    label: "Keychain - Nurse (MA)",
    filePrefix: "nurse_ma",
    font: "Somekind.ttf",
    template: "nurse_ma_blank.step",
    fontPx: 36,
    pxToMm: NURSE_MA_PX_TO_MM,
    rotation: 85,
    textHeight: 2.0,
    centerX: 20.85,
    baseline: (font, size) => -7.155 - font.inkHeight("Ac", size) / 2,
    region: openingsRegion(1.0, 2.0),
  },
  dr: {
    key: "dr",
    label: "Keychain - DR",
    filePrefix: "dr",
    font: "Somekind.ttf",
    // DR.step from Fusion, turned face-up (it was modelled standing on its
    // edge) with its sample name cut off. The stethoscope stays raised.
    template: "dr_blank.step",
    fontPx: DR_ONE_LINE_MM,
    pxToMm: 1,
    rotation: 90, // reads bottom to top up the stem of the D
    textHeight: 2.0,
    centerX: 21.536, // the sample's centre along the stem
    baseline: (font, size) => -7.70 - font.inkHeight("Ac", size) / 2,
    // A name with a space or hyphen goes on two lines when that prints larger.
    twoLines: { fontMm: DR_TWO_LINE_MM, pitch: DR_LINE_PITCH },
    region: (top, g) => openingsRegion(0.9, 0.8)(top, g)
      .difference(g.point(-0.607, 42.879).buffer(4.0 + 2.0, 32)), // clear of the keyring hole
  },
  pt: {
    key: "pt",
    label: "Keychain - PT",
    filePrefix: "pt",
    font: "Somekind.ttf",
    template: "pt_blank.step",
    fontPx: 39,
    rotation: 90,
    textHeight: 2.0,
    centerX: 2.13,
    baseline: (font, size) => 9.73 - font.inkHeight("Ac", size) / 2,
    region: openingsRegion(1.0, 2.0),
  },
  tree: {
    key: "tree",
    label: "Gift Tag - Christmas tree",
    filePrefix: "christmas_tree",
    font: "BarnHouseRegular.ttf",
    template: "christmas_tree_blank.step",
    fontPx: 90,
    textHeight: 2.0,
    centerX: 0.12,
    baseline: (font, size) => 3.35 - font.inkHeight("Ac", size) / 2,
    region: (top, g) => {
      const outline = g.polygon(top.outer).buffer(0).buffer(-1.5);
      const right = outline.intersection(g.box(-32.0, -1e3, 1e3, 1e3)); // clear of the trunk
      const hole = g.point(34.23, 1.16).buffer(2.5 + 2.0, 32);
      return right.difference(hole);
    },
  },
  ghost_bow: {
    key: "ghost_bow",
    label: "Gift Tag - Ghost with bow",
    filePrefix: "ghost_bow",
    font: "BarnHouseRegular.ttf",
    template: "ghost_bow_blank.step",
    fontPx: 100,
    textHeight: 2.0,
    centerX: 42.2,
    baseline: () => 19.8, // a shrunk name keeps its baseline
    region: openingsRegion(1.5, 2.0),
  },
  ghost_no_bow: {
    key: "ghost_no_bow",
    label: "Gift Tag - Ghost without bow",
    filePrefix: "ghost_no_bow",
    font: "BarnHouseRegular.ttf",
    template: "ghost_no_bow_blank.step",
    fontPx: 100,
    textHeight: 2.0,
    centerX: 42.2,
    baseline: () => 19.8,
    region: openingsRegion(1.5, 2.0),
  },
  bat: {
    key: "bat",
    label: "Gift Tag - Bat",
    filePrefix: "bat",
    font: "BarnHouseRegular.ttf",
    template: "bat_blank.step",
    fontPx: 100,
    textHeight: 2.0,
    centerX: 51.06,
    baseline: (font, size) => 33.43 - font.inkHeight("Ac", size) / 2,
    region: openingsRegion(1.5, 2.0),
  },
  badge_reel_nurse_stethoscope: {
    key: "badge_reel_nurse_stethoscope",
    label: "Badge Reel - Nurse Stethoscope",
    filePrefix: "badge_reel_nurse_stethoscope",
    font: "BarnHouseRegular.ttf",
    // Nurse Badge Reel - RN.step from Fusion, turned face-up (it was modelled
    // standing on its edge) with its sample "RN" cut off.
    template: "badge_reel_nurse_stethoscope_blank.step",
    fontPx: 100,
    pxToMm: BADGE_REEL_STETHOSCOPE_PX_TO_MM,
    textHeight: 2.0,
    centerX: 26.25,
    // A shrunk name stays centred on the sample's height.
    baseline: (font, size) => 27.039 - font.inkHeight("Ac", size) / 2,
    region: heartRegion(1.0, 1.0, [26.25, 26.4]),
  },
};

export const KEYCHAIN_DESIGN_KEYS = Object.keys(KEYCHAIN_DESIGNS);

/** Every asset file the designs use, by kind. */
export const KEYCHAIN_ASSETS = {
  fonts: [...new Set(Object.values(KEYCHAIN_DESIGNS).map((d) => d.font))],
  templates: Object.values(KEYCHAIN_DESIGNS).map((d) => d.template).filter(Boolean),
};

/**
 * The ways a name may be laid out on a template design: on one line, and for a
 * `twoLines` design also split at each space (dropped) or hyphen (kept).
 */
export function nameLayouts(design, name) {
  const layouts = [{ lines: [name], full: design.fontPx * (design.pxToMm ?? PX_TO_MM), pitch: 0 }];
  if (!design.twoLines) return layouts;
  for (const { index } of name.matchAll(/[\s-]/g)) {
    const lines = [name.slice(0, index + 1).trim(), name.slice(index + 1).trim()];
    if (lines.every((line) => /[^\s-]/.test(line))) {
      layouts.push({ lines, full: design.twoLines.fontMm, pitch: design.twoLines.pitch });
    }
  }
  return layouts;
}

/** Area where letters may go: inset from the edge, clear of every opening. */
function openingsRegion(edgeMargin, holeMargin) {
  return (top, g) => {
    let region = g.polygon(top.outer).buffer(0).buffer(-edgeMargin);
    for (const inner of top.inners) {
      region = region.difference(g.polygon(inner).buffer(0).buffer(holeMargin, 32));
    }
    return region;
  };
}

/**
 * The badge reel's heart: the plate inside the stethoscope tubing. The tubing
 * leaves a gap at the top right (between the ear piece and the chest piece),
 * which is closed off so the name stays inside the heart.
 */
function heartRegion(edgeMargin, tubeMargin, inside) {
  return (top, g) => {
    let region = g.polygon(top.outer).buffer(0).buffer(-edgeMargin);
    for (const inner of top.inners) {
      region = region.difference(g.polygon(inner).buffer(0).buffer(tubeMargin, 32));
    }
    region = region.difference(g.box(38.0, 27.0, 50.0, 44.0));
    const point = g.point(...inside);
    const heart = region.polygons().find((p) => p.contains(point));
    if (!heart) throw new Error("The badge reel template has no heart to put the name in.");
    return heart;
  };
}

export class KeychainFitError extends Error {
  constructor(message) {
    super(message);
    this.name = "KeychainFitError";
  }
}

/**
 * Creates a keychain builder.
 *
 * libs: { replicad, oc, geos, geosHelpers, opentype }
 *   replicad    - the replicad module, with setOC(oc) already called
 *   oc          - the initialised replicad-opencascadejs instance
 *   geos        - the initialised geos-wasm instance
 *   geosHelpers - geos-wasm/helpers ({ geojsonToGeosGeom, geosGeomToGeojson })
 *   opentype    - the opentype.js module
 * loadAsset(kind, name): Promise<ArrayBuffer>, kind "font" or "template"
 */
export function createKeychainBuilder(libs, loadAsset) {
  const { replicad, oc, opentype } = libs;
  const fonts = new Map();
  const templates = new Map();

  async function font(name) {
    if (!fonts.has(name)) {
      fonts.set(name, loadAsset("font", name).then((buf) => new KeychainFont(opentype.parse(buf))));
    }
    return fonts.get(name);
  }

  async function template(name) {
    if (!templates.has(name)) {
      templates.set(name, loadAsset("template", name).then(async (buf) => {
        const blank = await replicad.importSTEP(new Blob([buf]));
        return { blank, top: topFaceOutlines(blank) };
      }));
    }
    return templates.get(name);
  }

  // ----------------------------------------------------------- OCC helpers
  const segmentsWire = (segs) => replicad.assembleWire(segs.map((cps) => {
    const vs = cps.map(([x, y]) => [x, y, 0]);
    return vs.length === 2 ? replicad.makeLine(vs[0], vs[1]) : replicad.makeBezierCurve(vs);
  }));

  const extrude = (face, height) => replicad.basicFaceExtrusion(face, new replicad.Vector([0, 0, height]));

  /** base fused with every tool at once, as CadQuery's base.fuse(*tools). */
  function fuseAll(base, tools) {
    const args = new oc.NCollection_List_TopoDS_Shape([base.wrapped]);
    const toolList = new oc.NCollection_List_TopoDS_Shape(tools.map((t) => t.wrapped));
    const op = new oc.BRepAlgoAPI_Fuse();
    try {
      op.SetArguments(args);
      op.SetTools(toolList);
      op.Build(new oc.Message_ProgressRange());
      if (!op.IsDone()) throw new Error("Fusing the name onto the keychain failed.");
      return replicad.cast(op.Shape());
    } finally {
      op.delete();
      args.delete();
      toolList.delete();
    }
  }

  function isValid(shape) {
    const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false, false);
    try {
      return analyzer.IsValid();
    } finally {
      analyzer.delete();
    }
  }

  /** Points `step` mm apart along an OCC edge, measured by length (CadQuery positionAt). */
  function edgePoints(edge, step) {
    const adaptor = new oc.BRepAdaptor_Curve(edge.wrapped);
    try {
      const u0 = adaptor.FirstParameter();
      const u1 = adaptor.LastParameter();
      return sampleByLength((t) => {
        const p = adaptor.Value(u0 + t * (u1 - u0));
        const xy = [p.X(), p.Y()];
        p.delete();
        return xy;
      }, step);
    } finally {
      adaptor.delete();
    }
  }

  const wirePoints = (wire, step = 0.2) => wire.edges.flatMap((e) => edgePoints(e, step));

  /** Outer and inner outlines of the largest flat face at z = 0 facing up. */
  function topFaceOutlines(shape) {
    let best = null;
    let bestArea = -1;
    for (const f of shape.faces) {
      if (f.geomType !== "PLANE") continue;
      const normal = f.normalAt();
      if (Math.abs(normal.z - 1) > 1e-6 || Math.abs(f.center.z) > 1e-5) continue;
      const area = replicad.measureArea(f);
      if (area > bestArea) {
        best = f;
        bestArea = area;
      }
    }
    if (!best) throw new Error("The keychain template has no flat top face.");
    const inners = best.clone().innerWires().map((w) => wirePoints(w));
    return { outer: wirePoints(best.clone().outerWire()), inners };
  }

  // ----------------------------------------------------------- contour faces
  /** Nesting depth of each contour within its letter, and the name's ink. */
  function contourShapes(contours, g) {
    const polys = contours.map((c) => g.polygon(c.pts).buffer(0));
    const areas = polys.map((p) => p.area);
    const repr = polys.map((p) => g.pointOnSurface(p));
    const depth = contours.map((c, i) => contours.filter((q, j) =>
      j !== i && q.gi === c.gi && areas[j] > areas[i] && polys[j].contains(repr[i])).length);
    const letters = [];
    for (const gi of new Set(contours.map((c) => c.gi))) {
      const mine = contours.map((_, i) => i).filter((i) => contours[i].gi === gi);
      const solid = g.unaryUnion(mine.filter((i) => depth[i] % 2 === 0).map((i) => polys[i]));
      const holes = g.unaryUnion(mine.filter((i) => depth[i] % 2 === 1).map((i) => polys[i]));
      letters.push(solid.difference(holes));
    }
    return { polys, repr, depth, ink: g.unaryUnion(letters) };
  }

  /** Planar faces: each outer contour with the holes directly inside it. */
  function contourFaces(contours, shapes) {
    const { polys, repr, depth } = shapes;
    const faces = [];
    contours.forEach((c, i) => {
      if (depth[i] % 2) return;
      const holes = contours
        .map((q, j) => j)
        .filter((j) => contours[j].gi === c.gi && depth[j] === depth[i] + 1 && polys[i].contains(repr[j]))
        .map((j) => segmentsWire(contours[j].segs));
      faces.push(replicad.makeFace(segmentsWire(c.segs), holes));
    });
    return faces;
  }

  // ----------------------------------------------------------- template designs
  async function buildTemplateDesign(design, name) {
    const [kfont, { blank, top }] = await Promise.all([font(design.font), template(design.template)]);
    const g = scope();
    try {
      const region = design.region(top, g);
      const fits = nameLayouts(design, name).map((option) => fitName(design, kfont, option, region, g)).filter(Boolean);
      if (!fits.length) {
        throw new KeychainFitError(`"${name}" does not fit on the ${design.label} design even at 20% size.`);
      }
      // The layout with the largest letters; the earlier one (one line) on a tie.
      const { size, full, contours, shapes } = fits.reduce((best, fit) => (fit.size > best.size ? fit : best));
      const letters = contourFaces(contours, shapes).map((f) => extrude(f, design.textHeight));
      let body = fuseAll(blank, letters);
      try {
        // Merges faces split by the fuse. OCC occasionally fails here; the
        // unmerged model is still a valid solid with a few extra seams.
        body = body.simplify();
      } catch {
        // keep the unmerged body
      }
      return { body: singleSolid(body, name), fontScale: size / full };
    } finally {
      g.free();
    }
  }

  /** Largest size, in shrink steps, at which the name fits; null below 20%. */
  function fitName(design, kfont, { lines, full, pitch }, region, g) {
    for (let size = full; size >= full * 0.2; size *= SHRINK_STEP) {
      const middle = design.baseline(kfont, size);
      let glyphs = 0;
      let contours = lines.flatMap((line, i) => {
        const baseline = middle + ((lines.length - 1) / 2 - i) * pitch * size;
        // Glyph numbers carry on from line to line, so letters stay distinct.
        const placed = layout(kfont, line, size, design.centerX, baseline).map((c) => ({ ...c, gi: c.gi + glyphs }));
        glyphs += kfont.glyphRun(line).length;
        return placed;
      });
      if (design.rotation) contours = rotateContours(contours, design.rotation);
      const shapes = contourShapes(contours, g);
      if (region.contains(shapes.ink)) return { size, full, contours, shapes };
    }
    return null;
  }

  function layout(kfont, name, size, centerX, baseline) {
    const raw = kfont.contours(name, size);
    const xs = raw.flatMap((c) => c.pts.map((p) => p[0]));
    const dx = centerX - (Math.min(...xs) + Math.max(...xs)) / 2;
    return kfont.contours(name, size, dx, baseline);
  }

  function singleSolid(body, name) {
    const solids = body.solids ?? [];
    if (solids.length !== 1 || !isValid(solids[0])) {
      throw new Error(`The "${name}" keychain did not come out as one valid solid.`);
    }
    return solids[0];
  }

  // ----------------------------------------------------------- name keychain
  async function buildNameKeychain(name) {
    const kfont = await font(KEYCHAIN_DESIGNS.name.font);
    const g = scope();
    try {
      const size = NAME.fontPoints * NAME.ptToMm;
      let contours = kfont.contours(name, size);
      if (!contours.length) throw new KeychainFitError("The name has no letters to raise.");
      const [xmin, , xmax] = contourBounds(contours);
      const width = xmax - xmin;
      const sx = width > NAME.maxNameWidth ? NAME.maxNameWidth / width : 1;
      contours = mapContours(contours, ([x, y]) => [(x - xmin) * sx, y]);

      const shapes = contourShapes(contours, g);
      const faces = contourFaces(contours, shapes);
      const outerContours = contours.filter((_, i) => shapes.depth[i] % 2 === 0);
      const { poly, hole } = backingOutline(outerContours, g);
      const backing = backingSolid(poly, hole, g);
      const letters = faces.map((f) => extrude(f, NAME.textHeight));
      const body = fuseAll(backing, letters).simplify();
      return { body: singleSolid(body, name), fontScale: 1, squeeze: sx, inkWidth: width };
    } finally {
      g.free();
    }
  }

  /** Backing outline (GEOS polygon, no holes) and keyring hole centre. */
  function backingOutline(outerContours, g) {
    const letterPolys = outerContours.map((c) => g.polygon(
      c.segs.flatMap((cps) => sampleByLength((t) => bezierPoint(cps, t), 0.05)),
    ).buffer(0));
    const letters = g.unaryUnion(letterPolys);
    let back = letters.buffer(NAME.backingOffset, 32);
    back = fillGaps(back, g);

    const [xmin, , xmax] = letters.bounds;
    const cx = xmin - NAME.ringGapX;
    const cy = NAME.ringY;

    // A space too wide for fillGaps can still split the backing: bridge it.
    if (back.isMulti) back = back.union(g.box(xmin, cy - NAME.ringR, xmax, cy + NAME.ringR));

    // Tab from the loop to the backing, long enough to reach the outline
    // across the whole tab height so no corner pokes out.
    let reach = xmin;
    for (let i = 0; i < 15; i++) {
      const y = cy - NAME.ringR + (2 * NAME.ringR * i) / 14;
      const hit = back.intersection(g.line([[cx, y], [xmax + 10, y]]));
      if (!hit.isEmpty) reach = Math.max(reach, hit.bounds[0]);
    }
    const loop = g.point(cx, cy).buffer(NAME.ringR, 64);
    const tab = g.box(cx, cy - NAME.ringR, reach + 0.5, cy + NAME.ringR);
    back = g.unaryUnion([back, loop, tab]);
    if (back.isMulti) back = back.polygons().reduce((a, b) => (b.area > a.area ? b : a));
    back = back.exteriorPolygon().simplify(0.01);
    return { poly: back, hole: [cx, cy] };
  }

  /** Fill deep dips in the outline (above a period, at a space) with smooth curves. */
  function fillGaps(back, g) {
    const closed = back.buffer(NAME.gapFillR, 32).buffer(-NAME.gapFillR, 32);
    const extra = closed.difference(back);
    if (extra.isEmpty) return back;
    const big = extra.polygons().filter((p) => p.area > NAME.gapMinArea && (2 * p.area) / p.length > 1.0);
    return big.length ? g.unaryUnion([back, ...big]) : back;
  }

  function backingSolid(poly, [cx, cy], g) {
    const t = NAME.backingThick;
    const base = outlineFace(poly).translate([0, 0, -t]);
    let body = extrude(base, t);
    const hole = replicad.makeCylinder(NAME.holeR, t + 2, [cx, cy, -t - 1], [0, 0, 1]);
    body = body.cut(hole).simplify();
    const expected = (poly.area - Math.PI * NAME.holeR ** 2) * t;
    if (!isValid(body) || Math.abs(meshVolume(body) - expected) > 0.02 * expected) {
      throw new Error("The keychain backing came out malformed.");
    }
    return body;
  }

  /** Smooth spline outline face; retries finer, then falls back to a polyline. */
  function outlineFace(poly) {
    const pts = ccw(poly.exteriorPoints());
    for (const step of [0.8, 0.3]) {
      const face = replicad.makeFace(splineWire(pts, step));
      if (isValid(face)) return face;
    }
    return replicad.makeFace(replicad.assembleWire(
      pts.map((p, i) => replicad.makeLine([...p, 0], [...pts[(i + 1) % pts.length], 0])),
    ));
  }

  /**
   * Smooth spline edges through the outline, keeping the sharp notches
   * between letters (turns over 20 degrees) as real corners.
   */
  function splineWire(pts, step, cornerDeg = 20.0) {
    const n = pts.length;
    let corners = [];
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const cur = pts[i];
      const next = pts[(i + 1) % n];
      const v1 = [cur[0] - prev[0], cur[1] - prev[1]];
      const v2 = [next[0] - cur[0], next[1] - cur[1]];
      const turn = Math.abs(Math.atan2(v1[0] * v2[1] - v1[1] * v2[0], v1[0] * v2[0] + v1[1] * v2[1])) * 180 / Math.PI;
      if (turn > cornerDeg) corners.push(i);
    }
    if (corners.length < 2) corners = [0, Math.floor(n / 2)];
    const edges = [];
    const ends = [...corners.slice(1), corners[0] + n];
    corners.forEach((a, k) => {
      const seg = [];
      for (let i = a; i <= ends[k]; i++) seg.push(pts[i % n]);
      const p = resample(seg, step);
      if (p.length < 4) {
        for (let i = 0; i + 1 < p.length; i++) edges.push(replicad.makeLine([...p[i], 0], [...p[i + 1], 0]));
      } else {
        edges.push(interpolatedEdge(p));
      }
    });
    return replicad.assembleWire(edges);
  }

  /** CadQuery's Edge.makeSpline: GeomAPI_Interpolate through the points. */
  function interpolatedEdge(points) {
    const plain = new oc.NCollection_Array1_gp_Pnt(1, points.length);
    const made = [];
    points.forEach(([x, y], i) => {
      const p = new oc.gp_Pnt(x, y, 0);
      made.push(p);
      plain.SetValue(i + 1, p);
    });
    const arr = new oc.NCollection_HArray1_gp_Pnt(plain);
    plain.delete();
    const builder = new oc.GeomAPI_Interpolate(arr, false, 1e-6);
    try {
      builder.Perform();
      if (!builder.IsDone()) throw new Error("Spline interpolation failed.");
      const maker = new oc.BRepBuilderAPI_MakeEdge(builder.Curve());
      const edge = replicad.cast(maker.Edge());
      maker.delete();
      return edge;
    } finally {
      builder.delete();
      made.forEach((p) => p.delete());
    }
  }

  /** Volume from a triangle mesh (OCC's integration is unreliable on long splines). */
  function meshVolume(shape) {
    const { vertices, triangles } = shape.mesh({ tolerance: 0.02, angularTolerance: 0.2 });
    let v = 0;
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
      const [ax, ay, az] = [vertices[a], vertices[a + 1], vertices[a + 2]];
      const [bx, by, bz] = [vertices[b], vertices[b + 1], vertices[b + 2]];
      const [cx, cy, cz] = [vertices[c], vertices[c + 1], vertices[c + 2]];
      v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
    return v / 6;
  }

  function scope() {
    const g = createGeosScope(libs.geos, libs.geosHelpers);
    // representative_point, as shapely: a point guaranteed inside the polygon
    g.pointOnSurface = (shape) => {
      const ptr = libs.geos.GEOSPointOnSurface(shape.ptr);
      const gj = libs.geosHelpers.geosGeomToGeojson(ptr, libs.geos);
      libs.geos.GEOSGeom_destroy(ptr);
      return g.point(...gj.coordinates);
    };
    return g;
  }

  return {
    /**
     * Builds one keychain. Returns { body, fontScale, volume, bbox, step(), mesh() }.
     * step() makes the STEP Blob; mesh() makes triangles and edge lines for
     * the 3D viewer (see meshForViewer).
     * Throws MissingCharacterError or KeychainFitError for problems the
     * operator can fix by editing the name.
     */
    async build(designKey, name) {
      const design = KEYCHAIN_DESIGNS[designKey];
      if (!design) throw new Error(`Unknown keychain design "${designKey}".`);
      const text = String(name ?? "").trim();
      if (!text) throw new KeychainFitError("The name is blank.");
      const result = designKey === "name"
        ? await buildNameKeychain(text)
        : await buildTemplateDesign(design, text);
      const bb = result.body.boundingBox;
      return {
        ...result,
        volume: replicad.measureVolume(result.body),
        bbox: [bb.width, bb.height, bb.depth],
        step: () => result.body.blobSTEP(),
        mesh: () => meshForViewer(result.body),
        printMesh: () => meshForPrint(result.body),
      };
    },
  };
}

/** Mesh tolerances (mm, degrees) for on-screen viewing, not printing. */
export const VIEWER_MESH_OPTIONS = { tolerance: 0.05, angularTolerance: 10 };

/** Fine mesh tolerances (mm, degrees) for 3MF export to Bambu Studio. */
export const PRINT_MESH_OPTIONS = { tolerance: 0.02, angularTolerance: 5 };

/**
 * Triangles and edge lines of a solid as typed arrays, so a worker can
 * transfer them to the page without copying.
 * Returns { vertices: Float32Array, normals: Float32Array,
 *           triangles: Uint32Array, lines: Float32Array }.
 */
export function meshForViewer(body, options = VIEWER_MESH_OPTIONS) {
  const faces = body.mesh(options);
  const edges = body.meshEdges(options);
  return {
    vertices: Float32Array.from(faces.vertices),
    normals: Float32Array.from(faces.normals),
    triangles: Uint32Array.from(faces.triangles),
    lines: Float32Array.from(edges.lines),
  };
}

/**
 * High-resolution triangle mesh for 3MF slicing (vertices and triangle indices
 * only, transferable across the Web Worker boundary).
 */
export function meshForPrint(body, options = PRINT_MESH_OPTIONS) {
  const faces = body.mesh(options);
  return {
    vertices: Float32Array.from(faces.vertices),
    triangles: Uint32Array.from(faces.triangles),
  };
}

/** Counter-clockwise ring, as shapely's orient(poly, 1.0). */
function ccw(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    s += x1 * y2 - x2 * y1;
  }
  // shapely reverses the closed ring, so the first point stays first
  return s >= 0 ? pts : [pts[0], ...pts.slice(1).reverse()];
}

/** Evenly spaced points along a polyline, keeping both ends (shapely interpolate). */
function resample(seg, step) {
  const cum = [0];
  for (let i = 1; i < seg.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(seg[i][0] - seg[i - 1][0], seg[i][1] - seg[i - 1][1]));
  }
  const total = cum[cum.length - 1];
  const n = Math.max(1, roundHalfEven(total / step));
  const out = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const target = (total * i) / n;
    while (j < seg.length - 2 && cum[j + 1] < target) j++;
    const span = cum[j + 1] - cum[j];
    const f = span > 0 ? Math.min(1, (target - cum[j]) / span) : 0;
    out.push([seg[j][0] + f * (seg[j + 1][0] - seg[j][0]), seg[j][1] + f * (seg[j + 1][1] - seg[j][1])]);
  }
  return out;
}

/** Python's round(): halves go to the even neighbour. */
function roundHalfEven(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
