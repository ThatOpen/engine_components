import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Components } from "../../../index";
import { loadSourceBundle } from "../../../../tests/source-bundle";

// Needs the real `Components`, so the whole graph: see `loadSourceBundle`.
const OBC = await loadSourceBundle();

/**
 * Enough of an OrthoPerspectiveCamera for `go()`: it passes the instanceof
 * check and records what the viewpoint asks of it.
 */
const fakeOrthoPerspectiveCamera = () => {
  const camera = Object.create(OBC.OrthoPerspectiveCamera.prototype);
  const threePersp = new THREE.PerspectiveCamera(60, 1, 1, 1000);
  const threeOrtho = new THREE.OrthographicCamera(-50, 50, 50, -50, 1, 1000);
  Object.defineProperties(camera, {
    threePersp: { value: threePersp },
    threeOrtho: { value: threeOrtho },
    three: { value: threePersp, writable: true },
    projection: { value: { set: vi.fn(async () => {}) } },
    controls: {
      value: {
        setLookAt: vi.fn(async () => {}),
        zoomTo: vi.fn(async () => {}),
      },
    },
  });
  return camera as InstanceType<typeof OBC.OrthoPerspectiveCamera> & {
    projection: { set: ReturnType<typeof vi.fn> };
    controls: {
      setLookAt: ReturnType<typeof vi.fn>;
      zoomTo: ReturnType<typeof vi.fn>;
    };
  };
};

/** A world whose camera reports the given three camera, for updateCamera(). */
const fakeCaptureWorld = (three: THREE.Camera) =>
  ({
    camera: { three, hasCameraControls: () => true },
    renderer: { getSize: () => new THREE.Vector2(200, 100) },
  }) as any;

const perspectiveData = (fov: number) => ({
  perspective_camera: {
    camera_view_point: { x: 0, y: 10, z: 10 },
    camera_direction: { x: 0, y: -1, z: 0 },
    camera_up_vector: { x: 0, y: 0, z: -1 },
    aspect_ratio: 1,
    field_of_view: fov,
  },
});

/** A world with a renderer that records how the snapshot was rendered. */
const fakeSnapshotWorld = () => {
  const calls: string[] = [];
  const canvas = {
    toBlob: (cb: (blob: Blob | null) => void) => {
      calls.push("read");
      cb(null);
    },
  };
  const renderer = {
    needsUpdate: false,
    three: {
      domElement: canvas,
      render: vi.fn(() => calls.push("render")),
    },
    update: vi.fn(() => {
      calls.push(renderer.needsUpdate ? "update" : "skipped update");
    }),
  };
  const world = {
    scene: { three: {} },
    camera: { three: {} },
    renderer,
  } as any;
  return { world, renderer, calls };
};

describe("Viewpoint snapshots (#858)", () => {
  let components: Components;
  let viewpoints: InstanceType<typeof OBC.Viewpoints>;

  beforeEach(() => {
    components = new OBC.Components();
    viewpoints = components.get(OBC.Viewpoints);
  });

  afterEach(() => {
    components.dispose();
  });

  it("renders the scene directly by default, as before", async () => {
    const { world, renderer, calls } = fakeSnapshotWorld();
    const viewpoint = viewpoints.create();
    viewpoint.world = world;
    await viewpoint.takeSnapshot();
    expect(renderer.update).not.toHaveBeenCalled();
    expect(calls).toEqual(["render", "read"]);
  });

  it("goes through renderer.update() when opted in", async () => {
    viewpoints.config.snapshotWithRendererUpdate = true;
    const { world, renderer, calls } = fakeSnapshotWorld();
    const viewpoint = viewpoints.create();
    viewpoint.world = world;
    await viewpoint.takeSnapshot();
    expect(renderer.three.render).not.toHaveBeenCalled();
    expect(calls).toEqual(["update", "read"]);
  });
});

