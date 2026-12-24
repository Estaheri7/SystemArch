import { nextWorldPosition, routeSchema, worldPositionSchema } from "@systemarch/domain";
import type { View, WorldPosition, WorldView, Route } from "@systemarch/domain";
import { useState } from "react";
import type { useBranchCommands } from "../useBranchCommands.js";
import styles from "../projects.module.css";
type Commands=ReturnType<typeof useBranchCommands>;
type RouteLink={id:string;label:string};
export function WorldPositionEditor({view,id,commands,blocked}:{view:WorldView;id:string;commands:Commands;blocked:boolean}){
  const saved=view.layoutByEntityId[id],suggested=saved??nextWorldPosition(view.layoutByEntityId);
  const [draft,setDraft]=useState<{x:string;y:string;rotation:string}>();
  const value=draft??{x:String(suggested.x),y:String(suggested.y),rotation:String(saved?.rotation??0)};
  const [error,setError]=useState("");
  return <form className={styles.form} onSubmit={async e=>{
    e.preventDefault();const position=worldPositionSchema.safeParse({x:Number(value.x),y:Number(value.y),rotation:Number(value.rotation)});
    if(!position.success){setError("Enter valid tile coordinates.");return;}
    if(await commands.dispatch({kind:"view.layout",payload:{id:view.id,placements:[{componentId:id,position:position.data}]}})){setDraft(undefined);setError("");}
  }}>
    {(["x","y"] as const).map(axis=><label key={axis}>{axis.toUpperCase()} tile <input type="number" step="any" min={-1000000} max={1000000} required disabled={blocked}
      value={value[axis]} onChange={e=>setDraft({...value,[axis]:e.target.value})}/></label>)}
    <label>Orientation <select disabled={blocked} value={value.rotation} onChange={e=>setDraft({...value,rotation:e.target.value})}>
      {[0,90,180,270].map(n=><option key={n} value={n}>{n}°</option>)}</select></label>
    <button disabled={blocked||!!saved&&!draft}>Save tile placement</button>{error&&<p role="alert">{error}</p>}
  </form>;
}
export function RouteEditor({view,links,selected,choose,commands,blocked}:{view:View;links:RouteLink[];selected:string;choose:(id:string)=>void;commands:Commands;blocked:boolean}){
  const edge=links.find(e=>e.id===selected);
  return <section aria-label="Relationship routing">
    <h3>Route layout</h3>
    <label>Relationship <select value={selected} onChange={e=>choose(e.target.value)}>
      <option value="">Select a relationship</option>{links.map(e=><option key={e.id} value={e.id}>{e.label} · {e.id.slice(0,8)}</option>)}
    </select></label>
    {edge&&<RouteForm key={edge.id+JSON.stringify(view.routeByRelationshipId?.[edge.id])} view={view} edge={edge} commands={commands} blocked={blocked}/>}
    {!links.length&&<p>Create a typed relationship using the relationship editor below.</p>}
  </section>;
}
function RouteForm({view,edge,commands,blocked}:{view:View;edge:RouteLink;commands:Commands;blocked:boolean}){
  const saved=view.routeByRelationshipId?.[edge.id];
  const [style,setStyle]=useState<Route["style"]>(saved?.style??"straight");
  const [waypoints,setWaypoints]=useState(saved?.waypoints.map(p=>`${p.x}, ${p.y}`).join("\n")??"");
  const [error,setError]=useState("");
  const unit=view.kind==="world"?"tiles":"pixels; a card is 184 by 70";
  return <form className={styles.scopeForm} onSubmit={async e=>{
    e.preventDefault();
    const points=waypoints.split("\n").filter(l=>l.trim()).map(l=>{const parts=l.split(",");return {x:parts.length===2&&parts[0]?.trim()?Number(parts[0]):NaN,y:parts.length===2&&parts[1]?.trim()?Number(parts[1]):NaN};});
    const route=routeSchema.safeParse({style,waypoints:points});
    if(!route.success){setError("Enter up to 100 valid X, Y pairs, one per line.");return;}
    if(await commands.dispatch({kind:"view.route",payload:{id:view.id,relationshipId:edge.id,route:route.data}}))setError("");
  }}>
    <label>Style<select disabled={blocked} value={style} onChange={e=>setStyle(e.target.value as Route["style"])}>
      {(["straight","orthogonal","curved"] as const).map(s=><option key={s}>{s}</option>)}</select></label>
    <label>Waypoints (X, Y in {unit}; one pair per line)<textarea disabled={blocked} rows={3} value={waypoints} onChange={e=>setWaypoints(e.target.value)}/></label>
    {error&&<p role="alert">{error}</p>}
    <div className={styles.editorActions}><button disabled={blocked}>Save route</button>
    <button type="button" disabled={blocked||!saved} onClick={()=>{void commands.dispatch({kind:"view.route",payload:{id:view.id,relationshipId:edge.id,route:null}});}}>Reset route</button></div>
  </form>;
}
