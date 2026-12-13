// Loads the keychain geometry libraries in Node, for tests and scripts.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as replicad from "replicad";
import opencascade from "replicad-opencascadejs";
import initGeosJs from "geos-wasm";
import * as geosHelpers from "geos-wasm/helpers";
import opentype from "opentype.js";
import { createKeychainBuilder } from "../../../src/keychains/keychain-designs.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
let builderPromise = null;

export function nodeKeychainBuilder() {
  builderPromise ??= (async () => {
    const [oc, geos] = await Promise.all([opencascade(), initGeosJs()]);
    replicad.setOC(oc);
    return createKeychainBuilder(
      { replicad, oc, geos, geosHelpers, opentype },
      async (kind, name) => {
        const dir = kind === "font" ? "fonts" : "templates";
        const buf = await readFile(join(root, "public", "keychains", dir, name));
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      },
    );
  })();
  return builderPromise;
}
