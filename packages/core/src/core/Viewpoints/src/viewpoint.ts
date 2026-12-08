/* eslint-disable camelcase */
import * as THREE from "three";
import * as FRAGS from "@thatopen/fragments";
import { UUID, XML } from "../../../utils";
import {
  ViewpointVector,
  BCFViewpoint,
  ViewpointCamera,
  ViewpointOrthogonalCamera,
  ViewpointPerspectiveCamera,
} from "./types";
import {
  CameraProjection,
  OrthoPerspectiveCamera,
} from "../../OrthoPerspectiveCamera";
import { Components } from "../../Components";
import { World } from "../../Types";
import { FragmentsManager } from "../../../fragments/FragmentsManager";
import { BCFTopics } from "../../../openbim/BCFTopics";
import { Clipper } from "../../Clipper";
import { Viewpoints } from "..";
import { Hider } from "../../../fragments";

type ClippingPlaneData = {
  location: ViewpointVector;
  direction: ViewpointVector;
};

/** three.js axes (Y up) to BCF axes (Z up). `+ 0` turns -0 into 0. */
const toBCFAxes = (v: THREE.Vector3): ViewpointVector => ({
  x: v.x + 0,
  y: -v.z + 0,
  z: v.y + 0,
});

/** BCF axes (Z up) to three.js axes (Y up). */
const fromBCFAxes = (v?: Partial<ViewpointVector>) =>
  new THREE.Vector3(Number(v?.x ?? 0), Number(v?.z ?? 0), -Number(v?.y ?? 0));

/** Rotates (and scales) a direction by a matrix, ignoring its translation, without normalizing it. */
const rotate = (v: THREE.Vector3, matrix: THREE.Matrix4) =>
  v.applyMatrix3(new THREE.Matrix3().setFromMatrix4(matrix));

const toVector = (v: THREE.Vector3): ViewpointVector => ({
  x: v.x,
  y: v.y,
  z: v.z,
});

/**
 * Represents a BCF compliant viewpoint from BuildingSMART. The Viewpoint class provides methods for managing and interacting with viewpoints. It includes functionality for setting viewpoint properties, updating the camera, applying color to components, and serializing the viewpoint for export.
 */
export class Viewpoint {
  /**
   * The `format_version` written by `toJSON()` when
   * `Viewpoints.config.bcfCompliantJSON` is on. See {@link BCFViewpoint.format_version}.
   */
  static readonly jsonFormatVersion = 2;

  title?: string;
  readonly guid = UUID.create();

  /**
   * ClippingPlanes can be used to define a subsection of a building model that is related to the topic.
   * Each clipping plane is defined by Location and Direction.
   * The Direction vector points in the invisible direction meaning the half-space that is clipped.
   */
  readonly clippingPlanes = new FRAGS.DataSet<string>();

  camera: ViewpointPerspectiveCamera | ViewpointOrthogonalCamera = {
    aspect_ratio: 1,
    field_of_view: 60,
    camera_direction: { x: 0, y: 0, z: 0 },
    camera_view_point: { x: 0, y: 0, z: 0 },
    camera_up_vector: { x: 0, y: 1, z: 0 },
  };

  customData: Record<string, any> = {};

  /**
   * A list of components GUIDs to hide when defaultVisibility = true or to show when defaultVisibility = false
   */
  readonly exceptionComponents = new FRAGS.DataSet<string>();

  /**
   * A list of components GUIDs that should be selected (highlighted) when displaying a viewpoint.
   */
  readonly selectionComponents = new FRAGS.DataSet<string>(); // this is not directly a ModelIdMap because a viewpoint should be able to reference elements from models that are not loaded, usually from information comming externally

  /**
   * A map of colors and components GUIDs that should be colorized when displaying a viewpoint.
   * For this to work, call viewpoint.colorize()
   */
  readonly componentColors = new FRAGS.DataMap<string, string[]>();

  /**
   * Boolean flags to allow fine control over the visibility of spaces.
   * A typical use of these flags is when DefaultVisibility=true but spaces should remain hidden.
   * @default false
   */
  spacesVisible = false;

  /**
   * Boolean flags to allow fine control over the visibility of space boundaries.
   * A typical use of these flags is when DefaultVisibility=true but space boundaries should remain hidden.
   * @default false
   */
  spaceBoundariesVisible = false;

  /**
   * Boolean flags to allow fine control over the visibility of openings.
   * A typical use of these flags is when DefaultVisibility=true but openings should remain hidden.
   * @default false
   */
  openingsVisible = false;

  /**
   * When true, all components should be visible unless listed in the exceptions
   * When false all components should be invisible unless listed in the exceptions
   */
  defaultVisibility = true;

  /**
   * The snapshotID that will be used for this viewpoint when exported.
   */
  snapshot = this.guid;

  async getSelectionMap() {
    const fragments = this._components.get(FragmentsManager);
    const modelIdMap = await fragments.guidsToModelIdMap([
      ...this.selectionComponents,
    ]);
    return modelIdMap;
  }

  async getExceptionMap() {
    const fragments = this._components.get(FragmentsManager);
    const modelIdMap = await fragments.guidsToModelIdMap([
      ...this.exceptionComponents,
    ]);
    return modelIdMap;
  }

  /**
   * Retrieves the projection type of the viewpoint's camera.
   *
   * @returns A string representing the projection type of the viewpoint's camera.
   *          It can be either 'Perspective' or 'Orthographic'.
   */
  get projection(): CameraProjection {
    if ("field_of_view" in this.camera) return "Perspective";
    return "Orthographic";
  }

