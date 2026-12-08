import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { localClippingPlanesOf, syncLocalClippingPlanes } from "./local-clipping";

// #838: the edge, AO and gloss passes draw with materials of their own, which only global planes reached.
describe("local clipping planes on a pass's material", () => {
  const local = Object.assign(new THREE.Plane(new THREE.Vector3(0, -1, 0), 1), { isLocal: true });
  const global = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);

  it("takes only the renderer's local planes", () => {
    expect(localClippingPlanesOf({ clippingPlanes: [global, local] })).toEqual([local]);
    expect(localClippingPlanesOf({ clippingPlanes: [global] })).toBeNull();
    expect(localClippingPlanesOf(undefined)).toBeNull();
  });

  it("sets them on the material, and clears them when they go", () => {
    const material = new THREE.ShaderMaterial({ clipping: true });
    syncLocalClippingPlanes(material, [local]);
    expect(material.clippingPlanes).toEqual([local]);
    const kept = material.clippingPlanes;
    syncLocalClippingPlanes(material, [local]);
    expect(material.clippingPlanes).toBe(kept); // unchanged list: not rewritten (no recompile)
    syncLocalClippingPlanes(material, null);
    expect(material.clippingPlanes).toBeNull();
  });
});
