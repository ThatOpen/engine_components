import * as FRAGS from "@thatopen/fragments";
import { IDSCheck, IDSFacetParameter, IDSItemCheckResult } from "../types";
import { Components } from "../../../../core/Components";
import { IDSFacet } from "./Facet";
import { getParameterXML } from "../exporters/parameter";
import {
  FragmentsManager,
  ModelIdDataMap,
  ModelIdMap,
} from "../../../../fragments";
import { ModelIdMapUtils } from "../../../../utils";
import { XML } from "../../../../utils/xml";

import { IDSSpecifications } from "../..";
import { IDS_PREDEFINED_PROPERTIES } from "./predefined-properties";

// https://github.com/buildingSMART/IDS/blob/development/Documentation/UserManual/property-facet.md

export class IDSProperty extends IDSFacet {
  facetType = "Property" as const;
  propertySet: IDSFacetParameter;
  baseName: IDSFacetParameter;
  value?: IDSFacetParameter;
  dataType?: string;
  uri?: string;

  // These are defined by the IDS specification
  private _unsupportedTypes = [
    "IFCCOMPLEXPROPERTY",
    "IFCPHYSICALCOMPLEXQUANTITY",
  ];

  constructor(
    components: Components,
    propertySet: IDSFacetParameter,
    baseName: IDSFacetParameter,
  ) {
    super(components);
    this.propertySet = propertySet;
    this.baseName = baseName;
  }

  serialize(type: "applicability" | "requirement") {
    const propertySetXML = getParameterXML("PropertySet", this.propertySet);
    const baseNameXML = getParameterXML("BaseName", this.baseName);
    const valueXML = getParameterXML("Value", this.value);
    const dataTypeXML = this.dataType ? `dataType=${this.dataType}` : "";
    let attributes = "";
    if (type === "requirement") {
      attributes += `cardinality="${this.cardinality}"`;
      attributes += this.uri ? `uri=${this.uri}` : "";
      attributes += this.instructions
        ? `instructions="${XML.escape(this.instructions)}"`
        : "";
    }
    return `<property ${dataTypeXML} ${attributes}>
  ${propertySetXML}
  ${baseNameXML}
  ${valueXML}
</property>`;
  }

  async getEntities(modelIds: RegExp[], collector: ModelIdMap) {
    const fragments = this._components.get(FragmentsManager);

    for (const [modelId, model] of fragments.list) {
      const isValidModel = modelIds.find((regex) => regex.test(modelId));
      if (!isValidModel) continue;
      const items = await model.getItemsOfCategories([
        /PROPERTYSET/,
        /ELEMENTQUANTITY/,
      ]);
      const localIds = Object.values(items).flat();
      if (localIds.length === 0) continue;
      // Fragments renamed this relation from "DefinesOcurrence" to
      // "DefinesOccurrence" in its 3.4 schema, but relation names are stored
      // as data inside each .frag file, so files exported before the rename
      // still carry the old spelling. Request both; the one not present in
      // the file is simply ignored.
      const data = await model.getItemsData(localIds, {
        relations: {
          HasProperties: { attributes: true, relations: false },
          DefinesOccurrence: { attributes: true, relations: false },
          DefinesOcurrence: { attributes: true, relations: false },
        },
      });

      // Matching sets, by localId: their name and the property names that
      // matched. A set attached to a type (IfcTypeObject.HasPropertySets)
      // has no DefinesOccurrence, so its elements are found from the type.
      const matchedSets = new Map<
        number,
        { name: string; props: Set<string> }
      >();

      for (const set of data) {
        const definesOccurrence = set.DefinesOccurrence ?? set.DefinesOcurrence;
        if (
          !(
            "value" in set._localId &&
            "value" in set._category &&
            set.Name &&
            "value" in set.Name
          )
        ) {
          continue;
        }

        const nameMatches = this.evalRequirement(
          set.Name.value,
          this.propertySet,
          "PropertySet",
          undefined,
          "required",
        );

        if (!nameMatches) continue;

        let propsListName: string | undefined;
        if (set._category.value === "IFCPROPERTYSET")
          propsListName = "HasProperties";
        if (set._category.value === "IFCELEMENTQUANTITY")
          propsListName = "Quantities";

        if (!propsListName) continue;
        const props = set[propsListName];
        if (!Array.isArray(props)) continue;

        for (const prop of props) {
          const keys = Object.keys(prop);
          const nameKey = keys.find((key) => /Name/.test(key));
          if (!(nameKey && "value" in prop[nameKey])) continue;
          const attribute = prop[nameKey];
          if (!("value" in attribute)) continue;

          const propNameMatches = this.evalRequirement(
            attribute.value,
            this.baseName,
            "BaseName",
          );

          if (!propNameMatches) continue;

          if (this.value) {
            const valueKey = keys.find((key) => /Value/.test(key));
            if (!valueKey) continue;
            const attribute = prop[valueKey];
            if (!("value" in attribute)) continue;

            const valueMatches = this.evalRequirement(
              attribute.value,
              this.value,
              "Value",
            );
            if (!valueMatches) continue;
          }

          const setId = set._localId.value as number;
          let matched = matchedSets.get(setId);
          if (!matched) {
            matched = { name: String(set.Name.value), props: new Set() };
            matchedSets.set(setId, matched);
          }
          matched.props.add(String(attribute.value));

          if (!Array.isArray(definesOccurrence)) continue;

          const items = definesOccurrence
            .map((ocurrence) => {
              if (
                !(
                  "value" in ocurrence._localId &&
                  typeof ocurrence._localId.value === "number"
                )
              ) {
                return null;
              }

              return ocurrence._localId.value;
            })
            .filter((id) => id !== null) as number[];

          ModelIdMapUtils.append(collector, modelId, ...items);
        }
      }

      if (matchedSets.size > 0) {
        await this.appendTypeInstances(model, modelId, matchedSets, collector);
      }
    }
  }

