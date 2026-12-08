import * as fs from "fs";
import * as path from "path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { isThreeWebGPUBuild, threeWebGPUExport } from "./three-webgpu";

// Members only three's WebGPU build exports. A static `THREE.X` read of any of
// them makes webpack and Turbopack refuse to build an app that resolves the
// classic `three` (#847): they must be read through `threeWebGPUExport`, the
// same helper the fragments library uses.
const WEBGPU_ONLY = [
  "TSL",
  "Node",
  "NodeUpdateType",
  "NodeMaterial",
  "MeshBasicNodeMaterial",
  "MeshStandardNodeMaterial",
  "PointsNodeMaterial",
  "LineBasicNodeMaterial",
  "Line2NodeMaterial",
  "SpriteNodeMaterial",
  "StorageTexture",
  "StorageBufferAttribute",
  "StorageInstancedBufferAttribute",
  "RenderPipeline",
  "PostProcessing",
  "PassNode",
  "MRTNode",
  "OutputStructNode",
  "BlendMode",
  "MaterialBlending",
  "WebGPURenderer",
  "QuadMesh",
];

const PACKAGES = path.resolve(__dirname, "../../..");
const SOURCES = [
  path.join(PACKAGES, "core", "src"),
  path.join(PACKAGES, "front", "src"),
];

function sourceFiles(dir: string, out: string[] = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      sourceFiles(full, out);
    } else if (
      /\.(ts|js|mjs)$/.test(entry.name) &&
      !/\.(test|spec)\.ts$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts") &&
      entry.name !== "example.ts"
    ) {
      out.push(full);
    }
  }
  return out;
}

function withoutComments(code: string) {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("threeWebGPUExport", () => {
  it("reads the member off the three namespace, undefined under the WebGL build", () => {
    for (const name of ["TSL", "NodeMaterial", "MeshBasicNodeMaterial", "WebGPURenderer"] as const) {
      expect(threeWebGPUExport(name)).toBe((THREE as Record<string, unknown>)[name]);
      expect(threeWebGPUExport(name)).toBeUndefined();
    }
    expect(isThreeWebGPUBuild()).toBe(false);
  });

  it("no source reads a WebGPU-only member statically off the three namespace", () => {
    const names = WEBGPU_ONLY.join("|");
    const member = new RegExp(
      `\\b(?:THREE|THREE_NS)(?:\\s+as\\s+any\\))?\\.(${names})\\b`,
    );
    const destructure = new RegExp(
      `\\{[^}]*\\b(${names})\\b[^}]*\\}\\s*=\\s*\\(?\\s*(?:THREE|THREE_NS)\\b(?!\\.)`,
    );
    const offenders: string[] = [];
    for (const root of SOURCES) {
      if (!fs.existsSync(root)) continue;
      for (const file of sourceFiles(root)) {
        const code = withoutComments(fs.readFileSync(file, "utf8"));
        // Only modules that import the namespace can read off it.
        if (!/import\s+\*\s+as\s+\w+\s+from\s+["']three["']/.test(code)) {
          continue;
        }
        const lines = code.split("\n");
        lines.forEach((line, index) => {
          // Type positions (`: THREE.X`) are erased and harmless, but none of
          // these names are types in classic three anyway.
          if (member.test(line) || destructure.test(line)) {
            offenders.push(
              `${path.relative(PACKAGES, file)}:${index + 1}: ${line.trim()}`,
            );
          }
        });
      }
    }
    expect(offenders).toEqual([]);
  });
});
