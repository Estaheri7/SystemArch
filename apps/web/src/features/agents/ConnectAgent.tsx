import type { AgentSetup, SetupAgent } from "@systemarch/local-http/agent";
import { useCallback, useEffect, useState } from "react";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../../styles/landing.module.css";
import { errorMessage } from "../projects/api.js";
import { connectAgent, disconnectAgent, readAgentSetups } from "./api.js";
import { usePolling } from "./polling.js";
import { when } from "./text.js";

const names: Record<SetupAgent, string> = { codex: "Codex", claude: "Claude Code" };
const where: Record<SetupAgent, string> = { codex: "The ChatGPT app, your editor or the terminal", claude: "The terminal or the Claude app's Code tab" };
const restart: Record<SetupAgent, string> = {
  codex: "Quit the ChatGPT app or your editor completely, tray icon too. Open it again and start a new chat.",
  claude: "Start a new Claude Code session. Restart the app if it was already open.",
};

/** One button per agent: SystemArch does the token and the settings itself. */
export function ConnectAgent({ changed }: { changed: () => void }) {
  const [setups, setSetups] = useState<AgentSetup[]>();
  const [projects, setProjects] = useState(true);
  const [busy, setBusy] = useState<SetupAgent>();
  const [error, setError] = useState(""), [done, setDone] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    const next = await readAgentSetups(signal);
    if (!signal?.aborted) setSetups(next);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    // Without storage the project list already says what is wrong.
    void load(controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [load]);
  usePolling(!!setups?.some(({ connection }) => connection && connection.lastUsedAt === null), load);

  async function run(agent: SetupAgent, action: () => Promise<AgentSetup>, message: (setup: AgentSetup) => string) {
    if (busy) return;
    setBusy(agent);
    setError("");
    setDone("");
    try {
      const next = await action();
      setSetups((current) => current?.map((entry) => entry.agent === agent ? next : entry));
      setDone(message(next));
      changed();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  if (!setups) return null;
  const open = setups.some(({ connection }) => !connection);
  return (
    <section className={styles.connect} aria-labelledby="connect-heading">
      <div>
        <h2 id="connect-heading"><UiIcon name="plug" size={17} /> Your coding agent</h2>
        <p>Connect one, and ask it about your designs or let it build one from your code.</p>
      </div>
      <ul>
        {setups.map(({ agent, found, file, connection }) => (
          <li key={agent} data-state={!connection ? "off" : connection.lastUsedAt === null ? "waiting" : "on"}>
            <div>
              <strong>{names[agent]}</strong>
              <small role="status">{!connection ? found ? where[agent] : "Not found on this computer"
                : connection.lastUsedAt === null ? `Almost done. ${restart[agent]}`
                : `Connected. Last used ${when(connection.lastUsedAt)}`}</small>
            </div>
            {!connection
              ? <button type="button" className={found ? styles.primary : undefined} disabled={!!busy || !found} title={`Adds SystemArch to ${file}`}
                  onClick={() => void run(agent, () => connectAgent(agent, projects), (next) => `Added SystemArch to ${next.file}. A copy of the old file is next to it.`)}>
                  {busy === agent ? "Connecting…" : "Connect"}</button>
              : <button type="button" disabled={!!busy} onClick={() => {
                  if (window.confirm(`Disconnect ${names[agent]}? It loses access now, and SystemArch is removed from its settings.`)) void run(agent, () => disconnectAgent(agent), () => `${names[agent]} is disconnected.`);
                }}>Disconnect</button>}
          </li>
        ))}
      </ul>
      {open && <label><input type="checkbox" checked={projects} disabled={!!busy} onChange={(event) => setProjects(event.target.checked)} />
        Let it read my projects. It may propose changes, which you approve. What it reads goes to the agent's provider.</label>}
      {done && <p role="status">{done}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
