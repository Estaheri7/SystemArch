import { resolveTraceRef, traceRefSchema } from "@systemarch/domain";
import type { ArchitectureDocument, TraceRef } from "@systemarch/domain";
import type { Branch } from "@systemarch/local-http";
import type { AgentOverview, AgentProposal, ProposalChange, ProposalState } from "@systemarch/local-http/agent";
import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import { errorMessage, projectPage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { decideProposal, listProposals, readProposal } from "./api.js";
import type { Decision } from "./api.js";
import { usePolling } from "./polling.js";
import { exactValue, isOpen, plural, proposalStateLabels, visibleText, when } from "./text.js";

type Commands = ReturnType<typeof useBranchCommands>;
const risks = { additive: "Only adds new items", change: "Changes existing items", destructive: "Removes or clears existing content" };
const changeLabels = { added: "Added", changed: "Changed", removed: "Removed" };
const summaryText = ({ summary: { added, changed, removed } }: AgentProposal) => [added && `${added} added`, changed && `${changed} changed`, removed && `${removed} removed`].filter(Boolean).join(", ");

const uuids = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
/** Names for the IDs that occur in values, from the open design and from the proposal itself. */
function namesOf({ semantic }: ArchitectureDocument, changes: readonly ProposalChange[]) {
  const names = new Map<string, string>();
  const add = (kind: string, id: string, name: string | undefined) => { if (name && !names.has(id)) names.set(id, `${kind} ${name}`); };
  for (const { id, name } of Object.values(semantic.scopes)) add("scope", id, name);
  for (const { id, name } of Object.values(semantic.components)) add("component", id, name);
  for (const { id, name } of Object.values(semantic.interfaces ?? {})) add("interface", id, name);
  for (const { id, label, kind } of Object.values(semantic.relationships ?? {})) add("relationship", id, label || kind);
  for (const { id, title, kind } of Object.values(semantic.artifacts ?? {})) add(kind, id, title);
  for (const { id, name, kind, field } of changes) if (field === undefined) add(kind, id, name);
  return names;
}

function Change({ change, names, open }: { change: ProposalChange; names: ReadonlyMap<string, string>; open?: (() => void) | undefined }) {
  const mentioned = [...new Set(JSON.stringify([change.before ?? null, change.after ?? null]).match(uuids) ?? [])].filter((id) => id !== change.id && names.has(id));
  const value = (title: string, content: unknown) => <div><small>{title}</small><pre dir="auto" tabIndex={0}>{content === undefined ? "Not present" : exactValue(content)}</pre></div>;
  return (
    <section className={styles.agentChange} data-change={change.change}>
      <header><strong>{changeLabels[change.change]}</strong><span>{change.kind} <bdi>{visibleText(change.name)}</bdi>{change.field && <> · <code>{change.field}</code></>}</span>
        {open && <button type="button" onClick={open}>Show in design</button>}</header>
      <div className={change.change === "changed" ? styles.engineeringTwo : undefined}>
        {change.change !== "added" && value("Before", change.before)}
        {change.change !== "removed" && value("After", change.after)}
      </div>
      <details><summary>ID</summary><code>{change.id}</code></details>
      {mentioned.length > 0 && <ul className={styles.agentFacts} aria-label="Items named in this change">{mentioned.map((id) => <li key={id}><code>{id}</code> is {visibleText(names.get(id)!)}</li>)}</ul>}
    </section>
  );
}

function Review({ shown, branch, commands, enabled, back, decided, navigate }: {
  shown: AgentProposal; branch: Branch; commands: Commands; enabled: boolean; back: () => void; decided: (proposal: AgentProposal) => void; navigate: (ref: TraceRef) => void;
}) {
  const [changes, setChanges] = useState<ProposalChange[]>([]), [next, setNext] = useState<number | null>(0);
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const { id, digest, state, summary, receipt } = shown;
  useEffect(() => { heading.current?.focus(); }, [id]);
  // Every page is loaded, so that a decision never covers something that was not listed.
  useEffect(() => {
    if (next === null) return;
    const controller = new AbortController();
    void readProposal(id, next, controller.signal).then((page) => {
      if (controller.signal.aborted) return;
      if (page.proposal.digest !== digest) throw new Error("This proposal changed. Go back and open it again.");
      setChanges((current) => [...current.slice(0, next), ...page.changes]);
      setNext(page.next);
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [id, digest, next, attempt]);

  const complete = next === null && changes.length === summary.total, open = isOpen(state), here = shown.branchId === branch.id;
  async function decide(decision: Decision) {
    if (busy) return;
    if (decision === "approve-and-apply" && !window.confirm(`Apply this proposal to ${shown.projectName} / ${shown.branchName} now? ${summaryText(shown)}. ${risks[summary.risk]}.`)) return;
    setBusy(true);
    setError("");
    try {
      const result = await decideProposal(id, decision, digest);
      decided(result);
      if (result.receipt && here) await commands.refresh();
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  const document = commands.working.state;
  const openerOf = ({ kind, id: subject, change }: ProposalChange) => {
    if (!here || (change === "added" && state !== "applied")) return undefined;
    const ref = traceRefSchema.safeParse({ kind, id: subject });
    return ref.success && resolveTraceRef(document, ref.data) ? () => navigate(ref.data) : undefined;
  };
  const names = useMemo(() => here ? namesOf(document, changes) : new Map<string, string>(), [here, document, changes]);
  const areas = [["semantic", "Design changes"], ["presentation", "Layout changes"]] as const;
  return (
    <>
      <div><button type="button" onClick={back}><UiIcon name="undo" size={15} /> Back to the list</button></div>
      <section className={styles.toolCard} aria-label="Proposal">
        <h3 ref={heading} tabIndex={-1}>{proposalStateLabels[state].label}</h3>
        <p role="status">{proposalStateLabels[state].help}</p>
        <dl className={styles.agentDetails}>
          <dt>From</dt><dd>{shown.grantLabel}</dd>
          <dt>Branch</dt><dd>{shown.projectName} / {shown.branchName}{!here && <a href={projectPage(shown.projectId, shown.branchId)}>Open this branch</a>}</dd>
          <dt>Version</dt><dd>Made for v{shown.baseVersion}, the branch is at v{shown.currentVersion}</dd>
          <dt>Changes</dt><dd>{summaryText(shown) || "None"} ({plural(summary.total, "entry", "entries")} below)</dd>
          <dt>Effect</dt><dd data-risk={summary.risk}>{risks[summary.risk]}{summary.cleared > 0 && `. ${plural(summary.cleared, "field")} cleared`}</dd>
          <dt>Operations</dt><dd>{shown.operations.join(", ")}</dd>
          {open && <><dt>Valid until</dt><dd>{when(shown.expiresAt)}</dd></>}
          {shown.decisionNote && <><dt>Note</dt><dd>{shown.decisionNote}</dd></>}
          {receipt && <><dt>Applied</dt><dd>{when(receipt.appliedAt)}, by {receipt.by === "agent" ? "the agent" : "you"}. v{receipt.fromVersion} became v{receipt.toVersion}</dd></>}
          <dt>Fingerprint</dt><dd><code title={digest}>{digest.slice(0, 16)}</code></dd>
        </dl>
        {shown.reason && <figure className={styles.agentQuote}><figcaption>Reason written by the agent</figcaption><blockquote dir="auto">{visibleText(shown.reason)}</blockquote></figure>}
        {summary.warnings.length > 0 && <ul className={styles.agentFacts}>{summary.warnings.map((warning) => <li key={warning}>{visibleText(warning)}</li>)}</ul>}
      </section>
      {areas.map(([area, title]) => {
        const listed = changes.filter((change) => change.area === area);
        return listed.length > 0 && <section key={area} className={styles.toolCard} aria-label={title}><h3>{title} ({listed.length})</h3>{listed.map((change, index) => <Change key={index} change={change} names={names} open={openerOf(change)} />)}</section>;
      })}
      {next !== null && !error && <p role="status">Loading changes… {changes.length} of {summary.total}</p>}
      {error && <p role="alert">{error} {next !== null && <button type="button" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Try again</button>}</p>}
      {open && <section className={styles.toolCard} aria-label="Decision">
        <h3><UiIcon name="shield" size={18} /> Your decision</h3>
        <label className={styles.checkbox}><input type="checkbox" checked={confirmed} disabled={!complete || !enabled} onChange={(event) => setConfirmed(event.target.checked)} />
          <span>I read {summary.total === 1 ? "the change" : `all ${summary.total} changes`}{summary.risk === "destructive" ? ", including what is removed or cleared" : ""}</span></label>
        <div className={styles.editorActions}>
          <button type="button" className={styles.primaryAction} disabled={busy || !confirmed || !complete || !enabled} onClick={() => void decide("approve-and-apply")}>Approve and apply now</button>
          {state !== "approved" && <button type="button" disabled={busy || !confirmed || !complete || !enabled} onClick={() => void decide("approve")}>Approve, the agent applies it</button>}
          <button type="button" className={styles.agentRevoke} disabled={busy} onClick={() => void decide("deny")}>Deny</button>
        </div>
        {!enabled && <p>Turn external agents on to approve. You can still deny.</p>}
      </section>}
    </>
  );
}

export function ProposalsPage({ branch, commands, overview, reload, navigate }: { branch: Branch; commands: Commands; overview: AgentOverview; reload: () => Promise<unknown>; navigate: (ref: TraceRef) => void }) {
  const [filter, setFilter] = useState<{ state: "open" | ProposalState | ""; everywhere: boolean; offset: number }>({ state: "open", everywhere: false, offset: 0 });
  const [list, setList] = useState<{ items: AgentProposal[]; total: number; next: number | null }>(), [error, setError] = useState("");
  const [selected, setSelected] = useState<AgentProposal>();
  const query = () => ({ state: filter.state || undefined, branchId: filter.everywhere ? undefined : branch.id, offset: filter.offset });
  const load = async (signal?: AbortSignal) => {
    try {
      const next = await listProposals(query(), signal);
      // An open review also learns that its branch moved, that it expired or that the agent applied it.
      const fresh = selected && (next.items.find(({ id }) => id === selected.id) ?? (await readProposal(selected.id, Math.max(0, selected.summary.total - 1), signal)).proposal);
      if (signal?.aborted) return;
      setList(next);
      setError("");
      if (fresh) setSelected((current) => current?.id === fresh.id ? fresh : current);
    } catch (cause) {
      if (!signal?.aborted) setError(errorMessage(cause));
      throw cause;
    }
  };
  usePolling(true, load);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [filter]);

  if (selected) return <Review key={selected.id} shown={selected} branch={branch} commands={commands} enabled={overview.enabled} navigate={navigate}
    back={() => { setSelected(undefined); setFilter({ ...filter }); }} decided={(proposal) => { setSelected(proposal); void reload(); }} />;
  return (
    <>
      <div className={styles.agentFilters}>
        <label>Show<select value={filter.state} onChange={(event) => setFilter({ ...filter, offset: 0, state: event.target.value as typeof filter.state })}>
          <option value="open">Open proposals</option><option value="">All proposals</option>
          {(["applied", "denied", "stale", "expired"] as const).map((state) => <option key={state} value={state}>{proposalStateLabels[state].label}</option>)}
        </select></label>
        <label>From<select value={filter.everywhere ? "all" : "branch"} onChange={(event) => setFilter({ ...filter, offset: 0, everywhere: event.target.value === "all" })}>
          <option value="branch">This branch ({branch.name})</option><option value="all">All projects</option>
        </select></label>
      </div>
      {error && <p role="alert">{error}</p>}
      {!list ? !error && <p role="status">Loading…</p> : !list.items.length ? <EmptyState icon="check" title="Nothing here">{filter.state === "open" ? "When an agent asks for a change, it waits here until you decide." : "No proposal matches this filter."}</EmptyState> : (
        <div className={styles.timeline}>
          {list.items.map((proposal) => (
            <button key={proposal.id} type="button" onClick={() => setSelected(proposal)}>
              <strong>{summaryText(proposal) || plural(proposal.summary.total, "change")} · {proposalStateLabels[proposal.state].label}</strong>
              {proposal.reason && <span dir="auto">“{visibleText(proposal.reason)}”</span>}
              <small>{proposal.grantLabel} · {proposal.projectName} / {proposal.branchName} · {when(proposal.createdAt)} · {risks[proposal.summary.risk]}</small>
            </button>
          ))}
        </div>
      )}
      {list && (filter.offset > 0 || list.next !== null) && <div className={styles.editorActions}>
        <button type="button" disabled={filter.offset === 0} onClick={() => setFilter({ ...filter, offset: Math.max(0, filter.offset - 20) })}>Newer</button>
        <button type="button" disabled={list.next === null} onClick={() => setFilter({ ...filter, offset: list.next ?? 0 })}>Older</button>
      </div>}
    </>
  );
}
