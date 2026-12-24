import type { BackupPreview } from "@systemarch/local-http";
import { useState } from "react";
import { projectPage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { previewBackup, restoreBackup } from "./api.js";
import { useFileTask } from "./useFileTask.js";

/** Restoring always creates a project, so nothing on this computer is replaced. */
export function RestoreForm() {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<BackupPreview>();
  const [preferences, setPreferences] = useState(false);
  const { busy, run, progress } = useFileTask();

  const restore = (mode: "original" | "copy") => void run("Restoring…", async (signal, step) => {
    step("Restoring…", true);
    if (file && preview) window.location.assign(projectPage((await restoreBackup(file, preview.fingerprint, mode, preferences, signal)).projectId));
  });
  return (
    <div className={styles.form}>
      <label>Backup file (.backup.systemarch)
        <input type="file" accept=".systemarch" disabled={busy} onChange={({ target }) => {
          const chosen = target.files?.[0];
          setPreview(undefined);
          setFile(chosen);
          if (chosen) void run("Checking the backup…", async (signal) => { setPreview(await previewBackup(chosen, signal)); });
        }} />
      </label>
      {progress}
      {preview && <section aria-label="Backup preview">
        <h3>{preview.name}</h3>
        <dl className={styles.identity}>
          <dt>Written by</dt><dd>{preview.createdByVersion}</dd>
          <dt>Branches</dt><dd>{preview.branches.join(", ")}</dd>
          <dt>Revisions</dt><dd>{preview.revisions}</dd>
          <dt>Simulation runs</dt><dd>{preview.runs}</dd>
          <dt>Images</dt><dd>{preview.images}</dd>
          <dt>Visual packs</dt><dd>{preview.packs}</dd>
        </dl>
        {preview.projectExists && <p role="status">This project already exists here. You can restore the backup as a separate copy.</p>}
        <label className={styles.checkbox}><input type="checkbox" checked={preferences} disabled={busy} onChange={({ target }) => setPreferences(target.checked)} /> Also use the saved project list settings</label>
        <div className={styles.editorActions}>
          <button type="button" disabled={busy || preview.projectExists} onClick={() => restore("original")}>Restore project</button>
          <button type="button" disabled={busy} onClick={() => restore("copy")}>Restore as a separate copy</button>
        </div>
      </section>}
    </div>
  );
}
