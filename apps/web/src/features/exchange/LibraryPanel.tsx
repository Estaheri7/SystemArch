import type { Branch, PackPreview, PackSummary, Project } from "@systemarch/local-http";
import { packPath } from "@systemarch/local-http";
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../projects/api.js";
import type { ToolPage } from "../../components/ToolShell.js";
import { EmptyState, ToolShell } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { importPack, installExample, previewPack, readPacks } from "./api.js";
import { BlueprintCapture } from "./BlueprintCapture.js";
import { BlueprintInstance } from "./BlueprintInstance.js";
import { DefinitionPackForm, VisualPackForm } from "./PackForms.js";
import { refreshVisuals } from "./visuals.js";

type Page = "installed" | "blueprint" | "definitions" | "visual";
const pages: Record<Page, ToolPage> = {
  installed: { label: "My library", icon: "box", intro: "Reusable parts you can add to any project. They contain data only and never run code." },
  blueprint: { label: "New blueprint", icon: "layers", intro: "Save part of this design as a template. Everything that would be included is listed first." },
  definitions: { label: "Pack components", icon: "server", intro: "Put components you created into one file, to use them elsewhere." },
  visual: { label: "New look", icon: "monitor", intro: "Choose a shape, colors and an icon. Select the look for a component in the component studio." },
};
const packKinds: Record<string, string> = { blueprint: "Blueprint", definition: "Components", visual: "Look" };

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
    <ToolShell title="Library" pages={pages} page={page} choose={setPage} close={close} aside={page === "installed" && <>
      <section className={styles.toolCard} aria-label="Installed packs">
        <h3><UiIcon name="box" size={18} /> Installed</h3>
        {!packs.length && <p>Nothing installed yet.</p>}
        <div className={styles.toolLinks}>
          {packs.map((entry) => (
            <button key={keyOf(entry)} type="button" aria-pressed={keyOf(entry) === selected} onClick={() => setSelected(keyOf(entry))}>
              <strong>{entry.name}</strong><small>{packKinds[entry.kind] ?? entry.kind} · {entry.version}</small>
            </button>
          ))}
        </div>
      </section>
      <section className={styles.toolCard}>
        <h3><UiIcon name="upload" size={18} /> Add from a file</h3>
        <label>Pack file
          <input type="file" accept=".systemarch-pack,.zip" disabled={busy} onChange={({ target }) => {
            const file = target.files?.[0];
            if (file) void run(async () => { setCandidate(undefined); setCandidate({ file, ...await previewPack(file) }); });
          }} />
        </label>
      </section>
          {candidate && (
            <section className={styles.toolCard}>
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
    </>}>
      {page === "installed" && (pack ? (
        <section className={styles.toolCard}>
          <PackDetails pack={pack} />
          <a className={styles.buttonLink} href={`${packPath(pack.packId, pack.version)}/download`} download><UiIcon name="download" size={15} /> Download pack file</a>
          {pack.kind === "blueprint" && <BlueprintInstance key={selected} pack={pack} project={project} branch={branch} commands={commands} />}
        </section>
      ) : packs.length ? <EmptyState icon="box" title="Select something from your library">You can look inside before adding it to a project.</EmptyState>
        : <EmptyState icon="layers" title="Start with an example" action={<button type="button" className={styles.primaryAction} disabled={busy} onClick={() => void run(async () => added(await installExample()))}>Add the example blueprint</button>}>
          A blueprint is a ready-made group of connected components that you can drop into any project.</EmptyState>)}
      {page === "blueprint" && <BlueprintCapture project={project} branch={branch} working={commands.working} added={added} />}
      {page === "definitions" && <DefinitionPackForm added={added} />}
      {page === "visual" && <VisualPackForm added={added} />}
    </ToolShell>
  );
}

function PackDetails({ pack }: { pack: PackSummary }) {
  return (
    <>
      <h3>{pack.name}</h3>
      {pack.description && <p>{pack.description}</p>}
      <h4>Contents</h4>
      <ul>{pack.contents.map((entry) => <li key={entry}>{entry}</li>)}</ul>
      <details><summary>About this pack</summary><dl className={styles.identity}>
        <dt>ID</dt><dd><code>{pack.packId}@{pack.version}</code></dd>
        <dt>License</dt><dd>{pack.license}</dd>
        <dt>Author</dt><dd>{pack.author}</dd>
        <dt>Source</dt><dd>{pack.provenance || "Not stated"}</dd>
        <dt>Checksum</dt><dd><code>{pack.hash}</code></dd>
      </dl></details>
      {pack.dependencies.length > 0 && <p>Requires {pack.dependencies.map(({ id, version }) => `${id}@${version}`).join(", ")}.</p>}
    </>
  );
}
