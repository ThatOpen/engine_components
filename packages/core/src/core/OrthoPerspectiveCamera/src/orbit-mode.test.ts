import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { OrbitMode } from "./orbit-mode";

/** Enough of an OrthoPerspectiveCamera for the orbit mode. */
const fakeCamera = (limits: { min?: number; max?: number } = {}) => ({
  orbitMinDistance: limits.min ?? 1,
  orbitMaxDistance: limits.max ?? 300,
  three: new THREE.PerspectiveCamera(),
  controls: {
    minDistance: 0,
    maxDistance: 0,
    distance: 0,
    truckSpeed: 0,
    getPosition: (target: THREE.Vector3) => target.set(0, 0, 10),
    moveTo: () => {},
  },
});

describe("OrbitMode distance limits (#770)", () => {
  it("keeps 1..300 by default", () => {
    const camera = fakeCamera();
    // eslint-disable-next-line no-new
    new OrbitMode(camera as any);
    expect(camera.controls.minDistance).toBe(1);
    expect(camera.controls.maxDistance).toBe(300);
  });

  it("applies the camera's limits, unlimited zoom out included", () => {
    const camera = fakeCamera({ min: 0.1, max: Infinity });
    const mode = new OrbitMode(camera as any);
    expect(camera.controls.maxDistance).toBe(Infinity);
    camera.controls.maxDistance = 5;
    mode.set(true);
    expect(camera.controls.minDistance).toBe(0.1);
    expect(camera.controls.maxDistance).toBe(Infinity);
  });
});
