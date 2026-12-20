import type { BranchState } from "@systemarch/local-http";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

function fields(working: BranchState) {
  const root = working.state.semantic.scopes[working.state.semantic.rootScopeId];
  if (!root) throw new Error("The working model does not have a root scope.");
  return { id: root.id, name: root.name, description: root.description ?? "" };
}

export function ScopeEditor({ commands, readOnly=false }: { commands: ReturnType<typeof useBranchCommands>; readOnly?:boolean }) {
  const { working, status, dispatch, retry, refresh } = commands;
  const saved = fields(working);
  const [edited, setDraft] = useState<ReturnType<typeof fields>>();
  const draft = edited ?? saved;
  const nameChanged = draft.name.trim() !== saved.name;
  const descriptionChanged = draft.description !== saved.description;
  const dirty = nameChanged || descriptionChanged;
  const busy = status.kind === "saving" || status.kind === "loading";
  const retryable = status.kind === "error" && status.retryable;
  const conflicted = status.kind === "conflict";
  const blocked = readOnly || busy || retryable || conflicted;
  const descriptionTooLarge = new TextEncoder().encode(draft.description).length > 65_536;

  useEffect(() => {
    if (!dirty && status.kind !== "saving" && !retryable) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, status.kind, retryable]);

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || !dirty || !draft.name.trim() || descriptionTooLarge) return;
    const confirmed = await dispatch({
      kind: "scope.update",
      payload: {
        id: saved.id,
        ...(nameChanged ? { name: draft.name.trim() } : {}),
        ...(descriptionChanged ? { description: draft.description || null } : {}),
      },
    });
    if (confirmed) setDraft(undefined);
  }

  async function history(kind: "undo" | "redo") {
    const confirmed = await dispatch({ kind, payload: {} });
    if (confirmed) setDraft(undefined);
  }

  async function retryEdit() {
    const confirmed = await retry();
    if (confirmed) setDraft(undefined);
  }

  async function loadLatest(keepDraft: boolean) {
    const confirmed = await refresh();
    if (!confirmed) return;
    const next = fields(confirmed);
    setDraft({
      ...next,
      name: keepDraft && nameChanged ? draft.name : next.name,
      description: keepDraft && descriptionChanged ? draft.description : next.description,
    });
  }

  return (
    <section className={styles.surface} aria-labelledby="root-editor-heading">
      <h2 id="root-editor-heading">Root scope</h2>
      <form className={styles.scopeForm} onSubmit={apply}>
        <label>
          Scope name
          <input required maxLength={256} value={draft.name} disabled={readOnly || busy || retryable}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </label>
        <label>
          Description
          <textarea rows={4} maxLength={65_536} value={draft.description} disabled={readOnly || busy || retryable}
            aria-invalid={descriptionTooLarge}
            aria-describedby={descriptionTooLarge ? "scope-description-error" : undefined}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
        </label>
        {descriptionTooLarge && <p id="scope-description-error">Limit the description to 64 KiB of UTF-8.</p>}
        <div className={styles.editorActions}>
          <button type="submit" disabled={blocked || !dirty || !draft.name.trim() || descriptionTooLarge}>Apply scope edit</button>
          <button type="button" disabled={blocked || !dirty} onClick={() => setDraft(undefined)}>Discard draft</button>
          <button type="button" disabled={blocked || dirty || !working.history.canUndo} onClick={() => { void history("undo"); }}>Undo</button>
          <button type="button" disabled={blocked || dirty || !working.history.canRedo} onClick={() => { void history("redo"); }}>Redo</button>
        </div>
      </form>
      {status.kind === "saving" && <p role="status">Saving…</p>}
      {status.kind === "loading" && <p role="status">Loading latest saved version…</p>}
      {status.kind === "saved" && !dirty && <p role="status">{status.message}</p>}
      {(status.kind === "idle" || status.kind === "saved") && dirty && <p role="status">Unsaved draft.</p>}
      {(status.kind === "error" || status.kind === "conflict") && (
        <p role="alert">{status.message}{dirty ? " Your draft is still here." : ""}</p>
      )}
      {(conflicted || retryable) && (
        <div className={styles.editorActions}>
          {retryable && <button type="button" disabled={readOnly} onClick={() => { void retryEdit(); }}>Retry same command</button>}
          {dirty && <button type="button" onClick={() => { void loadLatest(true); }}>Load latest and keep draft</button>}
          <button type="button" onClick={() => { void loadLatest(false); }}>
            {dirty ? "Load latest and discard draft" : "Load latest"}
          </button>
        </div>
      )}
    </section>
  );
}
