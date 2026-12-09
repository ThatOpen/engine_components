import { XMLValidator } from "fast-xml-parser";
import { expect, it } from "vitest";
import { loadSourceBundle } from "../../../tests/source-bundle";

const OBC = await loadSourceBundle();

it("exports valid XML with bounds, instructions and URI attributes", () => {
  const components = new OBC.Components();
  try {
    const manager = components.get(OBC.IDSSpecifications);
    const spec = manager.create("Typed length", ["IFC4"]);
    const property = new OBC.IDSProperty(
      components,
      { type: "simple", parameter: "Dimensions" },
      { type: "simple", parameter: "Length" },
    );
    property.dataType = "IFCLENGTHMEASURE";
    property.instructions = "Use metres & verify";
    property.uri = "https://example.test/length";
    property.value = {
      type: "bounds",
      parameter: { min: 2, minInclusive: true, max: 3 },
    };
    spec.requirements.add(property);
    const xml = manager.export({ title: "Typed length" }, [spec]);
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain('dataType="IFCLENGTHMEASURE"');
    expect(xml).toContain('<xs:minInclusive value="2" />');
    expect(xml).toContain('<xs:maxExclusive value="3" />');
  } finally {
    components.dispose();
  }
});

it("opts into the IDS namespace, requirement descriptions and proper entity export", () => {
  const components = new OBC.Components();
  try {
    const manager = components.get(OBC.IDSSpecifications);
    const spec = manager.create("Walls", ["IFC4"]);
    spec.requirementsDescription = "Wall & predefined type";
    const entity = new OBC.IDSEntity(components, {
      type: "simple",
      parameter: "IFCWALL",
    });
    entity.predefinedType = { type: "simple", parameter: "STANDARD" };
    spec.requirements.add(entity);
    expect(manager.export({ title: "Walls" }, [spec])).not.toContain(
      'xmlns="http://standards.buildingsmart.org/IDS"',
    );
    manager.schemaCompliantExport = true;
    const xml = manager.export({ title: "Walls" }, [spec]);
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain('xmlns="http://standards.buildingsmart.org/IDS"');
    expect(xml).toContain(
      '<requirements description="Wall &amp; predefined type">',
    );
    expect(xml).toContain("<predefinedType>");
    expect(xml).not.toContain('<entity cardinality="required"');
    const [roundtrip] = manager.load(xml);
    expect(roundtrip.requirementsDescription).toBe("Wall & predefined type");
    expect([...roundtrip.requirements][0]).toMatchObject({
      predefinedType: { type: "simple", parameter: "STANDARD" },
    });
  } finally {
    components.dispose();
  }
});

it("retains a material value and cardinality without a URI in schema-compliant exports", () => {
  const components = new OBC.Components();
  try {
    const manager = components.get(OBC.IDSSpecifications);
    manager.schemaCompliantExport = true;
    const spec = manager.create("Material", ["IFC4"]);
    const material = new OBC.IDSMaterial(components);
    material.value = { type: "simple", parameter: "Concrete" };
    material.cardinality = "prohibited";
    spec.requirements.add(material);

    const xml = manager.export({ title: "Material" }, [spec]);
    expect(XMLValidator.validate(xml)).toBe(true);
    const [reloaded] = manager.load(xml);
    expect([...reloaded.requirements][0]).toMatchObject({
      cardinality: "prohibited",
      value: { type: "simple", parameter: "Concrete" },
    });
  } finally {
    components.dispose();
  }
});
