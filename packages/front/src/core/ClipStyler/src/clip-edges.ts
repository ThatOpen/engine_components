import * as OBC from "@thatopen/components";
import * as THREE from "three";
import { DataMap } from "@thatopen/fragments";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { ClipEdgesItemStyle, ClipStyler } from "..";

/**
 * The `ClipEdges` class is responsible for managing and rendering clipped edges and fills in a ThreeJS scene based on specified styles and models. 📕 [Tutorial](https://docs.thatopen.com/Tutorials/Components/Front/ClipStyler). 📘 [API](https://docs.thatopen.com/api/@thatopen/components-front/classes/ClipEdges).
 */
export class ClipEdges implements OBC.Disposable {
  private _components: OBC.Components;

  private _modelStyleGeometries = new DataMap<
    string, // modelIds
    DataMap<string, { edges?: LineSegments2; fills?: THREE.Mesh }>
  >();

  /**
   * Detach functions for any Clipper plane add/remove listeners we
   * registered. Populated when local-clipping mode is on, so the
   * per-material `clippingPlanes` lists stay in sync with the live
   * Clipper state. Cleared on `dispose`.
   */
  private _clipperUnlisten: (() => void)[] = [];

  /** Detaches the FragmentsManager model-removal listener, once attached. */
  private _modelsUnlisten: (() => void) | null = null;

  /**
   * Drops the section meshes of a model removed from the FragmentsManager,
   * so they leave the scene and release their geometry and material
   * clones (#877).
   */
  private _onModelDeleted = (modelId: string) => {
    const modelStyles = this._modelStyleGeometries.get(modelId);
    if (!modelStyles) return;
    const disposer = this._components.get(OBC.Disposer);
    for (const [, { edges, fills }] of modelStyles) {
      if (edges) disposer.destroy(edges, true, true);
      if (fills) disposer.destroy(fills, true, true);
    }
    this._modelStyleGeometries.delete(modelId);
  };

  readonly onDisposed = new OBC.Event<undefined>();

  /**
   * Set by `dispose()`. Section computations still in flight check it after
   * each `await` and drop their result, so they never build meshes in the
   * disposed group (#876).
   */
  private _disposed = false;

  /**
   * The ThreeJS group that holds all the edges and fills together
   */
  readonly three = new THREE.Group();

  /**
   * A readonly property representing the ThreeJS plane used to created the edges and fills.
   */
  readonly plane: THREE.Plane;

  readonly items = new DataMap<
    string, // custom names
    ClipEdgesItemStyle
  >();

  private _world: OBC.World | null = null;

  private _onClippingPlanesUpdated = () => this.refreshClippingPlanes();

  /**
   * The world in which the edges and fills will be placed. Setting it
   * (re)subscribes to the renderer's `onClippingPlanesUpdated` event so
   * the sections re-track the active clipping planes whenever they
   * change (add / remove / enable / disable / view open-close).
   */
  set world(value: OBC.World | null) {
    const prev = this._world;
    if (prev?.renderer) {
      prev.renderer.onClippingPlanesUpdated.remove(
        this._onClippingPlanesUpdated,
      );
    }
    this._world = value;
    if (value?.renderer) {
      value.renderer.onClippingPlanesUpdated.add(this._onClippingPlanesUpdated);
    }
  }

  get world() {
    return this._world;
  }

  private _visible = false;

  /**
   * Sets the visibility of the object in the scene.
   * When set to `true`, the object is added to the scene if the `world` property is defined.
   * When set to `false`, the object is removed from its parent.
   */
  set visible(value: boolean) {
    if (value) {
      if (this.world) {
        this.world.scene.three.add(this.three);
        this._visible = true;
      }
    } else {
      this.three.removeFromParent();
      this._visible = false;
    }
  }

  get visible() {
    return this._visible;
  }

  constructor(components: OBC.Components, plane: THREE.Plane) {
    this._components = components;
    this.plane = plane;
    this.setupEvents();
  }

  private setupEvents() {
    const clipStyler = this._components.get(ClipStyler);

    // If the styler doesn't have the styleName, do not add it
    this.items.guard = (_, { style: styleName }) =>
      !!clipStyler.styles.get(styleName);

    this.items.onItemSet.add(({ value }) => {
      const { style: styleName, data } = value;
      this.create(styleName, data);
    });

    // In local-clipping mode the per-material `clippingPlanes` list
    // we build references the *current* set of Clipper planes; if a
    // user adds or removes a plane later we need to refresh ours so
    // the section keeps respecting (or stops respecting) that plane.
    // In legacy global-clipping mode the renderer handles propagation
    // for us, so we only wire these in local mode.
    const clipper = this._components.get(OBC.Clipper);
    if (!clipper.localClippingPlanes) return;
    const refresh = () => this.refreshClippingPlanes();
    clipper.onAfterCreate.add(refresh);
    clipper.onAfterDelete.add(refresh);
    this._clipperUnlisten.push(() => clipper.onAfterCreate.remove(refresh));
    this._clipperUnlisten.push(() => clipper.onAfterDelete.remove(refresh));
  }

