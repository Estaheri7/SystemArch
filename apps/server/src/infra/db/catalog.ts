import { createHash } from "node:crypto";
import { catalogSchema, definitionSchema } from "@systemarch/catalog";
import { starters,expandedCatalog } from "@systemarch/catalog/starters";
import { canonicalJson,validateCompositeDefinition,entityIdSchema } from "@systemarch/domain";
import type { DefinitionPin } from "@systemarch/domain";
import { ProjectProblem } from "./project-problem.js";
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
    for (const starter of [...starters,...expandedCatalog]) {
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

  const save = db.transaction((input: unknown)=>{
    const parsed=definitionSchema.safeParse(input);
    if(!parsed.success)throw new ProjectProblem(422,"invalid_definition",parsed.error.issues[0]?.message??"Invalid definition.");
    const definition=parsed.data;
    if(!definition.id.startsWith("systemarch.custom/")||!entityIdSchema.safeParse(definition.id.slice("systemarch.custom/".length)).success||definition.provenance.source!=="custom")
      throw new ProjectProblem(422,"invalid_definition","Use a custom UUID and custom provenance.");
    if(definition.composite){
      try{validateCompositeDefinition(definition,ref=>{const row=get.get(ref.definitionId,ref.version);return row?verify(row):undefined;});}
      catch(e){throw new ProjectProblem(422,"invalid_composite",e instanceof Error?e.message:"Invalid template.");}
    }
    const bytes=canonicalJson(definition),digest=hash(bytes),existing=get.get(definition.id,definition.version);
    if(existing){
      if(existing.hash!==digest||existing.definition_json!==bytes)throw new ProjectProblem(409,"definition_conflict","This immutable version already has different content.");
      return verify(existing);
    }
    const parent=definition.provenance.derivedFrom;
    const versions=readAll.all().filter(row=>row.id===definition.id);
    if(parent){
      const source=get.get(parent.definitionId,parent.version);
      if(!source)throw new ProjectProblem(422,"definition_source_missing","The source version is unavailable.");
      verify(source);
      if(versions.length?parent.definitionId!==definition.id:definition.version!=="1.0.0")
        throw new ProjectProblem(422,"invalid_version","Fork into a new ID at 1.0.0 or version an existing custom ID.");
    }else if(versions.length||definition.version!=="1.0.0")throw new ProjectProblem(422,"invalid_version","New or versioned definitions require correct provenance.");
    if(readAll.all().length>=1000)throw new ProjectProblem(422,"catalog_limit","The catalog is full.");
    insert.run(definition.id,definition.version,digest,bytes);
    return {definition,hash:digest};
  }).immediate;
  /** Add verified definitions from a pack or backup. Existing versions must match exactly. */
  function install(pins: readonly DefinitionPin[]) {
    let added = 0;
    for (const { definition, hash: expected } of pins) {
      const bytes = canonicalJson(definitionSchema.parse(definition));
      const existing = get.get(definition.id, definition.version);
      if (hash(bytes) !== expected || (existing && existing.hash !== expected)) {
        throw new ProjectProblem(409, "definition_conflict", `${definition.id}@${definition.version} has different content.`);
      }
      if (existing) continue;
      if (readAll.all().length >= 1000) throw new ProjectProblem(422, "catalog_limit", "The catalog is full.");
      insert.run(definition.id, definition.version, expected, bytes);
      added += 1;
    }
    return added;
  }
  return {
    save,
    install,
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
