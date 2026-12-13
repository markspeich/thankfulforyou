// Web Worker that builds 3D keychain STEP files off the page's main thread.
// Message in:  { id, design, name }
// Message out: { id, ok: true, step: ArrayBuffer, fontScale, squeeze }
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

self.addEventListener("message", async ({ data }) => {
  const { id, design, name } = data || {};
  try {
    const result = await (await builder()).build(design, name);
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
