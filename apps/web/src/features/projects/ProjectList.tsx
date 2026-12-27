import { sampleProjectId } from "@systemarch/local-http";
import type { Preferences, Project } from "@systemarch/local-http";
import { useEffect, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { ConnectAgent } from "../agents/ConnectAgent.js";
import { ImportForm } from "../exchange/ImportForm.js";
import { RestoreForm } from "../exchange/RestoreForm.js";
import { GitHubImport } from "../imports/GitHubImport.js";
import { createProject, errorMessage, listProjects, openSampleProject, projectPage, savePreferences } from "./api.js";
import { skinOf } from "@systemarch/interchange/render";
import { skinImage } from "../../components/ComponentArt.js";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../../styles/landing.module.css";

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
  const [panel, setPanel] = useState<"create" | "open" | "github" | "none">();
  const [connections, setConnections] = useState(0);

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

  async function openSample() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      window.location.assign(projectPage((await openSampleProject()).id));
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  /** The sample's card does the same as the button, so that an older sample gets its new parts. A new tab opens it as it is. */
  function openCard(event: MouseEvent, { id, archived }: { id: string; archived: boolean }) {
    if (id !== sampleProjectId || archived || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    void openSample();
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

  if (state.kind === "loading") return <p role="status">Loading projects…</p>;
  if (state.kind === "error") return <div className={styles.offline}><p role="alert">{state.message}</p>
    <button type="button" onClick={() => { setState({ kind: "loading" }); setAttempt((current) => current + 1); }}>Retry</button></div>;

  const archived = state.projects.filter((project) => project.archived).length, empty = !state.projects.length, first = state.projects.every(({ id }) => id === sampleProjectId), creating = panel === "create" || empty && !panel;
  const toggle = (next: "create" | "open" | "github") => setPanel(panel === next ? "none" : next);
  return (
    <section aria-labelledby="projects-heading">
      <div className={styles.hero}>
        <div>
          <h1 id="projects-heading">{first ? "Design your first system" : "Your projects"}</h1>
          <p>{!first ? "Everything here stays on this computer." : `${empty ? "" : "Look around in the sample below, or start your own. "}Build an architecture from ready-made components, in 3D or as a diagram. Everything stays on this computer.`}</p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} aria-expanded={creating} onClick={() => empty && !panel ? setPanel("none") : toggle("create")}><UiIcon name="plus" size={16} /> New project</button>
          <button type="button" disabled={busy} onClick={() => void openSample()}><UiIcon name="box" size={16} /> Open the sample</button>
          <button type="button" aria-expanded={panel === "open"} onClick={() => toggle("open")}><UiIcon name="upload" size={16} /> Open a file</button>
          <button type="button" aria-expanded={panel === "github"} onClick={() => toggle("github")}><UiIcon name="code" size={16} /> From GitHub</button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Working…</p>}
      {creating && (
        <form onSubmit={create} className={styles.card}>
          <label>Name<input autoFocus value={name} placeholder="For example: Online shop" onChange={(event) => setName(event.target.value)} required maxLength={256} /></label>
          <label>Description (optional)<input value={description} placeholder="What the system is for" onChange={(event) => setDescription(event.target.value)} maxLength={4096} /></label>
          <button type="submit" className={styles.primary} disabled={busy || !name.trim()}>Create project</button>
        </form>
      )}
      {panel === "open" && (
        <div className={styles.pair}>
          <div className={styles.card}><h2>Import a project</h2><p>A project file or a project folder from another computer.</p><ImportForm /></div>
          <div className={styles.card}><h2>Restore a backup</h2><p>Brings back a project with its whole history. Nothing here is replaced.</p><RestoreForm /></div>
        </div>
      )}
      <GitHubImport form={panel === "github"} connections={connections} changed={() => setAttempt((current) => current + 1)} />
      <ConnectAgent changed={() => setConnections((current) => current + 1)} />
      {!empty && !visible.length && <p>All projects are archived.</p>}
      <ul className={styles.grid}>
        {visible.map((project) => (
          <li key={project.id}>
            <a className={styles.project} href={projectPage(project.id)} onClick={(event) => openCard(event, project)}>
              <span className={styles.art} aria-hidden="true">{pictures(project.id).map((slug) => <img key={slug} src={skinImage(skinOf({ category: "", definitionId: `systemarch.core/${slug}` }))} alt="" width={78} height={78} />)}</span>
              <span className={styles.copy}><strong>{project.name}</strong><small>{project.description || "No description"}</small></span>
              {(project.archived || project.id === sampleProjectId) && <span className={styles.tag}>{project.archived ? "Archived" : "Sample"}</span>}
            </a>
          </li>
        ))}
      </ul>
      {archived > 0 && <label className={styles.archived}>
        <input type="checkbox" checked={state.preferences.showArchived} disabled={busy} onChange={(event) => { void setShowArchived(event.target.checked); }} />
        Show archived projects ({archived})
      </label>}
    </section>
  );
}

const sets = [["web-client", "service", "relational-db"], ["mobile-client", "api-gateway", "cache"], ["queue", "worker", "object-store"], ["python-service", "vector-search", "modeled-agent"], ["cdn", "node-service", "search"], ["identity-provider", "vault", "firewall"]];
/** Every project keeps its own picture. It only helps to recognize the project and says nothing about its content. */
const pictures = (id: string) => id === sampleProjectId ? ["web-client", "node-service", "sqlite"] : sets[[...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % sets.length]!;
