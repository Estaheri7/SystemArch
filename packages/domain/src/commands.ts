import { artifactPayloads, reduceArtifact, engineeringBlockers } from "./artifacts.js";
import { reduceScenario, scenarioPayloads } from "./scenario-schema.js";
import { reduceReview, reviewPayloads } from "./review-schema.js";
import { upgradePayload,reduceUpgrade } from "./upgrade.js";
import { groupPayloads, reduceGroup } from "./groups.js";
import { reduceRemoval, removalPayload } from "./cascade.js";
import { reduceView, viewPayloads } from "./views.js";
import { previewScopeDelete, reduceScope, scopePayloads } from "./scopes.js";
import type { EditResult } from "./edit-result.js";
import { linkPayloads, reduceLink } from "./links.js";
import { reduceStructural, structuralPayloads } from "./components.js";
import { z } from "zod";
import { entityIdSchema, nameSchema, scopeDescriptionSchema } from "./schema.js";
import type { ArchitectureDocument, EntityRef } from "./schema.js";

const envelope = { commandId: entityIdSchema, expectedWorkingVersion: z.int().nonnegative() };
const updateScopePayload = z.strictObject({
  id: entityIdSchema,
  name: nameSchema.optional(),
  description: scopeDescriptionSchema.nullable().optional(),
}).refine(({ name, description }) => name !== undefined || description !== undefined, {
  message: "Supply a name or description change.",
});

