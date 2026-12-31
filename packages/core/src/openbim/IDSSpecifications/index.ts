import { XMLParser } from "fast-xml-parser";
import { DataMap } from "@thatopen/fragments";
import { Component } from "../../core/Types";
import {
  IDSCheckResult,
  IDSFacet,
  IDSInfo,
  IDSSpecification,
  IfcVersion,
} from "./src";
import { Components } from "../../core";
import {
  createEntityFacets,
  createAttributeFacets,
  createMaterialFacets,
  createPropertyFacets,
  createClassificationFacets,
  createPartOfFacets,
} from "./src/importers";
import { ModelIdMap } from "../../fragments";
import { ModelIdMapUtils } from "../../utils";
// import { createPropertyFacets } from "./src/importers/property";
import { XML } from "../../utils/xml";

/**
 * Component that manages Information Delivery Specification (IDS) data. It provides functionality for importing, exporting, and manipulating IDS data. 📕 [Tutorial](https://docs.thatopen.com/Tutorials/Components/Core/IDSSpecifications). 📘 [API](https://docs.thatopen.com/api/@thatopen/components/classes/IDSSpecifications).
 */
export class IDSSpecifications extends Component {
  static uuid = "9f0b9f78-9b2e-481a-b766-2fbfd01f342c" as const;
  enabled = true;
  static xmlParser = new XMLParser({
    allowBooleanAttributes: true,
    attributeNamePrefix: "",
    ignoreAttributes: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    numberParseOptions: { leadingZeros: true, hex: true },
    parseAttributeValue: true,
    preserveOrder: false,
    // Decode &amp; &lt; &gt; &quot; &apos; so values compare equal to the
    // model's text. fast-xml-parser applies its expansion limits by default.
    processEntities: true,
    removeNSPrefix: true,
    trimValues: true,
  });

  /**
   * The parser `load` uses when `textValues` is on: IDS values stay text
   * ("01" stays "01") and the facets compare them with the type of the
   * model value.
   */
  static textXmlParser = new XMLParser({
    allowBooleanAttributes: true,
    attributeNamePrefix: "",
    ignoreAttributes: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    parseAttributeValue: false,
    parseTagValue: false,
    preserveOrder: false,
    processEntities: true,
    removeNSPrefix: true,
    trimValues: true,
  });

  IDSInfo?: IDSInfo;

  /**
   * When `true`, `load` keeps IDS values as text, as the IDS standard
   * requires, and the loaded facets compare them with the type of the model
   * value: text as written ("01" does not match "1"), numbers within the IDS
   * tolerance (1e-6 relative plus 1e-6 absolute) and booleans as xs:boolean.
   * Off by default so existing checks give the same results: then numeric
   * looking values are parsed as numbers and compared exactly. Set it before
   * calling `load`; it applies to the facets that call creates.
   */
  textValues = false;

  /**
   * When `true`, an element is applicable to a specification only if it
   * matches every applicability facet, as the IDS standard requires. Off by
   * default so existing checks give the same results: then an element that
   * matches any applicability facet is applicable. Facets that are not fully
   * supported yet (Attribute, Classification, PartOf) match nothing, so with
   * this on, specifications that use them in their applicability select no
   * element.
   */
  strictApplicability = false;

  constructor(components: Components) {
    super(components);
    components.add(IDSSpecifications.uuid, this);
  }

  readonly list = new DataMap<string, IDSSpecification>();

  /**
   * Processes the results of an IDS check and categorizes the items into passing and failing.
   *
   * @param result - An `IDSCheckResult` object containing the check results for various model IDs.
   * @returns An object containing two `ModelIdMap` objects:
   *          - `pass`: A ModelIdMap representing items that passed the check.
   *          - `fail`: A ModelIdMap representing items that failed the check.
   */
  getModelIdMap(result: IDSCheckResult) {
    const pass: ModelIdMap = {};
    const fail: ModelIdMap = {};

    for (const [modelId, items] of result) {
      const passingResults = [...items].filter(([, result]) => result.pass);
      const passingIds = passingResults.map(([localId]) => localId);
      ModelIdMapUtils.append(pass, modelId, ...passingIds);

      const failingResults = [...items].filter(([, result]) => !result.pass);
      const failingIds = failingResults.map(([localId]) => localId);
      ModelIdMapUtils.append(fail, modelId, ...failingIds);
    }

    return { pass, fail };
  }

  /**
   * Creates a new IDSSpecification instance and adds it to the list.
   *
   * @param name - The name of the IDSSpecification.
   * @param ifcVersion - An array of IfcVersion values that the specification supports.
   *
   * @returns The newly created IDSSpecification instance.
   */
  create(name: string, ifcVersion: IfcVersion[], identifier?: string) {
    const specification = new IDSSpecification(
      this.components,
      name,
      ifcVersion,
    );

    if (identifier) (specification.identifier as any) = identifier;
    this.list.set(specification.identifier, specification);
    return specification;
  }

