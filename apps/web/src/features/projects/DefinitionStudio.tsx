import { definitionSchema } from "@systemarch/catalog";
import type { Catalog, Definition } from "@systemarch/catalog";
import { behaviorKinds, interfaceDirections, interfaceInteractions, propertySchema, quantityUnits, structuralKinds } from "@systemarch/domain";
import type { Property } from "@systemarch/domain";
import { skinOf } from "@systemarch/interchange/render";
import { skinImage } from "../../components/ComponentArt.js";
import { useMemo, useState } from "react";
import { iconUrl, useVisuals, visualColors, visualKey } from "../exchange/visuals.js";
import { errorMessage, saveDefinition } from "./api.js";
import { PropertyInput, valueText } from "./PropertyFields.js";
import { parseValue } from "./property-values.js";
import styles from "./projects.module.css";

export const visualCategories = ["Clients", "Compute", "Routing", "Data", "Messaging", "Storage", "Structure", "Platform", "Observability", "Security", "Delivery", "Data & AI"];
const propertyTypes = ["string", "boolean", "integer", "number", "enum", "quantity", "reference", "list"] as const;
type PropertyType = typeof propertyTypes[number];
type Port = Definition["defaultInterfaces"][number];
type PortDraft = { row: string; key: string; label: string; direction: Port["direction"]; protocol: string; interaction: string };
type PropertyDraft = {
  row: string; key: string; label: string; description: string; type: PropertyType; required: boolean; unit: typeof quantityUnits[number]; options: string; default: string;
  min: string; max: string; minLength: string; maxLength: string; referenceKind: string; itemType: string; quantitative: boolean;
};

const row = () => crypto.randomUUID();
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[-0-9]+|-+$/g, "").slice(0, 80);
const words = (text: string) => text.split(",").map((word) => word.trim()).filter(Boolean);
const emptyProperty = (): PropertyDraft => ({ row: row(), key: "", label: "", description: "", type: "string", required: false, unit: "count", options: "", default: "", min: "", max: "", minLength: "", maxLength: "", referenceKind: "", itemType: "", quantitative: false });

function draftOf(property: Property, quantitative: boolean): PropertyDraft {
  const c = property.constraints, text = (value: number | undefined) => value === undefined ? "" : String(value);
  return { ...emptyProperty(), key: property.key, label: property.label, description: property.description, type: property.type, required: property.required, default: valueText(property.default), quantitative,
    ...(property.type === "quantity" && { unit: property.unit }), ...(property.type === "enum" && { options: property.options.join(", ") }),
    min: text(c?.min), max: text(c?.max), minLength: text(c?.minLength), maxLength: text(c?.maxLength), referenceKind: c?.referenceKind ?? "", itemType: c?.itemType ?? "" };
}

const numeric = (type: PropertyType) => type === "integer" || type === "number" || type === "quantity";
const sized = (type: PropertyType) => type === "string" || type === "list";
/** The declaration without its default. It is checked by the definition schema before it is saved. */
function declare(draft: PropertyDraft) {
  const limits = Object.entries({ ...(numeric(draft.type) && { min: draft.min, max: draft.max }), ...(sized(draft.type) && { minLength: draft.minLength, maxLength: draft.maxLength }) })
    .flatMap(([key, text]) => text.trim() ? [[key, Number(text)]] : []);
  const constraints = { ...Object.fromEntries(limits), ...((draft.type === "reference" || draft.type === "list") && draft.referenceKind && { referenceKind: draft.referenceKind }), ...(draft.type === "list" && draft.itemType && { itemType: draft.itemType }) };
  return { key: draft.key.trim() || slug(draft.label), label: draft.label, description: draft.description, type: draft.type, required: draft.required, ...(Object.keys(constraints).length && { constraints }),
    ...(draft.type === "quantity" && { unit: draft.unit }), ...(draft.type === "enum" && { options: words(draft.options) }) };
}
function build(draft: PropertyDraft) {
  const declared = declare(draft), parsed = propertySchema.safeParse(declared);
  // Invalid declarations keep their shape, so that the schema can name the wrong field.
  if (!parsed.success || draft.default === "" || draft.type === "reference") return declared;
  try { return { ...declared, default: parseValue(parsed.data, draft.default) }; } catch { throw new Error(`Enter a valid default for ${draft.label}.`); }
}

