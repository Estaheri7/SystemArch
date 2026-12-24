import { readFile } from "node:fs/promises";
import { maxComponents, maxNestedScopes, maxViews, scopePath } from "@systemarch/domain";
import type { ArchitectureDocument } from "@systemarch/domain";
import { z } from "zod";
import { ProjectProblem } from "./project-problem.js";

const lower = (hard: number, smallest = 1) => z.int().min(smallest).max(hard).default(hard);
/** Every default is also the hard limit, so a local setting can only be stricter. */
export const limitsSchema = z.strictObject({
  components: lower(maxComponents), relationships: lower(10_000), nestedScopes: lower(maxNestedScopes), artifacts: lower(5_000), views: lower(maxViews),
  stateMiB: lower(20), undoSteps: lower(100), undoMiB: lower(100), commandReceipts: lower(1_000), commandReceiptDays: lower(7),
});
export type Limits = z.infer<typeof limitsSchema>;

/** Read the optional limits file from the data folder. A mistake in it stops the start, so it is never ignored. */
export async function readLimits(file: string): Promise<Limits> {
  const text = await readFile(file, "utf8").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  });
  if (text === undefined) return limitsSchema.parse({});
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new LimitsProblem("limits.json is not valid JSON."); }
  const parsed = limitsSchema.safeParse(value);
  if (!parsed.success) throw new LimitsProblem(`limits.json is not valid. ${parsed.error.issues.slice(0, 5).map(({ path, message }) => `${path.join(".") || "File"}: ${message}`).join(" ")}`);
  return parsed.data;
}
export class LimitsProblem extends Error {}

const counted = {
  components: ({ semantic }: ArchitectureDocument) => Object.keys(semantic.components).length,
  relationships: ({ semantic }: ArchitectureDocument) => Object.keys(semantic.relationships ?? {}).length,
  artifacts: ({ semantic }: ArchitectureDocument) => Object.keys(semantic.artifacts ?? {}).length,
  views: ({ presentation }: ArchitectureDocument) => Object.keys(presentation.views ?? {}).length,
  nestedScopes: (document: ArchitectureDocument) => Object.keys(document.semantic.scopes).reduce((deepest, id) => Math.max(deepest, scopePath(document, id).length - 1), 0),
};
const names: Record<keyof typeof counted, string> = { components: "components", relationships: "relationships", artifacts: "engineering documents", views: "saved views", nestedScopes: "levels of nested interiors" };

/** Refuse growth past a local limit. A branch that is already larger can still be read, edited and reduced. */
export function checkLimits(limits: Limits, next: ArchitectureDocument, before?: ArchitectureDocument) {
  for (const key of Object.keys(counted) as (keyof typeof counted)[]) {
    const count = counted[key](next);
    if (count > limits[key] && (!before || count > counted[key](before))) {
      throw new ProjectProblem(413, "local_limit", `This would make ${count} ${names[key]}. The limit on this computer is ${limits[key]}. You can change it in limits.json in the data folder.`);
    }
  }
}
