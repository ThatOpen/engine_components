import { describe, expect, it } from "vitest";
import { ModelIdMapUtils } from "./model-id-map";

describe("ModelIdMapUtils.withDeltaModels (#845)", () => {
  const models = new Map<string, { deltaModelId?: string | null }>([
    ["parent", { deltaModelId: "delta" }],
    ["plain", {}],
  ]);

  it("adds the parent's ids under its delta model", () => {
    const result = ModelIdMapUtils.withDeltaModels(
      { parent: new Set([1, 2]), plain: new Set([3]) },
      models,
    );
    expect([...result.parent]).toEqual([1, 2]);
    expect([...result.delta]).toEqual([1, 2]);
    expect([...result.plain]).toEqual([3]);
    expect(Object.keys(result).sort()).toEqual(["delta", "parent", "plain"]);
  });

  it("does not change the map it is given", () => {
    const map = { parent: new Set([1]) };
    ModelIdMapUtils.withDeltaModels(map, models);
    expect(Object.keys(map)).toEqual(["parent"]);
  });

  it("keeps ids already listed under the delta model", () => {
    const result = ModelIdMapUtils.withDeltaModels(
      { parent: new Set([1]), delta: new Set([9]) },
      models,
    );
    expect([...result.delta].sort()).toEqual([1, 9]);
  });
});
