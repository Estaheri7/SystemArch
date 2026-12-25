import { visualsPath } from "@systemarch/local-http";
import type { VisualEntry } from "@systemarch/local-http";
import { useEffect, useSyncExternalStore } from "react";
import { readVisuals } from "./api.js";

type Visuals = ReadonlyMap<string, VisualEntry>;
let visuals: Visuals = new Map();
let requested = false;
const listeners = new Set<() => void>();

/** Reload installed visuals. Components keep their category style if this fails. */
export async function refreshVisuals() {
  requested = true;
  const entries = await readVisuals();
  visuals = new Map(entries.map((entry) => [`${entry.id}@${entry.version}`, entry]));
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useVisuals() {
  useEffect(() => {
    if (!requested) void refreshVisuals().catch(() => { requested = false; });
  }, []);
  return useSyncExternalStore(subscribe, () => visuals);
}

export const visualKey = (ref: { id: string; version: string }) => `${ref.id}@${ref.version}`;
export const iconUrl = (hash: string) => `${visualsPath}/icons/${hash}`;

const number = (color: string) => Number.parseInt(color.slice(1), 16);
export const visualColors = ({ colors }: Pick<VisualEntry, "colors">) =>
  ({ top: number(colors.top), left: number(colors.left), right: number(colors.right), accent: number(colors.accent) });

const icons = new Map<string, Promise<HTMLImageElement>>();
export function loadIcon(hash: string) {
  const cached = icons.get(hash);
  if (cached) return cached;
  const image = new Image();
  image.src = iconUrl(hash);
  const loading = image.decode().then(() => image);
  icons.set(hash, loading);
  loading.catch(() => icons.delete(hash));
  return loading;
}
