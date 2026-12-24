import { Report, uniqueName } from "./core.js";
import type { ExportResult } from "./core.js";
import { isClosedExpression, relationalTables, sameColumns } from "./tables.js";
import type { Column, DataModel } from "./tables.js";

export const sqlDialects = ["postgres", "sqlite", "generic"] as const;
export type SqlDialect = typeof sqlDialects[number];

const families: { names: string[]; types: Record<SqlDialect, string>; arguments?: number }[] = [
  { names: ["smallint", "int2"], types: { postgres: "SMALLINT", sqlite: "INTEGER", generic: "SMALLINT" } },
  { names: ["int", "integer", "int4"], types: { postgres: "INTEGER", sqlite: "INTEGER", generic: "INTEGER" } },
  { names: ["bigint", "int8", "long"], types: { postgres: "BIGINT", sqlite: "INTEGER", generic: "BIGINT" } },
  { names: ["decimal", "numeric"], arguments: 2, types: { postgres: "NUMERIC", sqlite: "NUMERIC", generic: "DECIMAL" } },
  { names: ["real", "float", "float4"], types: { postgres: "REAL", sqlite: "REAL", generic: "REAL" } },
  { names: ["double", "double precision", "float8", "number"], types: { postgres: "DOUBLE PRECISION", sqlite: "REAL", generic: "DOUBLE PRECISION" } },
  { names: ["bool", "boolean"], types: { postgres: "BOOLEAN", sqlite: "INTEGER", generic: "BOOLEAN" } },
  { names: ["varchar", "character varying"], arguments: 1, types: { postgres: "VARCHAR", sqlite: "TEXT", generic: "VARCHAR" } },
  { names: ["char", "character"], arguments: 1, types: { postgres: "CHAR", sqlite: "TEXT", generic: "CHAR" } },
  { names: ["text", "string"], types: { postgres: "TEXT", sqlite: "TEXT", generic: "CLOB" } },
  { names: ["uuid"], types: { postgres: "UUID", sqlite: "TEXT", generic: "CHAR(36)" } },
  { names: ["date"], types: { postgres: "DATE", sqlite: "TEXT", generic: "DATE" } },
  { names: ["time"], types: { postgres: "TIME", sqlite: "TEXT", generic: "TIME" } },
  { names: ["timestamp", "datetime"], types: { postgres: "TIMESTAMP", sqlite: "TEXT", generic: "TIMESTAMP" } },
  { names: ["timestamptz", "timestamp with time zone"], types: { postgres: "TIMESTAMPTZ", sqlite: "TEXT", generic: "TIMESTAMP WITH TIME ZONE" } },
  { names: ["json"], types: { postgres: "JSON", sqlite: "TEXT", generic: "CLOB" } },
  { names: ["jsonb"], types: { postgres: "JSONB", sqlite: "TEXT", generic: "CLOB" } },
  { names: ["blob", "bytea", "bytes", "binary"], types: { postgres: "BYTEA", sqlite: "BLOB", generic: "BLOB" } },
];

