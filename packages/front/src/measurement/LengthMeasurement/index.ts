import * as THREE from "three";
import * as OBC from "@thatopen/components";
import { Line } from "../../utils";
import { Measurement } from "../Measurement";
import { LengthMeasurerModes, LengthMeasurerTempData } from "./src";

/**
 * A basic dimension tool to measure distances between 2 points in 3D and display a 3D symbol displaying the numeric value. 📕 [Tutorial](https://docs.thatopen.com/Tutorials/Components/Front/LengthMeasurement). 📘 [API](https://docs.thatopen.com/api/@thatopen/components-front/classes/LengthMeasurement).
 */
export class LengthMeasurement extends Measurement<Line, "length"> {
  static uuid = "2f9bcacf-18a9-4be6-a293-e898eae64ea1" as const;

  private _temp: LengthMeasurerTempData = {
    isDragging: false,
    line: new Line(),
  };

  /** Last edge endpoints used to drive the preview in `edge` mode.
   *  When the new pick resolves to the same edge (same endpoints
   *  within a small epsilon), we skip the dimension rebuild that
   *  would otherwise fire every frame and visibly blink. */
  private _lastEdgeKey: string | null = null;

  /** Consecutive null/no-edge picks since the last good one. Used as
   *  a small grace window so a single sub-pixel pick miss doesn't
   *  hide the dimension line and visibly flicker the endpoint
   *  marker. */
  private _edgeMissStreak = 0;
  private static readonly EDGE_MISS_TOLERANCE = 3;


  /**
   * The possible modes in which a measurement of this type may be created.
   */
  modes: LengthMeasurerModes[number][] = ["free", "edge"];

  private _mode: LengthMeasurerModes[number] = "free";

  get mode(): LengthMeasurerModes[number] {
    return this._mode;
  }

  /**
   * Represents the current measurement mode being used.
   */
  set mode(value: LengthMeasurerModes[number]) {
    this._mode = value;
    this.cancelCreation();
    // A disabled tool shows nothing: `onEnabledChange` starts the edge
    // preview once the tool is enabled.
    // Nobody awaits this pick: a failed one is "no pick".
    if (value === "edge" && this.enabled) this.initPreview().catch(() => null);
    this.onStateChanged.trigger(["mode"]);
  }

  get isDragging(): boolean {
    return this._temp.isDragging;
  }

  constructor(components: OBC.Components) {
    super(components, "length");
    components.add(LengthMeasurement.uuid, this);
    this.initHandlers();
  }

  private initHandlers() {
    this.list.onItemAdded.add((line) => {
      const element = this.createLineElement(line, this._temp.startNormal);
      element.createBoundingBox();
      this.lines.add(element);
    });

    this.list.onBeforeDelete.add((line) => {
      const lineElements = [...this.lines];
      const lineElement = lineElements.find((element) => element.line === line);
      if (lineElement) this.lines.delete(lineElement);
    });

    // The base class fires `onPointerMove` once per RAF after its
    // pick resolves, with the result available on `this.lastPick`.
    // We just consume that — no second pick on this frame.
    this.onPointerMove.add(() => this.updatePreviewLine());
    this.onEnabledChange.add((enabled) => {
      if (!enabled) return;
      if (this.mode === "edge") {
        this.initPreview().catch(() => null);
      }
    });
  }

  /** The preview being built while its pick is pending. A second click
   *  (or an enable / mode change) in that window joins it instead of
   *  building another preview. */
  private _pendingPreview: Promise<void> | null = null;

  private initPreview() {
    if (!this._pendingPreview) {
      this._pendingPreview = this.buildPreview().finally(() => {
        this._pendingPreview = null;
      });
    }
    return this._pendingPreview;
  }

  private async buildPreview() {
    if (!this.world) {
      throw new Error("Measurement: world is need!");
    }
    // A disabled tool never picks: the pick would show the snap marker.
    if (!this.enabled) return;

    // The pick for where the click is: the per-frame pick if it is
    // current, else the one in flight or a new one.
    const pickResult = await this.currentPick();

    // Disabled or disposed while the pick was pending.
    if (!this.enabled) return;
    // Never orphan a preview that is still in the scene.
    this._temp.dimension?.dispose();
    this._temp.dimension = undefined;

    if (this.mode === "free") {
      if (!pickResult?.point) return;
      const start = pickResult.point;
      this._temp.line.set(start, start.clone());
      this._temp.isDragging = true;
      this._temp.dimension = this.createLineElement(this._temp.line);
      this._temp.startNormal = pickResult.normal ?? undefined;
    } else if (this.mode === "edge") {
      const p1 = (pickResult as any)?.snappedEdgeP1 as
        | THREE.Vector3
        | undefined;

      const p2 = (pickResult as any)?.snappedEdgeP2 as
        | THREE.Vector3
        | undefined;

      const start = p1 || new THREE.Vector3();
      const end = p2 || start;
      this._temp.line.set(start, end);
      this._temp.isDragging = true;
      this._temp.dimension = this.createLineElement(this._temp.line);
      this._temp.dimension.visible = !!(p1 && p2);
      // Keep the edge cache in step with the preview just built. A stale
      // key would make `updatePreviewLine` skip moving it onto that edge
      // and a click would commit a zero-length line at the origin.
      this._lastEdgeKey = p1 && p2 ? edgeKey(p1, p2) : null;
      this._edgeMissStreak = 0;
    }
  }

