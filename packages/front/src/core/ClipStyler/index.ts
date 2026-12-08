import * as OBC from "@thatopen/components";
import * as FRAGS from "@thatopen/fragments";
import * as THREE from "three";
import { ClipStyle, ClipEdges, ClipEdgesCreationConfig } from "./src";

/**
 * A component that can style Clipping Planes by adding edges and fills. 📕 [Tutorial](https://docs.thatopen.com/Tutorials/Components/Front/ClipStyler). 📘 [API](https://docs.thatopen.com/api/@thatopen/components-front/classes/ClipStyler).
 */
export class ClipStyler extends OBC.Component implements OBC.Disposable {
  /**
   * A unique identifier for the component.
   * This UUID is used to register the component within the Components system.
   */
  static readonly uuid = "24dfc306-a3c4-410f-8071-babc4afa5e4d" as const;

  /** {@link OBC.Disposable.onDisposed} */
  readonly onDisposed = new OBC.Event();

  /** {@link OBC.Component.enabled} */
  enabled = true;

  /**
   * Represents the current world instance used by the ClipStyler.
   * This can be an instance of `OBC.World` or `null` if no world is set.
   * You can still specify other world during the ClipEdges creation.
   */
  world: OBC.World | null = null;

  readonly styles = new FRAGS.DataMap<string, ClipStyle>();

  // Developers are not supposed to set anything in the list
  // It is done automatically
  readonly list = new FRAGS.DataMap<string, ClipEdges>();

  private _visible = true;

  /** Linked edges hidden because their clipping plane is disabled (#878). */
  private _planeDisabled = new Set<ClipEdges>();

  /** Linked edges hidden while their clipping plane is dragged. */
  private _dragged = new Set<ClipEdges>();

  /**
   * Gets the visibility state of the edges.
   */
  get visible() {
    return this._visible;
  }

  /**
   * Sets the visibility state of the edges.
   * @param {boolean} active - The new visibility state.
   */
  set visible(active: boolean) {
    this._visible = active;
    for (const [, edges] of this.list) {
      edges.visible =
        active && !this._planeDisabled.has(edges) && !this._dragged.has(edges);
    }
  }

  constructor(components: OBC.Components) {
    super(components);
    this.components.list.set(ClipStyler.uuid, this);
    this.setEvents();
  }

  private setEvents() {
    this.list.onBeforeDelete.add(({ value: edges }) => edges.dispose());
  }

  private setEdgesConfig(edges: ClipEdges, config: ClipEdgesCreationConfig) {
    edges.world = config?.world ?? this.world;
    if (config?.items) {
      for (const [name, data] of Object.entries(config.items)) {
        edges.items.set(name, data);
      }
    }
    const id = config?.id ?? OBC.UUID.create();
    this.list.set(id, edges);
    // Edges disposed from outside (for example by their linked plane) leave
    // the list, so nothing keeps updating a section that is gone (#876).
    // Deleting from the list disposes them too; `dispose()` runs once.
    edges.onDisposed.add(() => {
      if (this.list.get(id) === edges) this.list.delete(id);
    });
  }

  /**
   * Creates a new instance of `ClipEdges` using the specified plane and optional configuration.
   *
   * @param plane - The `THREE.Plane` object used to define the clipping plane.
   * @param config - Optional configuration for the edges creation.
   * @returns A new instance of `ClipEdges` initialized with the specified plane and configuration.
   * @remarks The given plane won't be copied during the ClipEdges creation.
   */
  create(plane: THREE.Plane, config?: ClipEdgesCreationConfig) {
    const edges = new ClipEdges(this.components, plane);
    if (config) this.setEdgesConfig(edges, config);
    return edges;
  }

  /**
   * Creates and configures clip edges from a given view.
   *
   * This method generates clip edges based on the provided view's plane and optional configuration.
   * If the `link` option in the configuration is enabled (default is `true`), the clip edges are
   * dynamically linked to the view's lifecycle events, ensuring proper disposal, updates, and visibility
   * synchronization with the view's state.
   *
   * @param view - The view object from which the clip edges are created.
   * @param config - Optional configuration for clip edge creation.
   * @returns The created clip edges object, configured and optionally linked to the view's lifecycle.
   */
  createFromView(view: OBC.View, config?: ClipEdgesCreationConfig) {
    const edges = this.create(view.plane, config);
    const link = config?.link !== undefined ? config.link : true;
    if (link) {
      view.onDisposed.add(() => edges.dispose());
      view.onUpdated.add(() => edges.update());
      view.onStateChanged.add(() => (edges.visible = view.open));
    }
    return edges;
  }

