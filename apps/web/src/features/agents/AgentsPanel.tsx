import type { Branch, Project } from "@systemarch/local-http";
import type { AgentOverview } from "@systemarch/local-http/agent";
import type { TraceRef } from "@systemarch/domain";
import { useState } from "react";
import { ToolShell } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { mayDiscardDraft } from "../projects/unsaved-draft.js";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { ActivityPage } from "./ActivityPage.js";
import { readAgents, setAgentsEnabled } from "./api.js";
import { ConnectionsPage } from "./ConnectionsPage.js";
import { usePolling } from "./polling.js";
import { ProposalsPage } from "./ProposalsPage.js";
import { plural } from "./text.js";

const pages = {
  connections: { label: "Connections", icon: "plug", intro: "Let a coding agent on this computer, such as Claude Code or Codex, work with this design." },
  proposals: { label: "Proposals", icon: "check", intro: "Changes that agents ask for. Read them exactly as they would be saved, then decide." },
  activity: { label: "Activity", icon: "clock", intro: "What connected agents did, and how much data they asked for." },
} as const;

/** What the workspace knows about external agents. It repeats the small request only while the feature is on or its page is open. */
export function useAgents(watch: boolean) {
  const [overview, setOverview] = useState<AgentOverview>();
  const [problem, setProblem] = useState("");
  const reload = async (signal?: AbortSignal) => {
    try {
      const next = await readAgents(signal);
      if (signal?.aborted) return;
      setOverview(next);
      setProblem("");
    } catch (error) {
      if (!signal?.aborted) setProblem(errorMessage(error));
      throw error;
    }
  };
  usePolling(watch, reload);
  return { overview, problem, reload: () => reload().catch(() => undefined), setOverview };
}
export type Agents = ReturnType<typeof useAgents>;

export function AgentsPanel({ project, branch, commands, agents, close, navigate }: {
  project: Project; branch: Branch; commands: ReturnType<typeof useBranchCommands>; agents: Agents; close: () => void; navigate: (ref: TraceRef) => void;
}) {
  const [page, setPage] = useState<keyof typeof pages>(() => agents.overview?.pending ? "proposals" : "connections");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const { overview, problem } = agents;

  async function toggle(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { agents.setOverview(await setAgentsEnabled(enabled)); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }

  const aside = <>
    <section className={styles.toolCard}>
      <h3><UiIcon name="plug" size={18} /> External agents</h3>
      {overview ? <>
        <label className={styles.checkbox}>
          <input type="checkbox" role="switch" checked={overview.enabled} disabled={busy || (!overview.available && !overview.enabled)} onChange={(event) => void toggle(event.target.checked)} />
          <span>{overview.enabled ? "Turned on" : "Turned off"}</span>
        </label>
        <p>{overview.enabled ? "Active connections can reach SystemArch while it is running. Turning this off also denies open proposals." : "No agent can read or change anything. Existing connections stay saved."}</p>
        {!overview.available && <p role="alert">SystemArch has to listen on 127.0.0.1 only. Agents stay turned off.</p>}
        {overview.pending > 0 && <p><button type="button" onClick={() => { if (mayDiscardDraft()) setPage("proposals"); }}>{plural(overview.pending, "open proposal")} in all projects</button></p>}
      </> : <p role="status">{problem || "Loading…"}</p>}
      {(error || (overview && problem)) && <p role="alert">{error || problem}</p>}
    </section>
    {page === "connections" && <section className={styles.toolCard}>
      <h3><UiIcon name="info" size={18} /> Good to know</h3>
      <ul className={styles.agentFacts}>
        <li>Your agent may send what it reads here to its own model provider.</li>
        <li>A connection limits what the agent can do through SystemArch. It does not limit the files or programs that the agent can use on this computer.</li>
        <li>SystemArch only listens on this computer and never calls a model itself.</li>
      </ul>
    </section>}
  </>;

  return (
    <ToolShell title="External agents" pages={pages} page={page} choose={(next) => { if (next !== page && mayDiscardDraft()) setPage(next); }} close={close} aside={aside}>
      {overview && page === "connections" && <ConnectionsPage project={project} branch={branch} overview={overview} reload={agents.reload} />}
      {overview && page === "proposals" && <ProposalsPage branch={branch} commands={commands} overview={overview} reload={agents.reload} navigate={navigate} />}
      {overview && page === "activity" && <ActivityPage branch={branch} overview={overview} />}
    </ToolShell>
  );
}
