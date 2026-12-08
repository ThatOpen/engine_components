import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";

// The WebGPU build, as an application under `mode: "webgpu"` resolves `three`.
vi.mock("three", async () => import("three/webgpu"));
import {
  newDepthNodeMaterial,
  newIdNodeMaterial,
  newNormalNodeMaterial,
} from "./picker-node-materials";
import { pickMaterialFor, type PickMaterialTwins } from "./pick-material-twins";

// WebGPU: blended, the depth output lost its alpha (the depth itself, tiny with a reversed depth buffer) and castRay returned null.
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
  it("is the pass itself, or its twin on the drawn material's faces and polygon offset", () => {
    const twins: PickMaterialTwins = new Map();
    const pass = newIdNodeMaterial();
    const drawn = new THREE.MeshBasicMaterial({ side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
    const twin = pickMaterialFor(twins, pass, drawn);
    expect(twin).not.toBe(pass);
    expect(twin.side).toBe(THREE.FrontSide);
    expect([twin.polygonOffset, twin.polygonOffsetFactor, twin.polygonOffsetUnits]).toEqual([true, 1, 2]);
    // The same shader, never blended, and the uniforms the picker writes on the pass.
    expect((twin as any).fragmentNode).toBe((pass as any).fragmentNode);
    expect(twin.blending).toBe(THREE.NoBlending);
    expect((twin as THREE.ShaderMaterial).uniforms).toBe(pass.uniforms);
    // Made once, and the pass is untouched.
    expect(pickMaterialFor(twins, pass, drawn)).toBe(twin);
    expect([pass.side, pass.polygonOffset]).toEqual([THREE.DoubleSide, false]);
    // A double-sided mesh without polygon offset is drawn with the pass itself.
    expect(pickMaterialFor(twins, pass, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))).toBe(pass);
  });
});
