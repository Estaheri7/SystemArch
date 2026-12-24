import { artifactReferences, traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, SchemaField } from "@systemarch/domain";
import type { Diagnostic } from "../external/report.js";
import { Report } from "../external/report.js";
import { definitionOf, graphScene, relationshipName, viewScene } from "./diagrams.js";
import type { DiagramStyle, Visuals } from "./diagrams.js";
import { erMermaid, flowMermaid, scopeMermaid, sequenceMermaid } from "./mermaid.js";
import { sceneSvg, textWidth, themes } from "./scene.js";
import type { Scene, Shape } from "./scene.js";

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "text"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "mermaid"; text: string }
  | { kind: "authored"; markdown: string }
  | { kind: "diagram"; path: string; scene: Scene }
  | { kind: "image"; path: string; hash: string; alt: string };
export interface ArchitectureReport { title: string; blocks: Block[]; diagnostics: Diagnostic[] }

const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const slug = (name: string) => name.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 60) || "item";
const order: Artifact["kind"][] = ["documentation", "requirement", "decision", "contract", "event-contract", "data-model", "flow", "deployment", "verification"];
const headings: Record<Artifact["kind"], string> = {
  documentation: "Documentation", requirement: "Requirements", decision: "Decisions", contract: "Interface contracts", "event-contract": "Event contracts",
  "data-model": "Data models", flow: "Flows", deployment: "Deployment", verification: "Verifications",
};
const fields = (list: SchemaField[]) => list.map((field) => `${field.name}: ${field.type}${field.required ? "" : " (optional)"}`).join("; ") || "–";

