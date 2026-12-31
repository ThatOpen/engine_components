import { expect, it, vi } from "vitest";
import { loadSourceBundle } from "../../../tests/source-bundle";

const OBC = await loadSourceBundle();

it("maps only the matching IFC2X3 occurrence/type pair when enabled", async () => {
  const components = new OBC.Components();
  let schema = "IFC2X3";
  const model = {
    getMetadata: async () => ({ schema }),
    getCategories: async () => ["IFCFLOWTERMINAL"],
    getItemsOfCategories: async (patterns: RegExp[]) =>
      patterns.some((pattern) => pattern.test("IFCFLOWTERMINAL"))
        ? { IFCFLOWTERMINAL: [1, 2] }
        : {},
    getItemsData: async (ids: number[]) =>
      ids.map((id) => ({
        _localId: { value: id },
        _guid: { value: `terminal-${id}` },
        _category: { value: "IFCFLOWTERMINAL" },
        IsTypedBy: [
          {
            _category: {
              value:
                id === 1 ? "IFCAIRTERMINALTYPE" : "IFCSANITARYTERMINALTYPE",
            },
          },
        ],
      })),
  };
  const spy = vi
    .spyOn(components.get(OBC.FragmentsManager), "list", "get")
    .mockReturnValue(new Map([["model", model]]) as never);
  try {
    const manager = components.get(OBC.IDSSpecifications);
    const facet = new OBC.IDSEntity(components, {
      type: "simple",
      parameter: "IFCAIRTERMINAL",
    });
    const check = async () => {
      const items: Record<string, Set<number>> = {};
      await facet.getEntities([/^model$/], items);
      return [...(items.model ?? [])];
    };

    expect(await check()).toEqual([]);
    manager.enableIfc2x3EntityMapping = true;
    expect(await check()).toEqual([1]);
    schema = "IFC4";
    expect(await check()).toEqual([]);
  } finally {
    spy.mockRestore();
    components.dispose();
  }
});
