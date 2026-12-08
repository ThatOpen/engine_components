import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";

// The WebGPU build, as an application under `mode: "webgpu"` resolves `three`.
vi.mock("three", async () => import("three/webgpu"));
import {
  matchDrawnMaterial,
  newDepthNodeMaterial,
  newIdNodeMaterial,
  newNormalNodeMaterial,
} from "./picker-node-materials";

// WebGPU: as a scene override, three copies each mesh's `transparent` onto the pick material. Blended, the depth
// output lost its alpha (the depth itself, tiny with a reversed depth buffer) and castRay returned null.
describe("WebGPU pick materials", () => {
  it("are never blended", () => {
    for (const make of [newIdNodeMaterial, newDepthNodeMaterial, newNormalNodeMaterial]) {
      const material = make();
      material.transparent = true;
      expect(material.blending).toBe(THREE.NoBlending);
    }
  });
});

// #879 under WebGPU: the pick saw the back faces the colour pass culls and the coplanar face polygon offset hides.
describe("WebGPU pick material per drawn mesh", () => {
  it("takes the drawn material's faces and polygon offset", () => {
    const pick = newDepthNodeMaterial();
    const drawn = new THREE.MeshBasicMaterial({ side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
    matchDrawnMaterial(pick, drawn);
    expect(pick.side).toBe(THREE.FrontSide);
    expect([pick.polygonOffset, pick.polygonOffsetFactor, pick.polygonOffsetUnits]).toEqual([true, 1, 2]);
    matchDrawnMaterial(pick, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    expect(pick.side).toBe(THREE.DoubleSide);
    expect([pick.polygonOffset, pick.polygonOffsetFactor, pick.polygonOffsetUnits]).toEqual([false, 0, 0]);
  });
});
