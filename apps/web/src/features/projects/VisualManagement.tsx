import { engineeringBlockers } from "@systemarch/domain";
import { tagsSchema, scopePath } from "@systemarch/domain";
import type { ArchitectureDocument, Component, Group, View } from "@systemarch/domain";
import { useState } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";
type Commands=ReturnType<typeof useBranchCommands>;
export type Filters={kind:string;tag:string;relation:string};
export const emptyFilters:Filters={kind:"",tag:"",relation:""};
export function definitionOf(document:ArchitectureDocument,c:Component){
  return document.semantic.definitions?.find(({definition:d})=>d.id===c.definitionRef.definitionId&&d.version===c.definitionRef.version)?.definition;
}
export function localGet<T>(key:string,fallback:T,validate:(v:unknown)=>v is T):T{
  try{const value:unknown=JSON.parse(localStorage.getItem(key)??"null");return validate(value)?value:fallback;}catch{return fallback;}
}
export function localSet(key:string,value:unknown){try{localStorage.setItem(key,JSON.stringify(value));}catch{/* Preferences are optional. */}}
export function loadFilters(viewId:string){
  return localGet("systemarch.filters."+viewId,emptyFilters,(v):v is Filters=>!!v&&typeof v==="object"&&
    ["kind","tag","relation"].every(k=>typeof (v as Record<string,unknown>)[k]==="string"&&String((v as Record<string,unknown>)[k]).length<=256));
}
export function visibleComponents(document:ArchitectureDocument,components:Component[],view:View|undefined,filters:Filters,revealed:string|undefined){
  const matchesRelation=new Set<string>();
  if(filters.relation)for(const edge of Object.values(document.semantic.relationships??{}))
    if((edge.vocabularyId??edge.kind)===filters.relation){matchesRelation.add(edge.source.componentId);matchesRelation.add(edge.target.componentId);}
  const hidden=new Set<string>();
  if(view)for(const group of Object.values(document.semantic.groups??{}))if(view.groupStateById?.[group.id]?.collapsed)
    for(const member of group.memberIds)hidden.add(member);
  return components.filter(c=>{
    if(c.id===revealed)return true;
    const def=definitionOf(document,c);
    return !hidden.has(c.id)&&(!filters.kind||filters.kind===def?.category||filters.kind===def?.kind)&&
      (!filters.tag||c.tags?.includes(filters.tag))&&(!filters.relation||matchesRelation.has(c.id));
  });
}
export function SearchAndFilters({document,components,filters,setFilters,reveal}:{
  document:ArchitectureDocument;components:Component[];filters:Filters;setFilters:(f:Filters)=>void;reveal:(c:Component)=>void;
}){
  const [query,setQuery]=useState("");
  const q=query.trim().toLowerCase();
  const results=q?Object.values(document.semantic.components).filter(c=>{
    const d=definitionOf(document,c);return [c.name,c.id,d?.name,d?.category,...(c.tags??[])].join(" ").toLowerCase().includes(q);
  }):[];
  const kinds=[...new Set(components.flatMap(c=>{const d=definitionOf(document,c);return d?[d.category,d.kind]:[];}))].sort();
  const tags=[...new Set(components.flatMap(c=>c.tags??[]))].sort();
  const relationshipKinds=[...new Set(Object.values(document.semantic.relationships??{}).filter(e=>components.some(c=>c.id===e.source.componentId)).map(e=>e.vocabularyId??e.kind))].sort();
  return <section className={styles.managementPanel} aria-label="Search and filters">
    <label>Find component in any scope <input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    {q&&<><p role="status">{results.length} matches</p><ul className={styles.searchResults}>{results.map(c=><li key={c.id}>
      <button type="button" onClick={()=>reveal(c)}>{c.name} · {scopePath(document,c.scopeId).map(s=>s.name).join(" / ")} · {c.id.slice(0,8)}</button></li>)}</ul></>}
    <div className={styles.form}>
      {([["kind","Category / kind",kinds],["tag","Tag",tags],["relation","Relationship kind",relationshipKinds]] as const).map(([key,label,options])=>
        <label key={key}>{label}<select value={filters[key]} onChange={e=>setFilters({...filters,[key]:e.target.value})}>
          <option value="">All</option>{[...new Set([...options,...(filters[key]?[filters[key]]:[])])].map(option=><option key={option} value={option}>{document.semantic.relationshipKinds?.[option]?.name??option}</option>)}
        </select></label>)}
      <button type="button" onClick={()=>setFilters(emptyFilters)}>Clear filters</button>
    </div>
  </section>;
}
export function TagsEditor({component,commands,blocked}:{component:Component;commands:Commands;blocked:boolean}){
  const [draft,setDraft]=useState((component.tags??[]).join(", "));
  const [error,setError]=useState("");
  return <form className={styles.form} onSubmit={async e=>{
    e.preventDefault();const tags=tagsSchema.safeParse(draft.split(",").map(t=>t.trim()).filter(Boolean));
    if(!tags.success){setError("Use up to 32 unique tags, each at most 64 characters.");return;}
    if(await commands.dispatch({kind:"component.tags",payload:{id:component.id,tags:tags.data}}))setError("");
  }}><label>Tags (comma-separated)<input disabled={blocked} value={draft} onChange={e=>setDraft(e.target.value)}/></label>
    <button disabled={blocked}>Save tags</button>{error&&<p role="alert">{error}</p>}</form>;
}
export function GroupManager({groups,components,view,scopeId,commands,blocked,selectedIds,selectIds}:{
  groups:Group[];components:Component[];view?:View;scopeId:string;commands:Commands;blocked:boolean;selectedIds:string[];selectIds:(ids:string[])=>void;
}){
  const [editing,setEditing]=useState<string>();
  const group=groups.find(g=>g.id===editing);
  const [removing,setRemoving]=useState("");
  return <section className={styles.managementPanel} aria-label="Group annotations">
    <h3>Groups</h3><p className={styles.worldHint}>Non-owning annotations. Members can overlap; collapse affects only this view.</p>
    <button type="button" disabled={blocked} onClick={()=>setEditing("new")}>New group</button>
    {groups.map(g=><div key={g.id} className={styles.groupRow}>
      <strong>{g.name}</strong><span>{g.memberIds.length} members</span>
      <button type="button" onClick={()=>selectIds(g.memberIds)}>Select members</button>
      {view&&<button type="button" disabled={blocked} aria-pressed={!!view.groupStateById?.[g.id]?.collapsed}
        onClick={()=>{void commands.dispatch({kind:"group.collapse",payload:{id:g.id,viewId:view.id,collapsed:!view.groupStateById?.[g.id]?.collapsed}});}}>
        {view.groupStateById?.[g.id]?.collapsed?"Expand in view":"Collapse in view"}</button>}
      <button type="button" disabled={blocked} onClick={()=>setEditing(g.id)}>Edit</button>
      <button type="button" disabled={blocked} onClick={()=>setRemoving(g.id)}>Remove</button>
      {removing===g.id&&<><p>Remove annotation only? Components and relationships remain.</p>{engineeringBlockers(commands.working.state,[{kind:"group",id:g.id}]).map((ref,i)=><p key={i} role="status">{ref}</p>)}<button disabled={blocked||!!engineeringBlockers(commands.working.state,[{kind:"group",id:g.id}]).length} onClick={async()=>{if(await commands.dispatch({kind:"group.delete",payload:{id:g.id}}))setRemoving("");}}>Confirm remove</button><button onClick={()=>setRemoving("")}>Cancel</button></>}
    </div>)}
    {(group||editing==="new")&&<GroupForm key={group?.id??"new"} group={group} components={components} selection={selectedIds} scopeId={scopeId}
      commands={commands} blocked={blocked} close={()=>setEditing(undefined)}/>}
  </section>;
}
function GroupForm({group,components,selection,scopeId,commands,blocked,close}:{
  group?:Group;components:Component[];selection:string[];scopeId?:string;commands:Commands;blocked:boolean;close:()=>void;
}){
  const [name,setName]=useState(group?.name??"");
  const [members,setMembers]=useState(group?.memberIds??selection.filter(id=>components.some(c=>c.id===id)));
  return <form className={styles.scopeForm} onSubmit={async e=>{
    e.preventDefault();if(!scopeId)return;
    const memberIds=members.filter(id=>components.some(c=>c.id===id));
    const result=await commands.dispatch(group?{kind:"group.update",payload:{id:group.id,name:name.trim(),memberIds}}:
      {kind:"group.create",payload:{id:crypto.randomUUID(),scopeId,name:name.trim(),memberIds}});
    if(result)close();
  }}>
    <label>Group name<input value={name} disabled={blocked} required maxLength={256} onChange={e=>setName(e.target.value)}/></label>
    <div className={styles.searchResults}>{components.map(c=><label key={c.id}><input type="checkbox" disabled={blocked} checked={members.includes(c.id)} onChange={e=>setMembers(prev=>e.target.checked?[...prev,c.id]:prev.filter(id=>id!==c.id))}/>{c.name} · {c.id.slice(0,8)}</label>)}</div>
    <div className={styles.editorActions}><button disabled={blocked||!name.trim()||!scopeId}>Save group</button><button type="button" onClick={close}>Cancel</button></div>
  </form>;
}
export function BulkSelection({components,ids,setIds,view,commands,blocked}:{
  components:Component[];ids:string[];setIds:(ids:string[])=>void;view?:View;commands:Commands;blocked:boolean;
}){
  const [dx,setDx]=useState("1"),[dy,setDy]=useState("0");
  const [error,setError]=useState("");
  const placed=view?.kind==="world"?ids.flatMap(id=>view.layoutByEntityId[id]?[{componentId:id,position:view.layoutByEntityId[id]!}]:[]):[];
  return <details className={styles.managementPanel}><summary>Multi-selection · {ids.length} selected</summary>
    <div className={styles.editorActions}><button type="button" onClick={()=>setIds(components.map(c=>c.id))}>Select all in scope</button><button type="button" onClick={()=>setIds([])}>Clear selection</button></div>
    <div className={styles.searchResults}>{components.map(c=><label key={c.id}><input type="checkbox" checked={ids.includes(c.id)} onChange={e=>setIds(e.target.checked?[...ids,c.id]:ids.filter(id=>id!==c.id))}/>{c.name} · {c.id.slice(0,8)}</label>)}</div>
    {view?.kind==="world"&&<form className={styles.form} onSubmit={async e=>{
      e.preventDefault();const x=Number(dx),y=Number(dy);
      const placements=placed.map(p=>({componentId:p.componentId,position:{...p.position,x:p.position.x+x,y:p.position.y+y}}));
      if(!dx.trim()||!dy.trim()||!Number.isFinite(x)||!Number.isFinite(y)||placements.some(p=>Math.max(Math.abs(p.position.x),Math.abs(p.position.y))>1_000_000)){setError("Enter a valid tile offset within the coordinate limits.");return;}
      if(await commands.dispatch({kind:"view.layout",payload:{id:view.id,placements}}))setError("");
    }}><label>Δ X tiles<input type="number" step="any" value={dx} disabled={blocked} required onChange={e=>setDx(e.target.value)}/></label>
      <label>Δ Y tiles<input type="number" step="any" value={dy} disabled={blocked} required onChange={e=>setDy(e.target.value)}/></label>
      <button disabled={blocked||!placed.length}>Move {placed.length} placed components</button>{error&&<p role="alert">{error}</p>}</form>}
    {view?.kind==="world"&&placed.length!==ids.length&&<p>Unplaced selections are not moved.</p>}
  </details>;
}
