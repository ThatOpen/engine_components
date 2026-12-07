import * as THREE from "three";

/**
 * The renderer's LOCAL clipping planes (`isLocal`): the ones the renderer keeps out of `three.clippingPlanes`
 * (`Clipper.localClippingPlanes`) and that only reach the fragments materials through `material.clippingPlanes`.
 * Null when there are none. Global planes reach every material by themselves.
 */
export function localClippingPlanesOf(renderer: unknown): THREE.Plane[] | null {
  const all = (renderer as { clippingPlanes?: THREE.Plane[] } | undefined)?.clippingPlanes ?? [];
  let local: THREE.Plane[] | null = null;
  for (const plane of all) {
    if (!(plane as { isLocal?: boolean }).isLocal) continue;
    if (!local) local = [];
    local.push(plane);
  }
  return local;
}

/**
 * Puts the local planes on a pass's own material, so what it draws is cut as the fragments materials are (#838).
 * Only written when the list changes: a different plane count recompiles the material's shader.
 */
export function syncLocalClippingPlanes(
  material: THREE.Material | undefined | null,
  local: THREE.Plane[] | null,
) {
  if (!material) return;
  const current = material.clippingPlanes;
  if (!local) {
    if (current && current.length) material.clippingPlanes = null;
    return;
  }
  const same = current && current.length === local.length && current.every((plane, i) => plane === local[i]);
  if (!same) material.clippingPlanes = local;
}
