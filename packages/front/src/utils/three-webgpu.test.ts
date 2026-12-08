import * as fs from "fs";
import * as path from "path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { isThreeWebGPUBuild, threeWebGPUExport } from "./three-webgpu";
import * as composition from "../core/PostproductionRenderer/webgpu/composition/three-webgpu.mjs";

// The same helper, by name and shape, as the core's and the fragments
// library's: WebGPU-only three exports are read by name at runtime (#847).
// The test that no source reads them statically off the namespace is the
// core's `three-webgpu.test.ts`, which walks this package too.

const SOURCE = path.resolve(__dirname, "..");

function sourceFiles(dir: string, out: string[] = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (
      /\.(ts|mjs)$/.test(entry.name) &&
      !/\.(test|spec)\.ts$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(full);
    }
  }
  return out;
}

describe("front three-webgpu helpers", () => {
  for (const [label, helper] of [
    ["utils/three-webgpu.ts", { threeWebGPUExport, isThreeWebGPUBuild }],
    ["composition/three-webgpu.mjs", composition as any],
  ] as const) {
    it(`${label}: threeWebGPUExport(name) reads off three, undefined under the WebGL build`, () => {
      for (const name of ["TSL", "NodeMaterial", "PassNode", "RenderPipeline", "WebGPURenderer"]) {
        expect(helper.threeWebGPUExport(name)).toBe(
          (THREE as Record<string, unknown>)[name],
        );
        expect(helper.threeWebGPUExport(name)).toBeUndefined();
      }
      expect(helper.isThreeWebGPUBuild()).toBe(false);
    });
  }

  it("no source reads WebGPU-only members off an opaque namespace value any more", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SOURCE)) {
      const code = fs.readFileSync(file, "utf8");
      code.split("\n").forEach((line, index) => {
        if (/\bthreeWebGPU\b(?!Export)/.test(line) && !/^\s*(\/\/|\*)/.test(line)) {
          offenders.push(`${path.relative(SOURCE, file)}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
