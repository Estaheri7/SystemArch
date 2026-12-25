import { isPlainObject } from "@systemarch/domain";
import { AgentProblem } from "./problem.js";
import type { Operation } from "./registry.js";

const pattern = /^\$[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** Every field that holds the ID of an item. A test compares this list with the operation schemas. */
export const idFields = new Set([
  "id", "newId", "scopeId", "viewId", "componentId", "interfaceId", "ownerComponentId", "targetInterfaceId", "contractId", "vocabularyId", "relationshipId",
  "artifactId", "fromViewId", "nodeId", "parentId", "attributeId", "entityId", "targetMappingId", "fromId", "toId", "joinId", "zoneId", "resourceId",
  "flowId", "scenarioId", "environmentId", "originId", "consumerId", "before",
]);
export const idLists = new Set(["memberIds", "addMemberIds", "removeMemberIds", "messageIds", "primaryKeyIds", "columnIds", "targetColumnIds", "removeRelationshipIds", "targetIds"]);
/** Maps whose keys are IDs. The values can be IDs too, and lists of IDs in `choices`. */
export const idMaps = new Set(["loops", "choices", "outcomes", "profiles", "calls", "components", "ports"]);
/** Free data written by people. A text that starts with a dollar sign stays a text. */
const freeData = new Set(["properties", "parameters", "values"]);
/** `fields` of artifact.edit uses paths, where the last part names the field. */
const fieldName = (key: string) => key.slice(key.lastIndexOf(".") + 1);

const isAlias = (value: unknown): value is string => typeof value === "string" && value.startsWith("$");
const isRef = (value: Record<string, unknown>) => Object.keys(value).length === 2 && "kind" in value && "id" in value;

/** Replaces `$name` by one new ID per name, in ID fields only. Never inside other texts. */
export function aliasResolver(newId: () => string) {
  const known = new Map<string, string>();

  function resolve(operation: Operation, input: Record<string, unknown>, index: number): Record<string, unknown> {
    const problem = (message: string) => new AgentProblem("invalid_reference", message, { operation: index, hint: "Declare \"$name\" once in the id of a new item, before other operations use it." });
    const declared = new Set<string>();
    const declare = (alias: string) => {
      if (!pattern.test(alias)) throw problem(`${alias.slice(0, 70)} is not a valid name.`);
      if (declared.has(alias) || known.has(alias)) throw problem(`${alias} is declared twice.`);
      declared.add(alias);
    };
    // Saving a rule or scenario creates it when its name is new.
    const saves = operation.name.endsWith(".save");
    function collect(value: unknown, top: boolean, free: boolean) {
      if (Array.isArray(value)) { for (const entry of value) collect(entry, false, free); return; }
      if (!isPlainObject(value) || isRef(value)) return;
      for (const [key, entry] of Object.entries(value)) {
        if (isAlias(entry) && !free) {
          const names = key === "id" ? !top || operation.creates || (saves && !known.has(entry)) : key === "newId" || (key === "viewId" && operation.name === "scope.createInterior");
          if (names) declare(entry);
        }
        collect(entry, false, free || freeData.has(key));
      }
    }
    collect(input, true, false);
    for (const alias of declared) known.set(alias, newId());

    const lookup = (value: unknown) => {
      if (!isAlias(value)) return value;
      const found = known.get(value);
      if (!found) throw problem(`${value.slice(0, 70)} is not declared by this or an earlier operation.`);
      return found;
    };
    function replace(value: unknown, free: boolean): unknown {
      if (Array.isArray(value)) return value.map((entry) => replace(entry, free));
      if (!isPlainObject(value)) return value;
      if (isRef(value)) return { ...value, id: lookup(value.id) };
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
        const field = fieldName(key);
        if (free || freeData.has(field)) return [key, replace(entry, true)];
        if (idFields.has(field) && typeof entry === "string") return [key, lookup(entry)];
        if (idLists.has(field) && Array.isArray(entry)) return [key, entry.map(lookup)];
        if (idMaps.has(field) && isPlainObject(entry)) return [key, Object.fromEntries(Object.entries(entry).map(([id, item]) => [lookup(id) as string, typeof item === "string" ? lookup(item) : key === "choices" && Array.isArray(item) ? item.map(lookup) : replace(item, false)]))];
        return [key, replace(entry, false)];
      }));
    }
    const result = replace(input, false) as Record<string, unknown>;
    if (operation.creates && result.id === undefined) known.set(`op${index}`, result.id = newId());
    return result;
  }
  return { resolve, names: () => Object.fromEntries(known) };
}
