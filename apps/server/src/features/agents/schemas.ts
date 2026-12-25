import { agentLimits } from "@systemarch/local-http/agent";
import type { schemaInput } from "@systemarch/local-http/agent";
import { z } from "zod";
import { budgetOf, jsonFits, textPage, tooLarge } from "./paging.js";
import { AgentProblem } from "./problem.js";
import { autoOperations, operationByName, operations, registryRevision } from "./registry.js";
import type { Operation } from "./registry.js";

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => value !== null && typeof value === "object" && !Array.isArray(value);

/** The JSON Schema of the real validator, with repeated parts written once under `$defs`. */
export function compactSchema(input: z.ZodType): Node {
  const definitions: Node = {};
  const isId = (node: Node) => node.format === "uuid" || (Array.isArray(node.allOf) && node.format === "uuid");
  function simplify(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(simplify);
    if (!isNode(value)) return value;
    if (isId(value)) {
      definitions.id = { type: "string", description: "ID of an existing item, or \"$name\" for one that this batch creates." };
      return { $ref: "#/$defs/id" };
    }
    const { $schema: _dialect, additionalProperties, propertyNames, ...rest } = value;
    const node = Object.fromEntries(Object.entries(rest).map(([key, entry]) => [key, key === "default" || key === "const" || key === "enum" ? entry : simplify(entry)]));
    if (propertyNames !== undefined && isNode(propertyNames) && isId(propertyNames)) node.description = "Keys are IDs.";
    if (additionalProperties !== undefined && additionalProperties !== false) node.additionalProperties = simplify(additionalProperties);
    // A choice of typed references is one object with a list of kinds.
    const choices = node.oneOf ?? node.anyOf;
    if (Array.isArray(choices) && choices.length > 1) {
      const kinds = choices.map((choice: unknown) => {
        const properties = isNode(choice) && isNode(choice.properties) ? choice.properties : {};
        return Object.keys(properties).sort().join() === "id,kind" && isNode(properties.kind) && typeof properties.kind.const === "string" ? properties.kind.const : undefined;
      });
      if (kinds.every((kind) => kind !== undefined)) return { type: "object", properties: { kind: { enum: kinds }, id: { $ref: "#/$defs/id" } }, required: ["kind", "id"] };
    }
    return node;
  }
  const root = simplify(z.toJSONSchema(input, { io: "output", unrepresentable: "any" })) as Node;

  // Write every larger part that occurs more than once in one place.
  const seen = new Map<string, { node: Node; count: number }>();
  const count = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(count);
    if (!isNode(value)) return;
    const text = JSON.stringify(value);
    if (text.length > 90 && (typeof value.type === "string" || value.oneOf || value.anyOf)) {
      const entry = seen.get(text);
      if (entry) { entry.count += 1; return; }
      seen.set(text, { node: value, count: 1 });
    }
    Object.values(value).forEach(count);
  };
  count(root);
  const names = new Map([...seen].filter(([, entry]) => entry.count > 1).map(([text], index) => [text, `t${index + 1}`]));
  const share = (value: unknown, own?: string): unknown => {
    if (Array.isArray(value)) return value.map((entry) => share(entry));
    if (!isNode(value)) return value;
    const text = JSON.stringify(value), name = names.get(text);
    if (name && text !== own) return { $ref: `#/$defs/${name}` };
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, share(entry)]));
  };
  const result = share(root) as Node;
  for (const [text, name] of names) definitions[name] = share(seen.get(text)!.node, text);
  return Object.keys(definitions).length ? { ...result, $defs: definitions } : result;
}

const described = new Map<string, Node>();
function describe(operation: Operation, variant: string | undefined): Node {
  const key = `${operation.name}#${variant ?? ""}`, known = described.get(key);
  if (known) return known;
  const form = variant === undefined ? undefined : operation.variants!.values[variant]!;
  const input = compactSchema(form?.input ?? operation.input);
  if (operation.creates && Array.isArray(input.required)) input.required = input.required.filter((name) => name !== "id");
  const result: Node = {
    op: operation.name, ...(variant !== undefined && { form: variant }), purpose: operation.purpose, risk: operation.risk,
    review: autoOperations.has(operation.name) ? "required, unless the connection allows automatic additions" : "required",
    ...(operation.creates && { creates: "id is optional. Use \"$name\" to refer to the new item later." }),
    ...(operation.notes && { notes: operation.notes }),
    ...(operation.variants && variant === undefined
      ? { forms: Object.keys(operation.variants.values).map((name) => `${operation.name}#${name}`), hint: "Ask for one form to see its fields." }
      : { input, unknownFields: "refused", example: form?.example ?? operation.example }),
  };
  described.set(key, result);
  return result;
}

export function readSchemas(input: z.infer<typeof schemaInput>) {
  const base = { operations: registryRevision }, budget = budgetOf(input);
  if (!input.operations) {
    const needle = input.text?.toLowerCase();
    const list = operations.filter(({ name, family, purpose }) => (!input.family || family === input.family) && (!needle || `${name} ${purpose}`.toLowerCase().includes(needle)));
    if (!list.length) throw new AgentProblem("unsupported_operation", "No operation matches.", { hint: `Families: ${[...new Set(operations.map(({ family }) => family))].join(", ")}.` });
    // The whole list fits in one default answer. The purpose is added when the list is narrowed.
    const short = !input.family && !needle;
    return { ...base, list: list.map(({ name, family, purpose, risk }) => short ? { op: name, family, risk } : { op: name, family, risk, purpose }), hint: "Ask for up to 3 names in operations to see their fields." };
  }
  const items = input.operations.map((name) => {
    const [op = "", form, extra] = name.split("#"), operation = operationByName.get(op);
    if (!operation || extra !== undefined || (form !== undefined && !Object.hasOwn(operation.variants?.values ?? {}, form))) {
      throw new AgentProblem("unsupported_operation", `${name.slice(0, 80)} is not an operation.`, { hint: "Call systemarch_schema without operations for the list." });
    }
    return describe(operation, form);
  });
  if (input.offset !== undefined || !jsonFits({ ...base, items }, budget)) {
    if (items.length > 1) throw tooLarge("This selection", `Ask for one operation, or raise maxBytes up to ${agentLimits.maxBytes}.`);
    const text = JSON.stringify(items[0]);
    return textPage(text, input.offset ?? 0, (page) => ({ ...base, op: input.operations![0], part: page, hint: "The description is JSON text in parts. Continue with offset: next." }), budget);
  }
  return { ...base, items };
}