/** A draft to review. Only listed types and constraints are written, and nothing runs it. */
export function exportSql(artifact: DataModel, dialect: SqlDialect): ExportResult {
  const report = new Report(), tables = relationalTables(artifact, report), used = new Set<string>(), constraints = new Set<string>();
  const lower = (value: string) => value.toLowerCase();
  const safe = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, "_");
  const fit = (value: string) => {
    const clean = safe(value);
    if (clean !== value) report.warn(clean, "Name", "Control characters are not allowed in names.", "Replaced with underscores.");
    if (dialect !== "postgres" || new TextEncoder().encode(clean).length <= 63) return clean;
    let short = clean;
    while (new TextEncoder().encode(short).length > 58) short = [...short].slice(0, -1).join("");
    report.warn(clean, "Long name", "PostgreSQL keeps 63 bytes of a name.", `Shortened to ${short}.`);
    return short;
  };
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const unique = (set: Set<string>, name: string) => {
    const wanted = fit(name), result = uniqueName(set, wanted, "_", lower);
    if (result !== wanted) report.warn(name, "Repeated name", "Names must be unique here.", `Written as ${result}.`);
    return result;
  };
  const type = (value: string, where: string) => {
    const match = /^([a-z0-9 ]+?)\s*(?:\(\s*(\d{1,5})\s*(?:,\s*(\d{1,5})\s*)?\))?$/i.exec(value.trim());
    const family = match && families.find(({ names }) => names.includes(match[1]!.toLowerCase().replace(/\s+/g, " ")));
    const values = match?.slice(2).filter((item) => item !== undefined) ?? [];
    if (!family || values.length > (family.arguments ?? 0)) {
      report.warn(where, `Type ${safe(value)}`, "It is not a supported type for this draft.", "Written as text. Choose the right type.");
      return dialect === "generic" ? "CLOB" : "TEXT";
    }
    const mapped = family.types[dialect];
    if (values.length && dialect === "sqlite" && family.arguments) { report.info(where, `Type ${value}`, "SQLite does not enforce sizes.", `Written as ${mapped}.`); return mapped; }
    if (!values.length && dialect === "generic" && mapped === "VARCHAR") { report.info(where, `Type ${value}`, "A length is required.", "Written as VARCHAR(255)."); return "VARCHAR(255)"; }
    return mapped + (values.length ? `(${values.join(", ")})` : "");
  };

  let expressions = 0;
  const expression = (text: string, where: string, feature: string) => {
    if (!isClosedExpression(text)) { report.warn(where, feature, "It is not one closed expression, or it contains a comment, semicolon, backslash or dollar sign."); return undefined; }
    expressions += 1;
    return `(${text.trim()})`;
  };
  const defaultValue = (column: Column, where: string) => {
    const value = column.default;
    if (!value) return "";
    let written: string | undefined;
    if (value.kind === "expression") {
      // Standard SQL allows no parentheses here, so only a single literal, name or function call can be written safely.
      if (dialect === "generic" && !/^(?:[+-]?\d+(?:\.\d+)?|'[^'\\]*'|[A-Za-z_]\w*(?:\([^()]*\))?)$/.test(value.value.trim())) report.warn(where, "Default expression", "Generic SQL allows only a literal, a name or a function call here.");
      else { const text = expression(value.value, where, "Default expression"); written = dialect === "generic" ? text?.slice(1, -1) : text; }
    } else if (value.kind === "text") {
      if (value.value.includes("\0")) report.warn(where, "Default", "Text cannot contain a null character.");
      else written = `'${value.value.replace(/'/g, "''")}'`;
    } else if (value.kind === "boolean") written = dialect === "sqlite" ? value.value === "true" ? "1" : "0" : value.value.toUpperCase();
    else written = value.kind === "null" ? "NULL" : value.value;
    return written === undefined ? "" : ` DEFAULT ${written}`;
  };

  const names = new Map(tables.map((table) => [table.id, unique(used, table.name)]));
  const columns = new Map(tables.flatMap((table) => { const seen = new Set<string>(); return table.columns.map((column) => [column.id, unique(seen, column.name)] as const); }));
  const list = (ids: string[]) => `(${ids.map((id) => quote(columns.get(id)!)).join(", ")})`;
  const foreignKey = (key: typeof tables[number]["foreignKeys"][number]) =>
    `CONSTRAINT ${quote(unique(constraints, key.name))} FOREIGN KEY ${list(key.columnIds)} REFERENCES ${quote(names.get(key.target)!)} ${list(key.targetColumnIds)}${key.onDelete ? ` ON DELETE ${key.onDelete.toUpperCase()}` : ""}${key.onUpdate ? ` ON UPDATE ${key.onUpdate.toUpperCase()}` : ""}`;
  const statements: string[] = [], after: string[] = [];
  for (const table of tables) {
    const lines = table.columns.map((column) => {
      const where = `${table.name}.${column.name}`;
      return `${quote(columns.get(column.id)!)} ${type(column.type, where)}${defaultValue(column, where)}${column.nullable ? "" : " NOT NULL"}`;
    });
    if (table.primaryKey.length) lines.push(`PRIMARY KEY ${list(table.primaryKey)}`);
    else report.info(table.name, "Primary key", "The model does not define one.", "Add one if the table needs it.");
    for (const index of table.indexes) {
      if (sameColumns(index.columnIds, table.primaryKey)) continue;
      if (index.unique) lines.push(`CONSTRAINT ${quote(unique(constraints, index.name))} UNIQUE ${list(index.columnIds)}`);
      // PostgreSQL indexes and tables share one namespace; SQLite indexes share theirs too.
      else after.push(`CREATE INDEX ${quote(unique(used, index.name))} ON ${quote(names.get(table.id)!)} ${list(index.columnIds)};`);
    }
    for (const check of table.checks) {
      const text = expression(check.expression, table.name, `Check ${check.name}`);
      if (text) lines.push(`CONSTRAINT ${quote(unique(constraints, check.name))} CHECK ${text}`);
    }
    for (const key of table.foreignKeys) {
      const required = table.columns.some(({ id, nullable }) => !nullable && key.columnIds.includes(id));
      if (required && (key.onDelete === "set null" || key.onUpdate === "set null")) report.warn(table.name, `Foreign key ${key.name}`, "It sets a required column to null, which will fail.", "Written as modeled. Correct the model.");
      if (!names.has(key.target)) { report.warn(table.name, `Foreign key ${key.name}`, "Its target table is not exported."); continue; }
      if (dialect === "sqlite") lines.push(foreignKey(key));
      else after.push(`ALTER TABLE ${quote(names.get(table.id)!)} ADD ${foreignKey(key)};`);
    }
    if (table.columns.some(({ note }) => note)) report.info(table.name, "Column notes", "Descriptions are not written to SQL.", "Not included.");
    statements.push(`CREATE TABLE ${quote(names.get(table.id)!)} (\n  ${lines.join(",\n  ")}\n);`);
  }
  if (expressions) report.info("Expressions", "Defaults and checks", "Their text is copied from the model and was not checked for this database.", "Review each one.");
  const label = { postgres: "PostgreSQL", sqlite: "SQLite", generic: "Generic SQL" }[dialect];
  if (dialect === "sqlite" && tables.some(({ foreignKeys }) => foreignKeys.length)) report.info("Foreign keys", "SQLite setting", "SQLite checks foreign keys only when PRAGMA foreign_keys is on.");
  return { content: `-- ${label} draft from SystemArch. Review it before use.\n\n${[...statements, ...after].join("\n\n")}\n`, diagnostics: report.diagnostics };
}
