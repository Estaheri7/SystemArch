import type { ArchitectureDocument } from "@systemarch/domain";
import type { Branch, Project, Revision } from "@systemarch/local-http";
import { useCallback, useEffect, useState } from "react";
import { errorMessage, projectPage, readRevision } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { createBranch, readHistory, restoreRevision, saveRevision } from "./api.js";
import { ChangeList } from "./ChangeList.js";
import { MergeForm } from "./MergeForm.js";

type Commands = ReturnType<typeof useBranchCommands>;
const working = "working";

export function HistoryPanel({ project, branch, commands, close }: { project: Project; branch: Branch; commands: Commands; close: () => void }) {
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [page, setPage] = useState<"revisions" | "compare" | "merge">("revisions");
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [forkName, setForkName] = useState("");
  const [selectedId, setSelectedId] = useState<string>();
  const { workingVersion } = commands.working;

  const reload = useCallback(async (signal?: AbortSignal) => {
    const [nextRevisions, nextBranches] = await readHistory(project.id, signal);
    if (signal?.aborted) return;
    setRevisions(nextRevisions);
    setBranches(nextBranches);
  }, [project.id]);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) setFeedback({ error: true, message: errorMessage(error) });
    });
    return () => controller.abort();
  }, [reload, workingVersion]);

  async function run(action: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      await action();
      await reload();
      setFeedback({ error: false, message });
    } catch (error) {
      setFeedback({ error: true, message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  const current = branches.find(({ id }) => id === branch.id);
  const selected = revisions.find(({ id }) => id === selectedId);
  return (
    <section className={styles.engineeringWorkspace} aria-label="History and branches">
      <header className={styles.engineeringHeader}>
        <h2>History and branches</h2>
        <div className={styles.editorActions}>
          {(["revisions", "compare", "merge"] as const).map((name) => (
            <button key={name} type="button" aria-pressed={page === name} onClick={() => setPage(name)}>
              {name === "revisions" ? "Revisions" : name === "compare" ? "Compare" : "Merge"}
            </button>
          ))}
          <button type="button" onClick={close}>Close</button>
        </div>
      </header>
      <div className={styles.engineeringGrid}>
        <aside className={styles.engineeringList} aria-label="Branches">
          <h3>Branches</h3>
          <div className={styles.engineeringListItems}>
            {branches.map((entry) => (
              <a key={entry.id} href={projectPage(project.id, entry.id)} aria-current={entry.id === branch.id ? "true" : undefined}>
                {entry.name}
                <small>{entry.id === branch.id ? "Open · " : ""}{entry.dirty ? "changes since last revision" : "matches last revision"}</small>
              </a>
            ))}
          </div>
          <form className={styles.form} onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await saveRevision(project.id, branch.id, workingVersion, label, note);
              setLabel("");
              setNote("");
            }, "Revision saved.");
          }}>
            <h3>Save a revision</h3>
            <small>{current && !current.dirty ? "The branch matches its last revision." : "The branch has changes that no revision holds yet."}</small>
            <label>Name<input value={label} required maxLength={256} onChange={(event) => setLabel(event.target.value)} /></label>
            <label>Note<textarea rows={3} maxLength={16_384} value={note} onChange={(event) => setNote(event.target.value)} /></label>
            <button type="submit" disabled={busy || !label.trim()}>Save revision</button>
          </form>
          {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
        </aside>
        <div className={styles.engineeringMain}>
          {page === "revisions" && (
            <div className={styles.engineeringDetail}>
              <h2>Saved revisions</h2>
              {!revisions.length && <p>No revisions yet. Save one to keep a named, unchangeable copy of this branch.</p>}
              <div className={styles.engineeringListItems}>
                {revisions.map((revision) => (
                  <button key={revision.id} type="button" aria-pressed={revision.id === selectedId} onClick={() => setSelectedId(revision.id)}>
                    <strong>{revision.label}</strong>
                    <small>{revision.kind} · {new Date(revision.createdAt).toLocaleString()} · {revision.id.slice(0, 8)}
                      {branches.filter(({ headRevisionId }) => headRevisionId === revision.id).map(({ name }) => ` · latest on ${name}`)}</small>
                  </button>
                ))}
              </div>
              {selected && (
                <section className={styles.engineeringSection}>
                  <h3>{selected.label}</h3>
                  {selected.note && <p>{selected.note}</p>}
                  <dl className={styles.identity}>
                    <dt>Parents</dt>
                    <dd>{selected.parents.map((id) => revisions.find((entry) => entry.id === id)?.label ?? id).join(", ") || "None"}</dd>
                    <dt>Model hash</dt><dd><code>{selected.semanticHash}</code></dd>
                    <dt>Layout hash</dt><dd><code>{selected.presentationHash}</code></dd>
                  </dl>
                  <div className={styles.editorActions}>
                    <a href={projectPage(project.id, branch.id, selected.id)}>Open read-only</a>
                    <button type="button" disabled={busy} onClick={() => {
                      if (!window.confirm(`Restore “${selected.label}” on ${branch.name}? The current state is saved as a recovery revision first.`)) return;
                      void run(async () => {
                        await restoreRevision(project.id, branch.id, workingVersion, selected.id);
                        await commands.refresh();
                      }, "Revision restored. The previous state is kept as a recovery revision.");
                    }}>Restore on {branch.name}</button>
                  </div>
                  <form className={styles.form} onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                      const created = await createBranch(project.id, forkName, selected.id);
                      window.location.assign(projectPage(project.id, created.id));
                    }, "Branch created.");
                  }}>
                    <label>New branch from this revision<input value={forkName} required maxLength={256} onChange={(event) => setForkName(event.target.value)} /></label>
                    <button type="submit" disabled={busy || !forkName.trim()}>Create and open branch</button>
                  </form>
                </section>
              )}
            </div>
          )}
          {page === "compare" && <Compare projectId={project.id} revisions={revisions} current={commands.working.state} />}
          {page === "merge" && (
            <MergeForm projectId={project.id} target={branch} branches={branches} revisions={revisions} merged={async () => {
              await commands.refresh();
              await reload();
            }} />
          )}
        </div>
      </div>
    </section>
  );
}

function Compare({ projectId, revisions, current }: { projectId: string; revisions: Revision[]; current: ArchitectureDocument }) {
  const [sides, setSides] = useState({ before: "", after: working });
  const [loaded, setLoaded] = useState<{ before: ArchitectureDocument; after: ArchitectureDocument }>();
  const [error, setError] = useState("");

  useEffect(() => {
    setLoaded(undefined);
    setError("");
    if (!sides.before || !sides.after) return;
    const controller = new AbortController();
    const load = async (id: string) => id === working ? current : (await readRevision(projectId, id, controller.signal)).state;
    void Promise.all([load(sides.before), load(sides.after)]).then(([before, after]) => {
      if (!controller.signal.aborted) setLoaded({ before, after });
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    });
    return () => controller.abort();
  }, [projectId, sides, current]);

  return (
    <div className={styles.engineeringDetail}>
      <h2>Compare</h2>
      <div className={styles.engineeringTwo}>
        {(["before", "after"] as const).map((side) => (
          <label key={side}>{side === "before" ? "Before" : "After"}
            <select value={sides[side]} onChange={(event) => setSides({ ...sides, [side]: event.target.value })}>
              <option value="">Select</option>
              <option value={working}>Current working state</option>
              {revisions.map(({ id, label }) => <option key={id} value={id}>{label} · {id.slice(0, 8)}</option>)}
            </select>
          </label>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {loaded && <ChangeList before={loaded.before} after={loaded.after} />}
    </div>
  );
}
