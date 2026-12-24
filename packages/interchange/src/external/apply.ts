import { completeViewLayout, contractBindingIssue, validateDocument } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, DefinitionPin } from "@systemarch/domain";
import { InterchangeError } from "../errors.js";
import { importAsyncApi } from "./asyncapi.js";
import { importCalm } from "./calm.js";
import type { Candidate, Diagnostic, ImportFormat, ImportOptions, Mapping } from "./core.js";
import { importDbml } from "./dbml.js";
import { importOpenApi } from "./openapi.js";

export interface ImportContext { newId: () => string; now: number; resolve: (definitionId: string) => DefinitionPin | undefined }
export interface ImportOutcome { title: string; format: string; mapping: Mapping[]; diagnostics: Diagnostic[]; document: ArchitectureDocument }

function read(document: ArchitectureDocument, format: ImportFormat, text: string, options: ImportOptions, context: ImportContext): Candidate {
  switch (format) {
    case "openapi": return importOpenApi(text, context.newId);
    case "asyncapi": return importAsyncApi(text, context.newId, options.owner);
    case "dbml": return importDbml(text, context.newId);
    case "calm":
      if (options.owner.kind !== "scope") throw new InterchangeError("Choose the scope that will hold the imported components.", "invalid_mapping");
      return importCalm(text, { newId: context.newId, options, document, resolve: (id) => context.resolve(id)?.definition });
  }
}

/** Read a file and add its supported content to a copy of the document. The input document is never changed. */
export function importExternal(document: ArchitectureDocument, format: ImportFormat, text: string, options: ImportOptions, context: ImportContext): ImportOutcome {
  const { owner, bindTo } = options, { semantic } = document;
  if (!(owner.kind === "scope" ? semantic.scopes : semantic.components)[owner.id]) throw new InterchangeError("Choose an owner that exists in this branch.", "invalid_mapping");
  const candidate = read(document, format, text, options, context), { report, structure } = candidate;

  const artifacts: Record<string, Artifact> = { ...semantic.artifacts };
  for (const artifact of candidate.artifacts) artifacts[artifact.id] = { ownerRef: owner, ...artifact, createdAt: context.now, updatedAt: context.now };
  let next: ArchitectureDocument = { ...document, semantic: { ...semantic, artifacts } };

  if (structure) {
    const definitions = [...semantic.definitions ?? []];
    for (const { definitionRef } of structure.components) {
      if (definitions.some(({ definition }) => definition.id === definitionRef.definitionId && definition.version === definitionRef.version)) continue;
      const pin = context.resolve(definitionRef.definitionId);
      if (!pin) throw new InterchangeError(`The definition ${definitionRef.definitionId} is not available.`, "definition_not_found");
      definitions.push(pin);
    }
    const merge = <T extends { id: string }>(current: Readonly<Record<string, T>> | undefined, added: T[]) => ({ ...current, ...Object.fromEntries(added.map((item) => [item.id, item])) });
    next = { ...next, semantic: {
      ...next.semantic, definitions, components: merge(semantic.components, structure.components), interfaces: merge(semantic.interfaces, structure.ports),
      relationships: merge(semantic.relationships, structure.relationships), groups: merge(semantic.groups, structure.groups),
    } };
    const views = Object.fromEntries(Object.entries(document.presentation.views ?? {}).map(([id, view]) => [id, view.scopeId === owner.id ? completeViewLayout(next, view) : view]));
    next = { ...next, presentation: { ...document.presentation, views } };
  }
  if (bindTo) {
    const contract = candidate.artifacts.find(({ kind }) => kind === "contract" || kind === "event-contract");
    if (!contract) throw new InterchangeError("Only contracts can be linked to a port or relationship.", "invalid_mapping");
    const collection = bindTo.kind === "interface" ? "interfaces" : "relationships", target = semantic[collection]?.[bindTo.id];
    if (!target) throw new InterchangeError("The chosen port or relationship no longer exists.", "invalid_mapping");
    const issue = contractBindingIssue(next, bindTo, contract.id);
    if (issue) throw new InterchangeError(issue, "invalid_mapping");
    if (target.contractId) report.info("Link", "Existing contract link", "The port or relationship already uses a contract.", "The imported contract replaces that link.");
    next = { ...next, semantic: { ...next.semantic, [collection]: { ...semantic[collection], [bindTo.id]: { ...target, contractId: contract.id } } } };
  }
  const result = validateDocument(next);
  if (!result.ok) throw new InterchangeError(`The imported content is not valid. ${result.issues.slice(0, 5).map((issue) => `${issue.path.map(String).join("/")}: ${issue.message}`).join(" ")}`);
  return { title: candidate.title, format: candidate.format, mapping: report.mapping, diagnostics: report.diagnostics, document: result.document };
}
