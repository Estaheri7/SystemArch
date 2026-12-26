import { queryGraph } from "@systemarch/analysis";
import type { GraphHit } from "@systemarch/analysis";
import { isPlainObject, relationshipKinds, traceRefSchema } from "@systemarch/domain";
import type { Relationship } from "@systemarch/domain";
import type { RunDetail } from "@systemarch/local-http";
import { agentInterfaceVersion, agentLimits } from "@systemarch/local-http/agent";
import type { AgentRef, changesInput, contextInput, getInput, queryInput } from "@systemarch/local-http/agent";
import type { z } from "zod";
import type { AgentRepository } from "../../infra/db/agents.js";
import type { Storage } from "../exchange/exchange.js";
import { compare, compareItems, definitionItem, itemKey } from "./model-index.js";
import type { Item } from "./model-index.js";
import { budgetOf, fitItems, jsonFits, sha256, textPage, tooLarge } from "./paging.js";
import type { CursorSigner } from "./paging.js";
import type { Caller, Context } from "./policy.js";
import { AgentProblem } from "./problem.js";
import type { Deadline } from "./problem.js";
import { computed, detail, fieldValue, layout, links, summary } from "./projection.js";
import { registryRevision } from "./registry.js";
import type { Snapshot, SnapshotReader } from "./snapshots.js";

/** How much authored text one body search may look at. */
const maxSearchBytes = 8 * 1024 * 1024;
const fold = (value: string) => value.normalize("NFKC").toLowerCase();
const at = (snapshot: Snapshot) => ({ ...snapshot.context, version: snapshot.version });
type Found = { item: Item; hit?: GraphHit };

