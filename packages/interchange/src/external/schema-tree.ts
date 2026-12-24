import type { SchemaField } from "@systemarch/domain";
import { isObject, longText, objects, own, pointer, resolveLocal, string, title, uniqueName } from "./core.js";
import type { Json, Report } from "./core.js";

const maxFields = 256, maxDepth = 11;
const known = ["type", "properties", "required", "items", "description", "title", "$ref", "allOf", "nullable", "x-systemarch-ref"];
type FieldType = SchemaField["type"];
const types = ["object", "array", "string", "number", "integer", "boolean", "null"];
const asType = (value: unknown) => types.find((type) => type === value) as FieldType | undefined;

/** Turn JSON Schema into a flat list of fields. Keywords without a native field are reported. */
export class SchemaReader {
  readonly fields: SchemaField[] = [];
  private readonly names = new Map<string, Set<string>>();
  private full = false;
  constructor(private readonly root: Json, private readonly report: Report, private readonly newId: () => string) {}

  add(field: Omit<SchemaField, "id">, path: string): SchemaField | undefined {
    if (this.fields.length >= maxFields) {
      if (!this.full) this.report.warn(path, "Schema size", `A schema can hold ${maxFields} fields. The rest is left out.`);
      this.full = true;
      return;
    }
    const siblings = this.names.get(field.parentId ?? "") ?? new Set<string>();
    this.names.set(field.parentId ?? "", siblings);
    const added = { ...field, id: this.newId(), name: uniqueName(siblings, title(this.report, path, field.name, "(unnamed)")) };
    this.fields.push(added);
    return added;
  }

  read(input: unknown, name: string, path: string, options: { parentId?: string; required?: boolean; description?: string; depth?: number; refs?: string[] } = {}) {
    const { parentId, required = false, depth = 0 } = options;
    const refs = [...options.refs ?? []];
    let schema = input, description = options.description ?? "";
    const base = () => ({ name, required, description, ...(parentId && { parentId }) });
    const reference = (externalRef: string) => this.add({ ...base(), type: "reference", externalRef }, path);

    while (isObject(schema) && typeof schema.$ref === "string") {
      const ref = schema.$ref;
      description ||= longText(this.report, path, schema.description);
      this.report.unknown(path, schema, ["$ref", "description", "title"]);
      if (!ref.startsWith("#")) {
        this.report.warn(path, "External reference", `${ref} is outside this file and was not fetched.`, "Kept as a reference.");
        return reference(ref);
      }
      if (refs.includes(ref)) {
        this.report.info(path, "Recursive schema", `${ref} contains itself.`, "Kept as a reference.");
        return reference(ref);
      }
      const target = resolveLocal(this.root, ref);
      if (target === undefined) {
        this.report.warn(path, "Missing reference", `${ref} does not exist in this file.`, "Kept as a reference.");
        return reference(ref);
      }
      refs.push(ref);
      schema = target;
    }
    if (!isObject(schema)) {
      this.report.warn(path, "Schema", "This schema does not describe a type.", "Added as an object without fields.");
      return this.add({ ...base(), type: "object" }, path);
    }
    if (depth >= maxDepth) {
      this.report.warn(path, "Schema depth", "This schema is nested too deeply.", "Added without its inner fields.");
      return this.add({ ...base(), type: "object" }, path);
    }
    description ||= longText(this.report, path, schema.description);
    const properties = new Map(objects(schema.properties)), needed = new Set(Array.isArray(schema.required) ? schema.required : []);
    if (Array.isArray(schema.allOf)) {
      for (const [index, part] of schema.allOf.entries()) {
        const target = isObject(part) && typeof part.$ref === "string" && part.$ref.startsWith("#") && !refs.includes(part.$ref) ? resolveLocal(this.root, part.$ref) : part;
        if (!isObject(target) || typeof target.$ref === "string" || Array.isArray(target.allOf)) {
          this.report.warn(`${path}/allOf/${index}`, "allOf", "This part could not be combined.");
          continue;
        }
        if (isObject(part) && typeof part.$ref === "string") refs.push(part.$ref);
        for (const [key, value] of objects(target.properties)) properties.set(key, value);
        for (const key of Array.isArray(target.required) ? target.required : []) needed.add(key);
        this.report.unknown(`${path}/allOf/${index}`, target, ["type", "properties", "required", "description", "title"]);
      }
      this.report.info(path, "allOf", "The parts were combined into one object.");
    }
    this.report.unknown(path, schema, known);

    const declared = Array.isArray(schema.type) ? schema.type : [schema.type];
    const choices = declared.filter((type) => type !== "null").map(asType).filter((type) => type !== undefined);
    if (schema.nullable === true || declared.length > 1 && declared.includes("null")) this.report.warn(path, "Nullable value", "Fields cannot be marked as nullable.");
    if (choices.length > 1) this.report.warn(path, "Several types", `Only the first type, ${choices[0]}, is kept.`);
    let type = choices[0] ?? (declared.includes("null") ? "null" as const : undefined);
    if (!type) {
      if (properties.size) type = "object";
      else if (schema.items !== undefined) type = "array";
      else {
        type = "object";
        this.report.warn(path, "Missing type", "No supported type is declared.", "Added as an object. Set the right type.");
      }
    }
    const field = this.add({ ...base(), description, type }, path);
    if (!field) return;
    const inner = { parentId: field.id, depth: depth + 1, refs };
    if (type === "object") for (const [key, value] of properties) this.read(value, key, `${path}/properties/${pointer(key)}`, { ...inner, required: needed.has(key) });
    if (type === "array" && schema.items !== undefined) this.read(schema.items, "items", `${path}/items`, { ...inner, required: true });
    return field;
  }
}

const childrenOf = (fields: SchemaField[], parentId: string | undefined) => fields.filter((field) => field.parentId === parentId);

export function writeSchema(field: SchemaField, fields: SchemaField[], report: Report, path: string): Json {
  const description = field.description ? { description: field.description } : {};
  if (field.dataRef) report.info(path, "Data model link", "The link to a data model exists only in SystemArch.", "Not included.");
  if (field.type === "reference") {
    if (field.externalRef && !field.externalRef.startsWith("#")) return { $ref: field.externalRef };
    report.warn(path, "Unresolved reference", `${field.externalRef || field.name} has no definition here.`, "Written as an open schema.");
    return { ...description, ...(field.externalRef && { "x-systemarch-ref": field.externalRef }) };
  }
  const children = childrenOf(fields, field.id);
  if (field.type === "array") {
    const only = children.length === 1 && children[0]!.name === "items" ? children[0] : undefined;
    return { type: "array", ...description, items: only ? writeSchema(only, fields, report, `${path}/items`) : children.length ? objectSchema(children, fields, report, `${path}/items`) : {} };
  }
  if (field.type === "object") return { ...objectSchema(children, fields, report, path), ...description };
  return { type: field.type, ...description };
}

export function objectSchema(children: SchemaField[], fields: SchemaField[], report: Report, path: string): Json {
  const required = children.filter((child) => child.required).map(({ name }) => name);
  return {
    type: "object", properties: Object.fromEntries(children.map((child) => [child.name, writeSchema(child, fields, report, `${path}/${child.name}`)])),
    ...(required.length && { required }),
  };
}
export const topFields = (fields: SchemaField[]) => childrenOf(fields, undefined);
export const childFields = (fields: SchemaField[], field: SchemaField) => childrenOf(fields, field.id);
export const refOf = (value: unknown) => string(own(value, "$ref"));