  /**
   * Retrieves the position vector of the viewpoint's camera.
   *
   * @returns A THREE.Vector3 representing the position of the viewpoint's camera.
   */
  get position() {
    const fragments = this._components.get(FragmentsManager);
    const { camera_view_point } = this.camera;
    const { x, y, z } = camera_view_point;
    const vector = new THREE.Vector3(x, y, z);
    fragments.applyBaseCoordinateSystem(vector, new THREE.Matrix4());
    return vector;
  }

  /**
   * Sets the position of the viewpoint's camera.
   * @param value - The new position for the viewpoint's camera.
   */
  set position(value: THREE.Vector3) {
    // The camera is stored relative to the base coordination matrix (the
    // getter applies it), so store the world value without it.
    const fragments = this._components.get(FragmentsManager);
    const position = value
      .clone()
      .applyMatrix4(fragments.baseCoordinationMatrix.clone().invert());

    this.camera.camera_view_point = {
      x: position.x,
      y: position.y,
      z: position.z,
    };
  }

  /**
   * Retrieves the direction vector of the viewpoint's camera.
   * @returns A THREE.Vector3 representing the direction of the viewpoint's camera.
   */
  get direction() {
    const { camera_direction } = this.camera;
    const { x, y, z } = camera_direction;
    const vector = new THREE.Vector3(x, y, z);
    return vector;
  }

  private _components: Components;

  private _world: World | null = null;

  /**
   * True when the stored field of view / view to world scale is known to be
   * exact (captured by `updateCamera()`, imported from BCF-XML or read from
   * versioned JSON), so `go()` can restore it. Unversioned JSON saved by
   * older versions may hold a wrong orthographic scale, so for that data
   * `go()` keeps the old behaviour and leaves the projection settings alone.
   */
  private _exactProjection = false;

  /** Clipping planes given to set() before the viewpoint had a world. */
  private _pendingClippingPlanes: { plane: ClippingPlaneData; bcf: boolean }[] =
    [];

  /**
   * Represents the world in which the viewpoint will take effect.
   */
  set world(value: World | null) {
    this._world = value;
  }

  get world() {
    return this._world;
  }

  private get _managerVersion() {
    const manager = this._components.get(BCFTopics);
    return manager.config.version;
  }

  /**
   * Retrieves the list of BCF topics associated with the current viewpoint.
   *
   * @remarks
   * This function retrieves the BCFTopics manager from the components,
   * then filters the list of topics to find those associated with the current viewpoint.
   *
   * @returns An array of BCF topics associated with the current viewpoint.
   */
  get topics() {
    const manager = this._components.get(BCFTopics);
    const topicsList = [...manager.list.values()];
    const topics = topicsList.filter((topic) =>
      topic.viewpoints.has(this.guid),
    );
    return topics;
  }

  constructor(
    components: Components,
    data?: Partial<BCFViewpoint & { title: string }>,
  ) {
    this._components = components;
    if (data) {
      this.guid = data.guid ?? this.guid;
      this.set(data);
    }
    this.setEvents();
  }

  private notifyUpdate = () => {
    const manager = this._components.get(Viewpoints);
    manager.list.set(this.guid, this);
  };

  // TODO: Remove the notifyUpdate when needed
  private setEvents() {
    this.selectionComponents.onUpdated.add(this.notifyUpdate);
    this.exceptionComponents.onUpdated.add(this.notifyUpdate);
    this.clippingPlanes.onUpdated.add(this.notifyUpdate);
    this.componentColors.onItemSet.add(this.notifyUpdate);
    this.componentColors.onItemDeleted.add(this.notifyUpdate);
    this.componentColors.onItemUpdated.add(this.notifyUpdate);
    this.componentColors.onCleared.add(this.notifyUpdate);
  }

  /**
   * Fully replace the properties of the viewpoint with the provided data.
   * The properties not included will remain unchanged.
   *
   * @remarks The guid will be ommited as it shouldn't change after it has been initially set.
   *
   * @param data - An object containing the properties to be set.
   */
  set(data: Partial<BCFViewpoint>) {
    // Properties not included remain unchanged, the title too. An explicit
    // `title: undefined` still clears it.
    if ("title" in data) this.title = data.title;

    const {
      components,
      perspective_camera,
      orthogonal_camera,
      clipping_planes,
    } = data;

    if (components) {
      const { selection, visibility, coloring } = components;

      if (selection) {
        this.selectionComponents.clear();
        for (const { ifc_guid } of selection) {
          if (!ifc_guid) continue;
          this.selectionComponents.add(ifc_guid);
        }
      }

      if (visibility) {
        const { default_visibility, exceptions, view_setup_hints } = visibility;

        if (default_visibility !== undefined) {
          this.defaultVisibility = default_visibility;
        }

        if (exceptions) {
          this.exceptionComponents.clear();
          for (const { ifc_guid } of exceptions) {
            if (!ifc_guid) continue;
            this.exceptionComponents.add(ifc_guid);
          }
        }

        if (view_setup_hints) {
          const { spaces_visible, space_boundaries_visible, openings_visible } =
            view_setup_hints;

          if (spaces_visible !== undefined) {
            this.spacesVisible = spaces_visible;
          }

          if (space_boundaries_visible !== undefined) {
            this.spaceBoundariesVisible = space_boundaries_visible;
          }

          if (openings_visible !== undefined) {
            this.openingsVisible = openings_visible;
          }
        }
      }

      if (coloring) {
        this.componentColors.clear();
        for (const description of coloring) {
          const { color, components } = description;
          const guids = components
            .map((component) => component.ifc_guid)
            .filter((guid) => guid !== null) as string[];
          this.componentColors.set(color, guids);
        }
      }
    }

    const bcf = (data.format_version ?? 1) >= Viewpoint.jsonFormatVersion;

    if (perspective_camera || orthogonal_camera) {
      const source = perspective_camera ?? orthogonal_camera!;
      if (bcf) {
        this.camera = this.cameraFromBCF(source);
        this._exactProjection = true;
      } else {
        // Unversioned JSON: taken as it is, exactly as before.
        this.camera = source;
        this._exactProjection = false;
      }
    }

    if (clipping_planes) {
      for (const plane of clipping_planes) {
        if (this.world) {
          this.createClippingPlane(this.world, plane, bcf);
        } else {
          // No world yet (Viewpoints.create(data) and BCFTopics.load give it
          // after the constructor ran set()): keep the plane and make it in
          // go(), instead of dropping it.
          this._pendingClippingPlanes.push({ plane, bcf });
        }
      }
    }

    this.notifyUpdate();
  }