describe("Viewpoint position and the base coordination matrix (#862)", () => {
  let components: Components;

  beforeEach(() => {
    components = new OBC.Components();
  });

  afterEach(() => {
    components.dispose();
  });

  it("reads back the position it was given", () => {
    const fragments = components.get(OBC.FragmentsManager);
    fragments.baseCoordinationMatrix.makeTranslation(-12.96, -6.2, -16.07);
    const viewpoint = components.get(OBC.Viewpoints).create();
    viewpoint.position = new THREE.Vector3(5, 5, 5);
    const { x, y, z } = viewpoint.position;
    expect(x).toBeCloseTo(5);
    expect(y).toBeCloseTo(5);
    expect(z).toBeCloseTo(5);
    // Stored relative to the base matrix, like updateCamera() does.
    expect(viewpoint.camera.camera_view_point.x).toBeCloseTo(17.96);
  });
});

describe("Viewpoint projection settings (#850)", () => {
  let components: Components;
  let viewpoints: InstanceType<typeof OBC.Viewpoints>;

  beforeEach(() => {
    components = new OBC.Components();
    viewpoints = components.get(OBC.Viewpoints);
  });

  afterEach(() => {
    components.dispose();
  });

  it("stores the visible orthographic height, dividing by the zoom", async () => {
    const ortho = new THREE.OrthographicCamera(-50, 50, 40, -40, 1, 1000);
    ortho.zoom = 2;
    const viewpoint = viewpoints.create();
    viewpoint.world = fakeCaptureWorld(ortho);
    await viewpoint.updateCamera(false);
    expect((viewpoint.camera as any).view_to_world_scale).toBeCloseTo(40);
  });

  it("restores the field of view of a captured perspective viewpoint", async () => {
    const persp = new THREE.PerspectiveCamera(35, 2, 1, 1000);
    persp.position.set(1, 2, 3);
    const viewpoint = viewpoints.create();
    viewpoint.world = fakeCaptureWorld(persp);
    await viewpoint.updateCamera(false);

    const camera = fakeOrthoPerspectiveCamera();
    viewpoint.world = { camera } as any;
    await viewpoint.go({ applyClippings: false, applyVisibility: false });
    expect(camera.threePersp.fov).toBeCloseTo(35);
  });

  it("zooms to the stored height of a captured orthographic viewpoint", async () => {
    const ortho = new THREE.OrthographicCamera(-50, 50, 40, -40, 1, 1000);
    ortho.position.set(0, 10, 0);
    ortho.zoom = 4; // visible height 80 / 4 = 20
    const viewpoint = viewpoints.create();
    viewpoint.world = fakeCaptureWorld(ortho);
    await viewpoint.updateCamera(false);

    const camera = fakeOrthoPerspectiveCamera(); // frustum height 100
    viewpoint.world = { camera } as any;
    await viewpoint.go({
      applyClippings: false,
      applyVisibility: false,
      transition: false,
    });
    expect(camera.controls.zoomTo).toHaveBeenCalledWith(5, false);
  });

  it("keeps the old behaviour for unversioned JSON", async () => {
    const viewpoint = viewpoints.create(perspectiveData(20));
    const camera = fakeOrthoPerspectiveCamera();
    viewpoint.world = { camera } as any;
    await viewpoint.go({ applyClippings: false, applyVisibility: false });
    expect(camera.threePersp.fov).toBe(60);
    expect(camera.controls.zoomTo).not.toHaveBeenCalled();
  });

  it("waits for the projection switch before moving the camera", async () => {
    const order: string[] = [];
    const camera = fakeOrthoPerspectiveCamera();
    camera.projection.set.mockImplementation(async () => {
      await Promise.resolve();
      order.push("projection");
    });
    camera.controls.setLookAt.mockImplementation(async () => {
      order.push("lookAt");
    });
    const viewpoint = viewpoints.create(perspectiveData(60));
    viewpoint.world = { camera } as any;
    await viewpoint.go({ applyClippings: false, applyVisibility: false });
    expect(order).toEqual(["projection", "lookAt"]);
  });
});
