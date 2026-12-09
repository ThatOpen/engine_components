import * as FRAGS from "@thatopen/fragments";
import { Components } from "../../../../core/Components";
import { IDSFacet } from "./Facet";
import { IDSCheck, IDSFacetParameter, IDSItemCheckResult } from "../types";
import { getParameterXML } from "../exporters/parameter";
import {
  FragmentsManager,
  ModelIdDataMap,
  ModelIdMap,
} from "../../../../fragments";
import { ModelIdMapUtils } from "../../../../utils";
import { XML } from "../../../../utils/xml";

import { IDSSpecifications } from "../..";
import { IDS_IFC2X3_MAPPING } from "./entity-mapping";

const mappingRelations = {
  IsTypedBy: { attributes: true, relations: false },
  IsDefinedBy: { attributes: true, relations: false },
};

// https://github.com/buildingSMART/IDS/blob/development/Documentation/UserManual/entity-facet.md

export class IDSEntity extends IDSFacet {
  facetType = "Entity" as const;
  name: IDSFacetParameter;
  predefinedType?: IDSFacetParameter;

  constructor(components: Components, name: IDSFacetParameter) {
    super(components);
    this.name = name;
  }

  serialize(type: "applicability" | "requirement") {
    const nameXML = getParameterXML("Name", this.name);
    const predefinedTypeXML = getParameterXML("Name", this.predefinedType);
    let attributes = "";
    if (type === "requirement") {
      attributes += `cardinality="${this.cardinality}"`;
      attributes += this.instructions
        ? `instructions="${XML.escape(this.instructions)}"`
        : "";
    }
    return `<entity ${attributes}>
  ${nameXML}
  ${predefinedTypeXML}
</entity>`;
  }

  async getEntities(modelIds: RegExp[], collector: ModelIdMap) {
    if (this._components.get(IDSSpecifications).enableIfc2x3EntityMapping) {
      await this.getEntitiesWithMapping(modelIds, collector);
      return;
    }
    const fragments = this._components.get(FragmentsManager);
    const modelCategories = new Map<string, string[]>();

    // Check the categories from each model to see
    // which of them matches the facet parameter this.name
    for (const [modelId, model] of fragments.list) {
      const isValidModel = modelIds.find((regex) => regex.test(modelId));
      if (!isValidModel) continue;
      const categories = await model.getCategories();
      for (const category of categories) {
        const isValidCategory = await this.evalName(category);
        if (!isValidCategory) continue;
        let validCategories = modelCategories.get(modelId);
        if (!validCategories) {
          validCategories = [];
          modelCategories.set(modelId, validCategories);
        }
        validCategories.push(category);
      }
    }

    // Get all the localIds from the categories passing
    // the conditions above
    const items: ModelIdMap = {};
    await Promise.all(
      Array.from(modelCategories.entries()).map(
        async ([modelId, categories]) => {
          const model = fragments.list.get(modelId);
          if (!model) return;
          const regexCategories = categories.map(
            (cat) => new RegExp(`^${cat}$`),
          );
          const categoryItemIds =
            await model.getItemsOfCategories(regexCategories);
          const localIds = Object.values(categoryItemIds).flat();
          items[modelId] = new Set(localIds);
        },
      ),
    );

    if (!this.predefinedType) {
      ModelIdMapUtils.add(collector, items);
      return;
    }

    // Check the predefinedType conditions
    for (const [modelId, localIds] of Object.entries(items)) {
      const model = fragments.list.get(modelId);
      if (!model) continue;
      const itemsData = await model.getItemsData([...localIds]);
      for (const attribute of itemsData) {
        if (!("value" in attribute._localId)) continue;
        const isValidPredefinedType = await this.evalPredefinedType(
          modelId,
          attribute,
        );
        if (isValidPredefinedType) {
          ModelIdMapUtils.append(collector, modelId, attribute._localId.value);
        }
      }
    }
  }

  private async getEntitiesWithMapping(
    modelIds: RegExp[],
    collector: ModelIdMap,
  ) {
    for (const [modelId, model] of this._components.get(FragmentsManager)
      .list) {
      if (
        !modelIds.some((pattern) => {
          pattern.lastIndex = 0;
          return pattern.test(modelId);
        })
      )
        continue;

      const mapped = String((await model.getMetadata()).schema).startsWith(
        "IFC2X3",
      );
      const candidates = new Set<string>();
      for (const category of await model.getCategories()) {
        if (await this.evalName(category)) candidates.add(category);
      }
      if (mapped) {
        for (const [entity, [category]] of Object.entries(IDS_IFC2X3_MAPPING)) {
          if (await this.evalName(entity)) candidates.add(category);
        }
      }
      if (!candidates.size) continue;
      const ids = Object.values(
        await model.getItemsOfCategories(
          [...candidates].map((category) => new RegExp(`^${category}$`)),
        ),
      ).flat();
      if (!mapped && !this.predefinedType) {
        ModelIdMapUtils.append(collector, modelId, ...ids);
        continue;
      }

      for (let offset = 0; offset < ids.length; offset += 5_000) {
        const batch = await model.getItemsData(
          ids.slice(offset, offset + 5_000),
          mapped ? { relations: mappingRelations } : undefined,
        );
        for (const item of batch) {
          if (!item._localId || !("value" in item._localId)) continue;
          if (!item._category || !("value" in item._category)) continue;
          const name = this.getMappedName(item, mapped);
          if (!(await this.evalName(name))) continue;
          if (
            this.predefinedType &&
            !(await this.evalPredefinedType(modelId, item))
          )
            continue;
          const id = item._localId.value;
          if (typeof id === "number")
            (collector[modelId] ??= new Set()).add(id);
        }
      }
    }
  }