  /**
   * Sets the viewpoint of the camera in the world.
   *
   * @remarks
   * This function calculates the target position based on the viewpoint information.
   * It sets the visibility of the viewpoint components and then applies the viewpoint using the camera's controls.
   *
   * @param transition - Indicates whether the camera movement should have a transition effect.
   *                      Default value is `true`.
   *
   * @throws An error if the world's camera does not have camera controls.
   *
   * @returns A Promise that resolves when the camera has been set: `true` when
   * the viewpoint was applied, `false` when there was nothing to apply it to
   * (the viewpoint has no world; set `world` on it, or `Viewpoints.world`
   * before creating or loading viewpoints, e.g. with `BCFTopics.load`) or no
   * camera data in it.
   */
  async go(_config?: {
    transition?: boolean;
    applyClippings?: boolean;
    clippingsVisibility?: boolean;
    applyVisibility?: boolean;
  }) {
    // As the beta: `go()` says whether it went, so no world is `false`, not a throw.
    if (!this.world) return false;

    const { camera } = this.world;
    if (!(camera instanceof OrthoPerspectiveCamera)) {
      throw new Error(
        "Viewpoint: the world's camera component must be of type OrthoPerspectiveCamera to switch between perspective and orthographic projections.",
      );
    }

    const { transition, applyClippings, applyVisibility, clippingsVisibility } =
      {
        transition: true,
        applyClippings: true,
        applyVisibility: true,
        clippingsVisibility: true,
        ..._config,
      };

    this.createPendingClippingPlanes();

    // Switching to perspective is async (it ends with a zoomTo), so wait for
    // it before moving the camera.
    await camera.projection.set(this.projection);

    const basePosition = new THREE.Vector3(
      this.camera.camera_view_point.x,
      this.camera.camera_view_point.y,
      this.camera.camera_view_point.z,
    );

    const baseTarget = new THREE.Vector3(
      this.camera.camera_direction.x,
      this.camera.camera_direction.y,
      this.camera.camera_direction.z,
    );

    if (
      basePosition.equals(new THREE.Vector3()) &&
      baseTarget.equals(new THREE.Vector3())
    ) {
      return false;
    }

    const position = this.position;
    const direction = this.direction;

    // Default target based on the viewpoint information
    const factor = 80;
    const target = {
      x: position.x + direction.x * factor,
      y: position.y + direction.y * factor,
      z: position.z + direction.z * factor,
    };

    this.alignTargetToUp(direction, target, factor);

    const promises = [];

    if (applyClippings) this.setClippingState(true);
    if (applyVisibility) promises.push(this.applyVisibility());
    this.setClippingVisibility(clippingsVisibility);

    promises.push(
      camera.controls.setLookAt(
        position.x,
        position.y,
        position.z,
        target.x,
        target.y,
        target.z,
        transition,
      ),
    );

    if (this._exactProjection) {
      const zoom = this.applyProjectionSettings(camera);
      if (zoom !== null) {
        promises.push(camera.controls.zoomTo(zoom, transition));
      }
    }

    await Promise.all(promises);
    return true;
  }

  /**
   * The stored up vector, normalized, if it is a usable image up for the
   * given view direction (non-zero and roughly orthogonal to it). Data saved
   * by earlier versions holds (0, 1, 0) or (0, 0, 0), which fails this check
   * for the views where it would matter, so their behaviour does not change.
   */
  private getValidUp(direction: THREE.Vector3) {
    const stored = this.camera.camera_up_vector;
    if (!stored) return null;
    const up = new THREE.Vector3(
      Number(stored.x),
      Number(stored.y),
      Number(stored.z),
    );
    if (!(up.lengthSq() > 1e-12) || !Number.isFinite(up.lengthSq())) {
      return null;
    }
    up.normalize();
    const dir = direction.clone().normalize();
    if (Math.abs(up.dot(dir)) > 0.1) return null;
    return up;
  }

  /**
   * The camera controls keep the world Y as up, so the image rotation of a
   * view looking straight down or up is decided by the tiny horizontal
   * offset between camera and target. For those views, nudge the target
   * towards the stored up vector so the image comes out with that up, as in
   * a plan view exported by another tool. Other views are left untouched:
   * their image up already follows the world Y.
   */
  private alignTargetToUp(
    direction: THREE.Vector3,
    target: { x: number; y: number; z: number },
    distance: number,
  ) {
    const dir = direction.clone().normalize();
    if (Math.abs(dir.y) < 0.999) return;
    const up = this.getValidUp(direction);
    if (!up) return;
    // Looking down, the image up is where the target leans; looking up, the
    // opposite.
    const lean = up.multiplyScalar(-Math.sign(dir.y) * distance * 1e-3);
    target.x += lean.x;
    target.y += lean.y;
    target.z += lean.z;
  }