  /**
   * Appends the elements that inherit one of `matchedSets` from their type,
   * as `test()` does through {@link getTypePsets} (issue #708), so a set that
   * only lives on a type selects the type's instances (issue #798).
   *
   * An element's own set of the same name overrides the inherited value of
   * any property it also defines: if it defines every matched property
   * itself, whether it applies was already decided from that set above.
   */
  private async appendTypeInstances(
    model: FRAGS.FragmentsModel,
    modelId: string,
    matchedSets: Map<number, { name: string; props: Set<string> }>,
    collector: ModelIdMap,
  ) {
    // IfcTypeObject subtypes: `...TYPE`, IFCTYPEOBJECT / IFCTYPEPRODUCT, and
    // the IFC2x3 door / window styles.
    const typeIds = Object.values(
      await model.getItemsOfCategories([/TYPE$/, /^IFCTYPE/, /STYLE$/]),
    ).flat();
    if (typeIds.length === 0) return;

    const related = { attributes: true, relations: false };
    const types = await model.getItemsData(typeIds, {
      attributesDefault: false,
      relations: {
        HasPropertySets: related,
        // The fragments name for the inverse of IfcRelDefinesByType, and
        // the IFC one, in case a file stores that.
        ObjectTypeOf: related,
        Types: related,
      },
    });

    // Element -> the matched sets it inherits.
    const inherited = new Map<number, { name: string; props: Set<string> }[]>();
    const selected = collector[modelId];
    for (const type of types) {
      if (!Array.isArray(type.HasPropertySets)) continue;
      const sets = type.HasPropertySets.flatMap((set) => {
        const id =
          set._localId && "value" in set._localId ? set._localId.value : null;
        const matched = matchedSets.get(id as number);
        return matched ? [matched] : [];
      });
      if (sets.length === 0) continue;
      const instances = [
        ...(Array.isArray(type.ObjectTypeOf) ? type.ObjectTypeOf : []),
        ...(Array.isArray(type.Types) ? type.Types : []),
      ];
      for (const instance of instances) {
        if (!(instance._localId && "value" in instance._localId)) continue;
        const id = instance._localId.value;
        if (typeof id !== "number" || selected?.has(id)) continue;
        let list = inherited.get(id);
        if (!list) {
          list = [];
          inherited.set(id, list);
        }
        list.push(...sets);
      }
    }
    if (inherited.size === 0) return;

    // Default attributes: the sets' and properties' names are needed.
    const elements = await model.getItemsData([...inherited.keys()], {
      relations: { IsDefinedBy: { attributes: true, relations: true } },
    });
    const applies: number[] = [];
    for (const element of elements) {
      if (!("value" in element._localId)) continue;
      const id = element._localId.value as number;
      const own = Array.isArray(element.IsDefinedBy) ? element.IsDefinedBy : [];
      const overrides = (setName: string, propName: string) =>
        own.some((set) => {
          if (!(set.Name && "value" in set.Name) || set.Name.value !== setName)
            return false;
          const list = this.getPropertyListName(set);
          const props = list ? set[list] : undefined;
          if (!Array.isArray(props)) return false;
          return props.some(
            (prop) =>
              prop.Name && "value" in prop.Name && prop.Name.value === propName,
          );
        });
      const inherits = inherited
        .get(id)!
        .some((set) =>
          [...set.props].some((prop) => !overrides(set.name, prop)),
        );
      if (inherits) applies.push(id);
    }
    ModelIdMapUtils.append(collector, modelId, ...applies);
  }

