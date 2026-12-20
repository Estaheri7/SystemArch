import { captureComposite } from "@systemarch/domain";
import type { Component } from "@systemarch/domain";
import type { Definition } from "@systemarch/catalog";
import { useState } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import { saveDefinition,errorMessage } from "./api.js";
import styles from "./projects.module.css";
export function CompositeCapture({component,commands,blocked,onSaved}:{component:Component;commands:ReturnType<typeof useBranchCommands>;blocked:boolean;onSaved:()=>void}){
  const [open,setOpen]=useState(false),[name,setName]=useState(component.name+" template"),[bindings,setBindings]=useState("[]"),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const source=commands.working.state.semantic.definitions?.find(p=>p.definition.id===component.definitionRef.definitionId&&p.definition.version===component.definitionRef.version)?.definition;
  const [versioning,setVersioning]=useState(false),[version,setVersion]=useState("2.0.0");
  const [preview,setPreview]=useState<{definition:Definition;version:number}>();
  if(!Object.values(commands.working.state.semantic.scopes).some(s=>s.ownerComponentId===component.id))return null;
  return <section className={styles.managementPanel}><button type="button" disabled={blocked} onClick={()=>setOpen(!open)}>Capture reusable composite</button>
    {open&&<form className={styles.scopeForm} onSubmit={async e=>{e.preventDefault();if(!preview||preview.version!==commands.working.workingVersion)return;setBusy(true);
      try{await saveDefinition(preview.definition);setPreview(undefined);setOpen(false);onSaved();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}
    }}>
      <label>Definition name<input value={name} onChange={e=>{setName(e.target.value);setPreview(undefined);}} required/></label>
      {source?.composite&&source.provenance.source==="custom"&&<><label className={styles.checkbox}><input type="checkbox" checked={versioning} onChange={e=>{setVersioning(e.target.checked);setPreview(undefined);}}/>Save a new version of this template</label>{versioning&&<label>Version<input value={version} onChange={e=>{setVersion(e.target.value);setPreview(undefined);}} required/></label>}</>}
      <label>Optional parameter bindings (JSON array: key, componentId, propertyKey)<textarea rows={4} value={bindings} onChange={e=>{setBindings(e.target.value);setPreview(undefined);}}/></label>
      <button type="button" disabled={blocked} onClick={()=>{try{setPreview({definition:captureComposite(commands.working.state,component.id,versioning&&source?source.id:"systemarch.custom/"+crypto.randomUUID(),name,crypto.randomUUID(),JSON.parse(bindings),versioning&&source?{version,derivedFrom:component.definitionRef}:undefined),version:commands.working.workingVersion});setError("");}catch(e){setError(errorMessage(e));setPreview(undefined);}}}>Preview capture</button>
      {preview&&<><p>{preview.definition.defaultInterfaces.length} public ports · {preview.definition.composite?.dependencies.length} pinned dependencies · {preview.definition.properties.length} parameters</p><p>Includes the selected interior, nested scopes and their saved views. Exterior relationships are excluded.</p><button disabled={busy||blocked||preview.version!==commands.working.workingVersion}>Save composite definition</button></>}
      {error&&<p role="alert">{error}</p>}
    </form>}
  </section>;
}
