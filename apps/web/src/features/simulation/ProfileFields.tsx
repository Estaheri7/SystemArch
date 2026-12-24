import { profileKinds, traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Profile, ServiceTime } from "@systemarch/domain";
import styles from "../projects/projects.module.css";
import { DurationField, NumberField } from "./fields.js";

const ms = (value: number) => ({ value, unit: "ms" as const });
const kindLabels = { service: "Service: does work", cache: "Cache in front of another component", balancer: "Load balancer", broker: "Message broker" } satisfies Record<Profile["kind"], string>;

function starting(kind: Profile["kind"], other: string): Profile {
  switch (kind) {
    case "service": return { kind, capacity: 1, serviceTime: { kind: "fixed", value: ms(5) }, queue: 0, onTimeout: "finish" };
    case "cache": return { kind, lookup: ms(1), ttl: ms(100), entries: 100, originId: other };
    case "balancer": return { kind, delay: ms(0), targetIds: [other] };
    case "broker": return { kind, capacity: 100, overflow: "reject", consumerId: other };
  }
}
function changeTime(kind: ServiceTime["kind"]): ServiceTime {
  return kind === "fixed" ? { kind, value: ms(5) } : kind === "uniform" ? { kind, min: ms(4), max: ms(6) } : { kind, mean: ms(5) };
}

export function ProfileFields({ document, id, profile, change }: { document: ArchitectureDocument; id: string; profile: Profile | undefined; change: (next: Profile | undefined) => void }) {
  const others = Object.values(document.semantic.components).filter((entry) => entry.id !== id).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const component = (label: string, value: string, set: (next: string) => void) => (
    <label>{label}<select value={value} onChange={(event) => set(event.target.value)}>{others.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
  );
  const time = profile?.kind === "service" ? profile.serviceTime : undefined;
  return (
    <fieldset>
      <legend>{traceRefLabel(document, { kind: "component", id })}</legend>
      <div className={styles.engineeringTwo}>
        <label>Acts as<select value={profile?.kind ?? ""} onChange={(event) => {
          const kind = profileKinds.find((entry) => entry === event.target.value);
          change(kind && starting(kind, others[0]?.id ?? id));
        }}><option value="">Not set</option>{profileKinds.map((kind) => <option key={kind} value={kind} disabled={kind !== "service" && !others.length}>{kindLabels[kind]}</option>)}</select></label>
        {profile?.kind === "service" && time && (
          <>
            <NumberField label="Requests at the same time" value={profile.capacity} min={1} max={10_000} change={(capacity) => change({ ...profile, capacity })} />
            <NumberField label="Requests that can wait" value={profile.queue} max={10_000} change={(queue) => change({ ...profile, queue })} />
            <label>Service time<select value={time.kind} onChange={(event) => change({ ...profile, serviceTime: changeTime(event.target.value as ServiceTime["kind"]) })}>
              <option value="fixed">Always the same</option><option value="uniform">Evenly between two values</option><option value="exponential">Exponential around a mean</option>
            </select></label>
            {time.kind === "fixed" && <DurationField label="Time" value={time.value} change={(value) => change({ ...profile, serviceTime: { ...time, value } })} />}
            {time.kind === "exponential" && <DurationField label="Mean time" value={time.mean} change={(mean) => change({ ...profile, serviceTime: { ...time, mean } })} />}
            {time.kind === "uniform" && <><DurationField label="Shortest time" value={time.min} change={(min) => change({ ...profile, serviceTime: { ...time, min } })} /><DurationField label="Longest time" value={time.max} change={(max) => change({ ...profile, serviceTime: { ...time, max } })} /></>}
            <label>After the caller times out<select value={profile.onTimeout} onChange={(event) => change({ ...profile, onTimeout: event.target.value as "finish" | "cancel" })}><option value="finish">The work continues</option><option value="cancel">The work stops</option></select></label>
          </>
        )}
        {profile?.kind === "cache" && (
          <>
            <DurationField label="Lookup time" value={profile.lookup} change={(lookup) => change({ ...profile, lookup })} />
            <DurationField label="Entries stay valid for" value={profile.ttl} change={(ttl) => change({ ...profile, ttl })} />
            <NumberField label="Entries it can hold" value={profile.entries} min={1} max={10_000} change={(entries) => change({ ...profile, entries })} />
            {component("On a miss, ask", profile.originId, (originId) => change({ ...profile, originId }))}
          </>
        )}
        {profile?.kind === "broker" && (
          <>
            <NumberField label="Messages that can wait" value={profile.capacity} min={1} max={10_000} change={(capacity) => change({ ...profile, capacity })} />
            <label>When full<select value={profile.overflow} onChange={(event) => change({ ...profile, overflow: event.target.value as "reject" | "drop" })}><option value="reject">Refuse the publisher</option><option value="drop">Drop the new message</option></select></label>
            {component("Consumer", profile.consumerId, (consumerId) => change({ ...profile, consumerId }))}
          </>
        )}
        {profile?.kind === "balancer" && (
          <>
            <DurationField label="Added delay" value={profile.delay} change={(delay) => change({ ...profile, delay })} />
            <fieldset><legend>Targets</legend>{others.map((entry) => (
              <label key={entry.id} className={styles.checkbox}><input type="checkbox" checked={profile.targetIds.includes(entry.id)} onChange={(event) => {
                const targetIds = event.target.checked ? [...profile.targetIds, entry.id] : profile.targetIds.filter((target) => target !== entry.id);
                if (targetIds.length) change({ ...profile, targetIds });
              }} />{entry.name}</label>
            ))}</fieldset>
          </>
        )}
      </div>
    </fieldset>
  );
}
