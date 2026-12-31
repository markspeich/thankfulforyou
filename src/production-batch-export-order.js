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
      { design, exportPart: "name", colorName: textColorName, textColorName },
    ];
  });

  // The count beside a color is the number of pieces to cut from that color.
  const pieceCounts = new Map();
  rows.forEach(({ design, colorName }) => {
    if (!colorName) return;
    const key = colorName.toLowerCase();
    pieceCounts.set(key, (pieceCounts.get(key) || 0) + itemCount(design));
  });

  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => (
      compareColorNames(left.row.colorName, right.row.colorName)
      // Borders first, then the names cut from the same color.
      || Number(left.row.exportPart === "name") - Number(right.row.exportPart === "name")
      || left.index - right.index
    ))
    .map(({ row: { design, exportPart, colorName, textColorName } }) => {
      const count = pieceCounts.get(colorName.toLowerCase()) || 0;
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
