import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import yauzl from "yauzl";
import {
  COLOR_CHANGE_TOP_Z,
  X1C_BED,
  amsSlotsForColors,
  buildBambu3mf,
  centerMesh,
  packInstancesIntoPlates,
  planBambuPlates,
  plateOriginFor,
} from "../../src/keychains/bambu-3mf.js";
import { nodeKeychainBuilder } from "./helpers/keychain-node-libs.js";

const PROJECT_SETTINGS = JSON.parse(
  fs.readFileSync(path.resolve("public/keychains/bambu-project-settings.json"), "utf8"),
);

function readZipEntries(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err) return reject(err);
      const files = {};
      zip.readEntry();
      zip.on("entry", (entry) => {
        zip.openReadStream(entry, (err2, stream) => {
          if (err2) return reject(err2);
          const chunks = [];
          stream.on("data", (c) => chunks.push(c));
          stream.on("end", () => {
            files[entry.fileName] = Buffer.concat(chunks).toString("utf8");
            zip.readEntry();
          });
          stream.on("error", reject);
        });
      });
      zip.on("end", () => resolve(files));
      zip.on("error", reject);
    });
  });
}

/** Simple axis-aligned box mesh spanning [x0..x1, y0..y1, z0..z1] for fast layout tests. */
function boxMesh(width, height, depth = 5, x0 = 0, y0 = 0, z0 = -3) {
  const x1 = x0 + width, y1 = y0 + height, z1 = z0 + depth;
  const vertices = new Float32Array([
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ]);
  const triangles = new Uint32Array([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ]);
  return { vertices, triangles };
}

describe("AMS slot rules and plate naming", () => {
  it("maps White -> slot 1, Black -> slot 2, other backing -> slot 3, other text -> slot 4", () => {
    expect(amsSlotsForColors("Black", "White")).toMatchObject({
      backingSlot: 2, textSlot: 1, needsColorChange: true, plateBaseName: "Black, White",
    });
    expect(amsSlotsForColors("White", "Black")).toMatchObject({
      backingSlot: 1, textSlot: 2, needsColorChange: true, plateBaseName: "White, Black",
    });
    expect(amsSlotsForColors("Red", "White")).toMatchObject({
      backingSlot: 3, textSlot: 1, needsColorChange: true, plateBaseName: "Red, White",
    });
    expect(amsSlotsForColors("Red", "Black")).toMatchObject({
      backingSlot: 3, textSlot: 2, needsColorChange: true, plateBaseName: "Red, Black",
    });
    expect(amsSlotsForColors("Pink", "Gold")).toMatchObject({
      backingSlot: 3, textSlot: 4, needsColorChange: true, plateBaseName: "Pink, Gold",
    });
    expect(amsSlotsForColors("Black", "Pink")).toMatchObject({
      backingSlot: 2, textSlot: 4, needsColorChange: true, plateBaseName: "Black, Pink",
    });
    expect(amsSlotsForColors("White", "Pink")).toMatchObject({
      backingSlot: 1, textSlot: 4, needsColorChange: true, plateBaseName: "White, Pink",
    });
  });

  it("matches White/Black case-insensitively and skips swap when both colors match", () => {
    expect(amsSlotsForColors(" white ", "WHITE")).toMatchObject({
      backingSlot: 1, textSlot: 1, needsColorChange: false, plateBaseName: "white, WHITE",
    });
    expect(amsSlotsForColors("Pink", "pink")).toMatchObject({
      backingSlot: 3, textSlot: 3, needsColorChange: false, plateBaseName: "Pink, pink",
    });
    expect(amsSlotsForColors("", "White")).toMatchObject({
      backingSlot: 3, textSlot: 1, needsColorChange: true, plateBaseName: "Unspecified, White",
    });
  });
});

