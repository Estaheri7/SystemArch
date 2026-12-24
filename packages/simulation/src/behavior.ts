import { traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, BehaviorScenario, TraceRef } from "@systemarch/domain";

export type Flow = Extract<Artifact, { kind: "flow" }>;
type Step = Flow["body"]["steps"][number];
type Edge = Flow["body"]["edges"][number];

export interface BehaviorEvent {
  seq: number;
  /** The event that led to this one. */
  cause?: number;
  stepId: string;
  /** The path that led here. */
  edgeId?: string;
  target?: TraceRef;
  note: string;
}
export interface BehaviorResult {
  status: "completed" | "incomplete" | "truncated";
  outcome?: "success" | "failure";
  events: BehaviorEvent[];
  /** What stopped an incomplete trace. */
  gaps: { stepId: string; message: string }[];
}

interface Frame { joinId: string; waiting: number; failed: boolean; parent: Frame | undefined }
interface Token { stepId: string; edgeId?: string; cause?: number; failed: boolean; frame: Frame | undefined }

export const special = (edge: Edge) => ["failure", "timeout", "recovery"].includes(edge.kind);

/** Follow declared paths only. A missing answer stops the path and is reported, never guessed. */
export function interpretFlow(document: ArchitectureDocument, scenario: BehaviorScenario): BehaviorResult {
  const flow = document.semantic.artifacts?.[scenario.flowId];
  if (flow?.kind !== "flow") return { status: "incomplete", events: [], gaps: [{ stepId: scenario.flowId, message: "The flow no longer exists." }] };
  const steps = new Map(flow.body.steps.map((step) => [step.id, step]));
  const leaving = new Map<string, Edge[]>();
  for (const edge of flow.body.edges) leaving.set(edge.fromId, [...leaving.get(edge.fromId) ?? [], edge]);

  const events: BehaviorEvent[] = [], gaps: BehaviorResult["gaps"] = [], visits = new Map<string, number>(), sent = new Map<string, number[]>();
  const starts = flow.body.steps.filter(({ kind }) => kind === "start");
  if (starts.length !== 1) return { status: "incomplete", events, gaps: [{ stepId: flow.id, message: "The flow needs exactly one start." }] };

  const queue: Token[] = [{ stepId: starts[0]!.id, failed: false, frame: undefined }];
  const receivers: { token: Token; step: Step }[] = [];
  let outcome: BehaviorResult["outcome"];

  const targetKey = (step: Step) => step.target ? `${step.target.kind}:${step.target.id}` : "";
  const emit = (token: Token, step: Step, note: string, cause = token.cause) => {
    const seq = events.length;
    events.push({ seq, ...(cause !== undefined && { cause }), stepId: step.id, ...(token.edgeId && { edgeId: token.edgeId }), ...(step.target && { target: step.target }), note });
    return seq;
  };
  const gap = (step: Step, message: string) => { gaps.push({ stepId: step.id, message }); };
  const follow = (token: Token, edge: Edge, cause: number, failed = token.failed, frame = token.frame) =>
    queue.push({ stepId: edge.toId, edgeId: edge.id, cause, failed, frame });
  function next(token: Token, step: Step, cause: number, failed = token.failed, frame = token.frame) {
    const edges = (leaving.get(step.id) ?? []).filter((edge) => !special(edge));
    if (edges.length === 1) follow(token, edges[0]!, cause, failed, frame);
    else gap(step, edges.length ? `“${step.name}” has several next paths and no rule to choose one.` : `“${step.name}” has no next path.`);
  }

  function visit(token: Token) {
    const step = steps.get(token.stepId)!, edges = leaving.get(step.id) ?? [];
    switch (step.kind) {
      case "start": next(token, step, emit(token, step, "Start")); return;
      case "end":
        outcome = token.failed ? "failure" : "success";
        emit(token, step, token.failed ? "Ended after a failure without recovery" : "Ended successfully");
        return;
      case "decision": {
        const chosen = scenario.choices[step.id], seen = visits.get(step.id) ?? 0;
        if (!chosen) { emit(token, step, "No choice given"); gap(step, `The scenario gives no choice for “${step.name}”.`); return; }
        visits.set(step.id, seen + 1);
        const edge = edges.find(({ id }) => id === chosen[Math.min(seen, chosen.length - 1)]);
        if (!edge || special(edge)) { emit(token, step, "The chosen path is unavailable"); gap(step, `The path chosen at “${step.name}” does not leave this step.`); return; }
        follow(token, edge, emit(token, step, `Chose ${edge.choice || edge.label || "a path"}`));
        return;
      }
      case "loop": {
        const repeat = edges.find(({ kind }) => kind === "loop"), exits = edges.filter((edge) => edge.kind !== "loop" && !special(edge)), wanted = scenario.loops[step.id];
        if (wanted === undefined || !repeat?.loopMax || exits.length !== 1) {
          emit(token, step, "Loop not defined");
          gap(step, wanted === undefined ? `The scenario gives no repeat count for “${step.name}”.` : `“${step.name}” needs a bounded repeat path and one exit.`);
          return;
        }
        if (wanted > repeat.loopMax) { emit(token, step, "Too many repeats"); gap(step, `“${step.name}” allows at most ${repeat.loopMax} repeats.`); return; }
        const done = visits.get(step.id) ?? 0, again = done < wanted;
        visits.set(step.id, again ? done + 1 : 0);
        follow(token, again ? repeat : exits[0]!, emit(token, step, again ? `Repeat ${done + 1} of ${wanted}` : "Leave the loop"));
        return;
      }
      case "fork": {
        const branches = edges.filter((edge) => edge.kind === "parallel");
        const cause = emit(token, step, `Start ${branches.length} parallel paths`);
        if (!step.joinId || branches.length < 2) { gap(step, `“${step.name}” needs parallel paths and a join.`); return; }
        const frame: Frame = { joinId: step.joinId, waiting: branches.length, failed: token.failed, parent: token.frame };
        for (const edge of branches) follow(token, edge, cause, token.failed, frame);
        return;
      }
      case "join": {
        const { frame } = token;
        if (frame?.joinId !== step.id) { emit(token, step, "Unexpected join"); gap(step, `“${step.name}” was reached without its fork.`); return; }
        frame.waiting -= 1;
        frame.failed ||= token.failed;
        const cause = emit(token, step, frame.waiting ? `Wait for ${frame.waiting} more` : "Every path arrived");
        if (!frame.waiting) next(token, step, cause, frame.failed, frame.parent);
        return;
      }
      case "receive":
        if (!scenario.outcomes[step.id]) {
          const cause = sent.get(targetKey(step))?.shift();
          if (cause === undefined) receivers.push({ token, step });
          else next(token, step, emit(token, step, "Received the earlier message", cause));
          return;
        }
        break;
      case "failure": break;
      case "recovery": next(token, step, emit(token, step, "Recovered"), false); return;
      default: if (["action", "send"].includes(step.kind) && !step.target) { emit(token, step, "No target"); gap(step, `“${step.name}” has no target.`); return; }
    }
    const result = scenario.outcomes[step.id] ?? "success";
    const words = { success: step.kind === "failure" ? "Failure recorded" : ["wait", "timeout"].includes(step.kind) ? "Waited" : "Succeeded", failure: "Failed", timeout: "Timed out", recovery: "Recovered" }[result];
    const assumed = !scenario.outcomes[step.id] && ["action", "send"].includes(step.kind) ? " (assumed: the scenario names no other outcome)" : "";
    const cause = emit(token, step, words + assumed + (step.target ? `: ${traceRefLabel(document, step.target)}` : ""));
    if (result === "success") {
      if (step.kind === "send") sent.set(targetKey(step), [...sent.get(targetKey(step)) ?? [], cause]);
      next(token, step, cause, token.failed || step.kind === "failure");
      return;
    }
    const path = edges.find(({ kind }) => kind === result) ?? (result === "timeout" ? edges.find(({ kind }) => kind === "failure") : undefined);
    if (path) follow(token, path, cause, result !== "recovery");
    else if (result === "recovery") gap(step, `“${step.name}” has no recovery path.`);
    else { outcome = "failure"; events[cause]!.note += ". No path handles this, so the flow ends as failed"; }
  }

  let truncated = false;
  while (!outcome) {
    const token = queue.shift();
    if (!token) {
      // Parallel sends may arrive after their receiver started waiting.
      const ready = receivers.findIndex(({ step }) => sent.get(targetKey(step))?.length);
      if (ready < 0) break;
      queue.push(receivers.splice(ready, 1)[0]!.token);
      continue;
    }
    if (events.length >= scenario.maxSteps) { truncated = true; break; }
    visit(token);
  }
  if (outcome) return { status: "completed", outcome, events, gaps: [] };
  for (const { step } of receivers) gap(step, `No message was sent for “${step.name}”.`);
  return { status: truncated ? "truncated" : "incomplete", events, gaps };
}
