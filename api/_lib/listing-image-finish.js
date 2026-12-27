import sharp from "sharp";

// Turns a product photo on a plain, nearly white background into a finished main photo:
// exact white, the product at 85% of the square, and one fixed soft shadow.

export const FINISHED_SIZE = 2048;
export const PRODUCT_FILL = 0.85;
/** The approved shadow, measured on a 1550 px square. Blur is the Gaussian standard deviation. */
export const SHADOW = { canvas: 1550, layers: [
  { blur: 26, x: -10, y: 24, strength: 0.30 },
  { blur: 8, x: -5, y: 9, strength: 0.34 },
] };

const WORK_SIZE = 2048;
const WHITE_STEP = 8;     // A pixel this many shades below the photo's own white is part of the product.
const PLAIN_WHITE = 220;  // The photo's own white has to be at least this bright, and as neutral as this:
const PLAIN_TINT = 24;
const GAP_RADIUS = 8;     // Breaks in a faint outline up to twice this many px are bridged.
const RIM = 14;           // Bridging leaves white this deep in the corners of a darker edge. It is background too.
const DARK_EDGE = 150;
const MOST_FADED = 0.3;   // Share of the outline that may fade slowly to white.
const MOST_CHANGED = 12;  // Average change in shades of the solid parts that a strap cleaning may cause.
const PHOTO_SHARE = 0.76; // How much of the square sent to Gemini the photo takes up.

export class ListingImageFinishError extends Error {
  constructor(reason) { super(reason); this.name = "ListingImageFinishError"; this.reason = reason; }
}

