// Renders one still picture of each 3D keychain design for the 3D Printed
// Batch page, so the page can show the design without loading the 3D engine.
// Run after adding or changing a design:  node tools/render_keychain_snapshots.mjs
// Writes public/keychains/snapshots/<design key>.webp.
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright";
import { KEYCHAIN_DESIGN_KEYS } from "../src/keychains/keychain-designs.js";

export const SNAPSHOT_SAMPLE_NAME = "Sarah";
const root = process.cwd();
const outDir = join(root, "public/keychains/snapshots");
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".html": "text/html" };

const PAGE = `<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js"}}</script>
<script type="module">
import * as THREE from "three";
import { buildKeychainMesh } from "/src/keychains/keychain-client.js";
const VIEW_TILT = 0.6; // same camera as the View 3D popup
window.renderSnapshot = async (design, name, width, height) => {
  const { mesh } = await buildKeychainMesh(design, name);
  const canvas = document.createElement("canvas");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height, false);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3f1ec);
  const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 10000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 1.6));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
  keyLight.position.set(0.4, 0.6, 1);
  camera.add(keyLight);
  scene.add(camera);
  const faces = new THREE.BufferGeometry();
  faces.setIndex(new THREE.BufferAttribute(mesh.triangles, 1));
  faces.setAttribute("position", new THREE.BufferAttribute(mesh.vertices, 3));
  if (mesh.normals.length) faces.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
  else faces.computeVertexNormals();
  faces.computeBoundingSphere();
  const lines = new THREE.BufferGeometry();
  lines.setAttribute("position", new THREE.BufferAttribute(mesh.lines, 3));
  scene.add(new THREE.Mesh(faces, new THREE.MeshStandardMaterial({ color: 0xd9dde3, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
  scene.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: 0x3a3f47 })));
  const sphere = faces.boundingSphere;
  const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
  const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
  const distance = sphere.radius / Math.sin(Math.min(halfV, halfH)) * 1.02;
  camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(0, -VIEW_TILT, 1).normalize(), distance);
  camera.near = distance / 100;
  camera.far = distance * 10;
  camera.updateProjectionMatrix();
  camera.lookAt(sphere.center);
  renderer.render(scene, camera);
  const url = canvas.toDataURL("image/webp", 0.86);
  renderer.dispose();
  return url;
};
window.ready = true;
</script>`;

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path === "/snapshot.html") {
    res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    return;
  }
  const file = normalize(join(root, path));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  let body;
  try {
    body = readFileSync(file);
  } catch {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }).end(body);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
try {
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error(error));
  await page.goto(`http://127.0.0.1:${server.address().port}/snapshot.html`);
  await page.waitForFunction(() => window.ready);
  mkdirSync(outDir, { recursive: true });
  for (const key of KEYCHAIN_DESIGN_KEYS) {
    const dataUrl = await page.evaluate(([design, name]) => window.renderSnapshot(design, name, 480, 320), [key, SNAPSHOT_SAMPLE_NAME]);
    const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
    writeFileSync(join(outDir, `${key}.webp`), bytes);
    console.log(`${key}.webp  ${(bytes.length / 1024).toFixed(1)} KB`);
  }
} finally {
  await browser.close();
  server.close();
}
