import { architectureScope, definitionKey, scopePath } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, Component, Definition, PropertyValue, Relationship, TraceRef } from "@systemarch/domain";
import { ArchitectureGraph } from "./graph.js";

export type ArtifactOf<Kind extends Artifact["kind"]> = Extract<Artifact, { kind: Kind }>;
export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const byId = <T extends { id: string }>(items: Readonly<Record<string, T>> | undefined) => Object.values(items ?? {}).sort((a, b) => compareText(a.id, b.id));

/** Read-only lookups shared by every rule in one review. */
export class ReviewContext {
  readonly graph: ArchitectureGraph;
  readonly components: Component[];
  readonly relationships: Relationship[];
  readonly artifacts: Artifact[];
  private readonly definitions: Map<string, Definition>;

  constructor(readonly document: ArchitectureDocument) {
    this.graph = new ArchitectureGraph(document);
    this.components = byId(document.semantic.components);
    this.relationships = byId(document.semantic.relationships);
    this.artifacts = byId(document.semantic.artifacts);
    this.definitions = new Map((document.semantic.definitions ?? []).map(({ definition }) => [definitionKey(definition.id, definition.version), definition]));
  }

  name = (ref: TraceRef) => `“${this.graph.label(ref)}”`;
  definition = ({ definitionRef: { definitionId, version } }: Component) => this.definitions.get(definitionKey(definitionId, version));
  component = (id: string) => this.document.semantic.components[id];
  port = (id: string | undefined) => id === undefined ? undefined : this.document.semantic.interfaces?.[id];
  artifactsOf<Kind extends Artifact["kind"]>(kind: Kind) {
    return this.artifacts.filter((artifact): artifact is ArtifactOf<Kind> => artifact.kind === kind);
  }

  /** The first authored value among several property names. */
  value(component: Component, matches: (key: string) => boolean): PropertyValue | undefined {
    const key = Object.keys(component.values ?? {}).sort(compareText).find(matches);
    return key === undefined ? undefined : component.values?.[key];
  }

  contracts({ contractId, target }: Relationship) {
    const ids = [contractId, this.port(target.interfaceId)?.contractId];
    return ids.flatMap((id) => {
      const artifact = id && this.document.semantic.artifacts?.[id];
      return artifact ? [artifact] : [];
    });
  }

  authentication(component: Component) {
    return this.value(component, (key) => key === "auth-mode" || key === "authentication");
  }

  /** The `zone:<name>` tag on a component or on the nearest composite around it. */
  zone(component: Component): string | undefined {
    const own = (entry: Component | undefined) => entry?.tags?.find((tag) => tag.startsWith("zone:"))?.slice("zone:".length).trim() || undefined;
    const owners = scopePath(this.document, component.scopeId).reverse().map(({ ownerComponentId }) => ownerComponentId ? this.component(ownerComponentId) : undefined);
    return [component, ...owners].map(own).find((zone) => zone !== undefined);
  }

  scopeOf = (ref: TraceRef) => architectureScope(this.document, ref);
}
