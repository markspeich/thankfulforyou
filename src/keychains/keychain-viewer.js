// Popup 3D viewer for one keychain. three.js loads only when the viewer
// first opens, so it adds nothing to page load. ("three" resolves through
// the import map in index.html.)

const VIEW_TILT = 0.6; // how far the camera leans toward the keychain's bottom edge

let threePromise = null;
function loadThree() {
  threePromise ??= Promise.all([
    import("three"),
    import("three/addons/controls/OrbitControls.js"),
  ]).then(([THREE, { OrbitControls }]) => ({ THREE, OrbitControls }));
  threePromise.catch(() => {
    threePromise = null; // retry on the next open
  });
  return threePromise;
}

let dialog = null;
let view = null; // the open scene, disposed on close
let openToken = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function ensureDialog() {
  if (dialog) return dialog;
  dialog = element("dialog", "keychain-viewer-dialog");
  dialog.setAttribute("aria-labelledby", "keychainViewerTitle");
  dialog.innerHTML = `
    <div class="confirmation-dialog-card keychain-viewer-card">
      <header class="confirmation-dialog-header">
        <div>
          <p class="confirmation-dialog-eyebrow">3D Preview</p>
          <h2 id="keychainViewerTitle"></h2>
          <p class="keychain-viewer-subtitle"></p>
        </div>
        <button class="confirmation-dialog-close" type="button" data-viewer-close aria-label="Close 3D preview">
          <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <div class="keychain-viewer-stage">
        <div class="keychain-viewer-status" role="status" aria-live="polite">
          <span class="keychain-viewer-spinner" aria-hidden="true"></span>
          <span class="keychain-viewer-status-text"></span>
        </div>
        <p class="keychain-viewer-error" role="alert" hidden></p>
      </div>
      <p class="keychain-viewer-hint">Drag to rotate, scroll to zoom, right-drag to pan.</p>
      <div class="confirmation-dialog-actions">
        <span class="keychain-viewer-size"></span>
        <button class="confirmation-dialog-button confirmation-dialog-cancel" type="button" data-viewer-reset disabled>Reset View</button>
        <button class="confirmation-dialog-button confirmation-dialog-confirm" type="button" data-viewer-close>Close</button>
      </div>
    </div>`;
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target.closest("[data-viewer-close]")) dialog.close();
    else if (event.target.closest("[data-viewer-reset]")) view?.reset();
  });
  dialog.addEventListener("close", () => {
    openToken++; // ignore a build that finishes after closing
    disposeView();
  });
  document.body.append(dialog);
  return dialog;
}

function disposeView() {
  if (!view) return;
  view.dispose();
  view = null;
}

function setStatus(text) {
  const status = dialog.querySelector(".keychain-viewer-status");
  status.hidden = !text;
  dialog.querySelector(".keychain-viewer-status-text").textContent = text || "";
}

function setError(message) {
  const error = dialog.querySelector(".keychain-viewer-error");
  error.hidden = !message;
  error.textContent = message ? `Error: ${message}` : "";
}

/** three.js geometries for replicad's mesh (typed arrays from the worker). */
function geometriesFor(THREE, mesh) {
  const faces = new THREE.BufferGeometry();
  faces.setIndex(new THREE.BufferAttribute(mesh.triangles, 1));
  faces.setAttribute("position", new THREE.BufferAttribute(mesh.vertices, 3));
  if (mesh.normals.length) faces.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
  else faces.computeVertexNormals();
  faces.computeBoundingSphere();
  const lines = new THREE.BufferGeometry();
  lines.setAttribute("position", new THREE.BufferAttribute(mesh.lines, 3));
  return { faces, lines };
}

function createView({ THREE, OrbitControls }, stage, mesh) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.className = "keychain-viewer-canvas";
  stage.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3f1ec);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10_000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 1.6));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
  keyLight.position.set(0.4, 0.6, 1);
  camera.add(keyLight); // the light follows the camera so the face stays lit
  scene.add(camera);

  const geometry = geometriesFor(THREE, mesh);
  const body = new THREE.Mesh(geometry.faces, new THREE.MeshStandardMaterial({
    color: 0xd9dde3, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }));
  const edges = new THREE.LineSegments(geometry.lines, new THREE.LineBasicMaterial({ color: 0x3a3f47 }));
  scene.add(body, edges);

  const sphere = geometry.faces.boundingSphere;
  const controls = new OrbitControls(camera, renderer.domElement);
  const render = () => renderer.render(scene, camera);
  controls.addEventListener("change", render);

  function reset() {
    // Face-on to the keychain's top (+Z), tilted a little so the depth shows.
    // Fit to the narrower of the vertical and horizontal fields of view, so
    // wide names are not clipped in a tall (portrait) window.
    const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
    const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
    const distance = sphere.radius / Math.sin(Math.min(halfV, halfH)) * 1.05;
    const direction = new THREE.Vector3(0, -VIEW_TILT, 1).normalize();
    camera.up.set(0, 1, 0);
    camera.position.copy(sphere.center).addScaledVector(direction, distance);
    camera.near = distance / 100;
    camera.far = distance * 10;
    camera.updateProjectionMatrix();
    controls.target.copy(sphere.center);
    controls.update();
    render();
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = stage;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  resize();
  reset();

  return {
    reset,
    dispose() {
      observer.disconnect();
      controls.dispose();
      geometry.faces.dispose();
      geometry.lines.dispose();
      body.material.dispose();
      edges.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss(); // free the WebGL context right away
      renderer.domElement.remove();
    },
  };
}

/**
 * Opens the viewer and shows the keychain that load() builds.
 * options: { title, subtitle, load(): Promise<{ mesh, bbox }> }
 */
export async function openKeychainViewer({ title, subtitle, load }) {
  ensureDialog();
  disposeView();
  const token = ++openToken;
  dialog.querySelector("#keychainViewerTitle").textContent = title;
  dialog.querySelector(".keychain-viewer-subtitle").textContent = subtitle || "";
  dialog.querySelector(".keychain-viewer-size").textContent = "";
  const resetButton = dialog.querySelector("[data-viewer-reset]");
  resetButton.disabled = true;
  setError("");
  setStatus("Building the 3D preview. The first build also loads the 3D engine...");
  if (!dialog.open) dialog.showModal();
  dialog.querySelector(".confirmation-dialog-confirm").focus();

  try {
    const [three, { mesh, bbox }] = await Promise.all([loadThree(), load()]);
    if (token !== openToken) return;
    view = createView(three, dialog.querySelector(".keychain-viewer-stage"), mesh);
    setStatus("");
    resetButton.disabled = false;
    if (bbox) dialog.querySelector(".keychain-viewer-size").textContent = `${bbox.map((v) => v.toFixed(1)).join(" × ")} mm`;
  } catch (error) {
    if (token !== openToken) return;
    dialog.querySelector(".keychain-viewer-canvas")?.remove(); // from a view that failed to start
    setStatus("");
    const message = error?.message || "The 3D preview could not be shown.";
    setError(error?.isNameProblem
      ? `${message} Fix the name or design on the item, then preview again.`
      : `${message} Close this preview and try again. If it keeps failing, reload the page.`);
  }
}