/** Everything a reader needs from one branch state, in a fixed order. The same state always gives the same report. */
export function buildReport(document: ArchitectureDocument, project: { name: string; description: string }, style: DiagramStyle, visuals?: Visuals): ArchitectureReport {
  const { semantic } = document, report = new Report(), blocks: Block[] = [];
  const heading = (level: number, text: string) => { blocks.push({ kind: "heading", level, text }); };
  const paragraph = (text: string | undefined) => { if (text?.trim()) blocks.push({ kind: "text", text }); };
  const table = (head: string[], rows: string[][]) => { if (rows.length) blocks.push({ kind: "table", head, rows }); };
  const named = <T extends { id: string }>(items: T[], name: (item: T) => string) => items.sort((a, b) => name(a).localeCompare(name(b), "en") || (a.id < b.id ? -1 : 1));
  const diagram = (name: string, id: string, draw: () => Scene) => { blocks.push({ kind: "diagram", path: `diagrams/${slug(name)}-${id.split("|").map((part) => part.slice(0, 8)).join("-")}.svg`, scene: draw() }); };
  const label = (id: string) => semantic.components[id]?.name ?? "Unknown";

  heading(1, project.name);
  paragraph(project.description);
  heading(2, "Architecture");
  for (const scope of [semantic.scopes[semantic.rootScopeId]!, ...named(Object.values(semantic.scopes).filter(({ id }) => id !== semantic.rootScopeId), ({ name }) => name)]) {
    heading(3, scope.name);
    paragraph(`ID: ${scope.id}`);
    if (scope.ownerComponentId) paragraph(`Inside ${label(scope.ownerComponentId)}`);
    paragraph(scope.description);
    const components = named(Object.values(semantic.components).filter((component) => component.scopeId === scope.id), ({ name }) => name);
    if (!components.length) { paragraph("This scope has no components."); continue; }
    for (const view of named(Object.values(document.presentation.views ?? {}).filter((entry) => entry.scopeId === scope.id), ({ name }) => name)) {
      diagram(view.name, view.id, () => viewScene(document, view, style, report, { projectName: project.name, ...(visuals && { visuals }) }));
    }
    blocks.push({ kind: "mermaid", text: scopeMermaid(document, scope.id, report) });
    table(["Component", "Type", "Tags", "ID"], components.map((component) => [component.name, definitionOf(document, component)?.name ?? component.definitionRef.definitionId, (component.tags ?? []).join(", "), component.id]));
    for (const component of components) if (component.description) paragraph(`${component.name}: ${component.description}`);
    const ids = new Set(components.map(({ id }) => id));
    table(["From", "To", "Kind", "Label", "Properties", "ID"], Object.values(semantic.relationships ?? {}).filter((edge) => ids.has(edge.source.componentId)).sort((a, b) => a.id < b.id ? -1 : 1)
      .map((edge) => [label(edge.source.componentId), label(edge.target.componentId), relationshipName(document, edge), edge.label, Object.entries(edge.properties ?? {}).map(([name, value]) => `${name}: ${value}`).join("; "), edge.id]));
  }

  /** Named layouts follow the main diagram of the same artifact. */
  const layouts = (artifact: Extract<Artifact, { kind: "data-model" | "flow" | "deployment" }>, environment?: { id: string; name: string }) => {
    for (const view of named(Object.values(document.presentation.engineeringViews ?? {}).filter(({ artifactId }) => artifactId === artifact.id), ({ name }) => name)) {
      diagram([artifact.title, environment?.name, view.name].filter(Boolean).join(" "), `${view.id}${environment ? `|${environment.id}` : ""}`, () => graphScene(document, artifact, style, project.name, environment?.id, view.id));
    }
  };
  const details = (artifact: Artifact) => {
    const say = (name: string, text: string | undefined) => { if (text?.trim()) paragraph(`${name}: ${text}`); };
    switch (artifact.kind) {
      case "documentation":
        if (artifact.body.markdown.trim()) blocks.push({ kind: "authored", markdown: artifact.body.markdown });
        for (const image of artifact.body.attachments ?? []) blocks.push({ kind: "image", hash: image.hash, alt: image.alt, path: `images/${image.hash}.${extension[image.mime]}` });
        break;
      case "requirement":
        say("Category", artifact.body.customCategory ?? artifact.body.category); say("Priority", artifact.body.priority); say("Rationale", artifact.body.rationale); say("Source", artifact.body.source);
        blocks.push({ kind: "list", items: artifact.body.criteria.map((criterion) => [criterion.statement, criterion.metric, criterion.comparison, criterion.threshold && `${criterion.threshold.value} ${criterion.threshold.unit}`].filter(Boolean).join(" · ")) });
        break;
      case "decision":
        say("Decision status", artifact.body.decisionStatus); say("Context", artifact.body.context); say("Decision", artifact.body.decision); say("Reason", artifact.body.reason); say("Consequences", artifact.body.consequences);
        table(["Option", "Description"], artifact.body.options.map((option) => [option.name, option.description]));
        break;
      case "contract":
        say("Protocol", artifact.body.protocol); say("Version", artifact.body.version); say("Authentication", artifact.body.auth);
        table(["Operation", "Method", "Path", "Request", "Response", "Errors"], artifact.body.operations.map((operation) => [operation.name, operation.method, operation.path, fields(operation.request), fields(operation.response), fields(operation.errors)]));
        break;
      case "event-contract":
        say("Version", artifact.body.version);
        table(["Message", "Description", "Payload"], artifact.body.messages.map((message) => [message.name, message.description, fields(message.payload)]));
        table(["Channel", "Messages", "Publishers", "Subscribers", "Delivery"], artifact.body.channels.map((channel) => [channel.name, channel.messageIds.map((id) => artifact.body.messages.find((message) => message.id === id)?.name).join(", "),
          channel.publishers.map((ref) => traceRefLabel(document, ref)).join(", "), channel.subscribers.map((ref) => traceRefLabel(document, ref)).join(", "), channel.delivery ?? "Not stated"]));
        break;
      case "data-model":
        if (artifact.body.entities.length) { diagram(artifact.title, artifact.id, () => graphScene(document, artifact, style, project.name)); layouts(artifact); blocks.push({ kind: "mermaid", text: erMermaid(artifact, report) }); }
        for (const entity of artifact.body.entities) table([`Attribute of ${entity.name}`, "Type", "Nullable", "Classification", "Description"], entity.attributes.map((attribute) => [attribute.name, attribute.type, attribute.nullable ? "Yes" : "No", attribute.classification, attribute.description]));
        table(["Mapping", "Shape", "Columns"], artifact.body.mappings.map((mapping) => [mapping.name, mapping.shape, mapping.columns.map((column) => `${column.name} ${column.type}${column.nullable ? "" : " required"}${column.default ? ` default ${column.default.kind === "null" ? "null" : column.default.value}` : ""}`).join(", ")]));
        for (const mapping of artifact.body.mappings) {
          const names = (ids: string[], owner = mapping) => ids.map((id) => owner.columns.find((column) => column.id === id)?.name).join(", ");
          table([`Rule of ${mapping.name}`, "Type", "Fields", "Detail"], [
            ...mapping.indexes.map((index) => [index.name, index.unique ? "Unique" : "Index", names(index.columnIds), ""]),
            ...mapping.foreignKeys.map((key) => {
              const target = artifact.body.mappings.find(({ id }) => id === key.targetMappingId);
              return [key.name, "Foreign key", names(key.columnIds), [`${target?.name} (${target ? names(key.targetColumnIds, target) : ""})`, key.onDelete && `on delete ${key.onDelete}`, key.onUpdate && `on update ${key.onUpdate}`].filter(Boolean).join(" · ")];
            }),
            ...(mapping.constraints ?? []).map((constraint) => [constraint.name, constraint.kind === "check" ? "Check" : "Other rule", names(constraint.columnIds), constraint.expression]),
          ]);
        }
        break;
      case "flow": {
        if (!artifact.body.steps.length) break;
        diagram(artifact.title, artifact.id, () => graphScene(document, artifact, style, project.name));
        layouts(artifact);
        blocks.push({ kind: "mermaid", text: flowMermaid(document, artifact) });
        const sequence = sequenceMermaid(document, artifact, report);
        if (sequence) blocks.push({ kind: "mermaid", text: sequence });
        break;
      }
      case "deployment":
        for (const environment of artifact.body.environments) {
          heading(4, environment.name);
          paragraph(environment.description);
          if (environment.resources.length + environment.instances.length) diagram(`${artifact.title} ${environment.name}`, environment.id, () => graphScene(document, artifact, style, project.name, environment.id));
          if (environment.resources.length + environment.instances.length) layouts(artifact, environment);
          table(["Instance", "Component", "Resource", "Replicas"], environment.instances.map((instance) => [instance.name, label(instance.componentId), environment.resources.find(({ id }) => id === instance.resourceId)?.name ?? "", String(instance.replicas)]));
        }
        break;
      case "verification":
        say("Mode", artifact.body.mode); say("Readiness", artifact.body.readiness); say("Expected evidence", artifact.body.expectedEvidence);
        say("Check", [artifact.body.metric, artifact.body.comparison, artifact.body.threshold && `${artifact.body.threshold.value} ${artifact.body.threshold.unit}`].filter(Boolean).join(" "));
        paragraph("This report does not include verification results.");
    }
  };
  for (const kind of order) {
    const artifacts = named(Object.values(semantic.artifacts ?? {}).filter((artifact) => artifact.kind === kind), ({ title }) => title);
    if (!artifacts.length) continue;
    heading(2, headings[kind]);
    for (const artifact of artifacts) {
      heading(3, artifact.title);
      paragraph(`ID: ${artifact.id} · Status: ${artifact.status}${artifact.ownerRef ? ` · Owner: ${traceRefLabel(document, artifact.ownerRef)}` : ""}`);
      paragraph(artifact.description);
      details(artifact);
      const references = [...new Set(artifactReferences(artifact).map((ref) => `${ref.kind}: ${traceRefLabel(document, ref)}`))];
      if (references.length) { paragraph("References"); blocks.push({ kind: "list", items: references }); }
    }
  }
  const traces = Object.values(semantic.traceLinks ?? {}).sort((a, b) => a.id < b.id ? -1 : 1);
  if (traces.length) { heading(2, "Traces"); table(["From", "Kind", "To", "Note"], traces.map((trace) => [traceRefLabel(document, trace.from), trace.customKind ?? trace.kind, traceRefLabel(document, trace.to), trace.note])); }
  report.warn("Project", "Not in this report", "Property values, review rules, simulation scenarios, runs, history and other branches are left out.", "Use the project file or a full backup to keep them.");
  return { title: project.name, blocks, diagnostics: report.diagnostics };
}

