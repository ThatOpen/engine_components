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

  // A WebGPU canvas reads back blank: the scene goes into a render target, whose pixels are read.
  it("under WebGPU, renders into a render target and never reads the canvas", async () => {
    const calls: string[] = [];
    let target: unknown = null;
    const three = {
      isWebGPURenderer: true,
      domElement: { toBlob: () => calls.push("canvas read") },
      getDrawingBufferSize: (v: THREE.Vector2) => v.set(4, 2),
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => { target = t; calls.push(t ? "to target" : "to canvas"); },
      render: vi.fn(() => calls.push("render")),
      readRenderTargetPixelsAsync: vi.fn(async () => { calls.push("read pixels"); return new Uint8Array(4 * 2 * 4); }),
    };
    const world = { scene: { three: {} }, camera: { three: {} }, renderer: { three, update: vi.fn() } } as any;
    for (const optIn of [false, true]) {
      calls.length = 0;
      viewpoints.config.snapshotWithRendererUpdate = optIn;
      const viewpoint = viewpoints.create();
      viewpoint.world = world;
      expect(await viewpoint.takeSnapshot()).toBe(true);
      expect(calls).toEqual(["to target", "render", "to canvas", "read pixels"]);
      expect(target).toBe(null);
    }
  });

  /** A WebGPU world whose renderer records each way of taking the picture. */
  const fakeWebGPUWorld = (extra: Record<string, unknown> = {}) => {
    const calls: string[] = [];
    const three = {
      isWebGPURenderer: true,
      domElement: { width: 4, height: 2, toBlob: () => calls.push("canvas read") },
      getDrawingBufferSize: (v: THREE.Vector2) => v.set(4, 2),
      getRenderTarget: () => null,
      setRenderTarget: () => calls.push("set target"),
      render: vi.fn(() => calls.push("render")),
      readRenderTargetPixelsAsync: vi.fn(async () => {
        calls.push("read pixels");
        return new Uint8Array(4 * 2 * 4);
      }),
    };
    const renderer = { three, update: vi.fn(), ...extra };
    const world = { scene: { three: {} }, camera: { three: {} }, renderer } as any;
    return { world, calls, three };
  };

  // As the beta: the picture of the frame already drawn, where the renderer gives it, without drawing the scene again.
  it("under WebGPU, takes the frame already drawn when the renderer gives it, and draws nothing", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const screenshot = vi.fn(async () => new Blob([bytes]));
    const { world, calls } = fakeWebGPUWorld({ screenshot });
    const viewpoint = viewpoints.create();
    viewpoint.world = world;
    expect(await viewpoint.takeSnapshot()).toBe(true);
    expect(screenshot).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
    expect([...viewpoints.snapshots.get(viewpoint.guid)!]).toEqual([...bytes]);
  });

  it("under WebGPU, falls back to the render target when the renderer gives no frame for another reason", async () => {
    const screenshot = vi.fn(async () => {
      throw new Error("screenshot: the canvas gave no picture");
    });
    const { world, calls } = fakeWebGPUWorld({ screenshot });
    const viewpoint = viewpoints.create();
    viewpoint.world = world;
    expect(await viewpoint.takeSnapshot()).toBe(true);
    expect(calls).toEqual(["set target", "render", "set target", "read pixels"]);
  });

  // As the beta: a lost device, or one that drew no frame in time, gives no picture, and no other way is tried (a
  // second render of the whole scene on a GPU that cannot keep up is what loses the device).
  it("under WebGPU, takes no picture on a lost device or when no frame was drawn in time, and keeps the viewpoint", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const timedOut = vi.fn(async () => {
      throw new Error("screenshot: no frame was drawn in time");
    });
    for (const extra of [{ deviceLost: true }, { screenshot: timedOut }]) {
      const { world, calls } = fakeWebGPUWorld(extra);
      const viewpoint = viewpoints.create();
      viewpoint.world = world;
      expect(await viewpoint.takeSnapshot()).toBe(false);
      expect(calls).toEqual([]);
      expect(viewpoints.snapshots.has(viewpoint.guid)).toBe(false);
    }
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("under WebGPU, does not wait forever for pixels that never come back", async () => {
    vi.useFakeTimers();
    try {
      const { world, three } = fakeWebGPUWorld();
      three.readRenderTargetPixelsAsync = vi.fn(() => new Promise<Uint8Array>(() => {}));
      const viewpoint = viewpoints.create();
      viewpoint.world = world;
      const taken = viewpoint.takeSnapshot();
      await vi.advanceTimersByTimeAsync(5000);
      expect(await taken).toBe(true);
      expect(viewpoints.snapshots.has(viewpoint.guid)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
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
    (camera as any).three = camera.threeOrtho; // switched to orthographic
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

/**
 * Stubs Clipper plane creation: records the normal and point each plane was
 * made with and lists a fake plane the Clipper can tear down.
 */
const stubClipper = (components: Components) => {
  const clipper = components.get(OBC.Clipper);
  const created: { normal: THREE.Vector3; point: THREE.Vector3 }[] = [];
  vi.spyOn(clipper, "createFromNormalAndCoplanarPoint").mockImplementation(
    (_world, normal, point) => {
      const id = `plane-${created.length}`;
      created.push({ normal: normal.clone(), point: point.clone() });
      clipper.list.set(id, {
        normal: normal.clone(),
        origin: point.clone(),
        enabled: true,
        visible: true,
        _controls: {},
        world: { renderer: { setPlane: vi.fn() } },
        dispose: vi.fn(),
      } as any);
      return id;
    },
  );
  return { clipper, created };
};

const expectVector = (
  actual: { x: number; y: number; z: number },
  expected: [number, number, number],
) => {
  expect(actual.x).toBeCloseTo(expected[0]);
  expect(actual.y).toBeCloseTo(expected[1]);
  expect(actual.z).toBeCloseTo(expected[2]);
};

describe("Viewpoint JSON format (#860, #862, #863)", () => {
  let components: Components;
  let viewpoints: InstanceType<typeof OBC.Viewpoints>;

  beforeEach(() => {
    components = new OBC.Components();
    viewpoints = components.get(OBC.Viewpoints);
  });

  afterEach(() => {
    components.dispose();
  });

  const legacyCamera = {
    camera_view_point: { x: 1, y: 8, z: -28 },
    camera_direction: { x: 0, y: 0, z: 1 },
    camera_up_vector: { x: 0, y: 1, z: 0 },
    aspect_ratio: 1.5,
    field_of_view: 50,
  };

  it("writes the same JSON as before by default (no format_version)", () => {
    const viewpoint = viewpoints.create({ perspective_camera: legacyCamera });
    const json = viewpoint.toJSON();
    expect(json.format_version).toBeUndefined();
    expect(json.perspective_camera).toEqual(legacyCamera);
  });

  // `btoa(bytes.toString())` wrote the base64 of «137,80,78,...», which is no image. The base64 of the bytes, in both modes.
  it("writes the snapshot as the base64 of its bytes, a large one too", () => {
    const png = new Uint8Array(200_000);
    png.set([137, 80, 78, 71, 13, 10, 26, 10]);
    for (let i = 8; i < png.length; i++) png[i] = (i * 31) % 256;
    for (const bcf of [false, true]) {
      viewpoints.config.bcfCompliantJSON = bcf;
      const viewpoint = viewpoints.create({ perspective_camera: legacyCamera });
      viewpoints.snapshots.set(viewpoint.snapshot, png);
      const { snapshot } = viewpoint.toJSON();
      expect(snapshot!.snapshot_type).toBe("png");
      const decoded = Uint8Array.from(atob(snapshot!.snapshot_data), (c) => c.charCodeAt(0));
      expect(decoded.length).toBe(png.length);
      expect(decoded.every((byte, i) => byte === png[i])).toBe(true);
    }
  });

  it("reads unversioned JSON exactly as before", () => {
    const viewpoint = viewpoints.create({ perspective_camera: legacyCamera });
    expect(viewpoint.camera).toEqual(legacyCamera);
  });

  it("writes the camera in BCF axes with format_version 2 when opted in", () => {
    viewpoints.config.bcfCompliantJSON = true;
    const viewpoint = viewpoints.create({ perspective_camera: legacyCamera });
    const json = viewpoint.toJSON();
    expect(json.format_version).toBe(2);
    // (x, y, z) three.js -> (x, -z, y) BCF
    expectVector(json.perspective_camera!.camera_view_point, [1, 28, 8]);
    expectVector(json.perspective_camera!.camera_direction, [0, -1, 0]);
    expectVector(json.perspective_camera!.camera_up_vector, [0, 0, 1]);
    expect(json.perspective_camera!.field_of_view).toBe(50);
  });

  it("reads format_version 2 back to the same camera", () => {
    viewpoints.config.bcfCompliantJSON = true;
    const a = viewpoints.create({ perspective_camera: legacyCamera });
    const b = viewpoints.create(a.toJSON());
    expectVector(b.camera.camera_view_point, [1, 8, -28]);
    expectVector(b.camera.camera_direction, [0, 0, 1]);
    expectVector(b.camera.camera_up_vector, [0, 1, 0]);
  });

  it("reads a BCF-API camera (Z up) the right way up", () => {
    const viewpoint = viewpoints.create({
      format_version: 2,
      perspective_camera: {
        camera_view_point: { x: 0, y: -28.596, z: 8.034 },
        camera_direction: { x: 0, y: 1, z: 0 },
        camera_up_vector: { x: 0, y: 0, z: 1 },
        aspect_ratio: 1,
        field_of_view: 35.98,
      },
    });
    // Height (BCF z) is three.js y.
    expectVector(viewpoint.camera.camera_view_point, [0, 8.034, 28.596]);
  });

  it("reads unversioned clipping planes exactly as before", () => {
    const { created } = stubClipper(components);
    components.get(OBC.FragmentsManager).baseCoordinationMatrix.makeTranslation(
      -12.96,
      -6.2,
      -16.07,
    );
    const viewpoint = viewpoints.create();
    viewpoint.world = {} as any;
    viewpoint.set({
      clipping_planes: [
        {
          location: { x: 6, y: 6, z: 7.5 },
          direction: { x: 0, y: 0, z: 1 },
        },
      ],
    });
    expect(created).toHaveLength(1);
    expectVector(created[0].point, [6, 7.5, -6]);
    expectVector(created[0].normal, [0, 1, 0]);
  });

  it("places format_version 2 planes through the base matrix, clipping the direction's half", () => {
    const { created } = stubClipper(components);
    components.get(OBC.FragmentsManager).baseCoordinationMatrix.makeTranslation(
      -12.96,
      -6.2,
      -16.07,
    );
    const viewpoint = viewpoints.create();
    viewpoint.world = {} as any;
    viewpoint.set({
      format_version: 2,
      clipping_planes: [
        {
          location: { x: 6, y: 6, z: 7.5 },
          direction: { x: 0, y: 0, z: 1 },
        },
      ],
    });
    expect(created).toHaveLength(1);
    expectVector(created[0].point, [-6.96, 1.3, -22.07]);
    // BCF direction (up) is the clipped half; a Clipper normal is the kept one.
    expectVector(created[0].normal, [0, -1, 0]);
  });

  it("round-trips format_version 2 planes", () => {
    stubClipper(components);
    viewpoints.config.bcfCompliantJSON = true;
    components.get(OBC.FragmentsManager).baseCoordinationMatrix.makeTranslation(
      3,
      4,
      5,
    );
    const plane = {
      location: { x: 6, y: 6, z: 7.5 },
      direction: { x: 0, y: 0, z: 1 },
    };
    const viewpoint = viewpoints.create();
    viewpoint.world = {} as any;
    viewpoint.set({ format_version: 2, clipping_planes: [plane] });
    const [written] = viewpoint.toJSON().clipping_planes!;
    expectVector(written.location, [6, 6, 7.5]);
    expectVector(written.direction, [0, 0, 1]);
  });
});

describe("Viewpoint up vector (#861)", () => {
  let components: Components;
  let viewpoints: InstanceType<typeof OBC.Viewpoints>;

  beforeEach(() => {
    components = new OBC.Components();
    viewpoints = components.get(OBC.Viewpoints);
  });

  afterEach(() => {
    components.dispose();
  });

  const planViewCamera = () => {
    const ortho = new THREE.OrthographicCamera(-50, 50, 50, -50, 1, 1000);
    ortho.position.set(0, 10, 0);
    ortho.up.set(-1, 0, 0);
    ortho.lookAt(0, 0, 0);
    return ortho;
  };

  it("captures the camera's real up", async () => {
    const viewpoint = viewpoints.create();
    viewpoint.world = fakeCaptureWorld(planViewCamera());
    await viewpoint.updateCamera(false);
    expectVector(viewpoint.camera.camera_up_vector, [-1, 0, 0]);
  });

  it("go() keeps the up of a plan view", async () => {
    const viewpoint = viewpoints.create();
    viewpoint.world = fakeCaptureWorld(planViewCamera());
    await viewpoint.updateCamera(false);

    const camera = fakeOrthoPerspectiveCamera();
    viewpoint.world = { camera } as any;
    await viewpoint.go({ applyClippings: false, applyVisibility: false });
    const [px, , pz, tx, , tz] = camera.controls.setLookAt.mock.calls[0];
    // The target leans towards -X, so -X is up in the image.
    expect(tx).toBeLessThan(px);
    expect(tz).toBeCloseTo(pz);
  });

  it("go() leaves plan views from older data as before", async () => {
    const viewpoint = viewpoints.create({
      orthogonal_camera: {
        camera_view_point: { x: 0, y: 10, z: 0 },
        camera_direction: { x: 0, y: -1, z: 0 },
        camera_up_vector: { x: 0, y: 1, z: 0 },
        aspect_ratio: 1,
        view_to_world_scale: 20,
      },
    });
    const camera = fakeOrthoPerspectiveCamera();
    viewpoint.world = { camera } as any;
    await viewpoint.go({ applyClippings: false, applyVisibility: false });
    expect(camera.controls.setLookAt.mock.calls[0]).toEqual([
      0, 10, 0, 0, -70, 0, true,
    ]);
  });

  it("serialize() writes an up orthogonal to a horizontal view", async () => {
    const viewpoint = viewpoints.create({
      perspective_camera: {
        camera_view_point: { x: 0, y: 2, z: 0 },
        camera_direction: { x: 1, y: 0, z: 0 },
        camera_up_vector: { x: 0, y: 1, z: 0 },
        aspect_ratio: 1,
        field_of_view: 60,
      },
    });
    const xml = await viewpoint.serialize("3");
    const read = (tag: string) => {
      const block = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))![1];
      const get = (axis: string) =>
        Number(block.match(new RegExp(`<${axis}>(.*?)</${axis}>`))![1]);
      return new THREE.Vector3(get("X"), get("Y"), get("Z"));
    };
    const direction = read("CameraDirection");
    const up = read("CameraUpVector");
    expect(direction.dot(up)).toBeCloseTo(0);
    // BCF is Z up.
    expectVector(up, [0, 0, 1]);
  });
});

describe("Viewpoint clipping planes without a world, and the title (#863)", () => {
  let components: Components;
  let viewpoints: InstanceType<typeof OBC.Viewpoints>;

  beforeEach(() => {
    components = new OBC.Components();
    viewpoints = components.get(OBC.Viewpoints);
  });

  afterEach(() => {
    components.dispose();
  });

  const camera = {
    camera_view_point: { x: 0, y: 10, z: 10 },
    camera_direction: { x: 0, y: 0, z: -1 },
    camera_up_vector: { x: 0, y: 1, z: 0 },
    aspect_ratio: 1,
    field_of_view: 60,
  };

  const plane = {
    location: { x: 6, y: 6, z: 7.5 },
    direction: { x: 0, y: 0, z: 1 },
  };

  it("keeps planes given before the world and makes them in go()", async () => {
    const { created } = stubClipper(components);
    const viewpoint = viewpoints.create({
      perspective_camera: camera,
      clipping_planes: [plane],
    });
    expect(created).toHaveLength(0);
    // Still part of the viewpoint meanwhile.
    expect(viewpoint.toJSON().clipping_planes).toEqual([plane]);

    viewpoint.world = { camera: fakeOrthoPerspectiveCamera() } as any;
    await viewpoint.go({ applyVisibility: false });
    expect(created).toHaveLength(1);
    expect(viewpoint.clippingPlanes.size).toBe(1);
    // Unversioned: read as before.
    expectVector(created[0].normal, [0, 1, 0]);

    // Only once.
    await viewpoint.go({ applyVisibility: false });
    expect(created).toHaveLength(1);
  });

  it("set() without a title keeps the title", () => {
    const viewpoint = viewpoints.create();
    viewpoint.title = "Level 2";
    viewpoint.set({ perspective_camera: camera });
    expect(viewpoint.title).toBe("Level 2");
    viewpoint.set({ title: undefined });
    expect(viewpoint.title).toBeUndefined();
  });
});
