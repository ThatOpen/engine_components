import * as THREE from "three";

/**
 * The `three` namespace as an opaque value, to read the members that only
 * three's WebGPU build ships (`TSL`, `NodeMaterial`, `MeshBasicNodeMaterial`,
 * ...). Internal, not exported from the package.
 *
 * Read them as `threeWebGPU.TSL`, never as `THREE.TSL`: bundlers (webpack,
 * Turbopack, Rollup) check every static `THREE.X` against the exports of the
 * `three` they resolved, and with the classic build they reject the whole
 * module graph at build time, even though these members are only read on the
 * WebGPU path (#847). Passing the namespace through `Object()` makes it a
 * plain value to them, so nothing is checked and nothing changes at runtime:
 * `Object(namespace)` returns the very same namespace object.
 */
export const threeWebGPU: any = Object(THREE);
