// update(map) must add the map to the group, and a group removed while its
// sync is in flight must not get its outlines re-attached by the late answer.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Highlighter } from "../Highlighter";
import { Outliner } from "./index";

const event = () => ({ add: () => {}, remove: () => {} });

const setup = () => {
  const highlighter = {
    styles: { has: () => false, onItemDeleted: event() },
    events: {},
  };
  const list = new Map<string, any>();
  const fragments = { list };
  const components = {
    add: () => {},
    get: (cls: any) => (cls === Highlighter ? highlighter : fragments),
  } as any;

  const calls: string[] = [];
  const groups = new Set<string>();
  const pass = {
    hasGroup: (name: string) => groups.has(name),
    addGroup: (name: string) => {
      groups.add(name);
      calls.push(`add ${name}`);
    },
    removeGroup: (name: string) => {
      groups.delete(name);
      calls.push(`remove ${name}`);
    },
    configureGroup: () => {},
    attachOutlinedTile: (_tile: unknown, _ranges: unknown, name: string) =>
      calls.push(`attach ${name}`),
    detachOutlinedTile: (_tile: unknown, name: string) =>
      calls.push(`detach ${name}`),
  };
  const world = {
    isDisposing: false,
    renderer: {
      postproduction: {
        outlinePass: pass,
        excludedObjectsPass: { addExcludedMaterial: () => {} },
      },
    },
  } as any;

  // The chunk query resolves when the test says so, like a worker round-trip.
  const pending: ((value: unknown) => void)[] = [];
  const tile = new THREE.Mesh();
  const beforeDelete: ((entry: { key: number; value: THREE.Mesh }) => void)[] =
    [];
  const tiles = Object.assign(new Map([[0, tile]]), {
    onItemSet: event(),
    onItemDeleted: event(),
    onBeforeDelete: {
      add: (f: (entry: { key: number; value: THREE.Mesh }) => void) =>
        beforeDelete.push(f),
      remove: () => {},
    },
  });
  // Like fragments' DataMap: listeners run before the tile leaves the map.
  const deleteTile = (key: number) => {
    const value = tiles.get(key)!;
    for (const f of beforeDelete) f({ key, value });
    tiles.delete(key);
  };
  list.set("m", {
    object: { userData: {} },
    tiles,
    onViewUpdated: event(),
    getItemDrawChunks: () =>
      new Promise((resolve) => {
        pending.push(resolve);
      }),
  });

  const outliner = new Outliner(components);
  outliner.world = world;
  const answer = () => {
    for (const resolve of pending.splice(0)) {
      resolve([
        {
          tileId: 0,
          position: new Uint32Array([0]),
          size: new Uint32Array([3]),
        },
      ]);
    }
  };
  return { outliner, calls, answer, deleteTile, pending, world };
};

describe("Outliner", () => {
  it("update(map) adds the map to the group, like addItems", async () => {
    const { outliner, answer } = setup();
    const done = outliner.update({ m: new Set([1]) }, "g");
    answer();
    await done;
    const state = (outliner as any)._groups.get("g");
    expect([...(state.map.m ?? [])]).toEqual([1]);
  });

  it("does not re-attach outlines of a group removed while its sync was in flight", async () => {
    const { outliner, calls, answer } = setup();
    outliner.create("g");
    const done = outliner.addItems({ m: new Set([1]) }, "g");
    // Let the sync reach the chunk query before removing the group.
    await new Promise((resolve) => setTimeout(resolve, 0));
    outliner.remove("g");
    answer();
    await done;
    const afterRemove = calls.slice(calls.lastIndexOf("remove g") + 1);
    expect(afterRemove).toEqual([]);
    expect((outliner as any)._groups.has("g")).toBe(false);
  });

  it("does not put an outline back after the group was cleaned while its sync was in flight", async () => {
    const { outliner, calls, answer } = setup();
    outliner.create("g");
    const done = outliner.addItems({ m: new Set([1]) }, "g");
    await new Promise((resolve) => setTimeout(resolve, 0));
    outliner.clean("g");
    const afterClean = calls.length;
    answer();
    await done;
    expect(calls.slice(afterClean)).toEqual([]);
  });

  it("detaches a tile's proxy in the turn fragments deletes the tile (#836)", async () => {
    const { outliner, calls, answer, deleteTile } = setup();
    outliner.create("g");
    const done = outliner.addItems({ m: new Set([1]) }, "g");
    await new Promise((resolve) => setTimeout(resolve, 0));
    answer();
    await done;
    expect(calls).toContain("attach g");
    deleteTile(0);
    // No sync round trip needed: detached synchronously.
    expect(calls[calls.length - 1]).toBe("detach g");
    const state = (outliner as any)._groups.get("g");
    expect(state.attached.get("m").size).toBe(0);
  });

  it("an add settles while tiles keep streaming (#837)", async () => {
    const { outliner, answer } = setup();
    outliner.create("g");
    let settled = false;
    const done = outliner.addItems({ m: new Set([1]) }, "g").then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A tile streams in while the query is in the worker.
    (outliner as any).resyncModel("m");
    answer();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(true);
    await done;
  });

  it("asks once more after a sync, however many tiles stream during it (#837)", async () => {
    const { outliner, answer, pending } = setup();
    outliner.create("g");
    const done = outliner.addItems({ m: new Set([1]) }, "g");
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 10; i++) (outliner as any).resyncModel("m");
    expect(pending.length).toBe(1);
    answer();
    await done;
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The one follow-up.
    expect(pending.length).toBe(1);
    answer();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pending.length).toBe(0);
  });

  it("an add made while a sync runs settles once the outline has it (#837)", async () => {
    const { outliner, answer, pending } = setup();
    outliner.create("g");
    void outliner.addItems({ m: new Set([1]) }, "g");
    await new Promise((resolve) => setTimeout(resolve, 0));
    let settled = false;
    const second = outliner.addItems({ m: new Set([2]) }, "g").then(() => {
      settled = true;
    });
    answer(); // the first sync, which started before item 2 was added
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    expect(pending.length).toBe(1);
    answer();
    await second;
    expect(settled).toBe(true);
  });

  it("asks for a frame only when what is outlined changed", async () => {
    const { outliner, answer, world } = setup();
    outliner.create("g");
    const done = outliner.addItems({ m: new Set([1]) }, "g");
    await new Promise((resolve) => setTimeout(resolve, 0));
    answer();
    await done;
    expect(world.renderer.needsUpdate).toBe(true);
    world.renderer.needsUpdate = false;
    // The tiles streamed, but the same chunks come back.
    (outliner as any).resyncModel("m");
    await new Promise((resolve) => setTimeout(resolve, 0));
    answer();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(world.renderer.needsUpdate).toBe(false);
  });
});
