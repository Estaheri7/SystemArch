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
    <label>Turned <select disabled={blocked} value={value.rotation} onChange={e=>setDraft({...value,rotation:e.target.value})}>
      {[0,90,180,270].map(n=><option key={n} value={n}>{n}°</option>)}</select></label>
    <button disabled={blocked||!!saved&&!draft}>Save position</button>{error&&<p role="alert">{error}</p>}
  </form>;
}
export function RouteEditor({view,links,selected,commands,blocked}:{view:View;links:RouteLink[];selected:string;commands:Commands;blocked:boolean}){
  const edge=links.find(e=>e.id===selected);
  if(!edge)return null;
  return <details className={styles.editorDisclosure}><summary>Line shape in this view</summary>
    <RouteForm key={edge.id+JSON.stringify(view.routeByRelationshipId?.[edge.id])} view={view} edge={edge} commands={commands} blocked={blocked}/>
  </details>;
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
    <label>Shape<select disabled={blocked} value={style} onChange={e=>setStyle(e.target.value as Route["style"])}>
      {([["straight","Straight"],["orthogonal","Right angles"],["curved","Curved"]] as const).map(([s,name])=><option key={s} value={s}>{name}</option>)}</select></label>
    <label>Points to pass through (X, Y in {unit}; one pair per line)<textarea disabled={blocked} rows={3} value={waypoints} onChange={e=>setWaypoints(e.target.value)}/></label>
    {error&&<p role="alert">{error}</p>}
    <div className={styles.editorActions}><button disabled={blocked}>Save shape</button>
    <button type="button" disabled={blocked||!saved} onClick={()=>{void commands.dispatch({kind:"view.route",payload:{id:view.id,relationshipId:edge.id,route:null}});}}>Reset</button></div>
  </form>;
}
