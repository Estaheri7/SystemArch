import { useEffect, useRef, useState } from "react";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { hasUnsavedDraft } from "../projects/unsaved-draft.js";
import { readBranchVersion } from "./api.js";
import { usePolling } from "./polling.js";

const valuesOf = (form: HTMLFormElement) => JSON.stringify([...form.elements].map((element) =>
  element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio") ? element.checked
    : element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement ? element.value : null));

/** Notices text that somebody typed into any form and did not save, and a drag that is still going on. */
function useOpenWork(version: number) {
  const forms = useRef(new Map<HTMLFormElement, { saved: string; touched: boolean }>()), submitted = useRef<HTMLFormElement>(undefined), dragging = useRef(false);
  useEffect(() => {
    const controller = new AbortController(), options = { capture: true, signal: controller.signal };
    const formOf = ({ target }: Event) => target instanceof Element ? target.closest("form") : null;
    document.addEventListener("focusin", (event) => {
      const form = formOf(event);
      if (form && !forms.current.get(form)?.touched) forms.current.set(form, { saved: valuesOf(form), touched: false });
    }, options);
    document.addEventListener("input", (event) => {
      const form = formOf(event);
      if (!form) return;
      forms.current.set(form, { saved: forms.current.get(form)?.saved ?? "", touched: true });
      if (submitted.current === form) submitted.current = undefined;
    }, options);
    document.addEventListener("submit", (event) => { submitted.current = formOf(event) ?? undefined; }, options);
    document.addEventListener("pointerdown", () => { dragging.current = true; }, options);
    for (const name of ["pointerup", "pointercancel"] as const) window.addEventListener(name, () => { dragging.current = false; }, options);
    return () => controller.abort();
  }, []);
  // After a new version, forms without a draft show new values, and the submitted form is saved.
  useEffect(() => {
    for (const [form, entry] of forms.current) {
      if (!form.isConnected) forms.current.delete(form);
      else if (!entry.touched || form === submitted.current) forms.current.set(form, { saved: valuesOf(form), touched: false });
    }
    submitted.current = undefined;
  }, [version]);
  const hasDraft = () => hasUnsavedDraft() || [...forms.current].some(([form, { saved, touched }]) => touched && form.isConnected && valuesOf(form) !== saved);
  return { hasDraft, isBusy: () => dragging.current || document.querySelector("dialog[open]") !== null };
}

/**
 * Takes over changes that an agent or another window made to the open branch.
 * It asks only for a version number, and reads the model when that number is new.
 * Unsaved work stays as it is; `newer` then holds the version that waits.
 */
export function useExternalChanges(active: boolean, branchId: string, commands: ReturnType<typeof useBranchCommands>) {
  const [seen, setSeen] = useState(0);
  const { working: { workingVersion }, status, projectId } = commands;
  const current = useRef(commands);
  useEffect(() => { current.current = commands; });
  const { hasDraft, isBusy } = useOpenWork(workingVersion);

  const free = () => {
    const { kind } = current.current.status;
    return kind !== "saving" && kind !== "loading" && kind !== "conflict" && kind !== "error" && !hasDraft() && !isBusy();
  };
  async function check(signal: AbortSignal) {
    const { workingVersion: saved } = await readBranchVersion(projectId, branchId, signal);
    if (saved > current.current.working.workingVersion && free()) await current.current.sync(signal, free);
    if (!signal.aborted) setSeen(saved);
  }
  usePolling(active, check);

  const waiting = active && seen > workingVersion && status.kind !== "saving" && status.kind !== "loading" && status.kind !== "conflict";
  return {
    newer: waiting ? seen : undefined,
    async load() {
      if (hasDraft() && !window.confirm("Load the latest version? Text you have not saved can be lost.")) return;
      await commands.refresh();
    },
  };
}
