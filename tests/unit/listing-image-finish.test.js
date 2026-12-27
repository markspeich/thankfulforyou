import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { FINISHED_SIZE, finishListingImage, framePhoto, keepProduct, PRODUCT_FILL } from "../../api/_lib/listing-image-finish.js";

const photo = (shapes, { background = "#fdfbf6", size = 1000 } = {}) => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="${background}"/>${shapes}</svg>`,
)).jpeg({ quality: 97 }).toBuffer();
const badge = '<rect x="350" y="200" width="300" height="300" rx="30" fill="#0b6e69"/><rect x="420" y="270" width="160" height="80" fill="#ffffff"/>';
const strap = '<rect x="450" y="500" width="100" height="250" rx="12" fill="#f4f2ee" stroke="#9a9a98" stroke-width="3"/>';

async function pixels(bytes) {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  return { info, at: (x, y) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)] };
}

describe("finishing a prepared listing photo", () => {
  it("makes the background exactly white and centers the product at 85% of the square", async () => {
    const { info, at } = await pixels((await finishListingImage(await photo(badge))).bytes);
    expect([info.width, info.height]).toEqual([FINISHED_SIZE, FINISHED_SIZE]);
    for (const [x, y] of [[0, 0], [2047, 0], [0, 2047], [2047, 2047], [1024, 20], [2030, 1024]]) expect(at(x, y)).toEqual([255, 255, 255]);
    const teal = (x, y) => { const [r, g] = at(x, y); return g - r > 60; };
    const row = Array.from({ length: 2048 }, (_, x) => x).filter((x) => teal(x, 1700));
    expect(Math.abs((row.at(-1) - row[0]) / FINISHED_SIZE - PRODUCT_FILL)).toBeLessThan(0.02);
    expect(Math.abs(row[0] - (2047 - row.at(-1)))).toBeLessThanOrEqual(10);
  });

  it("adds the approved shadow below and to the left, and keeps white lettering white", async () => {
    const { at } = await pixels((await finishListingImage(await photo(badge))).bytes);
    const below = at(1024, 1910)[0], above = at(1024, 135)[0], left = at(140, 1024)[0], right = at(1910, 1024)[0];
    expect(below).toBeLessThan(200);
    expect(below).toBeLessThan(above);
    expect(left).toBeLessThan(right);
    expect(Math.min(...at(1024, 620))).toBeGreaterThanOrEqual(250);
  });

  it("keeps a pale see-through strap inside the outline and takes the tint out of it", async () => {
    const { at } = await pixels((await finishListingImage(await photo(badge + strap, { background: "#f4efe2" }))).bytes);
    const middle = at(1024, 1650);
    expect(Math.min(...middle)).toBeGreaterThan(225);
    expect(Math.max(...middle) - Math.min(...middle)).toBeLessThan(12);
    expect(Math.min(...Array.from({ length: 60 }, (_, i) => at(830 + i, 1650)[0]))).toBeLessThan(190);
  });

  it("puts the photo on a white square with room on every side", async () => {
    const wide = await sharp(await photo("", { background: "#7a5230" })).extract({ left: 0, top: 0, width: 1000, height: 600 }).toBuffer();
    const { info, at } = await pixels((await framePhoto(wide)).bytes);
    expect([info.width, info.height]).toEqual([2048, 2048]);
    for (const [x, y] of [[200, 1024], [1848, 1024], [1024, 500], [1024, 1548]]) expect(at(x, y)).toEqual([255, 255, 255]);
    for (const [x, y] of [[270, 1024], [1778, 1024], [1024, 580], [1024, 1468]]) expect(at(x, y)[0]).toBeLessThan(140);
  });

  it("refuses a product that runs off the edge of the picture", async () => {
    const long = '<rect x="450" y="500" width="100" height="500" fill="#d8d6d2"/>';
    await expect(finishListingImage(await photo(badge + long))).rejects.toMatchObject({ reason: "cut_off" });
  });

  it("refuses a photo that still has its old shadow", async () => {
    const shadow = '<defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="30"/></filter></defs><rect x="370" y="230" width="320" height="320" fill="#777" filter="url(#b)"/>';
    await expect(finishListingImage(await photo(shadow + badge, { background: "#ffffff" }))).rejects.toMatchObject({ reason: "old_shadow" });
  });

  it("saves nothing when there is no product or the background is not plain", async () => {
    await expect(finishListingImage(await photo(""))).rejects.toMatchObject({ reason: "no_product" });
    await expect(finishListingImage(await photo(badge, { background: "#7a5230" }))).rejects.toMatchObject({ reason: "background_not_plain" });
  });

  it("takes only the strap from a cleaned photo, and refuses one where the product changed", async () => {
    const grainy = badge + strap + '<rect x="455" y="600" width="90" height="12" fill="#c9b8a4"/>';
    const before = await photo(grainy, { background: "#ffffff" });
    const redrawn = badge.replace("#0b6e69", "#127771") + strap;
    const { at } = await pixels(await keepProduct(before, await photo(redrawn, { background: "#ffffff" })));
    expect(Math.min(...at(1024, 1241))).toBeGreaterThan(230);
    for (const [c, value] of [0x0b, 0x6e, 0x69].entries()) expect(Math.abs(at(760, 900)[c] - value)).toBeLessThanOrEqual(3);
    const moved = await photo(`<g transform="translate(30 0)">${badge}${strap}</g>`, { background: "#ffffff" });
    await expect(keepProduct(before, moved)).rejects.toMatchObject({ reason: "product_changed" });
  });
});
