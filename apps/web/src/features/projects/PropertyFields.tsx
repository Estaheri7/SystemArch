import type { ArchitectureDocument, Property, PropertyValue, PropertyValues } from "@systemarch/domain";
import { propertyMatches } from "@systemarch/domain";
import { formatValue, parseValue } from "./property-values.js";
import styles from "./projects.module.css";

/** The text a field shows for a saved value. Lists and references keep their JSON text. */
export const valueText = (value: PropertyValue | undefined) => value && typeof value === "object" && "unit" in value ? String(value.value) : formatValue(value);

/** Turn field texts into checked values. An empty text leaves an optional property out. */
export function readValues(properties: readonly Property[], text: (key: string) => string): { values: PropertyValues; problem?: undefined } | { problem: string } {
  const values: PropertyValues = {};
  for (const property of properties) {
    let value: PropertyValue | undefined;
    try { value = parseValue(property, text(property.key)); } catch { return { problem: `Enter a valid ${property.type} for ${property.label}.` }; }
    if (value === undefined && !property.required) continue;
    if (value === undefined || !propertyMatches(property, value)) return { problem: `Enter a valid ${property.type} for ${property.label}.` };
    values[property.key] = value;
  }
  return { values };
}

export function PropertyFields({ properties, text, change, document, disabled }: {
  properties: readonly Property[]; text: (key: string) => string; change: (key: string, text: string) => void; document?: ArchitectureDocument; disabled: boolean;
}) {
  return properties.map((property) => {
    const props = { property, text: text(property.key), change: (next: string) => change(property.key, next), document, disabled };
    const title = property.type === "quantity" ? `${property.label} (${property.unit})` : property.label;
    if (property.type === "list") return <fieldset key={property.key} className={styles.engineeringPicker}><legend>{title}</legend><PropertyInput {...props} /><small>{property.description}</small></fieldset>;
    return <label key={property.key}>{title}<PropertyInput {...props} /><small>{property.description}</small></label>;
  });
}

type InputProps = { property: Property; text: string; change: (text: string) => void; document?: ArchitectureDocument; disabled: boolean };
export function PropertyInput({ property, text, change, document, disabled }: InputProps) {
  switch (property.type) {
    case "enum":
    case "boolean":
      return <select value={text} required={property.required} disabled={disabled} onChange={({ target }) => change(target.value)}>
        <option value="">Unknown</option>{property.type === "enum" ? property.options.map((option) => <option key={option}>{option}</option>) : <><option value="true">Yes</option><option value="false">No</option></>}
      </select>;
    case "number":
    case "integer":
    case "quantity":
      return <input type="number" step={property.type === "integer" ? 1 : "any"} min={property.constraints?.min ?? (property.type === "quantity" ? 0 : undefined)} max={property.constraints?.max}
        value={text} placeholder="Unknown" required={property.required} disabled={disabled} onChange={({ target }) => change(target.value)} />;
    case "reference":
      return <ReferenceSelect text={text} change={change} document={document} kind={property.constraints?.referenceKind} required={property.required} disabled={disabled} />;
    case "list": return <ListInput property={property} text={text} change={change} document={document} disabled={disabled} />;
    default: return <input value={text} placeholder="Unknown" required={property.required} disabled={disabled} maxLength={4096} onChange={({ target }) => change(target.value)} />;
  }
}

const read = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };
const isReference = (value: unknown): value is { kind: string; id: string } => !!value && typeof value === "object" && "kind" in value && "id" in value;