const escaped = (text: string) => text.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}[\]<>#|!~]/g, "\\$&");
/** Authored Markdown stays as written, except that raw HTML becomes visible text. */
function withoutHtml(markdown: string) {
  let fenced = false;
  return markdown.split("\n").map((line) => {
    if (/^\s{0,3}(?:```|~~~)/.test(line)) { fenced = !fenced; return line; }
    return fenced ? line : line.replace(/<(?=[A-Za-z/!?])/g, "&lt;");
  }).join("\n") + (fenced ? "\n```" : "");
}

/** report.md with its diagrams and images. `images` holds the bytes of attachments by hash. */
export function reportFiles(report: ArchitectureReport, images: ReadonlyMap<string, Uint8Array>): Map<string, Uint8Array> {
  const encoder = new TextEncoder(), files = new Map<string, Uint8Array>();
  const parts = report.blocks.flatMap((block) => {
    switch (block.kind) {
      case "heading": return [`${"#".repeat(block.level)} ${escaped(block.text)}`];
      case "text": return [escaped(block.text)];
      case "list": return block.items.length ? [block.items.map((item) => `- ${escaped(item)}`).join("\n")] : [];
      case "table": return [[block.head, block.head.map(() => "---"), ...block.rows].map((row, index) => `| ${row.map((cell) => index === 1 ? cell : escaped(cell)).join(" | ")} |`).join("\n")];
      case "mermaid": return [`\`\`\`mermaid\n${block.text}\`\`\``];
      case "authored": return [withoutHtml(block.markdown)];
      case "diagram":
        files.set(block.path, encoder.encode(sceneSvg(block.scene)));
        return [`![${escaped(block.scene.title)}](${block.path})`];
      case "image": {
        const bytes = images.get(block.hash);
        if (!bytes) return [`Image not available: ${escaped(block.alt)}`];
        files.set(block.path, bytes);
        return [`![${escaped(block.alt)}](${block.path})`];
      }
    }
  });
  files.set("report.md", encoder.encode(`${parts.join("\n\n")}\n`));
  return files;
}

function wrap(text: string, size: number, width: number, bold = false) {
  const output: string[] = [];
  for (const line of text.split("\n")) {
    let current = "";
    for (let word of line.split(/\s+/)) {
      if (textWidth(current ? `${current} ${word}` : word, size, bold) <= width) { current = current ? `${current} ${word}` : word; continue; }
      if (current) output.push(current);
      // Break words that are wider than a whole line, such as IDs in narrow columns.
      while (textWidth(word, size, bold) > width) {
        const characters = [...word];
        let count = 1;
        while (count < characters.length && textWidth(characters.slice(0, count + 1).join(""), size, bold) <= width) count += 1;
        if (count >= characters.length) break;
        output.push(characters.slice(0, count).join(""));
        word = characters.slice(count).join("");
      }
      current = word;
    }
    output.push(current);
  }
  return output;
}

function moved(shape: Shape, scale: number, x: number, y: number): Shape {
  const stroke = shape.strokeWidth === undefined ? {} : { strokeWidth: shape.strokeWidth * scale }, dash = shape.dash ? { dash: shape.dash.map((value) => value * scale) } : {};
  switch (shape.kind) {
    case "path": return { ...shape, ...stroke, ...dash, points: shape.points.map((point) => ({ x: point.x * scale + x, y: point.y * scale + y })) };
    case "rect": return { ...shape, ...stroke, ...dash, x: shape.x * scale + x, y: shape.y * scale + y, width: shape.width * scale, height: shape.height * scale, radius: shape.radius * scale };
    case "ellipse": return { ...shape, ...stroke, x: shape.x * scale + x, y: shape.y * scale + y, rx: shape.rx * scale, ry: shape.ry * scale };
    case "text": return { ...shape, x: shape.x * scale + x, y: shape.y * scale + y, size: shape.size * scale };
  }
}

/** The report as A4 pages, ready for the PDF writer. */
export function reportPages(report: ArchitectureReport): { pages: Scene[]; notices: string[] } {
  const page = { width: 794, height: 1_123 }, margin = 56, inner = page.width - margin * 2, limit = page.height - margin - 20, theme = themes.light;
  const pages: Scene[] = [];
  let shapes: Shape[] = [], y = margin, images = 0;
  const close = () => {
    shapes.push({ kind: "text", x: page.width / 2, y: page.height - 28, text: `${pages.length + 1}`, size: 10, bold: false, anchor: "middle", fill: theme.muted });
    pages.push({ title: report.title, x: 0, y: 0, ...page, background: "#ffffff", shapes });
    shapes = [];
    y = margin;
  };
  const room = (height: number) => { if (y + height > limit && shapes.length) close(); };
  const write = (text: string, size: number, bold = false, indent = 0, color: string = theme.text) => {
    for (const line of wrap(text, size, inner - indent, bold)) {
      room(size * 1.45);
      y += size * 1.45;
      if (line) shapes.push({ kind: "text", x: margin + indent, y: y - size * .35, text: line, size, bold, anchor: "start", fill: color });
    }
  };
  for (const block of report.blocks) switch (block.kind) {
    case "heading": {
      const size = [0, 26, 19, 16, 13, 12][block.level] ?? 12;
      room(size * 1.45 + 60);
      y += size * .7;
      write(block.text, size, true);
      y += 4;
      break;
    }
    case "text": write(block.text, 11); y += 5; break;
    case "authored": write(block.markdown, 11); y += 5; break;
    case "list": for (const item of block.items) write(`• ${item}`, 11, false, 10); y += 5; break;
    case "table": {
      const width = inner / block.head.length;
      for (const [index, row] of [block.head, ...block.rows].entries()) {
        // A very tall row continues on the next page instead of running off this one.
        const cells = row.map((cell) => wrap(cell, 9, width - 10, !index));
        const count = Math.max(...cells.map((cell) => cell.length));
        for (let start = 0; start < count;) {
          room(26);
          const fits = Math.max(1, Math.min(count - start, Math.floor((limit - y - 8) / 12)));
          for (const [column, cell] of cells.entries()) for (const [offset, line] of cell.slice(start, start + fits).entries()) {
            if (line) shapes.push({ kind: "text", x: margin + column * width + 4, y: y + 13 + offset * 12, text: line, size: 9, bold: !index, anchor: "start", fill: theme.text });
          }
          y += fits * 12 + 8;
          start += fits;
          shapes.push({ kind: "path", closed: false, points: [{ x: margin, y }, { x: page.width - margin, y }], stroke: theme.line, strokeWidth: index ? .4 : 1 });
        }
      }
      y += 10;
      break;
    }
    case "diagram": {
      const { scene } = block, scale = Math.min(1, inner / scene.width, (limit - margin - 10) / scene.height);
      room(scene.height * scale + 10);
      shapes.push({ kind: "rect", x: margin, y, width: scene.width * scale, height: scene.height * scale, radius: 0, fill: scene.background });
      shapes.push(...scene.shapes.map((shape) => moved(shape, scale, margin - scene.x * scale, y - scene.y * scale)));
      y += scene.height * scale + 12;
      break;
    }
    case "image": images += 1; write(`Image: ${block.alt}`, 11, false, 0, theme.muted); break;
    case "mermaid": break;
  }
  if (shapes.length || !pages.length) close();
  return { pages, notices: images ? [`${images} attached images are listed by description only. The Markdown report includes them.`] : [] };
}
