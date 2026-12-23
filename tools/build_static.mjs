import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPublicAppConfigScript } from "./app_config.mjs";
import { loadEnvFile } from "./env_file.mjs";

const root = process.cwd();
const dist = join(root, "dist");
loadEnvFile({ cwd: root });

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

for (const entry of ["index.html", "404.html", "privacy.html", "src", "public"]) {
  cpSync(join(root, entry), join(dist, entry), { recursive: true });
}

for (const browserDependency of [
  "node_modules/@supabase/supabase-js/dist/umd/supabase.js",
  // 3D keychain engine, loaded by src/keychains/keychain-worker.js
  "node_modules/replicad/dist",
  "node_modules/replicad-opencascadejs/dist/replicad_single.js",
  "node_modules/replicad-opencascadejs/dist/replicad_single.wasm",
  "node_modules/geos-wasm/build/package/geos.esm.js",
  "node_modules/geos-wasm/build/package/helpers/geos.helpers.esm.js",
  "node_modules/opentype.js/dist/opentype.module.js",
  // 3D viewer, loaded on first open by src/keychains/keychain-viewer.js
  "node_modules/three/build/three.module.js",
  "node_modules/three/build/three.core.js",
  "node_modules/three/examples/jsm/controls/OrbitControls.js",
]) {
  cpSync(join(root, browserDependency), join(dist, browserDependency), { recursive: true });
}

writeFileSync(join(dist, "app-config.js"), buildPublicAppConfigScript(), "utf8");
