import { useEffect } from "react";

// Only one editor with a draft is open at a time.
let unsaved = false;
const usual = "Discard the unsaved changes?";
let question = usual;

/** Protects a draft while `active`, also when the page closes or another branch opens. */
export function useUnsavedDraft(active: boolean, ask = usual) {
  useEffect(() => {
    if (!active) return;
    unsaved = true;
    question = ask;
    const warn = (event: BeforeUnloadEvent) => { if (unsaved) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => {
      unsaved = false;
      window.removeEventListener("beforeunload", warn);
    };
  }, [active, ask]);
}

export const hasUnsavedDraft = () => unsaved;

/** Ask before an action that would close the open editor. */
export function mayDiscardDraft() {
  if (unsaved && !window.confirm(question)) return false;
  unsaved = false;
  return true;
}
