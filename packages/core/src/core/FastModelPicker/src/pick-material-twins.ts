import * as THREE from "three";

/**
 * The twins of each pick material, by the faces and polygon offset they draw
 * with. One cache per picker; see {@link pickMaterialFor}.
 */
export type PickMaterialTwins = Map<THREE.Material, Map<string, THREE.Material>>;

/**
 * The pick material to draw a shell with, given the material the shell is
 * drawn with on screen (#879): the pick then sees what the colour pass draws,
 * not the back faces it culls nor the coplanar face its polygon offset hides.
 *
 * `pass` itself when it already matches, otherwise its twin for those faces and
 * that polygon offset: a clone made once and kept in `twins`, sharing the
 * pass's `uniforms` object (so a value written on the pass reaches every twin)
 * and its `onBeforeRender`. Its clipping is refreshed from the pass on every
 * call, so a twin is cut by the planes the pass is cut by now.
 *
 * Swapped in per mesh rather than by mutating one scene-wide override on every
 * draw, so the materials of one render never change while it is drawn.
 */
export function pickMaterialFor(
  twins: PickMaterialTwins,
  pass: THREE.Material,
  drawn: THREE.Material | undefined | null,
) {
  const side = drawn?.side ?? THREE.FrontSide;
  const offset = !!drawn?.polygonOffset;
  const factor = offset ? drawn!.polygonOffsetFactor : 0;
  const units = offset ? drawn!.polygonOffsetUnits : 0;
  if (
    pass.side === side &&
    pass.polygonOffset === offset &&
    pass.polygonOffsetFactor === factor &&
    pass.polygonOffsetUnits === units
  ) {
    return pass;
  }

  let byKey = twins.get(pass);
  if (!byKey) {
    byKey = new Map();
    twins.set(pass, byKey);
  }
  const key = `${side}|${offset}|${factor}|${units}`;
  let twin = byKey.get(key);
  if (!twin) {
    twin = pass.clone();
    twin.side = side;
    twin.polygonOffset = offset;
    twin.polygonOffsetFactor = factor;
    twin.polygonOffsetUnits = units;
    // `clone()` copies neither of these: the twin writes what the pass writes.
    const { uniforms } = pass as THREE.ShaderMaterial;
    if (uniforms) (twin as THREE.ShaderMaterial).uniforms = uniforms;
    twin.onBeforeRender = pass.onBeforeRender;
    byKey.set(key, twin);
  }
  twin.clippingPlanes = pass.clippingPlanes;
  if ("clipping" in pass) {
    (twin as THREE.ShaderMaterial).clipping = (
      pass as THREE.ShaderMaterial
    ).clipping;
  }
  return twin;
}

/** Disposes every twin in `twins` and forgets them. */
export function disposePickMaterialTwins(twins: PickMaterialTwins) {
  for (const byKey of twins.values()) {
    for (const twin of byKey.values()) twin.dispose();
  }
  twins.clear();
}
