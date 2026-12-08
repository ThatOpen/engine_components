import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { afterEach, describe, expect, it } from "vitest";
import type { Components } from "../../index";
import { loadSourceBundle } from "../../../tests/source-bundle";

// `EdgeProjector` needs the real `Components`: see `loadSourceBundle`.
const OBC = await loadSourceBundle();

/** A box mesh with its BVH, as `EdgeProjector.get` prepares them. */
const box = (size: [number, number, number], at: [number, number, number]) => {
  const geometry = new THREE.BoxGeometry(...size);
  geometry.boundsTree = new MeshBVH(geometry);
  const mesh = new THREE.Mesh(geometry);
  mesh.position.set(...at);
  mesh.updateMatrixWorld(true);
  return mesh;
};

// After the rotation in `get`, the viewer looks down -Y.
describe("EdgeProjector.exactThinMeshCheck (#846)", () => {
  let components: Components;
  afterEach(() => components?.dispose());

  const find = (group: THREE.Group, kept: THREE.Mesh[]) => {
    components = new OBC.Components();
    const projector = components.get(OBC.EdgeProjector) as any;
    expect(projector.exactThinMeshCheck).toBe(false);
    return projector.findVisibleThinMeshes(group, kept) as THREE.Mesh[];
  };

  it("brings back a thin board seen edge-on with nothing above it", () => {
    const group = new THREE.Group();
    const board = box([0.02, 2.5, 3], [0, 0, 0]);
    const wall = box([1, 3, 3], [5, 0, 0]);
    group.add(board, wall);
    expect(find(group, [wall])).toEqual([board]);
  });

  it("leaves a thin board hidden under a slab", () => {
    const group = new THREE.Group();
    const board = box([0.02, 2.5, 3], [0, 0, 0]);
    const slab = box([10, 0.2, 10], [0, 5, 0]);
    group.add(board, slab);
    expect(find(group, [slab])).toEqual([]);
  });

  it("keeps the culler's verdict for wide meshes", () => {
    const group = new THREE.Group();
    const wide = box([1, 1, 1], [0, 0, 0]);
    group.add(wide);
    expect(find(group, [])).toEqual([]);
  });
});