describe("X1C plate packing and grid origins", () => {
  it("matches Bambu Studio's 4-plate grid origins from Plates.3mf", () => {
    expect(plateOriginFor(0, 4)).toEqual({ x: 0, y: 0 });
    expect(plateOriginFor(1, 4)).toEqual({ x: 307.2, y: 0 });
    expect(plateOriginFor(2, 4)).toEqual({ x: 0, y: -307.2 });
    expect(plateOriginFor(3, 4)).toEqual({ x: 307.2, y: -307.2 });
  });

  it("packs pieces without overlap, inside X1C margins, and clear of the front-left cutter zone", () => {
    const instances = Array.from({ length: 18 }, (_, i) => ({
      id: i, width: 95, height: 55, label: `item-${i}`,
    }));
    const plates = packInstancesIntoPlates(instances, X1C_BED);
    expect(plates.length).toBeGreaterThanOrEqual(2);
    expect(plates.reduce((sum, p) => sum + p.length, 0)).toBe(18);

    for (const plate of plates) {
      for (let i = 0; i < plate.length; i++) {
        const a = plate[i];
        // Inside usable bed bounds
        expect(a.x).toBeGreaterThanOrEqual(X1C_BED.marginX - 1e-4);
        expect(a.x + a.w).toBeLessThanOrEqual(X1C_BED.width - X1C_BED.marginX + 1e-4);
        expect(a.y).toBeGreaterThanOrEqual(X1C_BED.marginBottom - 1e-4);
        expect(a.y + a.h).toBeLessThanOrEqual(X1C_BED.depth - X1C_BED.marginTop + 1e-4);
        // Outside front-left cutter exclusion zone (0..20 x 0..30)
        const clipsExclusion = a.x < X1C_BED.excludeX - 1e-4 && a.y < X1C_BED.excludeY - 1e-4;
        expect(clipsExclusion).toBe(false);

        for (let j = i + 1; j < plate.length; j++) {
          const b = plate[j];
          const separatedX = a.x + a.w + X1C_BED.partGap <= b.x + 1e-4 || b.x + b.w + X1C_BED.partGap <= a.x + 1e-4;
          const separatedY = a.y + a.h + X1C_BED.partGap <= b.y + 1e-4 || b.y + b.h + X1C_BED.partGap <= a.y + 1e-4;
          expect(separatedX || separatedY).toBe(true);
        }
      }
    }
  });

  it("numbers overflow plates for the same color pair and keeps single plates plain", () => {
    const items = [
      { backingColor: "Black", nameColor: "White", copies: 12, width: 95, height: 60 },
      { backingColor: "Red", nameColor: "White", copies: 2, width: 80, height: 50 },
    ];
    const plates = planBambuPlates(items);
    const blackPlates = plates.filter((p) => p.backingColor === "Black");
    const redPlates = plates.filter((p) => p.backingColor === "Red");
    expect(blackPlates.length).toBeGreaterThan(1);
    expect(blackPlates.map((p) => p.name)).toEqual(
      blackPlates.map((_, i) => `Black, White (${i + 1} of ${blackPlates.length})`),
    );
    expect(redPlates).toHaveLength(1);
    expect(redPlates[0].name).toBe("Red, White");
  });
});

