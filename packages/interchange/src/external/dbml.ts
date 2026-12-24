import { referentialActions } from "@systemarch/domain";
import type { ArtifactInput } from "@systemarch/domain";
import { InterchangeError } from "../errors.js";
import { artifactBase, checkSize, limited, longText, Report, title, uniqueName } from "./core.js";
import type { Candidate, ExportResult } from "./core.js";
import { relationalTables, sameColumns } from "./tables.js";
import type { ColumnDefault, DataModel, ReferentialAction } from "./tables.js";

interface Token { kind: "word" | "quoted" | "text" | "expression" | "mark"; value: string; line: number }
interface Setting { key: string; value: Token[]; line: number }
interface ParsedColumn { name: string; type: string; settings: Setting[]; line: number }
interface ParsedTable { name: string; alias?: string; note: string; columns: ParsedColumn[]; indexes: { columns: string[]; settings: Setting[]; line: number }[]; checks: { expression: string; name?: string; line: number }[]; line: number }
interface Endpoint { table: string; columns: string[] }
interface ParsedRef { name?: string; from: Endpoint; to: Endpoint; relation: string; line: number; onDelete?: ReferentialAction; onUpdate?: ReferentialAction }

function tokenize(text: string): Token[] {
  const pattern = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'''((?:\\[\s\S]|(?!''')[\s\S])*)'''|'((?:\\.|[^'\\\n])*)'|"([^"\n]*)"|`([^`]*)`|([\p{L}\p{N}_]+)|(<>|[^\s])|(\n)|[^\S\n]+/gu;
  const tokens: Token[] = [];
  let line = 1;
  for (const match of text.matchAll(pattern)) {
    const [whole, long, short, quoted, expression, word, mark] = match;
    const add = (kind: Token["kind"], value: string) => { tokens.push({ kind, value, line }); };
    if (long !== undefined) add("text", (long.includes("\n") ? long.trim() : long).replace(/\\([\s\S])/g, "$1"));
    else if (short !== undefined) add("text", short.replace(/\\(.)/g, "$1"));
    else if (quoted !== undefined) add("quoted", quoted);
    else if (expression !== undefined) add("expression", expression);
    else if (word !== undefined) add("word", word);
    else if (mark !== undefined) {
      if (/['"`]/.test(mark)) throw new InterchangeError(`Line ${line}: this text has no closing quote.`);
      add("mark", mark);
    }
    line += whole.split("\n").length - 1;
  }
  return tokens;
}

class Parser {
  private position = 0;
  readonly tables: ParsedTable[] = [];
  readonly refs: ParsedRef[] = [];
  project = "";
  constructor(private readonly tokens: Token[], private readonly report: Report) {}

  private peek(offset = 0) { return this.tokens[this.position + offset]; }
  private is(value: string, offset = 0) { const token = this.peek(offset); return token?.kind === "mark" && token.value === value; }
  private word(value: string) { const token = this.peek(); return token?.kind === "word" && token.value.toLowerCase() === value; }
  private fail(message: string): never { throw new InterchangeError(`Line ${this.peek()?.line ?? this.tokens.at(-1)?.line ?? 1}: ${message}`); }
  private next() { const token = this.peek(); if (!token) this.fail("The file ends too early."); this.position += 1; return token; }
  private expect(value: string) { if (!this.is(value)) this.fail(`“${value}” was expected.`); this.position += 1; }
  private name() { const token = this.next(); if (token.kind !== "word" && token.kind !== "quoted") { this.position -= 1; this.fail("A name was expected."); } return token.value; }
  private names() { const parts = [this.name()]; while (this.is(".") && !this.is("(", 1)) { this.position += 1; parts.push(this.name()); } return parts; }

  /** Skip a block, or the rest of a line. */
  private skip() {
    const { line } = this.next();
    let depth = 0;
    for (let token = this.peek(); token; token = this.peek()) {
      if (!depth && token.line !== line && !this.is("{")) return;
      this.position += 1;
      if (token.kind === "mark" && token.value === "{") depth += 1;
      if (token.kind === "mark" && token.value === "}" && (depth -= 1) <= 0) return;
    }
  }
  private unsupported(feature: string) { this.report.warn(`Line ${this.peek()?.line ?? 0}`, feature, "This DBML feature is not supported."); this.skip(); }

  private settings(): Setting[] {
    if (!this.is("[")) return [];
    this.position += 1;
    const settings: Setting[] = [];
    while (!this.is("]")) {
      const key: string[] = [], value: Token[] = [], { line } = this.peek() ?? { line: 0 };
      while (!this.is(":") && !this.is(",") && !this.is("]")) key.push(this.next().value);
      if (this.is(":")) {
        this.position += 1;
        for (let depth = 0; depth || !this.is(",") && !this.is("]");) {
          const token = this.next();
          if (token.kind === "mark" && token.value === "(") depth += 1;
          if (token.kind === "mark" && token.value === ")") depth -= 1;
          value.push(token);
        }
      }
      settings.push({ key: key.join(" ").toLowerCase(), value, line });
      if (this.is(",")) this.position += 1;
    }
    this.position += 1;
    return settings;
  }

  private note() {
    this.position += 1;
    const block = this.is("{");
    this.expect(block ? "{" : ":");
    const token = this.next();
    if (token.kind !== "text") this.fail("A note must be quoted text.");
    if (block) this.expect("}");
    return token.value;
  }

  private endpoint(): Endpoint {
    const parts = this.names();
    if (this.is(".")) {
      this.position += 1;
      this.expect("(");
      const columns = [this.name()];
      while (this.is(",")) { this.position += 1; columns.push(this.name()); }
      this.expect(")");
      return { table: parts.join("."), columns };
    }
    if (parts.length < 2) this.fail("A reference needs a table and a column.");
    return { table: parts.slice(0, -1).join("."), columns: [parts.at(-1)!] };
  }
  private relation() {
    const token = this.next();
    if (!["<", ">", "-", "<>"].includes(token.value)) { this.position -= 1; this.fail("Use <, >, - or <> between the columns."); }
    return token.value;
  }
  private ref(name?: string) {
    const line = this.peek()?.line ?? 0, from = this.endpoint(), relation = this.relation(), to = this.endpoint();
    const actions: Pick<ParsedRef, "onDelete" | "onUpdate"> = {};
    for (const { key, value } of this.settings()) {
      const wanted = value.map((token) => token.value.toLowerCase()).join(" "), action = referentialActions.find((item) => item === wanted);
      if (action && key === "delete") actions.onDelete = action;
      else if (action && key === "update") actions.onUpdate = action;
      else this.report.warn(`Line ${line}`, `Reference setting ${key}`, "It has no native field.");
    }
    this.refs.push({ ...(name && { name }), from, to, relation, line, ...actions });
  }

  /** References written inside a column's settings. */
  inline(table: string, column: string, { value, line }: Setting) {
    const inner = new Parser(value, this.report), relation = inner.relation(), to = inner.endpoint();
    if (inner.peek()) inner.fail("This reference is not supported.");
    this.refs.push({ from: { table, columns: [column] }, to, relation, line });
  }

  private table() {
    const { line } = this.next(), table: ParsedTable = { name: this.names().join("."), note: "", columns: [], indexes: [], checks: [], line };
    if (this.word("as")) { this.position += 1; table.alias = this.name(); }
    for (const setting of this.settings()) {
      if (setting.key === "note") table.note = setting.value[0]?.value ?? "";
      else this.report.warn(`Line ${line}`, `Table setting ${setting.key}`, "It has no native field.");
    }
    this.expect("{");
    while (!this.is("}")) {
      const token = this.peek();
      if (!token) this.fail("This table has no closing brace.");
      if (this.word("note") && (this.is(":", 1) || this.is("{", 1))) table.note = this.note();
      else if (this.word("indexes") && this.is("{", 1)) this.indexes(table);
      else if (this.word("checks") && this.is("{", 1)) this.checks(table);
      else if (this.is("~")) this.unsupported("Partial table");
      else {
        const name = this.name(), type: string[] = [];
        while (this.peek()?.line === token.line && !this.is("}")) {
          if (this.is("[") && !this.is("]", 1)) break;
          if (this.is("(")) { while (!this.is(")")) type.push(this.next().value); }
          type.push(this.next().value);
        }
        if (!type.length) this.fail(`Column “${name}” has no type.`);
        table.columns.push({ name, type: type.join("").replace(/,/g, ", "), settings: this.settings(), line: token.line });
      }
    }
    this.position += 1;
    this.tables.push(table);
  }
  private checks(table: ParsedTable) {
    this.position += 2;
    while (!this.is("}")) {
      const token = this.next();
      if (token.kind !== "expression") { this.position -= 1; this.fail("A check must be written between backquotes."); }
      const settings = this.settings(), name = settings.find(({ key }) => key === "name")?.value[0]?.value;
      for (const { key } of settings) if (key !== "name") this.report.warn(`Line ${token.line}`, `Check setting ${key}`, "It has no native field.");
      table.checks.push({ expression: token.value, line: token.line, ...(name && { name }) });
    }
    this.position += 1;
  }
  private indexes(table: ParsedTable) {
    this.position += 2;
    while (!this.is("}")) {
      const line = this.peek()?.line ?? 0, items: Token[] = [];
      if (this.is("(")) {
        this.position += 1;
        while (!this.is(")")) { const token = this.next(); if (token.value !== ",") items.push(token); }
        this.position += 1;
      } else items.push(this.next());
      const settings = this.settings();
      if (items.some(({ kind }) => kind !== "word" && kind !== "quoted")) this.report.warn(`Line ${line}`, "Expression index", "Only column indexes are supported.");
      else table.indexes.push({ columns: items.map(({ value }) => value), settings, line });
    }
    this.position += 1;
  }

  run() {
    while (this.peek()) {
      if (this.word("table")) this.table();
      else if (this.word("ref")) {
        this.position += 1;
        const name = this.is(":") || this.is("{") ? undefined : this.name();
        if (this.is("{")) { this.position += 1; while (!this.is("}")) this.ref(name); this.position += 1; } else { this.expect(":"); this.ref(name); }
      } else if (this.word("project")) {
        const token = this.peek(1);
        if (token?.kind === "word" || token?.kind === "quoted") this.project = token.value;
        this.unsupported("Project settings");
      } else {
        const token = this.peek()!;
        if (token.kind !== "word") this.fail(`“${token.value}” was not expected here.`);
        this.unsupported(token.value);
      }
    }
    return this;
  }
}

/** A literal or expression default, or nothing when DBML says something else. */
function parseDefault(tokens: Token[]): ColumnDefault | undefined {
  const [first] = tokens, value = tokens.map((token) => token.value).join("");
  if (tokens.length === 1 && first!.kind === "text") return { kind: "text", value };
  if (tokens.length === 1 && first!.kind === "expression") return value.trim() ? { kind: "expression", value } : undefined;
  if (tokens.some(({ kind }) => kind !== "word" && kind !== "mark")) return undefined;
  const word = value.toLowerCase();
  if (word === "null") return { kind: "null", value: "" };
  if (word === "true" || word === "false") return { kind: "boolean", value: word };
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(value) ? { kind: "number", value } : undefined;
}

type Body = Extract<ArtifactInput, { kind: "data-model" }>["body"];

export function importDbml(text: string, newId: () => string): Candidate {
  checkSize(text);
  const report = new Report(), parser = new Parser(tokenize(text), report).run();
  if (!parser.tables.length) throw new InterchangeError("This file has no tables to import.");
  const body: Body = { entities: [], relations: [], mappings: [] };
  const byName = new Map<string, { entity: Body["entities"][number]; mapping: Body["mappings"][number] }>();

  for (const table of limited(report, "Tables", "Tables", parser.tables, 200)) {
    const where = `Line ${table.line}`, name = title(report, where, table.name, "Table");
    if (byName.has(table.name.toLowerCase())) throw new InterchangeError(`${where}: table “${table.name}” is defined twice.`);
    if (table.note) report.warn(where, "Table note", "Entities have no description field.");
    const entity: Body["entities"][number] = { id: newId(), name, classification: "internal", attributes: [], primaryKeyIds: [] };
    const mapping: Body["mappings"][number] = { id: newId(), name, shape: "relational", dialect: "", entityId: entity.id, partition: "", consistency: "", columns: [], indexes: [], foreignKeys: [] };
    const columns = new Map<string, { attributeId: string; columnId: string }>(), indexNames = new Set<string>();
    const lower = (value: string) => value.toLowerCase();
    const addIndex = (columnIds: string[], unique: boolean, wanted: string) => {
      const existing = mapping.indexes.find((index) => sameColumns(index.columnIds, columnIds));
      if (existing) { existing.unique ||= unique; return; }
      if (mapping.indexes.length >= 100) { report.warn(where, "Indexes", "Only 100 fit in one mapping."); return; }
      mapping.indexes.push({ id: newId(), name: uniqueName(indexNames, wanted.slice(0, 256), "_", lower), columnIds, unique });
    };
    const keys: string[] = [], checkNames = new Set<string>();
    const addCheck = (at: string, expression: string, wanted: string, columnIds: string[]) => {
      mapping.constraints ??= [];
      if (!expression.trim()) { report.warn(at, "Check", "It has no expression."); return; }
      if (mapping.constraints.length >= 100) { report.warn(at, "Check", "Only 100 fit in one mapping."); return; }
      mapping.constraints.push({ id: newId(), name: uniqueName(checkNames, title(report, at, wanted, "check"), "_", lower), kind: "check", expression: longText(report, at, expression), columnIds });
    };
    for (const column of limited(report, where, "Columns", table.columns, 256)) {
      const at = `Line ${column.line}`;
      if (columns.has(column.name.toLowerCase())) throw new InterchangeError(`${at}: column “${column.name}” is defined twice.`);
      const ids = { attributeId: newId(), columnId: newId() };
      columns.set(column.name.toLowerCase(), ids);
      let nullable = true, description = "", preset: ColumnDefault | undefined;
      for (const setting of column.settings) switch (setting.key) {
        case "pk": case "primary key": nullable = false; keys.push(column.name.toLowerCase()); break;
        case "not null": nullable = false; break;
        case "null": break;
        case "unique": addIndex([ids.columnId], true, `${name}_${column.name}_key`); break;
        case "note": description = longText(report, at, setting.value[0]?.value); break;
        case "default":
          preset = parseDefault(setting.value);
          if (!preset) report.warn(at, "Default", "It is not a text, number, boolean, null or expression value.");
          break;
        case "check":
          if (setting.value.length === 1 && setting.value[0]!.kind === "expression") addCheck(at, setting.value[0]!.value, `${name}_${column.name}_check`, [ids.columnId]);
          else report.warn(at, "Check", "It must be written between backquotes.");
          break;
        case "ref": parser.inline(table.name, column.name, setting); break;
        default: report.warn(at, `Column setting ${setting.key}`, "It has no native field.");
      }
      const label = title(report, at, column.name, "column"), type = title(report, at, column.type, "text");
      entity.attributes.push({ id: ids.attributeId, name: label, type, nullable, classification: "internal", description });
      if (preset) preset = { ...preset, value: longText(report, at, preset.value) };
      mapping.columns.push({ id: ids.columnId, name: label, type, nullable, attributeId: ids.attributeId, ...(preset && { default: preset }) });
    }
    for (const check of table.checks) addCheck(`Line ${check.line}`, check.expression, check.name ?? `${name}_check`, []);
    for (const index of table.indexes) {
      const at = `Line ${index.line}`, found = index.columns.map((column) => columns.get(column.toLowerCase()));
      if (found.some((ids) => !ids) || new Set(index.columns.map(lower)).size !== index.columns.length) { report.warn(at, "Index", "It names an unknown or repeated column."); continue; }
      const setting = (key: string) => index.settings.find((item) => item.key === key);
      for (const { key } of index.settings) if (!["pk", "unique", "name"].includes(key)) report.warn(at, `Index setting ${key}`, "It has no native field.");
      if (setting("pk")) { keys.splice(0, keys.length, ...index.columns.map(lower)); continue; }
      addIndex(found.map((ids) => ids!.columnId), !!setting("unique"), setting("name")?.value[0]?.value || `${name}_${index.columns.join("_")}_idx`);
    }
    if (keys.length) {
      const ids = [...new Set(keys)].map((key) => columns.get(key)!);
      entity.primaryKeyIds = ids.map(({ attributeId }) => attributeId);
      for (const attribute of entity.attributes) if (entity.primaryKeyIds.includes(attribute.id)) attribute.nullable = false;
      for (const column of mapping.columns) if (ids.some(({ columnId }) => columnId === column.id)) column.nullable = false;
      addIndex(ids.map(({ columnId }) => columnId), true, `${name}_pkey`);
    }
    // A key is never null, whichever order its settings were written in.
    for (const column of mapping.columns) if (!column.nullable && column.default?.kind === "null") {
      delete column.default;
      report.warn(where, `Default of ${column.name}`, "A required column cannot default to null.");
    }
    body.entities.push(entity);
    body.mappings.push(mapping);
    byName.set(table.name.toLowerCase(), { entity, mapping });
    if (table.alias) byName.set(table.alias.toLowerCase(), { entity, mapping });
    report.map(where, "Entity", name, entity.id);
    report.map(where, "Relational mapping", name, mapping.id);
  }

  for (const ref of limited(report, "References", "References", parser.refs, 1_000)) {
    const at = `Line ${ref.line}`, flip = ref.relation === "<", [many, one] = flip ? [ref.to, ref.from] : [ref.from, ref.to];
    const source = byName.get(many.table.toLowerCase()), target = byName.get(one.table.toLowerCase());
    if (!source || !target) { report.warn(at, "Reference", "It names an unknown table."); continue; }
    const pick = ({ mapping }: typeof source, names: string[]) => names.map((name) => mapping.columns.find((column) => column.name.toLowerCase() === name.toLowerCase()));
    const from = pick(source, many.columns), to = pick(target, one.columns);
    if (from.length !== to.length || from.some((column) => !column) || to.some((column) => !column)) { report.warn(at, "Reference", "It names an unknown column, or the column counts differ."); continue; }
    const name = title(report, at, ref.name, `${source.mapping.name}_${many.columns.join("_")}_fkey`.slice(0, 256));
    const relationId = newId(), manyToMany = ref.relation === "<>";
    body.relations.push({
      id: relationId, name, fromId: source.entity.id, toId: target.entity.id,
      from: { min: 0, max: ref.relation === "-" ? 1 : "many" }, to: { min: manyToMany || from.some((column) => column!.nullable) ? 0 : 1, max: manyToMany ? "many" : 1 },
    });
    report.map(at, "Relationship", name, relationId);
    if (manyToMany) { report.warn(at, "Many-to-many reference", "It needs a join table.", "Only the logical relationship is kept."); continue; }
    const targetIds = to.map((column) => column!.id), reason = !target.mapping.indexes.some((index) => index.unique && sameColumns(index.columnIds, targetIds)) ? "The target columns are not unique in this order."
      : from.some((column, index) => column!.type !== to[index]!.type) ? "The column types differ." : source.mapping.foreignKeys.length >= 100 ? "Only 100 fit in one mapping." : undefined;
    if (reason) { report.warn(at, "Foreign key", reason, "Only the logical relationship is kept."); continue; }
    source.mapping.foreignKeys.push({ id: newId(), name, columnIds: from.map((column) => column!.id), targetMappingId: target.mapping.id, targetColumnIds: targetIds, ...(ref.onDelete && { onDelete: ref.onDelete }), ...(ref.onUpdate && { onUpdate: ref.onUpdate }) });
  }
  report.info("Data model", "Classification", "DBML does not describe how sensitive data is.", "Every field is set to internal. Review it.");
  const id = newId(), name = title(report, "Project", parser.project, "Imported data model");
  report.map("File", "Data model", name, id);
  return { title: name, format: "DBML", report, artifacts: [{ ...artifactBase(id, name, "", "DBML"), kind: "data-model", body }] };
}

export function exportDbml(artifact: DataModel): ExportResult {
  const report = new Report(), tables = relationalTables(artifact, report);
  const identifier = (value: string) => {
    if (/["\n\r]/.test(value)) report.warn(value, "Name", "DBML names cannot contain quotes or line breaks.", "Replaced with underscores.");
    return `"${value.replace(/["\n\r]/g, "_")}"`;
  };
  const text = (value: string) => `'''${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'''`;
  // DBML has no escape for a backquote inside an expression.
  const expression = (value: string, where: string, feature: string) => {
    if (value.trim() && !/[`\r\n]/.test(value)) return `\`${value}\``;
    report.warn(where, feature, "DBML expressions cannot contain backquotes or line breaks.");
    return undefined;
  };
  const label = (value: string) => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/[\r\n]+/g, " ")}'`;
  const preset = (item: typeof tables[number]["columns"][number], where: string) => {
    if (!item.default) return "";
    const { kind, value } = item.default, written = kind === "text" ? text(value) : kind === "null" ? "null" : kind === "expression" ? expression(value, where, "Default expression") : value;
    return written === undefined ? "" : `default: ${written}`;
  };
  const typeName = (value: string) => /^[A-Za-z_]\w*(?:\([\w, ]*\))?(?:\[\])?$/.test(value) ? value : identifier(value);
  const used = new Set<string>(), lower = (value: string) => value.toLowerCase();
  const names = new Map(tables.map((table) => {
    const name = uniqueName(used, table.name, "_", lower);
    if (name !== table.name) report.warn(table.name, "Table name", "Another table uses this name.", `Written as ${name}.`);
    return [table.id, name];
  }));
  const blocks = tables.map((table) => {
    const column = (id: string) => identifier(table.columns.find((item) => item.id === id)!.name), single = table.primaryKey.length === 1;
    const lines = table.columns.map((item) => {
      const settings = [single && table.primaryKey[0] === item.id ? "pk" : "", item.nullable ? "" : "not null", preset(item, `${table.name}.${item.name}`), item.note ? `note: ${text(item.note)}` : ""].filter(Boolean);
      return `  ${identifier(item.name)} ${typeName(item.type)}${settings.length ? ` [${settings.join(", ")}]` : ""}`;
    });
    const indexes = table.indexes.filter((index) => !sameColumns(index.columnIds, table.primaryKey))
      .map((index) => `    (${index.columnIds.map(column).join(", ")}) [${index.unique ? "unique, " : ""}name: ${label(index.name)}]`);
    const checks = table.checks.flatMap((check) => {
      const written = expression(check.expression, table.name, `Check ${check.name}`);
      return written ? [`    ${written} [name: ${label(check.name)}]`] : [];
    });
    if (table.primaryKey.length > 1) indexes.unshift(`    (${table.primaryKey.map(column).join(", ")}) [pk]`);
    return `Table ${identifier(names.get(table.id)!)} {\n${lines.join("\n")}\n${indexes.length ? `\n  indexes {\n${indexes.join("\n")}\n  }\n` : ""}${checks.length ? `\n  checks {\n${checks.join("\n")}\n  }\n` : ""}}`;
  });
  const refs = tables.flatMap((table) => table.foreignKeys.flatMap((key) => {
    const target = tables.find(({ id }) => id === key.target);
    if (!target) return [];
    const side = (owner: typeof table, ids: string[]) => {
      const columns = ids.map((id) => identifier(owner.columns.find((item) => item.id === id)!.name));
      return `${identifier(names.get(owner.id)!)}.${columns.length === 1 ? columns[0] : `(${columns.join(", ")})`}`;
    };
    return [`Ref ${identifier(key.name)}: ${side(table, key.columnIds)} > ${side(target, key.targetColumnIds)}${key.onDelete || key.onUpdate ? ` [${[key.onDelete && `delete: ${key.onDelete}`, key.onUpdate && `update: ${key.onUpdate}`].filter(Boolean).join(", ")}]` : ""}`];
  }));
  return { content: `${[...blocks, ...refs].join("\n\n")}\n`, diagnostics: report.diagnostics };
}
