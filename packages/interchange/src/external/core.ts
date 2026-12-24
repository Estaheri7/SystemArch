import type { ArtifactInput, Component, Group, Port, Relationship, TraceRef } from "@systemarch/domain";
import { LineCounter, parseDocument, stringify } from "yaml";
import { InterchangeError } from "../errors.js";

export const importFormats = ["openapi", "asyncapi", "dbml", "calm"] as const;
export type ImportFormat = typeof importFormats[number];
export const externalLimits = { bytes: 2 * 1024 * 1024, depth: 64, values: 200_000, aliases: 50, diagnostics: 1_000 };

export interface Diagnostic { severity: "warning" | "info"; path: string; feature: string; reason: string; action: string }
export interface Mapping { path: string; kind: string; name: string; id: string }

/** Collects what was mapped and everything the other format cannot hold. */
export class Report {
  readonly mapping: Mapping[] = [];
  private readonly entries: Diagnostic[] = [];
  private dropped = 0;

  private add(entry: Diagnostic) {
    if (this.entries.length < externalLimits.diagnostics) this.entries.push(entry);
    else this.dropped += 1;
  }
  warn(path: string, feature: string, reason: string, action = "Not included.") { this.add({ severity: "warning", path, feature, reason, action }); }
  info(path: string, feature: string, reason: string, action = "Review it.") { this.add({ severity: "info", path, feature, reason, action }); }
  map(path: string, kind: string, name: string, id: string) { this.mapping.push({ path, kind, name, id }); }

  /** Report every field that this adapter does not read. */
  unknown(path: string, value: Record<string, unknown>, known: readonly string[]) {
    const extra = Object.keys(value).filter((key) => !known.includes(key));
    if (extra.length) this.warn(path, extra.slice(0, 20).join(", ") + (extra.length > 20 ? ` and ${extra.length - 20} more` : ""), "SystemArch has no matching field.");
  }
  get diagnostics(): Diagnostic[] {
    return this.dropped ? [...this.entries, { severity: "warning", path: "", feature: "Report length", reason: `${this.dropped} more entries are not listed.`, action: "Import a smaller file to see them." }] : this.entries;
  }
}

export interface Structure { components: Component[]; ports: Port[]; relationships: Relationship[]; groups: Group[] }
export interface Candidate { title: string; format: string; artifacts: ArtifactInput[]; structure?: Structure; report: Report }
export type NodeChoice = { action: "create"; definitionId?: string } | { action: "match"; componentId: string } | { action: "omit" };
export interface ImportOptions {
  /** The scope or component that will own the imported artifacts. */
  owner: { kind: "scope" | "component"; id: string };
  /** A port or relationship that will use an imported contract. */
  bindTo?: { kind: "interface" | "relationship"; id: string };
  /** For architectures: what to do with each source node, by its source ID. */
  nodes?: Record<string, NodeChoice>;
}
export interface ExportResult { content: string; diagnostics: Diagnostic[] }

export type Json = Record<string, unknown>;
export const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
export const own = (value: unknown, key: string) => isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
export const objects = (value: unknown) => isObject(value) ? Object.entries(value) : [];
export const string = (value: unknown) => typeof value === "string" ? value : undefined;
export const pointer = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");

export function checkSize(text: string) {
  if (new TextEncoder().encode(text).length > externalLimits.bytes) throw new InterchangeError("Choose a file of at most 2 MiB.", "too_large");
  if (text.includes("\0")) throw new InterchangeError("This is not a text file.");
}

