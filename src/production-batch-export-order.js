import { resolveTextColorName } from "./text-color.js";

const importedColorCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function importedColorName(design) {
  return typeof design?.source?.colorName === "string" ? design.source.colorName.trim() : "";
}

function itemCount(design) {
  const quantity = Number.parseInt(String(design?.source?.quantity ?? "").trim(), 10);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

function importedColorGroup(colorName) {
  if (!colorName) return 4;
  // Pattern backings ("Pattern: Leopard") export after every other color group.
  if (/^pattern\b/i.test(colorName)) return 3;
  if (/glitter/i.test(colorName)) return 1;
  if (/mirror/i.test(colorName)) return 2;
  return 0;
}

// A name on a patterned acrylic border needs adhesive
// backing paper. tools/export_svg.py uses the same rule to label the name's row.
function isPatternBorder(colorName) {
  return /^pattern/i.test(colorName);
}

function compareColorNames(left, right) {
  return importedColorGroup(left) - importedColorGroup(right) || importedColorCollator.compare(left, right);
}

// Lists the rows of a batch SVG in the order the acrylic sheets are cut. A
// design with a white name is one whole row. A name in any other color is cut
// from its own sheet, so it gets a second row filed under the name's color.
// `exportPart` is "" for a whole row, "border" for a border whose name moved to
// another row, and "name" for that name.
export function buildBatchExportRows(designs, { hasNamePiece = () => true } = {}) {
  const rows = designs.flatMap((design) => {
    const colorName = importedColorName(design);
    const textColorName = resolveTextColorName({ textColorName: design?.source?.textColorName, colorName });
    if (textColorName.toLowerCase() === "white" || !hasNamePiece(design)) {
      return [{ design, exportPart: "", colorName }];
    }
    return [
      { design, exportPart: "border", colorName, textColorName },
      { design, exportPart: "name", colorName: textColorName, textColorName, needsAdhesive: isPatternBorder(colorName) },
    ];
  });

  // Adhesive goes on the acrylic before cutting, so names that need it are a
  // separate group of their color. Each group counts its own pieces to cut.
  const pieceCounts = new Map();
  const groupKey = ({ colorName, needsAdhesive }) => `${needsAdhesive ? "adhesive" : "plain"}:${colorName.toLowerCase()}`;
  rows.forEach((row) => {
    if (!row.colorName) return;
    const key = groupKey(row);
    pieceCounts.set(key, (pieceCounts.get(key) || 0) + itemCount(row.design));
  });

  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => (
      compareColorNames(left.row.colorName, right.row.colorName)
      // Borders first, then names from the same sheet, then names that need adhesive.
      || Number(Boolean(left.row.needsAdhesive)) - Number(Boolean(right.row.needsAdhesive))
      || Number(left.row.exportPart === "name") - Number(right.row.exportPart === "name")
      || left.index - right.index
    ))
    .map(({ row }) => {
      const { design, exportPart, colorName, textColorName } = row;
      const count = pieceCounts.get(groupKey(row)) || 0;
      return {
        design,
        exportPart,
        source: {
          ...design?.source,
          colorName: count > 1 ? `${colorName} x${count}` : colorName,
          // Resolved before the label changed, so a moved name keeps its own color.
          ...(textColorName ? { textColorName } : {}),
        },
      };
    });
}

// The LightBurn layer a color is cut on. tools/export_lightburn.py links each
// one to an entry in the operator's LightBurn material library.
function lightBurnMaterial(colorName) {
  const group = importedColorGroup(colorName);
  if (group === 1) return "glitter";
  return group === 0 && /\bwhite\b/i.test(colorName) ? "white" : "solid";
}

// Lists the LightBurn pages of a batch, one per acrylic color, in the order of
// the batch export with the white names first. Names that need adhesive get
// their own mirrored page right after their color. `part` is "border" or "name".
export function buildLightBurnPages(designs, { hasNamePiece = () => true } = {}) {
  const pages = new Map();
  const addPiece = (colorName, piece) => {
    const adhesive = piece.mirrored ? " ADHESIVE" : "";
    const key = `${colorName}${adhesive}`.toLowerCase();
    if (!pages.has(key)) {
      pages.set(key, { name: `${colorName || "No color"}${adhesive}`, material: lightBurnMaterial(colorName), pieces: [] });
    }
    pages.get(key).pieces.push(piece);
  };
  const rows = buildBatchExportRows(designs, { hasNamePiece });
  const mirrored = (design) => isPatternBorder(importedColorName(design));

  // A row for a whole design has a white name, or no name piece at all.
  const whiteNames = rows
    .filter(({ design, exportPart }) => !exportPart && hasNamePiece(design))
    .map(({ design }) => ({ design, part: "name", mirrored: mirrored(design) }));
  [false, true].forEach((adhesive) => {
    whiteNames.filter((piece) => piece.mirrored === adhesive).forEach((piece) => addPiece("White", piece));
  });
  rows.forEach(({ design, exportPart, source }) => {
    if (exportPart === "name") addPiece(source.textColorName, { design, part: "name", mirrored: mirrored(design) });
    else addPiece(importedColorName(design), { design, part: "border", mirrored: false });
  });
  return [...pages.values()];
}
