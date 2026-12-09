import { expect, it, vi } from "vitest";
import { loadSourceBundle } from "../../../tests/source-bundle";

const OBC = await loadSourceBundle();
const source = `<ids xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <info><title>Alternative classes</title></info>
  <specifications>
    <specification name="Door or wall" ifcVersion="IFC4">
      <applicability>
        <entity><name><xs:restriction base="xs:string">
          <xs:pattern value="IFCWALL"/><xs:pattern value="IFCDOOR"/>
        </xs:restriction></name></entity>
      </applicability>
    </specification>
  </specifications>
</ids>`;

it("retains the first-pattern default and optionally checks and exports every alternative", async () => {
  const components = new OBC.Components();
  const model = {
    getCategories: async () => ["IFCDOOR", "IFCDOORTYPE"],
    getItemsOfCategories: async (patterns: RegExp[]) =>
      Object.fromEntries(
        Object.entries({ IFCDOOR: [1], IFCDOORTYPE: [2] }).filter(
          ([category]) => patterns.some((pattern) => pattern.test(category)),
        ),
      ),
  };
  const spy = vi
    .spyOn(components.get(OBC.FragmentsManager), "list", "get")
    .mockReturnValue(new Map([["model", model]]) as never);
  try {
    const manager = components.get(OBC.IDSSpecifications);
    const [legacy] = manager.load(source);
    expect((await legacy.verify([/^model$/])).applicable).toBe(0);
    manager.enablePatternAlternatives = true;
    const [spec] = manager.load(source);
    expect((await spec.verify([/^model$/])).applicable).toBe(1);
    const xml = manager.export({ title: "Alternative classes" }, [spec]);
    expect(xml).toContain('<xs:pattern value="IFCWALL"');
    expect(xml).toContain('<xs:pattern value="IFCDOOR"');
    const [reloaded] = manager.load(xml);
    expect((await reloaded.verify([/^model$/])).applicable).toBe(1);
  } finally {
    spy.mockRestore();
    components.dispose();
  }
});
