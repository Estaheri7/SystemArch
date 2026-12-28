import { importPrompt, openImportStates } from "@systemarch/local-http";
import type { ImportJob, ImportStage } from "@systemarch/local-http";
import type { AgentOverview } from "@systemarch/local-http/agent";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../../styles/landing.module.css";
import { readAgents } from "../agents/api.js";
import { usePolling } from "../agents/polling.js";
import { errorMessage, projectPage } from "../projects/api.js";
import { closeImport, listImports, startFolderImport, startImport } from "./api.js";
import { folderZip } from "./folder.js";
import type { ChosenFolder } from "./folder.js";
import { FolderChoice } from "./FolderChoice.js";

const stages: Record<ImportStage, string> = {
  survey: "Reading the code", components: "Adding components and connections", engineering: "Adding APIs, data and deployment",
  flows: "Adding flows", scenarios: "Adding simulation scenarios", checking: "Checking the design",
};
/** After this time the agent's changes need an approval again. */
const unattendedMilliseconds = 2 * 60 * 60_000;

/** Imports that still need something from the person, and the form that starts one. */
export function CodeImport({ form, connections, changed }: { form: boolean; connections: number; changed: () => void }) {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [agents, setAgents] = useState<AgentOverview>();
  const [url, setUrl] = useState(""), [chosen, setChosen] = useState("");
  const [from, setFrom] = useState<"github" | "folder">("github");
  const [folder, setFolder] = useState<ChosenFolder>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    const next = await listImports(signal);
    if (!signal?.aborted) setJobs(next);
  }, []);
  const loadAgents = useCallback(async (signal?: AbortSignal) => {
    const next = await readAgents(signal);
    if (!signal?.aborted) setAgents(next);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    // Without storage the project list already says what is wrong.
    void load(controller.signal).catch(() => undefined);
    if (form) void loadAgents(controller.signal).catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [form, connections, load, loadAgents]);
  usePolling(jobs.some((job) => openImportStates.includes(job.state)), load);

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
      if (form) await loadAgents();
      changed();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const taken = new Set(jobs.filter((job) => openImportStates.includes(job.state)).map((job) => job.grantId));
  const able = agents?.enabled ? agents.grants.filter((grant) => grant.status === "active" && grant.mode !== "read") : [];
  const usable = able.filter((grant) => !taken.has(grant.id));
  const grantId = usable.some((grant) => grant.id === chosen) ? chosen : usable[0]?.id ?? "";
  const shown = jobs.filter((job) => openImportStates.includes(job.state) || job.state === "failed");
  const ready = from === "github" ? !!url.trim() : !!folder?.files.size;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || !grantId) return;
    void run(async () => {
      if (from === "github") {
        await startImport({ url, grantId });
        setUrl("");
      } else if (folder) {
        await startFolderImport(folderZip(folder), { grantId, commit: folder.commit ?? undefined, skipped: folder.leftOut.length });
        setFolder(undefined);
      }
      setCopied(false);
    });
  }

  return (
    <>
      {error && <p role="alert">{error}</p>}
      {form && (
        <form className={`${styles.card} ${styles.stack}`} onSubmit={submit} aria-label="Import from code">
          <h2>Build a design from code</h2>
          <p>Your connected agent reads the code and adds its architecture, flows and simulation scenarios to a new project.</p>
          {!agents ? <p role="status">Loading connections…</p> : !usable.length && able.length ? <p role="status">
            Your connection is busy with the import below. Keep or discard it before you start another.
          </p> : !usable.length ? <p role="status">
            No agent is connected yet. Select <strong>Connect</strong> under Your coding agent on this page.
          </p> : <>
            <fieldset className={styles.choice}>
              <legend>Where the code is</legend>
              <label><input type="radio" name="from" checked={from === "github"} onChange={() => setFrom("github")} disabled={busy} /> A public GitHub repository</label>
              <label><input type="radio" name="from" checked={from === "folder"} onChange={() => setFrom("folder")} disabled={busy} /> A folder on this computer</label>
            </fieldset>
            {from === "github"
              ? <label>Repository address<input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://github.com/owner/name" required maxLength={512} disabled={busy} /></label>
              : <FolderChoice folder={folder} chosen={setFolder} busy={busy} />}
            <label>Agent connection<select value={grantId} onChange={(event) => setChosen(event.target.value)} disabled={busy}>
              {usable.map((grant) => <option key={grant.id} value={grant.id}>{grant.label}</option>)}
            </select></label>
            <p>{from === "github" ? "SystemArch downloads the code from GitHub and never runs it."
              : "SystemArch never runs the code. What your agent reads goes to its provider, and a password written inside code is not recognised."} The agent fills the new project <strong>without asking about each change</strong>; you review it at the end.
              Text in code can try to steer an agent, so keep your agent's own approval prompts on for everything outside SystemArch.</p>
            <div><button type="submit" className={styles.primary} disabled={busy || !ready}>{!busy ? "Process" : from === "github" ? "Downloading…" : "Sending…"}</button></div>
          </>}
        </form>
      )}
      {shown.map((job) => (
        <section key={job.id} className={styles.card} aria-label={`Import of ${job.source.kind === "github" ? `${job.source.owner}/${job.source.repo}` : job.source.name}`}>
          <h2><UiIcon name="box" size={16} /> {job.projectName}</h2>
          <p>{job.source.kind === "github" ? job.source.url : `Folder ${job.source.name}`}{job.source.commit && ` · commit ${job.source.commit.slice(0, 7)}`} · {job.source.files} files read{job.source.skipped ? `, ${job.source.skipped} skipped` : ""}</p>
          {job.source.kind === "github" && <p>{job.source.license
            ? <>License: {job.source.license}</>
            : <strong className={styles.warning}>No license was found. The author may keep all rights, so check before you share this design.</strong>}</p>}
          {job.state === "waiting" && <>
            <p role="status">Waiting for your agent ({job.grantLabel}). Type this to it:</p>
            <div className={styles.prompt}>
              <code>{importPrompt}</code>
              <button type="button" onClick={() => { void navigator.clipboard.writeText(importPrompt).then(() => setCopied(true), () => setError("Copying is not allowed here. Select the text instead.")); }}>{copied ? "Copied" : "Copy"}</button>
            </div>
          </>}
          {job.state === "running" && <p role="status">Your agent is working: {job.stage ? stages[job.stage] : "Starting"}.
            {job.startedAt !== null && Date.now() - job.startedAt >= unattendedMilliseconds && " It has been two hours, so further changes need your approval under Settings, External agents."}</p>}
          {job.state === "review" && <p role="status"><strong>Ready for your review.</strong> {job.note}</p>}
          {job.state === "failed" && <p role="alert">The agent stopped: {job.note}</p>}
          {!job.connectionActive && job.state !== "failed" && <p role="alert">The connection is not active, so the agent cannot continue. Keep what is there, or discard it.</p>}
          <div className={styles.actions}>
            <a className={styles.open} href={projectPage(job.projectId)}>Open project</a>
            {job.state !== "failed" && <button type="button" disabled={busy} className={job.state === "review" ? styles.primary : undefined} onClick={() => void run(() => closeImport(job.id, "keep"))}>Keep</button>}
            <button type="button" disabled={busy} onClick={() => {
              if (window.confirm(`Discard the import of ${job.projectName}? The project is archived.`)) void run(() => closeImport(job.id, "discard"));
            }}>Discard</button>
          </div>
        </section>
      ))}
    </>
  );
}
