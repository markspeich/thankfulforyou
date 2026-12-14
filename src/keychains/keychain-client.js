// Page-side client for the keychain worker. Builds run one at a time.

export class KeychainBuildError extends Error {
  constructor({ name, message, character }) {
    super(message);
    this.name = name || "KeychainBuildError";
    this.character = character;
    /** True when editing the name can fix it (missing character, does not fit). */
    this.isNameProblem = name === "MissingCharacterError" || name === "KeychainFitError";
  }
}

let worker = null;
let nextId = 1;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./keychain-worker.js", import.meta.url), { type: "module" });
  worker.addEventListener("message", ({ data }) => {
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.ok) entry.resolve(data);
    else entry.reject(new KeychainBuildError(data.error));
  });
  worker.addEventListener("error", (event) => {
    const error = new KeychainBuildError({ message: event.message || "The 3D model engine stopped unexpectedly." });
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
    worker.terminate();
    worker = null; // a new worker starts on the next build
  });
  return worker;
}

function request(design, name, output) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, design, name, output });
  });
}

/** Builds one keychain. Resolves { step: ArrayBuffer, fontScale, squeeze }. */
export function buildKeychainStep(design, name) {
  return request(design, name, "step");
}

/**
 * Builds one keychain for the 3D viewer. Resolves
 * { mesh: { vertices, normals, triangles, lines }, bbox: [w, h, d] }.
 */
export function buildKeychainMesh(design, name) {
  return request(design, name, "mesh");
}

/**
 * Builds one high-resolution keychain mesh for Bambu Studio 3MF export.
 * Resolves { mesh: { vertices, triangles }, bbox: [w, h, d] }.
 */
export function buildKeychainPrintMesh(design, name) {
  return request(design, name, "print-mesh");
}
