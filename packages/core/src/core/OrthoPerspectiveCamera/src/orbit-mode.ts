import * as THREE from "three";
import { NavigationMode, NavigationModeOptions } from "./types";
import { OrthoPerspectiveCamera } from "../index";

/**
 * A {@link NavigationMode} that allows 3D navigation and panning like in many 3D and CAD softwares.
 */
export class OrbitMode implements NavigationMode {
  /** {@link NavigationMode.enabled} */
  enabled = true;

  /** {@link NavigationMode.id} */
  readonly id = "Orbit";

  constructor(public camera: OrthoPerspectiveCamera) {
    this.activateOrbitControls();
  }

  /** {@link NavigationMode.set} */
  set(active: boolean, options?: NavigationModeOptions) {
    this.enabled = active;
    if (active) {
      this.activateOrbitControls(options);
    }
  }

  private activateOrbitControls(options?: NavigationModeOptions) {
    const controls = this.camera.controls;
    controls.minDistance = this.camera.orbitMinDistance;
    controls.maxDistance = this.camera.orbitMaxDistance;
    const position = new THREE.Vector3();
    controls.getPosition(position);
    const distance = position.length();
    controls.distance = distance;
    controls.truckSpeed = 2;
    if (options?.preventTargetAdjustment) return;
    const { rotation } = this.camera.three;
    const direction = new THREE.Vector3(0, 0, -1).applyEuler(rotation);
    const target = position.addScaledVector(direction, distance);
    controls.moveTo(target.x, target.y, target.z);
  }
}