  /**
   * Recomputes each section mesh's `material.clippingPlanes` to the
   * renderer's currently active clipping planes minus this section's own
   * plane. Reading from `renderer.clippingPlanes` (rather than the raw
   * Clipper list) means the section is bounded by exactly what clips the
   * model right now: it excludes disabled planes and any plane a view
   * temporarily removed on open, and it never discards the cut geometry
   * with the plane it sits on. A no-op outside local-clipping mode, where
   * global clipping handles everything.
   */
  private refreshClippingPlanes() {
    const clipper = this._components.get(OBC.Clipper);
    if (!clipper.localClippingPlanes) return;
    const renderer = this.world?.renderer;
    if (!renderer) return;
    const others = renderer.clippingPlanes.filter((p) => p !== this.plane);
    for (const [, modelStyles] of this._modelStyleGeometries) {
      for (const [, { edges, fills }] of modelStyles) {
        if (edges) edges.material.clippingPlanes = others;
        if (fills) {
          (fills.material as THREE.Material).clippingPlanes = others;
        }
      }
    }
  }

  /**
   * Copy the visual properties (color, opacity, line width) of a shared
   * style onto this ClipEdges' per-instance material clones. Each section
   * renders with a *clone* of the style material (so it can carry its own
   * `clippingPlanes` and be disposed safely without affecting other
   * sections), so mutating the shared style material alone won't update
   * the rendered section. This propagates the change.
   */
  syncStyle(styleName: string) {
    const clipStyler = this._components.get(ClipStyler);
    const style = clipStyler.styles.get(styleName);
    if (!style) return;
    for (const [, modelStyles] of this._modelStyleGeometries) {
      const geometries = modelStyles.get(styleName);
      if (!geometries) continue;
      const { edges, fills } = geometries;
      if (edges && style.linesMaterial) {
        ClipEdges.copyStyleProps(style.linesMaterial, edges.material);
      }
      if (fills && style.fillsMaterial) {
        ClipEdges.copyStyleProps(
          style.fillsMaterial,
          fills.material as THREE.Material,
        );
      }
    }
  }

  /** Whether the world draws with a WebGPU renderer (SimpleRenderer's `mode: "webgpu"`). */
  private get _webgpu() {
    const three = (this.world?.renderer as { three?: unknown } | null)?.three;
    return (three as { isWebGPURenderer?: boolean } | undefined)
      ?.isWebGPURenderer === true;
  }

  /**
   * Whether this section's own planes really exclude its cut plane: the
   * Clipper's local planes AND a renderer that clips per material. WebGPU
   * does not (it clips only through the scene's clipping group, which
   * carries every plane), so there the section sits a centimetre off the cut
   * as in the global mode, or the cut culls its own fill.
   */
  private get _perMaterialClipping() {
    const clipper = this._components.get(OBC.Clipper);
    return clipper.localClippingPlanes && !this._webgpu;
  }

  private static copyStyleProps(source: THREE.Material, target: THREE.Material) {
    if (source === target) return;
    const s = source as any;
    const t = target as any;
    if (s.color && t.color) t.color.copy(s.color);
    if ("opacity" in s) t.opacity = s.opacity;
    if ("transparent" in s) t.transparent = s.transparent;
    // LineMaterial only; ignored by fill materials.
    if ("linewidth" in s && "linewidth" in t) t.linewidth = s.linewidth;
    t.needsUpdate = true;
  }

