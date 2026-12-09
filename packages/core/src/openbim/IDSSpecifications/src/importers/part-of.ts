import { Components } from "../../../../core/Components";
import { IDSFacet, IDSPartOf } from "../facets";
import { getParameterValue } from "./parameter";

export const createPartOfFacets = (
  components: Components,
  elements: any,
  patternAlternatives = false,
) => {
  const facets: IDSFacet[] = [];
  for (const element of elements) {
    const entityName = getParameterValue(
      element.entity.name,
      patternAlternatives,
    );
    if (!entityName) continue;

    const entityPredefinedType = getParameterValue(
      element.entity.predefinedType,
      patternAlternatives,
    );

    const facet = new IDSPartOf(components, {
      name: entityName,
      predefinedType: entityPredefinedType,
    });

    facet.relation = element.relation;
    if (element.cardinality) facet.cardinality = element.cardinality;
    facet.instructions = element.instructions;
    facets.push(facet);
  }
  return facets;
};
