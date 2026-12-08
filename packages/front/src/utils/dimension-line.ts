import * as THREE from "three";
import * as OBC from "@thatopen/components";
import { DataSet } from "@thatopen/fragments";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { Mark } from "../core";
import { newDimensionMark, newEndPoint } from "../measurement/utils";
import { Line } from "./line";
import { Measurement } from "../measurement";

/**
 * Interface representing the data required to create a dimension line.
 */
export interface DimensionData {
  /**
   * The 3D line representing the dimension.
   */
  line: Line;
  startNormal?: THREE.Vector3;
  endNormal?: THREE.Vector3;
  /**
   * The material to be used for the line of the dimension. A
   * `THREE.LineBasicMaterial` renders a basic 1px line; a `LineMaterial`
   * renders a fat line whose width honors `linewidth`.
   */
  lineMaterial: THREE.LineBasicMaterial | LineMaterial;

  /**
   * The HTML element to be used as the endpoint marker for the dimension line.
   */
  endpointElement: HTMLElement;
}

// TODO: Clean up this: way less parameters, clearer logic

/**
 * A class representing a simple dimension line in a 3D space.
 */
export class DimensionLine {
  /**
   * The label for the dimension line.
   */
  label: Mark;

  /**
   * The bounding box for the dimension line.
   */
  boundingBox = new THREE.Mesh();

  /**
   * The world in which the dimension line exists.
   */
  world: OBC.World;

  private _components: OBC.Components;

  private _units: "mm" | "cm" | "m" | "km" = "m";

  /**
   * The units used for the dimension line.
   */
  set units(value: "mm" | "cm" | "m" | "km") {
    for (const dimension of this.rectangleDimensions) {
      dimension.units = value;
    }
    for (const dimension of this.projectionDimensions) {
      dimension.units = value;
    }
    this._units = value;
    this.updateLabel();
  }

  get units() {
    return this._units;
  }

  /**
   * The number of decimals to show in the label.
   */
  private _rounding = 2;

  set rounding(value: number) {
    for (const dimension of this.rectangleDimensions) {
      dimension.rounding = value;
    }
    for (const dimension of this.projectionDimensions) {
      dimension.rounding = value;
    }
    this._rounding = value;
    this.updateLabel();
  }

  get rounding() {
    return this._rounding;
  }

  startNormal: THREE.Vector3 | null = null;
  readonly line;
  readonly rectangleComponentLines: Line[] = [];
  readonly projectionComponentLines: Line[] = [];
  private _visible = true;
  private readonly _root = new THREE.Group();
  private _endpoints = new DataSet<Mark>();
  lineElement: THREE.Line | Line2;
  // eslint-disable-next-line no-use-before-define
  readonly rectangleDimensions = new DataSet<DimensionLine>();
  // eslint-disable-next-line no-use-before-define
  readonly projectionDimensions = new DataSet<DimensionLine>();

  /**
   * Updates the dimension line's appearance based on its state.
   * @param {boolean} isSelected - Whether the dimension line is selected.
   */
  isSelected: boolean = false;

  /**
   * Getter for the visibility of the dimension line.
   */
  get visible() {
    return this._visible;
  }

  /**
   * Setter for the visibility of the dimension line.
   * @param {boolean} value - The new visibility state.
   */
  set visible(value: boolean) {
    for (const dimension of this.rectangleDimensions) {
      dimension.visible = value;
    }

    for (const dimension of this.projectionDimensions) {
      dimension.visible = value;
    }

    this._visible = value;
    this.label.visible = value;
    for (const endpoint of this._endpoints) {
      endpoint.visible = value;
    }
    const [endpoint1, endpoint2] = this._endpoints;
    const ep1Object = endpoint1.three;
    const ep2Object = endpoint2.three;
    const label = this.label.three;

    if (value) {
      this.world.scene.three.add(this._root);
      this._root.add(label, ep1Object, ep2Object);
    } else {
      label.removeFromParent();
      ep1Object.removeFromParent();
      ep2Object.removeFromParent();
      this._root.removeFromParent();
    }
  }

  /**
   * Setter for the end point of the dimension line.
   * Updates the line geometry and position of the end point marker.
   * @param {THREE.Vector3} point - The new end point.
   */
  set end(point: THREE.Vector3) {
    this.line.end = point;
    this.updateLineGeometry();
    this.update();
  }

  /**
   * Setter for the start point of the dimension line.
   * Updates the line geometry and position of the start point marker.
   * @param {THREE.Vector3} point - The new start point.
   */
  set start(point: THREE.Vector3) {
    this.line.start = point;
    this.updateLineGeometry();
    this.update();
  }

