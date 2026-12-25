import type { ArchitectureDocument } from "@systemarch/domain";
import type { Branch, Project, Revision } from "@systemarch/local-http";
import { useCallback, useEffect, useState } from "react";
import { errorMessage, projectPage, readRevision } from "../projects/api.js";
import { EmptyState, ToolShell } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { createBranch, readHistory, restoreRevision, saveRevision } from "./api.js";
import { ChangeList } from "./ChangeList.js";
import { MergeForm } from "./MergeForm.js";

type Commands = ReturnType<typeof useBranchCommands>;
const working = "working";
const pages = {
  revisions: { label: "Revisions", icon: "clock", intro: "Saved moments you can look at or go back to at any time." },
  compare: { label: "Compare", icon: "eye", intro: "See what changed between two moments." },
  merge: { label: "Merge", icon: "branch", intro: "Bring the changes of another branch into this one." },
} as const;
const kinds: Record<Revision["kind"], string> = { named: "Saved by you", recovery: "Automatic copy", merge: "Merge", import: "Import", snapshot: "Kept for a simulation run" };

export function HistoryPanel({ project, branch, commands, close }: { project: Project; branch: Branch; commands: Commands; close: () => void }) {
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [page, setPage] = useState<keyof typeof pages>("revisions");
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
    <ToolShell title="History" pages={pages} page={page} choose={setPage} close={close} aside={<>
      <section className={styles.toolCard}>
          <form className={styles.form} onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await saveRevision(project.id, branch.id, workingVersion, label, note);
              setLabel("");
              setNote("");
            }, "Revision saved.");
          }}>
            <h3><UiIcon name="clock" size={18} /> Save this moment</h3>
            <small>{current && !current.dirty ? "Everything is in your last revision." : "You have changes that no revision holds yet."}</small>
            <label>Name<input value={label} required placeholder="For example: First draft" maxLength={256} onChange={(event) => setLabel(event.target.value)} /></label>
            <label>Note (optional)<textarea rows={3} maxLength={16_384} value={note} onChange={(event) => setNote(event.target.value)} /></label>
            <button type="submit" className={styles.primaryAction} disabled={busy || !label.trim()}>Save revision</button>
          </form>
        {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
      </section>
      <section className={styles.toolCard} aria-label="Branches">
        <h3><UiIcon name="branch" size={18} /> Branches</h3>
        <div className={styles.toolLinks}>
          {branches.map((entry) => (
            <a key={entry.id} href={projectPage(project.id, entry.id)} aria-current={entry.id === branch.id ? "true" : undefined}>
              <strong>{entry.name}</strong><small>{entry.id === branch.id ? "Open now" : entry.dirty ? "Changed since its last revision" : "Up to date"}</small>
            </a>
          ))}
        </div>
        <small>To try an idea without touching this branch, select a revision and start a new branch from it.</small>
      </section>
    </>}>
          {page === "revisions" && (
            <>
              {!revisions.length && <EmptyState icon="clock" title="No revisions yet">Give the current design a name and save it. You can come back to it whenever you want.</EmptyState>}
              <div className={styles.timeline}>
                {revisions.map((revision) => (
                  <button key={revision.id} type="button" aria-pressed={revision.id === selectedId} onClick={() => setSelectedId(revision.id)}>
                    <strong>{revision.label}</strong>
                    <small>{kinds[revision.kind]} · {new Date(revision.createdAt).toLocaleString()}
                      {branches.filter(({ headRevisionId }) => headRevisionId === revision.id).map(({ name }) => ` · latest on ${name}`)}</small>
                  </button>
                ))}
              </div>
              {selected && (
                <section className={styles.toolCard}>
                  <h3>{selected.label}</h3>
                  {selected.note && <p>{selected.note}</p>}
                  <details><summary>Technical details</summary><dl className={styles.identity}>
                    <dt>Based on</dt>
                    <dd>{selected.parents.map((id) => revisions.find((entry) => entry.id === id)?.label ?? id).join(", ") || "None"}</dd>
                    <dt>Model hash</dt><dd><code>{selected.semanticHash}</code></dd>
                    <dt>Layout hash</dt><dd><code>{selected.presentationHash}</code></dd>
                  </dl></details>
                  <div className={styles.editorActions}>
                    <a className={styles.buttonLink} href={projectPage(project.id, branch.id, selected.id)}><UiIcon name="eye" size={15} /> Look at it</a>
                    <button type="button" disabled={busy} onClick={() => {
                      if (!window.confirm(`Restore “${selected.label}” on ${branch.name}? The current state is saved as a recovery revision first.`)) return;
                      void run(async () => {
                        await restoreRevision(project.id, branch.id, workingVersion, selected.id);
                        await commands.refresh();
                      }, "Revision restored. The previous state is kept as a recovery revision.");
                    }}>Go back to this</button>
                  </div>
                  <form className={styles.form} onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                      const created = await createBranch(project.id, forkName, selected.id);
                      window.location.assign(projectPage(project.id, created.id));
                    }, "Branch created.");
                  }}>
                    <label>Start a new branch from here<input value={forkName} required placeholder="Branch name" maxLength={256} onChange={(event) => setForkName(event.target.value)} /></label>
                    <button type="submit" disabled={busy || !forkName.trim()}>Create and open branch</button>
                  </form>
                </section>
              )}
            </>
          )}
          {page === "compare" && <Compare projectId={project.id} revisions={revisions} current={commands.working.state} />}
          {page === "merge" && (
            <MergeForm projectId={project.id} target={branch} branches={branches} revisions={revisions} merged={async () => {
              await commands.refresh();
              await reload();
            }} />
          )}
    </ToolShell>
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
    <>
      <div className={`${styles.engineeringTwo} ${styles.toolCard}`}>
        {(["before", "after"] as const).map((side) => (
          <label key={side}>{side === "before" ? "Before" : "After"}
            <select value={sides[side]} onChange={(event) => setSides({ ...sides, [side]: event.target.value })}>
              <option value="">Select</option>
              <option value={working}>The design as it is now</option>
              {revisions.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {loaded && <ChangeList before={loaded.before} after={loaded.after} />}
    </>
  );
}
