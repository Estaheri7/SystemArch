import { ContractBinding } from "./ContractsEditor.js";
import { RemovalDialog } from "./RemovalDialog.js";
import { relationshipKinds, relationshipNotices, relationshipPropertiesSchema, resolveRelationshipPaths } from "@systemarch/domain";
import type { ArchitectureDocument, Component, Endpoint, Relationship } from "@systemarch/domain";
import { useState } from "react";
import type { FormEvent } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

type Commands = ReturnType<typeof useBranchCommands>;

export function relationshipName(document: ArchitectureDocument, edge: Relationship) {
  return edge.vocabularyId ? document.semantic.relationshipKinds?.[edge.vocabularyId]?.name ?? edge.kind : edge.kind;
}

export function RelationshipEditor({ scopeId, commands, components, selectedId, openedEdge, setOpenedEdge, selectComponent, blocked,openArtifact }: {
  scopeId: string; commands: Commands; components: Component[]; selectedId: string; openedEdge: string;
  setOpenedEdge: (id: string) => void; selectComponent: (id: string) => void; blocked: boolean;openArtifact:(id:string)=>void;
}) {
  const { state } = commands.working;
  const edges = Object.values(state.semantic.relationships ?? {}).filter(({ source }) =>
    state.semantic.components[source.componentId]?.scopeId === scopeId);
  const selected = edges.find(({ id }) => id === openedEdge);
  return (
    <section aria-labelledby="relationship-editor-heading">
      <h3 id="relationship-editor-heading">Relationships</h3>
      <button type="button" disabled={blocked || !components.length} onClick={() => setOpenedEdge("new")}>
        Add relationship
      </button>
      {edges.length > 0 && <ul>
        {edges.map((edge) => <li key={edge.id}>
          <button type="button" aria-pressed={openedEdge === edge.id} onClick={() => setOpenedEdge(edge.id)}>
            {state.semantic.components[edge.source.componentId]?.name} → {state.semantic.components[edge.target.componentId]?.name}
            {" · "}{relationshipName(state, edge)}{edge.label && ` · ${edge.label}`}
          </button>
        </li>)}
      </ul>}
      {(selected || openedEdge === "new") && <RelationshipForm key={selected ? JSON.stringify(selected) : openedEdge} edge={selected} context={state}
        components={components} selectedId={selectedId} commands={commands} blocked={blocked} open={setOpenedEdge}
        selectComponent={selectComponent} openArtifact={openArtifact} />}
      <VocabularyEditor commands={commands} blocked={blocked} />
    </section>
  );
}

function EndpointFields({ label, endpoint, change, context, components }: {
  label: string; endpoint: Endpoint; change: (value: Endpoint) => void; context: ArchitectureDocument; components: Component[];
}) {
  const ports = Object.values(context.semantic.interfaces ?? {}).filter(({ ownerComponentId }) => ownerComponentId === endpoint.componentId);
  return (
    <fieldset className={styles.form}>
      <legend>{label}</legend>
      <label>Component
        <select required value={endpoint.componentId} onChange={(event) => change({ componentId: event.target.value })}>
          <option value="">Select a component</option>
          {components.map(({ id, name }) => <option value={id} key={id}>{name} · {id.slice(0, 8)}</option>)}
        </select>
      </label>
      <label>Port
        <select value={endpoint.interfaceId ?? ""} onChange={(event) => {
          const interfaceId = event.target.value;
          change({ componentId: endpoint.componentId, ...(interfaceId && { interfaceId }) });
        }}>
          <option value="">No port selected</option>
          {ports.map(({ id, name, direction }) => <option value={id} key={id}>{name} · {direction}</option>)}
        </select>
      </label>
    </fieldset>
  );
}

