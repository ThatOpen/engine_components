import * as THREE from "three";

// WEBGPU-ONLY SYMBOLS ARE READ BY NAME AT RUNTIME, NEVER AS STATIC MEMBERS OF THE NAMESPACE (#847).
//
// `TSL`, `NodeMaterial`, `MeshBasicNodeMaterial` and the rest only exist when the app aliases `three` to
// `three/webgpu`. Written as `THREE.TSL`, the access is a static named-export read, and bundlers that validate
// those at link time (webpack, Turbopack, Rollup) reject the WebGL build of three before any runtime guard can
// run. Reading them through a key held in a variable leaves nothing for the bundler to validate, and the result
// is exactly what the guards expect: `undefined` under WebGL. The same helper, with the same name and shape, as
// the fragments library's, so both libraries read these symbols the same way. Internal, not exported from the
// package.

const namespace: Record<string, any> = Object(THREE);

/** Names of the three exports that only the three.webgpu build has, as this package reads them. */
export type ThreeWebGPUExport =
  | "TSL"
  | "NodeMaterial"
  | "MeshBasicNodeMaterial"
  | "WebGPURenderer";

/**
 * Returns a three export that only exists in three.webgpu, or `undefined`
 * when `three` resolves to the classic WebGL build.
 */
export function threeWebGPUExport(name: ThreeWebGPUExport): any {
  return namespace[name];
}

/**
 * Whether `three` resolves to three.webgpu on this page (the app aliases
 * `three` to `three/webgpu`).
 */
export function isThreeWebGPUBuild() {
  return typeof threeWebGPUExport("WebGPURenderer") === "function";
}
