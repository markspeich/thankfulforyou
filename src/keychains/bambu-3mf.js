// Bambu Studio .3mf project generator for the Bambu Lab X1C.
// Pure JS module (browser + Node tests): groups items by (backing, text) color,
// packs them onto 256 x 256 mm X1C plates, assigns AMS filament slots, inserts
// the Layer 16 (z = 3.2 mm) filament switch per plate, and writes a .3mf ZIP.
import { createZip } from "../zip-writer.js";

export const X1C_BED = Object.freeze({
  width: 256,
  depth: 256,
  marginX: 10,
  marginBottom: 20, // clears X1C front flow-dynamics & purge lines
  marginTop: 10,
  excludeX: 20, // X1C front-left filament cutter exclusion (0..18 x 0..28) + margin
  excludeY: 30,
  partGap: 6,
  plateGapFactor: 1.2, // Bambu Studio LOGICAL_PART_PLATE_GAP (1 + 0.2)
});

// Layer 16 at 0.20 mm layer height: layers 1..15 = 3.0 mm backing,
// layer 16 (top_z = 3.2 mm) switches to the raised text filament.
export const COLOR_CHANGE_LAYER = 16;
export const COLOR_CHANGE_TOP_Z = 3.2;

export const DEFAULT_FILAMENT_COLORS = Object.freeze([
  "#FFFFFF", // Slot 1: White
  "#161616", // Slot 2: Black
  "#F98C36", // Slot 3: Other backing color
  "#F330F9", // Slot 4: Other text color
  "#161616", // Slot 5 (optional template slot)
]);

const BAMBU_VERSION = "02.09.01.70";

function cleanColor(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function fmt(n) {
  if (Math.abs(n) < 1e-6) return "0";
  return Number(n.toFixed(5)).toString();
}

/** Deterministic RFC-4122-shaped UUID from an integer seed for reproducible output. */
function makeUuid(prefix, n) {
  const hi = (n >>> 0).toString(16).padStart(8, "0");
  return `${hi}-${prefix}-4c03-9d28-80fed5dfa1dc`;
}

/**
 * Resolves AMS slots (1-based) and plate naming for a (backingColor, nameColor) pair.
 * Rules:
 *   - White -> AMS slot 1
 *   - Black -> AMS slot 2
 *   - Any other backing color -> AMS slot 3
 *   - Any other text color -> AMS slot 4 (or backing slot if identical to backing)
 */
export function amsSlotsForColors(backingColor, nameColor, filamentColors = DEFAULT_FILAMENT_COLORS) {
  const backingLabel = cleanColor(backingColor) || "Unspecified";
  const textLabel = cleanColor(nameColor) || "White";
  const backingLower = backingLabel.toLowerCase();
  const textLower = textLabel.toLowerCase();

  const backingSlot = backingLower === "white" ? 1 : backingLower === "black" ? 2 : 3;
  let textSlot = textLower === "white" ? 1 : textLower === "black" ? 2 : 4;
  if (backingLower === textLower && backingLower !== "unspecified") {
    textSlot = backingSlot;
  }

  const hexFor = (slot) => filamentColors[slot - 1] || DEFAULT_FILAMENT_COLORS[slot - 1] || "#FFFFFF";
  return {
    backingColor: backingLabel,
    nameColor: textLabel,
    colorKey: `${backingLower}\0${textLower}`,
    plateBaseName: `${backingLabel}, ${textLabel}`,
    backingSlot,
    textSlot,
    needsColorChange: backingSlot !== textSlot,
    backingHex: hexFor(backingSlot),
    textHex: hexFor(textSlot),
  };
}

/**
 * Bambu Studio multi-plate workspace grid origin (mm) for 0-based plateIndex.
 * Matches PartPlateList (cols = ceil(sqrt(N)), stride = bed * 1.2).
 */
export function plateOriginFor(plateIndex, plateCount, bed = X1C_BED) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, plateCount))));
  const strideX = bed.width * bed.plateGapFactor;
  const strideY = bed.depth * bed.plateGapFactor;
  const col = plateIndex % cols;
  const row = Math.floor(plateIndex / cols);
  return { x: col * strideX, y: row === 0 ? 0 : -row * strideY };
}

// ------------------------------------------------------------- 2D MaxRects packer

