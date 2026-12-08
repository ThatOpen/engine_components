// #886: outline proxies (Hoverer, VolumeMeasurement, the outline passes) draw their chunks from the tile's full index,
// in a buffer WebGPU can write (whole 4-byte words).
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { outlineIndex } from "./outline-index";

const tile = (userData: Record<string, unknown>, drawn: Uint16Array) => {
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(drawn, 1));
  Object.assign(geometry.userData, userData);
  return geometry;
};

describe("outlineIndex (#886)", () => {
  it("is the geometry's own index when there is no full one", () => {
    const geometry = tile({}, new Uint16Array([0, 1, 2]));
    expect(outlineIndex(geometry)).toBe(geometry.index);
  });

  it("addresses the full layout, not the compacted index drawn", () => {
    const full = new Uint16Array([0, 1, 2, 2, 3, 0]);
    const geometry = tile({ fullIndex: full, compactIndex: true }, new Uint16Array([2, 3, 0, 0, 0, 0]));
    const index = outlineIndex(geometry)!;
    expect(Array.from(index.array)).toEqual(Array.from(full));
    // One attribute per full array, shared by every proxy of the tile.
    expect(outlineIndex(geometry)).toBe(index);
  });

  it("pads an odd-length 16-bit index to whole 4-byte words, without drawing the spare entry", () => {
    const full = new Uint16Array([0, 1, 2]);
    const geometry = tile({ fullIndex: full }, full.slice());
    const index = outlineIndex(geometry)!;
    expect(index.array.byteLength % 4).toBe(0);
    expect(index.count).toBe(4);
    expect(Array.from(index.array).slice(0, 3)).toEqual([0, 1, 2]);
  });

  it("uses the padded full index fragments keeps for drawing, when there is one", () => {
    const drawn = new Uint16Array([0, 1, 2, 0]);
    const full = drawn.subarray(0, 3);
    const geometry = tile({ fullIndex: full, drawnIndex: drawn }, drawn.slice());
    expect(outlineIndex(geometry)!.array).toBe(drawn);
  });
});
