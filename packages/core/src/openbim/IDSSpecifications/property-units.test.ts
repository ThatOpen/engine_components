import * as fs from "fs";
import * as path from "path";
import { expect, it, vi } from "vitest";
import * as FRAGS from "@thatopen/fragments";
import { loadSourceBundle } from "../../../tests/source-bundle";

const OBC = await loadSourceBundle();
const attr = (value: string | number) => ({ value });
const unit = (id: number, prefix: string): FRAGS.ItemData => ({
  _localId: attr(id),
  _category: attr("IFCSIUNIT"),
  UnitType: attr("LENGTHUNIT"),
  Name: attr("METRE"),
  Prefix: attr(prefix),
});

it("normalizes explicit and project units only when enabled and shares the model reads", async () => {
  const millimetres = unit(10, "MILLI");
  const centimetres = unit(11, "CENTI");
  const assignment = { _localId: attr(12), Units: [millimetres] };
  const project = {
    _localId: attr(13),
    _category: attr("IFCPROJECT"),
    UnitsInContext: [assignment],
  };
  const pset = {
    _category: attr("IFCPROPERTYSET"),
    Name: attr("Dimensions"),
    HasProperties: [
      {
        _category: attr("IFCPROPERTYSINGLEVALUE"),
        Name: attr("Length"),
        NominalValue: { value: 2000, type: "IFCLENGTHMEASURE" },
      },
      {
        _category: attr("IFCPROPERTYSINGLEVALUE"),
        Name: attr("Width"),
        NominalValue: { value: 75, type: "IFCLENGTHMEASURE" },
        Unit: [centimetres],
      },
    ],
  };
  const wall = { _localId: attr(1), _guid: attr("wall"), IsDefinedBy: [pset] };
  const data = new Map<number, FRAGS.ItemData>([
    [1, wall],
    [10, millimetres],
    [11, centimetres],
    [12, assignment],
    [13, project],
  ]);
  const model = {
    getCategories: async () => ["IFCWALL"],
    getItemsOfCategories: async (patterns: RegExp[]) =>
      patterns.some((pattern) => pattern.test("IFCWALL"))
        ? { IFCWALL: [1] }
        : { IFCUNITASSIGNMENT: [12], IFCSIUNIT: [10, 11], IFCPROJECT: [13] },
    getItemsData: vi.fn(async (ids: number[]) => ids.map((id) => data.get(id))),
  };
  const components = new OBC.Components();
  const spy = vi
    .spyOn(components.get(OBC.FragmentsManager), "list", "get")
    .mockReturnValue(new Map([["model", model]]) as never);
  try {
    const manager = components.get(OBC.IDSSpecifications);
    const specification = manager.create("Dimensions in metres", ["IFC4"]);
    specification.applicability.add(
      new OBC.IDSEntity(components, { type: "simple", parameter: "IFCWALL" }),
    );
    for (const [name, value] of [
      ["Length", 2],
      ["Width", 0.75],
    ] as const) {
      const facet = new OBC.IDSProperty(
        components,
        { type: "simple", parameter: "Dimensions" },
        { type: "simple", parameter: name },
      );
      facet.value = { type: "simple", parameter: value };
      specification.requirements.add(facet);
    }
    const check = () =>
      specification.verify([/^model$/], { skipIfFails: false });
    expect((await check()).pass).toBe(false);
    expect(model.getItemsData.mock.calls.map(([ids]) => ids)).toEqual([[1]]);
    model.getItemsData.mockClear();

    manager.normalizePropertyUnits = true;
    expect((await check()).pass).toBe(true);
    expect(model.getItemsData.mock.calls.map(([ids]) => ids)).toEqual([
      [12],
      [10, 11],
      [13],
      [1],
    ]);
  } finally {
    spy.mockRestore();
    components.dispose();
  }
});

const fixtures = path.resolve(
  __dirname,
  "../../../tests/fixtures/ids-conformance/property",
);
const unitCases = fs
  .readdirSync(fixtures)
  .filter((file) => file.includes("unit_conversions") && file.endsWith(".ids"));

it.each(unitCases)(
  "reads project units from a converted IFC: %s",
  async (file) => {
    const importer = new FRAGS.IfcImporter();
    importer.wasm = {
      path: `${path.resolve(__dirname, "../../../../../node_modules/web-ifc")}/`,
      absolute: true,
    };
    importer.includeRelationNames = true;
    const bytes = await importer.process({
      bytes: fs.readFileSync(
        path.join(fixtures, file.replace(/\.ids$/, ".ifc")),
      ),
      raw: true,
    });
    const model = new FRAGS.SingleThreadedFragmentsModel("model", bytes, true);
    const components = new OBC.Components();
    const spy = vi
      .spyOn(components.get(OBC.FragmentsManager), "list", "get")
      .mockReturnValue(new Map([["model", model]]) as never);
    try {
      const manager = components.get(OBC.IDSSpecifications);
      manager.normalizePropertyUnits = true;
      const [spec] = manager.load(
        fs.readFileSync(path.join(fixtures, file), "utf8"),
      );
      const result = await spec.verify([/^model$/], { skipIfFails: false });
      expect(result.applicable).toBe(1);
      expect(result.pass).toBe(file.startsWith("pass-"));
    } finally {
      spy.mockRestore();
      components.dispose();
      model.dispose();
    }
  },
);
