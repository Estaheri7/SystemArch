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
  const impact=mappingImpact(document,port.id);
  const currentPreview=preview===commands.working.workingVersion;
  const path=resolveEndpointPath(document,{componentId:port.ownerComponentId,interfaceId:port.id});
  return <section aria-label="Public boundary mapping">
    <h4>Public boundary mapping</h4>
    <p>{path.status==="resolved"?"Resolved: "+path.path.map(p=>document.semantic.components[p.componentId]?.name).join(" → "):path.reason}</p>
    {mappingNotices(document.semantic,port).map(notice=><p key={notice} role="status">{notice}</p>)}
    {!scope?<p>Create an interior before mapping this port.</p>:<>
      <label>Internal port <select disabled={blocked} value={target} onChange={e=>{setTarget(e.target.value);setPreview(undefined);}}>
        <option value="">Unmapped</option>{candidates.map(p=><option key={p.id} value={p.id}>{portLabel(document,p)} · {p.direction} · {p.id.slice(0,8)}</option>)}
      </select></label>
      <button type="button" disabled={blocked||target===saved} onClick={()=>setPreview(commands.working.workingVersion)}>Preview mapping change</button>
      {preview!==undefined&&!currentPreview&&<p role="status">Saved branch changed; refresh the preview.</p>}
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
    <h3>Public boundary · {document.semantic.components[owner]?.name}</h3>
    {!ports.length&&<p>No public ports declared on the owning composite.</p>}
    {ports.map(p=>{
      const target=p.mapping&&document.semantic.interfaces?.[p.mapping.interfaceId];
      return <div key={p.id}><strong>{p.name} · {p.direction}</strong> <code>{p.id.slice(0,8)}</code>
        {target?<button type="button" onClick={()=>select(target.ownerComponentId)}>Mapped to {portLabel(document,target)}</button>:<span role="status"> Unmapped</span>}
      </div>;
    })}
  </section>;
}
