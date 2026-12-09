import { IDSFacetParameter } from "../types";

export const getParameterValue = (
  property: any,
  patternAlternatives = false,
) => {
  if (!property) return undefined;
  const result: Partial<IDSFacetParameter> = {};

  if ("simpleValue" in property) {
    result.type = "simple";
    result.parameter = property.simpleValue;
  }

  if ("restriction" in property) {
    const restriction = property.restriction;
    const keys = Object.keys(restriction);

    if ("pattern" in restriction) {
      result.type = "pattern";
      const patternItem = Array.isArray(restriction.pattern)
        ? restriction.pattern[0]
        : restriction.pattern;
      result.parameter = patternItem?.value;
      if (patternAlternatives && Array.isArray(restriction.pattern)) {
        const [first, ...alternatives] = restriction.pattern.map(
          ({ value }: { value: string }) => String(value),
        );
        Object.assign(result, { parameter: first, alternatives });
      }
    }
    if ("enumeration" in restriction) {
      result.type = "enumeration";
      const enumItems = Array.isArray(restriction.enumeration)
        ? restriction.enumeration
        : [restriction.enumeration];
      const enumeration = enumItems.map(({ value }: { value: string }) => {
        if (restriction.base.includes("string")) return String(value);
        if (
          restriction.base.includes("integer") ||
          restriction.base.includes("double")
        )
          return Number(value);
        return value;
      });
      result.parameter = enumeration;
    }
    if (
      keys.some((key) =>
        [
          "minInclusive",
          "minExclusive",
          "maxInclusive",
          "maxExclusive",
        ].includes(key),
      )
    ) {
      result.type = "bounds";

      const parameter: {
        min?: number;
        minInclusive?: boolean;
        max?: number;
        maxInclusive?: boolean;
      } = {};

      const minKey = keys.find((key) => key.includes("min"));
      const maxKey = keys.find((key) => key.includes("max"));

      if (minKey) {
        parameter.minInclusive = minKey === "minInclusive";
        parameter.min = restriction[minKey].value;
      }

      if (maxKey) {
        parameter.maxInclusive = maxKey === "maxInclusive";
        parameter.max = restriction[maxKey].value;
      }

      result.parameter = parameter;
    }
    if (
      keys.some((key) => ["minLength", "length", "maxLength"].includes(key))
    ) {
      result.type = "length";
      const parameter: {
        min?: number;
        length?: number;
        max?: number;
      } = {};

      if (restriction.length !== undefined) {
        parameter.length = restriction.length.value;
      }

      if (restriction.minLength !== undefined) {
        parameter.min = restriction.minLength.value;
      }

      if (restriction.maxLength !== undefined) {
        parameter.max = restriction.maxLength.value;
      }

      result.parameter = parameter;
    }
  }

  if ("alternatives" in result && result.type !== "pattern") {
    delete result.alternatives;
  }
  if (result.parameter === undefined) return undefined;
  return result as IDSFacetParameter;
};
