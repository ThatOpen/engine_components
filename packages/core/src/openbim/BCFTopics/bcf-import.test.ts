import JSZip from "jszip";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Components } from "../../index";
import { loadSourceBundle } from "../../../tests/source-bundle";

// Needs the real `Components`: see `loadSourceBundle`.
const OBC = await loadSourceBundle();

const GUID = "8c7f0d3e-2b1a-4c5d-9e8f-001122334455";

/** A BCF 3.0 archive with one viewpoint: a plan view with a clipping plane. */
const makeArchive = async () => {
  const zip = new JSZip();
  zip.file(
    "bcf.version",
    `<?xml version="1.0" encoding="UTF-8"?><Version VersionId="3.0"/>`,
  );
  zip.folder("topic")!.file(
    "viewpoint.bcfv",
    `<?xml version="1.0" encoding="UTF-8"?>
<VisualizationInfo Guid="${GUID}">
  <OrthogonalCamera>
    <CameraViewPoint><X>1</X><Y>2</Y><Z>30</Z></CameraViewPoint>
    <CameraDirection><X>0</X><Y>0</Y><Z>-1</Z></CameraDirection>
    <CameraUpVector><X>-1</X><Y>0</Y><Z>0</Z></CameraUpVector>
    <ViewToWorldScale>18.97</ViewToWorldScale>
    <AspectRatio>1.5</AspectRatio>
  </OrthogonalCamera>
  <ClippingPlanes>
    <ClippingPlane>
      <Location><X>6</X><Y>6</Y><Z>7.5</Z></Location>
      <Direction><X>0</X><Y>0</Y><Z>1</Z></Direction>
    </ClippingPlane>
  </ClippingPlanes>
</VisualizationInfo>`,
  );
  return new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
};

describe("BCFTopics.load viewpoints (#861, #863)", () => {
  let components: Components;

  beforeEach(() => {
    components = new OBC.Components();
  });

  afterEach(() => {
    components.dispose();
  });

  it("gives imported viewpoints the Viewpoints world and reads their planes", async () => {
    const world = {} as any;
    components.get(OBC.Viewpoints).world = world;
    const clipper = components.get(OBC.Clipper);
    const created: { normal: THREE.Vector3; point: THREE.Vector3 }[] = [];
    vi.spyOn(clipper, "createFromNormalAndCoplanarPoint").mockImplementation(
      (_world, normal, point) => {
        const id = `plane-${created.length}`;
        created.push({ normal: normal.clone(), point: point.clone() });
        clipper.list.set(id, {
          enabled: true,
          visible: true,
          world: { renderer: { setPlane: vi.fn() } },
          dispose: vi.fn(),
        } as any);
        return id;
      },
    );

    const bcf = components.get(OBC.BCFTopics);
    bcf.setup({ version: "3" });
    const { viewpoints } = await bcf.load(await makeArchive());
    const [viewpoint] = viewpoints;
    expect(viewpoint.world).toBe(world);

    // The plane is made when the viewpoint is shown.
    expect(created).toHaveLength(0);
    const json = viewpoint.toJSON();
    expect(json.clipping_planes).toHaveLength(1);
    expect(json.clipping_planes![0].location.z).toBeCloseTo(7.5);

    // Camera as before: (X, Z, -Y), so the height is three.js y.
    const { camera_view_point, camera_up_vector } = viewpoint.camera;
    expect(camera_view_point.x).toBeCloseTo(1);
    expect(camera_view_point.y).toBeCloseTo(30);
    expect(camera_view_point.z).toBeCloseTo(-2);
    // The file's up, no longer (0, 0, 0).
    expect(camera_up_vector.x).toBeCloseTo(-1);
  });
});