  private updatePreviewLine(pickResult: any = this.lastPick) {
    if (!this.world) {
      throw new Error("Measurement: world is need!");
    }


    if (this.mode === "free") {
      if (!pickResult?.point) return;
      this._temp.line.end.copy(pickResult.point);
      if (!this._temp.dimension) return;
      this._temp.dimension.end = this._temp.line.end;
    } else if (this.mode === "edge") {
      const p1 = (pickResult as any)?.snappedEdgeP1 as
        | THREE.Vector3
        | undefined;

      const p2 = (pickResult as any)?.snappedEdgeP2 as
        | THREE.Vector3
        | undefined;

      if (!(p1 && p2)) {
        // Tolerate a few consecutive misses before hiding — picks
        // can flicker null at sub-pixel boundaries and that would
        // visibly blink the endpoint marker / measurement label.
        this._edgeMissStreak += 1;
        if (
          this._edgeMissStreak > LengthMeasurement.EDGE_MISS_TOLERANCE &&
          this._temp.dimension &&
          this._temp.dimension.visible
        ) {
          this._temp.dimension.visible = false;
          this._lastEdgeKey = null;
        }
        return;
      }
      this._edgeMissStreak = 0;
      // Short-circuit when the snap resolved to the same edge as
      // the previous frame. Without this, we re-assign the dimension
      // endpoints every RAF and the dimension visibly flickers even
      // though the geometry didn't change. Quantised key matches
      // `SnapResolver`'s 1mm grid.
      const key = edgeKey(p1, p2);
      if (key === this._lastEdgeKey) {
        // Still ensure visibility is on (e.g. coming back from a
        // null streak), but only flip it if needed — repeated
        // assignments to the same value can re-trigger painters.
        if (this._temp.dimension && !this._temp.dimension.visible) {
          this._temp.dimension.visible = true;
        }
        return;
      }
      this._lastEdgeKey = key;
      this._temp.line.start.copy(p1);
      this._temp.line.end.copy(p2);
      if (!this._temp.dimension) return;
      if (!this._temp.dimension.visible) this._temp.dimension.visible = true;
      this._temp.dimension.start = this._temp.line.start;
      this._temp.dimension.end = this._temp.line.end;
    }
  }

  /** Whether the given pick (by default the latest) resolved to an edge. */
  private hasEdgeUnderCursor(pick: any = this.lastPick) {
    return !!(pick?.snappedEdgeP1 && pick?.snappedEdgeP2);
  }

  /** The click that ends a measurement while its pick is pending. A
   *  second click in that window joins it instead of committing twice. */
  private _pendingEnd: Promise<void> | null = null;

  create = async () => {
    if (!this.enabled) return;
    if (this._pendingPreview) {
      await this._pendingPreview;
      return;
    }
    if (!this._temp.isDragging) {
      await this.initPreview();
      return;
    }
    if (!this._pendingEnd) {
      this._pendingEnd = this.endAtCurrentPick().finally(() => {
        this._pendingEnd = null;
      });
    }
    await this._pendingEnd;
  };

  /** Ends the measurement at the pointer's position at click time, not
   *  at the last per-frame pick, which may still be for an earlier one. */
  private async endAtCurrentPick() {
    let pick: any = null;
    try {
      pick = await this.currentPick();
    } catch {
      pick = null;
    }
    // Disabled, cancelled or disposed while the pick was pending.
    if (!this.enabled || !this._temp.isDragging || !this._temp.dimension) {
      return;
    }
    if (pick) this.updatePreviewLine(pick);
    this.commit(pick ?? this.lastPick);
  }

  endCreation = () => {
    this.commit(this.lastPick);
  };

  private commit(pick: any) {
    if (!this.enabled) return;
    if (!this._temp.dimension) return;
    // In edge mode the preview dimension lives for as long as the tool is
    // enabled, and `_temp.line` holds the last edge we snapped to. Committing
    // without checking the current pick would measure an edge the cursor has
    // already left: either because it's over empty space, or because we're
    // inside the EDGE_MISS_TOLERANCE grace window that keeps the preview
    // visible through a few null picks.
    if (this.mode === "edge" && !this.hasEdgeUnderCursor(pick)) return;
    this.list.add(this._temp.line.clone());
    if (this.mode === "free") {
      this._temp.dimension.dispose();
      this._temp.dimension = undefined;
      this._temp.isDragging = false;
      this._temp.startNormal = undefined;
    }
  }

  cancelCreation = () => {
    if (!this.enabled) return;
    this._temp.isDragging = false;
    if (!this._temp.dimension) return;
    this._temp.dimension?.dispose();
    this._temp.dimension = undefined;
  };

  dispose() {
    // `cancelCreation` is a no-op once disabled, and disabling does not
    // remove the edge-mode preview, so dispose it here directly.
    this._temp.isDragging = false;
    this._temp.dimension?.dispose();
    this._temp.dimension = undefined;
    super.dispose();
  }

  delete = () => {
    if (!this.enabled) return;
    if (this.list.size === 0 || !this.world) return;
    const boundingBoxes = this.getLineBoxes();

    const casters = this.components.get(OBC.Raycasters);
    const caster = casters.get(this.world);
    const intersect = caster.castRayToObjects(boundingBoxes);

    if (!intersect) return;

    const lineElements = [...this.lines];
    const lineElement = lineElements.find(
      (element) => element.boundingBox === intersect.object,
    );
    if (!lineElement) return;
    this.list.delete(lineElement.line);
  };
}

/**
 * Canonical key for an edge defined by two endpoints. Endpoints are
 * quantised to a 1mm grid (matches `SnapResolver`'s vertex bin) and
 * sorted so `(a, b)` and `(b, a)` collapse to the same key.
 */
function edgeKey(a: THREE.Vector3, b: THREE.Vector3): string {
  const Q = 1000;
  const ka = `${Math.round(a.x * Q)},${Math.round(a.y * Q)},${Math.round(a.z * Q)}`;
  const kb = `${Math.round(b.x * Q)},${Math.round(b.y * Q)},${Math.round(b.z * Q)}`;
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}
