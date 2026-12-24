import { definitionKey } from "@systemarch/domain";
import type { Blueprint, BlueprintSelection } from "@systemarch/domain";
import type { Branch, PackSummary, Project } from "@systemarch/local-http";
import { useState } from "react";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { previewBlueprint } from "./api.js";
import { PackInfoForm } from "./PackForms.js";

type Working = ReturnType<typeof useBranchCommands>["working"];

export function Choices({ title, items, chosen, change }: {
  title: string; items: { id: string; label: string }[]; chosen: string[]; change: (ids: string[]) => void;
}) {
  if (!items.length) return null;
  return (
    <fieldset>
      <legend>{title}</legend>
      {items.map(({ id, label }) => (
        <label key={id} className={styles.checkbox}>
          <input type="checkbox" checked={chosen.includes(id)} onChange={(event) => change(event.target.checked ? [...chosen, id] : chosen.filter((entry) => entry !== id))} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

export function BlueprintCapture({ project, branch, working, added }: {
  project: Project; branch: Branch; working: Working; added: (pack: PackSummary) => Promise<void>;
}) {
  const { semantic, presentation } = working.state;
  const [selection, setSelection] = useState<BlueprintSelection>({
    mode: "project", scopeId: semantic.rootScopeId, componentIds: [], artifactIds: [], viewIds: [], omitIds: [], parameters: [],
  });
  const [preview, setPreview] = useState<Blueprint>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function change(next: Partial<BlueprintSelection>) {
    setPreview(undefined);
    setSelection({ ...selection, omitIds: [], ...next });
  }
  async function review(next: BlueprintSelection) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setPreview(await previewBlueprint(project.id, branch.id, working.workingVersion, next));
      setSelection(next);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }

  const scoped = Object.values(semantic.components).filter(({ scopeId }) => scopeId === selection.scopeId);
  const definitions = new Map((semantic.definitions ?? []).map(({ definition }) => [definitionKey(definition.id, definition.version), definition]));
  const parameterChoices = Object.values(semantic.components).flatMap((component) =>
    (definitions.get(definitionKey(component.definitionRef.definitionId, component.definitionRef.version))?.properties ?? [])
      .filter(({ type }) => type !== "reference" && type !== "list")
      .map((property) => ({ id: `${component.id}/${property.key}`, label: `${component.name}: ${property.label}`, componentId: component.id, propertyKey: property.key })));
  const inside = preview && new Set(Object.keys((preview.graph as unknown as typeof working.state).semantic.components));

  return (
    <>
      <h2>New blueprint</h2>
      <p>Save part of this branch as a template. Nothing outside your selection is included without being listed below.</p>
      <div className={styles.form}>
        <label>Content<select value={selection.mode} onChange={(event) => change({ mode: event.target.value as BlueprintSelection["mode"], componentIds: [] })}>
          <option value="project">Whole project</option><option value="scope">One scope</option><option value="components">Selected components</option>
        </select></label>
        {selection.mode !== "project" && (
          <label>Scope<select value={selection.scopeId} onChange={(event) => change({ scopeId: event.target.value, componentIds: [] })}>
            {Object.values(semantic.scopes).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
        )}
        {selection.mode === "components" && (
          <Choices title="Components" items={scoped.map(({ id, name }) => ({ id, label: name }))} chosen={selection.componentIds} change={(componentIds) => change({ componentIds })} />
        )}
        {selection.mode !== "project" && (
          <Choices title="Engineering documents to include" items={Object.values(semantic.artifacts ?? {}).map(({ id, title, kind }) => ({ id, label: `${title} · ${kind}` }))}
            chosen={selection.artifactIds} change={(artifactIds) => change({ artifactIds })} />
        )}
        <Choices title="Views to include" items={Object.values(presentation.views ?? {}).map((view) => ({ id: view.id, label: `${view.name} · ${semantic.scopes[view.scopeId]?.name ?? ""}` }))}
          chosen={selection.viewIds} change={(viewIds) => change({ viewIds })} />
        <button type="button" disabled={busy} onClick={() => void review(selection)}>Review content</button>
        {error && <p role="alert">{error}</p>}
      </div>
      {preview && inside && (
        <section className={styles.engineeringSection} aria-label="Blueprint content">
          <h3>Included</h3>
          <p>{inside.size} components, {preview.definitions.length} definitions, {preview.attachments.length} images. Text in descriptions and documents is copied as written, so check it for private details.</p>
          {preview.omitted.length > 0 && <><h3>Removed</h3><ul>{preview.omitted.map((entry) => <li key={entry}>{entry}</li>)}</ul></>}
          {preview.externals.length > 0 && (
            <>
              <h3>References outside the selection</h3>
              <p>These stay as named connections that you bind on use. Omit any that you do not want to share.</p>
              <ul>{preview.externals.map((external) => (
                <li key={external.id}>
                  <strong>{external.label}</strong> ({external.kind}), used by {external.usedBy.join(", ")}{" "}
                  <button type="button" disabled={busy} onClick={() => void review({ ...selection, omitIds: [...selection.omitIds, external.id] })}>Omit</button>
                </li>
              ))}</ul>
            </>
          )}
          <PackInfoForm group="blueprints" action="Save blueprint" added={added} build={(info) => ({
            ...info, kind: "blueprint", projectId: project.id, branchId: branch.id, expectedWorkingVersion: working.workingVersion, selection,
          })}>
            <Choices title="Values to ask for on use" items={parameterChoices.filter(({ componentId }) => inside.has(componentId))}
              chosen={selection.parameters.map(({ componentId, propertyKey }) => `${componentId}/${propertyKey}`)}
              change={(ids) => setSelection({ ...selection, parameters: ids.flatMap((id, index) => {
                const choice = parameterChoices.find((entry) => entry.id === id);
                return choice ? [{ key: `value-${index + 1}`, label: choice.label.slice(0, 256), componentId: choice.componentId, propertyKey: choice.propertyKey }] : [];
              }) })} />
          </PackInfoForm>
        </section>
      )}
    </>
  );
}