function intersects(a, b) {
  return a.x < b.x + b.w - 1e-6 && a.x + a.w > b.x + 1e-6
    && a.y < b.y + b.h - 1e-6 && a.y + a.h > b.y + 1e-6;
}

function containsRect(outer, inner) {
  return inner.x >= outer.x - 1e-6 && inner.y >= outer.y - 1e-6
    && inner.x + inner.w <= outer.x + outer.w + 1e-6
    && inner.y + inner.h <= outer.y + outer.h + 1e-6;
}

function splitFreeRects(freeRects, blocked) {
  const next = [];
  for (const r of freeRects) {
    if (!intersects(r, blocked)) {
      next.push(r);
      continue;
    }
    if (blocked.x > r.x + 1e-6) {
      next.push({ x: r.x, y: r.y, w: blocked.x - r.x, h: r.h });
    }
    if (blocked.x + blocked.w < r.x + r.w - 1e-6) {
      next.push({ x: blocked.x + blocked.w, y: r.y, w: (r.x + r.w) - (blocked.x + blocked.w), h: r.h });
    }
    if (blocked.y > r.y + 1e-6) {
      next.push({ x: r.x, y: r.y, w: r.w, h: blocked.y - r.y });
    }
    if (blocked.y + blocked.h < r.y + r.h - 1e-6) {
      next.push({ x: r.x, y: blocked.y + blocked.h, w: r.w, h: (r.y + r.h) - (blocked.y + blocked.h) });
    }
  }
  // Remove redundant rectangles contained inside another free rectangle.
  return next.filter((rect, i) => rect.w > 1e-3 && rect.h > 1e-3
    && !next.some((other, j) => i !== j && containsRect(other, rect)));
}

function initialFreeRects(bed) {
  const usable = {
    x: bed.marginX,
    y: bed.marginBottom,
    w: bed.width - bed.marginX * 2,
    h: bed.depth - bed.marginBottom - bed.marginTop,
  };
  const exclusion = { x: 0, y: 0, w: bed.excludeX, h: bed.excludeY };
  return splitFreeRects([usable], exclusion);
}

function choosePlacement(freeRects, width, height) {
  let best = null;
  const candidates = [
    { w: width, h: height, rotated: false },
    ...(Math.abs(width - height) > 1e-3 ? [{ w: height, h: width, rotated: true }] : []),
  ];
  for (const rect of freeRects) {
    for (const c of candidates) {
      if (c.w > rect.w + 1e-6 || c.h > rect.h + 1e-6) continue;
      const leftoverX = rect.w - c.w;
      const leftoverY = rect.h - c.h;
      const shortSide = Math.min(leftoverX, leftoverY);
      const longSide = Math.max(leftoverX, leftoverY);
      const better = !best
        || shortSide < best.shortSide - 1e-6
        || (Math.abs(shortSide - best.shortSide) <= 1e-6 && (
          longSide < best.longSide - 1e-6
          || (Math.abs(longSide - best.longSide) <= 1e-6 && !c.rotated && best.rotated)
        ));
      if (better) {
        best = { x: rect.x, y: rect.y, w: c.w, h: c.h, rotated: c.rotated, shortSide, longSide };
      }
    }
  }
  return best;
}

function centerPackedPlate(placements, bed) {
  if (!placements.length) return placements;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of placements) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + p.w);
    maxY = Math.max(maxY, p.y + p.h);
  }
  const minBoundX = bed.marginX;
  const maxBoundX = bed.width - bed.marginX;
  const minBoundY = bed.marginBottom;
  const maxBoundY = bed.depth - bed.marginTop;

  const idealDx = bed.width / 2 - (minX + maxX) / 2;
  const idealDy = bed.depth / 2 - (minY + maxY) / 2;
  const dx = Math.max(minBoundX - minX, Math.min(maxBoundX - maxX, idealDx));
  const dy = Math.max(minBoundY - minY, Math.min(maxBoundY - maxY, idealDy));

  const exclusion = { x: 0, y: 0, w: bed.excludeX, h: bed.excludeY };
  const shifted = placements.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
  if (shifted.some((p) => intersects(p, exclusion))) {
    // Keep original valid packing if centering would clip the front-left exclusion zone.
    return placements;
  }
  return shifted;
}

/**
 * Packs a list of instances ({ width, height, ... }) onto as few X1C plates as needed.
 * Returns an array of plates, each an array of placed instances with
 * { ...inst, x, y, w, h, rotated, bedCenterX, bedCenterY }.
 */