  /**
   * Restores the field of view of a perspective viewpoint. For an
   * orthographic one, returns the zoom that shows `view_to_world_scale`
   * (the visible height) with the current frustum, or null.
   */
  private applyProjectionSettings(camera: OrthoPerspectiveCamera) {
    if ("field_of_view" in this.camera) {
      const fov = Number(this.camera.field_of_view);
      if (Number.isFinite(fov) && fov > 0 && fov < 180) {
        camera.threePersp.fov = fov;
        camera.threePersp.updateProjectionMatrix();
      }
      return null;
    }
    // The switch to orthographic can be refused (first person mode); never
    // zoom the perspective camera with an orthographic scale.
    const isOrtho = camera.three === camera.threeOrtho;
    if ("view_to_world_scale" in this.camera && isOrtho) {
      const scale = Number(this.camera.view_to_world_scale);
      const { top, bottom } = camera.threeOrtho;
      const zoom = (top - bottom) / scale;
      if (Number.isFinite(zoom) && zoom > 0) return zoom;
    }
    return null;
  }

  /**
   * Updates the camera settings of the viewpoint based on the current world's camera and renderer.
   * @returns A boolean indicating if the camera data was updated or not.
   */
  async updateCamera(takeSnapshot = true) {
    return new Promise<boolean>((resolve) => {
      if (!this.world) {
        resolve(false);
        return;
      }

      const { camera, renderer } = this.world;
      if (!renderer) {
        throw new Error("Viewpoint: the world needs to have a renderer!");
      }

      if (!camera.hasCameraControls()) {
        throw new Error("Viewpoint: world's camera need camera controls!");
      }

      const threeCamera = camera.three;
      const position = threeCamera.getWorldPosition(new THREE.Vector3());
      const direction = threeCamera.getWorldDirection(new THREE.Vector3());

      const { width, height } = renderer.getSize();
      let aspect_ratio = width / height;

      // If the renderer exists but there is no HTMLElement, then aspect will be 0 / 0. In that case, use 1 as a fallback.
      if (Number.isNaN(aspect_ratio)) aspect_ratio = 1;

      const fragments = this._components.get(FragmentsManager);
      position.applyMatrix4(fragments.baseCoordinationMatrix.clone().invert());

      // The up direction of the image: the camera's local +Y in world space.
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(
        threeCamera.getWorldQuaternion(new THREE.Quaternion()),
      );

      const partialCamera: ViewpointCamera = {
        aspect_ratio,
        camera_view_point: { x: position.x, y: position.y, z: position.z },
        camera_direction: { x: direction.x, y: direction.y, z: direction.z },
        camera_up_vector: { x: up.x, y: up.y, z: up.z },
      };

      if (threeCamera instanceof THREE.PerspectiveCamera) {
        this.camera = {
          ...partialCamera,
          field_of_view: threeCamera.fov,
        };
      } else if (threeCamera instanceof THREE.OrthographicCamera) {
        // The orthographic camera zooms through `zoom`, so the visible height
        // is the frustum height divided by it.
        this.camera = {
          ...partialCamera,
          view_to_world_scale:
            (threeCamera.top - threeCamera.bottom) / (threeCamera.zoom || 1),
        };
      }

      this._exactProjection = true;

      if (takeSnapshot) {
        // (A picture that cannot be taken loses only the picture: the camera is kept.)
        this.captureSnapshot(resolve, true);
      } else {
        this.notifyUpdate();
        resolve(true);
      }
    });
  }

  /**
   * Captures a snapshot of the current viewpoint and stores it in the snapshots manager.
   */
  takeSnapshot() {
    return new Promise<boolean>((resolve) => {
      if (!this.world) {
        resolve(false);
        return;
      }

      const { renderer } = this.world;
      if (!renderer) {
        throw new Error("Viewpoint: the world needs to have a renderer!");
      }

      this.captureSnapshot(resolve, false);
    });
  }

  /**
   * Renders the world and stores the canvas as this viewpoint's snapshot.
   * By default the scene is rendered directly, as before. With
   * `Viewpoints.config.snapshotWithRendererUpdate`, it goes through the
   * renderer's own `update()`, so postproduction is in the image too.
   * Under WebGPU, see {@link captureWebGPU}. `noPicture` is what `resolve`
   * gets when no picture should be taken at all.
   */
  private captureSnapshot(
    resolve: (value: boolean) => void,
    noPicture: boolean,
  ) {
    const world = this.world!;
    const renderer = world.renderer!;
    const manager = this._components.get(Viewpoints);
    const canvas = renderer.three.domElement;

    if ((renderer.three as { isWebGPURenderer?: boolean }).isWebGPURenderer) {
      this.captureWebGPU(resolve, noPicture);
      return;
    }

    const read = () => {
      canvas.toBlob(async (blob) => {
        if (blob) {
          const data = await blob.arrayBuffer();
          const buffer = new Uint8Array(data);
          manager.snapshots.set(this.guid, buffer);
        }
        this.notifyUpdate();
        resolve(true);
      });
    };

    if (manager.config.snapshotWithRendererUpdate) {
      // MANUAL renderers skip update() unless they are flagged. The flag
      // lives on SimpleRenderer (and the renderers built on it).
      if ("needsUpdate" in renderer) {
        (renderer as { needsUpdate: boolean }).needsUpdate = true;
      }
      // The canvas must be read in the same task as the render, before the
      // browser clears the drawing buffer, so read right after update().
      const result = renderer.update();
      if (result instanceof Promise) {
        result.then(read);
      } else {
        read();
      }
      return;
    }

    renderer.three.render(world.scene.three, world.camera.three);
    read();
  }

