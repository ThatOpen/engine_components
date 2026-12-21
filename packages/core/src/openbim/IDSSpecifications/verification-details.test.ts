import { expect, it, vi } from "vitest";
import { loadSourceBundle } from "../../../tests/source-bundle";

const OBC = await loadSourceBundle();

it("only returns applicable identities when requested, even for prohibited specifications", async () => {
  const components = new OBC.Components();
  try {
    const spec = components
      .get(OBC.IDSSpecifications)
      .create("Prohibited walls", ["IFC4"]);
    spec.applicabilityMinOccurs = 0;
    spec.applicabilityMaxOccurs = 0;
    const entity = new OBC.IDSEntity(components, {
      type: "simple",
      parameter: "IFCWALL",
    });
    vi.spyOn(entity, "getEntities").mockImplementation(async (_, collector) => {
      collector.model = new Set([1, 2]);
    });
    spec.applicability.add(entity);
    expect(await spec.verify([/.*/])).not.toHaveProperty("items");
    const result = await spec.verify([/.*/], {
      includeItems: true,
      skipIfFails: false,
    });
    expect(result.pass).toBe(false);
    expect(result.result.size).toBe(0);
    expect(result.items).toEqual({ model: new Set([1, 2]) });
  } finally {
    components.dispose();
  }
});

it("retains concurrent default checks and can run them in document order", async () => {
  const components = new OBC.Components();
  try {
    const spec = components
      .get(OBC.IDSSpecifications)
      .create("Checks", ["IFC4"]);
    const entity = new OBC.IDSEntity(components, {
      type: "simple",
      parameter: "IFCWALL",
    });
    vi.spyOn(entity, "getEntities").mockImplementation(async (_, collector) => {
      collector.model = new Set([1]);
    });
    spec.applicability.add(entity);
    const order: string[] = [];
    for (const name of ["first", "second"]) {
      const facet = new OBC.IDSAttribute(components, {
        type: "simple",
        parameter: name,
      });
      vi.spyOn(facet, "test").mockImplementation(async () => {
        order.push(`start ${name}`);
        await Promise.resolve();
        order.push(`finish ${name}`);
      });
      spec.requirements.add(facet);
    }
    await spec.verify([/.*/]);
    expect(order).toEqual([
      "start first",
      "start second",
      "finish first",
      "finish second",
    ]);
    order.length = 0;
    await spec.verify([/.*/], {
      includeItems: true,
      orderedRequirements: true,
      skipIfFails: false,
    });
    expect(order).toEqual([
      "start first",
      "finish first",
      "start second",
      "finish second",
    ]);
  } finally {
    components.dispose();
  }
});
