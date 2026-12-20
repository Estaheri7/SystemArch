import { createHash } from "node:crypto";
import { catalogSchema, definitionSchema } from "@systemarch/catalog";
import { starters } from "@systemarch/catalog/starters";
import { canonicalJson } from "@systemarch/domain";
import type Database from "better-sqlite3";

interface Row {
  id: string;
  version: string;
  hash: string;
  definition_json: string;
}

const hash = (bytes: string) => createHash("sha256").update(bytes, "utf8").digest("hex");

export function catalogRepository(db: Database.Database) {
  const insert = db.prepare<[string, string, string, string]>(`
    INSERT INTO catalog_definitions (id, version, hash, definition_json) VALUES (?, ?, ?, ?)
    ON CONFLICT (id, version) DO NOTHING
  `);
  const get = db.prepare<[string, string], Row>(
    "SELECT * FROM catalog_definitions WHERE id = ? AND version = ?",
  );
  const readAll = db.prepare<[], Row>(
    "SELECT * FROM catalog_definitions ORDER BY id, version LIMIT 1001",
  );

  db.transaction(() => {
    for (const starter of starters) {
      const definition = definitionSchema.parse(starter);
      const bytes = canonicalJson(definition);
      const digest = hash(bytes);
      insert.run(definition.id, definition.version, digest, bytes);
      const stored = get.get(definition.id, definition.version);
      if (stored?.hash !== digest || stored.definition_json !== bytes) {
        throw new Error("An immutable starter definition has conflicting content.");
      }
    }
  }).immediate();

  function verify(row: Row) {
    const definition = definitionSchema.parse(JSON.parse(row.definition_json));
    if (definition.id !== row.id || definition.version !== row.version ||
      hash(row.definition_json) !== row.hash || canonicalJson(definition) !== row.definition_json) {
      throw new Error("Stored definition failed integrity validation.");
    }
    return { definition, hash: row.hash };
  }

  return {
    resolve(ref: { definitionId: string; version: string }) {
      const row = get.get(ref.definitionId, ref.version);
      return row && verify(row);
    },
    list() {
      const rows = readAll.all();
      if (rows.length > 1000) throw new Error("The catalog exceeds its supported size.");
      return catalogSchema.parse(rows.map(verify));
    },
  };
}
