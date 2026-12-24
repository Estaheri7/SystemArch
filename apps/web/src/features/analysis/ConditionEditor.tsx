import { comparisonKinds, quantityUnits, relationshipKinds, ruleLimits } from "@systemarch/domain";
import type { RuleCondition, RuleSelector } from "@systemarch/domain";
import styles from "../projects/projects.module.css";

const comparisons = { lt: "less than", lte: "at most", eq: "equal to", gte: "at least", gt: "more than" };
const operators = {
  property: "A value is present or missing", compare: "A value compares to", links: "The number of relationships is", path: "A path leads to", all: "All of these hold", any: "Any of these holds", not: "This does not hold",
} satisfies Record<RuleCondition["op"], string>;

function starting(op: RuleCondition["op"]): RuleCondition {
  const leaf: RuleCondition = { op: "property", key: "timeout", test: "missing" };
  switch (op) {
    case "property": return leaf;
    case "compare": return { op, key: "timeout", comparison: "gt", value: { value: 30, unit: "s" } };
    case "links": return { op, direction: "both", comparison: "gt", count: 10 };
    case "path": return { op, direction: "out", maxDepth: 3, to: { category: "Data" } };
    case "all":
    case "any": return { op, conditions: [leaf] };
    case "not": return { op, condition: leaf };
  }
}

const selectorFields = { category: "Category", capability: "Capability", tag: "Tag", definitionId: "Definition ID" } as const;
export function SelectorEditor({ title, value, change }: { title: string; value: RuleSelector; change: (next: RuleSelector) => void }) {
  return (
    <fieldset>
      <legend>{title}</legend>
      <small>Every filled field must match. Leave all empty for any component.</small>
      <div className={styles.engineeringTwo}>{(Object.keys(selectorFields) as (keyof typeof selectorFields)[]).map((key) => (
        <label key={key}>{selectorFields[key]}<input value={value[key] ?? ""} onChange={(event) => {
          const next = { ...value };
          if (event.target.value) next[key] = event.target.value;
          else delete next[key];
          change(next);
        }} /></label>
      ))}</div>
    </fieldset>
  );
}

export function ConditionEditor({ value, change, depth }: { value: RuleCondition; change: (next: RuleCondition) => void; depth: number }) {
  const nested = depth < ruleLimits.depth;
  const comparison = (current: keyof typeof comparisons, set: (next: keyof typeof comparisons) => void) => (
    <label>Is<select value={current} onChange={(event) => set(event.target.value as keyof typeof comparisons)}>{comparisonKinds.map((kind) => <option key={kind} value={kind}>{comparisons[kind]}</option>)}</select></label>
  );
  const links = (entry: Extract<RuleCondition, { op: "links" | "path" }>) => (
    <>
      <label>Direction<select value={entry.direction} onChange={(event) => change({ ...entry, direction: event.target.value as typeof entry.direction })}>
        <option value="out">Outgoing</option><option value="in">Incoming</option><option value="both">Both</option>
      </select></label>
      <label>Kind<select value={entry.relationship ?? ""} onChange={(event) => {
        const { relationship: _previous, ...rest } = entry;
        const kind = relationshipKinds.find((name) => name === event.target.value);
        change(kind ? { ...rest, relationship: kind } : rest);
      }}><option value="">Any</option>{relationshipKinds.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
    </>
  );
  return (
    <div className={styles.ruleCondition}>
      <label>Condition<select value={value.op} onChange={(event) => change(starting(event.target.value as RuleCondition["op"]))}>
        {(Object.keys(operators) as RuleCondition["op"][]).filter((op) => nested || !["all", "any", "not"].includes(op)).map((op) => <option key={op} value={op}>{operators[op]}</option>)}
      </select></label>
      {value.op === "property" && (
        <div className={styles.engineeringTwo}>
          <label>Property key<input required value={value.key} onChange={(event) => change({ ...value, key: event.target.value })} /></label>
          <label>Is<select value={value.test} onChange={(event) => change({ ...value, test: event.target.value as typeof value.test })}><option value="missing">missing</option><option value="present">present</option></select></label>
        </div>
      )}
      {value.op === "compare" && (
        <div className={styles.engineeringTwo}>
          <label>Property key<input required value={value.key} onChange={(event) => change({ ...value, key: event.target.value })} /></label>
          {comparison(value.comparison, (next) => change({ ...value, comparison: next }))}
          <CompareValue value={value.value} change={(next) => change({ ...value, value: next })} />
        </div>
      )}
      {value.op === "links" && (
        <div className={styles.engineeringTwo}>
          {links(value)}{comparison(value.comparison, (next) => change({ ...value, comparison: next }))}
          <label>Count<input type="number" min={0} max={10_000} value={value.count} onChange={({ target }) => { if (Number.isInteger(target.valueAsNumber)) change({ ...value, count: target.valueAsNumber }); }} /></label>
        </div>
      )}
      {value.op === "path" && (
        <>
          <div className={styles.engineeringTwo}>
            {links(value)}
            <label>Greatest distance<input type="number" min={1} max={ruleLimits.pathDepth} value={value.maxDepth} onChange={({ target }) => { if (Number.isInteger(target.valueAsNumber)) change({ ...value, maxDepth: target.valueAsNumber }); }} /></label>
          </div>
          <SelectorEditor title="To a component" value={value.to} change={(to) => change({ ...value, to })} />
        </>
      )}
      {value.op === "not" && <ConditionEditor value={value.condition} change={(condition) => change({ ...value, condition })} depth={depth + 1} />}
      {(value.op === "all" || value.op === "any") && (
        <>
          {value.conditions.map((condition, index) => (
            <div key={index}>
              <ConditionEditor value={condition} change={(next) => change({ ...value, conditions: value.conditions.map((entry, at) => at === index ? next : entry) })} depth={depth + 1} />
              {value.conditions.length > 1 && <button type="button" onClick={() => change({ ...value, conditions: value.conditions.filter((_entry, at) => at !== index) })}>Remove condition</button>}
            </div>
          ))}
          <button type="button" disabled={value.conditions.length >= 20} onClick={() => change({ ...value, conditions: [...value.conditions, starting("property")] })}>Add condition</button>
        </>
      )}
    </div>
  );
}

type Comparable = Extract<RuleCondition, { op: "compare" }>["value"];
function CompareValue({ value, change }: { value: Comparable; change: (next: Comparable) => void }) {
  const type = typeof value === "object" ? value.unit : typeof value;
  const amount = typeof value === "object" ? value.value : value;
  return (
    <>
      <label>Value type<select value={type} onChange={({ target }) => {
        const unit = quantityUnits.find((name) => name === target.value);
        const number = typeof amount === "number" ? amount : 0;
        change(unit ? { value: Math.max(0, number), unit } : target.value === "number" ? number : target.value === "boolean" ? true : String(amount));
      }}>
        <option value="string">Text or option</option><option value="number">Number</option><option value="boolean">Yes or no</option>
        {quantityUnits.map((unit) => <option key={unit} value={unit}>Quantity in {unit}</option>)}
      </select></label>
      <label>Value{typeof amount === "boolean"
        ? <select value={String(amount)} onChange={(event) => change(event.target.value === "true")}><option value="true">Yes</option><option value="false">No</option></select>
        : typeof amount === "number"
          ? <input type="number" step="any" value={amount} onChange={({ target }) => { if (Number.isFinite(target.valueAsNumber)) change(typeof value === "object" ? { ...value, value: Math.max(0, target.valueAsNumber) } : target.valueAsNumber); }} />
          : <input value={amount} maxLength={4_096} onChange={(event) => change(event.target.value)} />}
      </label>
    </>
  );
}
