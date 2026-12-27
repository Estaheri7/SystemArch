import type { Branch } from "@systemarch/local-http";
import type { AgentActivity, AgentOverview } from "@systemarch/local-http/agent";
import { useEffect, useState } from "react";
import { EmptyState } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { readActivity } from "./api.js";
import { formatBytes, when } from "./text.js";

const events: Record<string, string> = {
  "integration.enable": "External agents turned on", "integration.disable": "External agents turned off",
  "connection.create": "Connection created", "connection.rotate": "New token", "connection.revoke": "Connection revoked",
  connect: "Refused an old token", preview: "Proposed changes", apply: "Applied changes", review: "Your decision",
  context: "Read", query: "Read", get: "Read", changes: "Read", schema: "Read", proposal: "Read a proposal",
  "import.create": "Import started", "import.start": "Agent began an import", "import.finish": "Import ready for review", "import.fail": "Import stopped", "import.keep": "Import kept", "import.discard": "Import discarded",
  import: "Import step", source: "Read repository files",
};
const outcome = (text: string) => text === "ok" ? "Done" : text.replaceAll("_", " ");

function Usage({ overview }: { overview: AgentOverview }) {
  return (
    <section className={styles.toolCard} aria-label="Data sent">
      <h3><UiIcon name="chart" size={18} /> Requests and data</h3>
      <p>Since {when(overview.usageSince)}. These are sizes of requests and answers, not tokens or cost. They start again with SystemArch.</p>
      {!overview.usage.length ? <p>No requests yet.</p> : <div className={styles.agentTable}><table className={styles.engineeringTable}>
        <thead><tr><th>Tool</th><th>Requests</th><th>Failed</th><th>Received</th><th>Answered</th><th>Repeated answers</th><th>Typical time</th><th>Slowest 5%</th></tr></thead>
        <tbody>{overview.usage.map((row) => <tr key={row.tool}><td>{row.tool}</td><td>{row.requests}</td><td>{row.errors}</td><td>{formatBytes(row.requestBytes)}</td><td>{formatBytes(row.responseBytes)}</td><td>{row.cacheHits}</td><td>{row.p50Ms.toFixed(1)} ms</td><td>{row.p95Ms.toFixed(1)} ms</td></tr>)}</tbody>
      </table></div>}
    </section>
  );
}

export function ActivityPage({ branch, overview }: { branch: Branch; overview: AgentOverview }) {
  const [filter, setFilter] = useState({ grantId: "", branchId: "", outcome: "" });
  const [items, setItems] = useState<AgentActivity["items"]>(), [next, setNext] = useState<number | null>(null), [error, setError] = useState("");
  async function load(before?: number, signal?: AbortSignal) {
    try {
      const page = await readActivity({ ...filter, ...(before !== undefined && { before }) }, signal);
      if (signal?.aborted) return;
      setItems((current) => before === undefined ? page.items : [...current ?? [], ...page.items]);
      setNext(page.next);
      setError("");
    } catch (cause) { if (!signal?.aborted) setError(errorMessage(cause)); }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, [filter]);
  return (
    <>
      <Usage overview={overview} />
      <div className={styles.agentFilters}>
        <label>Connection<select value={filter.grantId} onChange={(event) => setFilter({ ...filter, grantId: event.target.value })}><option value="">All</option>{overview.grants.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>From<select value={filter.branchId} onChange={(event) => setFilter({ ...filter, branchId: event.target.value })}><option value="">All projects</option><option value={branch.id}>This branch ({branch.name})</option></select></label>
        <label>Result<select value={filter.outcome} onChange={(event) => setFilter({ ...filter, outcome: event.target.value })}><option value="">All</option><option value="ok">Done</option><option value="failed">Refused or failed</option></select></label>
        <button type="button" onClick={() => void load()}>Reload</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!items ? !error && <p role="status">Loading…</p> : !items.length ? <EmptyState icon="clock" title="Nothing recorded">Changes to connections, proposals and refused requests appear here. What an agent reads is only counted above.</EmptyState> : (
        <section className={styles.toolCard} aria-label="Log"><div className={styles.agentTable}><table className={styles.engineeringTable}>
          <thead><tr><th>Time</th><th>Connection</th><th>Event</th><th>Result</th><th>Details</th></tr></thead>
          <tbody>{items.map((row) => <tr key={row.id}><td>{when(row.at)}</td><td>{row.grantLabel ?? "You"}</td><td>{events[row.event] ?? row.event}</td><td>{outcome(row.outcome)}</td><td>{row.detail}</td></tr>)}</tbody>
        </table></div></section>
      )}
      {next !== null && <div className={styles.editorActions}><button type="button" onClick={() => void load(next)}>Show older entries</button></div>}
    </>
  );
}