  async test(
    items: ModelIdMap,
    collector: ModelIdDataMap<IDSItemCheckResult>,
    config: { skipIfFails: boolean } = { skipIfFails: true },
  ) {
    const fragments = this._components.get(FragmentsManager);
    for (const modelId of Object.keys(items)) {
      const model = fragments.list.get(modelId);
      if (!model) continue;
      const extended =
        this._components.get(IDSSpecifications).enableExtendedPropertySets;
      const schema = extended
        ? String((await model.getMetadata()).schema)
        : undefined;
      const data = await this.getSharedItemsData(
        items,
        modelId,
        model,
        extended ? "psets-extended" : "psets",
        {
          relations: {
            ...(extended
              ? {
                  HasProperties: { attributes: true, relations: true },
                  Properties: { attributes: true, relations: false },
                  ExtendedProperties: { attributes: true, relations: false },
                  Material: { attributes: false, relations: false },
                  PartOfPset: { attributes: false, relations: false },
                }
              : {}),
            IsDefinedBy: { attributes: true, relations: true },
            IsTypedBy: { attributes: true, relations: false },
            HasPropertySets: { attributes: true, relations: true },
            // Both spellings on purpose: old .frag files store the pre-3.4
            // relation name "DefinesOcurrence" (see getEntities above).
            DefinesOccurrence: { attributes: false, relations: false },
            DefinesOcurrence: { attributes: false, relations: false },
            // A relation without its own entry here takes the config of the
            // relation it was reached through. Without these, the type
            // reached through IsDefinedBy would bring along every other
            // instance of that type, with all their property sets.
            ObjectTypeOf: { attributes: false, relations: false },
            Types: { attributes: false, relations: false },
          },
        },
      );

      // Keep the occurrence query shallow. Fetch each referenced type once
      // for this specification without bringing along its other occurrences.
      const types = extended
        ? await this.getReferencedTypeSets(items, modelId, model, data)
        : undefined;
      for (const item of data) {
        const checks = this.getItemChecks(
          collector,
          modelId,
          item,
          config.skipIfFails,
        );
        if (!checks) continue;

        // Evaluate the facet itself (as if required), then apply the
        // cardinality once. Prohibited: passes when the facet does not match.
        // Optional: never fails ("If the requirement is optional but would fail
        // if it were required instead, the checker tool must not log an
        // error", IDS developer guide).
        const facetChecks: IDSCheck[] = [];
        const present = await this.evalFacet(item, facetChecks, schema, types);
        const matches =
          facetChecks.length > 0 && facetChecks.every(({ pass }) => pass);

        if (this.cardinality === "prohibited") {
          checks.push({
            parameter: "BaseName",
            currentValue: present ? this.baseName.parameter : null,
            pass: !matches,
            requiredValue: this.baseName,
          } as IDSCheck);
        } else if (this.cardinality === "optional") {
          checks.push({
            parameter: "BaseName",
            currentValue: present ? this.baseName.parameter : null,
            pass: true,
            requiredValue: this.baseName,
          } as IDSCheck);
        } else {
          checks.push(...facetChecks);
        }
      }
    }
  }

  private getLocalId(item: FRAGS.ItemData) {
    const id = item._localId;
    return id && !Array.isArray(id) && typeof id.value === "number"
      ? id.value
      : undefined;
  }

