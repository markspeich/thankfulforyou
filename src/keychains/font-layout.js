// Text layout for 3D keychains, ported from the reference keychain generator
// (make_keychain.py, TreeFont and _GlyphPen). Lays text out the way opentype.js
// does for text-to-svg: GSUB 'liga' ligatures and pair kerning, sizes in mm.
//
// A contour is { segs, pts, gi }:
//   segs - segments as control-point lists: 2 points = line, 3 = quadratic,
//          4 = cubic Bezier, each starting at the previous segment's end
//   pts  - points along the contour (8 per curve), for 2D fit checks
//   gi   - which glyph of the text the contour belongs to

const CURVE_SAMPLES = 8;

export class KeychainFont {
  constructor(opentypeFont) {
    this.font = opentypeFont;
    this.upem = opentypeFont.unitsPerEm;
  }

  /** [[glyph, x offset in font units]], or throws for a missing character. */
  glyphRun(text) {
    for (const ch of text) {
      if (this.font.charToGlyphIndex(ch) === 0) {
        throw new MissingCharacterError(ch);
      }
    }
    const glyphs = this.font.stringToGlyphs(text);
    const run = [];
    let x = 0;
    glyphs.forEach((glyph, i) => {
      run.push([glyph, x]);
      x += glyph.advanceWidth;
      if (i + 1 < glyphs.length) x += this.font.getKerningValue(glyph, glyphs[i + 1]);
    });
    return run;
  }

  /** Height of the text's ink, in mm. */
  inkHeight(text, sizeMm) {
    const ys = [];
    for (const [glyph] of this.glyphRun(text)) {
      if (!glyph.path.commands.length) continue;
      const bb = glyph.getBoundingBox();
      ys.push(bb.y1, bb.y2);
    }
    return ((Math.max(...ys) - Math.min(...ys)) * sizeMm) / this.upem;
  }

  /** Every glyph contour of `text`, text origin at (x0, baseline). */
  contours(text, sizeMm, x0 = 0, baseline = 0) {
    const k = sizeMm / this.upem;
    const result = [];
    this.glyphRun(text).forEach(([glyph, gx], gi) => {
      // fontTools (the reference) draws TrueType glyphs shifted so the outline's
      // left edge sits at the hmtx left side bearing; some fonts (Barn House)
      // store outlines 1 unit off from it. opentype.js uses the raw outline.
      const shift = Number.isFinite(glyph.xMin) && Number.isFinite(glyph.leftSideBearing)
        ? glyph.leftSideBearing - glyph.xMin
        : 0;
      const xf = (x, y) => [x0 + (gx + shift + x) * k, baseline + y * k];
      result.push(...glyphContours(glyph.path.commands, xf, gi));
    });
    return result;
  }
}

export class MissingCharacterError extends Error {
  constructor(character) {
    super(`The font has no character "${character}".`);
    this.name = "MissingCharacterError";
    this.character = character;
  }
}

function glyphContours(commands, xf, gi) {
  const out = [];
  let cur, first, segs = null, pts;

  const segment = (cps) => {
    cps = [cur, ...cps];
    const a = cps[0];
    const b = cps[cps.length - 1];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) return;
    segs.push(cps);
    if (cps.length === 2) pts.push(cps[1]);
    else for (let s = 1; s <= CURVE_SAMPLES; s++) pts.push(bezierPoint(cps, s / CURVE_SAMPLES));
    cur = b;
  };

  const close = () => {
    if (!segs) return;
    segment([first]);
    if (segs.length && pts.length >= 4) out.push({ segs, pts: pts.slice(0, -1), gi });
    segs = null;
  };

  for (const c of commands) {
    if (c.type === "M") {
      close();
      cur = first = xf(c.x, c.y);
      segs = [];
      pts = [cur];
    } else if (c.type === "L") segment([xf(c.x, c.y)]);
    else if (c.type === "Q") segment([xf(c.x1, c.y1), xf(c.x, c.y)]);
    else if (c.type === "C") segment([xf(c.x1, c.y1), xf(c.x2, c.y2), xf(c.x, c.y)]);
    else if (c.type === "Z") close();
  }
  close();
  return out;
}

