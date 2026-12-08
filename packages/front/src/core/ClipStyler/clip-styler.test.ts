// ClipEdges / ClipStyler lifecycle: update() resolves when the sections are
// there (#873), dispose() fires onDisposed and drops late work (#876), a
// removed model loses its meshes (#877), and a linked section follows its
// plane's enabled state (#878).
import * as OBC from "@thatopen/components";
import * as FRAGS from "@thatopen/fragments";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ClipStyler } from "./index";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = () => {
  // Each getSection call waits until the test answers it.
  const pending: (() => void)[] = [];
  const answer = async () => {
    await tick(); // let the computations reach getSection
    for (const resolve of pending.splice(0)) resolve();
    await tick();
  };
  const newModel = () => ({
    getCoordinationMatrix: async () => new THREE.Matrix4(),
    getSection: () =>
      new Promise((resolve) => {
        pending.push(() =>
          resolve({
            buffer: new Float32Array(9),
            index: 0,
            fillsIndices: [0, 1, 2],
          }),
        );
      }),
  });

  const fragments = {
    list: new FRAGS.DataMap<string, any>(),
    baseCoordinationMatrix: new THREE.Matrix4(),
    applyBaseCoordinateSystem: () => {},
  };
  fragments.list.set("a", newModel());
  fragments.list.set("b", newModel());

  const clipper = {
    localClippingPlanes: false,
    list: new FRAGS.DataMap<string, any>(),
  };
  const disposer = {
    destroy: (object: THREE.Object3D) => object.removeFromParent(),
  };

  const list = new Map<string, unknown>();
  const components = {
    list,
    add: () => {},
    get: (cls: any) => {
      if (cls === OBC.FragmentsManager) return fragments;
      if (cls === OBC.Clipper) return clipper;
      if (cls === OBC.Disposer) return disposer;
      return list.get(cls.uuid);
    },
  } as any;

  const styler = new ClipStyler(components);
  styler.styles.set("s", {
    fillsMaterial: new THREE.MeshBasicMaterial(),
  } as any);
  const world = {
    renderer: {
      onClippingPlanesUpdated: new OBC.Event(),
      clippingPlanes: [],
      three: {},
    },
    scene: { three: new THREE.Scene() },
  } as any;
  styler.world = world;

  // A stand-in SimplePlane: enabled reports through clipper.list, as the
  // real one does with `notifyManager`.
  const plane = {
    three: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
    _enabled: true,
    get enabled() {
      return this._enabled;
    },
    set enabled(value: boolean) {
      this._enabled = value;
      clipper.list.set("p", this);
    },
    onDraggingStarted: new OBC.Event(),
    onDraggingEnded: new OBC.Event(),
    onDisposed: new OBC.Event(),
  };
  clipper.list.set("p", plane);

  const edges = styler.createFromClipping("p", {
    id: "e",
    items: { all: { style: "s" } },
  });
  return { styler, edges, fragments, plane, answer, pending };
};

describe("ClipEdges.update (#873)", () => {
  it("resolves only once every model's section is in", async () => {
    const { edges, answer } = setup();
    await answer(); // the update started by items.set
    let done = false;
    const update = edges.update().then(() => (done = true));
    await tick();
    await tick();
    expect(done).toBe(false);
    await answer();
    await update;
    expect(done).toBe(true);
    expect(edges.three.children.length).toBe(2);
  });
});

describe("ClipEdges.dispose (#876)", () => {
  it("fires onDisposed and leaves ClipStyler.list when the plane goes", () => {
    const { styler, edges, plane } = setup();
    let fired = 0;
    edges.onDisposed.add(() => fired++);
    plane.onDisposed.trigger();
    expect(fired).toBe(1);
    expect(styler.list.has("e")).toBe(false);
    edges.dispose();
    expect(fired).toBe(1);
  });

  it("drops a computation that finishes after dispose", async () => {
    const { edges, answer } = setup();
    await tick(); // both models are waiting on getSection
    edges.dispose();
    await answer();
    expect(edges.three.children.length).toBe(0);
  });

  it("disposes once when deleted from the list", () => {
    const { styler, edges } = setup();
    let fired = 0;
    edges.onDisposed.add(() => fired++);
    styler.list.delete("e");
    expect(fired).toBe(1);
    expect(styler.list.size).toBe(0);
  });
});

describe("ClipEdges and removed models (#877)", () => {
  it("removes the meshes of a model that leaves the FragmentsManager", async () => {
    const { edges, fragments, answer } = setup();
    await answer();
    expect(edges.three.children.length).toBe(2);
    fragments.list.delete("b");
    expect(edges.three.children.length).toBe(1);
  });

  it("drops a section that finishes after its model left", async () => {
    const { edges, fragments, answer } = setup();
    await tick(); // both models are waiting on getSection
    fragments.list.delete("b");
    await answer();
    expect(edges.three.children.length).toBe(1);
  });
});

describe("ClipStyler.createFromClipping follows the plane (#878)", () => {
  it("hides the section while the plane is disabled", async () => {
    const { styler, edges, plane, answer, pending } = setup();
    await answer();
    expect(edges.visible).toBe(true);

    plane.enabled = false;
    expect(edges.visible).toBe(false);
    styler.visible = true;
    expect(edges.visible).toBe(false);

    plane.enabled = true;
    expect(edges.visible).toBe(true);
    // Enabling it again recomputes the section.
    await tick();
    expect(pending.length).toBe(2);
  });

  it("hides the old section while the plane is dragged, until the new cut is in", async () => {
    const { styler, edges, plane, answer, pending } = setup();
    await answer();
    plane.onDraggingStarted.trigger();
    expect(edges.visible).toBe(false);
    plane.onDraggingEnded.trigger();
    await tick();
    // The new cut is still being computed: the old one stays hidden.
    expect(pending.length).toBe(2);
    expect(edges.visible).toBe(false);
    await answer();
    expect(edges.visible).toBe(true);

    // Shown again only as the styler and the plane allow.
    styler.visible = false;
    plane.onDraggingStarted.trigger();
    plane.onDraggingEnded.trigger();
    await answer();
    expect(edges.visible).toBe(false);
  });

  it("a cut that ends during a newer drag does not show the section", async () => {
    const { edges, plane, answer } = setup();
    await answer();
    plane.onDraggingStarted.trigger();
    plane.onDraggingEnded.trigger();
    await tick();
    plane.onDraggingStarted.trigger();
    await answer(); // the first drag's cut comes in
    expect(edges.visible).toBe(false);
    plane.onDraggingEnded.trigger();
    await answer();
    expect(edges.visible).toBe(true);
  });

  it("stops following the plane once the section is disposed", async () => {
    const { styler, plane, answer } = setup();
    await answer();
    const handlers = (event: any) => event.handlers.length;
    styler.list.delete("e");
    expect(handlers(plane.onDraggingStarted)).toBe(0);
    expect(handlers(plane.onDraggingEnded)).toBe(0);
  });
});
