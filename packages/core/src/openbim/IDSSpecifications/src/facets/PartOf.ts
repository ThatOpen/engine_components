import { IDSSpecifications } from "../..";
import { Components } from "../../../../core/Components";
import { IDSFacet } from "./Facet";
import {
  IDSFacetParameter,
  IDSPartOfRelations,
  IDSSimpleCardinality,
  IDSItemCheckResult,
} from "../types";
import { IDSEntity } from "./Entity";
import {
  FragmentsManager,
  ModelIdMap,
  ModelIdDataMap,
} from "../../../../fragments";
import { getParameterXML } from "../exporters/parameter";
import { XML } from "../../../../utils/xml";

/** The inverse, child-to-parent names produced by the IFC importer. */
const relations: Record<string, string[]> = {
  IFCRELAGGREGATES: ["Decomposes"],
  IFCRELASSIGNSTOGROUP: ["HasAssignments"],
  IFCRELCONTAINEDINSPATIALSTRUCTURE: ["ContainedInStructure"],
  IFCRELNESTS: ["Nests"],
  IFCRELVOIDSELEMENT: ["VoidsElements"],
  IFCRELFILLSELEMENT: ["FillsVoids"],
  "IFCRELVOIDSELEMENT IFCRELFILLSELEMENT": ["FillsVoids", "VoidsElements"],
};

const batchSize = 5_000;

/** IDS 1.0 transitive part-of matching, including non-geometric objects. */
export class IDSPartOf extends IDSFacet {
  facetType = "PartOf" as const;
  private _entityFacet: IDSEntity;
  private _entity: {
    name: IDSFacetParameter;
    predefinedType?: IDSFacetParameter;
  };
  set entity(value: {
    name: IDSFacetParameter;
    predefinedType?: IDSFacetParameter;
  }) {
    this._entity = value;
    this._entityFacet = new IDSEntity(this._components, value.name);
    this._entityFacet.predefinedType = value.predefinedType;
  }
  get entity() {
    return this._entity;
  }
  relation?: IDSPartOfRelations;
  cardinality: IDSSimpleCardinality = "required";

  constructor(
    components: Components,
    entity: { name: IDSFacetParameter; predefinedType?: IDSFacetParameter },
  ) {
    super(components);
    this._entity = entity;
    this._entityFacet = new IDSEntity(components, entity.name);
    this._entityFacet.predefinedType = entity.predefinedType;
  }

  serialize(type: "applicability" | "requirement" = "requirement") {
    const relation = this.relation
      ? ` relation="${XML.escape(this.relation)}"`
      : "";
    const cardinality =
      type === "requirement" ? ` cardinality="${this.cardinality}"` : "";
    const instructions =
      type === "requirement" && this.instructions
        ? ` instructions="${XML.escape(this.instructions)}"`
        : "";
    return `<partOf${relation}${cardinality}${instructions}><entity>${getParameterXML("Name", this.entity.name)}${getParameterXML("PredefinedType", this.entity.predefinedType)}</entity></partOf>`;
  }

  private async evaluate(items: ModelIdMap) {
    const matchingParents: ModelIdMap = {};
    await this._entityFacet.getEntities(
      Object.keys(items).map(
        (id) => new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
      ),
      matchingParents,
    );
    const fragments = this._components.get(FragmentsManager);
    const results: ModelIdMap = {};
    const names = this.relation
      ? relations[this.relation]
      : [...new Set(Object.values(relations).flat())];
    if (!names)
      throw new Error(`Unsupported IDS partOf relation: ${this.relation}`);
    const options = {
      attributesDefault: true,
      relations: Object.fromEntries(
        names.map((name) => [name, { attributes: true, relations: false }]),
      ),
    };
    for (const [modelId, ids] of Object.entries(items)) {
      const model = fragments.list.get(modelId);
      if (!model) continue;
      const targets = matchingParents[modelId] ?? new Set<number>();
      if (!targets.size) continue;
      // Expand one level at a time. Keep parent IDs rather than retaining
      // complete item data, and reuse each read across all starting items.
      const parentsByItem = new Map<number, number[]>();
      const queued = new Set(ids);
      let level = [...ids];
      while (level.length) {
        const next: number[] = [];
        for (let offset = 0; offset < level.length; offset += batchSize) {
          const batch = level.slice(offset, offset + batchSize);
          for (const item of await model.getItemsData(batch, options)) {
            const id = Array.isArray(item._localId)
              ? undefined
              : item._localId?.value;
            if (typeof id !== "number") continue;
            const parents: number[] = [];
            for (const name of names) {
              const related = item[name];
              if (!Array.isArray(related)) continue;
              for (const parent of related) {
                const parentId = Array.isArray(parent._localId)
                  ? undefined
                  : parent._localId?.value;
                if (typeof parentId !== "number") continue;
                parents.push(parentId);
                if (queued.has(parentId) || targets.has(parentId)) continue;
                queued.add(parentId);
                next.push(parentId);
              }
            }
            parentsByItem.set(id, parents);
          }
        }
        level = next;
      }
      for (const id of ids) {
        const visited = new Set([id]);
        const pending = [id];
        let found = false;
        while (pending.length && !found) {
          for (const parent of parentsByItem.get(pending.pop()!) ?? []) {
            if (visited.has(parent)) continue;
            if (targets.has(parent)) {
              found = true;
              break;
            }
            visited.add(parent);
            pending.push(parent);
          }
        }
        if (found) (results[modelId] ??= new Set()).add(id);
      }
    }
    return results;
  }

  async getEntities(modelIds: RegExp[], collector: ModelIdMap) {
    if (!this._components.get(IDSSpecifications).enablePartOf) return;
    const items: ModelIdMap = {};
    for (const [id, model] of this._components.get(FragmentsManager).list) {
      if (
        !modelIds.some((regex) => {
          regex.lastIndex = 0;
          return regex.test(id);
        })
      )
        continue;
      items[id] = new Set(
        Object.values(await model.getItemsOfCategories([/.*/])).flat(),
      );
    }
    const matches = await this.evaluate(items);
    for (const [id, ids] of Object.entries(matches)) {
      collector[id] ??= new Set();
      const target = collector[id];
      for (const localId of ids) target.add(localId);
    }
  }

  async test(
    items: ModelIdMap,
    collector: ModelIdDataMap<IDSItemCheckResult>,
    config = { skipIfFails: false },
  ) {
    if (!this._components.get(IDSSpecifications).enablePartOf) return;
    const matches = await this.evaluate(items);
    for (const [modelId, ids] of Object.entries(items)) {
      const model = this._components.get(FragmentsManager).list.get(modelId);
      if (!model) continue;
      const localIds = [...ids];
      for (let offset = 0; offset < localIds.length; offset += batchSize) {
        const data = await model.getItemsData(
          localIds.slice(offset, offset + batchSize),
          {
            attributesDefault: true,
          },
        );
        for (const item of data) {
          if (Array.isArray(item._localId)) continue;
          const checks = this.getItemChecks(
            collector,
            modelId,
            item,
            config.skipIfFails,
          );
          if (!checks) continue;
          const matched = matches[modelId]?.has(item._localId.value) ?? false;
          checks.push({
            parameter: "Entity",
            requiredValue: this.entity.name,
            currentValue: matched,
            pass: this.cardinality === "prohibited" ? !matched : matched,
          });
        }
      }
    }
  }
}