// ------------------------------------------------------------ Bezier helpers

const BINOMIAL = [[1], [1, 1], [1, 2, 1], [1, 3, 3, 1]];

export function bezierPoint(cps, t) {
  const n = cps.length - 1;
  let x = 0, y = 0;
  for (let i = 0; i <= n; i++) {
    const w = BINOMIAL[n][i] * t ** i * (1 - t) ** (n - i);
    x += w * cps[i][0];
    y += w * cps[i][1];
  }
  return [x, y];
}

/** Exact [xmin, ymin, xmax, ymax] of contours, including curve extrema. */
export function contourBounds(contours) {
  let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
  const add = ([x, y]) => {
    xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
    ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
  };
  for (const { segs } of contours) {
    for (const cps of segs) {
      add(cps[0]);
      add(cps[cps.length - 1]);
      for (const t of bezierExtremaParams(cps)) add(bezierPoint(cps, t));
    }
  }
  return [xmin, ymin, xmax, ymax];
}

function bezierExtremaParams(cps) {
  const ts = [];
  for (const axis of [0, 1]) {
    const p = cps.map((c) => c[axis]);
    if (p.length === 3) {
      const d = p[0] - 2 * p[1] + p[2];
      if (Math.abs(d) > 1e-12) ts.push((p[0] - p[1]) / d);
    } else if (p.length === 4) {
      // derivative: a t^2 + b t + c
      const a = -p[0] + 3 * p[1] - 3 * p[2] + p[3];
      const b = 2 * (p[0] - 2 * p[1] + p[2]);
      const c = p[1] - p[0];
      if (Math.abs(a) < 1e-12) {
        if (Math.abs(b) > 1e-12) ts.push(-c / b);
      } else {
        const disc = b * b - 4 * a * c;
        if (disc >= 0) {
          const r = Math.sqrt(disc);
          ts.push((-b + r) / (2 * a), (-b - r) / (2 * a));
        }
      }
    }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

/**
 * Points along a curve given by `pointAt(u)` for u in [0, 1], `step` mm apart
 * by arc length, as CadQuery's positionAt(i / n) in its default length mode:
 * n = max(4, floor(length / step)) points, starting at the curve start.
 */
export function sampleByLength(pointAt, step, resolution = 1024) {
  const us = new Float64Array(resolution + 1);
  const lens = new Float64Array(resolution + 1);
  let prev = pointAt(0);
  for (let i = 1; i <= resolution; i++) {
    const u = i / resolution;
    const p = pointAt(u);
    us[i] = u;
    lens[i] = lens[i - 1] + Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    prev = p;
  }
  const total = lens[resolution];
  const n = Math.max(4, Math.floor(total / step));
  const out = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const target = (total * i) / n;
    while (j < resolution - 1 && lens[j + 1] < target) j++;
    const span = lens[j + 1] - lens[j];
    const f = span > 0 ? (target - lens[j]) / span : 0;
    out.push(pointAt(us[j] + f * (us[j + 1] - us[j])));
  }
  return out;
}

/** Turn contours anticlockwise about the origin. */
export function rotateContours(contours, degrees) {
  const c = Math.cos((degrees * Math.PI) / 180);
  const s = Math.sin((degrees * Math.PI) / 180);
  const rot = ([x, y]) => [c * x - s * y, s * x + c * y];
  return contours.map(({ segs, pts, gi }) => ({
    segs: segs.map((seg) => seg.map(rot)),
    pts: pts.map(rot),
    gi,
  }));
}

/** Map every point of the contours through `fn`. */
export function mapContours(contours, fn) {
  return contours.map(({ segs, pts, gi }) => ({
    segs: segs.map((seg) => seg.map(fn)),
    pts: pts.map(fn),
    gi,
  }));
}
