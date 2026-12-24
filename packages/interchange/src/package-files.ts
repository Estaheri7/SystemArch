import { createHash } from "node:crypto";
import { canonicalJson } from "@systemarch/domain";
import { z } from "zod";
import { InterchangeError } from "./errors.js";
import { checkPath } from "./zip-read.js";
import type { FileMap } from "./zip-write.js";

export const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
export const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const encoder = new TextEncoder();
export const jsonBytes = (value: unknown) => encoder.encode(`${canonicalJson(value)}\n`);

/** Same key order as canonical JSON, spread over lines so text diffs stay small. */
export const readableJsonBytes = (value: unknown) =>
  encoder.encode(`${JSON.stringify(JSON.parse(canonicalJson(value)), null, 2)}\n`);

export function parseJson(bytes: Uint8Array, path: string): unknown {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    canonicalJson(value);
    return value;
  } catch {
    throw new InterchangeError(`${path} is not valid UTF-8 JSON.`);
  }
}

export function parseWith<T>(schema: z.ZodType<T>, value: unknown, path: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const problems = result.error.issues.slice(0, 8).map((issue) => `${[path, ...issue.path.map(String)].join("/")}: ${issue.message}`);
  throw new InterchangeError(`Unsupported or invalid content. ${problems.join(" ")}`);
}

export const entriesSchema = z.array(z.strictObject({
  path: z.string().max(512), sha256: hashSchema, bytes: z.int().nonnegative(),
})).max(20_000);

export function listEntries(files: FileMap) {
  return [...files].sort(([a], [b]) => a < b ? -1 : 1).map(([path, bytes]) => ({ path, sha256: sha256(bytes), bytes: bytes.length }));
}

/** Every file must be listed once with a matching size and checksum. */
export function verifyEntries(files: FileMap, entries: z.infer<typeof entriesSchema>) {
  const listed = new Set<string>();
  for (const entry of entries) {
    checkPath(entry.path);
    const bytes = files.get(entry.path);
    if (listed.has(entry.path) || entry.path === "manifest.json") throw new InterchangeError(`The manifest repeats or misuses ${entry.path}.`);
    listed.add(entry.path);
    if (!bytes) throw new InterchangeError(`${entry.path} is listed but missing.`);
    if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) {
      throw new InterchangeError(`${entry.path} does not match its checksum. It was changed after export, or its line endings were converted.`);
    }
  }
  const unexpected = [...files.keys()].filter((path) => path !== "manifest.json" && !listed.has(path));
  if (unexpected.length) throw new InterchangeError(`Unexpected files: ${unexpected.slice(0, 10).join(", ")}.`);
}

export function readManifest(files: FileMap) {
  const bytes = files.get("manifest.json");
  if (!bytes) throw new InterchangeError("manifest.json is missing.");
  return parseJson(bytes, "manifest.json");
}

export function sniffImage(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | undefined {
  const text = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes[0] === 0x89 && text(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
}