  // Pushes the current line endpoints into the underlying geometry.
  // `Line2` (fat) keeps its positions in an interleaved instance buffer,
  // so it needs `setPositions`; a plain `THREE.Line` uses the position
  // attribute directly.
  private updateLineGeometry() {
    const { start, end } = this.line;
    if (this.lineElement instanceof Line2) {
      this.lineElement.geometry.setPositions([
        start.x,
        start.y,
        start.z,
        end.x,
        end.y,
        end.z,
      ]);
      this.lineElement.computeLineDistances();
      return;
    }
    const position = this.lineElement.geometry.attributes
      .position as THREE.BufferAttribute;
    position.setXYZ(0, start.x, start.y, start.z);
    position.setXYZ(1, end.x, end.y, end.z);
    position.needsUpdate = true;
  }

  constructor(
    components: OBC.Components,
    world: OBC.World,
    data: DimensionData,
    rounding: number = 2, // Default rounding precision
    units: "mm" | "cm" | "m" | "km" = "m", // Default display unit
  ) {
    this._components = components;
    this.world = world;
    this._material = data.lineMaterial;
    this._rounding = rounding; // Initialize rounding
    this._units = units; // Initialize units

    this.line = data.line;
    this.startNormal = data.startNormal ?? null;
    this.rectangleComponentLines = [new Line(), new Line()];
    this.updateRectangleComponents();
    this.updateProjectionComponents();

    this.lineElement = this.createLine();

    this._endpoints.onItemAdded.add((mark) => {
      this._root.add(mark.three);
      const position =
        this._endpoints.size === 1 ? this.line.start : this.line.end;
      mark.three.position.copy(position);
    });

    this._endpoints.onBeforeDelete.add((mark) => mark.dispose());

    this.createEndpoints();

    for (const endpoint of this._endpoints) {
      endpoint.three.element.style.borderColor = `#${data.lineMaterial.color.getHexString()}`;
    }

    this.label = this.newText();
    this.label.three.element.style.backgroundColor = `#${data.lineMaterial.color.getHexString()}`;
    this.label.three.renderOrder = 1;
    this._root.renderOrder = 2;
    this.world.scene.three.add(this._root);

    this.setupEvents();
  }

  applyPlanesVisibility(planes: THREE.Plane[]) {
    // Using wasVisible prevents showing labels that were hidden before

    for (const endpoint of this._endpoints) {
      if (!endpoint.wasVisible) continue;
      let isBehind = false;
      for (const plane of planes) {
        if (plane.distanceToPoint(endpoint.three.position) < 0) {
          isBehind = true;
          break;
        }
      }
      endpoint.three.visible = !isBehind;
    }

    // Check if label (measurement mark) is behind any plane

    if (this.label.wasVisible) {
      let labelIsBehind = false;
      const labelPos = this.label.three.position;
      for (const plane of planes) {
        if (plane.distanceToPoint(labelPos) < 0) {
          labelIsBehind = true;
          break;
        }
      }
      this.label.three.visible = !labelIsBehind;
    }

    for (const dimension of this.rectangleDimensions) {
      dimension.applyPlanesVisibility(planes);
    }
    for (const dimension of this.projectionDimensions) {
      dimension.applyPlanesVisibility(planes);
    }
  }

  private setupEvents() {
    this.rectangleDimensions.onBeforeDelete.add((dimension) =>
      dimension.dispose(),
    );

    this.projectionDimensions.onBeforeDelete.add((dimension) =>
      dimension.dispose(),
    );
  }

  /**
   * Disposes of the dimension line and its associated resources.
   * This method should be called when the dimension line is no longer needed.
   * It removes the dimension line from the world, destroys its components, and frees up memory.
   */
  dispose() {
    this.visible = false;
    const disposer = this._components.get(OBC.Disposer);
    // Detach the line first and dispose it keeping its material: the
    // materials are shared/owned by the Measurement component. Destroying
    // `_root` recursively would otherwise dispose that shared material.
    this.lineElement.removeFromParent();
    disposer.destroy(this.lineElement, false);
    this.releaseOwnMaterial();
    disposer.destroy(this._root);
    this._endpoints.clear();
    this.label.dispose();
    if (this.boundingBox) {
      disposer.destroy(this.boundingBox);
    }
    this.rectangleDimensions.clear();
    this.projectionDimensions.clear();
    (this._components as any) = null;
  }

  /**
   * Creates a bounding box for the dimension line.
   * The bounding box is a 3D box that encloses the dimension line.
   * It is used for collision detection and visibility culling.
   * The bounding box is initially invisible and can be toggled using the `toggleBoundingBox` method.
   */
  createBoundingBox() {
    const center = new THREE.Vector3();
    this.line.getCenter(center);
    const length = this.line.distance();
    this.boundingBox.geometry = new THREE.BoxGeometry(1, 1, length);
    this.boundingBox.position.copy(center);
    this.boundingBox.lookAt(this.line.end);
    this.boundingBox.visible = false;
    this._root.add(this.boundingBox);
  }

