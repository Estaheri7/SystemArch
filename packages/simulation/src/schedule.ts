interface Event { timeUs: number; seq: number; run: () => void }
const before = (a: Event, b: Event) => a.timeUs < b.timeUs || (a.timeUs === b.timeUs && a.seq < b.seq);

/** Binary heap ordered by virtual time, then by the order events were scheduled. */
export class Schedule {
  private readonly heap: Event[] = [];
  private seq = 0;
  peek() { return this.heap[0]; }

  add(timeUs: number, run: () => void) {
    const event = { timeUs, seq: this.seq++, run }, { heap } = this;
    let index = heap.push(event) - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!before(event, heap[parent]!)) break;
      heap[index] = heap[parent]!;
      index = parent;
    }
    heap[index] = event;
  }

  take() {
    const { heap } = this, first = heap[0], last = heap.pop();
    if (!first || !last || !heap.length) return first;
    let index = 0;
    for (;;) {
      let child = index * 2 + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && before(heap[child + 1]!, heap[child]!)) child += 1;
      if (!before(heap[child]!, last)) break;
      heap[index] = heap[child]!;
      index = child;
    }
    heap[index] = last;
    return first;
  }
}

/** Mulberry32: a small generator with 32 bits of state and the same output everywhere. */
export function randomSource(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}
/** Each request draws from its own source, so changing one component does not reshuffle the others. */
export const requestSeed = (seed: number, request: number) => (seed ^ Math.imul(request, 0x9e3779b1)) >>> 0;
