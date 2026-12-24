import type { TraceRef } from "@systemarch/domain";
import { isFinished } from "@systemarch/local-http";
import type { Branch, Project, RunSummary } from "@systemarch/local-http";
import { useCallback, useEffect, useState } from "react";
import { useSemanticHash } from "../analysis/shared.js";
import { errorMessage } from "../projects/api.js";
import type { CanvasOverlay } from "../projects/canvas-overlay.js";
import styles from "../projects/projects.module.css";
import { mayDiscardDraft } from "../projects/unsaved-draft.js";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { readRuns } from "./api.js";
import { ChecksPage } from "./ChecksPage.js";
import { RunsPage } from "./RunsPage.js";
import { ScenariosPage } from "./ScenariosPage.js";

export interface SimulationProps {
  project: Project;
  branch: Branch;
  commands: ReturnType<typeof useBranchCommands>;
  runs: RunSummary[] | undefined;
  setRuns: (runs: RunSummary[]) => void;
  reload: () => void;
  semanticHash: string;
  navigate: (ref: TraceRef) => void;
  showOverlay: (overlay: CanvasOverlay) => void;
  openRun: (id: string) => void;
}
const pages = { scenarios: "Scenarios", runs: "Runs", checks: "Checks" };
type PageName = keyof typeof pages;

export function SimulationPanel({ project, branch, commands, close, navigate, showOverlay }: Pick<SimulationProps, "project" | "branch" | "commands" | "navigate" | "showOverlay"> & { close: () => void }) {
  const [page, setPage] = useState<PageName>("scenarios");
  const [runs, setRuns] = useState<RunSummary[]>();
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState("");
  const semanticHash = useSemanticHash(commands.working.state);
  const reload = useCallback(() => {
    void readRuns(project.id).then((next) => { setRuns(next); setError(""); }).catch((cause: unknown) => setError(errorMessage(cause)));
  }, [project.id]);
  useEffect(reload, [reload]);
  const waiting = runs?.some(({ status }) => !isFinished(status));
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(reload, 1_000);
    return () => window.clearInterval(timer);
  }, [waiting, reload]);

  const shared: SimulationProps = { project, branch, commands, runs, setRuns, reload, semanticHash, navigate, showOverlay, openRun: (id) => { setSelected(id); setPage("runs"); } };
  return (
    <section className={styles.engineeringWorkspace} aria-label="Simulation">
      <header className={styles.engineeringHeader}>
        <h2>Simulate</h2>
        <div className={styles.editorActions}>
          {(Object.keys(pages) as PageName[]).map((name) => <button key={name} type="button" aria-pressed={page === name} onClick={() => { if (name !== page && mayDiscardDraft()) setPage(name); }}>{pages[name]}</button>)}
          <button type="button" onClick={close}>Close</button>
        </div>
      </header>
      <div className={styles.engineeringMain}>
        <div className={styles.engineeringDetail}>
          {error && <p role="alert">{error} <button type="button" onClick={reload}>Retry</button></p>}
          {page === "scenarios" && <ScenariosPage {...shared} />}
          {page === "runs" && <RunsPage {...shared} selected={selected} select={setSelected} />}
          {page === "checks" && <ChecksPage {...shared} />}
          <small>A simulation calculates the consequences of your assumptions. It does not measure or predict a real system.</small>
        </div>
      </div>
    </section>
  );
}
