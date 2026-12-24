import { useEffect } from "react";

// Only one editor with a draft is open at a time.
let unsaved = false;

/** Protects a draft while `active`, also when the page closes or another branch opens. */
export function useUnsavedDraft(active: boolean) {
  useEffect(() => {
    if (!active) return;
    unsaved = true;
    const warn = (event: BeforeUnloadEvent) => { if (unsaved) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => {
      unsaved = false;
      window.removeEventListener("beforeunload", warn);
    };
  }, [active]);
}

/** Ask before an action that would close the open editor. */
export function mayDiscardDraft() {
  if (unsaved && !window.confirm("Discard the unsaved changes?")) return false;
  unsaved = false;
  return true;
}
