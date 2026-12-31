import * as FRAGS from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";
import * as fs from "fs";
import * as path from "path";
import { describe, expect, it, vi } from "vitest";
import { loadSourceBundle } from "../../../../../tests/source-bundle";

const OBC = await loadSourceBundle();
const root = path.resolve(__dirname, "../../../../..");
const fixtures = path.join(root, "tests/fixtures/ids-attribute");
const files = fs
  .readdirSync(fixtures)
  .filter((name) => /^(pass|fail)-.*\.ids$/.test(name));
describe("IDSAttribute buildingSMART conformance", () => {
  it.each(files)(
    "%s",
    async (name) => {
      const importer = new FRAGS.IfcImporter();
      importer.wasm = {
        path: `${path.resolve(root, "../../node_modules/web-ifc")}/`,
        absolute: true,
      };
      importer.includeRelationNames = true;
      importer.relations.set(WEBIFC.IFCRELASSOCIATESCLASSIFICATION, {
        forRelated: "HasAssociations",
        forRelating: "ClassificationForObjects",
      });
      importer.relations.set(WEBIFC.IFCRELDEFINESBYTYPE, {
        forRelated: "IsTypedBy",
        forRelating: "Types",
      });
      const ifc = fs.readFileSync(
        path.join(fixtures, name.replace(/\.ids$/, ".ifc")),
        "utf8",
      );
      for (const [, category] of ifc.matchAll(
        /#\d+\s*=\s*(IFC[A-Z0-9_]+)\s*\(/g,
      )) {
        const code = WEBIFC[category as keyof typeof WEBIFC];
        if (typeof code === "number") importer.classes.abstract.add(code);
      }
      for (const [code, child, parent] of [
        [
          WEBIFC.IFCRELASSOCIATESCLASSIFICATION,
          "HasAssociations",
          "ClassificationForObjects",
        ],
      ] as const)
        importer.relations.set(code, {
          forRelated: child,
          forRelating: parent,
        });
      const bytes = await importer.process({
        bytes: new TextEncoder().encode(ifc),
        raw: true,
      });
      const model = new FRAGS.SingleThreadedFragmentsModel(
        "attribute",
        bytes,
        true,
      );
      const components = new OBC.Components();
      const spy = vi
        .spyOn(components.get(OBC.FragmentsManager), "list", "get")
        .mockReturnValue(new Map([["attribute", model]]) as never);
      try {
        const manager = components.get(OBC.IDSSpecifications);
        manager.enableAttributeEvaluation = true;
        const specs = manager.load(
          fs.readFileSync(path.join(fixtures, name), "utf8"),
        );
        let pass = true;
        for (const spec of specs) {
          const results = await spec.test([/^attribute$/], {
            skipIfFails: false,
          });
          for (const items of results.values())
            for (const item of items.values()) if (!item.pass) pass = false;
        }
        expect(pass).toBe(name.startsWith("pass-"));
        for (const spec of specs)
          for (const facet of spec.requirements) {
            if (facet.facetType !== "Attribute") continue;
            const previous = facet.cardinality;
            facet.cardinality = "required";
            const all = Object.values(
              await model.getItemsOfCategories([/.*/]),
            ).flat();
            const direct = new FRAGS.DataMap<
              string,
              FRAGS.DataMap<number, { pass: boolean }>
            >();
            await facet.test({ attribute: new Set(all) }, direct, {
              skipIfFails: false,
            });
            const selected: Record<string, Set<number>> = {};
            await facet.getEntities([/^attribute$/], selected);
            const expected = [...(direct.get("attribute") ?? [])]
              .filter(([, result]) => result.pass)
              .map(([id]) => id);
            expect([...(selected.attribute ?? [])].sort()).toEqual(
              expected.sort(),
            );
            facet.cardinality = previous;
          }
        const xml = manager.export({ title: "Attribute" }, specs);
        expect(xml).toContain("<attribute");
        expect(manager.load(xml).length).toBe(specs.length);
      } finally {
        spy.mockRestore();
        components.dispose();
        model.dispose();
      }
    },
    60_000,
  );
});

it("keeps legacy attribute checks and caps opt-in reads at 5,000 items", async () => {
  const ids = Array.from({ length: 10_001 }, (_, index) => index + 1);
  const model = {
    getItemsOfCategories: async () => ({ IFCWALL: ids }),
    getItemsData: vi.fn(async (batch: number[]) =>
      batch.map((id) => ({
        _localId: { value: id },
        _guid: { value: `guid-${id}` },
      })),
    ),
  };
  const components = new OBC.Components();
  const spy = vi
    .spyOn(components.get(OBC.FragmentsManager), "list", "get")
    .mockReturnValue(new Map([["model", model]]) as never);
  try {
    const manager = components.get(OBC.IDSSpecifications);
    const facet = new OBC.IDSAttribute(components, {
      type: "simple",
      parameter: "GlobalId",
    });
    facet.value = { type: "simple", parameter: "guid-10001" };
    const selected: Record<string, Set<number>> = {};
    await facet.getEntities([/^model$/], selected);
    expect(selected).toEqual({});
    const legacy = new FRAGS.DataMap<
      string,
      FRAGS.DataMap<number, { pass: boolean }>
    >();
    await facet.test({ model: new Set([10_001]) }, legacy);
    expect(legacy.get("model")?.get(10_001)?.pass).toBe(false);

    manager.enableAttributeEvaluation = true;
    model.getItemsData.mockClear();
    await facet.getEntities([/^model$/], selected);
    expect(selected.model).toEqual(new Set([10_001]));
    expect(
      model.getItemsData.mock.calls.map(([batch]) => batch.length),
    ).toEqual([5000, 5000, 1]);
  } finally {
    spy.mockRestore();
    components.dispose();
  }
});
