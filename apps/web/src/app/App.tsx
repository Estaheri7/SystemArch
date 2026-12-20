import { healthPath } from "@systemarch/local-http";
import { useEffect, useState } from "react";
import { ModelInspector } from "../components/ModelInspector.js";
import { ProjectList } from "../features/projects/ProjectList.js";
import { fetchHealth } from "../lib/api.js";
import styles from "../styles/landing.module.css";

type Connection =
  | { kind: "checking" }
  | { kind: "connected"; version: string }
  | { kind: "unavailable"; message: string };

const statusLabels = {
  checking: "Checking connection",
  connected: "Connected",
  unavailable: "Connection unavailable",
} satisfies Record<Connection["kind"], string>;

export function App() {
  const [attempt, setAttempt] = useState(0);
  const [connection, setConnection] = useState<Connection>({ kind: "checking" });

  useEffect(() => {
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(5_000);
    const signal = AbortSignal.any([controller.signal, timeout]);

    void fetchHealth(signal)
      .then(({ version }) => {
        if (!controller.signal.aborted) setConnection({ kind: "connected", version });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = !timeout.aborted && error instanceof Error && !(error instanceof TypeError)
          ? error.message
          : "Start or restart the local API, then retry.";
        setConnection({ kind: "unavailable", message });
      });

    return () => controller.abort();
  }, [attempt]);

  const checking = connection.kind === "checking";
  const retry = () => {
    if (checking) return;
    setConnection({ kind: "checking" });
    setAttempt((current) => current + 1);
  };

  return (
    <main className={styles.landing}>
      <div className={styles.content}>
        <header className={styles.intro}>
          <div className={styles.mark} aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <h1>SystemArch</h1>
          <p>Local software architecture workbench</p>
        </header>

        <section className={styles.panel} aria-labelledby="server-heading">
          <h2 id="server-heading">Local server</h2>
          <div role="status" aria-atomic="true" className={styles.status} data-state={connection.kind}>
            <div className={styles.statusLine}>
              <span className={styles.indicator} aria-hidden="true" />
              <span>{statusLabels[connection.kind]}</span>
            </div>
            {connection.kind === "connected" && <p>API version {connection.version}</p>}
            {connection.kind === "unavailable" && <p>{connection.message}</p>}
          </div>
          <div className={styles.actions}>
            <button type="button" onClick={retry} aria-disabled={checking}>
              {connection.kind === "unavailable" ? "Retry connection" : "Check connection"}
            </button>
            <a href={healthPath}>View health response</a>
          </div>
        </section>
        <ProjectList />
        <ModelInspector />
      </div>
    </main>
  );
}
