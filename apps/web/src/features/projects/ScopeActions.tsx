import type { Component, Scope } from "@systemarch/domain";
import { interiorBlocker } from "@systemarch/domain";
import { useEffect, useRef, useState } from "react";
import { errorMessage } from "./api.js";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

type Commands = ReturnType<typeof useBranchCommands>;

export function InteriorAction({ component, commands, enter, blocked }: {
  component: Component; commands: Commands; enter: (id: string) => void; blocked: boolean;
}) {
  const { state } = commands.working;
  const child = Object.values(state.semantic.scopes).find(({ ownerComponentId }) => ownerComponentId === component.id);
  const blocker = interiorBlocker(state, component.id);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("Interior");

  if (child) return <button type="button" onClick={() => enter(child.id)}>Enter {child.name}</button>;
  if (blocker) {
    const { definitionId, version } = component.definitionRef;
    const eligible = state.semantic.definitions?.some(({ definition }) =>
      definition.id === definitionId && definition.version === version && definition.kind === "composite");
    return eligible ? <p>{blocker}</p> : null;
  }
  if (!creating) return <button type="button" disabled={blocked} onClick={() => setCreating(true)}>Create interior</button>;
  return <form className={styles.form} onSubmit={async (event) => {
    event.preventDefault();
    if (!name.trim()) return;
    const id = crypto.randomUUID();
    const result = await commands.dispatch({ kind: "scope.createInterior", payload: {
      id, viewId: crypto.randomUUID(), ownerComponentId: component.id, name: name.trim(),
    } });
    if (result?.state.semantic.scopes[id]) {
      setCreating(false);
      enter(id);
    }
  }}>
    <label>Interior name
      <input value={name} onChange={(event) => setName(event.target.value)} maxLength={256} required />
    </label>
    <button type="submit" disabled={blocked || !name.trim()}>Create and enter</button>
    <button type="button" onClick={() => setCreating(false)}>Cancel</button>
  </form>;
}

export function ScopeDeletion({ scope, commands, blocked }: {
  scope: Scope; commands: Commands; blocked: boolean;
}) {
  const [preview, setPreview] = useState<Awaited<ReturnType<Commands["previewScopeDelete"]>>>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const current = preview?.workingVersion === commands.working.workingVersion ? preview : undefined;
  const canDelete = current && !current.isRoot && !current.components.length && !current.references.length && !current.engineeringReferences.length;

  async function inspect() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    setPreview(undefined);
    try {
      const result = await commands.previewScopeDelete(scope.id, controller.signal);
      if (!controller.signal.aborted) setPreview(result);
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorMessage(reason));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return <section aria-label="Scope deletion">
    <button type="button" disabled={blocked || pending} onClick={() => { void inspect(); }}>
      {pending ? "Checking scope references…" : "Preview scope deletion"}
    </button>
    {error && <p role="alert">{error}</p>}
    {preview && !current && <p role="status">The branch changed. Open the scope deletion preview again.</p>}
    {current && <div>
      {current.isRoot && <p>The root scope cannot be deleted.</p>}
      {current.components.length > 0 && <>
        <p>Remove these components before deleting the scope:</p>
        <ul>{current.components.map(({ id, name }) => <li key={id}>{name} · <code>{id}</code></li>)}</ul>
      </>}
      {current.references.length > 0 && <>
        <p>Clear references to this scope from these components:</p>
        <ul>{current.references.map(({ id, name }) => <li key={id}>{name} · <code>{id}</code></li>)}</ul>
      </>}
      {!!current.engineeringReferences.length&&<><p>Clear engineering references before deletion:</p><ul>{current.engineeringReferences.map((ref,i)=><li key={i}>{ref}</li>)}</ul></>}
      {current.groups.length>0&&<><p>Deletion removes these empty-scope group annotations:</p><ul>{current.groups.map(g=><li key={g.id}>{g.name} · <code>{g.id}</code></li>)}</ul></>}
      {current.views.length > 0 && <>
        <p>Deleting the scope also removes these saved views:</p>
        <ul>{current.views.map(({ id, name }) => <li key={id}>{name} · <code>{id}</code></li>)}</ul>
      </>}
      {canDelete && <p>Remove “{current.name}”? Its owning component stays in the parent scope.</p>}
      <div className={styles.editorActions}>
        <button type="button" disabled={blocked || !canDelete} onClick={async () => {
          if (canDelete && await commands.dispatch({ kind: "scope.delete", payload: {
            id: scope.id, previewFingerprint: current.fingerprint,
          } })) setPreview(undefined);
        }}>Delete empty scope</button>
        <button type="button" onClick={() => setPreview(undefined)}>Cancel scope deletion</button>
      </div>
    </div>}
  </section>;
}
