// #874 follow-up: the section's edge lines draw the segments the cut made, a finite count. Infinity was clamped by
// WebGL, but WebGPU passes it to drawIndexed, which throws ("Value is infinite and not of type 'unsigned long'").
import * as OBC from "@thatopen/components";
import * as FRAGS from "@thatopen/fragments";
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { describe, expect, it } from "vitest";
import { ClipStyler } from "./index";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const setupWith = (segments: number) => {
  const cut = { segments };
  // `index` counts the edge vertices the section filled (two per segment) in a larger, fixed buffer.
  const model = {
    getCoordinationMatrix: async () => new THREE.Matrix4(),
    getSection: async () => {
      const buffer = new Float32Array(600);
      for (let i = 0; i < cut.segments * 6; i++) buffer[i] = i + 1;
      return { buffer, index: cut.segments * 2, fillsIndices: cut.segments ? [0, 1, 2] : [] };
    },
  };
  const fragments = {
    list: new FRAGS.DataMap<string, any>(),
    baseCoordinationMatrix: new THREE.Matrix4(),
    applyBaseCoordinateSystem: () => {},
  };
  fragments.list.set("a", model);
  const clipper = { localClippingPlanes: false, list: new FRAGS.DataMap<string, any>() };
  const disposer = { destroy: (object: THREE.Object3D) => object.removeFromParent() };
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
  styler.styles.set("s", { linesMaterial: new LineMaterial({ linewidth: 2 }), fillsMaterial: new THREE.MeshBasicMaterial() } as any);
  const scene = new THREE.Scene();
  styler.world = {
    renderer: { onClippingPlanesUpdated: new OBC.Event(), clippingPlanes: [], three: {} },
    scene: { three: scene },
  } as any;
  const edges = styler.create(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), { id: "e", items: { all: { style: "s" } } });
  return { edges, scene, cut };
};

const fillGeometries = (root: THREE.Object3D) => {
  const found: any[] = [];
  root.traverse((object: any) => {
    if (object.isMesh && !object.geometry?.attributes?.instanceStart && object.geometry) found.push(object.geometry);
  });
  return found;
};

const edgeGeometries = (root: THREE.Object3D) => {
  const found: any[] = [];
  root.traverse((object: any) => {
    if (object.geometry?.attributes?.instanceStart) found.push(object.geometry);
  });
  return found;
};

describe("ClipEdges edge lines count (#874 follow-up)", () => {
  it("draws exactly the segments the cut made, never Infinity", async () => {
    const { edges } = setupWith(2);
    await edges.update();
    await tick();
    const geometries = edgeGeometries(edges.three);
    expect(geometries.length).toBeGreaterThan(0);
    for (const geometry of geometries) {
      expect(Number.isFinite(geometry.instanceCount)).toBe(true);
      expect(geometry.instanceCount).toBe(2);
    }
  });
});

describe("ClipEdges geometry per cut (#874, no GPU buffer leak)", () => {
  it("gives each cut a new geometry and disposes the one it replaces", async () => {
    const { edges, cut } = setupWith(2);
    await edges.update();
    await tick();
    const [firstEdges] = edgeGeometries(edges.three);
    const [firstFills] = fillGeometries(edges.three);
    const disposed: string[] = [];
    firstEdges.addEventListener("dispose", () => disposed.push("edges"));
    firstFills.addEventListener("dispose", () => disposed.push("fills"));

    cut.segments = 3;
    await edges.update();
    await tick();
    const [secondEdges] = edgeGeometries(edges.three);
    const [secondFills] = fillGeometries(edges.three);
    expect(secondEdges).not.toBe(firstEdges);
    expect(secondFills).not.toBe(firstFills);
    expect(disposed.sort()).toEqual(["edges", "fills"]);
    expect(secondEdges.instanceCount).toBe(3);
    // Only the vertices the cut filled are kept, not the whole scratch buffer.
    expect(secondFills.attributes.position.count).toBe(6);
  });

  it("an empty cut draws no segments", async () => {
    const { edges, cut } = setupWith(2);
    await edges.update();
    await tick();
    cut.segments = 0;
    await edges.update();
    await tick();
    for (const geometry of edgeGeometries(edges.three)) {
      expect(geometry.instanceCount).toBe(0);
    }
  });
});
