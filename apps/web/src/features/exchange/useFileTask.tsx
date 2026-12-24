import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../projects/api.js";
import styles from "../projects/projects.module.css";

export type Step = (label: string, writes?: boolean) => void;

/** One file task at a time, with its current step and a way to stop it. */
export function useFileTask() {
  const [task, setTask] = useState<{ label: string; writes: boolean }>();
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  async function run(label: string, action: (signal: AbortSignal, step: Step) => Promise<void>) {
    if (running.current) return;
    const controller = new AbortController();
    let writes = false;
    const step: Step = (next, changes = false) => { writes = changes; setTask({ label: next, writes: changes }); };
    running.current = controller;
    setFeedback(undefined);
    step(label);
    try { await action(controller.signal, step); } catch (error) {
      if (!controller.signal.aborted) setFeedback({ error: true, message: errorMessage(error) });
      // Once the whole file has arrived, the server finishes the change in one step.
      else setFeedback({ error: false, message: writes ? "Stopped waiting. If the file had already arrived, the change was still made. Check the project list before you try again." : "Cancelled. Nothing was changed." });
    } finally {
      running.current = null;
      setTask(undefined);
    }
  }
  const progress = <>
    {task && <div className={styles.fileTask}><p role="status">{task.label}</p><progress aria-label={task.label} /><button type="button" onClick={() => running.current?.abort()}>Cancel</button></div>}
    {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
  </>;
  return { busy: !!task, run, progress, setFeedback };
}