/** Choose a component or scope of this project. The text is the JSON of the reference. */
function ReferenceSelect({ text, change, document, kind, required, disabled }: Pick<InputProps, "text" | "change" | "document" | "disabled"> & { kind?: "scope" | "component"; required: boolean }) {
  const { components = {}, scopes = {} } = document?.semantic ?? {}, saved = read(text);
  const value = isReference(saved) ? `${saved.kind}:${saved.id}` : "";
  const byName = <T extends { name: string }>(entries: Record<string, T>) => Object.values(entries).sort((a, b) => a.name.localeCompare(b.name));
  const known = isReference(saved) && (saved.kind === "component" ? components[saved.id] : scopes[saved.id]);
  return <select value={value} required={required} disabled={disabled} onChange={({ target }) => {
    const at = target.value.indexOf(":");
    change(at < 0 ? "" : JSON.stringify({ kind: target.value.slice(0, at), id: target.value.slice(at + 1) }));
  }}>
    <option value="">Unknown</option>
    {isReference(saved) && !known && <option value={value}>Missing {saved.kind} · {saved.id.slice(0, 8)}</option>}
    {kind !== "scope" && <optgroup label="Components">{byName(components).map((entry) => <option key={entry.id} value={`component:${entry.id}`}>{entry.name} · {scopes[entry.scopeId]?.name}</option>)}</optgroup>}
    {kind !== "component" && <optgroup label="Scopes">{byName(scopes).map((entry) => <option key={entry.id} value={`scope:${entry.id}`}>{entry.name}</option>)}</optgroup>}
  </select>;
}

const itemTypes = { string: "Text", number: "Number", boolean: "True or false", reference: "Reference" };
type ItemType = keyof typeof itemTypes;
const typeOf = (item: unknown): ItemType => item === null || typeof item === "number" ? "number" : typeof item === "boolean" ? "boolean" : isReference(item) || item === undefined ? "reference" : "string";
const emptyItem: Record<ItemType, unknown> = { string: "", number: null, boolean: false, reference: { kind: "component", id: "" } };

/** Edit a list row by row. An unfinished number is stored as null, so it is refused until it is filled in. */
function ListInput({ property, text, change, document, disabled }: InputProps) {
  const saved = read(text), items: unknown[] = Array.isArray(saved) ? saved : [];
  const { itemType, referenceKind, maxLength = 256 } = property.constraints ?? {}, first: ItemType = itemType ?? (referenceKind ? "reference" : "string");
  const save = (next: unknown[]) => change(JSON.stringify(next));
  const set = (index: number, item: unknown) => save(items.map((entry, position) => position === index ? item : entry));
  return <>
    {!items.length && <p>{text === "" ? "Unknown" : "Empty list"}</p>}
    {items.map((item, index) => {
      const type = typeOf(item), name = `${property.label} item ${index + 1}`;
      return <div key={index} className={styles.rowFields}>
        {!itemType && <select aria-label={`${name} type`} value={type} disabled={disabled} onChange={({ target }) => set(index, emptyItem[target.value as ItemType])}>{Object.entries(itemTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}
        {type === "number" ? <input aria-label={name} type="number" step="any" required value={typeof item === "number" ? item : ""} disabled={disabled} onChange={({ target }) => set(index, target.value === "" ? null : Number(target.value))} />
          : type === "boolean" ? <select aria-label={name} value={String(item)} disabled={disabled} onChange={({ target }) => set(index, target.value === "true")}><option>true</option><option>false</option></select>
          : type === "reference" ? <span aria-label={name} role="group"><ReferenceSelect text={isReference(item) && item.id ? JSON.stringify(item) : ""} change={(next) => set(index, next ? read(next) : emptyItem.reference)} document={document} kind={referenceKind} required disabled={disabled} /></span>
          : <input aria-label={name} value={String(item)} maxLength={4096} disabled={disabled} onChange={({ target }) => set(index, target.value)} />}
        <button type="button" disabled={disabled} aria-label={`Remove ${name}`} onClick={() => save(items.filter((_, position) => position !== index))}>Remove</button>
      </div>;
    })}
    <div className={styles.editorActions}>
      <button type="button" disabled={disabled || items.length >= maxLength} onClick={() => save([...items, emptyItem[first]])}>Add item</button>
      {text === "" ? <button type="button" disabled={disabled} onClick={() => save([])}>Set to an empty list</button> : <button type="button" disabled={disabled} onClick={() => change("")}>Set to unknown</button>}
    </div>
  </>;
}
