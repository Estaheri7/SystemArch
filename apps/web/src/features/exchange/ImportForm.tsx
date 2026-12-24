import type { Branch, ImportPreview, Project } from "@systemarch/local-http";
import { useState } from "react";
import { errorMessage, projectPage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { folderArchive, importProject, previewImport } from "./api.js";
import type { ImportTarget } from "./api.js";

interface Destination { project: Project; branch: Branch; workingVersion: number; replaced: () => Promise<unknown> }

/** Choose a file or folder, review it, then import. Nothing is written before the last step. */
export function ImportForm({ destination }: { destination?: Destination }) {
  const [file, setFile] = useState<Blob>();
  const [preview, setPreview] = useState<ImportPreview>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFeedback(undefined);
    try { await action(); } catch (error) { setFeedback({ error: true, message: errorMessage(error) }); } finally { setBusy(false); }
  }

  const choose = (read: () => Promise<Blob>) => void run(async () => {
    setPreview(undefined);
    const chosen = await read();
    setFile(chosen);
    setPreview(await previewImport(chosen));
  });

  const apply = (target: ImportTarget) => void run(async () => {
    if (!file || !preview) return;
    const result = await importProject(file, preview.fingerprint, target);
    if (target.mode !== "replace") { window.location.assign(projectPage(result.projectId)); return; }
    await destination?.replaced();
    setPreview(undefined);
    setFeedback({ error: false, message: "Branch replaced. Its previous state is kept as a recovery revision in History." });
  });

  return (
    <div className={styles.form}>
      <label>Project file (.systemarch or .zip)
        <input type="file" accept=".systemarch,.zip" disabled={busy} onChange={({ target }) => {
          const chosen = target.files?.[0];
          if (chosen) choose(async () => chosen);
        }} />
      </label>
      <label>Or a Git-friendly project folder
        <input type="file" disabled={busy} ref={(input) => { input?.setAttribute("webkitdirectory", ""); }} onChange={({ target }) => {
          const chosen = target.files;
          if (chosen?.length) choose(() => folderArchive(chosen));
        }} />
      </label>
      {busy && <p role="status">Working…</p>}
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
      {preview && (
        <section aria-label="Import preview">
          <h3>{preview.name}</h3>
          <dl className={styles.identity}>
            <dt>Format</dt><dd>{preview.format}, written by {preview.createdByVersion}</dd>
            <dt>Definitions</dt><dd>{preview.definitionCount}</dd>
            <dt>Images</dt><dd>{preview.assetCount} ({Math.ceil(preview.assetBytes / 1024)} KiB)</dd>
            {Object.entries(preview.collections).map(([name, count]) => [<dt key={name}>{name}</dt>, <dd key={`${name} count`}>{count}</dd>])}
          </dl>
          <ul>{preview.notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>
          {preview.projectExists && <p role="status">This project already exists here, so it cannot be imported again with the same identity.</p>}
          <div className={styles.editorActions}>
            <button type="button" disabled={busy || preview.projectExists} onClick={() => apply({ mode: "retain" })}>Import project</button>
            <button type="button" disabled={busy} onClick={() => apply({ mode: "duplicate" })}>Import as a separate copy</button>
            {destination && <button type="button" disabled={busy} onClick={() => {
              const { project, branch, workingVersion } = destination;
              if (!window.confirm(`Replace the content of ${branch.name} in “${project.name}”? The current state is saved as a recovery revision first.`)) return;
              apply({ mode: "replace", projectId: project.id, branchId: branch.id, expectedWorkingVersion: workingVersion });
            }}>Replace {destination.branch.name}</button>}
          </div>
        </section>
      )}
    </div>
  );
}
