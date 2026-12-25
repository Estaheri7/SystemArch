import { useEffect, useRef } from "react";

const quick = 5_000, slow = 60_000;

/**
 * Repeats a small request while the page is visible: soon after the last answer, less often after failures,
 * and at once when the person returns. It stops when `active` ends or the page unmounts.
 */
export function usePolling(active: boolean, run: (signal: AbortSignal) => Promise<unknown>) {
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController(), { signal } = controller;
    let timer: number | undefined, delay = quick, busy = false;
    const check = async () => {
      window.clearTimeout(timer);
      if (busy || document.hidden) return;
      busy = true;
      try { await latest.current(signal); delay = quick; } catch { delay = Math.min(delay * 2, slow); }
      busy = false;
      if (!signal.aborted) timer = window.setTimeout(check, delay);
    };
    const now = () => { void check(); };
    now();
    document.addEventListener("visibilitychange", now, { signal });
    window.addEventListener("focus", now, { signal });
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [active]);
}
