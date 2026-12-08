import * as THREE from "three";

/**
 * Full-layout index attributes, one per fragments index array. Fragments may
 * rewrite a tile's GPU index in place to pack its visible runs into one draw
 * call (`userData.compactIndex`), keeping the original layout in
 * `userData.fullIndex`. Outline chunks are offsets into that original layout,
 * so a proxy drawing them through the packed index would outline other items'
 * triangles.
 */
const fullIndices = new WeakMap<ArrayLike<number>, THREE.BufferAttribute>();

/**
 * The full layout in whole 4-byte words: WebGPU writes a buffer only in whole
 * words, so a 16-bit index of odd length gets one spare entry. The spare entry
 * is never drawn: proxies draw their chunks, and an incomplete triangle at the
 * end of a range is dropped. Fragments may keep such an array itself
 * (`userData.drawnIndex`, the full layout padded the same way); then that one
 * is shared and nothing is copied. An even-length array is shared as is.
 */
function drawableFullIndex(
  geometry: THREE.BufferGeometry,
  full: Uint16Array | Uint32Array,
) {
  const drawn = geometry.userData?.drawnIndex as
    | Uint16Array
    | Uint32Array
    | undefined;
  if (drawn) return drawn;
  if (full.byteLength % 4 === 0) return full;
  const padded = new (full.constructor as Uint16ArrayConstructor)(
    full.length + 1,
  );
  padded.set(full);
  return padded;
}

/**
 * The index an outline proxy of this tile geometry must draw its chunks from.
 * Shared by every proxy that aliases tile geometry: the outline passes, the
 * Hoverer and the volume measurement (#886).
 */
export function outlineIndex(geometry: THREE.BufferGeometry) {
  const full = geometry.userData?.fullIndex as
    | Uint16Array
    | Uint32Array
    | undefined;
  if (!full) return geometry.index;
  let attribute = fullIndices.get(full);
  if (!attribute) {
    attribute = new THREE.BufferAttribute(drawableFullIndex(geometry, full), 1);
    fullIndices.set(full, attribute);
  }
  return attribute;
}
