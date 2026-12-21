import type { FragmentsModel, ItemData } from "@thatopen/fragments";
import { IDSSpecifications } from "../..";
import { IDSFacetParameter, IDSItemCheckResult } from "../types";
import { Components } from "../../../../core/Components";
import { IDSFacet } from "./Facet";
import { getParameterXML } from "../exporters/parameter";
import {
  FragmentsManager,
  ModelIdDataMap,
  ModelIdMap,
} from "../../../../fragments";
import { XML } from "../../../../utils/xml";

const batchSize = 5_000;

// https://github.com/buildingSMART/IDS/blob/development/Documentation/UserManual/attribute-facet.md

export class IDSAttribute extends IDSFacet {
  facetType = "Attribute" as const;
  name: IDSFacetParameter;
  value?: IDSFacetParameter;

  constructor(components: Components, name: IDSFacetParameter) {
    super(components);
    this.name = name;
  }

  serialize(type: "applicability" | "requirement") {
    const nameXML = getParameterXML("Name", this.name);
    const valueXML = getParameterXML("Value", this.value);
    let attributes = "";
    if (type === "requirement") {
      attributes += `cardinality="${this.cardinality}"`;
      attributes += this.instructions
        ? `instructions="${XML.escape(this.instructions)}"`
        : "";
    }
    return `<attribute ${attributes}>
  ${nameXML}
  ${valueXML}
</attribute>`;
  }

  private evaluate(item: ItemData) {
    // GlobalId is retained by Fragments as _guid. Internal metadata is not
    // an IFC attribute and must never satisfy a name restriction.
    const attributes = { ...item, GlobalId: item._guid };
    const names = Object.keys(attributes).filter(
      (name) =>
        !name.startsWith("_") &&
        this.evalRequirement(name, this.name, "Name", undefined, "required"),
    );
    let present = false;
    let matches = false;
    let actual: string | number | boolean | null = null;
    for (const name of names) {
      const attribute = attributes[name as keyof typeof attributes];
      if (attribute == null) continue;
      if (Array.isArray(attribute)) {
        if (attribute.length) {
          present = true;
          if (!this.value) matches = true;
        }
        continue;
      }
      const value = attribute.value;
      if (value === null || value === undefined) continue;
      present = true;
      if (typeof value === "string" && !value.trim()) continue;
      if (Array.isArray(value)) {
        if (value.length && !this.value) matches = true;
        continue;
      }
      actual = value;
      if (
        !this.value ||
        this.evalRequirement(value, this.value, "Value", undefined, "required")
      )
        matches = true;
    }
    return { present, matches, actual };
  }

  private async *readBatches(model: FragmentsModel, ids: number[]) {
    for (let offset = 0; offset < ids.length; offset += batchSize) {
      yield model.getItemsData(ids.slice(offset, offset + batchSize), {
        attributesDefault: true,
        relationsDefault: { attributes: true, relations: false },
      });
    }
  }

  async getEntities(modelIds: RegExp[], collector: ModelIdMap) {
    if (!this._components.get(IDSSpecifications).enableAttributeEvaluation)
      return;
    const fragments = this._components.get(FragmentsManager);
    for (const [modelId, model] of fragments.list) {
      if (
        !modelIds.some((pattern) => {
          pattern.lastIndex = 0;
          return pattern.test(modelId);
        })
      )
        continue;

      const ids = Object.values(
        await model.getItemsOfCategories([/.*/]),
      ).flat();
      for await (const batch of this.readBatches(model, ids)) {
        for (const item of batch) {
          const id = Array.isArray(item._localId)
            ? undefined
            : item._localId?.value;
          if (typeof id !== "number" || !this.evaluate(item).matches) continue;
          (collector[modelId] ??= new Set()).add(id);
        }
      }
    }
  }

