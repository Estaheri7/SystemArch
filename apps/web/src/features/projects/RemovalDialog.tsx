import { planRemoval, traceRefLabel } from "@systemarch/domain";
import type { RemovalItem, RemovalPlan, RemovalTarget } from "@systemarch/domain";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

const plural: Record<string, string> = {
  component: "components", scope: "interiors", interface: "ports", relationship: "connections", group: "groups",
  artifact: "artifacts", scenario: "scenarios", trace: "trace links", view: "saved views", "diagram-layout": "diagram layouts",
};
const byKind = (items: RemovalItem[]) => [...new Set(items.map(({ kind }) => kind))].map((kind) => ({ kind, items: items.filter((item) => item.kind === kind) }));

/** Exactly what a removal deletes and what it changes on the items that stay. */
export function RemovalSummary({ plan }: { plan: Pick<RemovalPlan, "removed" | "repaired" | "blockers"> }) {
  return <>
    {plan.blockers.length > 0 && <div role="alert"><p>This cannot be done yet:</p><ul>{plan.blockers.map((blocker, index) => <li key={index}>{blocker}</li>)}</ul></div>}
    {plan.removed.length > 0 && <><p>Will be deleted:</p>
      {byKind(plan.removed).map(({ kind, items }) => <details key={kind} open={items.length <= 5}><summary>{items.length} {items.length === 1 ? plural[kind]?.replace(/s$/, "") ?? kind : plural[kind] ?? kind}</summary>
        <ul>{items.map((item) => <li key={item.id}>{item.label} · <code>{item.id}</code></li>)}</ul></details>)}</>}
    {plan.repaired.length > 0 && <><p>Will stay, with these references repaired:</p>
      <ul>{plan.repaired.map((item) => <li key={`${item.kind}:${item.id}`}>{item.label} ({item.kind}): {item.changes.join("; ")}</li>)}</ul></>}
  </>;
}

export function RemovalDialog({ target, commands, blocked, close, onRemoved }: {
  target: RemovalTarget; commands: ReturnType<typeof useBranchCommands>; blocked: boolean; close: () => void; onRemoved?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  const [deleteOwned, setDeleteOwned] = useState(false);
  const { state, workingVersion } = commands.working;
  const plan = useMemo(() => planRemoval(state, [target], { deleteOwned }), [state, target, deleteOwned]);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} className={styles.componentDeleteDialog} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); close(); }}>
    <h3 id={titleId}>Delete {traceRefLabel(state, target)}?</h3>
    <RemovalSummary plan={plan} />
    {plan.owned.length > 0 && <label className={styles.checkbox}><input type="checkbox" checked={deleteOwned} disabled={blocked} onChange={({ target: { checked } }) => setDeleteOwned(checked)} />
      Also delete the {plan.owned.length} artifacts that belong to these items. Otherwise they move to the nearest remaining owner.</label>}
    <p>This is one edit, so one undo restores everything. Saved revisions are not affected.</p>
    <div className={styles.editorActions}>
      <button type="button" autoFocus onClick={close}>Cancel</button>
      <button className={styles.dangerAction} type="button" disabled={blocked || !plan.document} onClick={async () => {
        const result = await commands.dispatch({ kind: "entity.remove", payload: { target, deleteOwned, previewVersion: workingVersion, confirm: true } });
        close();
        if (result) onRemoved?.();
      }}>{plan.repaired.length ? "Delete and repair references" : "Delete"}</button>
    </div>
  </dialog>;
}