export function agentReads(storage: Storage, agents: AgentRepository, snapshots: SnapshotReader, cursors: CursorSigner) {
  const { repository, catalog, runs } = storage;
  /** Definitions that ship with the app. A person's own ones stay private to the branches that use them. */
  let builtIn: Item[] | undefined;
  const builtInDefinitions = () => builtIn ??= catalog.list().filter(({ definition }) => definition.provenance.source === "builtin").map(({ definition }) => definitionItem(definition, "built-in"));

  /** Saved revisions that led to the current state of this branch. Other branches stay invisible. */
  function revisionItems({ projectId, branchId }: Context): Item[] {
    const head = repository.revisions.head(projectId, branchId), all = new Map(repository.revisions.list(projectId).map((entry) => [entry.id, entry]));
    const seen = new Set<string>(), pending = head ? [head] : [];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      pending.push(...all.get(id)?.parents ?? []);
    }
    return [...all.values()].filter(({ id }) => seen.has(id)).map((entry) => ({ kind: "revision", id: entry.id, name: entry.label, type: entry.kind, value: { ...entry } }));
  }
  function runItems(context: Context): Item[] {
    const visible = new Set(revisionItems(context).map(({ id }) => id));
    return runs.list(context.projectId).filter(({ revisionId }) => visible.has(revisionId))
      .map((run) => ({ kind: "run", id: run.id, name: run.label || run.scenarioName, type: run.scenarioName, status: run.status, value: { ...run } }));
  }
  function runItem(context: Context, id: string): Item | undefined {
    const item = runItems(context).find((entry) => entry.id === id);
    if (!item) return undefined;
    const { result, ...run }: RunDetail = runs.read(context.projectId, id);
    // The slices of time are for drawing the replay. An agent gets the measured results.
    const { activity: _activity, ...measured } = result ?? {};
    return { ...item, value: { ...run, measured: "simulation", result: result && measured } };
  }
  function findingItems(snapshot: Snapshot): Item[] {
    return snapshot.review.findings.map((finding) => ({
      kind: "finding", id: sha256(finding.id).slice(0, 32), name: finding.message, type: finding.ruleId, status: finding.severity,
      value: { ruleId: finding.ruleId, ruleName: finding.ruleName, severity: finding.severity, certainty: finding.certainty, message: finding.message, suggestion: finding.suggestion, subjects: finding.subjectRefs, evidence: finding.evidenceRefs },
    }));
  }

  function resolve(snapshot: Snapshot, ref: AgentRef): Item | undefined {
    switch (ref.kind) {
      case "finding": return findingItems(snapshot).find(({ id }) => id === ref.id);
      case "revision": return revisionItems(snapshot.context).find(({ id }) => id === ref.id);
      case "run": return runItem(snapshot.context, ref.id);
      case "definition": return snapshot.index.get(ref) ?? builtInDefinitions().find(({ id }) => id === ref.id);
      default: return snapshot.index.get(ref);
    }
  }

  /** Direct contents of an item. Group members belong to their scope, so they are looked up by ID. */
  function childrenOf(snapshot: Snapshot, ref: AgentRef): readonly Item[] {
    if (ref.kind !== "group") return snapshot.index.children(ref);
    return (snapshot.document.semantic.groups?.[ref.id]?.memberIds ?? []).flatMap((id) => snapshot.index.get({ kind: "component", id }) ?? []).sort(compareItems);
  }

  function context(caller: Caller, input: z.infer<typeof contextInput>) {
    const choices = agents.contexts(caller.id);
    const chosen = input.branchId !== undefined ? { projectId: input.projectId!, branchId: input.branchId }
      : choices.length === 1 ? { projectId: choices[0]!.project_id, branchId: choices[0]!.branch_id } : undefined;
    if (!chosen) {
      const scope = cursors.scope("context", {}, 0, null), offset = cursors.read(caller, scope, input.cursor);
      const base = { mode: caller.mode, total: choices.length };
      const picked = fitItems(base, "contexts", choices.slice(offset), agentLimits.defaultBytes, input.limit ?? agentLimits.defaultItems, (entry) =>
        ({ projectId: entry.project_id, project: entry.project_name.slice(0, 120), branchId: entry.branch_id, branch: entry.branch_name.slice(0, 120), version: entry.working_version }), "Lower the limit.");
      const next = offset + picked.length;
      return { ...base, contexts: picked, ...(next < choices.length && { next: cursors.issue(caller, scope, next) }), hint: "Repeat with projectId and branchId for details." };
    }
    const entry = choices.find(({ branch_id }) => branch_id === chosen.branchId)!, snapshot = snapshots.read(chosen), { semantic } = snapshot.document;
    const counts: Record<string, number> = {};
    for (const { kind } of snapshot.index.sorted) counts[kind] = (counts[kind] ?? 0) + 1;
    return {
      at: at(snapshot), project: entry.project_name.slice(0, 120), branch: entry.branch_name.slice(0, 120),
      rootScope: { kind: "scope", id: semantic.rootScopeId, name: semantic.scopes[semantic.rootScopeId]!.name.slice(0, 120) },
      counts, mode: caller.mode, mayPropose: caller.mode !== "read", mayApplyAdditions: caller.mode === "auto",
      derived: ["finding", "run", "revision"], interface: agentInterfaceVersion, operations: registryRevision,
      limits: { items: agentLimits.maxItems, refs: agentLimits.maxRefs, bytes: agentLimits.defaultBytes, maxBytes: agentLimits.maxBytes, operations: agentLimits.maxOperations },
    };
  }

  function related(snapshot: Snapshot, input: NonNullable<z.infer<typeof queryInput>["related"]>) {
    const start = traceRefSchema.safeParse(input.ref);
    if (!start.success || !snapshot.index.get(input.ref)) throw new AgentProblem("invalid_reference", "Links can only be followed from an existing architecture or engineering item.", { hint: "Use a ref from systemarch_query." });
    const kinds = input.relationshipKinds ?? [], unknown = kinds.find((kind) => !(relationshipKinds as readonly string[]).includes(kind));
    if (unknown !== undefined) throw new AgentProblem("invalid_input", "This relationship kind does not exist.", { hint: `Use ${relationshipKinds.join(", ")}.` });
    const direction = { out: "outbound", in: "inbound", both: "both" } as const;
    return queryGraph(snapshot.graph, {
      start: start.data, direction: direction[input.direction ?? "both"], maxDepth: input.depth ?? 1, maxNodes: agentLimits.maxNodes,
      families: input.families ?? (kinds.length ? ["connections"] : ["connections", "containment", "ports", "contracts", "trace", "engineering", "deployment"]), relationshipKinds: kinds as Relationship["kind"][],
    });
  }

  function candidates(snapshot: Snapshot, input: z.infer<typeof queryInput>): { found: Found[]; incomplete: boolean } {
    const kinds = new Set(input.kinds ?? []);
    for (const alone of ["finding", "run", "revision"] as const) {
      if (!kinds.has(alone)) continue;
      if (kinds.size > 1 || input.related || input.parent) throw new AgentProblem("invalid_input", `Ask for ${alone} on its own, without parent or related.`);
      const items = alone === "finding" ? findingItems(snapshot) : alone === "run" ? runItems(snapshot.context) : revisionItems(snapshot.context);
      return { found: items.map((item) => ({ item })), incomplete: alone === "finding" && snapshot.review.truncated };
    }
    if (input.related) {
      if (input.parent) throw new AgentProblem("invalid_input", "Use parent or related, not both.");
      const { hits, truncated } = related(snapshot, input.related);
      return { found: hits.flatMap((hit) => { const item = snapshot.index.get(hit.ref); return item ? [{ item, hit }] : []; }), incomplete: truncated };
    }
    if (input.parent) {
      if (!resolve(snapshot, input.parent)) throw new AgentProblem("invalid_reference", "The parent does not exist in this branch.");
      return { found: childrenOf(snapshot, input.parent).map((item) => ({ item })), incomplete: false };
    }
    const own = snapshot.index.sorted.map((item) => ({ item }));
    if (!kinds.has("definition")) return { found: own, incomplete: false };
    return { found: [...own, ...builtInDefinitions().filter(({ kind, id }) => !snapshot.index.items.has(itemKey(kind, id))).map((item) => ({ item }))], incomplete: false };
  }

  /** Looks through authored text inside one item, without the parts that are items themselves. */
  function bodyMatches(item: Item, needle: string, spend: (bytes: number) => boolean): boolean {
    const visit = (value: unknown): boolean => {
      if (typeof value === "string") return spend(value.length) && fold(value).includes(needle);
      if (Array.isArray(value)) return !value.some((entry) => isPlainObject(entry) && typeof entry.id === "string" && !("kind" in entry && Object.keys(entry).length === 2)) && value.some(visit);
      return isPlainObject(value) && Object.values(value).some(visit);
    };
    return visit(item.value);
  }

  function query(caller: Caller, input: z.infer<typeof queryInput>, deadline: Deadline) {
    const { cursor, limit, maxBytes, projectId, branchId, ...filters } = input;
    const snapshot = snapshots.read({ projectId, branchId }), scope = cursors.scope("query", snapshot.context, snapshot.version, filters);
    const offset = cursors.read(caller, scope, cursor);
    const { found, incomplete } = candidates(snapshot, input), kinds = new Set(input.kinds ?? []), needle = input.text === undefined ? undefined : fold(input.text);
    let searched = 0, cutShort = false;
    const spend = (bytes: number) => { searched += bytes; if (searched > maxSearchBytes) cutShort = true; return !cutShort; };
    const matches: (Found & { rank: number })[] = [];
    for (const [index, entry] of found.entries()) {
      if (index % 500 === 0) deadline.check();
      const { item } = entry;
      if (kinds.size && !kinds.has(item.kind)) continue;
      if (input.type !== undefined && item.type !== input.type && !item.type?.startsWith(`${input.type}@`)) continue;
      if (input.status !== undefined && item.status !== input.status) continue;
      if (input.tag !== undefined && !item.tags?.includes(input.tag)) continue;
      if (input.scopeId !== undefined && (item.kind === "finding" ? !subjectsIn(snapshot, item, input.scopeId) : item.scopeId !== input.scopeId)) continue;
      let rank = 0;
      if (needle !== undefined) {
        const name = fold(item.name);
        rank = item.id === input.text || name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2
          : [item.id, item.type ?? "", ...item.tags ?? []].some((value) => fold(value).includes(needle)) ? 3
          : input.searchBodies && bodyMatches(item, needle, spend) ? 4 : -1;
        if (rank < 0) continue;
      }
      matches.push({ ...entry, rank });
    }
    // Runs and revisions keep their newest-first order. Everything else has one fixed order.
    const listed = input.kinds?.length === 1 && ["run", "revision", "finding"].includes(input.kinds[0]!);
    matches.sort((a, b) => a.rank - b.rank || (a.hit?.depth ?? 0) - (b.hit?.depth ?? 0) || (listed ? 0 : compareItems(a.item, b.item)));
    const partial = incomplete || cutShort, base = { at: at(snapshot), total: matches.length, ...(partial && { incomplete: true, hint: "The search stopped at its limit. Narrow it to be sure." }) };
    const items = fitItems(base, "items", matches.slice(offset), budgetOf(input), limit ?? agentLimits.defaultItems, ({ item, hit }) => {
      const last = hit?.path.at(-1), from = hit && hit.depth > 1 ? hit.path.at(-2) : undefined;
      return {
        ...summary(item), ...(item.kind === "finding" && { subjects: (item.value.subjects as AgentRef[]).slice(0, 5) }),
        ...(last && { link: { kind: last.edge.kind, direction: last.reversed ? "in" : "out", ...(last.edge.via && { via: last.edge.via.id }), ...(hit!.depth > 1 && { depth: hit!.depth, from: refOf(from!.reversed ? from!.edge.from : from!.edge.to) }) } }),
      };
    }, "Raise maxBytes.");
    const next = offset + items.length;
    return { ...base, items, ...(next < matches.length && { next: cursors.issue(caller, scope, next) }) };
  }
  const refOf = ({ kind, id }: AgentRef) => ({ kind, id });
  const subjectsIn = (snapshot: Snapshot, item: Item, scopeId: string) => (item.value.subjects as AgentRef[]).some((ref) => snapshot.index.get(ref)?.scopeId === scopeId);

  function get(input: z.infer<typeof getInput>, deadline: Deadline) {
    const { projectId, branchId, refs, fields, text, offset } = input, snapshot = snapshots.read({ projectId, branchId }), budget = budgetOf(input);
    if (input.version !== undefined && input.version !== snapshot.version) {
      throw new AgentProblem("stale_version", "The branch changed since that version.", { hint: "Use systemarch_changes, then read again.", currentVersion: snapshot.version });
    }
    if ((text || offset !== undefined) && refs.length !== 1) throw new AgentProblem("invalid_input", "Paging works with exactly one ref.");
    const base = { at: at(snapshot) }, items = refs.map((ref) => ({ ref, item: resolve(snapshot, ref) }));
    const missing = items.filter(({ item }) => !item).map(({ ref }) => ref), found = items.flatMap(({ item }) => item ? [item] : []);
    if (!found.length) throw new AgentProblem("not_found", "None of these items exist in this branch.", { hint: "They may be deleted, or the kind does not match the ID.", currentVersion: snapshot.version });
    const [first] = found;

    if (text) {
      const { value } = fieldValue(first!, text.field);
      if (typeof value !== "string") throw new AgentProblem("invalid_input", "This field is not a text.", { hint: "Read detail first to see the fields." });
      return textPage(value, text.offset, (page) => ({ ...base, ref: refOf(first!), field: text.field, ...page }), budget);
    }
    if (offset !== undefined && fields) {
      if (fields.length !== 1) throw new AgentProblem("invalid_input", "Page through one field at a time.");
      const { value } = fieldValue(first!, fields[0]!);
      const entries = Array.isArray(value) ? value as unknown[] : isPlainObject(value) ? Object.entries(value).sort(([a], [b]) => compare(a, b)).map(([key, entry]) => ({ key, value: entry })) : undefined;
      if (!entries) throw new AgentProblem("invalid_input", "This field is not a list.");
      return listPage({ ...base, ref: refOf(first!), field: fields[0], offset, total: entries.length }, "items", entries, offset, budget);
    }

    const include = new Set(input.include ?? []);
    const describe = (item: Item): Record<string, unknown> => {
      deadline.check();
      const result: Record<string, unknown> = { ...summary(item) };
      if (fields) {
        const values = fields.map((path) => [path, fieldValue(item, path)] as const);
        result.fields = Object.fromEntries(values.filter(([, { found: exists }]) => exists).map(([path, { value }]) => [path, value]));
        const absent = values.filter(([, { found: exists }]) => !exists).map(([path]) => path);
        if (absent.length) result.absent = absent;
      }
      if (include.has("full")) result.full = item.value;
      else if (include.has("detail")) result.detail = detail(item);
      if (include.has("computed")) result.computed = computed(snapshot, item);
      const lists = {
        children: () => childrenOf(snapshot, item).map(summary),
        links: () => links(snapshot, item),
        layout: () => layout(snapshot, item),
      };
      for (const [name, read] of Object.entries(lists) as [keyof typeof lists, () => unknown[]][]) {
        if (!include.has(name)) continue;
        const entries = read();
        result[name] = { total: entries.length, items: entries.slice(0, agentLimits.defaultItems), ...(entries.length > agentLimits.defaultItems && { next: agentLimits.defaultItems }) };
      }
      return result;
    };

    const paged = (["children", "links", "layout"] as const).filter((name) => include.has(name));
    if (offset !== undefined) {
      if (paged.length !== 1 || include.size !== 1) throw new AgentProblem("invalid_input", "With offset, ask for one of children, links or layout, or for one field.");
      const name = paged[0]!, entries = name === "children" ? childrenOf(snapshot, first!).map(summary) : name === "links" ? links(snapshot, first!) : layout(snapshot, first!);
      return listPage({ ...base, ref: refOf(first!), part: name, offset, total: entries.length }, "items", entries, offset, budget);
    }

    const done: Record<string, unknown>[] = [];
    const wrap = (values: unknown[], remaining: Item[]) => ({ ...base, items: values, ...(missing.length && { missing }), ...(remaining.length && { remaining: remaining.map(refOf) }) });
    for (const [index, item] of found.entries()) {
      const value = describe(item);
      if (!jsonFits(wrap([...done, value], found.slice(index + 1)), budget)) break;
      done.push(value);
    }
    if (!done.length) {
      const one = describe(first!);
      // A long list of links should not hide the item: shorten the lists first and say where they continue.
      for (const name of paged) {
        const list = one[name] as { total: number; items: unknown[]; next?: number };
        while (list.items.length > 1 && !jsonFits(wrap([one], found.slice(1)), budget)) { list.items = list.items.slice(0, Math.floor(list.items.length / 2)); list.next = list.items.length; }
      }
      if (!jsonFits(wrap([one], found.slice(1)), budget)) {
        throw tooLarge(`This ${first!.kind}`, `Raise maxBytes (up to ${agentLimits.maxBytes}), ask for detail and then children, choose fields, or page a long text or list with offset.`);
      }
      done.push(one);
    }
    return wrap(done, found.slice(done.length));
  }

  function listPage(base: Record<string, unknown>, key: string, entries: readonly unknown[], offset: number, budget: number) {
    if (offset > entries.length) throw new AgentProblem("invalid_input", "The offset is past the end of the list.");
    const picked = fitItems(base, key, entries.slice(offset), budget, agentLimits.maxItems, (entry) => entry, "Raise maxBytes, or read the parts of this entry one by one.");
    const next = offset + picked.length;
    return { ...base, [key]: picked, ...(next < entries.length && { next }) };
  }

  function changes(caller: Caller, input: z.infer<typeof changesInput>) {
    const { projectId, branchId, sinceVersion } = input, snapshot = snapshots.read({ projectId, branchId });
    if (sinceVersion > snapshot.version) throw new AgentProblem("invalid_input", "This branch has not reached that version.", { hint: "Check the branch and use a version you read from it.", currentVersion: snapshot.version });
    const scope = cursors.scope("changes", snapshot.context, snapshot.version, { sinceVersion }), offset = cursors.read(caller, scope, input.cursor);
    const base = { at: at(snapshot), since: sinceVersion }, list = repository.working.changes(branchId, sinceVersion, snapshot.version);
    if (!list.complete) return { ...base, resync: { reason: list.reason, hint: "The exact changes are not available. Read the items you rely on again with systemarch_query and systemarch_get." } };
    const entries = list.entries.sort((a, b) => compare(a[3], b[3]) * -1 || compare(a[0], b[0]) || compare(a[1], b[1]));
    const result = { ...base, total: entries.length };
    const picked = fitItems(result, "changes", entries.slice(offset), budgetOf(input), input.limit ?? agentLimits.defaultItems, ([kind, id, change, area]) => {
      const item = snapshot.index.items.get(itemKey(kind, id));
      return { kind, id, change, ...(area === "presentation" && { area: "layout" }), ...(item && { name: summary(item).name }) };
    }, "Raise maxBytes.");
    const next = offset + picked.length;
    return { ...result, changes: picked, ...(next < entries.length && { next: cursors.issue(caller, scope, next) }) };
  }

  return { context, query, get, changes, builtInDefinitions };
}
export type AgentReads = ReturnType<typeof agentReads>;
