import { z } from "zod";

export const entityIdSchema = z.uuid().refine((value) => value === value.toLowerCase(), {
  message: "Use a lowercase UUID.",
});
// SemVer 2.0.0, including prerelease and build identifiers.
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;

export const definitionRefSchema = z.strictObject({
  definitionId: z.string().max(256).regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*\/[a-z0-9]+(?:[.-][a-z0-9]+)*$/),
  version: z.string().max(128).regex(semver),
}).readonly();

export const entityRefSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("scope"), id: entityIdSchema }),
  z.strictObject({ kind: z.literal("component"), id: entityIdSchema }),
]).readonly();
