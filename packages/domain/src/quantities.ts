import type { z } from "zod";
import type { PropertyValue, quantitySchema } from "./definitions.js";

const scales: Record<string, [dimension: string, factor: number]> = {
  ms: ["time", 1], s: ["time", 1_000], bytes: ["size", 1], MiB: ["size", 1_048_576], GiB: ["size", 1_073_741_824],
  "requests/s": ["request rate", 1], "messages/s": ["message rate", 1], "MiB/s": ["data rate", 1], count: ["count", 1], percent: ["percent", 1], cores: ["cores", 1],
};
export type Quantity = z.infer<typeof quantitySchema>;
export const isQuantity = (value: unknown): value is Quantity => typeof value === "object" && value !== null && "unit" in value && "value" in value;

/** Undefined when the values cannot be compared, for example time with size. */
export function compareValues(left: PropertyValue, right: PropertyValue, comparison: "lt" | "lte" | "eq" | "gte" | "gt"): boolean | undefined {
  let a: string | number | boolean, b: string | number | boolean;
  if (isQuantity(left) && isQuantity(right)) {
    const [from, to] = [scales[left.unit], scales[right.unit]];
    if (!from || !to || from[0] !== to[0]) return undefined;
    [a, b] = [left.value * from[1], right.value * to[1]];
  } else if (typeof left === "object" || typeof right === "object" || typeof left !== typeof right) return undefined;
  else [a, b] = [left, right as typeof a];
  if (comparison === "eq") return a === b;
  if (typeof a !== "number" || typeof b !== "number") return undefined;
  return comparison === "lt" ? a < b : comparison === "lte" ? a <= b : comparison === "gte" ? a >= b : a > b;
}