  /**
   * Creates and returns styled edges from a clipping plane identified by its ID.
   * Optionally, a configuration object can be provided to customize the creation process.
   *
   * @param id - The unique identifier of the clipping plane to create edges from.
   * @param config - Optional configuration for edge creation, including visibility and linking behavior.
   *
   * @returns The created edges styled from the clipping plane.
   *
   * @remarks
   * - If `config.link` is `true` (default), the edges will automatically update when the clipping plane's dragging ends
   *   and will be disposed of when the clipping plane is disposed.
   */
  createFromClipping(id: string, config?: ClipEdgesCreationConfig) {
    const clipper = this.components.get(OBC.Clipper);
    const clippingPlane = clipper.list.get(id);
    if (!clippingPlane) {
      throw new Error(`ClipStyler: Clipping plane with ID ${id} not found.`);
    }
    const edges = this.create(clippingPlane.three, config);
    edges.visible = true;
    const link = config?.link !== undefined ? config.link : true;
    if (link) {
      // A dragged plane hides its old section: the cut is retaken when the
      // drag ends, which can take a while on a large model, and until then
      // the old lines and fills would float where the plane no longer is.
      // Shown again when the cut for the LAST drag is in, so a drag that
      // ends while an earlier cut still runs does not bring that one back.
      let drags = 0;
      const showIfAllowed = () => {
        if (this._planeDisabled.has(edges) || this._dragged.has(edges)) return;
        edges.visible = this._visible;
      };
      const onDraggingStarted = () => {
        drags++;
        this._dragged.add(edges);
        edges.visible = false;
      };
      const onDraggingEnded = async () => {
        const mine = drags;
        let failed = false;
        try {
          await edges.update();
        } catch (error) {
          failed = true;
          console.warn("ClipStyler: the section could not be updated.", error);
        }
        // A newer drag started meanwhile: the cut that one ends with shows it.
        if (mine !== drags) return;
        this._dragged.delete(edges);
        // A failed cut is not shown where the plane no longer is.
        if (!failed) showIfAllowed();
      };
      const onPlaneDisposed = () => edges.dispose();
      clippingPlane.onDraggingStarted.add(onDraggingStarted);
      clippingPlane.onDraggingEnded.add(onDraggingEnded);
      clippingPlane.onDisposed.add(onPlaneDisposed);
      // Follow the plane's enabled state: a disabled plane no longer cuts
      // the model, so its section hides, and it shows again with a fresh
      // update when the plane is enabled (#878). The plane reports its
      // changes through `clipper.list.onItemUpdated`.
      let enabled = clippingPlane.enabled;
      const onPlaneUpdated = ({ value }: { value: OBC.SimplePlane }) => {
        if (value !== clippingPlane || value.enabled === enabled) return;
        enabled = value.enabled;
        if (enabled) {
          this._planeDisabled.delete(edges);
          showIfAllowed();
          edges.update();
        } else {
          this._planeDisabled.add(edges);
          edges.visible = false;
        }
      };
      clipper.list.onItemUpdated.add(onPlaneUpdated);
      if (!enabled) {
        this._planeDisabled.add(edges);
        edges.visible = false;
      }
      edges.onDisposed.add(() => {
        clippingPlane.onDraggingStarted.remove(onDraggingStarted);
        clippingPlane.onDraggingEnded.remove(onDraggingEnded);
        clippingPlane.onDisposed.remove(onPlaneDisposed);
        clipper.list.onItemUpdated.remove(onPlaneUpdated);
        this._planeDisabled.delete(edges);
        this._dragged.delete(edges);
      });
    }
    return edges;
  }

  /**
   * Re-applies the current properties of a style (color, opacity, line
   * width) to every section currently using it. Each section renders with
   * a per-instance clone of the style material (so sections can carry
   * their own clipping planes and be disposed without breaking other
   * sections sharing the style): after mutating a style's material (e.g.
   * changing its color from a UI control), call this so the change shows
   * on the rendered sections.
   *
   * @param name - The name of the style to re-apply.
   */
  updateStyle(name: string) {
    for (const [, edges] of this.list) {
      edges.syncStyle(name);
    }
  }

  /** {@link OBC.Disposable.dispose} */
  dispose() {
    this.styles.clear();
    this.list.clear();
    this.onDisposed.trigger(ClipStyler.uuid);
  }
}

export * from "./src";
