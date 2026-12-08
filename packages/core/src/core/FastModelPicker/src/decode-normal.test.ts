import { describe, expect, it } from "vitest";
import { decodeNormal } from "./fast-model-picker";

// The normal is written as `normal * 0.5 + 0.5` into an 8-bit target, so a
// zero component lands on 127 or 128 and decodes to about +-0.0039. A face
// that points straight up then came back tilted by about 0.2 degrees, and a
// clipping plane created on it was tilted too.
describe("decodeNormal", () => {
  const pixel = (r: number, g: number, b: number) =>
    new Uint8Array([r, g, b, 255]);

  it("returns axis-aligned normals exactly", () => {
    expect(decodeNormal(pixel(128, 0, 128))?.toArray()).toEqual([0, -1, 0]);
    expect(decodeNormal(pixel(127, 255, 127))?.toArray()).toEqual([0, 1, 0]);
    expect(decodeNormal(pixel(255, 128, 127))?.toArray()).toEqual([1, 0, 0]);
  });

  it("keeps oblique normals as they were", () => {
    const n = decodeNormal(pixel(218, 218, 128))!;
    expect(n.x).toBeCloseTo(Math.SQRT1_2, 2);
    expect(n.y).toBeCloseTo(Math.SQRT1_2, 2);
    expect(Math.abs(n.z)).toBe(0);
    const tilted = decodeNormal(pixel(140, 20, 128))!;
    expect(tilted.x).toBeGreaterThan(0.05);
  });

  it("returns null over empty space", () => {
    expect(decodeNormal(new Uint8Array([0, 0, 0, 0]))).toBeNull();
  });
});
