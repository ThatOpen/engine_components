// WebGPU-only three exports (`Node`, `PassNode`, `RenderPipeline`, `StorageTexture`, ...) are read by name at
// runtime, never as static `THREE.X` members: bundlers check every static `THREE.X` against the exports of the
// `three` they resolved, and with the classic build they reject the whole module graph at build time, this lazy
// chunk included, although it only runs under WebGPU (#847). A key held in a variable leaves nothing for them to
// check, and under WebGL the read is plainly `undefined`. The same name and shape as `utils/three-webgpu.ts` and
// the core's and the fragments library's helpers.

import * as THREE from "three";

const namespace = Object(THREE);

/**
 * Returns a three export that only exists in three.webgpu, or `undefined` when `three` resolves to the classic
 * WebGL build.
 * @param {string} name
 */
export function threeWebGPUExport(name) {
  return namespace[name];
}

/** Whether `three` resolves to three.webgpu on this page (the app aliases `three` to `three/webgpu`). */
export function isThreeWebGPUBuild() {
  return typeof threeWebGPUExport("WebGPURenderer") === "function";
}
