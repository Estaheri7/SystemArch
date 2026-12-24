import { traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, TraceRef } from "@systemarch/domain";
import type { Report } from "../external/report.js";
import { relationshipName } from "./diagrams.js";

type Of<Kind extends Artifact["kind"]> = Extract<Artifact, { kind: Kind }>;
/** Stable names made from entity IDs. */
const key = (prefix: string, id: string) => `${prefix}_${id.replaceAll("-", "")}`;
const text = (value: string) => value.replace(/[\r\n]+/g, " ").replace(/[^\p{L}\p{N}\p{M} .,:/()_+\-?=]/gu, (character) => `#${character.codePointAt(0)};`).trim() || " ";
const lines = (parts: string[]) => `${parts.join("\n")}\n`;

export function scopeMermaid(document: ArchitectureDocument, scopeId: string, report: Report): string {
  const { semantic } = document, output = ["flowchart LR"], grouped = new Set<string>();
  const byId = <T extends { id: string }>(items: T[]) => items.sort((a, b) => a.id < b.id ? -1 : 1);
  const components = byId(Object.values(semantic.components).filter((component) => component.scopeId === scopeId)), ids = new Set(components.map(({ id }) => id));
  const node = (id: string) => `${key("c", id)}["${text(semantic.components[id]!.name)}"]`;
  for (const group of byId(Object.values(semantic.groups ?? {}).filter((entry) => entry.scopeId === scopeId))) {
    const members = group.memberIds.filter((id) => ids.has(id) && !grouped.has(id));
    if (members.length < group.memberIds.length) report.warn(group.name, "Overlapping groups", "Mermaid draws a component in one group only.");
    if (!members.length) continue;
    output.push(`  subgraph ${key("g", group.id)}["${text(group.name)}"]`, ...members.map((id) => { grouped.add(id); return `    ${node(id)}`; }), "  end");
  }
  output.push(...components.filter(({ id }) => !grouped.has(id)).map(({ id }) => `  ${node(id)}`));
  for (const edge of byId(Object.values(semantic.relationships ?? {}))) if (ids.has(edge.source.componentId) && ids.has(edge.target.componentId)) {
    const asynchronous = edge.kind === "publishes" || edge.kind === "consumes";
    output.push(`  ${key("c", edge.source.componentId)} ${asynchronous ? "-.->" : "-->"}|"${text(edge.label || relationshipName(document, edge))}"| ${key("c", edge.target.componentId)}`);
  }
  report.info(semantic.scopes[scopeId]?.name ?? "Scope", "Layout and ports", "Mermaid arranges the diagram itself and has no ports.", "Not included.");
  return lines(output);
}

export function flowMermaid(document: ArchitectureDocument, artifact: Of<"flow">): string {
  const shapes: Partial<Record<string, [string, string]>> = { start: ["([", "])"], end: ["([", "])"], decision: ["{", "}"], fork: ["[[", "]]"], join: ["[[", "]]"], loop: ["{{", "}}"] };
  return lines(["flowchart TD",
    ...artifact.body.steps.map((step) => {
      const [open, close] = shapes[step.kind] ?? ["[", "]"], target = step.target ? `<br/>${text(traceRefLabel(document, step.target))}` : "";
      return `  ${key("s", step.id)}${open}"${text(step.name)}${target}"${close}`;
    }),
    ...artifact.body.edges.map((edge) => {
      const label = [edge.kind === "next" ? "" : edge.kind, edge.choice, edge.label].filter(Boolean).join(" ");
      return `  ${key("s", edge.fromId)} -->${label ? `|"${text(label)}"|` : ""} ${key("s", edge.toId)}`;
    }),
  ]);
}

