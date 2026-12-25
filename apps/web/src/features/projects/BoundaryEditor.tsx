import { uniqueNames } from "./names.js";
import { childScopeOf,isComposite,mappingImpact,mappingNotices,resolveEndpointPath } from "@systemarch/domain";
import type { ArchitectureDocument, Port } from "@systemarch/domain";
import { useState } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";
type Commands=ReturnType<typeof useBranchCommands>;

function portLabel(document:ArchitectureDocument,port:Port){
  return `${document.semantic.components[port.ownerComponentId]?.name??"Unknown component"} / ${port.name}`;
}
export function PublicPortMapping({port,commands,blocked}:{port:Port;commands:Commands;blocked:boolean}){
  const document=commands.working.state, scope=childScopeOf(document.semantic,port.ownerComponentId);
  const eligible=isComposite(document.semantic,port.ownerComponentId);
  const [target,setTarget]=useState(port.mapping?.interfaceId??"");
  const [preview,setPreview]=useState<number>();
  if(!eligible)return null;
  const saved=port.mapping?.interfaceId??"";
  const candidates=Object.values(document.semantic.interfaces??{}).filter(p=>scope&&document.semantic.components[p.ownerComponentId]?.scopeId===scope.id);
  const names=uniqueNames(candidates.map(p=>({id:p.id,name:portLabel(document,p)+" · "+p.direction})));
  const impact=mappingImpact(document,port.id);
  const currentPreview=preview===commands.working.workingVersion;
  const path=resolveEndpointPath(document,{componentId:port.ownerComponentId,interfaceId:port.id});
  return <section aria-label="Link to the inside">
    <h4>Link to the inside</h4>
    <p>{path.status==="resolved"?"Leads to: "+path.path.map(p=>document.semantic.components[p.componentId]?.name).join(" → "):path.reason}</p>
    {mappingNotices(document.semantic,port).map(notice=><p key={notice} role="status">{notice}</p>)}
    {!scope?<p>This component has no interior yet. Create one to link this port to something inside.</p>:<>
      <label>Internal port <select disabled={blocked} value={target} onChange={e=>{setTarget(e.target.value);setPreview(undefined);}}>
        <option value="">Not linked</option>{candidates.map(p=><option key={p.id} value={p.id}>{names.get(p.id)}</option>)}
      </select></label>
      <button type="button" disabled={blocked||target===saved} onClick={()=>setPreview(commands.working.workingVersion)}>Check this change</button>
      {preview!==undefined&&!currentPreview&&<p role="status">The project changed. Check again.</p>}
      {currentPreview&&<section aria-label="Mapping dependency preview">
        <p>{target?"Replace or assign this public mapping.":"Unmap this public interface. The public port and existing links will remain; affected paths become unresolved."}</p>
        <p>{impact.parents.length} upstream public mappings and {impact.relationships.length} relationships may be affected.</p>
        <ul>{impact.parents.map(p=><li key={p.id}>{portLabel(document,p)} · {p.id}</li>)}
          {impact.relationships.map(e=><li key={e.id}>{e.label||e.kind} · {e.id}</li>)}</ul>
        <button type="button" disabled={blocked} onClick={async()=>{
          if(await commands.dispatch({kind:"interface.map",payload:{id:port.id,targetInterfaceId:target||null}}))setPreview(undefined);
        }}>Confirm mapping change</button>
        <button type="button" onClick={()=>setPreview(undefined)}>Cancel</button>
      </section>}
    </>}
  </section>;
}
export function InteriorBoundary({document,scopeId,select}:{document:ArchitectureDocument;scopeId:string;select:(id:string)=>void}){
  const owner=document.semantic.scopes[scopeId]?.ownerComponentId;
  if(!owner)return null;
  const ports=Object.values(document.semantic.interfaces??{}).filter(p=>p.ownerComponentId===owner);
  return <section className={styles.boundaryPanel} aria-label="Interior public boundary">
    <h3>Inputs and outputs of {document.semantic.components[owner]?.name}</h3>
    {!ports.length&&<p>This component has no public ports yet.</p>}
    {ports.map(p=>{
      const target=p.mapping&&document.semantic.interfaces?.[p.mapping.interfaceId];
      return <div key={p.id}><strong title={p.id}>{p.name} <small>{p.direction}</small></strong>
        {target?<button type="button" onClick={()=>select(target.ownerComponentId)}>Connected to {portLabel(document,target)}</button>:<span role="status"> Not connected inside</span>}
      </div>;
    })}
  </section>;
}
