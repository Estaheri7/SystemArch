import type { Catalog } from "@systemarch/catalog";
import { planReplacement, previewUpgrade, suggestReplacement } from "@systemarch/domain";
import type { Component, DefinitionPin, DefinitionRef, PropertyValues, ReplacementChoices } from "@systemarch/domain";
import { useMemo, useState } from "react";
import { errorMessage } from "./api.js";
import { formatValue, parseValue } from "./property-values.js";
import { RemovalSummary } from "./RemovalDialog.js";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

/** Replace the interior of a composite instance, choosing which items keep their identity. */
export function ReplacementEditor({ component, pin, catalog, commands, blocked, done }: {
  component: Component; pin: DefinitionPin; catalog: Catalog; commands: ReturnType<typeof useBranchCommands>; blocked: boolean; done: () => void;
}) {
  const { state, workingVersion } = commands.working, { definition } = pin;
  const resolve = useMemo(() => (ref: DefinitionRef) => [...state.semantic.definitions ?? [], ...catalog].find((entry) => entry.definition.id === ref.definitionId && entry.definition.version === ref.version), [state, catalog]);
  const start = useMemo(() => {
    try { return { suggestion: suggestReplacement(state, component.id, pin, resolve), values: previewUpgrade(state, component.id, pin)! }; } catch (error) { return { problem: errorMessage(error) }; }
  }, [state, component.id, pin, resolve]);
  const [edited, setEdited] = useState<{ version: number; choices: ReplacementChoices }>(), [drafts, setDrafts] = useState<Record<string, string>>({}), [confirmed, setConfirmed] = useState("");
  const choices = edited?.version === workingVersion ? edited.choices : start.suggestion?.choices;

  const preview = useMemo(() => {
    if (!choices || !start.values) return undefined;
    try {
      const values: PropertyValues = { ...start.values.values };
      for (const property of definition.properties) {
        const draft = drafts[property.key];
        if (draft === undefined) continue;
        const value = parseValue(property, draft);
        if (value === undefined) delete values[property.key]; else values[property.key] = value;
      }
      return { values, plan: planReplacement(state, component.id, pin, values, choices, resolve, () => crypto.randomUUID(), 0) };
    } catch (error) { return { problem: errorMessage(error) }; }
  }, [state, component.id, pin, resolve, choices, drafts, start.values, definition]);
  if (!start.suggestion || !choices) return <p role="alert">{start.problem}</p>;
  const { suggestion } = start, signature = JSON.stringify([workingVersion, choices, drafts]);
  const change = (next: Partial<ReplacementChoices>) => setEdited({ version: workingVersion, choices: { ...choices, ...next } });
  const assign = (map: Record<string, string>, from: string, to: string) => {
    const next = Object.fromEntries(Object.entries(map).filter(([key, value]) => key !== from && value !== to));
    return to ? { ...next, [from]: to } : next;
  };

  return <form className={styles.scopeForm} onSubmit={async (event) => {
    event.preventDefault();
    if (!preview?.plan?.document || confirmed !== signature) return;
    if (await commands.dispatch({ kind: "component.upgrade", payload: {
      id: component.id, target: { definitionId: definition.id, version: definition.version }, previewVersion: workingVersion, values: preview.values, removeRelationshipIds: [], confirm: true, replacement: choices,
    } })) done();
  }}>
    <p>The interior is replaced by a new copy of {definition.name} {definition.version}. Matched items keep their ID, so connections, contracts, traces, deployments and scenarios stay linked. Their names, values and layout come from the new version.</p>
    {definition.properties.map((property) => {
      const saved = start.values.values[property.key];
      return <label key={property.key}>{property.label}{property.type === "quantity" ? ` (${property.unit})` : ""}
        <input value={drafts[property.key] ?? (saved && typeof saved === "object" && "unit" in saved ? String(saved.value) : formatValue(saved))} disabled={blocked}
          onChange={({ target }) => setDrafts({ ...drafts, [property.key]: target.value })} /></label>;
    })}
    {suggestion.ports.length > 0 && <h4>Public ports</h4>}
    {suggestion.ports.map((port) => <label key={port.id}>{port.name}
      <select value={choices.ports[port.id] ?? ""} disabled={blocked} onChange={({ target }) => change({ ports: assign(choices.ports, port.id, target.value) })}>
        <option value="">Remove with its connections</option>{definition.defaultInterfaces.map(({ key, label, direction }) => <option key={key} value={key}>{label} ({direction})</option>)}
      </select></label>)}
    {suggestion.current.length > 0 && <h4>Interior components</h4>}
    {suggestion.current.map((entry) => <label key={entry.id}>{entry.path}
      <select value={choices.components[entry.id] ?? ""} disabled={blocked} onChange={({ target }) => change({ components: assign(choices.components, entry.id, target.value) })}>
        <option value="">Remove</option>{suggestion.target.map((option) => <option key={option.id} value={option.id}>{option.path}</option>)}
      </select></label>)}
    {preview?.problem && <p role="alert">{preview.problem}</p>}
    {preview?.plan && <>
      <p role="status">{preview.plan.kept.length} items keep their ID{preview.plan.document ? `, ${preview.plan.added} are added` : ""}.</p>
      <RemovalSummary plan={preview.plan} />
      {preview.plan.owned.length > 0 && <label className={styles.checkbox}><input type="checkbox" checked={choices.deleteOwned} disabled={blocked} onChange={({ target }) => change({ deleteOwned: target.checked })} />
        Also delete the {preview.plan.owned.length} artifacts that belong to removed items</label>}
      <label className={styles.checkbox}><input type="checkbox" checked={confirmed === signature} onChange={({ target }) => setConfirmed(target.checked ? signature : "")} />I have reviewed these changes, including edits inside this interior that will be lost.</label>
      <button type="submit" disabled={blocked || !preview.plan.document || confirmed !== signature}>Replace interior</button>
    </>}
  </form>;
}
