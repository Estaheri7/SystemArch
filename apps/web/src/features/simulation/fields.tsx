import type { Duration } from "@systemarch/domain";

export function NumberField({ label, value, change, min = 0, max, whole = true }: { label: string; value: number; change: (next: number) => void; min?: number; max: number; whole?: boolean }) {
  return (
    <label>{label}<input type="number" required min={min} max={max} step={whole ? 1 : "any"} value={value} onChange={({ target }) => {
      const next = target.valueAsNumber;
      if (Number.isFinite(next) && (!whole || Number.isInteger(next)) && next >= min && next <= max) change(next);
    }} /></label>
  );
}

export function DurationField({ label, value, change }: { label: string; value: Duration; change: (next: Duration) => void }) {
  return (
    <label>{label}
      <span style={{ display: "flex", gap: 6 }}>
        <input type="number" required min={0} step="any" value={value.value} onChange={({ target }) => {
          if (Number.isFinite(target.valueAsNumber) && target.valueAsNumber >= 0) change({ ...value, value: target.valueAsNumber });
        }} />
        <select aria-label={`${label}: unit`} value={value.unit} onChange={(event) => change({ ...value, unit: event.target.value as Duration["unit"] })}><option>ms</option><option>s</option></select>
      </span>
    </label>
  );
}

export function OptionalDuration({ label, value, change }: { label: string; value: Duration | undefined; change: (next: Duration | undefined) => void }) {
  return value ? <div><DurationField label={label} value={value} change={change} /><button type="button" onClick={() => change(undefined)}>Remove</button></div>
    : <button type="button" onClick={() => change({ value: 0, unit: "ms" })}>Set {label.toLowerCase()}</button>;
}

/** An object without one optional key, or with it set. */
export function withOptional<T extends object, K extends keyof T>(value: T, key: K, next: T[K] | undefined): T {
  const copy = { ...value };
  if (next === undefined) delete copy[key];
  else copy[key] = next;
  return copy;
}