/** Read JSON or YAML as plain data. Custom tags, duplicate keys and alias bombs are rejected. */
export function parseSource(text: string): Json {
  checkSize(text);
  let value: unknown;
  try {
    const lineCounter = new LineCounter();
    const document = parseDocument(text, { version: "1.2", schema: "core", strict: true, uniqueKeys: true, lineCounter, prettyErrors: false });
    const problem = document.errors[0] ?? document.warnings[0];
    if (problem) {
      const { line } = lineCounter.linePos(problem.pos[0]);
      throw new InterchangeError(`Line ${line}: ${problem.message}`);
    }
    value = document.toJS({ maxAliasCount: externalLimits.aliases });
  } catch (error) {
    if (error instanceof InterchangeError) throw error;
    throw new InterchangeError("This file is not valid JSON or YAML, or it is nested too deeply.");
  }
  let values = 0;
  const check = (item: unknown, depth: number) => {
    if (depth > externalLimits.depth || ++values > externalLimits.values) throw new InterchangeError("This file is too large or nested too deeply.", "too_large");
    if (Array.isArray(item)) for (const child of item) check(child, depth + 1);
    else if (isObject(item)) for (const [key, child] of Object.entries(item)) {
      if (key === "__proto__") throw new InterchangeError("The key “__proto__” is reserved.");
      check(child, depth + 1);
    }
  };
  check(value, 0);
  if (!isObject(value)) throw new InterchangeError("The file must contain one object.");
  return value;
}

export const toYaml = (value: unknown) => stringify(value, { aliasDuplicateObjects: false, lineWidth: 0 });

/** Resolve a reference inside the same file. Nothing is ever fetched. */
export function resolveLocal(root: Json, ref: string): unknown {
  if (ref === "#") return root;
  if (!ref.startsWith("#/")) return;
  let value: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    let key = part;
    try { key = decodeURIComponent(part); } catch { /* Keep the literal text. */ }
    key = key.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(value)) value = value[Number(key)];
    else value = own(value, key);
    if (value === undefined) return;
  }
  return value;
}

/** Follow references to an object. Missing, external and circular ones are reported. */
export function follow(root: Json, value: unknown, path: string, report: Report): Json | undefined {
  const seen = new Set<string>();
  let current = value;
  while (isObject(current) && typeof current.$ref === "string") {
    const ref = current.$ref;
    if (!ref.startsWith("#")) { report.warn(path, "External reference", `${ref} is outside this file and was not fetched.`); return; }
    if (seen.has(ref)) { report.warn(path, "Circular reference", `${ref} refers to itself.`); return; }
    seen.add(ref);
    current = resolveLocal(root, ref);
    if (current === undefined) { report.warn(path, "Missing reference", `${ref} does not exist in this file.`); return; }
  }
  if (isObject(current)) return current;
  if (current !== undefined) report.warn(path, "Unexpected value", "An object was expected here.");
}

export function title(report: Report, path: string, value: unknown, fallback: string, limit = 256) {
  const text = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  if (!text) return fallback;
  if (text.length <= limit) return text;
  report.warn(path, "Long name", `Names can have at most ${limit} characters.`, "Shortened.");
  return text.slice(0, limit).trim();
}

export function longText(report: Report, path: string, value: unknown) {
  if (typeof value !== "string") return "";
  if (new TextEncoder().encode(value).length <= 65_536) return value;
  report.warn(path, "Long text", "Text can use at most 64 KiB.", "Shortened.");
  return value.slice(0, 16_000);
}

/** Keep a list within a native limit and report the rest. */
export function limited<T>(report: Report, path: string, feature: string, items: T[], limit: number) {
  if (items.length > limit) report.warn(path, feature, `Only ${limit} fit in one artifact; ${items.length - limit} were left out.`);
  return items.slice(0, limit);
}

export function uniqueName(used: Set<string>, name: string, separator = " ", normalize = (text: string) => text) {
  let candidate = name;
  for (let count = 2; used.has(normalize(candidate)); count += 1) candidate = `${name.slice(0, 240)}${separator}${count}`;
  used.add(normalize(candidate));
  return candidate;
}

export const artifactBase = (id: string, name: string, description: string, source: string) => ({
  id, title: name, description, status: "draft" as const, tags: [], provenance: { source: "authored" as const, note: `Imported from ${source}.` },
});
export const refKey = (ref: TraceRef) => `${ref.kind}:${ref.id}`;