  private async getReferencedTypeSets(
    items: ModelIdMap,
    modelId: string,
    model: FRAGS.FragmentsModel,
    data: FRAGS.ItemData[],
  ) {
    const ids = new Set<number>();
    for (const item of data) {
      if (!Array.isArray(item.IsTypedBy)) continue;
      for (const type of item.IsTypedBy) {
        const id = this.getLocalId(type);
        if (id !== undefined && !Array.isArray(type.HasPropertySets))
          ids.add(id);
      }
    }
    const result = new Map<number, FRAGS.ItemData[]>();
    if (!ids.size) return result;
    const localIds = [...ids];
    for (let offset = 0; offset < localIds.length; offset += 5_000) {
      const types = await this.getSharedItemsData(
        items,
        modelId,
        model,
        `referenced-type-psets:${offset}`,
        {
          relations: {
            HasPropertySets: { attributes: true, relations: true },
            HasProperties: { attributes: true, relations: true },
            Properties: { attributes: true, relations: false },
            ExtendedProperties: { attributes: true, relations: false },
            PartOfPset: { attributes: false, relations: false },
            DefinesType: { attributes: false, relations: false },
            DefinesOccurrence: { attributes: false, relations: false },
            ObjectTypeOf: { attributes: false, relations: false },
            Types: { attributes: false, relations: false },
          },
        },
        localIds.slice(offset, offset + 5_000),
      );
      for (const type of types) {
        const id = this.getLocalId(type);
        if (id !== undefined && Array.isArray(type.HasPropertySets)) {
          result.set(id, type.HasPropertySets);
        }
      }
    }
    return result;
  }

  /**
   * Checks the property set, name, value and data type of one item, as for a
   * required facet, and returns whether a property with the required set and
   * name is present at all.
   */
  private async evalFacet(
    item: FRAGS.ItemData,
    checks: IDSCheck[],
    schema?: string,
    types?: Map<number, FRAGS.ItemData[]>,
  ) {
    const sets = await this.getPsets(item, schema, types);
    const matchingSets = sets.filter((set) => {
      if (!(set.Name && "value" in set.Name)) return false;
      const result = this.evalRequirement(
        set.Name.value,
        this.propertySet,
        "PropertySet",
        undefined,
        "required",
      );
      if (!result) return false;
      checks.push({
        currentValue: set.Name.value,
        parameter: "PropertySet",
        pass: true,
        requiredValue: this.propertySet,
      });
      return true;
    });

    if (matchingSets.length === 0) {
      checks.push({
        currentValue: null,
        parameter: "PropertySet",
        pass: false,
        requiredValue: this.propertySet,
      });
      return false;
    }

    let present = false;
    for (const set of matchingSets) {
      const propsListName = this.getPropertyListName(set);
      if (!propsListName) continue;

      const props = set[propsListName];
      if (!Array.isArray(props)) {
        checks.push({
          currentValue: null,
          parameter: "BaseName",
          pass: false,
          requiredValue: this.baseName,
        });
        continue;
      }

      const matchingProps = props.filter((item) => {
        if (!(item._category && item.Name)) return false;
        if (!("value" in item._category && "value" in item.Name)) return false;
        if (this._unsupportedTypes.includes(item._category.value)) {
          return false;
        }

        const result = this.evalRequirement(
          item.Name.value,
          this.baseName,
          "BaseName",
          undefined,
          "required",
        );
        if (!result) return false;

        checks.push({
          currentValue: item.Name.value,
          parameter: "BaseName",
          pass: true,
          requiredValue: this.baseName,
        });
        return true;
      });

      if (matchingProps.length === 0) {
        checks.push({
          currentValue: null,
          parameter: "BaseName",
          pass: false,
          requiredValue: this.baseName,
        });
        continue;
      }

      present = true;
      for (const item of matchingProps) {
        this.evalValue(item, checks);
        this.evalDataType(item, checks);
        this.evalURI();
      }
    }
    return present;
  }

  private getPropertyListName(item: FRAGS.ItemData) {
    let propsListName: string | undefined;
    if (!(item._category && "value" in item._category)) return propsListName;

    if (item._category.value === "IFCPROPERTYSET")
      propsListName = "HasProperties";
    if (item._category.value === "IFCELEMENTQUANTITY")
      propsListName = "Quantities";

    if (item._category.value === "IFCMATERIALPROPERTIES")
      propsListName = "Properties";
    if (item._category.value === "IFCEXTENDEDMATERIALPROPERTIES")
      propsListName = "ExtendedProperties";
    return propsListName;
  }

