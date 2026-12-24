import { propertyValueSchema } from "@systemarch/domain";
import type { Property, PropertyValue } from "@systemarch/domain";

export function formatValue(value: PropertyValue | undefined) {
  return value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function parseValue(property: Property, text: string): PropertyValue | undefined {
  if (text === "") return undefined;
  switch (property.type) {
    case "number":
    case "integer": return text.trim() ? Number(text) : NaN;
    case "quantity": return { value: text.trim() ? Number(text) : NaN, unit: property.unit };
    case "boolean": return text === "true";
    case "list":
    case "reference": return propertyValueSchema.parse(JSON.parse(text));
    default: return text;
  }
}
