import type { Project } from "@systemarch/local-http";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { archiveProject, duplicateProject, errorMessage, openProject, projectPage, readProject, renameProject } from "./api.js";
import { StructuralEditor } from "./StructuralEditor.js";
import { ScopeEditor } from "./ScopeEditor.js";
import { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

type OpenProject = Awaited<ReturnType<typeof openProject>>;

export function ProjectWorkspace({ id }: { id: string }) {
  const [opened, setOpened] = useState<OpenProject>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);

  function reload() {
    setOpened(undefined);
    setFailure("");
    setAttempt((current) => current + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    void openProject(id, controller.signal).then((project) => {
      if (!controller.signal.aborted) setOpened(project);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure(errorMessage(error));
    });
    return () => controller.abort();
  }, [id, attempt]);

  return (
    <main className={styles.workspace}>
      <nav aria-label="Project navigation"><a href="/">All projects</a></nav>
      {opened ? <ProjectDetails opened={opened} /> : (
        <section className={styles.surface}>
          <h1>Project workspace</h1>
          {failure ? (
            <>
              <p role="alert">{failure}</p>
              <button type="button" onClick={reload}>Retry project</button>
            </>
          ) : <p role="status">Opening project…</p>}
        </section>
      )}
    </main>
  );
}

function ProjectDetails({ opened }: { opened: OpenProject }) {
  const [project, setProject] = useState(opened.project);
  const [name, setName] = useState(project.name);
  const [copyName, setCopyName] = useState(project.name.length <= 249 ? `${project.name} (copy)` : "");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "updated" | "error"; message: string }>();

  async function change(action: () => Promise<Project>, message: string) {
    if (busy) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      setProject(await action());
      setFeedback({ kind: "updated", message });
    } catch (error) {
      setFeedback({ kind: "error", message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function copy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !copyName.trim()) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const duplicate = await duplicateProject(project.id, project.metaVersion, copyName);
      window.location.assign(projectPage(duplicate.id));
    } catch (error) {
      setFeedback({ kind: "error", message: errorMessage(error) });
      setBusy(false);
    }
  }

  const { branch } = opened;
  const [mode,setMode]=useState<"build"|"explore">("build");
  const branchCommands = useBranchCommands(project.id, branch.id, opened.working);
  const commands = { ...branchCommands,
    dispatch: (intent:Parameters<typeof branchCommands.dispatch>[0]) => mode==="build"?branchCommands.dispatch(intent):undefined,
    retry: () => mode==="build"?branchCommands.retry():undefined,
  };
  const { working } = commands;
  return (
    <>
      <header className={styles.surface}>
        <h1>{project.name}</h1>
        {project.archived && <p>Archived</p>}
        {project.description && <p>{project.description}</p>}
        <dl className={styles.identity}>
          <dt>Project ID</dt><dd><code>{project.id}</code></dd>
          <dt>Branch</dt><dd>{branch.name}</dd>
          <dt>Root scope ID</dt><dd><code>{working.state.semantic.rootScopeId}</code></dd>
          <dt>Working version</dt><dd>{working.workingVersion}</dd>
          <dt>Metadata version</dt><dd>{project.metaVersion}</dd>
        </dl>
      </header>
      <section className={styles.surface} aria-labelledby="project-actions">
        <h2 id="project-actions">Project settings</h2>
        <form className={styles.form} onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim() || name.trim() === project.name) return;
          void change(() => renameProject(project.id, project.metaVersion, name), "Project renamed.");
        }}>
          <label>
            Project name
            <input value={name} maxLength={256} required onChange={(event) => setName(event.target.value)} />
          </label>
          <button type="submit" disabled={busy || !name.trim() || name.trim() === project.name}>Rename</button>
        </form>
        <form className={styles.form} onSubmit={copy}>
          <label>
            Name for duplicate
            <input value={copyName} maxLength={256} required onChange={(event) => setCopyName(event.target.value)} />
          </label>
          <button type="submit" disabled={busy || !copyName.trim()}>Duplicate project</button>
        </form>
        <button type="button" disabled={busy} onClick={() => {
          void change(() => archiveProject(project.id, project.metaVersion, !project.archived),
            project.archived ? "Project restored." : "Project archived.");
        }}>{project.archived ? "Restore project" : "Archive project"}</button>
        {busy && <p role="status">Saving…</p>}
        {feedback && (
          <p role={feedback.kind === "error" ? "alert" : "status"}>{feedback.message}</p>
        )}
        {feedback?.kind === "error" && <button type="button" onClick={() => {
          void change(async () => {
            const refreshed = await readProject(project.id);
            setName(refreshed.name);
            return refreshed;
          }, "Project settings reloaded.");
        }}>Reload project settings</button>}
      </section>
      <ScopeEditor commands={commands} readOnly={mode==="explore"} />
      <StructuralEditor commands={commands} mode={mode} setMode={setMode} />
      <section className={styles.surface} aria-labelledby="working-model">
        <h2 id="working-model">Saved working model</h2>
        <div className={styles.modelGrid}>
          <section><h3>Semantic model</h3><pre>{JSON.stringify(working.state.semantic, null, 2)}</pre></section>
          <section><h3>Presentation</h3><pre>{JSON.stringify(working.state.presentation, null, 2)}</pre></section>
        </div>
      </section>
    </>
  );
}
