import opentype from "opentype.js";

const SIGNATURES = { ttf: ["\u0000\u0001\u0000\u0000", "true"], otf: ["OTTO", "\u0000\u0001\u0000\u0000"] };
// Only letters are checked, and these tables can hold rules that opentype.js cannot read.
const SKIPPED_TABLES = new Set(["GSUB", "GPOS", "kern"]);
const SHOWN = 30;

/** The font inside a TTF, OTF or WOFF file, or null when it cannot be read. */
export function readFont(bytes) {
  try {
    const copy = Buffer.from(bytes);
    const signature = copy.toString("latin1", 0, 4);
    const [first, size] = signature === "wOFF" ? [44, 20] : [12, 16];
    for (let index = 0; index < copy.readUInt16BE(first === 44 ? 12 : 4); index += 1) {
      const at = first + index * size;
      if (SKIPPED_TABLES.has(copy.toString("latin1", at, at + 4))) copy.write("skip", at, "latin1");
    }
    const font = opentype.parse(copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.length));
    return drawnCharacters(font).size ? font : null;
  } catch {
    return null;
  }
}

export const hasFontSignature = (bytes, format) => Boolean(SIGNATURES[format]?.includes(Buffer.from(bytes).toString("latin1", 0, 4)));

/** Every character that has a shape. A character with an empty shape would leave a gap in a name. */
function drawnCharacters(font) {
  const found = new Set();
  for (const [code, glyphIndex] of Object.entries(font.tables.cmap.glyphIndexMap)) {
    if (glyphIndex && font.glyphs.get(Number(glyphIndex))?.path?.commands?.length) found.add(Number(code));
  }
  return found;
}

/** The characters the current version can draw and the new one cannot. */
export function findMissingCharacters(currentFont, newFont) {
  const next = drawnCharacters(newFont);
  return [...drawnCharacters(currentFont)].filter((code) => !next.has(code)).sort((a, b) => a - b).map((code) => String.fromCodePoint(code));
}

const BASIC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export function findMissingBasicCharacters(font) {
  const drawn = drawnCharacters(font);
  return [...BASIC].filter((character) => !drawn.has(character.codePointAt(0)));
}

export function listCharacters(characters) {
  const more = characters.length - SHOWN;
  return characters.slice(0, SHOWN).join(" ") + (more > 0 ? ` and ${more} more` : "");
}
