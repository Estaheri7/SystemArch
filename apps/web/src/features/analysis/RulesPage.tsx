import { builtinRules } from "@systemarch/analysis";
import { findingSeverities } from "@systemarch/domain";
import type { ReviewRule, ReviewSetting } from "@systemarch/domain";
import { useState } from "react";
import styles from "../projects/projects.module.css";
import { ConditionEditor, SelectorEditor } from "./ConditionEditor.js";
import type { PageProps } from "./shared.js";

type Draft = Omit<ReviewRule, "version">;
const newRule = (): Draft => ({
  id: crypto.randomUUID(), name: "", enabled: true, severity: "warning", selector: { category: "Compute" },
  condition: { op: "property", key: "timeout", test: "missing" }, message: "", suggestion: "",
});

export function RulesPage({ commands }: PageProps) {
  const { working, status, dispatch } = commands;
  const { reviewSettings = {}, reviewRules = {} } = working.state.semantic;
  const [draft, setDraft] = useState<Draft>();
  const busy = status.kind === "saving" || status.kind === "loading" || status.kind === "conflict";
  const configure = (ruleId: string, setting: ReviewSetting) => void dispatch({ kind: "review.configure", payload: { ruleId, setting } });
  const severity = (value: ReviewRule["severity"], change: (next: ReviewRule["severity"]) => void) => (
    <label>Severity<select value={value} disabled={busy} onChange={(event) => change(event.target.value as ReviewRule["severity"])}>
      {findingSeverities.map((name) => <option key={name}>{name}</option>)}
    </select></label>
  );
  return (
    <>
      <h2>Rules</h2>
      <p>Settings are saved with the project and its revisions.</p>
      {(status.kind === "error" || status.kind === "conflict") && <p role="alert">{status.message}</p>}
      <h3>Your rules</h3>
      {Object.values(reviewRules).map((rule) => (
        <section key={rule.id} className={styles.engineeringSection}>
          <h4>{rule.name}</h4>
          <p>{rule.message} <small>{rule.severity} · version {rule.version}{rule.enabled ? "" : " · off"}</small></p>
          <div className={styles.editorActions}>
            <button type="button" disabled={busy} onClick={() => { const { version: _version, ...next } = rule; setDraft(next); }}>Edit</button>
            <button type="button" disabled={busy} onClick={() => { const { version: _version, ...next } = rule; void dispatch({ kind: "review-rule.save", payload: { ...next, enabled: !rule.enabled } }); }}>{rule.enabled ? "Turn off" : "Turn on"}</button>
            <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Delete the rule “${rule.name}”?`)) void dispatch({ kind: "review-rule.delete", payload: { id: rule.id } }); }}>Delete</button>
          </div>
        </section>
      ))}
      {!draft && <button type="button" disabled={busy} onClick={() => setDraft(newRule())}>New rule</button>}
      {draft && (
        <form className={styles.form} onSubmit={(event) => {
          event.preventDefault();
          void dispatch({ kind: "review-rule.save", payload: draft })?.then((result) => { if (result) setDraft(undefined); });
        }}>
          <label>Name<input required maxLength={256} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          {severity(draft.severity, (next) => setDraft({ ...draft, severity: next }))}
          <SelectorEditor title="Components to check" value={draft.selector} change={(selector) => setDraft({ ...draft, selector })} />
          <h4>Report a component when</h4>
          <ConditionEditor value={draft.condition} change={(condition) => setDraft({ ...draft, condition })} depth={1} />
          <label>Message<input required maxLength={1_024} value={draft.message} onChange={(event) => setDraft({ ...draft, message: event.target.value })} /></label>
          <label>Suggestion<input maxLength={1_024} value={draft.suggestion} onChange={(event) => setDraft({ ...draft, suggestion: event.target.value })} /></label>
          <div className={styles.editorActions}>
            <button type="submit" className={styles.primaryAction} disabled={busy}>Save rule</button>
            <button type="button" onClick={() => setDraft(undefined)}>Cancel</button>
          </div>
        </form>
      )}
      <h3>Built-in rules</h3>
      {builtinRules.map((rule) => {
        const saved = reviewSettings[rule.id];
        const setting: ReviewSetting = saved ?? { enabled: rule.enabled ?? true };
        return (
          <section key={rule.id} className={styles.engineeringSection}>
            <h4>{rule.name}</h4>
            <p>{rule.description}</p>
            <div className={styles.engineeringTwo}>
              <label className={styles.checkbox}><input type="checkbox" checked={setting.enabled} disabled={busy} onChange={(event) => configure(rule.id, { ...setting, enabled: event.target.checked })} />On</label>
              {severity(setting.severity ?? rule.severity, (next) => configure(rule.id, { ...setting, severity: next }))}
              {Object.entries(rule.parameters ?? {}).map(([key, { label, default: initial }]) => (
                <label key={key}>{label}<input key={setting.parameters?.[key]} type="number" min={0} max={10_000} defaultValue={setting.parameters?.[key] ?? initial} disabled={busy} onBlur={({ target }) => {
                  if (Number.isInteger(target.valueAsNumber) && target.valueAsNumber >= 0 && target.valueAsNumber !== (setting.parameters?.[key] ?? initial)) configure(rule.id, { ...setting, parameters: { ...setting.parameters, [key]: target.valueAsNumber } });
                }} /></label>
              ))}
              {saved && <button type="button" disabled={busy} onClick={() => void dispatch({ kind: "review.configure", payload: { ruleId: rule.id, setting: null } })}>Reset</button>}
            </div>
          </section>
        );
      })}
    </>
  );
}