  /**
   * Parses and processes an XML string containing Information Delivery Specification (IDS) data.
   * It creates IDSSpecification instances based on the parsed data and returns them in an array.
   * Also, the instances are added to the list array.
   *
   * @param data - The XML string to parse.
   *
   * @returns An array of IDSSpecification instances created from the parsed data.
   */
  load(data: string) {
    const result: IDSSpecification[] = [];
    const parser = this.textValues
      ? IDSSpecifications.textXmlParser
      : IDSSpecifications.xmlParser;
    const ids = parser.parse(data).ids;
    const { specifications, info } = ids;

    this.IDSInfo = { ...info };

    if (specifications && specifications.specification) {
      const specs = Array.isArray(specifications.specification)
        ? specifications.specification
        : [specifications.specification];

      for (const spec of specs) {
        const { name, ifcVersion, description, instructions, identifier } =
          spec;
        if (!(name && ifcVersion)) continue;

        const applicabilities: IDSFacet[] = [];
        const reqs: IDSFacet[] = [];

        const { applicability, requirements } = spec;

        if (applicability) {
          const { maxOccurs, ...rest } = applicability;
          const facets = Array.isArray(rest) ? rest : [rest];
          for (const facet of facets) {
            for (const facetName in facet) {
              const elements = Array.isArray(facet[facetName])
                ? facet[facetName]
                : [facet[facetName]];
              if (facetName === "entity") {
                const facets = createEntityFacets(this.components, elements);
                applicabilities.push(...facets);
              }
              if (facetName === "attribute") {
                const facets = createAttributeFacets(this.components, elements);
                applicabilities.push(...facets);
              }
              if (facetName === "material") {
                const facets = createMaterialFacets(this.components, elements);
                applicabilities.push(...facets);
              }
              if (facetName === "classification") {
                const facets = createClassificationFacets(
                  this.components,
                  elements,
                );
                applicabilities.push(...facets);
              }
              if (facetName === "property") {
                const facets = createPropertyFacets(this.components, elements);
                applicabilities.push(...facets);
              }
              if (facetName === "partOf") {
                const facets = createPartOfFacets(this.components, elements);
                applicabilities.push(...facets);
              }
            }
          }
        }

        let requirementsDescription: string | undefined;

        if (requirements) {
          const { maxOccurs, ...rest } = requirements;
          requirementsDescription = requirements.description;
          const facets = Array.isArray(rest) ? rest : [rest];
          for (const facet of facets) {
            for (const facetName in facet) {
              const elements = Array.isArray(facet[facetName])
                ? facet[facetName]
                : [facet[facetName]];
              if (facetName === "entity") {
                const facets = createEntityFacets(this.components, elements);
                reqs.push(...facets);
              }
              if (facetName === "attribute") {
                const facets = createAttributeFacets(this.components, elements);
                reqs.push(...facets);
              }
              if (facetName === "material") {
                const facets = createMaterialFacets(this.components, elements);
                reqs.push(...facets);
              }
              if (facetName === "classification") {
                const facets = createClassificationFacets(
                  this.components,
                  elements,
                );
                reqs.push(...facets);
              }
              if (facetName === "property") {
                const facets = createPropertyFacets(this.components, elements);
                reqs.push(...facets);
              }
              if (facetName === "partOf") {
                const facets = createPartOfFacets(this.components, elements);
                reqs.push(...facets);
              }
            }
          }
        }

        const specification = this.create(
          name,
          ifcVersion.split(/\s+/),
          identifier,
        );
        specification.description = description;
        specification.instructions = instructions;
        specification.requirementsDescription = requirementsDescription;
        // minOccurs/maxOccurs on <applicability> express the specification's
        // required/optional/prohibited semantics (see
        // IDSSpecification.applicabilityCardinality).
        const { minOccurs, maxOccurs } = applicability ?? {};
        // With textValues the parser keeps attributes as text ("0", "1",
        // "unbounded"), so read the counts from either form.
        const occurs = (value: unknown) => {
          if (typeof value === "number") return value;
          if (typeof value === "string" && /^\d+$/.test(value.trim())) {
            return Number(value);
          }
          return undefined;
        };
        const min = occurs(minOccurs);
        const max = occurs(maxOccurs);
        if (min !== undefined) specification.applicabilityMinOccurs = min;
        if (max !== undefined) specification.applicabilityMaxOccurs = max;
        if (this.textValues) {
          for (const facet of [...applicabilities, ...reqs]) {
            facet.textValues = true;
          }
        }
        specification.applicability.add(...applicabilities);
        specification.requirements.add(...reqs);
        result.push(specification);
      }
    }
    return result;
  }

  /**
   * Exports the IDSSpecifications data into an XML string.
   *
   * @param info - The metadata information for the exported XML.
   * @param specifications - An optional iterable of IDSSpecification instances to export.
   * If not provided, all specifications in the list will be exported.
   *
   * @returns A string containing the exported IDSSpecifications data in XML format.
   */
  export(
    info: IDSInfo,
    specifications: Iterable<IDSSpecification> = this.list.values(),
  ) {
    const _specifications = specifications ?? this.list;
    const xml = `<ids xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://standards.buildingsmart.org/IDS http://standards.buildingsmart.org/IDS/1.0/ids.xsd" xmlns:ids="http://standards.buildingsmart.org/IDS">
  <!-- Made with That Open Engine ${Components.release} (https://github.com/thatopen/engine_components) -->
  <info>
    <title>${XML.escape(info.title)}</title>
    ${info.copyright ? `<copyright>${XML.escape(info.copyright)}</copyright>` : ""}
    ${info.version ? `<version>${XML.escape(info.version)}</version>` : ""}
    ${info.description ? `<description>${XML.escape(info.description)}</description>` : ""}
    ${info.author ? `<author>${XML.escape(info.author)}</author>` : ""}
    ${info.date ? `<date>${info.date.toISOString().split("T")[0]}</date>` : ""}
    ${info.purpose ? `<purpose>${XML.escape(info.purpose)}</purpose>` : ""}
    ${info.milestone ? `<milestone>${XML.escape(info.milestone)}</milestone>` : ""}
  </info>
  <specifications>
    ${[..._specifications].map((spec) => spec.serialize()).join("\n")}
  </specifications>
</ids>`;

    return xml;
  }
}

export * from "./src";
