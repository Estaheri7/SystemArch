import type { Catalog } from "@systemarch/catalog";
import type { ArchitectureDocument } from "@systemarch/domain";
import type { Branch, InteropDiagnostic, InteropExportFormat, InteropFile, InteropImport, InteropPreview, NodeChoice, Project } from "@systemarch/local-http";
import { useEffect, useState } from "react";
import { errorMessage, readCatalog } from "../projects/api.js";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { applyInterop, exportInterop, previewInterop, saveBlob } from "./api.js";

export function LossReport({ entries }: { entries: InteropDiagnostic[] }) {
  if (!entries.length) return <p>Nothing was left out.</p>;
  return (
    <div className={styles.artifactTableFrame}>
      <table>
        <thead><tr><th>Level</th><th>Where</th><th>What</th><th>Why</th><th>Result</th></tr></thead>
        <tbody>{entries.map((entry, index) => (
          <tr key={index}><td>{entry.severity === "warning" ? "Not kept" : "Note"}</td><td>{entry.path || "File"}</td><td>{entry.feature}</td><td>{entry.reason}</td><td>{entry.action}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

const labels: Record<InteropExportFormat, string> = {
  openapi: "OpenAPI 3.1", asyncapi: "AsyncAPI 3.0", dbml: "DBML", "sql-postgres": "PostgreSQL draft", "sql-sqlite": "SQLite draft", "sql-generic": "Generic SQL draft", calm: "CALM 1.4",
};

export function InteropExport({ project, branch, document }: { project: Project; branch: Branch; document: ArchitectureDocument }) {
  const [choice, setChoice] = useState("");
  const [file, setFile] = useState<InteropFile>();
  const [message, setMessage] = useState("");
  const artifacts = Object.values(document.semantic.artifacts ?? {}).sort((a, b) => a.title.localeCompare(b.title));
  const items: { id: string; name: string; formats: InteropExportFormat[] }[] = [
    ...artifacts.flatMap((artifact) => {
      const formats: InteropExportFormat[] = artifact.kind === "contract" && artifact.body.protocol === "http" ? ["openapi"] : artifact.kind === "event-contract" ? ["asyncapi"]
        : artifact.kind === "data-model" ? ["dbml", "sql-postgres", "sql-sqlite", "sql-generic"] : [];
      return formats.length ? [{ id: artifact.id, name: artifact.title, formats }] : [];
    }),
    ...Object.values(document.semantic.scopes).map(({ id, name }) => ({ id, name: `Scope: ${name}`, formats: ["calm" as const] })),
  ];

  async function show(value: string) {
    setChoice(value);
    setFile(undefined);
    setMessage("");
    const [format, id] = value.split("|");
    if (!format || !id) return;
    try { setFile(await exportInterop(project.id, branch.id, format as InteropExportFormat, id)); } catch (error) { setMessage(errorMessage(error)); }
  }
  return (
    <section className={styles.toolCard}>
      <h3><UiIcon name="code" size={18} /> Other tools</h3>
      <p>For use in other programs. These formats hold less than a project file, and you will see what is left out.</p>
      <label>Item and format
        <select value={choice} onChange={({ target }) => void show(target.value)}>
          <option value="">Choose what to export</option>
          {items.map((item) => <optgroup key={item.id} label={item.name}>{item.formats.map((format) => <option key={format} value={`${format}|${item.id}`}>{labels[format]}</option>)}</optgroup>)}
        </select>
      </label>
      {message && <p role="alert">{message}</p>}
      {file && <>
        <textarea aria-label="File preview" readOnly rows={14} value={file.content} spellCheck={false} />
        <LossReport entries={file.diagnostics} />
        <div className={styles.editorActions}><button type="button" onClick={() => saveBlob(new Blob([file.content], { type: file.mime }), file.filename)}>Download {file.filename}</button></div>
      </>}
    </section>
  );
}

const importLabels = { openapi: "OpenAPI 3.0 or 3.1", asyncapi: "AsyncAPI 3.0", dbml: "DBML", calm: "CALM 1.4" } as const;

export function InteropImportForm({ project, branch, commands }: { project: Project; branch: Branch; commands: ReturnType<typeof useBranchCommands> }) {
  const { state: { semantic }, workingVersion } = commands.working;
  const [format, setFormat] = useState<InteropImport["format"]>("openapi");
  const [text, setText] = useState("");
  const [owner, setOwner] = useState(`scope|${semantic.rootScopeId}`);
  const [link, setLink] = useState("");
  const [nodes, setNodes] = useState<Record<string, NodeChoice>>({});
  const [preview, setPreview] = useState<{ input: InteropImport; result: InteropPreview }>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const [catalog, setCatalog] = useState<Catalog>([]);
  useEffect(() => {
    if (format !== "calm") return;
    const controller = new AbortController();
    readCatalog(controller.signal).then(setCatalog).catch((error: unknown) => { if (!controller.signal.aborted) setFeedback({ error: true, message: errorMessage(error) }); });
    return () => controller.abort();
  }, [format]);

  const components = Object.values(semantic.components).sort((a, b) => a.name.localeCompare(b.name));
  const [ownerKind, ownerId] = owner.split("|") as ["scope" | "component", string];
  const scopeId = ownerKind === "scope" ? ownerId : semantic.components[ownerId]?.scopeId;
  const links = format === "openapi" || format === "asyncapi" ? [
    ...Object.values(semantic.interfaces ?? {}).filter((port) => semantic.components[port.ownerComponentId]?.scopeId === scopeId)
      .map((port) => ({ value: `interface|${port.id}`, label: `Port ${semantic.components[port.ownerComponentId]?.name} / ${port.name}` })),
    ...Object.values(semantic.relationships ?? {}).filter((edge) => semantic.components[edge.source.componentId]?.scopeId === scopeId && (format === "openapi" || ["publishes", "consumes"].includes(edge.kind)))
      .map((edge) => ({ value: `relationship|${edge.id}`, label: `Relationship ${semantic.components[edge.source.componentId]?.name} → ${semantic.components[edge.target.componentId]?.name}: ${edge.label || edge.kind}` })),
  ] : [];

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFeedback(undefined);
    try { await action(); } catch (error) { setFeedback({ error: true, message: errorMessage(error) }); } finally { setBusy(false); }
  }
  const show = () => void run(async () => {
    setPreview(undefined);
    const [kind, id] = link.split("|");
    const input: InteropImport = { format, text, expectedWorkingVersion: workingVersion, options: {
      owner: { kind: ownerKind, id: ownerId },
      ...(id && { bindTo: { kind: kind as "interface" | "relationship", id } }), ...(format === "calm" && { nodes }),
    } };
    setPreview({ input, result: await previewInterop(project.id, branch.id, input) });
  });
  const apply = () => void run(async () => {
    if (!preview) return;
    await applyInterop(project.id, branch.id, preview.input, preview.result.fingerprint);
    await commands.refresh();
    setPreview(undefined);
    setText("");
    setNodes({});
    setFeedback({ error: false, message: "Imported. Undo removes everything that was added." });
  });
  // Any change to the input makes the shown preview out of date.
  const changed = () => { setPreview(undefined); setFeedback(undefined); };
  const stale = preview && preview.input.expectedWorkingVersion !== workingVersion;
  const choose = (id: string, value: string) => {
    const [action, target] = value.split("|");
    changed();
    const choice: NodeChoice = action === "omit" ? { action: "omit" } : action === "match" ? { action: "match", componentId: target! } : { action: "create", ...(target && { definitionId: target }) };
    setNodes((current) => ({ ...current, [id]: choice }));
  };
  const chosen = (id: string) => {
    const choice = nodes[id];
    return !choice ? "create" : choice.action === "omit" ? "omit" : choice.action === "match" ? `match|${choice.componentId}` : choice.definitionId ? `create|${choice.definitionId}` : "create";
  };
  const [known, setKnown] = useState<InteropPreview["nodes"]>([]);
  useEffect(() => { if (preview) setKnown(preview.result.nodes); }, [preview]);
  const names = [...new Map(catalog.map(({ definition }) => [definition.id, definition.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));

  return (
    <section className={styles.toolCard}>
      <h3><UiIcon name="code" size={18} /> Other tools</h3>
      <p>Paste or choose a description from another tool, then look at the result before adding it. Links to other files or websites are never opened.</p>
      <div className={styles.form}>
        <label>Format
          <select value={format} disabled={busy} onChange={({ target }) => {
            changed(); setLink(""); setNodes({}); setKnown([]);
            setFormat(target.value as InteropImport["format"]);
            if (target.value === "calm" && ownerKind !== "scope") setOwner(`scope|${semantic.rootScopeId}`);
          }}>
            {Object.entries(importLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>File
          <input type="file" disabled={busy} accept=".json,.yaml,.yml,.dbml,.txt" onChange={({ target }) => {
            const file = target.files?.[0];
            if (file) void run(async () => {
              if (file.size > 2 * 1024 * 1024) throw new Error("Choose a file of at most 2 MiB.");
              changed(); setNodes({}); setKnown([]);
              setText(await file.text());
            });
          }} />
        </label>
        <label>Or paste its text
          <textarea rows={6} spellCheck={false} disabled={busy} value={text} onChange={({ target }) => { changed(); setText(target.value); }} />
        </label>
        <label>{format === "calm" ? "Add components to" : "Owner"}
          <select value={owner} disabled={busy} onChange={({ target }) => { changed(); setLink(""); setOwner(target.value); }}>
            <optgroup label="Scopes">{Object.values(semantic.scopes).map(({ id, name }) => <option key={id} value={`scope|${id}`}>{name}</option>)}</optgroup>
            {format !== "calm" && <optgroup label="Components">{components.map(({ id, name }) => <option key={id} value={`component|${id}`}>{name}</option>)}</optgroup>}
          </select>
        </label>
        {!!links.length && <label>Use this contract on
          <select value={link} disabled={busy} onChange={({ target }) => { changed(); setLink(target.value); }}>
            <option value="">No port or relationship</option>
            {links.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
      </div>
      {!!known.length && <div className={styles.artifactTableFrame}>
        <table>
          <thead><tr><th>Source node</th><th>Type</th><th>Import as</th></tr></thead>
          <tbody>{known.map((node) => (
            <tr key={node.id}><td>{node.name || node.id}</td><td>{node.type}</td><td>
              <select aria-label={`Import ${node.name || node.id} as`} disabled={busy} value={chosen(node.id)} onChange={({ target }) => choose(node.id, target.value)}>
                <option value="create">New component, matching type</option>
                <option value="omit">Leave out</option>
                <optgroup label="Existing component">{components.filter((component) => component.scopeId === ownerId).map(({ id, name }) => <option key={id} value={`match|${id}`}>{name}</option>)}</optgroup>
                <optgroup label="New component">{names.map(([id, name]) => <option key={id} value={`create|${id}`}>{name}</option>)}</optgroup>
              </select>
            </td></tr>
          ))}</tbody>
        </table>
      </div>}
      <div className={styles.editorActions}><button type="button" disabled={busy || !text.trim()} onClick={show}>Preview import</button></div>
      {busy && <p role="status">Working…</p>}
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
      {preview && <section aria-label="Import preview">
        <h4>{preview.result.title} · {preview.result.format}</h4>
        <p>{preview.result.mapping.length} items will be added or matched.</p>
        <div className={styles.artifactTableFrame}>
          <table>
            <thead><tr><th>Source</th><th>Becomes</th><th>Name</th><th>ID</th></tr></thead>
            <tbody>{preview.result.mapping.map((item, index) => <tr key={index}><td>{item.path}</td><td>{item.kind}</td><td>{item.name}</td><td><code>{item.id}</code></td></tr>)}</tbody>
          </table>
        </div>
        <LossReport entries={preview.result.diagnostics} />
        {stale && <p role="alert">The branch changed. Preview the import again.</p>}
        <div className={styles.editorActions}>
          <button type="button" disabled={busy || stale} onClick={apply}>Import</button>
          <button type="button" disabled={busy} onClick={() => setPreview(undefined)}>Cancel</button>
        </div>
      </section>}
    </section>
  );
}
