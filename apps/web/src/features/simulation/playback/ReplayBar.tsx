import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ArchitectureDocument } from "@systemarch/domain";
import { UiIcon } from "../../../components/UiIcon.js";
import styles from "../../projects/projects.module.css";
import { milliseconds } from "../RunsPage.js";
import { toneColors, toneSymbols } from "./model.js";
import type { Tone } from "./model.js";
import type { Playback } from "./playback.js";

const legend: [Tone, string][] = [["call", "request"], ["reply", "answer"], ["retry", "retry"], ["wait", "waiting"], ["fail", "failure"]];
const seconds = (us: number) => `${(us / 1_000_000).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
const time = ({ value, unit }: { value: number; unit: "ms" | "s" }) => value * (unit === "s" ? 1_000_000 : 1_000);

/** The controls of a replay, below the canvas that shows it. */
export function ReplayBar({ playback, document, close }: { playback: Playback; document: ArchitectureDocument; close: () => void }) {
  useSyncExternalStore(playback.subscribe, playback.snapshot);
  const { spec, request, position, playing } = playback, whole = request < 0, chosen = spec.requests[request], beat = whole ? undefined : playback.beat;
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus({ preventScroll: true });
    // Nothing starts moving by itself when less motion is wanted.
    if (!playback.still) playback.play();
    return () => playback.pause();
  }, [playback]);

  const faults = spec.run?.faults ?? [], name = (id: string) => document.semantic.components[id]?.name ?? "Removed component";
  const at = whole
    ? `${seconds(position)} of ${seconds(playback.end)}`
    : `Move ${Math.min(playback.end, Math.floor(position) + 1)} of ${playback.end}${beat?.timeUs === undefined ? "" : ` · at ${milliseconds(beat.timeUs)}`}`;

  return (
    <section className={styles.replayBar} aria-label="Replay" onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
      // Buttons, lists and the slider keep their own keys.
      if (event.target instanceof Element && event.target.closest("button, select, input")) return;
      if (event.key === " ") { event.preventDefault(); playback.toggle(); }
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); playback.step(event.key === "ArrowRight" ? 1 : -1); }
    }} tabIndex={-1}>
      <div className={styles.replayRow}>
        <strong title={spec.label}>{spec.label}</strong>
        {(spec.run || spec.requests.length > 1) && <select aria-label="What to replay" value={request} onChange={(event) => playback.choose(Number(event.target.value))}>
          {spec.run && <option value={-1}>Whole run</option>}
          {spec.requests.map((entry, index) => <option key={entry.label} value={index}>{entry.label}</option>)}
        </select>}
        <select aria-label="Speed" value={playback.speed} onChange={(event) => playback.setSpeed(Number(event.target.value))}>
          <option value={.25}>0.25×</option><option value={.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option>
        </select>
        <button type="button" title="Close the replay (Esc)" aria-label="Close the replay" onClick={close}><UiIcon name="close" size={14} /></button>
      </div>
      <div className={styles.replayRow}>
        <button type="button" title={whole ? "Back" : "Previous move"} aria-label={whole ? "Back" : "Previous move"} disabled={position <= 0} onClick={() => playback.step(-1)}><UiIcon name="chevron" size={15} style={{ transform: "rotate(90deg)" }} /></button>
        <button ref={button} type="button" className={styles.replayPlay} onClick={() => playback.toggle()}>{playing ? "Pause" : "Play"}</button>
        <button type="button" title={whole ? "Forward" : "Next move"} aria-label={whole ? "Forward" : "Next move"} disabled={position >= playback.end} onClick={() => playback.step(1)}><UiIcon name="right" size={15} /></button>
        <div className={styles.replayTrack}>
          {whole && faults.map((fault) => {
            const start = time(fault.start), length = fault.duration ? time(fault.duration) : playback.end - start;
            const text = `${name(fault.componentId)} ${fault.effect.kind === "disable" ? "down" : "slowed"} from ${seconds(start)} to ${seconds(Math.min(playback.end, start + length))}`;
            return <span key={fault.id} className={styles.replayFault} title={text} role="img" aria-label={text} style={{ left: `${start / playback.end * 100}%`, width: `${Math.min(length, playback.end - start) / playback.end * 100}%` }} />;
          })}
          <input type="range" aria-label={whole ? "Time in the run" : "Move of the request"} aria-valuetext={at} min={0} max={playback.end} step="any" value={position}
            onChange={(event) => { playback.pause(); playback.seek(event.target.valueAsNumber); }} />
        </div>
        <output>{at}</output>
      </div>
      <div className={styles.replayRow}>
        <span className={styles.replayCaption}>{whole ? "Dots are calls between components. Busier lines carry more of them." : beat?.text}</span>
        <ul aria-label="Legend">{legend.map(([tone, label]) => <li key={tone}><span aria-hidden="true" style={{ color: toneColors[tone] }}>{toneSymbols[tone]}</span> {label}</li>)}</ul>
      </div>
      {(spec.note || chosen?.note) && <p role="status">{chosen?.note ?? spec.note}</p>}
    </section>
  );
}
