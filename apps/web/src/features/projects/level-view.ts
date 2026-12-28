import type { View } from "@systemarch/domain";

/**
 * The view of another level to open, so that going in or out keeps the 3D world or the diagram in use.
 * A level without that kind gets a new, not yet saved, view. Interiors start with a diagram only.
 */
export function levelView(views: Record<string, View> | undefined, scopeId: string, kind: View["kind"], chosen?: string | null): { view: View; saved: boolean } {
  const there = Object.values(views ?? {}).filter((view) => view.scopeId === scopeId && view.kind === kind)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const saved = there.find(({ id }) => id === chosen) ?? there[0];
  if (saved) return { view: saved, saved: true };
  return { view: { id: crypto.randomUUID(), scopeId, kind, name: kind === "world" ? "World" : "Structure", layoutByEntityId: {} }, saved: false };
}