export async function finishListingImage(bytes) {
  const { data, info } = await sharp(bytes, { limitInputPixels: 50_000_000 }).rotate().flatten({ background: "#fff" }).toColourspace("srgb")
    .resize(WORK_SIZE, WORK_SIZE, { fit: "contain", background: "#fff" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  removeTint(data, borderWhite(data, width, height));
  const background = await findBackground(data, width, height);
  const product = productMask(background, width, height);
  const box = bounds(product, width, height);
  checkOutline({ product, box, width, height });
  checkNoOldShadow(product, data, width, height);

  const scale = (FINISHED_SIZE * PRODUCT_FILL) / Math.max(box.width, box.height);
  const placed = { width: Math.round(box.width * scale), height: Math.round(box.height * scale) };
  placed.left = Math.round((FINISHED_SIZE - placed.width) / 2);
  placed.top = Math.round((FINISHED_SIZE - placed.height) / 2);
  const region = { left: box.left, top: box.top, width: box.width, height: box.height };
  const color = await place(sharp(data, { raw: { width, height, channels: 3 } }), region, placed, "#fff", 3);
  const mask = await softMask(product, width, height);
  const cover = await place(sharp(mask, { raw: { width, height, channels: 1 } }), region, placed, "#000", 1);

  const light = await shadowLight(cover, FINISHED_SIZE);
  const output = Buffer.allocUnsafe(FINISHED_SIZE * FINISHED_SIZE * 3);
  for (let i = 0, p = 0; i < cover.length; i += 1, p += 3) {
    const alpha = cover[i] / 255;
    const behind = 255 * light[i] * (1 - alpha);
    output[p] = color[p] * alpha + behind + 0.5;
    output[p + 1] = color[p + 1] * alpha + behind + 0.5;
    output[p + 2] = color[p + 2] * alpha + behind + 0.5;
  }
  const finished = await sharp(output, { raw: { width: FINISHED_SIZE, height: FINISHED_SIZE, channels: 3 } })
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
  await checkWhite(finished, cover, light);
  return { bytes: finished, mimeType: "image/jpeg" };
}

/** Puts the photo on a white square with room on every side, where Gemini can complete a strap that is cut off. */
export async function framePhoto(bytes) {
  const inner = Math.round(WORK_SIZE * PHOTO_SHARE), margin = WORK_SIZE - inner, before = margin >> 1;
  const data = await sharp(bytes, { limitInputPixels: 50_000_000 }).rotate().flatten({ background: "#fff" }).toColourspace("srgb")
    .resize(inner, inner, { fit: "contain", background: "#fff" })
    .extend({ left: before, top: before, right: margin - before, bottom: margin - before, background: "#fff" })
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
  return { bytes: data, mimeType: "image/jpeg" };
}

/**
 * Takes the pale parts, such as a clear strap, from the cleaned photo, and the badge itself from the photo before
 * it, so that a cleaning never redraws the product. Both have to show the product at the same place.
 */
export async function keepProduct(before, cleaned) {
  const read = (bytes) => sharp(bytes, { limitInputPixels: 50_000_000 }).flatten({ background: "#fff" }).toColourspace("srgb")
    .resize(WORK_SIZE, WORK_SIZE, { fit: "contain", background: "#fff" }).removeAlpha().raw().toBuffer();
  const [first, second] = await Promise.all([read(before), read(cleaned)]);
  const size = WORK_SIZE * WORK_SIZE, solid = Buffer.alloc(size);
  let count = 0, change = 0;
  for (let i = 0, p = 0; i < size; i += 1, p += 3) {
    const low = Math.min(first[p], first[p + 1], first[p + 2]), high = Math.max(first[p], first[p + 1], first[p + 2]);
    // A see-through strap over wood can look quite beige.
    const beige = first[p] >= first[p + 1] && first[p + 1] >= first[p + 2];
    if (low >= 110 && high - low <= (beige ? 75 : 45)) continue;
    solid[i] = 255;
    count += 1;
    change += (Math.abs(first[p] - second[p]) + Math.abs(first[p + 1] - second[p + 1]) + Math.abs(first[p + 2] - second[p + 2])) / 3;
  }
  if (count && change / count > MOST_CHANGED) throw new ListingImageFinishError("product_changed");
  const weight = await blurred(solid, WORK_SIZE, WORK_SIZE, 1);
  for (let i = 0, p = 0; i < size; i += 1, p += 3) {
    const share = weight[i] / 255;
    for (let c = 0; c < 3; c += 1) second[p + c] = first[p + c] * share + second[p + c] * (1 - share) + 0.5;
  }
  return sharp(second, { raw: { width: WORK_SIZE, height: WORK_SIZE, channels: 3 } }).jpeg({ quality: 97, chromaSubsampling: "4:4:4" }).toBuffer();
}

/** The usual color along the edge of the photo, which has to be nearly white. */
function borderWhite(rgb, width, height) {
  const edge = [];
  for (let x = 0; x < width; x += 1) edge.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y += 1) edge.push(y * width, y * width + width - 1);
  const white = [0, 1, 2].map((c) => edge.map((i) => rgb[i * 3 + c]).sort((a, b) => a - b)[edge.length >> 1]);
  if (Math.min(...white) < PLAIN_WHITE || Math.max(...white) - Math.min(...white) > PLAIN_TINT) throw new ListingImageFinishError("background_not_plain");
  return white;
}

/** Scales the photo's own white to exact white, which also takes the tint out of clear parts. */
function removeTint(rgb, white) {
  const tables = white.map((value) => Uint8Array.from({ length: 256 }, (_, shade) => Math.min(255, Math.round((shade * 255) / value))));
  for (let i = 0; i < rgb.length; i += 1) rgb[i] = tables[i % 3][rgb[i]];
}

/** 1 where the pixel is plain background that can be reached from the edge of the photo. */
async function findBackground(rgb, width, height) {
  const size = width * height, solid = new Uint8Array(size), low = Buffer.allocUnsafe(size);
  for (let i = 0, p = 0; i < size; i += 1, p += 3) low[i] = Math.min(rgb[p], rgb[p + 1], rgb[p + 2]);
  // A light blur keeps single JPEG specks around lettering from counting as product.
  const smooth = await blurred(low, width, height, 0.8);
  for (let i = 0; i < size; i += 1) solid[i] = smooth[i] < 255 - WHITE_STEP ? 1 : 0;
  const blocked = grow(solid, width, height, GAP_RADIUS);
  const reached = new Uint8Array(size), queue = new Int32Array(size);
  let tail = 0;
  const visit = (i) => { if (!reached[i] && !blocked[i]) { reached[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { visit(x); visit(size - width + x); }
  for (let y = 0; y < height; y += 1) { visit(y * width); visit(y * width + width - 1); }
  for (let head = 0; head < tail; head += 1) {
    const i = queue[head], x = i % width;
    if (x) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < size - width) visit(i + width);
  }
  const background = grow(reached, width, height, GAP_RADIUS);
  for (let i = 0; i < size; i += 1) if (solid[i]) background[i] = 0;
  return trimRim(background, solid, low, width, height);
}

/** Takes the white that bridging left in the corners of a darker edge out of the product again. */
function trimRim(background, solid, low, width, height) {
  const size = width * height;
  const nearDark = grow(Uint8Array.from(low, (value) => (value < DARK_EDGE ? 1 : 0)), width, height, RIM);
  let front = [];
  for (let i = 0; i < size; i += 1) if (background[i]) front.push(i);
  for (let step = 0; step < RIM && front.length; step += 1) {
    const next = [];
    for (const i of front) {
      const x = i % width;
      for (const n of [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (n >= 0 && n < size && !background[n] && !solid[n] && nearDark[n]) { background[n] = 1; next.push(n); }
      }
    }
    front = next;
  }
  return background;
}

/** Everything that is not background, without specks far smaller than the product. */
function productMask(background, width, height) {
  const size = width * height, labels = new Int32Array(size), queue = new Int32Array(size), areas = [0];
  for (let start = 0; start < size; start += 1) {
    if (background[start] || labels[start]) continue;
    const label = areas.length;
    let tail = 0; labels[start] = label; queue[tail++] = start;
    for (let head = 0; head < tail; head += 1) {
      const i = queue[head], x = i % width;
      for (const next of [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next >= 0 && next < size && !background[next] && !labels[next]) { labels[next] = label; queue[tail++] = next; }
      }
    }
    areas.push(tail);
  }
  const smallest = areas.reduce((a, b) => Math.max(a, b), 0) * 0.02;
  return Uint8Array.from(labels, (label) => (label && areas[label] >= smallest ? 1 : 0));
}

function bounds(mask, width, height) {
  let left = width, right = -1, top = height, bottom = -1;
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) {
    const x = i % width, y = (i - x) / width;
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
  }
  return { left, top, width: Math.max(0, right - left + 1), height: Math.max(0, bottom - top + 1) };
}

function checkOutline({ product, box, width, height }) {
  const area = product.reduce((sum, value) => sum + value, 0) / (width * height);
  if (area < 0.02) throw new ListingImageFinishError("no_product");
  if (area > 0.9 || (box.width >= width - 2 && box.height >= height - 2)) throw new ListingImageFinishError("background_not_plain");
  if (box.left < 3 || box.top < 3 || box.left + box.width > width - 3 || box.top + box.height > height - 3) throw new ListingImageFinishError("cut_off");
}

/** A real edge is a clear step down from white. Many slow fades along the outline are a shadow or tint that stayed. */
function checkNoOldShadow(product, rgb, width, height) {
  let edge = 0, faded = 0;
  for (let y = 6; y < height - 6; y += 1) for (let x = 6; x < width - 6; x += 1) {
    const i = y * width + x;
    if (!product[i]) continue;
    for (const step of [1, -1, width, -width]) if (!product[i - step] && product[i + step * 5]) {
      const p = (i + step * 5) * 3;
      edge += 1;
      if (Math.min(rgb[p], rgb[p + 1], rgb[p + 2]) >= 238) faded += 1;
    }
  }
  if (faded > edge * MOST_FADED) throw new ListingImageFinishError("old_shadow");
}

/** The outline pulled in by about two pixels and softened, so no rim of old background shows. */
async function softMask(product, width, height) {
  const hard = Buffer.from(product.map((value) => value * 255));
  const soft = await blurred(hard, width, height, 1.5);
  for (let i = 0; i < soft.length; i += 1) soft[i] = Math.min(255, Math.max(0, (soft[i] - 165) * 2.9));
  return soft;
}

async function place(image, region, placed, background, channels) {
  const output = await image.extract(region).resize(placed.width, placed.height, { fit: "fill" }).extend({
    left: placed.left, top: placed.top, right: FINISHED_SIZE - placed.left - placed.width, bottom: FINISHED_SIZE - placed.top - placed.height, background,
  }).raw().toBuffer({ resolveWithObject: true });
  if (output.info.channels === channels) return output.data;
  const { data, info } = output, picked = Buffer.allocUnsafe(info.width * info.height * channels);
  for (let i = 0; i < info.width * info.height; i += 1) for (let c = 0; c < channels; c += 1) picked[i * channels + c] = data[i * info.channels + c];
  return picked;
}

/** How much light is left behind the product, from 0 to 1: the shadow layers multiplied together. */
async function shadowLight(cover, size) {
  const scale = size / SHADOW.canvas, light = new Float32Array(size * size).fill(1);
  for (const layer of SHADOW.layers) {
    const soft = await blurred(cover, size, size, layer.blur * scale);
    const dx = Math.round(layer.x * scale), dy = Math.round(layer.y * scale);
    for (let y = Math.max(0, dy); y < Math.min(size, size + dy); y += 1) for (let x = Math.max(0, dx); x < Math.min(size, size + dx); x += 1) {
      light[y * size + x] *= 1 - (layer.strength * soft[(y - dy) * size + x - dx]) / 255;
    }
  }
  return light;
}

async function checkWhite(bytes, cover, light) {
  const data = await sharp(bytes).removeAlpha().raw().toBuffer();
  // JPEG stores 8 px blocks, so a block that holds the last trace of shadow can be a shade off white.
  const drawn = grow(Uint8Array.from(cover, (value, i) => (value || light[i] < 1 ? 1 : 0)), FINISHED_SIZE, FINISHED_SIZE, 8);
  for (let i = 0, p = 0; i < cover.length; i += 1, p += 3) {
    if (drawn[i]) continue;
    if (data[p] < 255 || data[p + 1] < 255 || data[p + 2] < 255) throw new ListingImageFinishError("background_not_white");
  }
}

async function blurred(gray, width, height, sigma) {
  const { data, info } = await sharp(gray, { raw: { width, height, channels: 1 } }).blur(sigma).raw().toBuffer({ resolveWithObject: true });
  if (info.channels === 1) return data;
  const plane = Buffer.allocUnsafe(width * height);
  for (let i = 0; i < plane.length; i += 1) plane[i] = data[i * info.channels];
  return plane;
}

/** Widens the marked area by a square of this radius. */
function grow(mask, width, height, radius) {
  const across = new Uint8Array(mask.length), output = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) for (let x = 0, last = -Infinity, ahead = 0; x < width; x += 1) {
    while (ahead < width && ahead <= x + radius) { if (mask[y * width + ahead]) last = ahead; ahead += 1; }
    if (x - last <= radius) across[y * width + x] = 1;
  }
  for (let x = 0; x < width; x += 1) for (let y = 0, last = -Infinity, ahead = 0; y < height; y += 1) {
    while (ahead < height && ahead <= y + radius) { if (across[ahead * width + x]) last = ahead; ahead += 1; }
    if (y - last <= radius) output[y * width + x] = 1;
  }
  return output;
}
