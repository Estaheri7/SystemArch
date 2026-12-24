import { exportExternal, exportFormats, projectArchiveFiles, projectDirectoryFiles, writeZip } from "@systemarch/interchange";
import type { Diagnostic, ExportFormat } from "@systemarch/interchange";
import { scenesPdf } from "@systemarch/interchange/pdf";
import { buildReport, erMermaid, flowMermaid, graphScene, Report, reportFiles, reportPages, sceneSvg, scopeMermaid, sequenceMermaid, viewScene } from "@systemarch/interchange/render";
import type { DiagramStyle, Scene } from "@systemarch/interchange/render";
import type { Loaded } from "./input.js";
import { drawingFormats, UsageError } from "./options.js";

export async function exportFile({ project, document, assets }: Loaded, values: Record<string, string>, version: string): Promise<{ bytes: Uint8Array; diagnostics: Diagnostic[] }> {
  const format = values.format!, { id, theme = "light", environment } = values, encode = (text: string) => new TextEncoder().encode(text);
  if (theme !== "light" && theme !== "dark") throw new UsageError("--theme must be light or dark.");
  const needed = () => {
    if (id === undefined) throw new UsageError(`--format ${format} needs --id. Run “systemarch list” to see the IDs.`);
    return id;
  };
  const isExternal = (name: string): name is ExportFormat => (exportFormats as readonly string[]).includes(name);
  if (isExternal(format)) {
    const { content, diagnostics } = exportExternal(document, format, needed());
    return { bytes: encode(content), diagnostics };
  }
  if (format === "project" || format === "folder") return { bytes: writeZip((format === "project" ? projectArchiveFiles : projectDirectoryFiles)({ project, document, assets }, version)), diagnostics: [] };
  if (!(drawingFormats as readonly string[]).includes(format)) throw new UsageError(`--format must be one of: ${[...exportFormats, ...drawingFormats].join(", ")}.`);

  const style: DiagramStyle = { theme, title: true, legend: true }, report = new Report(), { artifacts = {}, scopes, definitions = [] } = document.semantic;
  if (!format.startsWith("mermaid") && definitions.some(({ definition: { visualRef } }) => !visualRef.id.startsWith("systemarch.visual/"))) {
    report.warn("", "Visual packs", "Installed visual packs are not part of a project file.", "Those components use a built-in shape.");
  }
  const scene = (itemId: string): Scene => {
    const view = document.presentation.views?.[itemId], layout = document.presentation.engineeringViews?.[itemId], artifact = artifacts[layout?.artifactId ?? itemId];
    if (view) return viewScene(document, view, style, report, { projectName: project.name });
    if (artifact?.kind === "data-model" || artifact?.kind === "flow" || artifact?.kind === "deployment") {
      if (environment !== undefined && !(artifact.kind === "deployment" && artifact.body.environments.some((entry) => entry.id === environment))) throw new UsageError(`--environment: this drawing has no environment with the ID ${environment}.`);
      return graphScene(document, artifact, style, project.name, environment, layout?.id);
    }
    throw new UsageError(`--id: ${itemId} is not a view, diagram layout, data model, flow or deployment.`);
  };
  if (format === "svg") {
    const svg = sceneSvg(scene(needed()));
    return { bytes: encode(svg), diagnostics: report.diagnostics };
  }
  if (format === "mermaid" || format === "mermaid-sequence") {
    const itemId = needed(), artifact = artifacts[itemId];
    let text: string;
    if (artifact?.kind === "flow") text = format === "mermaid" ? flowMermaid(document, artifact) : sequenceMermaid(document, artifact, report);
    else if (format === "mermaid" && artifact?.kind === "data-model") text = erMermaid(artifact, report);
    else if (format === "mermaid" && scopes[itemId]) text = scopeMermaid(document, itemId, report);
    else throw new UsageError(`--id: ${format} needs a ${format === "mermaid" ? "scope, data model or flow" : "flow"}.`);
    return { bytes: encode(text), diagnostics: report.diagnostics };
  }
  if (format === "pdf" && id !== undefined) {
    const { bytes, notices } = await scenesPdf(project.name, [scene(id)]);
    for (const notice of notices) report.info("", "PDF", notice);
    return { bytes, diagnostics: report.diagnostics };
  }
  const written = buildReport(document, project, style);
  if (format === "report") return { bytes: writeZip(reportFiles(written, assets)), diagnostics: [...report.diagnostics, ...written.diagnostics] };
  const { pages, notices } = reportPages(written), pdf = await scenesPdf(written.title, pages);
  for (const notice of [...notices, ...pdf.notices]) report.info("", "PDF", notice);
  return { bytes: pdf.bytes, diagnostics: [...report.diagnostics, ...written.diagnostics] };
}
