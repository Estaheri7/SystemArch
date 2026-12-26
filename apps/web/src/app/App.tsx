import { useEffect, useState } from "react";
import { ThemeSwitch } from "../components/ThemeSwitch.js";
import { UiIcon } from "../components/UiIcon.js";
import { ProjectList } from "../features/projects/ProjectList.js";
import { fetchHealth } from "../lib/api.js";
import styles from "../styles/landing.module.css";

type Connection = { kind: "checking" } | { kind: "connected"; version: string } | { kind: "unavailable"; message: string };

export function App() {
  const [attempt, setAttempt] = useState(0);
  const [connection, setConnection] = useState<Connection>({ kind: "checking" });

  useEffect(() => {
    const controller = new AbortController(), timeout = AbortSignal.timeout(5_000);
    void fetchHealth(AbortSignal.any([controller.signal, timeout])).then(({ version }) => {
      if (!controller.signal.aborted) setConnection({ kind: "connected", version });
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      const known = !timeout.aborted && error instanceof Error && !(error instanceof TypeError);
      setConnection({ kind: "unavailable", message: known ? error.message : "SystemArch is not answering. Start it again, then retry." });
    });
    return () => controller.abort();
  }, [attempt]);

  return (
    <main className={styles.landing}>
      <header className={styles.top}>
        <a className={styles.brand} href="/"><UiIcon name="logo" size={28} /> SystemArch</a>
        <div className={styles.topEnd}>
          <span className={styles.status} role="status" data-state={connection.kind} title={connection.kind === "connected" ? `Version ${connection.version}` : undefined}>
            {{ checking: "Connecting…", connected: "Running on this computer", unavailable: "Not connected" }[connection.kind]}
          </span>
          <ThemeSwitch className={styles.themes} />
        </div>
      </header>
      {connection.kind === "unavailable" && <div className={styles.offline} role="alert"><span>{connection.message}</span>
        <button type="button" onClick={() => { setConnection({ kind: "checking" }); setAttempt((current) => current + 1); }}>Retry</button></div>}
      <ProjectList key={attempt} />
    </main>
  );
}