  // Every value attribute of a property: NominalValue, ListValues,
  // LowerBoundValue / UpperBoundValue / SetPointValue, EnumerationValues,
  // DefiningValues / DefinedValues, and the quantities' *Value. Relations
  // (arrays of items) and unset attributes are left out.
  private getValueAttrs(item: FRAGS.ItemData) {
    const attrs: { value: unknown; type?: string }[] = [];
    for (const [name, attr] of Object.entries(item)) {
      if (!/Values?$/.test(name) || !attr || Array.isArray(attr)) continue;
      if (!("value" in attr) || attr.value === null || attr.value === undefined)
        continue;
      attrs.push(attr as { value: unknown; type?: string });
    }
    return attrs;
  }

  private describeValues(values: (string | number | boolean)[]) {
    if (values.length === 0) return null;
    if (values.length === 1) return values[0];
    return values.join(", ");
  }

  // IDS: a property with several values (list, bounded, enumerated, table)
  // matches when any one of them does.
  private getValues(item: FRAGS.ItemData) {
    return this.getValueAttrs(item).flatMap((attr) =>
      Array.isArray(attr.value) ? attr.value : [attr.value],
    ) as (string | number | boolean)[];
  }

  private getTypePsets(item: FRAGS.ItemData) {
    // The element's type is reached either through IsTypedBy (IfcRelDefinesByType)
    // or, depending on the source, through IsDefinedBy. Either way it is the
    // definition that carries `HasPropertySets` (only IfcTypeObject has it), so
    // we collect the property sets from any such definition.
    const definitions = [
      ...(Array.isArray(item.IsTypedBy) ? item.IsTypedBy : []),
      ...(Array.isArray(item.IsDefinedBy) ? item.IsDefinedBy : []),
    ];

    const psets: FRAGS.ItemData[] = [];
    for (const definition of definitions) {
      if (Array.isArray(definition?.HasPropertySets)) {
        psets.push(...definition.HasPropertySets);
      }
    }

    // When the item is itself a type object (e.g. an IfcWallType selected by
    // the applicability), its own property sets are in HasPropertySets.
    if (Array.isArray(item.HasPropertySets)) {
      psets.push(...item.HasPropertySets);
    }

    return psets;
  }

  private asPropertySet(definition: FRAGS.ItemData, schema: string) {
    const category = definition._category;
    if (!category || !("value" in category)) return definition;
    const canonicalSchema = schema.startsWith("IFC4X3") ? "IFC4X3" : schema;
    const types =
      IDS_PREDEFINED_PROPERTIES[canonicalSchema]?.[String(category.value)];
    if (!types) return definition;

    const properties: FRAGS.ItemData[] = [];
    for (const [name, type] of Object.entries(types)) {
      const attribute = definition[name];
      if (!attribute || Array.isArray(attribute) || attribute.value == null)
        continue;
      properties.push({
        _category: { value: "IFCPROPERTYSINGLEVALUE" },
        Name: { value: name },
        NominalValue: { value: attribute.value, type },
      });
    }
    return {
      ...definition,
      _category: { value: "IFCPROPERTYSET" },
      HasProperties: properties,
    };
  }

