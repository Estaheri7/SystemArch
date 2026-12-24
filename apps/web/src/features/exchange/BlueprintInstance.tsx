import { checkBlueprint, parameterProperty, traceRefLabel, traceRefs } from "@systemarch/domain";
import type { InstantiateOptions, PropertyValues, TraceRef } from "@systemarch/domain";
import type { Branch, PackSummary, Project } from "@systemarch/local-http";
import { useEffect, useMemo, useState } from "react";
import { errorMessage, projectPage } from "../projects/api.js";
import styles from "../projects/projects.module.css";
import { formatValue, parseValue } from "../projects/property-values.js";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { instantiate, instantiateProject, previewInstance, readBlueprint } from "./api.js";

const omit = "omit";

export function BlueprintInstance({ pack, project, branch, commands }: {
  pack: PackSummary; project: Project; branch: Branch; commands: ReturnType<typeof useBranchCommands>;
}) {
  const { working } = commands;
  const { semantic } = working.state;
  const [blueprint, setBlueprint] = useState<Awaited<ReturnType<typeof readBlueprint>>["blueprint"]>();
  const [target, setTarget] = useState(semantic.rootScopeId);
  const [name, setName] = useState(pack.name);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const newProject = target === "";

  useEffect(() => {
    let active = true;
    void readBlueprint(pack.packId, pack.version).then((details) => { if (active) setBlueprint(details.blueprint); })
      .catch((error: unknown) => { if (active) setFeedback({ error: true, message: errorMessage(error) }); });
    return () => { active = false; };
  }, [pack.packId, pack.version]);
  const template = useMemo(() => blueprint && checkBlueprint(blueprint), [blueprint]);
  const refs = useMemo(() => traceRefs(working.state), [working.state]);
  if (!blueprint || !template) return feedback ? <p role="alert">{feedback.message}</p> : <p role="status">Loading blueprint…</p>;

  function options(): InstantiateOptions {
    const bindings: Record<string, TraceRef> = {}, omitIds: string[] = [];
    for (const { id, label } of blueprint!.externals) {
      const choice = newProject ? omit : choices[id];
      if (choice === omit) { omitIds.push(id); continue; }
      const ref = refs.find((entry) => entry.id === choice);
      if (!ref) throw new Error(`Choose what “${label}” connects to, or leave it out.`);
      bindings[id] = ref;
    }
    const chosen: PropertyValues = {};
    for (const parameter of blueprint!.parameters) {
      const value = parseValue(parameterProperty(template!, parameter)!, values[parameter.key] ?? "");
      if (value !== undefined) chosen[parameter.key] = value;
    }
    return { bindings, omitIds, values: chosen };
  }

  async function run(action: () => Promise<string | undefined>) {
    if (busy) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const message = await action();
      if (message) setFeedback({ error: false, message });
    } catch (error) { setFeedback({ error: true, message: errorMessage(error) }); } finally { setBusy(false); }
  }
  const input = () => ({ ...options(), packId: pack.packId, version: pack.version, scopeId: target, expectedWorkingVersion: working.workingVersion });

  return (
    <form className={styles.form} onSubmit={(event) => {
      event.preventDefault();
      void run(async () => {
        if (newProject) {
          const created = await instantiateProject({ ...options(), packId: pack.packId, version: pack.version, name });
          window.location.assign(projectPage(created.id));
          return undefined;
        }
        await instantiate(project.id, branch.id, input());
        await commands.refresh();
        return "Added with new IDs. Undo removes it in one step.";
      });
    }}>
      <h3>Use this blueprint</h3>
      <label>Add to<select value={target} onChange={(event) => setTarget(event.target.value)}>
        {Object.values(semantic.scopes).map((scope) => <option key={scope.id} value={scope.id}>{scope.name}</option>)}
        <option value="">A new project</option>
      </select></label>
      {newProject && <label>Project name<input value={name} required maxLength={256} onChange={(event) => setName(event.target.value)} /></label>}
      {blueprint.externals.length > 0 && (newProject
        ? <p>A new project has nothing to connect to, so these are left out: {blueprint.externals.map(({ label }) => label).join(", ")}.</p>
        : blueprint.externals.map(({ id, kind, label, usedBy }) => (
          <label key={id}>{label} ({kind}), used by {usedBy.join(", ")}
            <select required value={choices[id] ?? ""} onChange={(event) => setChoices({ ...choices, [id]: event.target.value })}>
              <option value="">Choose</option>
              <option value={omit}>Leave out</option>
              {refs.filter((ref) => ref.kind === kind).map((ref) => <option key={ref.id} value={ref.id}>{traceRefLabel(working.state, ref)}</option>)}
            </select>
          </label>
        )))}
      {blueprint.parameters.map((parameter) => {
        const property = parameterProperty(template, parameter)!;
        const current = template.semantic.components[parameter.componentId]?.values?.[parameter.propertyKey] ?? property.default;
        const shown = current !== null && typeof current === "object" && "unit" in current ? `${current.value} ${current.unit}` : formatValue(current);
        const text = values[parameter.key] ?? "";
        const set = (value: string) => setValues({ ...values, [parameter.key]: value });
        const listed = property.type === "enum" ? property.options : property.type === "boolean" ? ["true", "false"] : undefined;
        return (
          <label key={parameter.key}>{parameter.label}{property.type === "quantity" ? ` (${property.unit})` : ""}
            {listed ? (
              <select value={text} onChange={(event) => set(event.target.value)}>
                <option value="">Keep {shown || "unknown"}</option>
                {listed.map((option) => <option key={option}>{option}</option>)}
              </select>
            ) : <input value={text} placeholder={`Keep ${shown || "unknown"}`} onChange={(event) => set(event.target.value)} />}
          </label>
        );
      })}
      <div className={styles.editorActions}>
        {!newProject && <button type="button" disabled={busy} onClick={() => void run(async () => {
          const omitted = await previewInstance(project.id, branch.id, input());
          return omitted.length ? `Ready. ${omitted.join(" ")}` : "Ready. Nothing is left out.";
        })}>Check first</button>}
        <button type="submit" className={styles.primaryAction} disabled={busy}>{newProject ? "Create project" : "Add to scope"}</button>
      </div>
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
    </form>
  );
}
