import type { ArchitectureDocument } from "@systemarch/domain";
import type { Activity } from "@systemarch/simulation";
import { followFrame, trafficFrame } from "./model.js";
import type { Beat, Faults, ReplayFrame } from "./model.js";

export interface ReplayRequest { label: string; beats: Beat[]; note?: string }
export interface ReplaySpec {
  label: string;
  /** The model that the replay was made from. A changed model ends it. */
  semanticHash: string;
  /** Present for a load run that recorded its whole time. */
  run?: { activity: Activity; faults: Faults; endUs: number };
  requests: ReplayRequest[];
  /** Said when the whole run cannot be shown. */
  note?: string;
}
/** What a canvas draws. */
export interface ReplayLayer {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => number;
  frame: () => ReplayFrame;
}

/** The whole run takes this long, and one move of a request this long, at normal speed. */
export const wholeRunMs = 20_000, beatMs = 900;
const dotMs = 1_400;

/** The clock of a replay. It changes what is shown and never the recorded results. */
export class Playback {
  /** -1 shows the whole run; otherwise the request that is followed. */
  request: number;
  /** Virtual microseconds for a whole run, beats for a request. */
  position = 0;
  playing = false;
  speed = 1;
  private phase = 0;
  private version = 0;
  private frameHandle = 0;
  private last = 0;
  private readonly listeners = new Set<() => void>();

  constructor(readonly spec: ReplaySpec, readonly still: boolean) {
    this.request = spec.run ? -1 : 0;
  }

  get end() { return this.request < 0 ? this.spec.run!.endUs : this.spec.requests[this.request]!.beats.length; }
  get beat(): Beat | undefined {
    const beats = this.spec.requests[this.request]?.beats;
    return beats?.[Math.min(beats.length - 1, Math.floor(this.position))];
  }

  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly snapshot = () => this.version;
  private changed() { this.version++; for (const listener of this.listeners) listener(); }

  /** A layer for one level of the model. */
  layer(document: ArchitectureDocument, scopeId: string): ReplayLayer {
    return {
      subscribe: this.subscribe, snapshot: this.snapshot,
      frame: () => this.request < 0
        ? trafficFrame(document, scopeId, this.spec.run!.activity, this.spec.run!.faults, this.position, this.phase, this.still)
        : followFrame(document, scopeId, this.spec.requests[this.request]!.beats, this.position, this.still),
    };
  }

  play() {
    if (this.playing || !this.end) return;
    if (this.position >= this.end) this.position = 0;
    this.playing = true;
    this.last = performance.now();
    this.frameHandle = requestAnimationFrame(this.tick);
    this.changed();
  }
  pause() {
    if (this.frameHandle) cancelAnimationFrame(this.frameHandle);
    this.frameHandle = 0;
    if (!this.playing) return;
    this.playing = false;
    this.changed();
  }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  seek(position: number) {
    this.position = Math.min(this.end, Math.max(0, position));
    this.changed();
  }
  /** One beat of a request, or one slice of a run. It always stops the clock. */
  step(direction: 1 | -1) {
    this.pause();
    if (this.request < 0) { const slice = this.spec.run!.activity.sliceUs; this.seek((Math.round(this.position / slice) + direction) * slice); return; }
    // A step shows the move as finished, and going back returns to the one before.
    const current = Math.min(this.end - 1, Math.floor(this.position)), whole = this.position - current >= .99;
    const next = direction > 0 ? (whole ? current + 1 : current) : current - 1;
    this.seek(next < 0 ? 0 : Math.min(this.end - 1, next) + .999);
  }
  choose(request: number) {
    this.pause();
    this.request = request;
    this.position = 0;
    this.changed();
  }
  setSpeed(speed: number) { this.speed = speed; this.changed(); }

  private readonly tick = (now: number) => {
    const passed = Math.min(100, Math.max(0, now - this.last)) * this.speed;
    this.last = now;
    this.phase = (this.phase + passed / dotMs) % 1;
    const next = this.position + passed * (this.request < 0 ? this.end / wholeRunMs : 1 / beatMs);
    this.position = Math.min(this.end, next);
    if (next >= this.end) { this.frameHandle = 0; this.playing = false; }
    else this.frameHandle = requestAnimationFrame(this.tick);
    this.changed();
  };
}
