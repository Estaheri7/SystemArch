import { ArchitectureGraph } from "@systemarch/analysis";
import type { TraceRef } from "@systemarch/domain";
import { useMemo, useState } from "react";
import type { CanvasOverlay } from "../projects/canvas-overlay.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { ImpactPage } from "./ImpactPage.js";
import { QueryPage } from "./QueryPage.js";
import { ReviewPage } from "./ReviewPage.js";
import { RulesPage } from "./RulesPage.js";
import { useSemanticHash } from "./shared.js";

const pages = { review: ["Review", ReviewPage], query: ["Connections", QueryPage], impact: ["Change impact", ImpactPage], rules: ["Rules", RulesPage] } as const;
type PageName = keyof typeof pages;

export function AnalysisPanel({ commands, close, navigate, showOverlay }: {
  commands: ReturnType<typeof useBranchCommands>; close: () => void; navigate: (ref: TraceRef) => void; showOverlay: (overlay: CanvasOverlay) => void;
}) {
  const document = commands.working.state;
  const [page, setPage] = useState<PageName>("review");
  const graph = useMemo(() => new ArchitectureGraph(document), [document]);
  const semanticHash = useSemanticHash(document);
  const Page = pages[page][1];
  return (
    <section className={styles.engineeringWorkspace} aria-label="Architecture analysis">
      <header className={styles.engineeringHeader}>
        <h2>Analyze</h2>
        <div className={styles.editorActions}>
          {(Object.keys(pages) as PageName[]).map((name) => (
            <button key={name} type="button" aria-pressed={page === name} onClick={() => setPage(name)}>{pages[name][0]}</button>
          ))}
          <button type="button" onClick={close}>Close</button>
        </div>
      </header>
      <div className={styles.engineeringMain}>
        <div className={styles.engineeringDetail}>
          <Page commands={commands} graph={graph} semanticHash={semanticHash} navigate={navigate} showOverlay={showOverlay} />
          <small>Model {semanticHash.slice(0, 12)}. Results describe the authored model, not a running system.</small>
        </div>
      </div>
    </section>
  );
}