/** One path through the flow as messages between components. */
export function sequenceMermaid(document: ArchitectureDocument, artifact: Of<"flow">, report: Report): string {
  const { steps, edges } = artifact.body, { semantic } = document, participants = new Map<string, string>(), body: string[] = [];
  const participant = (componentId: string) => {
    const name = key("p", componentId);
    if (!participants.has(name)) participants.set(name, `  participant ${name} as ${text(semantic.components[componentId]?.name ?? "Unknown")}`);
    return name;
  };
  const componentOf = (target: TraceRef): string | undefined => {
    if (target.kind === "component") return target.id;
    if (target.kind === "interface") return semantic.interfaces?.[target.id]?.ownerComponentId;
    if (target.kind !== "operation") return;
    const contract = Object.values(semantic.artifacts ?? {}).find((entry) => entry.kind === "contract" && entry.body.operations.some(({ id }) => id === target.id));
    return contract?.ownerRef?.kind === "component" ? contract.ownerRef.id : undefined;
  };
  let step = steps.find(({ kind }) => kind === "start") ?? steps[0], current: string | undefined;
  const seen = new Set<string>();
  while (step && !seen.has(step.id)) {
    seen.add(step.id);
    const relationship = step.target?.kind === "relationship" ? semantic.relationships?.[step.target.id] : undefined;
    const target = relationship?.target.componentId ?? (step.target && componentOf(step.target));
    if (target) {
      const from = relationship ? participant(relationship.source.componentId) : current ?? "caller";
      if (from === "caller" && !participants.has("caller")) participants.set("caller", "  actor caller as Caller");
      const to = participant(target);
      body.push(`  ${from}${relationship?.kind === "publishes" ? "-)" : "->>"}${to}: ${text(step.name)}`);
      current = to;
    } else if (!["start", "end", "fork", "join"].includes(step.kind)) {
      if (current) body.push(`  Note over ${current}: ${text(step.name)}`);
      else report.warn(artifact.title, `Step ${step.name}`, "It comes before the first component.");
    }
    const { id } = step, out = edges.filter((edge) => edge.fromId === id), normal = out.filter(({ kind }) => !["timeout", "failure", "recovery"].includes(kind));
    if (out.length > 1) report.warn(artifact.title, `Branches after ${step.name}`, "A sequence diagram shows one path.", "The first normal path is followed.");
    step = steps.find((entry) => entry.id === normal[0]?.toId);
  }
  const missed = steps.length - seen.size;
  if (missed) report.warn(artifact.title, "Other paths", `${missed} steps are not on the shown path.`, "See the flowchart.");
  if (!participants.size) return "";
  return lines(["sequenceDiagram", ...participants.values(), ...body]);
}

export function erMermaid(artifact: Of<"data-model">, report: Report): string {
  const { entities, relations } = artifact.body, word = (value: string, fallback: string) => {
    const clean = value.replace(/[^A-Za-z0-9_()[\]-]+/g, "_").replace(/^[^A-Za-z]+/, "");
    if (clean !== value) report.info(artifact.title, `Name ${value}`, "Mermaid allows fewer characters in attributes and types.", `Written as ${clean || fallback}.`);
    return clean || fallback;
  };
  const left = { "0-1": "|o", "1-1": "||", "0-many": "}o", "1-many": "}|" }, right = { "0-1": "o|", "1-1": "||", "0-many": "o{", "1-many": "|{" };
  if (artifact.body.mappings.length) report.info(artifact.title, "Physical mappings", "The diagram shows logical entities only.", "Export DBML or SQL for tables.");
  return lines(["erDiagram",
    ...entities.flatMap((entity) => [`  ${key("e", entity.id)}["${text(entity.name)}"] {`,
      ...entity.attributes.map((attribute) => `    ${word(attribute.type, "text")} ${word(attribute.name, "attribute")}${entity.primaryKeyIds.includes(attribute.id) ? " PK" : ""}`), "  }"]),
    ...relations.map((relation) => `  ${key("e", relation.fromId)} ${left[`${relation.from.min}-${relation.from.max}`]}--${right[`${relation.to.min}-${relation.to.max}`]} ${key("e", relation.toId)} : "${text(relation.name)}"`),
  ]);
}
