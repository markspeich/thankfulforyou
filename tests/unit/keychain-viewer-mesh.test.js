// The 3D viewer's mesh must cover the same keychain the STEP file holds.
import { describe, expect, it } from "vitest";
import { nodeKeychainBuilder } from "./helpers/keychain-node-libs.js";

describe("keychain mesh for the 3D viewer", () => {
  it("meshes the built keychain into transferable triangles and edge lines", async () => {
    const builder = await nodeKeychainBuilder();
    const result = await builder.build("ghost_bow", "Sarah");
    const mesh = result.mesh();

    expect(mesh.vertices).toBeInstanceOf(Float32Array);
    expect(mesh.normals).toBeInstanceOf(Float32Array);
    expect(mesh.triangles).toBeInstanceOf(Uint32Array);
    expect(mesh.lines).toBeInstanceOf(Float32Array);
    expect(mesh.triangles.length % 3).toBe(0);
    expect(mesh.triangles.length).toBeGreaterThan(300);
    expect(mesh.normals.length).toBe(mesh.vertices.length);
    expect(mesh.lines.length % 6).toBe(0);
    expect(Math.max(...mesh.triangles)).toBeLessThan(mesh.vertices.length / 3);

    // The mesh spans the solid's bounding box (within the mesh tolerance).
    const size = [0, 1, 2].map((axis) => {
      let min = Infinity;
      let max = -Infinity;
      for (let i = axis; i < mesh.vertices.length; i += 3) {
        min = Math.min(min, mesh.vertices[i]);
        max = Math.max(max, mesh.vertices[i]);
      }
      return max - min;
    });
    size.forEach((v, i) => expect(Math.abs(v - result.bbox[i])).toBeLessThan(0.1));
  }, 60_000);
});
