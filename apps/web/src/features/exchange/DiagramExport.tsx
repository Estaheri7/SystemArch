import type { ArchitectureDocument } from "@systemarch/domain";
import {
  buildReport, erMermaid, flowMermaid, graphScene, Report, reportFiles, reportPages, scopeMermaid, sceneSvg, sequenceMermaid, viewScene,
} from "@systemarch/interchange/render";
import type { DiagramStyle, Scene, Theme, Visuals } from "@systemarch/interchange/render";
import { writeZip } from "@systemarch/interchange/zip";
import type { Branch, InteropDiagnostic, Project } from "@systemarch/local-http";
import { useEffect, useMemo, useRef, useState } from "react";
import { assetUrl, errorMessage } from "../projects/api.js";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../projects/projects.module.css";
import { saveBlob } from "./api.js";
import { LossReport } from "./Interop.js";
import { drawScene, scenePng } from "./raster.js";
import { useVisuals, visualColors } from "./visuals.js";

const filename = (name: string, extension: string) => `${name.replace(/[^\p{L}\p{N} _.-]+/gu, "").trim().slice(0, 80) || "diagram"}.${extension}`;
const pngBytes = async (scene: Scene) => new Uint8Array(await (await scenePng(scene, 2)).arrayBuffer());

export function DiagramExport({ project, branch, document }: { project: Project; branch: Branch; document: ArchitectureDocument }) {
  const { semantic, presentation } = document;
  const [choice, setChoice] = useState("");
  const [theme, setTheme] = useState<Theme>("dark");
  const [title, setTitle] = useState(true);
  const [legend, setLegend] = useState(true);
  const [part, setPart] = useState("");
  const [scale, setScale] = useState(2);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [notes, setNotes] = useState<InteropDiagnostic[]>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const installed = useVisuals();
  const visuals = useMemo<Visuals>(() => new Map([...installed].map(([key, visual]) => [key, { silhouette: visual.silhouette, colors: visualColors(visual), icon: !!visual.iconHash }])), [installed]);

  const [kind, id = "", environmentId, layoutId] = choice.split("|");
  const view = kind === "view" ? presentation.views?.[id] : undefined;
  const found = kind === "artifact" ? semantic.artifacts?.[id] : undefined;
  const artifact = found?.kind === "data-model" || found?.kind === "flow" || found?.kind === "deployment" ? found : undefined;
  const members = view ? Object.values(semantic.components).filter((component) => component.scopeId === view.scopeId).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const groups = view ? Object.values(semantic.groups ?? {}).filter((group) => group.scopeId === view.scopeId) : [];

  const drawing = useMemo(() => {
    const report = new Report(), style: DiagramStyle = { theme, title, legend };
    try {
      if (view) {
        const [partKind, partId = ""] = part.split("|");
        const only = partKind === "group" ? new Set(semantic.groups?.[partId]?.memberIds) : partKind === "component" ? new Set([partId, ...Object.values(semantic.relationships ?? {}).flatMap(({ source, target }) =>
          source.componentId === partId ? [target.componentId] : target.componentId === partId ? [source.componentId] : [])]) : undefined;
        return { scene: viewScene(document, view, style, report, { projectName: project.name, visuals, ...(only && { only }) }), notes: report.diagnostics };
      }
      if (artifact) return { scene: graphScene(document, artifact, style, project.name, environmentId || undefined, layoutId || undefined), notes: report.diagnostics };
    } catch (error) { return { problem: errorMessage(error), notes: [] }; }
  }, [document, view, artifact, environmentId, layoutId, theme, title, legend, part, project.name, visuals, semantic]);
  useEffect(() => {
    if (!canvas.current || !drawing?.scene) return;
    try { drawScene(canvas.current, drawing.scene, Math.min(1, 1_600 / drawing.scene.width, 1_600 / drawing.scene.height)); } catch (error) { setMessage(errorMessage(error)); }
  }, [drawing]);

  async function run(action: () => Promise<InteropDiagnostic[]>) {
    setBusy(true);
    setMessage("");
    setNotes(undefined);
    try { setNotes(await action()); } catch (error) { setMessage(errorMessage(error)); } finally { setBusy(false); }
  }
  const pdfNotes = (list: string[]): InteropDiagnostic[] => list.map((reason) => ({ severity: "info", path: "PDF", feature: "Page content", reason, action: "Review it." }));
  const save = (format: "png" | "svg" | "pdf") => void run(async () => {
    const scene = drawing?.scene;
    if (!scene) return [];
    if (format === "png") saveBlob(await scenePng(scene, scale), filename(scene.title, "png"));
    else if (format === "svg") saveBlob(new Blob([sceneSvg(scene)], { type: "image/svg+xml" }), filename(scene.title, "svg"));
    else {
      const { scenesPdf } = await import("@systemarch/interchange/pdf");
      const { bytes, notices } = await scenesPdf(scene.title, [scene], pngBytes);
      saveBlob(new Blob([bytes], { type: "application/pdf" }), filename(scene.title, "pdf"));
      return [...drawing.notes, ...pdfNotes(notices)];
    }
    return drawing.notes;
  });
  const saveMermaid = (type: "flowchart" | "sequence") => void run(async () => {
    const report = new Report();
    const text = view ? scopeMermaid(document, view.scopeId, report) : artifact?.kind === "data-model" ? erMermaid(artifact, report)
      : artifact?.kind === "flow" ? type === "sequence" ? sequenceMermaid(document, artifact, report) : flowMermaid(document, artifact) : "";
    if (!text) throw new Error("No step of this flow points to a component, so there is no sequence to show.");
    saveBlob(new Blob([text], { type: "text/plain" }), filename(view?.name ?? artifact?.title ?? "diagram", "mmd"));
    return report.diagnostics;
  });
  const saveReport = (format: "markdown" | "pdf") => void run(async () => {
    const report = buildReport(document, project, { theme: "light", title: true, legend: true }, visuals);
    if (format === "pdf") {
      const { pages, notices } = reportPages(report), { scenesPdf } = await import("@systemarch/interchange/pdf");
      const pdf = await scenesPdf(report.title, pages, pngBytes);
      saveBlob(new Blob([pdf.bytes], { type: "application/pdf" }), filename(`${project.name} report`, "pdf"));
      return [...report.diagnostics, ...pdfNotes([...notices, ...pdf.notices])];
    }
    const images = new Map<string, Uint8Array>();
    for (const block of report.blocks) if (block.kind === "image" && !images.has(block.hash)) {
      const response = await fetch(assetUrl(project.id, block.hash), { mode: "same-origin", redirect: "error" });
      if (!response.ok) throw new Error(`The image “${block.alt}” could not be read. Try again.`);
      images.set(block.hash, new Uint8Array(await response.arrayBuffer()));
    }
    saveBlob(new Blob([writeZip(reportFiles(report, images))], { type: "application/zip" }), filename(`${project.name} report`, "zip"));
    return report.diagnostics;
  });

  const status = <>
    {busy && <p role="status">Working…</p>}
    {message && <p role="alert">{message}</p>}
    {notes && <LossReport entries={notes} />}
  </>;
  const views = Object.values(presentation.views ?? {}).sort((a, b) => a.name.localeCompare(b.name));
  const artifacts = Object.values(semantic.artifacts ?? {}).sort((a, b) => a.title.localeCompare(b.title));
  const layouts = Object.values(presentation.engineeringViews ?? {}).sort((a, b) => a.name.localeCompare(b.name));
  const drawings = (artifactId: string, environment: string, text: string) => [undefined, ...layouts.filter((layout) => layout.artifactId === artifactId)].map((layout) => (
    <option key={`${artifactId}|${environment}|${layout?.id ?? ""}`} value={`artifact|${artifactId}|${environment}|${layout?.id ?? ""}`}>{text}{layout && ` (${layout.name})`}</option>
  ));
  return (
    <>
    <section className={styles.toolCard}>
      <h3><UiIcon name="monitor" size={18} /> Pictures</h3>
      <p>Save the 3D world or a diagram as an image, a PDF or Mermaid text.</p>
      <div className={styles.exportOptions}>
        <label>Diagram
          <select value={choice} disabled={busy} onChange={({ target }) => { setChoice(target.value); setPart(""); setNotes(undefined); setMessage(""); }}>
            <option value="">Choose a diagram</option>
            <optgroup label="Views">{views.map((entry) => <option key={entry.id} value={`view|${entry.id}`}>{semantic.scopes[entry.scopeId]?.name} / {entry.name} ({entry.kind === "world" ? "world" : "structure"})</option>)}</optgroup>
            <optgroup label="Engineering">{artifacts.flatMap((entry) => entry.kind === "deployment" ? entry.body.environments.flatMap((environment) => drawings(entry.id, environment.id, `${entry.title} / ${environment.name}`))
              : entry.kind === "data-model" || entry.kind === "flow" ? drawings(entry.id, "", entry.title) : [])}</optgroup>
          </select>
        </label>
        {view && <label>Part
          <select value={part} disabled={busy} onChange={({ target }) => setPart(target.value)}>
            <option value="">Whole view</option>
            {!!groups.length && <optgroup label="Groups">{groups.map((group) => <option key={group.id} value={`group|${group.id}`}>{group.name}</option>)}</optgroup>}
            <optgroup label="Component and its connections">{members.map((component) => <option key={component.id} value={`component|${component.id}`}>{component.name}</option>)}</optgroup>
          </select>
        </label>}
        {(view || artifact) && <>
          <label>Colors<select value={theme} disabled={busy} onChange={({ target }) => setTheme(target.value as Theme)}><option value="dark">Dark</option><option value="light">Light, for print</option></select></label>
          <label>PNG size<select value={scale} disabled={busy} onChange={({ target }) => setScale(Number(target.value))}><option value={1}>Normal</option><option value={2}>Double</option><option value={3}>Triple</option></select></label>
          <label><input type="checkbox" checked={title} disabled={busy} onChange={({ target }) => setTitle(target.checked)} /> Show title</label>
          {view && <label><input type="checkbox" checked={legend} disabled={busy} onChange={({ target }) => setLegend(target.checked)} /> Show legend</label>}
        </>}
      </div>
      {drawing?.problem && <p role="alert">{drawing.problem}</p>}
      {drawing?.scene && <>
        <canvas ref={canvas} className={styles.exportPreview} role="img" aria-label={`Preview of ${drawing.scene.title}`} />
        <div className={styles.editorActions}>
          <button type="button" disabled={busy} onClick={() => save("png")}>PNG</button>
          <button type="button" disabled={busy} onClick={() => save("svg")}>SVG</button>
          <button type="button" disabled={busy} onClick={() => save("pdf")}>PDF</button>
          {artifact?.kind !== "deployment" && <button type="button" disabled={busy} onClick={() => saveMermaid("flowchart")}>Mermaid</button>}
          {artifact?.kind === "flow" && <button type="button" disabled={busy} onClick={() => saveMermaid("sequence")}>Mermaid sequence</button>}
        </div>
      </>}
      {status}
    </section>
    <section className={styles.toolCard}>
      <h3><UiIcon name="book" size={18} /> Full report</h3>
      <p>One document with every diagram and all engineering content of {branch.name}.</p>
      <div className={styles.editorActions}>
        <button type="button" disabled={busy} onClick={() => saveReport("markdown")}>Markdown with images (.zip)</button>
        <button type="button" disabled={busy} onClick={() => saveReport("pdf")}>PDF</button>
      </div>
    </section>
    </>
  );
}
