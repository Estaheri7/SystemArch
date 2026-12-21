import { ContractBinding } from "./ContractsEditor.js";
import { interfaceDirections, interfaceInteractions } from "@systemarch/domain";
import type { Port } from "@systemarch/domain";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { errorMessage } from "./api.js";
import type { useBranchCommands } from "./useBranchCommands.js";
import { PublicPortMapping } from "./BoundaryEditor.js";
import styles from "./projects.module.css";

type Commands = ReturnType<typeof useBranchCommands>;

export function PortEditor({ componentId, commands, blocked, focus,openArtifact }: {
  componentId: string; commands: Commands; blocked: boolean; focus?:{id:string;request:number};openArtifact:(id:string)=>void;
}) {
  const ports = Object.values(commands.working.state.semantic.interfaces ?? {})
    .filter((entry) => entry.ownerComponentId === componentId);
  const [editing, setEditing] = useState<string>();
  useEffect(()=>{if(focus)setEditing(focus.id);},[focus]);
  const port = ports.find(({ id }) => id === editing);
  return (
    <section aria-label="Ports">
      <h4>Ports</h4>
      {!ports.length && <p>No ports defined.</p>}
      <ul>
        {ports.map((entry) => <li key={entry.id}>
          <button type="button" aria-pressed={editing === entry.id} onClick={() => setEditing(entry.id)}>
            {entry.name} · {entry.direction}
          </button>
        </li>)}
      </ul>
      <button type="button" disabled={blocked} onClick={() => setEditing("new")}>Add port</button>
      {(port || editing === "new") && <PortForm key={port ? JSON.stringify(port) : editing} port={port} componentId={componentId}
        commands={commands} blocked={blocked} openArtifact={openArtifact} close={() => setEditing(undefined)} />}
    </section>
  );
}

function PortForm({ port, componentId, commands, blocked, close,openArtifact }: {
  port?: Port; componentId: string; commands: Commands; blocked: boolean; close: () => void;openArtifact:(id:string)=>void;
}) {
  const [name, setName] = useState(port?.name ?? "");
  const [direction, setDirection] = useState<Port["direction"]>(port?.direction ?? "in");
  const [interaction, setInteraction] = useState<NonNullable<Port["interaction"]>>(port?.interaction ?? "generic");
  const [protocol, setProtocol] = useState(port?.protocol ?? "");
  const [preview, setPreview] = useState<Awaited<ReturnType<Commands["previewPortDelete"]>>>();
  const [error, setError] = useState("");
  const loading = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => () => loading.current?.abort(), []);
  const currentPreview = preview?.workingVersion === commands.working.workingVersion ? preview : undefined;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = { name: name.trim(), direction, interaction, ...(protocol.trim() && { protocol: protocol.trim() }) };
    const result = await commands.dispatch(port ? { kind: "interface.update", payload: { id: port.id, ...fields } } :
      { kind: "interface.create", payload: { id: crypto.randomUUID(), ownerComponentId: componentId, ...fields } });
    if (result) close();
  }

  async function inspect(id: string) {
    if (loading.current) return;
    const controller = new AbortController();
    loading.current = controller;
    setPending(true);
    setError("");
    setPreview(undefined);
    try {
      const result = await commands.previewPortDelete(id, controller.signal);
      if (!controller.signal.aborted) setPreview(result);
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorMessage(reason));
    } finally {
      loading.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <>
      {port && <p>Port ID <code>{port.id}</code></p>}
      <form className={styles.scopeForm} onSubmit={save}>
        <label>Port name <input required maxLength={256} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Direction
          <select value={direction} onChange={(event) => setDirection(event.target.value as Port["direction"])}>
            {interfaceDirections.map((option) => <option key={option} value={option}>
              {option === "in" ? "Input" : option === "out" ? "Output" : "Bidirectional"}
            </option>)}
          </select>
        </label>
        <label>Interaction
          <select value={interaction} onChange={(event) => setInteraction(event.target.value as NonNullable<Port["interaction"]>)}>
            {interfaceInteractions.map((option) => <option key={option}>{option}</option>)}
          </select>
        </label>
        <label>Protocol <input maxLength={80} value={protocol} placeholder="Unspecified"
          onChange={(event) => setProtocol(event.target.value)} /></label>
        <div className={styles.editorActions}>
          <button type="submit" disabled={blocked || !name.trim()}>{port ? "Save port" : "Create port"}</button>
          <button type="button" onClick={close}>Close port editor</button>
          {port && <button type="button" disabled={blocked || pending} onClick={() => { void inspect(port.id); }}>
            {pending ? "Checking references…" : "Preview port deletion"}
          </button>}
        </div>
      </form>
      {port&&<ContractBinding commands={commands} target="interface" id={port.id} blocked={blocked} openArtifact={openArtifact}/>}
      {port&&<PublicPortMapping key={port.id+JSON.stringify(port.mapping)} port={port} commands={commands} blocked={blocked} />}
      {error && <p role="alert">{error}</p>}
      {preview && !currentPreview && <p role="status">The saved branch changed. Open the delete preview again.</p>}
      {port && currentPreview && <section aria-label="Port delete preview">
        {currentPreview.relationships.length ? <>
          <p>This port is in use. Removing it also requires removing these relationships.</p>
          <ul>{currentPreview.relationships.map((edge) => <li key={edge.id}>
            {edge.label || edge.kind} · <code>{edge.id}</code>
          </li>)}</ul>
        </> : <p>No relationships use this port.</p>}
        {currentPreview.mappingParents.length>0&&<><p>Clear these public mappings before deleting this port:</p><ul>{currentPreview.mappingParents.map(p=><li key={p.id}>{p.name} · <code>{p.id}</code></li>)}</ul></>}
        {!!currentPreview.engineeringReferences.length&&<><p>Clear engineering references first:</p><ul>{currentPreview.engineeringReferences.map((ref,i)=><li key={i}>{ref}</li>)}</ul></>}
        <button type="button" disabled={blocked||currentPreview.mappingParents.length>0||!!currentPreview.engineeringReferences.length} onClick={async () => {
          const result = await commands.dispatch({ kind: "interface.delete", payload: {
            id: port.id, removeRelationshipIds: currentPreview.relationships.map(({ id }) => id),
          } });
          if (result) close();
        }}>{currentPreview.relationships.length ? "Remove port and listed relationships" : "Delete port"}</button>
        <button type="button" onClick={() => setPreview(undefined)}>Cancel port deletion</button>
      </section>}
    </>
  );
}
