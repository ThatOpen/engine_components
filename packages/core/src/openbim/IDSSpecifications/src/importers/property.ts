import { Components } from "../../../../core/Components";
import { IDSFacet, IDSProperty } from "../facets";
import { getParameterValue } from "./parameter";

export const createPropertyFacets = (
  components: Components,
  elements: any,
  patternAlternatives = false,
) => {
  const facets: IDSFacet[] = [];
  for (const element of elements) {
    const psetParameter = element.propertySet;
    const baseNameParameter = element.baseName;
    const pset = getParameterValue(psetParameter, patternAlternatives);
    const baseName = getParameterValue(baseNameParameter, patternAlternatives);
    if (!(baseName && pset)) continue;
    const facet = new IDSProperty(components, pset, baseName);
    if (element.cardinality) facet.cardinality = element.cardinality;
    const value = getParameterValue(element.value, patternAlternatives);
    facet.value = value;
    facet.dataType = element.dataType;
    facet.uri = element.uri;
    facet.instructions = element.instructions;
    facets.push(facet);
  }
  return facets;
};