type FactType = "string" | "number" | "boolean";
function RelationshipForm({ edge, context, components, selectedId, commands, blocked, open, selectComponent,openArtifact }: {
  edge?: Relationship; context: ArchitectureDocument; components: Component[]; selectedId: string;
  commands: Commands; blocked: boolean; open: (id: string) => void; selectComponent: (id: string) => void;openArtifact:(id:string)=>void;
}) {
  const [source, setSource] = useState<Endpoint>(edge?.source ?? { componentId: selectedId });
  const [target, setTarget] = useState<Endpoint>(edge?.target ?? { componentId: "" });
  const [kind, setKind] = useState(edge?.vocabularyId ?? edge?.kind ?? "calls");
  const [label, setLabel] = useState(edge?.label ?? "");
  const [facts, setFacts] = useState(() => Object.entries(edge?.properties ?? {}).map(([name, value]) => ({ name, type: typeof value as FactType, text: String(value) })));
  const [problem, setProblem] = useState("");
  const [deleting, setDeleting] = useState(false);
  const vocabulary = context.semantic.relationshipKinds ?? {};
  const builtIn = relationshipKinds.find((entry) => entry === kind && entry !== "custom");
  const fields = { source, target, label, kind: builtIn ?? "custom" as const, ...(builtIn ? {} : { vocabularyId: kind }) };
  const paths=edge?resolveRelationshipPaths(context,edge):undefined;
  const notices = source.componentId && target.componentId
    ? relationshipNotices(context, { id: edge?.id ?? "", ...fields }) : [];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const names = facts.map(({ name }) => name.trim());
    if (new Set(names).size !== names.length) { setProblem("Property names must be unique."); return; }
    const entries = facts.map(({ name, type, text }) => [name.trim(), type === "number" ? Number(text) : type === "boolean" ? text === "true" : text] as const);
    const properties = relationshipPropertiesSchema.safeParse(Object.fromEntries(entries));
    if (!properties.success || Object.keys(properties.data).length !== facts.length) { setProblem(properties.error?.issues[0]?.message ?? "Use another property name."); return; }
    setProblem("");
    const id = edge?.id ?? crypto.randomUUID();
    const result = await commands.dispatch({ kind: edge ? "relationship.update" : "relationship.create", payload: { id, ...fields, properties: properties.data } });
    if (result) open(id);
  }

  return (
    <>
      {edge && <div>
        <p>Relationship ID <code>{edge.id}</code></p>
        {paths&&(["source","target"] as const).map(side=><p key={side}>{side==="source"?"Source":"Target"} path: {paths[side].path.map(ref=>{
          const name=context.semantic.components[ref.componentId]?.name??"Unknown";
          const port=ref.interfaceId&&context.semantic.interfaces?.[ref.interfaceId]?.name;
          return port?`${name}/${port}`:name;
        }).join(" → ")}{paths[side].status==="unresolved"&&` · Unresolved: ${paths[side].reason}`}</p>)}
        {([["Source", edge.source], ["Target", edge.target]] as const).map(([title, ref]) => {
          return <div key={title}>
            <button type="button" onClick={() => selectComponent(ref.componentId)}>
              {title} · {context.semantic.components[ref.componentId]?.name}
            </button>
            <p><code>{ref.componentId}</code>{ref.interfaceId && <>
              {" · "}{context.semantic.interfaces?.[ref.interfaceId]?.name} <code>{ref.interfaceId}</code>
            </>}</p>
          </div>;
        })}
      </div>}
      <form className={styles.scopeForm} onSubmit={save}>
        <EndpointFields label="Source endpoint" endpoint={source} change={setSource} context={context} components={components} />
        <EndpointFields label="Target endpoint" endpoint={target} change={setTarget} context={context} components={components} />
        <label>Relationship kind
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            <optgroup label="Built-in">
              {relationshipKinds.filter((entry) => entry !== "custom").map((entry) => <option key={entry}>{entry}</option>)}
            </optgroup>
            {Object.keys(vocabulary).length > 0 && <optgroup label="Custom">
              {Object.values(vocabulary).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </optgroup>}
          </select>
        </label>
        {!builtIn && vocabulary[kind] && <p>{vocabulary[kind].directionMeaning}</p>}
        <label>Label <input value={label} maxLength={256} onChange={(event) => setLabel(event.target.value)} /></label>
        <fieldset className={styles.engineeringPicker}>
          <legend>Properties</legend>
          {!facts.length && <p>Record facts such as a timeout, a retry rule or a data class.</p>}
          {facts.map((fact, index) => {
            const change = (next: Partial<typeof fact>) => setFacts(facts.map((entry, position) => position === index ? { ...entry, ...next } : entry));
            return <div key={index} className={styles.rowFields}>
              <input aria-label={`Property ${index + 1} name`} placeholder="Name" required maxLength={80} value={fact.name} onChange={(event) => change({ name: event.target.value })} />
              <select aria-label={`Property ${index + 1} type`} value={fact.type} onChange={(event) => { const type = event.target.value as FactType; change({ type, text: type === "boolean" ? "false" : type === "number" && !Number.isFinite(Number(fact.text)) ? "" : fact.text }); }}>
                <option value="string">Text</option><option value="number">Number</option><option value="boolean">True or false</option></select>
              {fact.type === "boolean" ? <select aria-label={`Property ${index + 1} value`} value={fact.text} onChange={(event) => change({ text: event.target.value })}><option>true</option><option>false</option></select>
                : <input aria-label={`Property ${index + 1} value`} placeholder="Value" type={fact.type === "number" ? "number" : "text"} step="any" required={fact.type === "number"} maxLength={4096} value={fact.text} onChange={(event) => change({ text: event.target.value })} />}
              <button type="button" aria-label={`Remove property ${index + 1}`} onClick={() => setFacts(facts.filter((_, position) => position !== index))}>Remove</button>
            </div>;
          })}
          <button type="button" disabled={facts.length >= 50} onClick={() => setFacts([...facts, { name: "", type: "string", text: "" }])}>Add property</button>
        </fieldset>
        {problem && <p role="alert">{problem}</p>}
        {notices.length > 0 && <div role="status"><p>Compatibility notices</p>
          <ul>{notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>
        </div>}
        <div className={styles.editorActions}>
          <button type="submit" disabled={blocked || !source.componentId || !target.componentId}>
            {edge ? "Save relationship" : "Create relationship"}
          </button>
          <button type="button" onClick={() => open("")}>Close relationship editor</button>
          {edge && <button type="button" disabled={blocked} onClick={() => setDeleting(!deleting)}>Preview relationship deletion</button>}
        </div>
      </form>
      {edge&&<ContractBinding commands={commands} target="relationship" id={edge.id} blocked={blocked} openArtifact={openArtifact}/>}
      {edge && deleting && <RemovalDialog target={{ kind: "relationship", id: edge.id }} commands={commands} blocked={blocked} close={() => setDeleting(false)} onRemoved={() => open("")} />}
    </>
  );
}

function VocabularyEditor({ commands, blocked }: { commands: Commands; blocked: boolean }) {
  const [name, setName] = useState("");
  const [direction, setDirection] = useState("");
  return (
    <details>
      <summary>Custom relationship kinds</summary>
      <ul>{Object.values(commands.working.state.semantic.relationshipKinds ?? {}).map((entry) => <li key={entry.id}>
        <strong>{entry.name}</strong> · {entry.directionMeaning}
      </li>)}</ul>
      <form className={styles.scopeForm} onSubmit={async (event) => {
        event.preventDefault();
        if (await commands.dispatch({ kind: "relationship-kind.create", payload: {
          id: crypto.randomUUID(), name: name.trim(), directionMeaning: direction.trim(),
        } })) { setName(""); setDirection(""); }
      }}>
        <label>Kind name <input required maxLength={256} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Meaning from source to target
          <input required maxLength={1024} value={direction} onChange={(event) => setDirection(event.target.value)} />
        </label>
        <button type="submit" disabled={blocked || !name.trim() || !direction.trim()}>Add relationship kind</button>
      </form>
    </details>
  );
}
