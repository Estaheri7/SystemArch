import assert from "node:assert/strict";
import { test } from "node:test";
import { artifactChildren, artifactParts } from "@systemarch/domain";
import { agentInstructions, agentLimits, agentTools, applyInput, createGrantSchema, framedBytes, getInput, previewInput, queryInput } from "@systemarch/local-http/agent";
import { z } from "zod";
import { commerceCommands, uuid } from "./support/commerce.js";

const context = { projectId: uuid(1), branchId: uuid(2) };

test("the public tool list has exactly ten names and stays small", () => {
  assert.deepEqual(agentTools.map(({ name }) => name), ["systemarch_context", "systemarch_query", "systemarch_get", "systemarch_changes", "systemarch_schema", "systemarch_preview", "systemarch_proposal", "systemarch_apply", "systemarch_import", "systemarch_source"]);
  const list = agentTools.map(({ name, description, input }) => ({ name, description, inputSchema: z.toJSONSchema(input, { io: "input" }) }));
  assert.ok(Buffer.byteLength(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: list } })) <= 16 * 1024);
  assert.ok(agentInstructions.length < 1_000);
});

test("inputs refuse unknown fields and values over a limit", () => {
  const good = { ...context, text: "order" };
  assert.ok(queryInput.safeParse(good).success);
  assert.ok(!queryInput.safeParse({ ...good, admin: true }).success);
  assert.ok(!queryInput.safeParse({ ...good, text: "x".repeat(257) }).success);
  assert.ok(!queryInput.safeParse({ ...good, limit: 51 }).success);
  assert.ok(!queryInput.safeParse({ ...good, maxBytes: 32 * 1024 + 1 }).success);
  assert.ok(!queryInput.safeParse({ ...good, projectId: "../../etc" }).success);
  assert.ok(!getInput.safeParse({ ...context, refs: Array.from({ length: 21 }, () => ({ kind: "component", id: uuid(3) })) }).success);
  assert.ok(!getInput.safeParse({ ...context, refs: [{ kind: "file", id: "x" }] }).success);
  const operation = { op: "group.delete", input: {} }, batch = { ...context, baseVersion: 0, clientRequestId: "request-1", operations: [operation] };
  assert.ok(previewInput.safeParse(batch).success);
  assert.ok(!previewInput.safeParse({ ...batch, operations: Array.from({ length: 26 }, () => operation) }).success);
  assert.ok(!previewInput.safeParse({ ...batch, operations: [] }).success);
  assert.ok(!previewInput.safeParse({ ...batch, approved: true }).success);
  // Apply takes a proposal and its digest, never commands.
  assert.ok(!applyInput.safeParse({ ...context, proposalId: uuid(4), digest: "a".repeat(64), operations: [operation] }).success);
});

test("a new connection reads only, and automatic apply needs its own confirmation", () => {
  const parsed = createGrantSchema.parse({ label: "Agent", contexts: [context] });
  assert.equal(parsed.mode, "read");
  assert.equal(parsed.expiresInDays, 30);
  assert.ok(!createGrantSchema.safeParse({ label: "Agent", contexts: [context], mode: "auto" }).success);
  assert.ok(createGrantSchema.safeParse({ label: "Agent", contexts: [context], mode: "auto", confirmAuto: true }).success);
  assert.ok(!createGrantSchema.safeParse({ label: "Agent", contexts: [] }).success);
});

test("sizes count UTF-8 bytes and the second JSON escaping", () => {
  assert.equal(framedBytes("🚚") - framedBytes(""), 4);
  assert.equal(framedBytes('"') - framedBytes(""), 2);
  assert.ok(agentLimits.defaultBytes < agentLimits.maxBytes);
});

test("artifact parts name the same items as the domain's own references", () => {
  for (const { kind, payload } of commerceCommands(uuid(9))) {
    if (kind !== "artifact.create") continue;
    const keys = (refs: readonly { kind: string; id: string }[]) => refs.map((ref) => `${ref.kind}:${ref.id}`).sort();
    assert.deepEqual(keys(artifactParts(payload as never).map(({ ref }) => ref)), keys(artifactChildren(payload as never).map(({ ref }) => ref)));
  }
});
