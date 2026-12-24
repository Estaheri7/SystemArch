/** Names to show for a list. A short ID is added only where two entries share a name. */
export function uniqueNames(items: readonly { id: string; name: string }[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const { name } of items) count.set(name, (count.get(name) ?? 0) + 1);
  return new Map(items.map(({ id, name }) => [id, count.get(name) === 1 ? name : `${name} · ${id.slice(0, 8)}`]));
}
