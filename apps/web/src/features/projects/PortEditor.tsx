import { ContractBinding } from "./ContractsEditor.js";
import { interfaceDirections, interfaceInteractions } from "@systemarch/domain";
import type { Port } from "@systemarch/domain";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import { RemovalDialog } from "./RemovalDialog.js";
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
  const [deleting, setDeleting] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = { name: name.trim(), direction, interaction, ...(protocol.trim() && { protocol: protocol.trim() }) };
    const result = await commands.dispatch(port ? { kind: "interface.update", payload: { id: port.id, ...fields } } :
      { kind: "interface.create", payload: { id: crypto.randomUUID(), ownerComponentId: componentId, ...fields } });
    if (result) close();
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
          {port && <button type="button" disabled={blocked} onClick={() => setDeleting(true)}>
            Preview port deletion
          </button>}
        </div>
      </form>
      {port&&<ContractBinding commands={commands} target="interface" id={port.id} blocked={blocked} openArtifact={openArtifact}/>}
      {port&&<PublicPortMapping key={port.id+JSON.stringify(port.mapping)} port={port} commands={commands} blocked={blocked} />}
      {port && deleting && <RemovalDialog target={{ kind: "interface", id: port.id }} commands={commands} blocked={blocked} close={() => setDeleting(false)} onRemoved={close} />}
    </>
  );
}