  /**
   * The WebGPU snapshot, as the beta takes it. A WebGPU canvas read after the
   * frame that drew it reads back blank, so:
   * 1. The frame already drawn, where the renderer gives it (a `screenshot()`
   *    of the frame as shown, postproduction and all): nothing is drawn again.
   *    A lost device, or no frame drawn in time, gives no picture and no other
   *    way is tried: a second render of the whole scene on a GPU that cannot
   *    keep up is what loses the device.
   * 2. Otherwise the scene drawn into a render target and read back
   *    asynchronously, never waited for longer than {@link READ_BACK_MS}. The
   *    postproduction passes are not in it, only the scene.
   */
  private async captureWebGPU(
    resolve: (value: boolean) => void,
    noPicture: boolean,
  ) {
    const world = this.world!;
    const renderer = world.renderer!;
    const manager = this._components.get(Viewpoints);
    const shown = await pictureAsShown(renderer);
    if (shown === NO_PICTURE) {
      console.warn(
        "Viewpoint: no picture taken (the GPU drew no frame in time, or its device was lost)",
      );
      this.notifyUpdate();
      resolve(noPicture);
      return;
    }
    try {
      const bytes = shown
        ? new Uint8Array(await shown.arrayBuffer())
        : await pictureFromRenderTarget(
            renderer.three,
            world.scene.three,
            world.camera.three,
          );
      if (bytes) manager.snapshots.set(this.guid, bytes);
    } catch {
      // No snapshot rather than a failed viewpoint update.
    }
    this.notifyUpdate();
    resolve(true);
  }

  /**
   * Updates the collection of clipping planes by clearing the current set and adding enabled planes
   * from the associated `Clipper` component.
   */
  updateClippingPlanes() {
    this._pendingClippingPlanes = [];
    this.clippingPlanes.clear();
    const clipper = this._components.get(Clipper);
    for (const [id, plane] of clipper.list) {
      if (!plane.enabled) continue;
      this.clippingPlanes.add(id);
    }
  }

  /**
   * Applies visibility settings to components based on default visibility, exceptions, and selections.
   *
   * This method adjusts the visibility of components using the `Hider` instance. It ensures that:
   * - The default visibility is applied to all components.
   * - Exceptions are handled to override the default visibility.
   * - Selected components are always visible.
   */
  async applyVisibility() {
    const hider = this._components.get(Hider);
    hider.set(this.defaultVisibility);
    const exception = await this.getExceptionMap();
    hider.set(!this.defaultVisibility, exception);
    const selection = await this.getSelectionMap();
    hider.set(true, selection); // Always make sure the selection is visible
  }

  // TODO: Analyze how this works along with the Highlighter
  /**
   * Asynchronously sets the colorization state for the viewpoint's components.
   * When the state is true, it applies the defined component colors to the corresponding fragments.
   * When the state is false, it resets the highlight for the corresponding fragments.
   *
   * @param state - A boolean indicating whether to apply or reset the colorization.
   *                If true, the components will be colorized. If false, the colorization will be reset.
   * @returns A Promise that resolves when all colorization or reset operations are complete.
   * @remarks Be careful when using this method along with the Highlighter as it can cause unwanted results
   */
  async setColorizationState(state: boolean) {
    const fragments = this._components.get(FragmentsManager);
    const promises = [];
    if (state) {
      for (const [color, guids] of this.componentColors) {
        const hexColorString = `#${color}`;
        const modelIdMap = await fragments.guidsToModelIdMap(guids);
        for (const [modelId, localIds] of Object.entries(modelIdMap)) {
          const model = fragments.list.get(modelId);
          if (!model) continue;
          promises.push(
            model.highlight([...localIds], {
              customId: hexColorString,
              color: new THREE.Color(hexColorString),
              renderedFaces: FRAGS.RenderedFaces.ONE,
              opacity: 1,
              transparent: false,
            }),
          );
        }
      }
    } else {
      for (const [_, guids] of this.componentColors) {
        const modelIdMap = await fragments.guidsToModelIdMap(guids);
        for (const [modelId, localIds] of Object.entries(modelIdMap)) {
          const model = fragments.list.get(modelId);
          if (!model) continue;
          promises.push(model.resetHighlight([...localIds]));
        }
      }
    }
    promises.push(fragments.core.update(true));
    await Promise.all(promises);
  }

  /**
   * Sets the enabled state of all clipping planes associated with this viewpoint.
   * @param state A boolean indicating whether the clipping planes should be enabled or disabled.
   */
  setClippingState(state: boolean) {
    const clipper = this._components.get(Clipper);
    for (const [id, plane] of clipper.list) {
      plane.enabled = state && this.clippingPlanes.has(id);
    }
  }

  /**
   * Sets the visibility of all clipping planes associated with this viewpoint.
   *
   * @param visibility - A boolean indicating whether the clipping planes should be visible (`true`) or hidden (`false`).
   */
  setClippingVisibility(visibility: boolean) {
    const clipper = this._components.get(Clipper);
    for (const id of this.clippingPlanes) {
      const plane = clipper.list.get(id);
      if (!plane) continue;
      plane.visible = visibility;
    }
  }

  private async createComponentTags(from: "selection" | "exception") {
    const fragments = this._components.get(FragmentsManager);
    const manager = this._components.get(BCFTopics);
    let tags = "";
    if (manager.config.includeSelectionTag) {
      const modelIdMap =
        from === "selection"
          ? await this.getSelectionMap()
          : await this.getExceptionMap();
      for (const modelID in modelIdMap) {
        const model = fragments.list.get(modelID);
        if (!model) continue;
        const localIds = modelIdMap[modelID];
        for (const localId of localIds) {
          const item = model.getItem(localId);
          const globalID = await item.getGuid();
          if (!globalID) continue;
          const tag = (await item.getAttributes())?.getValue("Tag");
          const guid = XML.escape(globalID);
          if (tag && manager.config.schemaCompliantExport) {
            // The schema has AuthoringToolId as a child element (2.1 and 3.0).
            tags += `\n<Component IfcGuid="${guid}"><AuthoringToolId>${XML.escape(tag)}</AuthoringToolId></Component>`;
          } else {
            let tagAttribute: string | null = null;
            if (tag) tagAttribute = `AuthoringToolId="${XML.escape(tag)}"`;
            tags += `\n<Component IfcGuid="${guid}" ${tagAttribute ?? ""} />`;
          }
        }
      }
    } else {
      // Exceptions hold the exception components, not the selection.
      const guids =
        from === "selection"
          ? this.selectionComponents
          : this.exceptionComponents;
      tags = [...guids]
        .map((globalId) => `<Component IfcGuid="${XML.escape(globalId)}" />`)
        .join(`\n`);
    }
    return tags;
  }

