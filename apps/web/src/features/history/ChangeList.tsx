import { diffDocuments } from "@systemarch/domain";
import type { ArchitectureDocument } from "@systemarch/domain";
import { useMemo, useState } from "react";
import styles from "../projects/projects.module.css";

const pageSize = 100;
export const preview = (value: unknown) => {
  if (value === undefined) return "Not present";
  const text = JSON.stringify(value, null, 2);
  return text.length > 4_000 ? `${text.slice(0, 4_000)}\n… ${text.length - 4_000} more characters` : text;
};

export function ChangeList({ before, after }: { before: ArchitectureDocument; after: ArchitectureDocument }) {
  const changes = useMemo(() => diffDocuments(before, after), [before, after]);
  if (!changes.length) return <p role="status">These states are identical.</p>;
  return (
    <>
      {(["semantic", "presentation"] as const).map((area) => (
        <ChangeSection key={area} title={area === "semantic" ? "Model changes" : "Layout and view changes"}
          changes={changes.filter((change) => change.area === area)} />
      ))}
    </>
  );
}

function ChangeSection({ title, changes }: { title: string; changes: ReturnType<typeof diffDocuments> }) {
  const [shown, setShown] = useState(pageSize);
  return (
    <section className={styles.engineeringSection}>
      <h3>{title} ({changes.length})</h3>
      {!changes.length && <p>No changes.</p>}
      {changes.slice(0, shown).map((change) => (
        <details key={change.pointer}>
          <summary>{change.change} · {change.label}</summary>
          <code>{change.pointer}</code>
          <div className={styles.engineeringTwo}>
            <div><small>Before</small><pre>{preview(change.before)}</pre></div>
            <div><small>After</small><pre>{preview(change.after)}</pre></div>
          </div>
        </details>
      ))}
      {changes.length > shown && (
        <button type="button" onClick={() => setShown(shown + pageSize)}>Show more ({changes.length - shown} left)</button>
      )}
    </section>
  );
}