  private getMappedName(item: FRAGS.ItemData, mapped: boolean) {
    const category =
      "value" in item._category ? String(item._category.value) : "";
    if (!mapped) return category;
    const types = [
      ...(Array.isArray(item.IsTypedBy) ? item.IsTypedBy : []),
      ...(Array.isArray(item.IsDefinedBy) ? item.IsDefinedBy : []),
    ];
    const pair = Object.entries(IDS_IFC2X3_MAPPING).find(
      ([, [occurrence, type]]) =>
        occurrence === category &&
        types.some(
          ({ _category }) =>
            _category && "value" in _category && _category.value === type,
        ),
    );
    return pair?.[0] ?? category;
  }

  async test(
    items: ModelIdMap,
    collector: ModelIdDataMap<IDSItemCheckResult>,
    config: { skipIfFails: boolean },
  ) {
    const fragments = this._components.get(FragmentsManager);
    for (const modelId of Object.keys(items)) {
      const model = fragments.list.get(modelId);
      if (!model) continue;

      const mapped =
        this._components.get(IDSSpecifications).enableIfc2x3EntityMapping &&
        String((await model.getMetadata()).schema).startsWith("IFC2X3");
      const data = await this.getSharedItemsData(
        items,
        modelId,
        model,
        mapped ? "entity-types" : "attributes",
        mapped ? { relations: mappingRelations } : undefined,
      );
      for (const item of data) {
        if (!("value" in item._category)) continue;
        const checks = this.getItemChecks(
          collector,
          modelId,
          item,
          config.skipIfFails,
        );
        if (!checks) continue;
        await this.evalName(
          mapped ? this.getMappedName(item, true) : item._category.value,
          checks,
        );
        await this.evalPredefinedType(modelId, item, checks);
      }
    }
  }

  protected async evalName(category: string, checks?: IDSCheck[]) {
    const result = this.evalRequirement(category, this.name, "Name", checks);
    return result;
  }

  protected async evalPredefinedType(
    modelId: string,
    itemData: FRAGS.ItemData,
    checks?: IDSCheck[],
  ) {
    if (!this.predefinedType) return null;

    const isRequirementUserDefined =
      typeof this.predefinedType.parameter === "string" &&
      this.predefinedType.parameter === "USERDEFINED";

    // Some entities (e.g. IfcSite in IFC4) have no PredefinedType attribute
    // at all; their item data has no such key. Treat that as "no value", so
    // the requirement fails instead of throwing.
    const own = itemData.PredefinedType;
    let value = own && "value" in own ? own.value : undefined;

    // TODO: Do not remember what is this for
    if (value === "USERDEFINED" && !isRequirementUserDefined) {
      const attrNames = Object.keys(itemData);
      const key = attrNames.find((str) => /^((?!Predefined).)*Type$/.test(str));
      if (key) {
        const keyValue = itemData[key];
        if ("value" in keyValue) value = keyValue.value;
      } else {
        value = "USERDEFINED";
      }
    }

    if (!value) {
      const fragments = this._components.get(FragmentsManager);
      const model = fragments.list.get(modelId);
      if (model && "value" in itemData._localId) {
        const [data] = await model.getItemsData([itemData._localId.value], {
          relations: {
            IsTypedBy: { attributes: true, relations: false },
            IsDefinedBy: { attributes: true, relations: false },
          },
        });
        // The type is reached through IsTypedBy or, in models converted by
        // IfcImporter, through IsDefinedBy (as in IDSProperty.getTypePsets).
        const definitions = [
          ...(Array.isArray(data.IsTypedBy) ? data.IsTypedBy : []),
          ...(Array.isArray(data.IsDefinedBy) ? data.IsDefinedBy : []),
        ];
        const typeAttrs = definitions.find(
          (definition) =>
            definition?._category &&
            "value" in definition._category &&
            /TYPE$/.test(String(definition._category.value)),
        );
        if (typeAttrs) {
          if (
            typeAttrs?.PredefinedType &&
            "value" in typeAttrs.PredefinedType
          ) {
            value = typeAttrs.PredefinedType.value;
            if (value === "USERDEFINED" && !isRequirementUserDefined) {
              const attrNames = Object.keys(typeAttrs);
              const key = attrNames.find((str) =>
                /^((?!Predefined).)*Type$/.test(str),
              );
              if (key) {
                const keyValue = typeAttrs[key];
                if ("value" in keyValue) value = keyValue.value;
              } else {
                value = "USERDEFINED";
              }
            }
          }
        }
      }
    }

    const result = this.evalRequirement(
      value,
      this.predefinedType,
      "PredefinedType",
      checks,
    );

    return result;
  }
}
