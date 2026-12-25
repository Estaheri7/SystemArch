import type { BranchCommand } from "@systemarch/domain";
import type { BranchState } from "@systemarch/local-http";
import { useEffect, useRef, useState } from "react";
import { errorMessage, executeBranchCommand, ProjectRequestError, readBranch } from "./api.js";

type Intent = {
  [Kind in BranchCommand["kind"]]: Pick<Extract<BranchCommand, { kind: Kind }>, "kind" | "payload">
}[BranchCommand["kind"]];

type CommandStatus =
  | { kind: "idle" | "saving" | "loading" }
  | { kind: "saved" | "conflict"; message: string }
  | { kind: "error"; message: string; retryable: boolean };

export function useBranchCommands(projectId: string, branchId: string, initial: BranchState) {
  const [working, setWorking] = useState(initial);
  const [status, setStatus] = useState<CommandStatus>({ kind: "idle" });
  const latest = useRef(initial);
  const active = useRef<AbortController | null>(null);
  const retryEnvelope = useRef<BranchCommand | null>(null);
  const conflict = useRef(false);

  useEffect(() => () => active.current?.abort(), []);

  function accept(result: BranchState): BranchState {
    if (result.workingVersion >= latest.current.workingVersion) {
      latest.current = result;
      setWorking(result);
    }
    return latest.current;
  }

  async function send(command: BranchCommand) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    retryEnvelope.current = command;
    setStatus({ kind: "saving" });
    try {
      const response = await executeBranchCommand(projectId, branchId, command, controller.signal);
      const isStale = response.notices.includes("read_current");
      const result = isStale ? await readBranch(projectId, branchId, controller.signal) : response;
      if (controller.signal.aborted) return;
      retryEnvelope.current = null;
      const confirmed = accept(result);
      setStatus({ kind: "saved", message: isStale ? "Edit confirmed. Showing the latest saved branch." : "Saved." });
      return confirmed;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ProjectRequestError && error.code === "working_version_conflict") {
        retryEnvelope.current = null;
        conflict.current = true;
        setStatus({ kind: "conflict", message: error.message });
      } else {
        const retryable = !(error instanceof ProjectRequestError) || error.status >= 500 || error.code === "invalid_session";
        if (!retryable) retryEnvelope.current = null;
        setStatus({ kind: "error", message: errorMessage(error), retryable });
      }
    } finally {
      active.current = null;
    }
  }

  function dispatch(intent: Intent) {
    if (active.current || conflict.current || retryEnvelope.current) return;
    return send({ ...intent, commandId: crypto.randomUUID(), expectedWorkingVersion: latest.current.workingVersion });
  }

  function retry() {
    if (retryEnvelope.current) return send(retryEnvelope.current);
  }

  async function refresh() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setStatus({ kind: "loading" });
    try {
      const result = await readBranch(projectId, branchId, controller.signal);
      if (controller.signal.aborted) return;
      retryEnvelope.current = null;
      conflict.current = false;
      const confirmed = accept(result);
      setStatus({ kind: "idle" });
      return confirmed;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (conflict.current) setStatus({ kind: "conflict", message: errorMessage(error) });
      else setStatus({ kind: "error", message: errorMessage(error), retryable: retryEnvelope.current !== null });
    } finally {
      active.current = null;
    }
  }

  /** Takes over changes made elsewhere without disabling the editors. `free` can still refuse when the answer arrives. */
  async function sync(signal: AbortSignal, free: () => boolean) {
    const result = await readBranch(projectId, branchId, signal);
    if (!signal.aborted && !active.current && !conflict.current && !retryEnvelope.current && free()) accept(result);
  }

  return { projectId, working, status, dispatch, retry, refresh, sync,
  };
}
