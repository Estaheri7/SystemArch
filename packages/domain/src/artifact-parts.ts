import type { Artifact, ArtifactInput, TraceRef } from "./artifact-schema.js";
import { isPlainObject } from "./diff.js";

/** Lists inside an artifact body whose items have their own ID. The list name decides the kind. */
export const artifactPartLists = {
  criteria: "criterion", operations: "operation", request: "schema-field", response: "schema-field", errors: "schema-field",
  messages: "message", payload: "schema-field", headers: "schema-field", channels: "channel",
  entities: "data-entity", attributes: "data-attribute", relations: "data-relation", mappings: "data-mapping",
  columns: "data-column", indexes: "data-index", foreignKeys: "data-fk", constraints: "data-constraint",
  steps: "flow-step", edges: "flow-edge",
  environments: "environment", zones: "deployment-zone", resources: "deployment-resource", capacity: "deployment-capacity",
  instances: "deployment-instance", routes: "deployment-route", options: "decision-option",
} as const satisfies Record<string, TraceRef["kind"]>;

export interface ArtifactPart {
  ref: TraceRef;
  /** The name of the list that holds this part, such as `request`. */
  list: string;
  /** The nearest part or artifact around this one. */
  parent: TraceRef;
  value: Record<string, unknown>;
}

export const partKindOf = (list: string): TraceRef["kind"] | undefined =>
  Object.hasOwn(artifactPartLists, list) ? artifactPartLists[list as keyof typeof artifactPartLists] : undefined;

/** Every part of an artifact that has its own ID, in document order, with its direct parent. */
export function artifactParts(artifact: Artifact | ArtifactInput): ArtifactPart[] {
  const parts: ArtifactPart[] = [];
  function visit(container: Record<string, unknown>, parent: TraceRef) {
    for (const [list, items] of Object.entries(container)) {
      const kind = partKindOf(list);
      if (!kind || !Array.isArray(items)) continue;
      for (const value of items as unknown[]) {
        if (!isPlainObject(value) || typeof value.id !== "string") continue;
        const ref = { kind, id: value.id } as TraceRef;
        parts.push({ ref, list, parent, value });
        visit(value, ref);
      }
    }
  }
  visit(artifact.body, { kind: "artifact", id: artifact.id });
  return parts;
}
