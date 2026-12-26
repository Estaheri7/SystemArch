import type { Branch, Project } from "@systemarch/local-http";
import { agentLimits, grantModes } from "@systemarch/local-http/agent";
import type { AgentGrant, AgentOverview, GrantMode } from "@systemarch/local-http/agent";
import { useEffect, useId, useRef, useState } from "react";
import { EmptyState } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { useUnsavedDraft } from "../projects/unsaved-draft.js";
import { createGrant, readBranches, revokeGrant, rotateGrant } from "./api.js";
import { grantStates, modes, setupCommands, when } from "./text.js";

function CopyButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState("");
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(""), 2_500);
    return () => window.clearTimeout(timer);
  }, [result]);
  return <button type="button" onClick={() => { void navigator.clipboard.writeText(text).then(() => setResult("Copied"), () => setResult("Copy it by hand")); }}><span role="status">{result || label}</span></button>;
}

function Command({ title, text }: { title: string; text: string }) {
  return <div className={styles.agentCommand}><div><strong>{title}</strong><CopyButton text={text} label="Copy" /></div><pre tabIndex={0} aria-label={title}>{text}</pre></div>;
}

/** How to add SystemArch to Claude or Codex, once the token is saved in a file. */
function AgentSetup({ overview }: { overview: AgentOverview }) {
  const [everywhere, setEverywhere] = useState(false), group = useId();
  const commands = setupCommands(overview.adapterPath, overview.endpoint);
  return (
    <>
      <p>Use the file path that you chose for the token. SystemArch has to run while you work with the agent. Start a new session in the agent after you add it.</p>
      <h5>Claude</h5>
      <fieldset className={styles.agentChoices}>
        <legend>Where Claude Code can use SystemArch</legend>
        <label><input type="radio" name={group} checked={!everywhere} onChange={() => setEverywhere(false)} /><span><strong>In one folder</strong><small>Run the command in that folder.</small></span></label>
        <label><input type="radio" name={group} checked={everywhere} onChange={() => setEverywhere(true)} /><span><strong>In every folder</strong><small>For all your work on this computer.</small></span></label>
      </fieldset>
      <Command title="Claude Code, in a terminal or in the Claude desktop app" text={everywhere ? commands.claudeEverywhere : commands.claude} />
      <Command title="Chat in the Claude desktop app" text={commands.claudeDesktop} />
      <p>In the Claude desktop app, open <strong>Settings → Developer → Edit Config</strong> and add this to the file. If the file already has <code>mcpServers</code>, add only the <code>systemarch</code> part to it. Then quit Claude and open it again.</p>
      <h5>Codex</h5>
      <Command title="Codex, in a terminal" text={commands.codex} />
      <p>This works in every folder. The Codex command line, its editor extension and the ChatGPT desktop app share the setting, so you add it once.</p>
      <Command title="Without the Codex command" text={commands.codexConfig} />
      <p>Add this to the file <code>.codex/config.toml</code> in your user folder. Then restart the ChatGPT desktop app or your editor.</p>
    </>
  );
}

/** The token lives only in this component's memory, and is gone once it closes. */
function NewToken({ issued, overview, done }: { issued: { grant: AgentGrant; token: string }; overview: AgentOverview; done: () => void }) {
  const [shown, setShown] = useState(false), heading = useRef<HTMLHeadingElement>(null);
  const commands = setupCommands(overview.adapterPath, overview.endpoint);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <section className={styles.toolCard} aria-label="New token">
      <h3 ref={heading} tabIndex={-1}><UiIcon name="shield" size={18} /> Token for “{issued.grant.label}”</h3>
      <p>SystemArch shows this token only now and does not store it. Keep it private. If it leaks, revoke the connection.</p>
      <div className={styles.agentToken}>
        <code>{shown ? issued.token : "•".repeat(32)}</code>
        <button type="button" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
        <CopyButton text={issued.token} label="Copy token" />
      </div>
      <h4>1. Save the token in a private file</h4>
      <p>Replace the file path with one of your own, in an existing folder outside any Git repository. The command asks for the token, so never type the token into the command itself.</p>
      <Command title="Save the token" text={commands.save} />
      <Command title="Test the connection" text={commands.check} />
      <h4>2. Add SystemArch to your agent</h4>
      <AgentSetup overview={overview} />
      <div className={styles.editorActions}><button type="button" className={styles.primaryAction} onClick={done}>I saved the token</button></div>
    </section>
  );
}