  private async getStyleMeshes(modelId: string, styleName: string) {
    const clipStyler = this._components.get(ClipStyler);
    const style = clipStyler.styles.get(styleName);
    if (!style) {
      throw new Error(`ClipStyler: "${styleName}" style not found.`);
    }

    const fragments = this._components.get(OBC.FragmentsManager);
    const model = fragments.list.get(modelId);
    if (!model) {
      throw new Error(`ClipEdges: model with id "${modelId}" not found.`);
    }

    const { linesMaterial, fillsMaterial } = style;

    // Attached on the first section: by then the FragmentsManager is
    // initialized, since it gave us a model.
    if (!this._modelsUnlisten && !this._disposed) {
      fragments.list.onItemDeleted.add(this._onModelDeleted);
      this._modelsUnlisten = () =>
        fragments.list.onItemDeleted.remove(this._onModelDeleted);
    }

    let styleGeometries = this._modelStyleGeometries
      .get(modelId)
      ?.get(styleName);
    if (!styleGeometries) {
      // Each ClipEdges renders with its own *clones* of the style's
      // materials, never with the shared originals:
      // - In local-clipping mode, *this* ClipEdges' section meshes
      //   need a `clippingPlanes` list that excludes its own plane
      //   (so the cut isn't culled by the very plane it represents)
      //   while still being clipped by every other Clipper plane
      //   (section box walls, multi-clipper setups). three.js
      //   applies clipping per-material, not per-mesh, so each
      //   ClipEdges needs its own filtered list.
      // - In every mode, `dispose()` destroys this instance's
      //   materials. If the meshes mounted the shared style
      //   materials directly, disposing one ClipEdges would break
      //   every other ClipEdges using the same style (issue #785).
      // Style edits are propagated to the clones via `syncStyle`
      // (see `ClipStyler.updateStyle`).
      const myLinesMaterial = linesMaterial ? linesMaterial.clone() : undefined;
      const myFillsMaterial = fillsMaterial ? fillsMaterial.clone() : undefined;

      const disposer = this._components.get(OBC.Disposer);

      let edges: LineSegments2 | undefined;
      if (myLinesMaterial) {
        // Under WebGPU the geometry is seeded with zero segments: a fresh
        // LineSegmentsGeometry has no instanceStart/instanceEnd until
        // `setPositions` creates them, and the render loop can draw this mesh
        // before the first section update. WebGL binds a missing attribute to
        // 0 silently; WGSL refuses the whole pipeline.
        const geometry = new LineSegmentsGeometry();
        if (this._webgpu) geometry.setPositions([]);
        edges = new LineSegments2(geometry, myLinesMaterial);
        edges.frustumCulled = false;
        if (model) {
          fragments.applyBaseCoordinateSystem(edges, await model.getCoordinationMatrix())
        }
        this.three.add(edges);
      }

      let fills: THREE.Mesh | undefined;
      if (myFillsMaterial) {
        fills = new THREE.Mesh(new THREE.BufferGeometry(), myFillsMaterial);
        if (model) {
          fragments.applyBaseCoordinateSystem(fills, await model.getCoordinationMatrix())
        }
        this.three.add(fills);
      }

      // While awaiting the coordination matrix this instance may have been
      // disposed (#876), the model removed (#877), or another call for the
      // same model and style may have stored its meshes first. These new
      // meshes are in no map yet, so release them here.
      const removed = fragments.list.get(modelId) !== model;
      let modelStyles = this._modelStyleGeometries.get(modelId);
      const stored = modelStyles?.get(styleName);
      if (this._disposed || removed || stored) {
        if (edges) disposer.destroy(edges, true, true);
        if (fills) disposer.destroy(fills, true, true);
        return this._disposed || removed ? null : stored!;
      }

      if (!modelStyles) {
        modelStyles = new DataMap();
        this._modelStyleGeometries.set(modelId, modelStyles);
      }
      styleGeometries = { edges, fills };
      modelStyles.set(styleName, styleGeometries);
    }

    return styleGeometries;
  }

