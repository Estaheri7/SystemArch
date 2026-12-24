import type { Artifact } from "@systemarch/domain";
import { InterchangeError } from "../errors.js";
import type { Report } from "./core.js";

export type DataModel = Extract<Artifact, { kind: "data-model" }>;
type Mapping = DataModel["body"]["mappings"][number];
export type ColumnDefault = NonNullable<Mapping["columns"][number]["default"]>;
export type ReferentialAction = NonNullable<Mapping["foreignKeys"][number]["onDelete"]>;
export interface Column { id: string; name: string; type: string; nullable: boolean; note: string; default?: ColumnDefault | undefined }
export interface Table {
  id: string; name: string; columns: Column[]; primaryKey: string[];
  indexes: { name: string; columnIds: string[]; unique: boolean }[];
  foreignKeys: { name: string; columnIds: string[]; target: string; targetColumnIds: string[]; onDelete?: ReferentialAction | undefined; onUpdate?: ReferentialAction | undefined }[];
  checks: { name: string; expression: string }[];
}

/**
 * Expressions are text the user or an imported file supplied. Only a single, closed
 * expression may be written into a draft, so that it cannot end the statement around it.
 */
export function isClosedExpression(text: string): boolean {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!, pair = text.slice(index, index + 2);
    if (character === "'" || character === '"') {
      const end = text.indexOf(character, index + 1);
      // Some databases read a backslash inside quotes as an escape, which would move the end of the text.
      if (end < 0 || text.slice(index, end).includes("\\")) return false;
      index = end;
    } else if (character === "(") depth += 1;
    else if (character === ")") { if ((depth -= 1) < 0) return false; }
    else if ([";", "\\", "`", "$", "\0"].includes(character) || ["--", "/*", "*/"].includes(pair)) return false;
  }
  return depth === 0 && !!text.trim();
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((id, index) => id === b[index]);

/** Physical relational mappings, or the logical entity where no mapping exists. */
export function relationalTables(artifact: DataModel, report: Report): Table[] {
  const { entities, relations, mappings } = artifact.body, tables: Table[] = [], owner = new Map<string, string>();
  for (const mapping of mappings) {
    if (mapping.shape !== "relational") { report.warn(mapping.name, `${mapping.shape} mapping`, "Only relational mappings have tables."); continue; }
    if (!mapping.columns.length) { report.warn(mapping.name, "Empty table", "It has no columns."); continue; }
    const entity = entities.find(({ id }) => id === mapping.entityId);
    const keys = (entity?.primaryKeyIds ?? []).map((id) => mapping.columns.find((column) => column.attributeId === id)?.id);
    const complete = keys.length > 0 && keys.every((id) => id !== undefined);
    if (keys.length && !complete) report.warn(mapping.name, "Primary key", "Some key attributes have no column in this mapping.");
    if (mapping.partition || mapping.consistency) report.warn(mapping.name, "Partition and consistency", "These notes have no matching clause.");
    if (entity) owner.set(mapping.id, entity.id);
    for (const constraint of mapping.constraints ?? []) if (constraint.kind === "other") report.warn(mapping.name, `Constraint ${constraint.name}`, "Only check constraints have a matching clause.");
    tables.push({
      id: mapping.id, name: mapping.name, primaryKey: complete ? keys as string[] : [],
      columns: mapping.columns.map((column) => ({ id: column.id, name: column.name, type: column.type, nullable: column.nullable, default: column.default, note: entity?.attributes.find(({ id }) => id === column.attributeId)?.description ?? "" })),
      indexes: mapping.indexes, foreignKeys: mapping.foreignKeys.map((key) => ({ name: key.name, columnIds: key.columnIds, target: key.targetMappingId, targetColumnIds: key.targetColumnIds, onDelete: key.onDelete, onUpdate: key.onUpdate })),
      checks: (mapping.constraints ?? []).filter(({ kind }) => kind === "check"),
    });
  }
  for (const entity of entities) {
    if (mappings.some(({ entityId }) => entityId === entity.id)) continue;
    if (!entity.attributes.length) { report.warn(entity.name, "Empty entity", "It has no attributes."); continue; }
    report.info(entity.name, "Logical entity", "It has no physical mapping.", "Its attributes are written as columns.");
    owner.set(entity.id, entity.id);
    tables.push({ id: entity.id, name: entity.name, primaryKey: entity.primaryKeyIds, indexes: [], foreignKeys: [], checks: [],
      columns: entity.attributes.map(({ id, name, type, nullable, description }) => ({ id, name, type, nullable, note: description })) });
  }
  if (!tables.length) throw new InterchangeError("This data model has no relational tables to export.", "nothing_to_export");
  for (const relation of relations) {
    const joined = tables.some((table) => table.foreignKeys.some(({ target }) => {
      const pair = [owner.get(table.id), owner.get(target)];
      return same(pair as string[], [relation.fromId, relation.toId]) || same(pair as string[], [relation.toId, relation.fromId]);
    }));
    if (!joined) report.warn(relation.name, "Logical relationship", "No foreign key connects these tables.");
  }
  report.info("Data model", "SystemArch details", "Classification, owners, traces and layout are not part of this format.", "Not included.");
  return tables;
}
export const sameColumns = same;
