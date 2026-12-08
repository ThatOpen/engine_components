import { BooleanSettingsControl } from "../../Types";
import { Viewpoints } from "../index";
import { Configurator } from "../../ConfigManager";

/**
 * Configuration interface for the Viewpoints general behavior.
 */
export interface ViewpointsConfig {
  /**
   * Indicates whether to overwrite the fragments colors when applying viewpoints.
   * @remarks BCF Viewpoints comes with information to indicate the colors to be applied to components, if any.
   * @default false
   */
  overwriteColors: boolean;

  /**
   * When true, `Viewpoint.updateCamera(true)` and `Viewpoint.takeSnapshot()`
   * render the snapshot through the world renderer's own `update()`, so
   * postproduction (when the renderer has it) is part of the image.
   * When false, the snapshot is a plain render of the scene, as before.
   * @remarks The snapshot frame then costs as much as a normal frame of the
   * renderer, and the renderer's update events fire once for it.
   * @default false
   */
  snapshotWithRendererUpdate: boolean;

  /**
   * When true, `Viewpoint.toJSON()` writes BCF-API compliant JSON: the camera
   * in BCF axes (Z up) and model coordinates, the real camera up vector, and
   * clipping planes relative to the base coordination matrix with the
   * direction pointing to the clipped half. The JSON then carries
   * `format_version: 2`, which `set()` / `Viewpoints.create(data)` use to read
   * it back. JSON without `format_version` is always read as before.
   * When false, `toJSON()` writes the same JSON as previous versions.
   * @default false
   */
  bcfCompliantJSON: boolean;
}

type ViewpointsConfigType = {
  overwriteColors: BooleanSettingsControl;
  snapshotWithRendererUpdate: BooleanSettingsControl;
  bcfCompliantJSON: BooleanSettingsControl;
};

export class ViewpointsConfigManager extends Configurator<
  Viewpoints,
  ViewpointsConfigType
> {
  protected _config: ViewpointsConfigType = {
    overwriteColors: {
      value: false,
      type: "Boolean" as const,
    },
    snapshotWithRendererUpdate: {
      value: false,
      type: "Boolean" as const,
    },
    bcfCompliantJSON: {
      value: false,
      type: "Boolean" as const,
    },
  };

  get overwriteColors() {
    return this._config.overwriteColors.value;
  }

  set overwriteColors(value: boolean) {
    this._config.overwriteColors.value = value;
  }

  get snapshotWithRendererUpdate() {
    return this._config.snapshotWithRendererUpdate.value;
  }

  set snapshotWithRendererUpdate(value: boolean) {
    this._config.snapshotWithRendererUpdate.value = value;
  }

  get bcfCompliantJSON() {
    return this._config.bcfCompliantJSON.value;
  }

  set bcfCompliantJSON(value: boolean) {
    this._config.bcfCompliantJSON.value = value;
  }
}