  private createColorTags(version: string) {
    const manager = this._components.get(BCFTopics);
    // BCF 3.0 wraps a colour's components in <Components>; 2.1 does not.
    const wrap = manager.config.schemaCompliantExport && version === "3";
    let colorTags = "";
    for (const [color, components] of this.componentColors.entries()) {
      let tags = components
        .map((globalId) => `\n<Component IfcGuid="${XML.escape(globalId)}" />`)
        .join("\n");
      if (wrap) tags = `<Components>${tags}\n</Components>`;
      colorTags += `<Color Color="${XML.escape(color)}">\n${tags}\n</Color>`;
    }

    if (colorTags.length !== 0) {
      return `<Coloring>\n${colorTags}\n</Coloring>`;
    }

    return `<Coloring />`;
  }

  private createClippingPlane(
    world: World,
    data: ClippingPlaneData,
    bcf: boolean,
  ) {
    const clipper = this._components.get(Clipper);
    const { origin, normal } = this.planeFromJSON(data, bcf);
    const id = clipper.createFromNormalAndCoplanarPoint(world, normal, origin);
    this.clippingPlanes.add(id);
    clipper.list.get(id)!.enabled = false;
    clipper.list.get(id)!.visible = false;
  }

  private createPendingClippingPlanes() {
    if (!this.world || this._pendingClippingPlanes.length === 0) return;
    const pending = this._pendingClippingPlanes;
    this._pendingClippingPlanes = [];
    for (const { plane, bcf } of pending) {
      this.createClippingPlane(this.world, plane, bcf);
    }
  }

  private get _baseMatrix() {
    return this._components.get(FragmentsManager).baseCoordinationMatrix;
  }

  /**
   * BCF-API camera (Z up, model coordinates) to the camera this class keeps:
   * three.js axes, position relative to the base coordination matrix,
   * directions in world space.
   */
  private cameraFromBCF<T extends ViewpointCamera>(camera: T): T {
    const base = this._baseMatrix;
    const position = fromBCFAxes(camera.camera_view_point);
    const direction = rotate(fromBCFAxes(camera.camera_direction), base);
    const up = rotate(fromBCFAxes(camera.camera_up_vector), base);
    return {
      ...camera,
      camera_view_point: toVector(position),
      camera_direction: toVector(direction),
      camera_up_vector: toVector(up),
    };
  }

  /** The inverse of {@link cameraFromBCF}. */
  private cameraToBCF<T extends ViewpointCamera>(camera: T): T {
    const inverse = this._baseMatrix.clone().invert();
    const { camera_view_point, camera_direction, camera_up_vector } = camera;
    const position = new THREE.Vector3(
      camera_view_point.x,
      camera_view_point.y,
      camera_view_point.z,
    );
    const direction = rotate(
      new THREE.Vector3(
        camera_direction.x,
        camera_direction.y,
        camera_direction.z,
      ),
      inverse,
    );
    const up = rotate(
      new THREE.Vector3(
        camera_up_vector?.x ?? 0,
        camera_up_vector?.y ?? 0,
        camera_up_vector?.z ?? 0,
      ),
      inverse,
    );
    return {
      ...camera,
      camera_view_point: toBCFAxes(position),
      camera_direction: toBCFAxes(direction),
      camera_up_vector: toBCFAxes(up),
    };
  }

  /**
   * A JSON clipping plane to the world origin and Clipper normal (a Clipper
   * plane keeps the half its normal points to).
   * @param bcf - false: the unversioned layout, read exactly as before (Y/Z
   * swap only, direction used as the normal). true: BCF-API, relative to the
   * base coordination matrix, direction pointing to the clipped half.
   */
  private planeFromJSON(data: ClippingPlaneData, bcf: boolean) {
    const { location, direction } = data;
    if (!bcf) {
      return {
        origin: new THREE.Vector3(location.x, location.z, -location.y),
        normal: new THREE.Vector3(direction.x, direction.z, -direction.y),
      };
    }
    const base = this._baseMatrix;
    const origin = fromBCFAxes(location).applyMatrix4(base);
    const normal = rotate(fromBCFAxes(direction), base).negate();
    return { origin, normal };
  }

  /** The inverse of {@link planeFromJSON}. */
  private planeToJSON(
    origin: THREE.Vector3,
    normal: THREE.Vector3,
    bcf: boolean,
  ): ClippingPlaneData {
    if (!bcf) {
      return {
        location: { x: origin.x, y: -origin.z, z: origin.y },
        direction: { x: normal.x, y: -normal.z, z: normal.y },
      };
    }
    const inverse = this._baseMatrix.clone().invert();
    const location = origin.clone().applyMatrix4(inverse);
    const direction = rotate(normal.clone(), inverse).negate();
    return {
      location: toBCFAxes(location),
      direction: toBCFAxes(direction),
    };
  }

