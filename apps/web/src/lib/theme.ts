import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";
const key = "systemarch.theme";
const listeners = new Set<() => void>();

/** Dark unless this browser was told otherwise. */
function stored(): Theme {
  try { return localStorage.getItem(key) === "light" ? "light" : "dark"; } catch { return "dark"; }
}
let theme = stored();

export const currentTheme = () => theme;
function show(next: Theme) {
  theme = next;
  document.documentElement.dataset.theme = next;
  for (const listener of listeners) listener();
}
export function setTheme(next: Theme) {
  try { localStorage.setItem(key, next); } catch { /* The choice then lasts until the page closes. */ }
  show(next);
}
/** Call once, before the page is drawn. Other open tabs follow the choice. */
export function startTheme() {
  show(theme);
  addEventListener("storage", (event) => { if (event.key === key) show(stored()); });
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useTheme = () => useSyncExternalStore(subscribe, currentTheme);