  private async getPsets(
    item: FRAGS.ItemData,
    schema?: string,
    types?: Map<number, FRAGS.ItemData[]>,
  ) {
    let typeSets = this.getTypePsets(item);
    if (types && Array.isArray(item.IsTypedBy)) {
      for (const type of item.IsTypedBy) {
        const id = this.getLocalId(type);
        if (id !== undefined && !Array.isArray(type.HasPropertySets)) {
          typeSets.push(...(types.get(id) ?? []));
        }
      }
    }
    let own = Array.isArray(item.IsDefinedBy) ? item.IsDefinedBy : [];
    if (schema) {
      typeSets = typeSets.map((definition) =>
        this.asPropertySet(definition, schema),
      );
      const materialSets = Array.isArray(item.HasProperties)
        ? item.HasProperties
        : [];
      own = [...own, ...materialSets].map((definition) =>
        this.asPropertySet(definition, schema),
      );
    }
    if (!own.length) return typeSets;

    const sets: FRAGS.ItemData[] = [];
    // Type property sets already represented by (merged into) an instance
    // pset of the same name, so we don't add them again below.
    const mergedTypeSets = new Set<FRAGS.ItemData>();

    for (const definition of own) {
      if (!(definition.Name && "value" in definition.Name)) continue;
      const definitionName = definition.Name.value;
      const propsListName = this.getPropertyListName(definition);
      if (!(definitionName && propsListName)) continue;

      const typeSet = typeSets.find((set) => {
        if (!(set.Name && "value" in set.Name)) return false;
        return set.Name.value === definitionName;
      });

      if (typeSet) mergedTypeSets.add(typeSet);
      if (
        typeSet &&
        Array.isArray(typeSet.HasProperties) &&
        Array.isArray(definition.HasProperties)
      ) {
        // A copy: the item data is shared with the specification's other
        // requirements, so it must not be modified.
        const properties = [...definition.HasProperties];
        for (const prop of typeSet.HasProperties) {
          if (!(prop.Name && "value" in prop.Name)) continue;
          const name = prop.Name.value;
          const existingProp = properties.find((p) => {
            if (!(p.Name && "value" in p.Name)) return false;
            return p.Name.value === name;
          });
          if (!existingProp) properties.push(prop);
        }
        sets.push({ ...definition, HasProperties: properties });
        continue;
      }

      sets.push(definition);
    }

    // Type-only property sets (inherited via IsTypedBy with no matching-name
    // instance pset) must still be checked; otherwise a property that lives
    // only on the element's type is reported as missing (issue #708).
    for (const typeSet of typeSets) {
      if (!mergedTypeSets.has(typeSet)) sets.push(typeSet);
    }

    return sets;
  }

  // TODO: Work must to be done to convert numerical value units to IDS-nominated standard units https://github.com/buildingSMART/IDS/blob/development/Documentation/UserManual/units.md
  private evalValue(item: FRAGS.ItemData, checks?: IDSCheck[]) {
    const values = this.getValues(item);

    if (this.value) {
      const facetValue = this.value;
      const match = values.find((value) => {
        const parameter = structuredClone(facetValue);
        // The IDS XML parser coerces numeric-looking simpleValues to JS numbers
        // (e.g. "410.20257" becomes 410.20257). When the actual IFC value is a
        // string (IFCTEXT, IFCIDENTIFIER, IFCLABEL, ...), a strict comparison
        // against that number always fails, so align the facet value to a
        // string whenever the property value is a string (issue #731).
        if (typeof value === "string" && parameter.type === "simple") {
          parameter.parameter = String(parameter.parameter);
        }
        return this.evalRequirement(
          value,
          parameter,
          "Value",
          undefined,
          "required",
        );
      });
      const pass = match !== undefined;
      if (checks) {
        this.addCheckResult(
          {
            parameter: "Value",
            currentValue: pass ? match : this.describeValues(values),
            pass,
            requiredValue: facetValue,
          },
          checks,
        );
      }
      return pass;
    }

    if (values.length === 0) return true;

    // IDSDocs: Values with a logical unknown always fail
    // if (valueAttr.type === 3 && valueAttr.value === 2) {
    //   checks?.push({
    //     parameter: "Value",
    //     currentValue: null,
    //     pass: false,
    //     requiredValue: null,
    //   });
    //   return false;
    // }

    // IDSDocs: An empty string is considered false
    if (values.every((v) => typeof v === "string" && v.trim() === "")) {
      checks?.push({
        parameter: "Value",
        currentValue: "",
        pass: false,
        requiredValue: this.value,
      });
      return false;
    }

    return true;
  }

  private evalDataType(item: FRAGS.ItemData, checks?: IDSCheck[]) {
    if (!this.dataType) return true;
    const types = this.getValueAttrs(item).map((attr) => attr.type ?? null);
    const dataType = { type: "simple" as const, parameter: this.dataType };
    const match = types.find((type) =>
      this.evalRequirement(type, dataType, "DataType", undefined, "required"),
    );
    const pass = match !== undefined;
    if (checks) {
      this.addCheckResult(
        {
          parameter: "DataType",
          currentValue: pass ? match : types[0] ?? null,
          pass,
          requiredValue: dataType,
        },
        checks,
      );
    }
    return pass;
  }

  private evalURI() {
    return true;
  }
}