export function DefinitionStudio({ close, saved, initial, versioning = false, disabled = false }: { close: () => void; saved: (entry: Catalog[number]) => void; initial?: Definition; versioning?: boolean; disabled?: boolean }) {
  const [id] = useState(() => versioning && initial ? initial.id : "systemarch.custom/" + crypto.randomUUID());
  const [version, setVersion] = useState(versioning ? "2.0.0" : "1.0.0");
  const [name, setName] = useState(initial?.name ?? ""), [description, setDescription] = useState(initial?.description ?? "");
  const [category, setCategory] = useState(initial?.category ?? "Compute");
  const [kind, setKind] = useState<"generic" | "technology">(initial?.kind === "technology" ? "technology" : "generic");
  const [properties, setProperties] = useState(() => (initial?.properties ?? []).map((property) => draftOf(property, !!initial?.quantitativeProfile?.inputs.some(({ propertyKey }) => propertyKey === property.key))));
  const [ports, setPorts] = useState(() => (initial?.defaultInterfaces ?? []).map((port): PortDraft => ({ row: row(), ...port, interaction: port.interaction ?? "" })));
  const [structural, setStructural] = useState<string>(initial?.structuralProfile?.kind ?? ""), [behavior, setBehavior] = useState<string>(initial?.behaviorProfile?.kind ?? "");
  const [capabilities, setCapabilities] = useState(initial?.capabilities.join(", ") ?? "");
  const visuals = useVisuals();
  const [visual, setVisual] = useState(initial && !initial.visualRef.id.startsWith("systemarch.visual/") ? visualKey(initial.visualRef) : "");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const chosen = visuals.get(visual);
  const preview = useMemo(() => skinImage(skinOf({ category, definitionId: initial?.id, derivedFrom: initial?.provenance.derivedFrom?.definitionId, visual: chosen && { silhouette: chosen.silhouette, colors: visualColors(chosen) } })), [category, initial, chosen]);

  return <section className={styles.studioPanel} aria-label="Custom component studio">
    <div className={styles.drawerHeading}><h2>Component studio</h2><button type="button" onClick={close}>Close</button></div>
    <div className={styles.studioPreview}>
      <img src={preview} alt={`Picture of ${name || "the new component"}`} />
      {chosen?.iconHash && <img className={styles.studioIcon} src={iconUrl(chosen.iconHash)} alt="Icon" />}
      <div><strong>{name || "New component"}</strong><small>{chosen?.name ?? `${category} style`}</small></div>
    </div>
    <form className={styles.scopeForm} onSubmit={async (event) => {
      event.preventDefault();
      if (busy || disabled) return;
      setError(""); setBusy(true);
      try {
        const declared = properties.map(build), inputs = properties.flatMap((draft, index) => draft.type === "quantity" && draft.quantitative ? [{ propertyKey: declared[index]!.key, unit: draft.unit }] : []);
        const candidate = definitionSchema.safeParse({
          id, version, name, description, category, kind, properties: declared, capabilities: words(capabilities),
          defaultInterfaces: ports.map(({ row: _row, interaction, ...port }) => ({ ...port, key: port.key.trim() || slug(port.label), ...(interaction && { interaction }) })),
          ...(structural && { structuralProfile: { kind: structural } }), ...(behavior && { behaviorProfile: { kind: behavior } }), ...(inputs.length && { quantitativeProfile: { kind: "explicit-inputs", inputs } }),
          visualRef: visual ? { id: visual.slice(0, visual.indexOf("@")), version: visual.slice(visual.indexOf("@") + 1) } : { id: "systemarch.visual/" + category.toLowerCase().replace(/[^a-z0-9]+/g, "-"), version: "1.0.0" },
          provenance: { source: "custom", ...(initial && { derivedFrom: { definitionId: initial.id, version: initial.version } }) },
        });
        if (!candidate.success) throw new Error(candidate.error.issues.map((issue) => {
          const [area, index, ...rest] = issue.path, entry = typeof index !== "number" ? undefined : area === "properties" ? properties[index] : area === "defaultInterfaces" ? ports[index] : undefined;
          return `${entry ? [entry.label || `${area === "properties" ? "Property" : "Port"} ${Number(index) + 1}`, ...rest].join(" · ") : issue.path.join(" · ")}: ${issue.message}`;
        }).join("; "));
        saved(await saveDefinition(candidate.data));
      } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
    }}>
      <fieldset className={styles.studioFields} disabled={disabled || busy}>
        <label>Name<input required maxLength={256} value={name} onChange={({ target }) => setName(target.value)} /></label>
        <div className={styles.engineeringTwo}>
        <label>Category<select value={category} onChange={({ target }) => setCategory(target.value)}>{!visualCategories.includes(category) && <option>{category}</option>}{visualCategories.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
        <label>Look<select value={visual} onChange={({ target }) => setVisual(target.value)}><option value="">Same as its category</option>{visual && !visuals.has(visual) && <option value={visual}>{visual} (not installed)</option>}{[...visuals].map(([key, entry]) => <option key={key} value={key}>{entry.name} · {entry.version}</option>)}</select></label>
        </div>
        <label>Description<textarea required maxLength={4096} value={description} onChange={({ target }) => setDescription(target.value)} /></label>

        <h3>Properties</h3>
        {!properties.length && <small>Values that every such component can have, for example “Region”.</small>}
        {properties.map((draft, index) => <PropertyRow key={draft.row} draft={draft} index={index} change={(next) => setProperties(properties.map((entry) => entry === draft ? { ...entry, ...next } : entry))} remove={() => setProperties(properties.filter((entry) => entry !== draft))} />)}
        <button type="button" disabled={properties.length >= 100} onClick={() => setProperties([...properties, emptyProperty()])}>Add property</button>

        <h3>Ports</h3>
        {!ports.length && <small>Named connection points, for example “Orders in”.</small>}
        {ports.map((port, index) => {
          const change = (next: Partial<PortDraft>) => setPorts(ports.map((entry) => entry === port ? { ...entry, ...next } : entry));
          return <fieldset key={port.row} className={styles.engineeringPicker}><legend>{port.label || `Port ${index + 1}`}</legend>
            <label>Name<input required maxLength={256} value={port.label} onChange={({ target }) => change({ label: target.value })} /></label>
            <label>Key<input value={port.key} maxLength={80} placeholder={slug(port.label)} onChange={({ target }) => change({ key: target.value })} /></label>
            <label>Direction<select value={port.direction} onChange={({ target }) => change({ direction: target.value as Port["direction"] })}>{interfaceDirections.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
            <label>Protocol<input required value={port.protocol} maxLength={80} placeholder="http" onChange={({ target }) => change({ protocol: target.value })} /></label>
            <label>Interaction<select value={port.interaction} onChange={({ target }) => change({ interaction: target.value })}><option value="">Not stated</option>{interfaceInteractions.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
            <button type="button" onClick={() => setPorts(ports.filter((entry) => entry !== port))}>Remove port</button>
          </fieldset>;
        })}
        <button type="button" disabled={ports.length >= 64} onClick={() => setPorts([...ports, { row: row(), key: "", label: "", direction: "in", protocol: "http", interaction: "sync-request" }])}>Add port</button>

        <details><summary>Advanced</summary>
        <label>Version<input disabled={!versioning} value={version} onChange={({ target }) => setVersion(target.value)} /></label>
        <label>Kind<select value={kind} onChange={({ target }) => setKind(target.value as typeof kind)}><option value="generic">Generic</option><option value="technology">Technology</option></select></label>
        <label>Capabilities (comma-separated)<input value={capabilities} onChange={({ target }) => setCapabilities(target.value)} placeholder="schedule-jobs, consume-jobs" /></label>
        <label>Structural role<select value={structural} onChange={({ target }) => setStructural(target.value)}><option value="">Not stated</option>{structuralKinds.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
        <label>Behavior<select value={behavior} onChange={({ target }) => setBehavior(target.value)}><option value="">Not stated</option>{behaviorKinds.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
        <small>An empty key is made from the name. Unknown values are never filled in for you.</small></details>
        <button className={styles.primaryAction} disabled={busy}>{busy ? "Saving…" : "Save component"}</button>
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </form>
  </section>;
}

function PropertyRow({ draft, index, change, remove }: { draft: PropertyDraft; index: number; change: (next: Partial<PropertyDraft>) => void; remove: () => void }) {
  const declared = propertySchema.safeParse({ ...declare(draft), required: false });
  const number = (key: "min" | "max" | "minLength" | "maxLength", label: string) => <label>{label}<input type="number" step={key === "min" || key === "max" ? "any" : 1} value={draft[key]} onChange={({ target }) => change({ [key]: target.value })} /></label>;
  return <fieldset className={styles.engineeringPicker}><legend>{draft.label || `Property ${index + 1}`}</legend>
    <label>Name<input required maxLength={256} value={draft.label} onChange={({ target }) => change({ label: target.value })} /></label>
    <label>Key<input value={draft.key} maxLength={80} placeholder={slug(draft.label)} onChange={({ target }) => change({ key: target.value })} /></label>
    <label>Description<input required maxLength={4096} value={draft.description} onChange={({ target }) => change({ description: target.value })} /></label>
    <label>Type<select value={draft.type} onChange={({ target }) => change({ type: target.value as PropertyType, default: "" })}>{propertyTypes.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
    {draft.type === "quantity" && <label>Unit<select value={draft.unit} onChange={({ target }) => change({ unit: target.value as PropertyDraft["unit"] })}>{quantityUnits.map((entry) => <option key={entry}>{entry}</option>)}</select></label>}
    {draft.type === "enum" && <label>Options (comma-separated)<input required value={draft.options} placeholder="fifo, priority" onChange={({ target }) => change({ options: target.value, default: "" })} /></label>}
    {draft.type === "list" && <label>Item type<select value={draft.itemType} onChange={({ target }) => change({ itemType: target.value, default: "" })}><option value="">Any</option>{["string", "number", "boolean", "reference"].map((entry) => <option key={entry}>{entry}</option>)}</select></label>}
    {(draft.type === "reference" || draft.type === "list" && draft.itemType === "reference") && <label>Refers to<select value={draft.referenceKind} onChange={({ target }) => change({ referenceKind: target.value })}><option value="">A component or scope</option><option value="component">A component</option><option value="scope">A scope</option></select></label>}
    {numeric(draft.type) && <div className={styles.engineeringTwo}>{number("min", "Minimum")}{number("max", "Maximum")}</div>}
    {sized(draft.type) && <div className={styles.engineeringTwo}>{number("minLength", draft.type === "list" ? "Fewest items" : "Shortest length")}{number("maxLength", draft.type === "list" ? "Most items" : "Longest length")}</div>}
    <label className={styles.checkbox}><input type="checkbox" checked={draft.required} onChange={({ target }) => change({ required: target.checked })} />Required</label>
    {draft.type === "quantity" && <label className={styles.checkbox}><input type="checkbox" checked={draft.quantitative} onChange={({ target }) => change({ quantitative: target.checked })} />Use for calculations</label>}
    {draft.type !== "reference" && draft.itemType !== "reference" && declared.success && <div role="group" aria-label="Default value"><span>Default value</span><PropertyInput property={declared.data} text={draft.default} change={(text) => change({ default: text })} disabled={false} /></div>}
    <button type="button" onClick={remove}>Remove property</button>
  </fieldset>;
}
