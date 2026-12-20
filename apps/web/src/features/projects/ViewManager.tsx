import type { Scope, View } from "@systemarch/domain";
import { useState } from "react";
import type { FormEvent } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

type Commands = ReturnType<typeof useBranchCommands>;
type Action = "create" | "rename" | "duplicate" | "remove";

export function ViewManager({ scope, views, active, choose, commands, blocked }: {
  scope: Scope; views: View[]; active?: View; choose: (id: string | null) => void;
  commands: Commands; blocked: boolean;
}) {
  const [newKind, setNewKind] = useState<View["kind"]>("structural");
  const [action, setAction] = useState<Action>();
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name) {
      setError("Enter a name for the view.");
      return;
    }
    const { dispatch } = commands;
    let result: Awaited<ReturnType<Commands["dispatch"]>>;
    let nextId: string | undefined;
    switch (action) {
      case "create":
        nextId = crypto.randomUUID();
        result = await dispatch({ kind: "view.create", payload: { id: nextId, scopeId: scope.id, kind: newKind, name } });
        break;
      case "rename":
        if (!active) return;
        result = await dispatch({ kind: "view.rename", payload: { id: active.id, name } });
        break;
      case "duplicate":
        if (!active) return;
        nextId = crypto.randomUUID();
        result = await dispatch({ kind: "view.duplicate", payload: { id: active.id, newId: nextId, name } });
        break;
      default: return;
    }
    if (result) {
      if (nextId) choose(nextId);
      setAction(undefined);
      setError("");
    }
  }

  function begin(next: Action) {
    setError("");
    setAction(next);
  }

  return (
    <section aria-label="Architecture views">
      <h3>Architecture views</h3>
      {views.length ? <div className={styles.editorActions} role="group" aria-label="Saved views">
        {views.map((view) => <button key={view.id} type="button" aria-pressed={active?.id === view.id}
          onClick={() => { choose(view.id); setAction(undefined); }}>
          {view.name} · {view.kind === "world" ? "World" : "Structure"}{views.some((entry) => entry.id !== view.id && entry.name === view.name) && ` · ${view.id.slice(0, 8)}`}
        </button>)}
      </div> : <p>This scope has no saved views.</p>}
      <div className={styles.editorActions}>
        <button type="button" disabled={blocked} onClick={() => { setNewKind("structural"); begin("create"); }}>New structural view</button>
        <button type="button" disabled={blocked} onClick={() => { setNewKind("world"); begin("create"); }}>New world view</button>
        {active && <>
          <button type="button" disabled={blocked} onClick={() => begin("rename")}>Rename view</button>
          <button type="button" disabled={blocked} onClick={() => begin("duplicate")}>Duplicate view</button>
          <button type="button" onClick={() => { choose(null); setAction(undefined); }}>Close view</button>
          <button type="button" disabled={blocked} onClick={() => begin("remove")}>Remove view</button>
        </>}
      </div>
      {(action === "create" || ((action === "rename" || action === "duplicate") && active)) &&
        <form className={styles.form} key={`${action}:${newKind}:${active?.id ?? ""}`} onSubmit={save}>
          <label>View name
            <input name="name" required maxLength={256} disabled={blocked} defaultValue={
              action === "rename" ? active?.name : action === "duplicate" && active && active.name.length <= 249
                ? `${active.name} (copy)` : action === "create" && newKind === "world" ? "World" : ""
            } />
          </label>
          <button type="submit" disabled={blocked}>{action === "create" ? "Create view" :
            action === "rename" ? "Save view name" : "Create view copy"}</button>
          <button type="button" onClick={() => setAction(undefined)}>Cancel</button>
          {error && <p role="alert">{error}</p>}
        </form>}
      {action === "remove" && active && <div>
        <p>Remove “{active.name}” and its saved placement and routes? Components and relationships stay in the model.</p>
        <button type="button" disabled={blocked} onClick={async () => {
          if (await commands.dispatch({ kind: "view.delete", payload: { id: active.id } })) setAction(undefined);
        }}>Confirm remove view</button>
        <button type="button" onClick={() => setAction(undefined)}>Cancel</button>
      </div>}
      {!active && views.length > 0 && <p>Select a saved view to reopen it.</p>}
    </section>
  );
}