  private async updateMeshes(
    modelId: string,
    styleName: string,
    localIds?: number[],
  ) {
    const fragments = this._components.get(OBC.FragmentsManager);
    const model = fragments.list.get(modelId);
    if (!model) return;

    const clipper = this._components.get(OBC.Clipper);
    const localMode = clipper.localClippingPlanes;

    const plane = this.plane.clone();

    const planeTransform = (await model.getCoordinationMatrix())
      .clone()
      .multiply(fragments.baseCoordinationMatrix.clone().invert());

    plane.applyMatrix4(planeTransform)

    if (!this._perMaterialClipping) {
      // Legacy global-clipping mode (and WebGPU, see `_perMaterialClipping`):
      // the section sits on the cut
      // and three.js's global clipping discard would cull it (any
      // fragment dotted with the clip plane equals the plane
      // constant and gets culled). Push the section a centimeter
      // along the normal to dodge the cull. Looks correct head-on
      // but introduces a sideways screen-space shift at oblique
      // viewing angles — that's the misalignment described in
      // issue #733. The local-clipping path below sidesteps the
      // whole problem by giving the section's own material a
      // `clippingPlanes` list that excludes this plane.
      plane.constant -= 0.01;
    }

    if (this._disposed) return;
    const section = await model.getSection(plane, localIds);
    // Dropped if the model was removed meanwhile (#877).
    if (this._disposed || fragments.list.get(modelId) !== model) return;
    const { buffer, index, fillsIndices } = section;

    const meshes = await this.getStyleMeshes(modelId, styleName);
    if (!meshes || this._disposed) return;
    const { edges, fills } = meshes;

    // Build the section's clipping list: every active clipper plane
    // *except* this section's own plane. The cut geometry sits
    // exactly on that plane, so including it would discard the
    // whole fill; including the rest keeps multi-plane setups
    // (section box, multiple clippers) working.
    if (localMode) this.refreshClippingPlanes();

    // Only the vertices the cut filled (`index`, two per segment; the fills
    // index only those) out of the section's fixed scratch buffer.
    const used = Math.min(buffer.length, index * 3);

    // Each cut gets NEW geometries and the old ones are disposed (#874).
    // Writing new attributes into the kept geometry (`setPositions`) left the
    // old attributes' GPU buffers alive: three frees them only when their
    // geometry is disposed. Measured on WebGPU, about 1,000 lost 64 KB buffers
    // after a few hundred cuts.

    // Update edges
    if (edges) {
      if (used > 0) {
        const fresh = new LineSegmentsGeometry();
        // Set by hand rather than with `setPositions`, which also walks every
        // segment twice for bounds nobody reads (the lines are never culled,
        // `frustumCulled = false`; a ray computes them lazily).
        const instances = new THREE.InstancedInterleavedBuffer(
          buffer.slice(0, used),
          6,
          1,
        );
        fresh.setAttribute(
          "instanceStart",
          new THREE.InterleavedBufferAttribute(instances, 3, 0),
        );
        fresh.setAttribute(
          "instanceEnd",
          new THREE.InterleavedBufferAttribute(instances, 3, 3),
        );
        // A finite count, the segments the cut made. Not Infinity: WebGL
        // clamps it, but WebGPU passes it to drawIndexed as is.
        fresh.instanceCount = used / 6;
        const old = edges.geometry;
        edges.geometry = fresh;
        old.dispose();
      } else {
        // An empty cut keeps the old geometry and draws none of it (a buffer
        // of 0 bytes cannot be made on WebGPU).
        edges.geometry.instanceCount = 0;
      }
    }

    // Update fills
    if (fills) {
      const fresh = new THREE.BufferGeometry();
      // Never a buffer of 0 bytes, which WebGPU refuses: an empty cut keeps
      // one vertex and draws nothing.
      const positions = used >= 3 ? buffer.slice(0, used) : new Float32Array(3);
      fresh.setAttribute("position", new THREE.BufferAttribute(positions, 3, false));
      fresh.setIndex(fillsIndices);
      const old = fills.geometry;
      fills.geometry = fresh;
      old.dispose();
      // WebGPU cannot make a buffer of 0 bytes: an empty fill index threw in
      // `setIndexBuffer` and dropped the whole frame. Not drawn until a cut
      // gives it triangles.
      if (this._webgpu) fills.visible = fillsIndices.length > 0;
    }
  }

  private async create(
    styleName: string,
    data?: OBC.ClassifierIntersectionInput,
  ) {
    const clipStyler = this._components.get(ClipStyler);
    const style = clipStyler.styles.get(styleName);
    if (!style) {
      throw new Error(`ClipEdges: "${styleName}" style not found.`);
    }

    const classifier = this._components.get(OBC.Classifier);
    let modelIdMap = null;
    if (data) modelIdMap = await classifier.find(data);
    if (this._disposed) return;

    const fragments = this._components.get(OBC.FragmentsManager);

    // The models still run in parallel; awaiting them all lets `update()`
    // resolve once the sections are really there (#873).
    const updates: Promise<void>[] = [];
    if (modelIdMap) {
      for (const [modelId, localIds] of Object.entries(modelIdMap)) {
        const model = fragments.list.get(modelId);
        if (!model) continue;
        updates.push(this.updateMeshes(modelId, styleName, [...localIds]));
      }
    } else {
      for (const [modelId] of fragments.list) {
        updates.push(this.updateMeshes(modelId, styleName));
      }
    }
    await Promise.all(updates);
  }

  /**
   * Updates the clip edges based on the provided groups and their associated styles and data.
   * If no groups are specified, all items will be updated.
   *
   * @param groups - An optional array of group names to filter which items should be updated.
   * @returns A promise that resolves when the update process is complete.
   */
  async update(groups?: string[]) {
    const updates: Promise<void>[] = [];
    for (const [group, { data, style: styleName }] of this.items) {
      if (groups && !groups.includes(group)) continue;
      updates.push(this.create(styleName, data));
    }
    await Promise.all(updates);
  }

  /** {@link OBC.Disposable.dispose} */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    const disposer = this._components.get(OBC.Disposer);
    // Disposing materials here is safe because the section meshes only
    // ever mount per-instance clones of the style materials (see
    // `getStyleMeshes`), never the shared originals from ClipStyler.styles.
    disposer.destroy(this.three, true, true);
    this._modelStyleGeometries.clear();
    for (const off of this._clipperUnlisten) off();
    this._clipperUnlisten.length = 0;
    this._modelsUnlisten?.();
    this._modelsUnlisten = null;
    // Unsubscribe from the renderer's clipping-planes event.
    this.world = null;
    this.items.clear();
    this.onDisposed.trigger();
    this.onDisposed.reset();
  }
}
