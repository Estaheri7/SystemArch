import type { TraceRef } from "@systemarch/domain";
import { isFinished } from "@systemarch/local-http";
import type { Branch, Project, RunSummary } from "@systemarch/local-http";
import { useCallback, useEffect, useState } from "react";
import { ToolShell } from "../../components/ToolShell.js";
import { useSemanticHash } from "../analysis/shared.js";
import { errorMessage } from "../projects/api.js";
import type { CanvasOverlay } from "../projects/canvas-overlay.js";
import { mayDiscardDraft } from "../projects/unsaved-draft.js";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { readRuns } from "./api.js";
import { ChecksPage } from "./ChecksPage.js";
import { RunsPage } from "./RunsPage.js";
import type { ReplaySpec } from "./playback/playback.js";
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
  showReplay: (spec: ReplaySpec) => void;
  openRun: (id: string) => void;
  createFlow: () => void;
}
const pages = {
  scenarios: { label: "Scenarios", icon: "flow", intro: "Describe what should happen: follow one path through a flow, or send many requests at once." },
  runs: { label: "Runs", icon: "play", intro: "Results of your load scenarios. Select two or more to compare them." },
  checks: { label: "Checks", icon: "check", intro: "Shows whether your requirements hold in the latest runs of the current design." },
} as const;
type PageName = keyof typeof pages;

export function SimulationPanel({ project, branch, commands, close, navigate, showOverlay, showReplay, createFlow }: Pick<SimulationProps, "project" | "branch" | "commands" | "navigate" | "showOverlay" | "showReplay" | "createFlow"> & { close: () => void }) {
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

  const shared: SimulationProps = { project, branch, commands, runs, setRuns, reload, semanticHash, navigate, showOverlay, showReplay, createFlow, openRun: (id) => { setSelected(id); setPage("runs"); } };
  return (
    <ToolShell title="Simulate" pages={pages} page={page} choose={(name) => { if (name !== page && mayDiscardDraft()) setPage(name); }} close={close}
      note="A simulation calculates the consequences of your assumptions. It does not measure or predict a real system.">
      {error && <p role="alert">{error} <button type="button" onClick={reload}>Retry</button></p>}
      {page === "scenarios" && <ScenariosPage {...shared} />}
      {page === "runs" && <RunsPage {...shared} selected={selected} select={setSelected} />}
      {page === "checks" && <ChecksPage {...shared} />}
    </ToolShell>
  );
}