  /**
   * Converts the current viewpoint instance into a JSON representation compliant with the BCFViewpoint format.
   *
   * @returns A BCF API JSON complaint object representing the viewpoint, including its GUID, components,
   * visibility settings, clipping planes, camera configuration, and snapshot data.
   */
  toJSON() {
    const clipper = this._components.get(Clipper);
    const manager = this._components.get(Viewpoints);
    const bcf = manager.config.bcfCompliantJSON;

    const result: BCFViewpoint = {
      guid: this.guid,
      components: {
        selection: [...this.selectionComponents].map((guid) => {
          return { ifc_guid: guid, authoring_tool_id: null };
        }),
        coloring: [...this.componentColors].map(([color, guids]) => {
          return {
            color,
            components: guids.map((guid) => {
              return { ifc_guid: guid, authoring_tool_id: null };
            }),
          };
        }),
        visibility: {
          default_visibility: this.defaultVisibility,
          exceptions: [...this.exceptionComponents].map((guid) => {
            return { ifc_guid: guid, authoring_tool_id: null };
          }),
          view_setup_hints: {
            spaces_visible: this.spacesVisible,
            space_boundaries_visible: this.spaceBoundariesVisible,
            openings_visible: this.openingsVisible,
          },
        },
      },
      clipping_planes: [...this.clippingPlanes]
        .map((id) => {
          const plane = clipper.list.get(id);
          if (!plane) return null;
          // @ts-ignore TODO: Replace this!
          const origin = plane._controls.worldPosition ?? plane.origin;
          const { normal } = plane;
          return this.planeToJSON(origin, normal, bcf);
        })
        .filter((plane) => plane !== null) as ClippingPlaneData[],
    };

    // Planes not made yet (no world so far) are still part of the viewpoint.
    for (const { plane, bcf: planeIsBCF } of this._pendingClippingPlanes) {
      if (planeIsBCF === bcf) {
        result.clipping_planes!.push(plane);
        continue;
      }
      const { origin, normal } = this.planeFromJSON(plane, planeIsBCF);
      result.clipping_planes!.push(this.planeToJSON(origin, normal, bcf));
    }

    if (bcf) {
      result.format_version = Viewpoint.jsonFormatVersion;
      if ("field_of_view" in this.camera) {
        result.perspective_camera = this.cameraToBCF(
          this.camera as ViewpointPerspectiveCamera,
        );
      } else {
        result.orthogonal_camera = this.cameraToBCF(
          this.camera as ViewpointOrthogonalCamera,
        );
      }
    } else if ("field_of_view" in this.camera) {
      result.perspective_camera = this.camera as ViewpointPerspectiveCamera;
    } else {
      result.orthogonal_camera = this.camera as ViewpointOrthogonalCamera;
    }

    const snapshot = manager.snapshots.get(this.snapshot);
    if (snapshot) {
      // The image's base64, as the BCF API means it: `toString()` of the bytes gave «137,80,78,...», whose base64
      // is no image. In chunks: one `fromCharCode(...bytes)` overflows the stack on a large snapshot.
      let binary = "";
      for (let i = 0; i < snapshot.length; i += 0x8000) {
        binary += String.fromCharCode(...snapshot.subarray(i, i + 0x8000));
      }
      const base64Data = btoa(binary);
      const extension = manager.getSnapshotExtension(this.snapshot) as
        | "png"
        | "jpg";
      result.snapshot = { snapshot_type: extension, snapshot_data: base64Data };
    }

    return result;
  }

  /**
   * Serializes the viewpoint into a buildingSMART compliant XML string for export.
   *
   * @param version - The version of the BCF Manager to use for serialization.
   *                   If not provided, the current version of the manager will be used.
   *
   * @returns A Promise that resolves to an XML string representing the viewpoint.
   *          The XML string follows the BCF VisualizationInfo schema.
   *
   * @throws An error if the world's camera does not have camera controls.
   * @throws An error if the world's renderer is not available.
   */
  async serialize(version = this._managerVersion) {
    const fragments = this._components.get(FragmentsManager);

    // Set the position back to the original transformation for exporting purposes
    const position = this.position;
    position.applyMatrix4(fragments.baseCoordinationMatrix.clone().invert());

    // Set the direction back to the original transformation for exporting purposes
    const worldDirection = this.direction.normalize();

    // The image up: the stored one when it is valid (captured by
    // updateCamera() or imported), otherwise the world Y projected onto the
    // view plane. For a view straight down or up, where that projection
    // vanishes, keep the old rotated direction, which is orthogonal there.
    let upVector = this.getValidUp(worldDirection);
    if (!upVector) {
      const worldUp = new THREE.Vector3(0, 1, 0);
      const along = worldUp.dot(worldDirection);
      if (Math.abs(along) < 0.999) {
        upVector = worldUp
          .sub(worldDirection.clone().multiplyScalar(along))
          .normalize();
      } else {
        const rotationMatrix = new THREE.Matrix4().makeRotationX(Math.PI / 2);
        upVector = worldDirection.clone().applyMatrix4(rotationMatrix);
        upVector.normalize();
      }
    }

    // Directions go back to model axes like the position (a no-op for the
    // usual translation-only base matrix).
    const inverseBase = fragments.baseCoordinationMatrix.clone().invert();
    const direction = rotate(worldDirection.clone(), inverseBase).normalize();
    upVector = rotate(upVector, inverseBase).normalize();

    const cameraViewpointXML = `<CameraViewPoint>
      <X>${position.x}</X>
      <Y>${-position.z}</Y>
      <Z>${position.y}</Z>
    </CameraViewPoint>`;

    const cameraDirectionXML = `<CameraDirection>
      <X>${direction.x}</X>
      <Y>${-direction.z}</Y>
      <Z>${direction.y}</Z>
    </CameraDirection>`;

    const cameraUpVectorXML = `<CameraUpVector>
      <X>${upVector.x}</X>
      <Y>${-upVector.z}</Y>
      <Z>${upVector.y}</Z>
    </CameraUpVector>`;

    const ratioXML = `<AspectRatio>${this.camera.aspect_ratio}</AspectRatio>`;

    // By default AspectRatio is written as before, ahead of the scale / field
    // of view, in both versions. The schemas only have it in 3.0, after them.
    const strict = this._components.get(BCFTopics).config.schemaCompliantExport;
    const ratioBefore = strict ? "" : ratioXML;
    const ratioAfter = strict && version === "3" ? ratioXML : "";

    let cameraXML = "";
    if ("view_to_world_scale" in this.camera) {
      cameraXML = `<OrthogonalCamera>
        ${cameraViewpointXML}
        ${cameraDirectionXML}
        ${cameraUpVectorXML}
        ${ratioBefore}
        <ViewToWorldScale>${this.camera.view_to_world_scale}</ViewToWorldScale>
        ${ratioAfter}
      </OrthogonalCamera>`;
    } else if ("field_of_view" in this.camera) {
      cameraXML = `<PerspectiveCamera>
        ${cameraViewpointXML}
        ${cameraDirectionXML}
        ${cameraUpVectorXML}
        ${ratioBefore}
        <FieldOfView>${this.camera.field_of_view}</FieldOfView>
        ${ratioAfter}
      </PerspectiveCamera>`;
    }

    const viewSetupHints = `<ViewSetupHints SpacesVisible="${this.spacesVisible ?? false}" SpaceBoundariesVisible="${this.spaceBoundariesVisible ?? false}" OpeningsVisible="${this.openingsVisible ?? false}" />`;

    const selectionTags = (await this.createComponentTags("selection")).trim();
    const exceptionTags = (await this.createComponentTags("exception")).trim();
    const colorTags = this.createColorTags(version);

    return `<?xml version="1.0" encoding="UTF-8"?>
    <VisualizationInfo Guid="${XML.escape(this.guid)}">
      <Components>
        ${version === "2.1" ? viewSetupHints : ""}
        ${selectionTags.length !== 0 ? `<Selection>${selectionTags}</Selection>` : ""}
        <Visibility DefaultVisibility="${this.defaultVisibility}">
          ${version === "3" ? viewSetupHints : ""}
          ${exceptionTags.length !== 0 ? `<Exceptions>${exceptionTags}</Exceptions>` : ""}
        </Visibility>
        ${colorTags}
      </Components>
      ${cameraXML}
    </VisualizationInfo>`;
  }
}

