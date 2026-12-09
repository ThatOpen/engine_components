import * as fs from "fs";
import * as path from "path";
import * as FRAGS from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";
import { expect, it, vi } from "vitest";
import { loadSourceBundle } from "../../../tests/source-bundle";

const OBC = await loadSourceBundle();
const fixtures = path.resolve(
  __dirname,
  "../../../tests/fixtures/ids-conformance/property",
);
const files = fs
  .readdirSync(fixtures)
  .filter((file) =>
    /(?:predefined_properties|material_properties|properties_can_be_inherited_from_the_type_1_2).*\.ids$/.test(
      file,
    ),
  );

it.each(files)("checks extended property sets: %s", async (file) => {
  const importer = new FRAGS.IfcImporter();
  importer.wasm = {
    path: `${path.resolve(__dirname, "../../../../../node_modules/web-ifc")}/`,
    absolute: true,
  };
  importer.includeMaterialProperties = true;
  importer.includeRelationNames = true;
  importer.relations.set(WEBIFC.IFCRELDEFINESBYTYPE, {
    forRelated: "IsTypedBy",
    forRelating: "ObjectTypeOf",
  });
  importer.classes.abstract.add(WEBIFC.IFCDOORLININGPROPERTIES);
  importer.classes.abstract.add(WEBIFC.IFCDOORPANELPROPERTIES);
  const bytes = await importer.process({
    bytes: fs.readFileSync(path.join(fixtures, file.replace(/\.ids$/, ".ifc"))),
    raw: true,
  });
  const model = new FRAGS.SingleThreadedFragmentsModel("model", bytes, true);
  const components = new OBC.Components();
  const spy = vi
    .spyOn(components.get(OBC.FragmentsManager), "list", "get")
    .mockReturnValue(new Map([["model", model]]) as never);
  try {
    const manager = components.get(OBC.IDSSpecifications);
    manager.enableExtendedPropertySets = true;
    const [spec] = manager.load(
      fs.readFileSync(path.join(fixtures, file), "utf8"),
    );
    const check = () => spec.verify([/^model$/], { skipIfFails: false });
    const result = await check();
    expect(result.applicable).toBeGreaterThan(0);
    expect(result.pass).toBe(file.startsWith("pass-"));
    if (file.startsWith("pass-")) {
      manager.enableExtendedPropertySets = false;
      expect((await check()).pass).toBe(false);
    }
  } finally {
    spy.mockRestore();
    components.dispose();
    model.dispose();
  }
});