  private _latestRectangularInversion = false;

  invertRectangularDimensions() {
    if (this.rectangleDimensions.size === 0) return;
    this.rectangleDimensions.clear();
    this._latestRectangularInversion = !this._latestRectangularInversion;
    this.updateRectangleComponents(this._latestRectangularInversion);
    this.displayRectangularDimensions();
  }

  displayRectangularDimensions() {
    this.rectangleDimensions.clear();
    for (const line of this.rectangleComponentLines) {
      const dimension = new DimensionLine(this._components, this.world, {
        line,
        lineMaterial: this._componentsMaterial,
        endpointElement: this.endpointElement,
      });

      dimension.lineElement.computeLineDistances();
      this.rectangleDimensions.add(dimension);
    }
  }

  displayProjectionDimensions() {
    this.projectionDimensions.clear();
    for (const line of this.projectionComponentLines) {
      const dimension = new DimensionLine(this._components, this.world, {
        line,
        lineMaterial: this._componentsMaterial,
        endpointElement: this.endpointElement,
      });

      dimension.lineElement.computeLineDistances();
      this.projectionDimensions.add(dimension);
    }
  }

  private _endpointElement: HTMLElement = newEndPoint();
  set endpointElement(value: HTMLElement) {
    for (const dimension of this.rectangleDimensions) {
      dimension.endpointElement = value;
    }
    for (const dimension of this.projectionDimensions) {
      dimension.endpointElement = value;
    }
    this._endpointElement = value;
    this.createEndpoints();
  }

  get endpointElement() {
    return this._endpointElement;
  }

  private createEndpoints() {
    this._endpoints.clear();
    const startMarker = new Mark(this.world, this._endpointElement);
    const endMarker = new Mark(
      this.world,
      this._endpointElement.cloneNode(true) as HTMLElement,
    );
    this._endpoints.add(startMarker, endMarker);
  }

  private updateProjectionComponents() {
    if (!this.startNormal) return;

    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      this.startNormal,
      this.line.start,
    );

    const projected = new THREE.Vector3();
    plane.projectPoint(this.line.end, projected);

    let [line] = this.projectionComponentLines;
    if (!line) {
      line = new Line();
      this.projectionComponentLines.push(line);
    }

    line.set(this.line.end, projected);

    if (line.distance() < 0.01) {
      this.projectionComponentLines.shift();
    }