function CreateConnection({ project, branch, overview, created }: { project: Project; branch: Branch; overview: AgentOverview; created: (issued: { grant: AgentGrant; token: string }) => void }) {
  const [branches, setBranches] = useState<Branch[]>([branch]);
  const [label, setLabel] = useState(""), [mode, setMode] = useState<GrantMode>("read"), [chosen, setChosen] = useState([branch.id]), [days, setDays] = useState("30"), [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void readBranches(project.id, controller.signal).then((next) => { if (!controller.signal.aborted) setBranches(next); }, (cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, [project.id]);
  const ready = !!label.trim() && chosen.length > 0 && chosen.length <= agentLimits.grantContexts && (mode !== "auto" || confirmed);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (busy || !ready) return;
      setBusy(true);
      setError("");
      try {
        const issued = await createGrant({ label, mode, contexts: chosen.map((branchId) => ({ projectId: project.id, branchId })), expiresInDays: Number(days), ...(mode === "auto" && { confirmAuto: true }) });
        setLabel(""); setMode("read"); setConfirmed(false);
        created(issued);
      } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
    }}>
      <label>Name<input value={label} required maxLength={80} placeholder="For example: Claude Code on my laptop" onChange={(event) => setLabel(event.target.value)} /></label>
      <fieldset className={styles.agentChoices}><legend>What the agent may do</legend>
        {grantModes.map((entry) => <label key={entry}><input type="radio" name="agent-mode" value={entry} checked={mode === entry} onChange={() => { setMode(entry); setConfirmed(false); }} /><span><strong>{modes[entry].label}</strong><small>{modes[entry].help}</small></span></label>)}
      </fieldset>
      {mode === "auto" && <div className={styles.agentWarning}>
        <p>Up to {agentLimits.autoOperations} additions at a time are saved without review. Allowed: {overview.autoOperations.join(", ")}. Changes and deletions of existing items always wait for you.</p>
        <label><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> I allow this agent to add items without my review</label>
      </div>}
      <fieldset><legend>Branches of {project.name}</legend>
        {branches.map((entry) => <label key={entry.id} className={styles.checkbox}><input type="checkbox" checked={chosen.includes(entry.id)}
          onChange={(event) => setChosen(event.target.checked ? [...chosen, entry.id] : chosen.filter((id) => id !== entry.id))} /> {entry.name}{entry.id === branch.id ? " (open now)" : ""}</label>)}
      </fieldset>
      <label>Ends after<select value={days} onChange={(event) => setDays(event.target.value)}><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option></select></label>
      {error && <p role="alert">{error}</p>}
      <div className={styles.editorActions}><button type="submit" className={styles.primaryAction} disabled={busy || !ready}>{busy ? "Creating…" : "Create connection"}</button></div>
    </form>
  );
}

export function ConnectionsPage({ project, branch, overview, reload }: { project: Project; branch: Branch; overview: AgentOverview; reload: () => Promise<unknown> }) {
  const [issued, setIssued] = useState<{ grant: AgentGrant; token: string }>();
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  // Leaving would lose a token that cannot be shown again.
  useUnsavedDraft(!!issued, "Leave without the token? SystemArch cannot show it again.");

  async function run(question: string, action: () => Promise<unknown>, message: string) {
    if (busy || !window.confirm(question)) return;
    setBusy(true);
    setFeedback(undefined);
    try { await action(); await reload(); setFeedback({ error: false, message }); } catch (cause) { setFeedback({ error: true, message: errorMessage(cause) }); } finally { setBusy(false); }
  }
  const active = overview.grants.filter(({ status }) => status === "active"), ended = overview.grants.filter(({ status }) => status !== "active");
  const card = (grant: AgentGrant) => (
    <section key={grant.id} className={styles.toolCard} aria-label={grant.label} data-ended={grant.status !== "active"}>
      <h3><UiIcon name="plug" size={18} /> {grant.label} <span className={styles.countPill}>{grantStates[grant.status]}</span></h3>
      <dl className={styles.agentDetails}>
        <dt>Allowed</dt><dd>{modes[grant.mode].label}</dd>
        <dt>Branches</dt><dd>{grant.contexts.map(({ branchId, projectName, branchName }) => <span key={branchId}>{projectName} / {branchName}</span>)}{!grant.contexts.length && "None left. The branch or project was deleted."}</dd>
        <dt>Last request</dt><dd>{grant.lastUsedAt === null ? "Not used yet" : when(grant.lastUsedAt)}</dd>
        <dt>{grant.status === "active" ? "Ends" : "Ended"}</dt><dd>{when(grant.revokedAt ?? grant.expiresAt)}</dd>
      </dl>
      {grant.status === "active" && <div className={styles.editorActions}>
        <button type="button" disabled={busy || !!issued} onClick={() => void run(`Replace the token of “${grant.label}”? The old token stops working now, and open proposals of this connection are denied.`, async () => setIssued(await rotateGrant(grant.id)), "The old token no longer works.")}>New token</button>
        <button type="button" className={styles.agentRevoke} disabled={busy} onClick={() => void run(`Revoke “${grant.label}”? The agent loses access now, and its open proposals are denied. This cannot be undone.`, async () => { await revokeGrant(grant.id); if (issued?.grant.id === grant.id) setIssued(undefined); }, "Connection revoked.")}>Revoke</button>
      </div>}
    </section>
  );
  return (
    <>
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
      {issued && <NewToken key={issued.token} issued={issued} overview={overview} done={() => setIssued(undefined)} />}
      {!overview.adapterBuilt && <p className={styles.agentWarning} role="status">The connector that agents start is not built yet. Run <code>npm run build</code> in the SystemArch folder first.</p>}
      {!overview.enabled && active.length > 0 && <p className={styles.agentWarning} role="status">External agents are turned off, so these connections do not work now.</p>}
      {active.map(card)}
      {!active.length && !issued && <EmptyState icon="plug" title="No active connection">Create one below. It can only read until you decide otherwise.</EmptyState>}
      {!issued && active.length > 0 && <details className={styles.toolCard}><summary><strong>Add SystemArch to Claude or Codex</strong></summary><AgentSetup overview={overview} /></details>}
      {!issued && <details className={styles.toolCard} open={!active.length || undefined}><summary><strong>New connection</strong></summary>
        <CreateConnection project={project} branch={branch} overview={overview} created={(next) => { setFeedback(undefined); setIssued(next); void reload(); }} />
      </details>}
      {ended.length > 0 && <details className={styles.toolCard}><summary>Ended connections ({ended.length})</summary>{ended.map(card)}</details>}
    </>
  );
}
