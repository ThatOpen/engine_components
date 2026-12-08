// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { Hoverer } from "./index";

const setup = () => {
  const fragments = { list: { onItemDeleted: { add: () => {} } } };
  const components = { add: () => {}, get: () => fragments } as any;
  const hoverer = new Hoverer(components) as any;
  const started = vi.fn();
  const ended = vi.fn();
  hoverer.onHoverStarted.add(started);
  hoverer.onHoverEnded.add(ended);
  // One attached proxy, as after a pick.
  const show = () => {
    hoverer._current = { modelId: "m", localId: 1 };
    hoverer._proxies.add(new THREE.Mesh());
    hoverer.startHover();
  };
  return { hoverer, started, ended, show };
};

describe("Hoverer.onHoverEnded (#875)", () => {
  it("does not fire when the fade-in finishes", () => {
    const { hoverer, ended, show } = setup();
    show();
    hoverer._fadeAnimation = { startTime: 0, duration: 1, fadeIn: true };
    hoverer.animate();
    expect(ended).not.toHaveBeenCalled();
  });

  it("fires once after the fade-out", () => {
    const { hoverer, ended, show } = setup();
    hoverer.fade = true;
    hoverer.material.transparent = true;
    show();
    hoverer.beginUnhover();
    hoverer._fadeAnimation.startTime = 0;
    hoverer.animate();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("fires at once without fade", () => {
    const { hoverer, ended, show } = setup();
    hoverer.fade = false;
    show();
    hoverer.beginUnhover();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("fires once per start on clear", () => {
    const { hoverer, ended, show } = setup();
    show();
    hoverer.clear();
    hoverer.clear();
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe("Hoverer.current (#884)", () => {
  it("is null before any hover", () => {
    const { hoverer } = setup();
    expect(hoverer.current).toBeNull();
  });

  it("is the hovered item inside onHoverStarted", () => {
    const { hoverer, show } = setup();
    let seen: unknown = "unset";
    hoverer.onHoverStarted.add((h: Hoverer) => {
      seen = h.current;
    });
    show();
    expect(seen).toEqual({ modelId: "m", localId: 1 });
    expect(hoverer.current).toEqual({ modelId: "m", localId: 1 });
  });

  it("is the item that ended inside onHoverEnded, then null (fade-out)", () => {
    const { hoverer, show } = setup();
    hoverer.fade = true;
    hoverer.material.transparent = true;
    let seen: unknown = "unset";
    hoverer.onHoverEnded.add((h: Hoverer) => {
      seen = h.current;
    });
    show();
    hoverer.beginUnhover();
    // Still shown while fading out.
    expect(hoverer.current).toEqual({ modelId: "m", localId: 1 });
    hoverer._fadeAnimation.startTime = 0;
    hoverer.animate();
    expect(seen).toEqual({ modelId: "m", localId: 1 });
    expect(hoverer.current).toBeNull();
  });

  it("is the item that ended inside onHoverEnded, then null (no fade)", () => {
    const { hoverer, show } = setup();
    hoverer.fade = false;
    let seen: unknown = "unset";
    hoverer.onHoverEnded.add((h: Hoverer) => {
      seen = h.current;
    });
    show();
    hoverer.beginUnhover();
    expect(seen).toEqual({ modelId: "m", localId: 1 });
    expect(hoverer.current).toBeNull();
  });

  it("is null after clear", () => {
    const { hoverer, show } = setup();
    show();
    hoverer.clear();
    expect(hoverer.current).toBeNull();
  });

  it("cannot be used to change the internal state", () => {
    const { hoverer, show } = setup();
    show();
    hoverer.current.localId = 99;
    expect(hoverer._current).toEqual({ modelId: "m", localId: 1 });
  });
});
