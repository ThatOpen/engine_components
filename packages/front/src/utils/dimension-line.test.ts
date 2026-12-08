// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import * as OBC from "@thatopen/components";
import { DimensionLine } from "./dimension-line";
import { Line } from "./line";

const setup = () => {
  const world = {
    scene: { three: new THREE.Scene() },
  } as unknown as OBC.World;
  const components = {
    get: () => ({ destroy: () => {} }),
  } as unknown as OBC.Components;
  const shared = new THREE.LineBasicMaterial({ color: 0x0000ff });
  const make = () =>
    new DimensionLine(components, world, {
      line: new Line(new THREE.Vector3(), new THREE.Vector3(1, 0, 0)),
      lineMaterial: shared,
      endpointElement: document.createElement("div"),
    });
  return { shared, make };
};

describe("DimensionLine.color (#840)", () => {
  it("colours only its own line", () => {
    const { shared, make } = setup();
    const a = make();
    const b = make();
    a.color = new THREE.Color("#ffd700");
    const lineA = a.lineElement.material as THREE.LineBasicMaterial;
    const lineB = b.lineElement.material as THREE.LineBasicMaterial;
    expect(lineA).not.toBe(shared);
    expect(lineA.color.getHexString()).toBe("ffd700");
    expect(lineB).toBe(shared);
    expect(shared.color.getHexString()).toBe("0000ff");
  });

  it("does not pass its colour on to the next line", () => {
    const { make } = setup();
    make().color = new THREE.Color("#ffd700");
    const c = make();
    expect(c.label.three.element.style.backgroundColor).toBe("#0000ff");
  });

  it("goes back to the shared material for the shared colour", () => {
    const { shared, make } = setup();
    const a = make();
    a.color = new THREE.Color("#ffd700");
    a.color = new THREE.Color("#0000ff");
    expect(a.lineElement.material).toBe(shared);
  });

  it("keeps its colour when the shared material is replaced", () => {
    const { make } = setup();
    const a = make();
    a.color = new THREE.Color("#ffd700");
    a.material = new THREE.LineBasicMaterial({ color: 0x00ff00 });
    const material = a.lineElement.material as THREE.LineBasicMaterial;
    expect(material.color.getHexString()).toBe("ffd700");
  });
});
