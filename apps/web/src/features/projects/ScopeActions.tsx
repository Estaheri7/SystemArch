import type { Component } from "@systemarch/domain";
import { interiorBlocker } from "@systemarch/domain";
import { useState } from "react";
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