export function packInstancesIntoPlates(instances, bed = X1C_BED) {
  const sorted = [...instances].sort((a, b) =>
    Math.max(b.width, b.height) - Math.max(a.width, a.height)
    || (b.width * b.height) - (a.width * a.height)
  );
  const plates = [];
  const gap = bed.partGap;

  for (const inst of sorted) {
    let placed = false;
    for (const plate of plates) {
      const fit = choosePlacement(plate.freeRects, inst.width, inst.height);
      if (fit) {
        plate.items.push({ ...inst, x: fit.x, y: fit.y, w: fit.w, h: fit.h, rotated: fit.rotated });
        plate.freeRects = splitFreeRects(plate.freeRects, {
          x: fit.x - gap,
          y: fit.y - gap,
          w: fit.w + gap * 2,
          h: fit.h + gap * 2,
        });
        placed = true;
        break;
      }
    }
    if (!placed) {
      const freeRects = initialFreeRects(bed);
      const fit = choosePlacement(freeRects, inst.width, inst.height);
      if (!fit) {
        throw new Error(`"${inst.label || inst.name || "Item"}" (${inst.width.toFixed(1)} × ${inst.height.toFixed(1)} mm) is too large to fit on the X1C build plate.`);
      }
      plates.push({
        items: [{ ...inst, x: fit.x, y: fit.y, w: fit.w, h: fit.h, rotated: fit.rotated }],
        freeRects: splitFreeRects(freeRects, {
          x: fit.x - gap,
          y: fit.y - gap,
          w: fit.w + gap * 2,
          h: fit.h + gap * 2,
        }),
      });
    }
  }

  return plates.map((plate) =>
    centerPackedPlate(plate.items, bed).map((p) => ({
      ...p,
      bedCenterX: p.x + p.w / 2,
      bedCenterY: p.y + p.h / 2,
    }))
  );
}

/**
 * Groups items by (backingColor, nameColor), expands each item by `copies`,
 * packs each color group onto X1C plates, and names plates "<Backing>, <Text>"
 * (with " (1 of N)" suffix when a color group spans multiple plates).
 */
export function planBambuPlates(items, { bed = X1C_BED, filamentColors = DEFAULT_FILAMENT_COLORS } = {}) {
  const groups = new Map();
  for (const item of items) {
    const colors = amsSlotsForColors(item.backingColor, item.nameColor, filamentColors);
    if (!groups.has(colors.colorKey)) {
      groups.set(colors.colorKey, { colors, instances: [] });
    }
    const copies = Math.max(1, Number.parseInt(item.copies, 10) || 1);
    for (let copyIndex = 0; copyIndex < copies; copyIndex++) {
      groups.get(colors.colorKey).instances.push({ ...item, copyIndex, copies });
    }
  }

  const orderedGroups = [...groups.values()].sort((a, b) =>
    a.colors.plateBaseName.localeCompare(b.colors.plateBaseName, undefined, { sensitivity: "base" })
  );

  const plates = [];
  for (const { colors, instances } of orderedGroups) {
    const packed = packInstancesIntoPlates(instances, bed);
    packed.forEach((placements, idx) => {
      const name = packed.length === 1
        ? colors.plateBaseName
        : `${colors.plateBaseName} (${idx + 1} of ${packed.length})`;
      plates.push({
        plateId: plates.length + 1,
        name,
        ...colors,
        items: placements,
      });
    });
  }

  return plates.map((plate, index) => ({
    ...plate,
    origin: plateOriginFor(index, plates.length, bed),
  }));
}

// ------------------------------------------------------------- Mesh & XML builders

/**
 * Centers a triangle mesh at (0, 0, 0) so its bottom face sits at z = -depth/2,
 * and welds coincident vertices from OpenCascade's per-face tessellation into a
 * single watertight, indexed 3MF manifold mesh.
 */
