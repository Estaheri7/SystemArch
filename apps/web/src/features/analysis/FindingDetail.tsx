import type { Finding } from "@systemarch/analysis";
import type { ArchitectureDocument, TraceRef } from "@systemarch/domain";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../projects/projects.module.css";
import { certainties, severities } from "./ReviewPage.js";
import { RefButton } from "./shared.js";
import type { PageProps } from "./shared.js";

/** What a finding is about, in the words the author wrote where the item is a document. */
function Subject({ document, graph, target }: { document: ArchitectureDocument; graph: PageProps["graph"]; target: TraceRef }) {
  const artifact = target.kind === "artifact" ? document.semantic.artifacts?.[target.id] : undefined;
  return (
    <article>
      <small>{artifact?.kind ?? target.kind.replaceAll("-", " ")}</small>
      <h4>{graph.label(target)}</h4>
      {artifact && <div className={styles.findingTags}>
        <span>{artifact.status}</span>
        {artifact.kind === "requirement" && <span>{artifact.body.priority} priority</span>}
      </div>}
      {artifact?.description && <p>{artifact.description}</p>}
      {artifact?.kind === "requirement" && artifact.body.criteria.some(({ statement }) => statement) &&
        <ul>{artifact.body.criteria.map(({ id, statement }) => statement && <li key={id}>{statement}</li>)}</ul>}
    </article>
  );
}

export function FindingDetail({ finding, document, graph, navigate }: { finding: Finding; document: ArchitectureDocument } & Pick<PageProps, "graph" | "navigate">) {
  const [first] = finding.subjectRefs;
  const kind = first && (first.kind === "artifact" ? document.semantic.artifacts?.[first.id]?.kind ?? "document" : first.kind.replaceAll("-", " "));
  return (
    <section className={styles.findingDetail} aria-label="Selected finding" data-severity={finding.severity}>
      <header>
        <div>
          <h3><UiIcon name={finding.severity === "info" ? "info" : "alert"} size={19} /> {finding.message}</h3>
          <div className={styles.findingTags}>
            <span data-severity={finding.severity}>{severities[finding.severity]}</span>
            <span>{certainties[finding.certainty]}</span>
            <span title={`Rule version ${finding.ruleVersion}`}>{finding.ruleName}</span>
          </div>
        </div>
        {first && <button type="button" className={styles.primaryAction} onClick={() => navigate(first)}>Open {kind}</button>}
      </header>
      <div className={styles.findingBody}>
        <div>{finding.subjectRefs.map((ref) => <Subject key={`${ref.kind}:${ref.id}`} document={document} graph={graph} target={ref} />)}</div>
        <aside>
          {finding.suggestion && <><h4>What to do</h4><p>{finding.suggestion}</p></>}
          {finding.subjectRefs.length > 1 && <div className={styles.editorActions}>{finding.subjectRefs.map((ref) => <RefButton key={`${ref.kind}:${ref.id}`} graph={graph} target={ref} navigate={navigate} />)}</div>}
          {finding.evidenceRefs.length > 0 && (
            <details><summary>Evidence ({finding.evidenceRefs.length})</summary>
              <div className={styles.editorActions}>{finding.evidenceRefs.slice(0, 100).map((ref) => <RefButton key={`${ref.kind}:${ref.id}`} graph={graph} target={ref} navigate={navigate} />)}</div>
            </details>
          )}
        </aside>
      </div>
    </section>
  );
}
