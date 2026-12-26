import type { ArchitectureDocument } from "@systemarch/domain";
import type { RunDetail } from "@systemarch/local-http";
import { stepCallers } from "@systemarch/simulation";
import type { NotableRequest, SimulationResult, TraceEvent } from "@systemarch/simulation";
import { namesOf, requestBeats } from "./model.js";
import type { ReplayRequest, ReplaySpec } from "./playback.js";

const titles: Record<NotableRequest["kind"], string> = { first: "First request", slowest: "Slowest request", failed: "First failed request", retried: "First retried request" };

/** The replay of a finished run: its whole time when recorded, and the requests worth following. */
export function runSpec(document: ArchitectureDocument, semanticHash: string, run: RunDetail, result: SimulationResult, trace: readonly TraceEvent[]): ReplaySpec {
  const artifact = document.semantic.artifacts?.[run.scenario.flowId], flow = artifact?.kind === "flow" ? artifact : undefined;
  const callers = flow ? stepCallers(document, flow) : new Map<string, string>(), names = namesOf(document, flow);
  const { activity } = result, whole = result.trace.kept === result.trace.total;
  // Older runs have no list of notable requests, so only the first one is offered.
  const notable: Pick<NotableRequest, "kind" | "request" | "events">[] = activity?.notable ?? [{ kind: "first", request: 1 }];
  const requests = notable.flatMap(({ kind, request, events: kept }): ReplayRequest[] => {
    const events = kept ?? trace.filter((event) => event.request === request), beats = requestBeats(events, callers, names);
    const complete = events.some(({ type }) => type === "request-succeeded" || type === "request-failed");
    return beats.length ? [{ label: `${titles[kind]} (number ${request})`, beats, ...(!complete && !whole && { note: "The recording ends before this request finished." }) }] : [];
  });
  return {
    label: `${run.scenarioName}${run.label && ` · ${run.label}`}`, semanticHash, requests,
    ...(activity && { run: { activity, faults: run.scenario.kind === "load" ? run.scenario.faults : [], endUs: result.endUs } }),
    ...(!activity && { note: "This run was made before whole runs were recorded. Run the scenario again to see all its traffic." }),
  };
}