describe("buildBambu3mf", () => {
  it("writes a valid multi-plate Bambu Studio 3MF with plate names, AMS slots, and Layer 16 swaps", async () => {
    const { blob, plates, totalPieces } = await buildBambu3mf([
      {
        orderNumber: "1001",
        designKey: "bat",
        name: "Raelynn",
        backingColor: "Black",
        nameColor: "White",
        copies: 2,
        mesh: boxMesh(97, 63, 5),
      },
      {
        orderNumber: "1002",
        designKey: "tree",
        name: "Dillon",
        backingColor: "Red",
        nameColor: "Gold",
        copies: 1,
        mesh: boxMesh(82, 61, 5),
      },
      {
        orderNumber: "1003",
        designKey: "pt",
        name: "Morgan",
        backingColor: "White",
        nameColor: "White",
        copies: 1,
        mesh: boxMesh(80, 49, 5),
      },
    ], { projectSettings: PROJECT_SETTINGS, date: new Date("2026-12-14T12:00:00Z") });

    expect(totalPieces).toBe(4);
    expect(plates.map((p) => ({ name: p.name, backing: p.backingSlot, text: p.textSlot, swap: p.needsColorChange }))).toEqual([
      { name: "Black, White", backing: 2, text: 1, swap: true },
      { name: "Red, Gold", backing: 3, text: 4, swap: true },
      { name: "White, White", backing: 1, text: 1, swap: false },
    ]);

    const files = await readZipEntries(Buffer.from(await blob.arrayBuffer()));
    expect(files["[Content_Types].xml"]).toContain("3dmanufacturing-3dmodel+xml");
    expect(files["_rels/.rels"]).toContain('Target="/3D/3dmodel.model"');
    expect(files["3D/Objects/object_1.model"]).toBeDefined();
    expect(files["3D/Objects/object_2.model"]).toBeDefined();
    expect(files["3D/Objects/object_3.model"]).toBeDefined();
    // 2 copies of Raelynn reuse object_1.model instead of duplicating mesh XML
    expect(files["3D/Objects/object_4.model"]).toBeUndefined();

    // 3D/3dmodel.model has 4 <item> placements (2 for object 2, 1 each for objects 4 & 6)
    const buildItems = files["3D/3dmodel.model"].match(/<item /g) || [];
    expect(buildItems).toHaveLength(4);
    expect(files["3D/3dmodel.model"]).toContain("2.5");

    // model_settings.config has custom plate names and backing extruders
    const ms = files["Metadata/model_settings.config"];
    expect(ms).toContain('<metadata key="plater_name" value="Black, White"/>');
    expect(ms).toContain('<metadata key="plater_name" value="Red, Gold"/>');
    expect(ms).toContain('<metadata key="plater_name" value="White, White"/>');
    expect(ms).toContain('<metadata key="name" value="1001_bat_Raelynn"/>');
    expect(ms).toContain('<metadata key="extruder" value="2"/>');
    expect(ms).toContain('<metadata key="extruder" value="3"/>');
    expect(ms).toContain('<metadata key="extruder" value="1"/>');
    expect(ms).toContain('<metadata key="instance_id" value="1"/>');

    // custom_gcode_per_layer.xml switches at Layer 16 (top_z = 3.2) for plates 1 and 2, omits plate 3
    const cg = files["Metadata/custom_gcode_per_layer.xml"];
    expect(cg).toContain(`<plate_info id="1"/>\n<layer top_z="${COLOR_CHANGE_TOP_Z}" type="2" extruder="1" color="#FFFFFF" extra="" gcode="tool_change"/>`);
    expect(cg).toContain(`<plate_info id="2"/>\n<layer top_z="${COLOR_CHANGE_TOP_Z}" type="2" extruder="4" color="#F330F9" extra="" gcode="tool_change"/>`);
    expect(cg).not.toContain('<plate_info id="3"/>');

    // project_settings.config keeps user's X1C profile and sizes wipe_tower arrays to 3 plates
    const ps = JSON.parse(files["Metadata/project_settings.config"]);
    expect(ps.print_settings_id).toBe("0.20mm PLA Ironed");
    expect(ps.curr_bed_type).toBe("Supertack Plate");
    expect(ps.enable_prime_tower).toBe("0");
    expect(ps.wipe_tower_x).toHaveLength(3);
    expect(ps.wipe_tower_y).toHaveLength(3);

    // plate JSON metadata
    const p1 = JSON.parse(files["Metadata/plate_1.json"]);
    expect(p1.first_extruder).toBe(1); // 0-based slot 2 (Black)
    expect(p1.filament_ids).toEqual([0, 1]);
    expect(p1.bbox_objects).toHaveLength(2);
  });

  it("exports a real OpenCascade keychain printMesh into a centered, bed-flush 3MF", async () => {
    const builder = await nodeKeychainBuilder();
    const built = await builder.build("pt", "Morgan");
    const mesh = built.printMesh();
    const centered = centerMesh(mesh);
    expect(centered.depth).toBeCloseTo(5, 1);

    const { blob, plates } = await buildBambu3mf([
      {
        orderNumber: "4241446592",
        designKey: "pt",
        name: "Morgan",
        backingColor: "Black",
        nameColor: "White",
        copies: 1,
        mesh,
      },
    ], { projectSettings: PROJECT_SETTINGS });

    expect(plates).toHaveLength(1);
    const files = await readZipEntries(Buffer.from(await blob.arrayBuffer()));
    const objModel = files["3D/Objects/object_1.model"];
    expect(objModel).toContain("<vertex ");
    expect(objModel).toContain("<triangle ");
    // Bottom vertices sit at z = -2.5 so transform tz = 2.5 places the model flush at z = 0
    expect(objModel).toContain('z="-2.5"');
    expect(objModel).toContain('z="2.5"');
  }, 60_000);

  it("welds per-face OpenCascade vertices into a watertight manifold so letter counters stay open", async () => {
    const builder = await nodeKeychainBuilder();
    const built = await builder.build("name", "Chloe");
    const rawMesh = built.printMesh();
    const welded = centerMesh(rawMesh);

    // Welding must merge duplicate per-face seam vertices
    expect(welded.vertices.length).toBeLessThan(rawMesh.vertices.length);

    // Every directed edge (u -> v) must have an opposite twin (v -> u): 0 open edges
    const edges = new Map();
    for (let i = 0; i < welded.triangles.length; i += 3) {
      const a = welded.triangles[i], b = welded.triangles[i + 1], c = welded.triangles[i + 2];
      expect(a !== b && b !== c && c !== a).toBe(true);
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const key = `${u},${v}`;
        edges.set(key, (edges.get(key) || 0) + 1);
      }
    }
    let unpaired = 0;
    let sameDir = 0;
    for (const [key, count] of edges) {
      if (count > 1) sameDir++;
      const [u, v] = key.split(",");
      if (!edges.has(`${v},${u}`)) unpaired++;
    }
    expect(unpaired).toBe(0);
    expect(sameDir).toBe(0);
  }, 60_000);
});