  async test(
    items: ModelIdMap,
    collector: ModelIdDataMap<IDSItemCheckResult>,
    config: { skipIfFails: boolean } = { skipIfFails: true },
  ) {
    if (!this._components.get(IDSSpecifications).enableAttributeEvaluation) {
      await this.testLegacy(items, collector, config);
      return;
    }

    const fragments = this._components.get(FragmentsManager);
    for (const [modelId, ids] of Object.entries(items)) {
      const model = fragments.list.get(modelId);
      if (!model) continue;
      for await (const batch of this.readBatches(model, [...ids])) {
        for (const item of batch) {
          const checks = this.getItemChecks(
            collector,
            modelId,
            item,
            config.skipIfFails,
          );
          if (!checks) continue;
          const { present, matches, actual } = this.evaluate(item);
          let pass = matches;
          if (this.cardinality === "prohibited") pass = !matches;
          if (this.cardinality === "optional" && !present) pass = true;
          checks.push({
            parameter: this.value ? "Value" : "Name",
            currentValue: actual,
            requiredValue: this.value ?? this.name,
            pass,
          });
        }
      }
    }
  }

  private async testLegacy(
    items: ModelIdMap,
    collector: ModelIdDataMap<IDSItemCheckResult>,
    config: { skipIfFails: boolean } = { skipIfFails: true },
  ) {
    const fragments = this._components.get(FragmentsManager);
    for (const modelId of Object.keys(items)) {
      const model = fragments.list.get(modelId);
      if (!model) continue;
      const data = await this.getSharedItemsData(
        items,
        modelId,
        model,
        "attributes",
      );
      for (const item of data) {
        const checks = this.getItemChecks(
          collector,
          modelId,
          item,
          config.skipIfFails,
        );
        if (!checks) continue;

        const attrNames = Object.keys(item);
        const matchingAttributes = attrNames.filter((name) => {
          const nameMatches = this.evalRequirement(name, this.name, "Name");
          if (!nameMatches) return false;

          const attribute = item[name];
          if (Array.isArray(attribute)) return true;

          // IDSDocs: Attributes with null values always fail
          if (attribute === null || attribute.value === null) {
            if (
              this.cardinality === "optional" ||
              this.cardinality === "prohibited"
            ) {
              return true;
            }
            return false;
          }

          // IDSDocs: Attributes with a logical unknown always fail
          // TODO: Can this be replicated with Fragments 2.0?
          // if (nameMatches && attribute?.type === 3 && attribute.value === 2) {
          //   return false;
          // }

          // IDSDocs: Attributes with an empty list always fail
          // TODO: How to know for sure if the attribute value is an array
          if (Array.isArray(attribute.value) && attribute.value.length === 0) {
            return false;
          }

          // IDSDocs: Attributes with empty strings always fail
          if (
            typeof attribute.value === "string" &&
            attribute.value.trim() === ""
          ) {
            return false;
          }

          return nameMatches;
        });

        const attributeMatches = matchingAttributes.length > 0;

        checks.push({
          parameter: "Name",
          currentValue: attributeMatches ? matchingAttributes[0] : null,
          requiredValue: this.name,
          pass:
            this.cardinality === "prohibited"
              ? !attributeMatches
              : attributeMatches,
        });

        // Check if the attribute value matches
        if (this.value) {
          if (matchingAttributes[0]) {
            const attribute = item[matchingAttributes[0]];
            if (Array.isArray(attribute)) {
              checks.push({
                parameter: "Value",
                currentValue: null,
                requiredValue: this.value,
                pass: this.cardinality === "prohibited",
              });
            } else {
              // IDSDocs: Value checks always fail for objects
              const isRef = Array.isArray(attribute.value);
              if (isRef) {
                checks.push({
                  parameter: "Value",
                  currentValue: null,
                  requiredValue: this.value,
                  pass: this.cardinality === "prohibited",
                });
              } else {
                this.evalRequirement(
                  attribute.value,
                  this.value,
                  "Value",
                  checks,
                );
              }
            }
          } else {
            checks.push({
              parameter: "Value",
              currentValue: null,
              requiredValue: this.value,
              pass: this.cardinality === "prohibited",
            });
          }
        }
      }
    }
  }
}
