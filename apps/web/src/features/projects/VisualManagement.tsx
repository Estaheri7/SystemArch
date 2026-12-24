import { RemovalDialog } from "./RemovalDialog.js";
import { tagsSchema, scopePath } from "@systemarch/domain";
import type { ArchitectureDocument, Component, Group, View } from "@systemarch/domain";
import { useState } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import { uniqueNames } from "./names.js";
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
    <label>Find a component anywhere <input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    {q&&<><p role="status">{results.length} matches</p><ul className={styles.searchResults}>{results.map(c=><li key={c.id}>
      <button type="button" onClick={()=>reveal(c)}>{c.name} · {scopePath(document,c.scopeId).map(s=>s.name).join(" / ")}</button></li>)}</ul></>}
    <div className={styles.form}>
      {([["kind","Category",kinds],["tag","Tag",tags],["relation","Connection type",relationshipKinds]] as const).map(([key,label,options])=>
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
    <h3>Groups</h3><p className={styles.worldHint}>Draw a frame around components that belong together. Drag with Shift to select several, then make a group.</p>
    <button type="button" disabled={blocked} onClick={()=>setEditing("new")}>New group</button>
    {groups.map(g=><div key={g.id} className={styles.groupRow}>
      <strong>{g.name}</strong><span>{g.memberIds.length} {g.memberIds.length===1?"component":"components"}</span>
      <button type="button" onClick={()=>selectIds(g.memberIds)}>Select</button>
      {view&&<button type="button" disabled={blocked} aria-pressed={!!view.groupStateById?.[g.id]?.collapsed}
        onClick={()=>{void commands.dispatch({kind:"group.collapse",payload:{id:g.id,viewId:view.id,collapsed:!view.groupStateById?.[g.id]?.collapsed}});}}>
        {view.groupStateById?.[g.id]?.collapsed?"Open":"Fold"}</button>}
      <button type="button" disabled={blocked} onClick={()=>setEditing(g.id)}>Edit</button>
      <button type="button" disabled={blocked} onClick={()=>setRemoving(g.id)}>Remove</button>
      {removing===g.id&&<RemovalDialog target={{kind:"group",id:g.id}} commands={commands} blocked={blocked} close={()=>setRemoving("")}/>}
    </div>)}
    {(group||editing==="new")&&<GroupForm key={group?.id??"new"} group={group} components={components} selection={selectedIds} scopeId={scopeId}
      commands={commands} blocked={blocked} close={()=>setEditing(undefined)}/>}
  </section>;
}
function GroupForm({group,components,selection,scopeId,commands,blocked,close}:{
  group?:Group;components:Component[];selection:string[];scopeId?:string;commands:Commands;blocked:boolean;close:()=>void;
}){
  const [name,setName]=useState(group?.name??"");
  const names=uniqueNames(components);
  const [members,setMembers]=useState(group?.memberIds??selection.filter(id=>components.some(c=>c.id===id)));
  return <form className={styles.scopeForm} onSubmit={async e=>{
    e.preventDefault();if(!scopeId)return;
    const memberIds=members.filter(id=>components.some(c=>c.id===id));
    const result=await commands.dispatch(group?{kind:"group.update",payload:{id:group.id,name:name.trim(),memberIds}}:
      {kind:"group.create",payload:{id:crypto.randomUUID(),scopeId,name:name.trim(),memberIds}});
    if(result)close();
  }}>
    <label>Group name<input value={name} disabled={blocked} required maxLength={256} onChange={e=>setName(e.target.value)}/></label>
    <div className={styles.searchResults}>{components.map(c=><label key={c.id}><input type="checkbox" disabled={blocked} checked={members.includes(c.id)} onChange={e=>setMembers(prev=>e.target.checked?[...prev,c.id]:prev.filter(id=>id!==c.id))}/>{names.get(c.id)}</label>)}</div>
    <div className={styles.editorActions}><button disabled={blocked||!name.trim()||!scopeId}>Save group</button><button type="button" onClick={close}>Cancel</button></div>
  </form>;
}
export function BulkSelection({components,ids,setIds,view,commands,blocked}:{
  components:Component[];ids:string[];setIds:(ids:string[])=>void;view?:View;commands:Commands;blocked:boolean;
}){
  const names=uniqueNames(components);
  const [dx,setDx]=useState("1"),[dy,setDy]=useState("0");
  const [error,setError]=useState("");
  const world=view?.kind==="world",placed=view?ids.flatMap(id=>view.layoutByEntityId[id]?[{componentId:id,position:view.layoutByEntityId[id]!}]:[]):[];
  return <details className={styles.managementPanel}><summary>Select several · {ids.length} selected</summary>
    <div className={styles.editorActions}><button type="button" onClick={()=>setIds(components.map(c=>c.id))}>Select all</button><button type="button" onClick={()=>setIds([])}>Clear</button></div>
    <div className={styles.searchResults}>{components.map(c=><label key={c.id}><input type="checkbox" checked={ids.includes(c.id)} onChange={e=>setIds(e.target.checked?[...ids,c.id]:ids.filter(id=>id!==c.id))}/>{names.get(c.id)}</label>)}</div>
    {view&&<form className={styles.form} onSubmit={async e=>{
      e.preventDefault();const x=Number(dx),y=Number(dy);
      const placements=placed.map(p=>({componentId:p.componentId,position:{...p.position,x:p.position.x+x,y:p.position.y+y}}));
      if(!dx.trim()||!dy.trim()||!Number.isFinite(x)||!Number.isFinite(y)||placements.some(p=>Math.max(Math.abs(p.position.x),Math.abs(p.position.y))>1_000_000)){setError("Enter a valid offset within the coordinate limits.");return;}
      if(await commands.dispatch({kind:"view.layout",payload:{id:view.id,placements}}))setError("");
    }}><label>Move sideways ({world?"tiles":"units"})<input type="number" step="any" value={dx} disabled={blocked} required onChange={e=>setDx(e.target.value)}/></label>
      <label>Move up or down ({world?"tiles":"units"})<input type="number" step="any" value={dy} disabled={blocked} required onChange={e=>setDy(e.target.value)}/></label>
      <button disabled={blocked||!placed.length}>Move {placed.length} {placed.length===1?"component":"components"}</button>{error&&<p role="alert">{error}</p>}</form>}
    {view&&placed.length!==ids.length&&<p>Components that are not placed yet stay where they are.</p>}
  </details>;
}
