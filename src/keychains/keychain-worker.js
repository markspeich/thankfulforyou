// Web Worker that builds 3D keychain STEP files off the page's main thread.
// Message in:  { id, design, name, output: "step" | "mesh" | "print-mesh" }
// Message out: { id, ok: true, step: ArrayBuffer, fontScale, squeeze }
//          or  { id, ok: true, mesh: { vertices, normals, triangles, lines }, bbox }
//          or  { id, ok: true, mesh: { vertices, triangles }, bbox }
//          or  { id, ok: false, error: { name, message, character } }
import * as replicad from "/node_modules/replicad/dist/replicad.js";
import opencascade from "/node_modules/replicad-opencascadejs/dist/replicad_single.js";
import initGeosJs from "/node_modules/geos-wasm/build/package/geos.esm.js";
import * as geosHelpers from "/node_modules/geos-wasm/build/package/helpers/geos.helpers.esm.js";
import opentype from "/node_modules/opentype.js/dist/opentype.module.js";
import { createKeychainBuilder } from "./keychain-designs.js";

const ASSET_DIRS = { font: "fonts", template: "templates" };
let builderPromise = null;

function builder() {
  builderPromise ??= (async () => {
    const [oc, geos] = await Promise.all([
      opencascade({ locateFile: (file) => `/node_modules/replicad-opencascadejs/dist/${file}` }),
      initGeosJs(),
    ]);
    replicad.setOC(oc);
    return createKeychainBuilder({ replicad, oc, geos, geosHelpers, opentype }, async (kind, name) => {
      const response = await fetch(`/public/keychains/${ASSET_DIRS[kind]}/${encodeURIComponent(name)}`);
      if (!response.ok) throw new Error(`Could not load keychain ${kind} "${name}" (HTTP ${response.status}).`);
      return response.arrayBuffer();
    });
  })();
  builderPromise.catch(() => {
    builderPromise = null; // let the next request retry a failed engine load
  });
  return builderPromise;
}

// The last few built keychains, so viewing one and then downloading it (or
// viewing it again) does not rebuild it.
const CACHE_SIZE = 6;
const cache = new Map();

async function buildCached(design, name) {
  const key = `${design}\n${name}`;
  let entry = cache.get(key);
  if (entry) {
    cache.delete(key);
  } else {
    entry = (await builder()).build(design, name);
    entry.catch(() => cache.delete(key));
  }
  cache.set(key, entry); // most recent last
  while (cache.size > CACHE_SIZE) {
    const [oldKey, oldEntry] = cache.entries().next().value;
    cache.delete(oldKey);
    oldEntry.then((result) => result.body?.delete?.(), () => {});
  }
  return entry;
}

self.addEventListener("message", async ({ data }) => {
  const { id, design, name, output } = data || {};
  try {
    const result = await buildCached(design, name);
    if (output === "mesh") {
      const mesh = result.mesh();
      self.postMessage({ id, ok: true, mesh, bbox: result.bbox },
        [mesh.vertices.buffer, mesh.normals.buffer, mesh.triangles.buffer, mesh.lines.buffer]);
      return;
    }
    if (output === "print-mesh") {
      const mesh = result.printMesh();
      self.postMessage({ id, ok: true, mesh, bbox: result.bbox },
        [mesh.vertices.buffer, mesh.triangles.buffer]);
      return;
    }
    const step = await result.step().arrayBuffer();
    self.postMessage({ id, ok: true, step, fontScale: result.fontScale, squeeze: result.squeeze ?? 1 }, [step]);
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: {
        name: error?.name || "Error",
        message: error?.message || String(error),
        character: error?.character,
      },
    });
  }
});