export const branchCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...envelope, kind: z.literal("scope.update"), payload: updateScopePayload }),
  z.strictObject({ ...envelope, kind: z.literal("view.open"), payload: viewPayloads["view.open"] }),
  z.strictObject({ ...envelope, kind: z.literal("view.create"), payload: viewPayloads["view.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("view.rename"), payload: viewPayloads["view.rename"] }),
  z.strictObject({ ...envelope, kind: z.literal("view.duplicate"), payload: viewPayloads["view.duplicate"] }),
  z.strictObject({ ...envelope, kind: z.literal("view.delete"), payload: viewPayloads["view.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("view.layout"), payload: viewPayloads["view.layout"] }),
  z.strictObject({ ...envelope, kind: z.literal("view.route"), payload: viewPayloads["view.route"] }),
  z.strictObject({ ...envelope, kind: z.literal("view.reveal"), payload: viewPayloads["view.reveal"] }),
  z.strictObject({ ...envelope, kind: z.literal("scope.createInterior"), payload: scopePayloads["scope.createInterior"] }),
  z.strictObject({ ...envelope, kind: z.literal("scope.delete"), payload: scopePayloads["scope.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("component.upgrade"), payload:upgradePayload }),
  z.strictObject({ ...envelope, kind: z.literal("component.create"), payload: structuralPayloads["component.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("component.update"), payload: structuralPayloads["component.update"] }),
  z.strictObject({ ...envelope, kind: z.literal("component.move"), payload: structuralPayloads["component.move"] }),
  z.strictObject({ ...envelope, kind: z.literal("component.delete"), payload: structuralPayloads["component.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("interface.create"), payload: linkPayloads["interface.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("interface.update"), payload: linkPayloads["interface.update"] }),
  z.strictObject({ ...envelope, kind: z.literal("interface.map"), payload: linkPayloads["interface.map"] }),
  z.strictObject({ ...envelope, kind: z.literal("interface.delete"), payload: linkPayloads["interface.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("relationship.create"), payload: linkPayloads["relationship.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("relationship.update"), payload: linkPayloads["relationship.update"] }),
  z.strictObject({ ...envelope, kind: z.literal("relationship.delete"), payload: linkPayloads["relationship.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("relationship-kind.create"), payload: linkPayloads["relationship-kind.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("group.create"), payload: groupPayloads["group.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("group.update"), payload: groupPayloads["group.update"] }),
  z.strictObject({ ...envelope, kind: z.literal("group.delete"), payload: groupPayloads["group.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("group.collapse"), payload: groupPayloads["group.collapse"] }),
  z.strictObject({ ...envelope, kind: z.literal("component.tags"), payload: groupPayloads["component.tags"] }),
  z.strictObject({ ...envelope, kind: z.literal("entity.remove"), payload: removalPayload }),
  z.strictObject({ ...envelope, kind: z.literal("engineering-view.create"), payload: artifactPayloads["engineering-view.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("engineering-view.rename"), payload: artifactPayloads["engineering-view.rename"] }),
  z.strictObject({ ...envelope, kind: z.literal("engineering-view.delete"), payload: artifactPayloads["engineering-view.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("engineering.layout"), payload: artifactPayloads["engineering.layout"] }),
  z.strictObject({ ...envelope, kind: z.literal("contract.bind"), payload: artifactPayloads["contract.bind"] }),
  z.strictObject({ ...envelope, kind: z.literal("artifact.create"), payload: artifactPayloads["artifact.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("artifact.update"), payload: artifactPayloads["artifact.update"] }),
  z.strictObject({ ...envelope, kind: z.literal("artifact.delete"), payload: artifactPayloads["artifact.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("trace.create"), payload: artifactPayloads["trace.create"] }),
  z.strictObject({ ...envelope, kind: z.literal("trace.update"), payload: artifactPayloads["trace.update"] }),
  z.strictObject({ ...envelope, kind: z.literal("trace.delete"), payload: artifactPayloads["trace.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("review.configure"), payload: reviewPayloads["review.configure"] }),
  z.strictObject({ ...envelope, kind: z.literal("review-rule.save"), payload: reviewPayloads["review-rule.save"] }),
  z.strictObject({ ...envelope, kind: z.literal("review-rule.delete"), payload: reviewPayloads["review-rule.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("scenario.save"), payload: scenarioPayloads["scenario.save"] }),
  z.strictObject({ ...envelope, kind: z.literal("scenario.delete"), payload: scenarioPayloads["scenario.delete"] }),
  z.strictObject({ ...envelope, kind: z.literal("undo"), payload: z.strictObject({}) }),
  z.strictObject({ ...envelope, kind: z.literal("redo"), payload: z.strictObject({}) }),
]);

export type BranchCommand = z.infer<typeof branchCommandSchema>;
export type EditCommand = Exclude<BranchCommand, { kind: "undo" | "redo" }>;
type EditReducers = {
  [Kind in "scope.update"]: (
    document: ArchitectureDocument, command: Extract<EditCommand, { kind: Kind }>,
  ) => EditResult;
};

const editReducers: EditReducers = {
  "scope.update": (document, { payload }) => {
    const scope = document.semantic.scopes[payload.id];
    if (!scope) return { ok: false, code: "scope_not_found", message: "The scope no longer exists." };

    const { description, ...base } = scope;
    const updatedDescription = payload.description === undefined ? description : payload.description;
    const updatedScope = {
      ...base,
      name: payload.name ?? scope.name,
      ...(updatedDescription == null ? {} : { description: updatedDescription }),
    };
    return {
      ok: true,
      document: {
        ...document,
        semantic: {
          ...document.semantic,
          scopes: { ...document.semantic.scopes, [scope.id]: updatedScope },
        },
      },
      summary: "Update scope",
    };
  },
};

export function reduceEdit(document: ArchitectureDocument, command: EditCommand,
  resolve: Parameters<typeof reduceStructural>[2], newId: () => string, now:number,
): EditResult {
  switch (command.kind) {
    case "entity.remove":
      return command.payload.previewVersion === command.expectedWorkingVersion ? reduceRemoval(document, command.payload, now)
        : { ok: false, code: "removal_preview_changed", message: "The branch changed after this preview. Preview the deletion again." };
    case "engineering-view.create":
    case "engineering-view.rename":
    case "engineering-view.delete":
    case "engineering.layout":
    case "contract.bind":
    case "artifact.create":
    case "artifact.update":
    case "artifact.delete":
    case "trace.create":
    case "trace.update":
    case "trace.delete":
      return reduceArtifact(document,command,now);
    case "review.configure":
    case "review-rule.save":
    case "review-rule.delete": return reduceReview(document, command);
    case "scenario.save":
    case "scenario.delete": return reduceScenario(document, command);
    case "component.upgrade": return command.payload.previewVersion===command.expectedWorkingVersion?reduceUpgrade(document,command.payload,resolve,newId,now):{ok:false,code:"upgrade_preview_changed",message:"Preview the current branch again."};
    case "group.create":
    case "group.update":
    case "group.delete":
    case "group.collapse":
    case "component.tags": return reduceGroup(document,command);
    case "scope.update": return editReducers[command.kind](document, command);
    case "view.open":
    case "view.create":
    case "view.rename":
    case "view.duplicate":
    case "view.delete":
    case "view.layout":
    case "view.route":
    case "view.reveal":
      return reduceView(document, command);
    case "scope.createInterior":
    case "scope.delete":
      return reduceScope(document, command);
    case "interface.create":
    case "interface.update":
    case "interface.map":
    case "interface.delete":
    case "relationship.create":
    case "relationship.update":
    case "relationship.delete":
    case "relationship-kind.create":
      return reduceLink(document, command);
    default: return reduceStructural(document, command, resolve, newId);
  }
}

export type DeleteDependency =
  | { kind: "root_scope" }
  | { kind: "containing_scope" | "scope_owner" | "scope_reference"; ref: EntityRef }
  | { kind: "scope_view"; id: string }
  | { kind: "engineering_reference"; description:string };

export function previewDelete(document: ArchitectureDocument, target: EntityRef) {
  const { rootScopeId, scopes, components } = document.semantic;
  const dependencies: DeleteDependency[] = [];
  if (target.kind === "scope") {
    const plan = previewScopeDelete(document, target.id);
    if (!plan) return { exists: false, dependencies };
    if (target.id === rootScopeId) dependencies.push({ kind: "root_scope" });
    for (const component of plan.components) {
      dependencies.push({ kind: "containing_scope", ref: { kind: "component", id: component.id } });
    }
    for (const component of plan.references) {
      dependencies.push({ kind: "scope_reference", ref: { kind: "component", id: component.id } });
    }
    for (const view of plan.views) dependencies.push({ kind: "scope_view", id: view.id });
  } else {
    if (!Object.hasOwn(components, target.id)) return { exists: false, dependencies };
    for (const scope of Object.values(scopes)) {
      if (scope.ownerComponentId === target.id) {
        dependencies.push({ kind: "scope_owner", ref: { kind: "scope", id: scope.id } });
      }
    }
  }
  const affected=target.kind==="component"?[...Object.values(document.semantic.interfaces??{}).filter(p=>p.ownerComponentId===target.id).map(p=>({kind:"interface" as const,id:p.id})),...Object.values(document.semantic.relationships??{}).filter(e=>e.source.componentId===target.id||e.target.componentId===target.id).map(e=>({kind:"relationship" as const,id:e.id}))]:Object.values(document.semantic.groups??{}).filter(g=>g.scopeId===target.id).map(g=>({kind:"group" as const,id:g.id}));
  dependencies.push(...engineeringBlockers(document,[target,...affected]).map(description=>({kind:"engineering_reference" as const,description})));
  return { exists: true, dependencies };
}