/** Said by {@link pictureAsShown} when no picture should be taken now, nor tried another way. */
const NO_PICTURE = Symbol("no picture");

/** The longest the frame as shown is waited for from the renderer ({@link pictureAsShown}). */
const SHOWN_MS = 3000;

/** The longest a picture's pixels are waited for from the GPU ({@link pictureFromRenderTarget}). */
const READ_BACK_MS = 5000;

/**
 * The picture of the frame already drawn, as the beta takes it: where the
 * renderer gives one (`screenshot()`), with nothing drawn again. Null where
 * the renderer has none, or it fails for another reason: the next way.
 * {@link NO_PICTURE} on a lost device (`deviceLost`), which draws nothing and
 * reads nothing back, or when no frame was drawn in time.
 */
async function pictureAsShown(
  renderer: unknown,
): Promise<Blob | null | typeof NO_PICTURE> {
  if ((renderer as { deviceLost?: boolean }).deviceLost) return NO_PICTURE;
  const shot = (
    renderer as {
      screenshot?: (options: { type?: string; timeoutMs?: number }) => Promise<Blob>;
    }
  ).screenshot;
  if (typeof shot !== "function") return null;
  try {
    return await shot.call(renderer, { type: "image/png", timeoutMs: SHOWN_MS });
  } catch (error) {
    const message = String((error as Error)?.message ?? error);
    if (/no frame was drawn in time/.test(message)) return NO_PICTURE;
    return null;
  }
}

/**
 * PNG bytes of the scene drawn into a render target at the drawing buffer
 * size and read back asynchronously, or null where they cannot be had (no 2D
 * canvas to encode them, a read that never came back within
 * {@link READ_BACK_MS}, on a device lost meanwhile).
 */
async function pictureFromRenderTarget(
  renderer: any,
  scene: THREE.Object3D,
  camera: THREE.Camera,
) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const width = Math.max(1, Math.floor(size.x));
  const height = Math.max(1, Math.floor(size.y));
  const target = new THREE.RenderTarget(width, height);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(previous);
    }
    const data = await Promise.race([
      renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), READ_BACK_MS);
      }),
    ]);
    if (!data) return null;
    const bytes: Uint8Array =
      data instanceof Uint8Array ? data : new Uint8Array(data.buffer ?? data);
    // Rows may come padded to the GPU's alignment.
    const stride = Math.floor(bytes.length / height);
    if (stride < width * 4) return null;
    let pixels = bytes;
    if (stride !== width * 4) {
      pixels = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        pixels.set(bytes.subarray(y * stride, y * stride + width * 4), y * width * 4);
      }
    }
    return await encodeSnapshotPng(pixels, width, height);
  } finally {
    clearTimeout(timer);
    target.dispose();
  }
}

/** sRGB bytes for linear bytes: a render target holds the scene in linear colour. */
const LINEAR_TO_SRGB = (() => {
  const table = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    table[i] = Math.round(Math.min(1, Math.max(0, v)) * 255);
  }
  return table;
})();

/**
 * PNG bytes of WebGPU render target pixels (RGBA, top row first, linear colour), or null where no 2D canvas
 * is available to encode them.
 */
export async function encodeSnapshotPng(pixels: ArrayLike<number>, width: number, height: number) {
  if (typeof OffscreenCanvas === "undefined") return null;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = LINEAR_TO_SRGB[pixels[i]];
    rgba[i + 1] = LINEAR_TO_SRGB[pixels[i + 1]];
    rgba[i + 2] = LINEAR_TO_SRGB[pixels[i + 2]];
    rgba[i + 3] = pixels[i + 3];
  }
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.putImageData(new ImageData(rgba, width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}