export function centerMesh(mesh) {
  const verts = mesh.vertices;
  const tris = mesh.triangles;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < verts.length; i += 3) {
    const x = verts[i], y = verts[i + 1], z = verts[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;

  // Weld vertices at 1e-5 mm precision (matching 3MF XML 5-decimal formatting)
  // so shared B-Rep face seams form closed, watertight manifold edges.
  const vertCount = Math.floor(verts.length / 3);
  const remap = new Uint32Array(vertCount);
  const unique = new Map();
  const weldedVerts = [];
  for (let i = 0; i < vertCount; i++) {
    const x = verts[i * 3] - cx;
    const y = verts[i * 3 + 1] - cy;
    const z = verts[i * 3 + 2] - cz;
    const key = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
    let id = unique.get(key);
    if (id === undefined) {
      id = unique.size;
      unique.set(key, id);
      weldedVerts.push(x, y, z);
    }
    remap[i] = id;
  }

  const weldedTris = [];
  for (let i = 0; i < tris.length; i += 3) {
    const a = remap[tris[i]];
    const b = remap[tris[i + 1]];
    const c = remap[tris[i + 2]];
    if (a === b || b === c || c === a) continue;
    weldedTris.push(a, b, c);
  }

  return {
    vertices: Float32Array.from(weldedVerts),
    triangles: Uint32Array.from(weldedTris),
    width: maxX - minX,
    height: maxY - minY,
    depth: maxZ - minZ,
    offset: [cx, cy, cz],
    faceCount: Math.floor(weldedTris.length / 3),
  };
}

function buildObjectModelXml(partId, meshUuid, centered) {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">`,
    ` <metadata name="BambuStudio:3mfVersion">1</metadata>`,
    ` <resources>`,
    `  <object id="${partId}" p:UUID="${meshUuid}" type="model">`,
    `   <mesh>`,
    `    <vertices>`,
  ];
  const v = centered.vertices;
  for (let i = 0; i < v.length; i += 3) {
    lines.push(`     <vertex x="${fmt(v[i])}" y="${fmt(v[i + 1])}" z="${fmt(v[i + 2])}"/>`);
  }
  lines.push(`    </vertices>`, `    <triangles>`);
  const t = centered.triangles;
  for (let i = 0; i < t.length; i += 3) {
    lines.push(`     <triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`);
  }
  lines.push(`    </triangles>`, `   </mesh>`, `  </object>`, ` </resources>`, `</model>`);
  return lines.join("\n");
}

function itemTransform(tx, ty, tz, rotated) {
  // 3MF 3x4 affine row-vector transform: identity or +90 deg CCW around Z.
  return rotated
    ? `0 1 0 -1 0 0 0 0 1 ${fmt(tx)} ${fmt(ty)} ${fmt(tz)}`
    : `1 0 0 0 1 0 0 0 1 ${fmt(tx)} ${fmt(ty)} ${fmt(tz)}`;
}

function safeObjectLabel(item) {
  const parts = [item.orderNumber, item.designKey, item.name].filter(Boolean);
  return parts.join("_") || "keychain";
}

function buildProjectSettingsJson(templateSettings, plateCount) {
  const settings = templateSettings ? structuredClone(templateSettings) : {};
  const wx = Array.isArray(settings.wipe_tower_x) && settings.wipe_tower_x.length ? settings.wipe_tower_x[0] : "164.864";
  const wy = Array.isArray(settings.wipe_tower_y) && settings.wipe_tower_y.length ? settings.wipe_tower_y[0] : "216.972";
  settings.wipe_tower_x = Array.from({ length: plateCount }, () => wx);
  settings.wipe_tower_y = Array.from({ length: plateCount }, () => wy);
  return JSON.stringify(settings, null, 4);
}

/**
 * Builds a complete Bambu Studio .3mf Blob from built items.
 *
 * Each entry in `builtItems` must provide:
 *   { orderNumber, designKey, name, backingColor, nameColor, copies, mesh: { vertices, triangles } }
 * `projectSettings`: parsed object from public/keychains/bambu-project-settings.json
 *
 * Returns { blob, plates, totalPieces }.
 */
