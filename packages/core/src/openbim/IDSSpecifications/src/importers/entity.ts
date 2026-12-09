import { Components } from "../../../../core/Components";
import { IDSEntity, IDSFacet } from "../facets";
import { getParameterValue } from "./parameter";

export const createEntityFacets = (
  components: Components,
  elements: any,
  patternAlternatives = false,
) => {
  const facets: IDSFacet[] = [];
  for (const element of elements) {
    const nameParameter = element.name;
    const name = getParameterValue(nameParameter, patternAlternatives);
    if (!name) continue;
    const facet = new IDSEntity(components, name);
    if (element.cardinality) facet.cardinality = element.cardinality;
    facet.predefinedType = getParameterValue(
      element.predefinedType,
      patternAlternatives,
    );
    facet.instructions = element.instructions;
    facets.push(facet);
  }
  return facets;
};
