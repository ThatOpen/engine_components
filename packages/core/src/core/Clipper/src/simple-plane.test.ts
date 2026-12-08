// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { Components, World } from "../../../index";
import { loadSourceBundle } from "../../../../tests/source-bundle";

// Needs the real `Components` (the plane reads the Clipper): see `loadSourceBundle`.
const OBC = await loadSourceBundle();

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Enough of a world for a plane: a renderer, a camera and a scene. */
const fakeWorld = () =>
  ({
    isDisposing: false,
    renderer: {
      setPlane: vi.fn(),
      three: { domElement: document.createElement("canvas") },
    },
    camera: { three: new THREE.PerspectiveCamera(), controls: null },
    scene: { three: new THREE.Scene() },
  }) as unknown as World;

/** The helper's local Z axis, the axis the transform controls drag along. */
const helperZ = (helper: THREE.Object3D) => {
  helper.updateMatrixWorld(true);
  const e = helper.matrixWorld.elements;
  return V(e[8], e[9], e[10]).normalize();
};

describe("SimplePlane.setFromNormalAndCoplanarPoint (#885)", () => {
  let components: Components;

  const newPlane = (origin: THREE.Vector3, normal: THREE.Vector3) =>
    new OBC.SimplePlane(
      components,
      fakeWorld(),
      origin,
      normal,
      new THREE.MeshBasicMaterial(),
    );

  beforeEach(() => {
    components = new OBC.Components();
  });

  afterEach(() => {
    components.dispose();
  });

  it("keeps the helper aligned with a new normal of (1, 0, 0)", () => {
    const plane = newPlane(V(5, 2, 5), V(0, 0, 1));
    plane.setFromNormalAndCoplanarPoint(V(1, 0, 0), V(3, 0, 0));
    expect(helperZ(plane.helper).angleTo(V(1, 0, 0))).toBeLessThan(1e-6);
    expect(plane.three.normal.toArray()).toEqual([1, 0, 0]);
  });

  it("never writes into the vectors it was given", () => {
    const n = V(0, 0, 1);
    const p = V(1, 1, 1);
    const plane = newPlane(p, n);
    expect(plane.normal).not.toBe(n);
    expect(plane.origin).not.toBe(p);
    plane.setFromNormalAndCoplanarPoint(V(0, 1, 0), V(2, 2, 2));
    expect(n.toArray()).toEqual([0, 0, 1]);
    expect(p.toArray()).toEqual([1, 1, 1]);
  });

  it("accepts its own normal as the new normal", () => {
    const plane = newPlane(V(0, 0, 0), V(0, 1, 0));
    plane.setFromNormalAndCoplanarPoint(plane.normal, V(0, 2, 0));
    expect(plane.normal.toArray()).toEqual([0, 1, 0]);
    // three's lookAt nudges a direction parallel to the object's up (Y) by
    // 1e-4 to stay defined, so this case is aligned to within that.
    expect(helperZ(plane.helper).angleTo(V(0, 1, 0))).toBeLessThan(1e-3);
  });
});
