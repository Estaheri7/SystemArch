import type { Branch, PackPreview, PackSummary, Project } from "@systemarch/local-http";
import { packPath } from "@systemarch/local-http";
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { importPack, installExample, previewPack, readPacks } from "./api.js";
import { BlueprintCapture } from "./BlueprintCapture.js";
import { BlueprintInstance } from "./BlueprintInstance.js";
import { DefinitionPackForm, VisualPackForm } from "./PackForms.js";
import { refreshVisuals } from "./visuals.js";

type Page = "installed" | "blueprint" | "definitions" | "visual";
const pages: Record<Page, string> = { installed: "Installed", blueprint: "New blueprint", definitions: "New definition pack", visual: "New visual" };

export function LibraryPanel({ project, branch, commands, close }: {
  project: Project; branch: Branch; commands: ReturnType<typeof useBranchCommands>; close: () => void;
}) {
  const [packs, setPacks] = useState<PackSummary[]>([]);
  const [page, setPage] = useState<Page>("installed");
  const [selected, setSelected] = useState("");
  const [candidate, setCandidate] = useState<PackPreview & { file: File }>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const keyOf = ({ packId, version }: PackSummary) => `${packId}@${version}`;
  const pack = packs.find((entry) => keyOf(entry) === selected);

  const reload = useCallback(async (signal?: AbortSignal) => {
    const next = await readPacks(signal);
    if (!signal?.aborted) setPacks(next);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) setFeedback({ error: true, message: errorMessage(error) });
    });
    return () => controller.abort();
  }, [reload]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFeedback(undefined);
    try { await action(); } catch (error) { setFeedback({ error: true, message: errorMessage(error) }); } finally { setBusy(false); }
  }
  async function added(entry: PackSummary) {
    await reload();
    if (entry.kind === "visual") await refreshVisuals();
    setSelected(keyOf(entry));
    setPage("installed");
    setFeedback({ error: false, message: `${entry.name} is installed.` });
  }

  return (
    <section className={styles.engineeringWorkspace} aria-label="Library">
      <header className={styles.engineeringHeader}>
        <h2>Library</h2>
        <div className={styles.editorActions}>
          {(Object.keys(pages) as Page[]).map((name) => (
            <button key={name} type="button" aria-pressed={page === name} onClick={() => setPage(name)}>{pages[name]}</button>
          ))}
          <button type="button" onClick={close}>Close</button>
        </div>
      </header>
      <div className={styles.engineeringGrid}>
        <aside className={styles.engineeringList} aria-label="Installed packs">
          <h3>Packs and blueprints</h3>
          <div className={styles.engineeringListItems}>
            {packs.map((entry) => (
              <button key={keyOf(entry)} type="button" aria-pressed={keyOf(entry) === selected} onClick={() => { setSelected(keyOf(entry)); setPage("installed"); }}>
                <strong>{entry.name}</strong><small>{entry.kind} · {entry.version}</small>
              </button>
            ))}
          </div>
          {!packs.length && <p>Nothing installed yet.</p>}
          <button type="button" disabled={busy} onClick={() => void run(async () => added(await installExample()))}>Add the example blueprint</button>
          <label>Import a pack
            <input type="file" accept=".systemarch-pack,.zip" disabled={busy} onChange={({ target }) => {
              const file = target.files?.[0];
              if (file) void run(async () => { setCandidate(undefined); setCandidate({ file, ...await previewPack(file) }); });
            }} />
          </label>
          {candidate && (
            <section className={styles.engineeringSection}>
              {candidate.fork && <>
                <p role="status">Other content is already installed under the same ID and version. This file can be installed as a separate copy with new IDs. Nothing that is installed changes.</p>
                <ul>{candidate.fork.map(({ from, to }) => <li key={from}><code>{from}</code> becomes <code>{to}</code></li>)}</ul>
              </>}
              <PackDetails pack={candidate.pack} />
              <button type="button" disabled={busy || candidate.installed} onClick={() => void run(async () => {
                await added(await importPack(candidate.file, candidate.fingerprint, candidate.fork && candidate.pack.hash));
                setCandidate(undefined);
              })}>{candidate.installed ? "Already installed" : candidate.fork ? "Install as a separate copy" : "Install pack"}</button>
            </section>
          )}
          {busy && <p role="status">Working…</p>}
          {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
        </aside>
        <div className={styles.engineeringMain}>
          <div className={styles.engineeringDetail}>
            {page === "installed" && (pack ? (
              <>
                <PackDetails pack={pack} />
                <a href={`${packPath(pack.packId, pack.version)}/download`} download>Download pack file</a>
                {pack.kind === "blueprint" && <BlueprintInstance key={selected} pack={pack} project={project} branch={branch} commands={commands} />}
              </>
            ) : <p>Packs hold reusable definitions, visuals or blueprints. They contain data only and never run code. Select one to see its contents.</p>)}
            {page === "blueprint" && <BlueprintCapture project={project} branch={branch} working={commands.working} added={added} />}
            {page === "definitions" && <DefinitionPackForm added={added} />}
            {page === "visual" && <VisualPackForm added={added} />}
          </div>
        </div>
      </div>
    </section>
  );
}

function PackDetails({ pack }: { pack: PackSummary }) {
  return (
    <>
      <h3>{pack.name}</h3>
      {pack.description && <p>{pack.description}</p>}
      <dl className={styles.identity}>
        <dt>ID</dt><dd><code>{pack.packId}@{pack.version}</code></dd>
        <dt>License</dt><dd>{pack.license}</dd>
        <dt>Author</dt><dd>{pack.author}</dd>
        <dt>Provenance</dt><dd>{pack.provenance || "Not stated"}</dd>
        <dt>Checksum</dt><dd><code>{pack.hash}</code></dd>
      </dl>
      <ul>{pack.contents.map((entry) => <li key={entry}>{entry}</li>)}</ul>
      {pack.dependencies.length > 0 && <p>Requires {pack.dependencies.map(({ id, version }) => `${id}@${version}`).join(", ")}.</p>}
    </>
  );
}
