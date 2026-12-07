// The `three` namespace as an opaque value, for the members only three's WebGPU build ships (`Node`, `PassNode`,
// `RenderPipeline`, `StorageTexture`, ...). Read them as `threeWebGPU.X`, never as `THREE.X`: bundlers check every
// static `THREE.X` against the exports of the `three` they resolved, and with the classic build they reject the whole
// module graph at build time, this lazy chunk included, although it only runs under WebGPU (#847). Through `Object()`
// the namespace is a plain value to them; at runtime it is the very same object.

import * as THREE from "three";

export const threeWebGPU = Object(THREE);
