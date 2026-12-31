import * as FRAGS from "@thatopen/fragments";
import { Components } from "../../../core/Components";
import { IDSCheckResult, IDSSpecificationData, IfcVersion } from "./types";
import { UUID, ModelIdMapUtils } from "../../../utils";
import { IDSFacet } from "./facets";
import { IDSSpecifications } from "..";
import { ModelIdMap } from "../../../fragments";
import { XML } from "../../../utils/xml";

/**
 * Represents a single specification from the Information Delivery Specification (IDS) standard.
 *
 * @remarks This class provides methods for testing a model against the specification,
 * as well as serializing the specification into XML format.
 */
export class IDSSpecification implements IDSSpecificationData {
  name: string;
  ifcVersion = new Set<IfcVersion>();
  readonly identifier = UUID.create();
  description?: string;
  instructions?: string;
  requirementsDescription?: string;

  /** {@link IDSSpecificationData.applicabilityMinOccurs} */
  applicabilityMinOccurs = 1;

  /** {@link IDSSpecificationData.applicabilityMaxOccurs} */
  applicabilityMaxOccurs: number | "unbounded" = "unbounded";

  /**
   * Derives the applicability's cardinality from
   * {@link applicabilityMinOccurs}/{@link applicabilityMaxOccurs}, per the 3
   * combinations the IDS schema allows: 1/"unbounded" (required, at least
   * one match must exist), 0/"unbounded" (optional, matches aren't
   * mandatory, but any that exist must satisfy the requirements), 0/0
   * (prohibited, no match may exist at all). Any other combination isn't
   * valid per spec, and returns `null`.
   */
  get applicabilityCardinality():
    | "required"
    | "optional"
    | "prohibited"
    | null {
    const { applicabilityMinOccurs: min, applicabilityMaxOccurs: max } = this;
    if (min === 1 && max === "unbounded") return "required";
    if (min === 0 && max === "unbounded") return "optional";
    if (min === 0 && max === 0) return "prohibited";
    return null;
  }

  applicability = new FRAGS.DataSet<IDSFacet>();
  requirements = new FRAGS.DataSet<IDSFacet>();

  protected components: Components;

  constructor(components: Components, name: string, ifcVersion: IfcVersion[]) {
    this.components = components;
    this.name = name;
    for (const version of ifcVersion) {
      this.ifcVersion.add(version);
    }
  }

  set(data: Partial<IDSSpecificationData>) {
    const _data = data as any;
    const _this = this as any;
    for (const key in data) {
      if (key === "identifier") continue;
      const value = _data[key];
      if (key in this) _this[key] = value;
    }
    const manager = this.components.get(IDSSpecifications);
    manager.list.set(this.identifier, this);
    return this;
  }

  /**
   * Tests the model to test against the specification's requirements.
   *
   * @param modelId - The modelId of the model to be tested.
   * @returns An array representing the test results.
   * If no requirements are defined for the specification, an empty array is returned.
   */
  async test(
    modelIds: RegExp[],
    config: { skipIfFails: boolean } = { skipIfFails: true },
  ) {
    // Nothing to test: skip collecting the applicable elements, as before.
    if (this.requirements.size === 0)
      return new FRAGS.DataMap() as IDSCheckResult;
    return (await this.run(modelIds, config)).result;
  }

