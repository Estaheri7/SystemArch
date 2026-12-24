import type { Preferences, Project } from "@systemarch/local-http";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { installExample, instantiateProject } from "../exchange/api.js";
import { ImportForm } from "../exchange/ImportForm.js";
import { RestoreForm } from "../exchange/RestoreForm.js";
import { createProject, errorMessage, listProjects, projectPage, savePreferences } from "./api.js";
import styles from "./projects.module.css";

type ListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; projects: Project[]; preferences: Preferences };

export function ProjectList() {
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState(""), [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void listProjects(controller.signal).then(([projects, preferences]) => {
      if (!controller.signal.aborted) setState({ kind: "ready", projects, preferences });
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setState({ kind: "error", message: errorMessage(cause) });
    });
    return () => controller.abort();
  }, [attempt]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const project = await createProject(name, description);
      window.location.assign(projectPage(project.id));
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  async function createExample() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { packId, version, name: exampleName } = await installExample();
      const project = await instantiateProject({ packId, version, name: exampleName, bindings: {}, omitIds: [], values: {} });
      window.location.assign(projectPage(project.id));
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  async function setShowArchived(showArchived: boolean) {
    if (busy || state.kind !== "ready") return;
    setBusy(true);
    setError("");
    try {
      const preferences = await savePreferences({ showArchived });
      setState({ ...state, preferences });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const visible = state.kind === "ready"
    ? state.projects.filter((project) => state.preferences.showArchived || !project.archived)
    : [];

  return (
    <section className={`${styles.surface} ${styles.landingProjects}`} aria-labelledby="projects-heading">
      <h2 id="projects-heading">Local projects</h2>
      {state.kind === "loading" && <p role="status">Loading projects…</p>}
      {state.kind === "error" && (
        <div>
          <p role="alert">{state.message}</p>
          <button type="button" onClick={() => {
            setState({ kind: "loading" });
            setAttempt((current) => current + 1);
          }}>Retry projects</button>
        </div>
      )}
      {state.kind === "ready" && (
        <>
          <form onSubmit={create} className={styles.form}>
            <label>
              Project name
              <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={256} />
            </label>
            <label>
              Description (optional)
              <textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4096} />
            </label>
            <button type="submit" disabled={busy || !name.trim()}>Create project</button>
          </form>
          <label className={styles.checkbox}>
            <input type="checkbox" checked={state.preferences.showArchived} disabled={busy}
              onChange={(event) => { void setShowArchived(event.target.checked); }} />
            Show archived projects
          </label>
          {visible.length === 0 ? <p>No projects in this list.</p> : (
            <ul className={styles.list}>
              {visible.map((project) => (
                <li key={project.id}>
                  <a className={styles.projectTile} href={projectPage(project.id)}>
                    <span className={styles.projectTileMark} aria-hidden="true">◈</span>
                    <span><strong>{project.name}</strong>{project.description&&<small className={styles.projectSummary}>{project.description}</small>}<small>{project.archived?"Archived project":"Open workspace"}</small></span>
                    <span aria-hidden="true">→</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.editorActions}>
            <button type="button" disabled={busy} onClick={() => void createExample()}>Create the example project</button>
          </div>
          <details><summary>Import a project</summary><ImportForm /></details>
          <details><summary>Restore a full backup</summary><RestoreForm /></details>
          {busy && <p role="status">Saving…</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