export async function buildBambu3mf(builtItems, { projectSettings, bed = X1C_BED, date = new Date() } = {}) {
  if (!builtItems.length) {
    throw new Error("There are no built 3D items to pack into a 3MF file.");
  }

  const filamentColors = Array.isArray(projectSettings?.filament_colour) && projectSettings.filament_colour.length >= 4
    ? projectSettings.filament_colour
    : DEFAULT_FILAMENT_COLORS;

  // Center each unique mesh once and attach exact dimensions for packing.
  const centeredByMesh = new Map();
  const normalizedItems = builtItems.map((item, idx) => {
    let centered = centeredByMesh.get(item.mesh);
    if (!centered) {
      centered = centerMesh(item.mesh);
      centeredByMesh.set(item.mesh, centered);
    }
    return {
      ...item,
      sourceIndex: idx,
      label: safeObjectLabel(item),
      centered,
      width: centered.width,
      height: centered.height,
      depth: centered.depth,
    };
  });

  const plates = planBambuPlates(normalizedItems, { bed, filamentColors });

  // Deduplicate 3D objects per (sourceIndex, backingSlot) so copies > 1 reuse
  // one mesh XML and one <object> with multiple <item> instances.
  const objects = [];
  const objectByKey = new Map();
  const buildItems = [];
  let nextIdentifyId = 100;

  const plateRecords = plates.map((plate) => {
    const instances = [];
    for (const placed of plate.items) {
      const objKey = `${placed.sourceIndex}\0${plate.backingSlot}`;
      let obj = objectByKey.get(objKey);
      if (!obj) {
        const seq = objects.length + 1;
        obj = {
          seq,
          partId: seq * 2 - 1,
          objectId: seq * 2,
          modelPath: `/3D/Objects/object_${seq}.model`,
          zipPath: `3D/Objects/object_${seq}.model`,
          relId: `rel-${seq}`,
          objectUuid: makeUuid("61cb", seq),
          meshUuid: makeUuid("81cb", seq),
          componentUuid: makeUuid("b206", seq),
          partUuid: makeUuid("c5fb", seq),
          name: placed.label,
          sourceFile: `${placed.label}.step`,
          extruder: plate.backingSlot,
          centered: placed.centered,
          instanceCount: 0,
        };
        objects.push(obj);
        objectByKey.set(objKey, obj);
      }
      const instanceId = obj.instanceCount++;
      const identifyId = nextIdentifyId++;
      const tx = plate.origin.x + placed.bedCenterX;
      const ty = plate.origin.y + placed.bedCenterY;
      const tz = placed.depth / 2;
      const transform = itemTransform(tx, ty, tz, placed.rotated);
      buildItems.push({
        objectId: obj.objectId,
        instanceId,
        transform,
        uuid: makeUuid("b1ec", buildItems.length + 1),
      });
      instances.push({
        objectId: obj.objectId,
        instanceId,
        identifyId,
        name: obj.name,
        x: placed.x,
        y: placed.y,
        w: placed.w,
        h: placed.h,
        depth: placed.depth,
        rotated: placed.rotated,
      });
    }
    return { ...plate, instances };
  });

  const isoDate = date.toISOString().slice(0, 10);
  const encoder = new TextEncoder();
  const zipEntries = [];

  // 1. [Content_Types].xml
  zipEntries.push({
    name: "[Content_Types].xml",
    data: encoder.encode([
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`,
      ` <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`,
      ` <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>`,
      ` <Default Extension="png" ContentType="image/png"/>`,
      ` <Default Extension="gcode" ContentType="text/x.gcode"/>`,
      `</Types>`,
    ].join("\n")),
  });

  // 2. _rels/.rels
  zipEntries.push({
    name: "_rels/.rels",
    data: encoder.encode([
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`,
      ` <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`,
      `</Relationships>`,
    ].join("\n")),
  });

  // 3. 3D/Objects/object_*.model
  for (const obj of objects) {
    zipEntries.push({
      name: obj.zipPath,
      data: encoder.encode(buildObjectModelXml(obj.partId, obj.meshUuid, obj.centered)),
    });
  }

  // 4. 3D/_rels/3dmodel.model.rels
  zipEntries.push({
    name: "3D/_rels/3dmodel.model.rels",
    data: encoder.encode([
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`,
      ...objects.map((obj) =>
        ` <Relationship Target="${obj.modelPath}" Id="${obj.relId}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`
      ),
      `</Relationships>`,
    ].join("\n")),
  });

  // 5. 3D/3dmodel.model
  // Ensure <build> items are grouped by objectId in ascending instanceId order
  // so Bambu Studio's instance_id indices align 1:1 with <build>.
  const orderedBuildItems = [...buildItems].sort((a, b) => a.objectId - b.objectId || a.instanceId - b.instanceId);
  zipEntries.push({
    name: "3D/3dmodel.model",
    data: encoder.encode([
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p">`,
      ` <metadata name="Application">BambuStudio-${BAMBU_VERSION}</metadata>`,
      ` <metadata name="BambuStudio:3mfVersion">1</metadata>`,
      ` <metadata name="CreationDate">${isoDate}</metadata>`,
      ` <metadata name="ModificationDate">${isoDate}</metadata>`,
      ` <resources>`,
      ...objects.flatMap((obj) => [
        `  <object id="${obj.objectId}" p:UUID="${obj.objectUuid}" type="model">`,
        `   <components>`,
        `    <component p:path="${obj.modelPath}" objectid="${obj.partId}" p:UUID="${obj.componentUuid}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>`,
        `   </components>`,
        `  </object>`,
      ]),
      ` </resources>`,
      ` <build p:UUID="2c7c17d8-22b5-4d84-8835-1976022ea369">`,
      ...orderedBuildItems.map((bi) =>
        `  <item objectid="${bi.objectId}" p:UUID="${bi.uuid}" transform="${bi.transform}" printable="1"/>`
      ),
      ` </build>`,
      `</model>`,
    ].join("\n")),
  });

  // 6. Metadata/model_settings.config
  const filamentSlotCount = filamentColors.length;
  const filamentMaps = Array.from({ length: filamentSlotCount }, () => "1").join(" ");
  const filamentVolumeMaps = Array.from({ length: filamentSlotCount }, () => "0").join(" ");
  const modelSettingsLines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<config>`,
  ];
  for (const obj of objects) {
    const [ox, oy, oz] = obj.centered.offset;
    modelSettingsLines.push(
      `  <object id="${obj.objectId}">`,
      `    <metadata key="name" value="${escapeXml(obj.name)}"/>`,
      `    <metadata key="extruder" value="${obj.extruder}"/>`,
      `    <metadata face_count="${obj.centered.faceCount}"/>`,
      `    <part id="${obj.partId}" subtype="normal_part" uuid="${obj.partUuid}">`,
      `      <metadata key="name" value="${escapeXml(obj.name)}"/>`,
      `      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>`,
      `      <metadata key="source_file" value="${escapeXml(obj.sourceFile)}"/>`,
      `      <metadata key="source_object_id" value="0"/>`,
      `      <metadata key="source_volume_id" value="0"/>`,
      `      <metadata key="source_offset_x" value="${fmt(ox)}"/>`,
      `      <metadata key="source_offset_y" value="${fmt(oy)}"/>`,
      `      <metadata key="source_offset_z" value="${fmt(oz)}"/>`,
      `      <mesh_stat face_count="${obj.centered.faceCount}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>`,
      `    </part>`,
      `  </object>`,
    );
  }
  for (const plate of plateRecords) {
    modelSettingsLines.push(
      `  <plate>`,
      `    <metadata key="plater_id" value="${plate.plateId}"/>`,
      `    <metadata key="plater_name" value="${escapeXml(plate.name)}"/>`,
      `    <metadata key="locked" value="false"/>`,
      `    <metadata key="filament_map_mode" value="Auto For Flush"/>`,
      `    <metadata key="filament_maps" value="${filamentMaps}"/>`,
      `    <metadata key="filament_volume_maps" value="${filamentVolumeMaps}"/>`,
    );
    for (const inst of plate.instances) {
      modelSettingsLines.push(
        `    <model_instance>`,
        `      <metadata key="object_id" value="${inst.objectId}"/>`,
        `      <metadata key="instance_id" value="${inst.instanceId}"/>`,
        `      <metadata key="identify_id" value="${inst.identifyId}"/>`,
        `    </model_instance>`,
      );
    }
    modelSettingsLines.push(`  </plate>`);
  }
  modelSettingsLines.push(`  <assemble>`);
  for (const obj of objects) {
    for (let i = 0; i < obj.instanceCount; i++) {
      modelSettingsLines.push(
        `   <assemble_item object_id="${obj.objectId}" instance_id="${i}" transform="1 0 0 0 1 0 0 0 1 0 0 ${fmt(obj.centered.depth / 2)}" offset="0 0 0" />`,
      );
    }
    modelSettingsLines.push(
      `   <assemble_item object_id="${obj.objectId}" volume_id="0" transform="1 0 0 0 1 0 0 0 1 0 0 0" />`,
    );
  }
  modelSettingsLines.push(`  </assemble>`, `</config>`);
  zipEntries.push({
    name: "Metadata/model_settings.config",
    data: encoder.encode(modelSettingsLines.join("\n")),
  });

  // 7. Metadata/custom_gcode_per_layer.xml (Layer 16 filament switch per plate)
  const swapPlates = plateRecords.filter((plate) => plate.needsColorChange);
  if (swapPlates.length) {
    const gcodeLines = [
      `<?xml version="1.0" encoding="utf-8"?>`,
      `<custom_gcodes_per_layer>`,
    ];
    for (const plate of swapPlates) {
      gcodeLines.push(
        `<plate>`,
        `<plate_info id="${plate.plateId}"/>`,
        `<layer top_z="${COLOR_CHANGE_TOP_Z}" type="2" extruder="${plate.textSlot}" color="${escapeXml(plate.textHex)}" extra="" gcode="tool_change"/>`,
        `<mode value="MultiAsSingle"/>`,
        `</plate>`,
      );
    }
    gcodeLines.push(`</custom_gcodes_per_layer>`);
    zipEntries.push({
      name: "Metadata/custom_gcode_per_layer.xml",
      data: encoder.encode(gcodeLines.join("\n")),
    });
  }

  // 8. Metadata/project_settings.config
  zipEntries.push({
    name: "Metadata/project_settings.config",
    data: encoder.encode(buildProjectSettingsJson(projectSettings, plateRecords.length)),
  });

  // 9. Metadata/slice_info.config
  zipEntries.push({
    name: "Metadata/slice_info.config",
    data: encoder.encode([
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<config>`,
      `  <header>`,
      `    <header_item key="X-BBL-Client-Type" value="slicer"/>`,
      `    <header_item key="X-BBL-Client-Version" value="${BAMBU_VERSION}"/>`,
      `  </header>`,
      `</config>`,
    ].join("\n")),
  });

  // 10. Metadata/filament_sequence.json
  const filamentSequence = {};
  for (const plate of plateRecords) {
    filamentSequence[`plate_${plate.plateId}`] = {
      nozzle_sequence: [],
      optimal_assignment: [],
      sequence: [],
    };
  }
  zipEntries.push({
    name: "Metadata/filament_sequence.json",
    data: encoder.encode(JSON.stringify(filamentSequence)),
  });

  // 11. Metadata/plate_<N>.json
  for (const plate of plateRecords) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const bboxObjects = plate.instances.map((inst) => {
      minX = Math.min(minX, inst.x);
      minY = Math.min(minY, inst.y);
      maxX = Math.max(maxX, inst.x + inst.w);
      maxY = Math.max(maxY, inst.y + inst.h);
      return {
        area: Number((inst.w * inst.h).toFixed(2)),
        bbox: [inst.x, inst.y, inst.x + inst.w, inst.y + inst.h],
        id: inst.identifyId,
        layer_height: 0.2,
        name: inst.name,
      };
    });
    const usedSlots = plate.needsColorChange
      ? [...new Set([plate.backingSlot, plate.textSlot])].sort((a, b) => a - b)
      : [plate.backingSlot];
    const plateJson = {
      bbox_all: [minX, minY, maxX, maxY],
      bbox_objects: bboxObjects,
      bed_type: "supertack_plate",
      filament_colors: usedSlots.map((slot) => filamentColors[slot - 1] || DEFAULT_FILAMENT_COLORS[slot - 1]),
      filament_ids: usedSlots.map((slot) => slot - 1),
      first_extruder: plate.backingSlot - 1,
      is_seq_print: false,
      nozzle_diameter: 0.4,
      version: 2,
    };
    zipEntries.push({
      name: `Metadata/plate_${plate.plateId}.json`,
      data: encoder.encode(JSON.stringify(plateJson)),
    });
  }

  const blob = await createZip(zipEntries, { date, mimeType: "model/3mf" });
  const totalPieces = plateRecords.reduce((sum, p) => sum + p.instances.length, 0);
  return {
    blob,
    plates: plateRecords.map((p) => ({
      plateId: p.plateId,
      name: p.name,
      backingColor: p.backingColor,
      nameColor: p.nameColor,
      backingSlot: p.backingSlot,
      textSlot: p.textSlot,
      needsColorChange: p.needsColorChange,
      pieces: p.instances.length,
    })),
    totalPieces,
  };
}