  /**
   * Tests the models and also applies the specification's cardinality
   * ({@link applicabilityMinOccurs} / {@link applicabilityMaxOccurs}): a required specification fails when too few
   * elements are applicable, a prohibited one fails when any is, and an
   * optional one may pass with none. Requirements of a prohibited
   * specification are not evaluated.
   *
   * @returns `pass` is the specification-level verdict, `applicable` the number
   * of applicable elements, and `result` the same per-element result as {@link test}.
   * Set `includeItems: true` to also receive the applicable IDs by model,
   * even when a prohibited specification skips its requirements. Use
   * `orderedRequirements: true` to record checks in document order.
   */
  async verify(
    modelIds: RegExp[],
    config?: { skipIfFails: boolean },
  ): Promise<{ pass: boolean; applicable: number; result: IDSCheckResult }>;
  // eslint-disable-next-line no-dupe-class-members -- TypeScript overload
  async verify(
    modelIds: RegExp[],
    config: {
      skipIfFails: boolean;
      includeItems: true;
      orderedRequirements?: boolean;
    },
  ): Promise<{
    pass: boolean;
    applicable: number;
    result: IDSCheckResult;
    items: ModelIdMap;
  }>;
  // eslint-disable-next-line no-dupe-class-members -- TypeScript overload
  async verify(
    modelIds: RegExp[],
    config: {
      skipIfFails: boolean;
      includeItems?: boolean;
      orderedRequirements?: boolean;
    } = { skipIfFails: true },
  ) {
    const { result, applicable, entities } = await this.run(
      modelIds,
      config,
      true,
    );
    const max =
      this.applicabilityMaxOccurs === "unbounded"
        ? Infinity
        : this.applicabilityMaxOccurs;
    let pass = applicable >= this.applicabilityMinOccurs && applicable <= max;
    if (max > 0) {
      for (const items of result.values()) {
        for (const item of items.values()) if (!item.pass) pass = false;
      }
    }
    return config.includeItems
      ? { pass, applicable, result, items: entities }
      : { pass, applicable, result };
  }

  private async run(
    modelIds: RegExp[],
    config: { skipIfFails: boolean; orderedRequirements?: boolean },
    skipProhibitedRequirements = false,
  ) {
    const result: IDSCheckResult = new FRAGS.DataMap();

    // Get applicable elements. In IDS an element is applicable only when it
    // matches every applicability facet, so each facet collects its own
    // matches and the results are intersected.
    const facetEntities: ModelIdMap[] = [];
    const applicabilityPromises = [];
    for (const facet of this.applicability) {
      const facetMatches: ModelIdMap = {};
      facetEntities.push(facetMatches);
      applicabilityPromises.push(facet.getEntities(modelIds, facetMatches));
    }

    await Promise.all(applicabilityPromises);
    const { strictApplicability } = this.components.get(IDSSpecifications);
    const entities = strictApplicability
      ? ModelIdMapUtils.intersect(facetEntities)
      : ModelIdMapUtils.join(facetEntities);

    let applicable = 0;
    for (const ids of Object.values(entities)) applicable += ids.size;

    if (
      applicable === 0 ||
      this.requirements.size === 0 ||
      (skipProhibitedRequirements && this.applicabilityMaxOccurs === 0)
    ) {
      return { result, applicable, entities };
    }

    // Test applicable elements against requirements. They test the same
    // items, so they share one fetch of each kind of item data.
    IDSFacet.startSharedItemsData(entities);
    try {
      if (config.orderedRequirements) {
        for (const requirement of this.requirements) {
          await requirement.test(entities, result, config);
        }
      } else {
        const requirementPromises = [];
        for (const requirement of this.requirements) {
          requirementPromises.push(requirement.test(entities, result, config));
        }
        await Promise.all(requirementPromises);
      }
    } finally {
      IDSFacet.endSharedItemsData(entities);
    }
    return { result, applicable, entities };
  }

  /**
   * Serializes the IDSSpecification instance into XML format.
   *
   * @remarks This method is not meant to be used directly. It is used by the IDSSpecifications component.
   *
   * @returns The XML representation of the IDSSpecification.
   */
  serialize() {
    const name = `name="${XML.escape(this.name)}"`;
    const identifier = this.identifier
      ? `identifier="${XML.escape(this.identifier)}"`
      : "";

    const description = this.description
      ? `description="${XML.escape(this.description)}"`
      : "";

    const instructions = this.instructions
      ? `instructions="${XML.escape(this.instructions)}"`
      : "";

    const xml = `<specification ifcVersion="${[...this.ifcVersion].join(" ")}" ${name} ${identifier} ${description} ${instructions}>
      <applicability minOccurs="${this.applicabilityMinOccurs}" maxOccurs="${this.applicabilityMaxOccurs}">
        ${[...this.applicability].map((facet) => facet.serialize("applicability")).join("\n")}
      </applicability>
      <requirements>
        ${[...this.requirements].map((facet) => facet.serialize("requirement")).join("\n")}
      </requirements>
    </specification>`;
    return xml;
  }
}
