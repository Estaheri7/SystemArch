import { createEmptyDocument } from "@systemarch/domain";
import { useState } from "react";
import styles from "../styles/landing.module.css";

export function ModelInspector() {
  const [document] = useState(() => createEmptyDocument(crypto.randomUUID()));

  return (
    <details className={`${styles.panel} ${styles.inspector}`}>
      <summary>Open model example</summary>
      <p className={styles.exampleNote}>Read-only example · Unsaved · Schema version {document.schemaVersion}</p>
      <div className={styles.modelSections}>
        <section>
          <h2>Semantic model</h2>
          <pre>{JSON.stringify(document.semantic, null, 2)}</pre>
        </section>
        <section>
          <h2>Presentation</h2>
          <pre>{JSON.stringify(document.presentation, null, 2)}</pre>
        </section>
      </div>
    </details>
  );
}
