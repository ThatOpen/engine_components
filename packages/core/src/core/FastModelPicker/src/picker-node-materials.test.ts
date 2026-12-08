import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";

// The WebGPU build, as an application under `mode: "webgpu"` resolves `three`.
vi.mock("three", async () => import("three/webgpu"));
import {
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