    for (const dimension of this.projectionDimensions) {
      if (!dimension) continue;
      dimension.update();
    }
  }

  private updateRectangleComponents(invert = false) {
    const start = invert ? this.line.end : this.line.start;
    const end = invert ? this.line.start : this.line.end;
    const direction = new THREE.Vector3();
    direction.subVectors(end, start);

    const deltaY = Math.abs(end.y - start.y);

    if (deltaY >= 0.1) {
      direction.y = 0;
    } else {
      direction.x = 0;
    }

    const position = start.clone().add(direction);

    const [lineA, lineB] = this.rectangleComponentLines;
    lineA.set(position, start);
    lineB.set(position, end);

    for (const dimension of this.rectangleDimensions) {
      dimension.update();
    }
  }

  updateLabel() {
    this.label.three.element.textContent = this.getTextContent();
    const center = new THREE.Vector3();
    this.line.getCenter(center);
    this.label.three.position.copy(center);
  }

  private updateGeometry() {
    this.updateRectangleComponents();
    this.updateProjectionComponents();
    [...this._endpoints][0].three.position.copy(this.line.start);
    [...this._endpoints][1].three.position.copy(this.line.end);
    this.lineElement.geometry.computeBoundingSphere();
  }

  update() {
    this.updateGeometry();
    this.updateLabel();
  }

  private _material;

  /**
   * A colour of its own, set through {@link color} and different from the
   * shared material's. While set, the line draws with {@link _ownMaterial},
   * a clone of the shared material that this line owns and disposes.
   */
  private _ownColor: THREE.Color | null = null;
  private _ownMaterial: THREE.LineBasicMaterial | LineMaterial | null = null;

  // The materials are owned and shared by the `Measurement` component (a
  // single basic + single fat material reused across every line), so this
  // never disposes them. Switching between basic and fat needs a different
  // geometry/object (`THREE.Line` vs `Line2`), so the line is rebuilt when
  // the material type changes; otherwise the material is swapped in place.
  set material(value: THREE.LineBasicMaterial | LineMaterial) {
    const wasFat = this._material instanceof LineMaterial;
    const isFat = value instanceof LineMaterial;
    this._material = value;
    this.releaseOwnMaterial();
    if (this._ownColor) this._ownMaterial = this.cloneOwnMaterial();
    if (wasFat === isFat) {
      this.lineElement.material = this.drawnMaterial;
      return;
    }
    const disposer = this._components.get(OBC.Disposer);
    this.lineElement.removeFromParent();
    disposer.destroy(this.lineElement, false);
    this.lineElement = this.createLine();
  }

  get material() {
    return this._material;
  }

  /** The material the line is drawn with: its own colour, or the shared one. */
  private get drawnMaterial() {
    return this._ownMaterial ?? this._material;
  }

  private cloneOwnMaterial() {
    const shared = this._material;
    const own = shared.clone() as THREE.LineBasicMaterial | LineMaterial;
    own.color.set(this._ownColor!);
    return own;
  }

  private releaseOwnMaterial() {
    if (!this._ownMaterial) return;
    this._ownMaterial.dispose();
    this._ownMaterial = null;
  }

  /**
   * Keeps an own material in step with the shared one it was cloned from:
   * the Measurement changes the shared material's width and resolution
   * (fat lines) and opacity after the clone was made.
   */
  private syncOwnMaterial = () => {
    const own = this._ownMaterial;
    if (!own) return;
    const shared = this._material;
    own.opacity = shared.opacity;
    own.transparent = shared.transparent;
    own.clippingPlanes = shared.clippingPlanes;
    if (own instanceof LineMaterial && shared instanceof LineMaterial) {
      own.linewidth = shared.linewidth;
      own.resolution.copy(shared.resolution);
    }
  };

  private _componentsMaterial: THREE.LineBasicMaterial =
    new THREE.LineDashedMaterial({
      depthTest: false,
      gapSize: 0.2,
      dashSize: 0.2,
      transparent: true,
      opacity: 0.5,
      color: 0x2e2e2e,
    });

  private createLine() {
    const line = this.buildLineObject();
    this._root.add(line);
    return line;
  }

  // Builds the line object matching the current material: a fat `Line2`
  // when the material is a `LineMaterial`, a plain `THREE.Line` otherwise.
  private buildLineObject(): THREE.Line | Line2 {
    const { start, end } = this.line;
    if (this._material instanceof LineMaterial) {
      const geometry = new LineGeometry();
      geometry.setPositions([start.x, start.y, start.z, end.x, end.y, end.z]);
      const line = new Line2(geometry, this.drawnMaterial as LineMaterial);
      line.computeLineDistances();
      line.onBeforeRender = this.syncOwnMaterial;
      return line;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setFromPoints([start, end]);
    const line = new THREE.Line(geometry, this.drawnMaterial);
    line.onBeforeRender = this.syncOwnMaterial;
    return line;
  }

  private newText() {
    const htmlText = newDimensionMark();
    htmlText.textContent = this.getTextContent();
    const label = new Mark(this.world, htmlText);
    const center = new THREE.Vector3();
    this.line.getCenter(center);
    label.three.position.copy(center);
    this._root.add(label.three);
    return label;
  }

  valueFormatter: ((value: number) => string) | null = null;

  private getTextContent(value = this.line.distance()) {
    // Convert the length from the world unit to the display unit
    // const utils = this._components.get(OBC.MeasurementUtils);
    const convertedValue = OBC.MeasurementUtils.convertUnits(
      value,
      "m",
      this._units,
      this.rounding,
    );

    const formattedValue = Measurement.valueFormatter
      ? Measurement.valueFormatter(convertedValue)
      : convertedValue.toFixed(this.rounding);

    // Format the converted value with the display unit
    return `${formattedValue} ${this._units}`;
  }

  /**
   * Colours this dimension only: its line, label and endpoints. The shared
   * material of the other lines is left as it is; a colour other than the
   * shared one draws this line with a material of its own.
   */
  set color(color: THREE.Color) {
    const hexColor = `#${color.getHexString()}`;
    this.label.three.element.style.backgroundColor = hexColor;
    for (const endpoint of this._endpoints) {
      endpoint.three.element.style.borderColor = hexColor;
    }
    if (color.equals(this._material.color)) {
      // Same as the shared material (e.g. `Measurement.color`, which sets
      // the shared material first): no material of its own needed.
      this._ownColor = null;
      this.releaseOwnMaterial();
    } else if (this._ownMaterial) {
      this._ownColor!.copy(color);
      this._ownMaterial.color.set(color);
    } else {
      this._ownColor = color.clone();
      this._ownMaterial = this.cloneOwnMaterial();
    }
    this.lineElement.material = this.drawnMaterial;
  }
}
