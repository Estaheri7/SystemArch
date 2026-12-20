import { nextWorldPosition } from "@systemarch/domain";
import type { ArchitectureDocument, Component, WorldView, WorldPosition, Group } from "@systemarch/domain";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Scene, WorldAdapter, Interaction } from "./adapter.js";
import type { Point } from "./geometry.js";
import type { WorldLink } from "./routes.js";
import { routeLegend } from "./route-legend.js";
import { localGet,localSet } from "../VisualManagement.js";
import styles from "../projects.module.css";

export function WorldCanvas({view,components,document,selectedId,select,enter,fallback,build,placement,place,move,cancel,links,selectedEdge,groups,multi,focusRequest}:{
  view:WorldView;components:Component[];document:ArchitectureDocument;selectedId:string;select:(id:string,additive?:boolean)=>void;enter:(id:string)=>void;fallback:ReactNode;
  build:boolean;placement?:{name:string;category:string};place:(position:Point)=>void;move:(id:string,position:WorldPosition)=>void;
  cancel:()=>void;links:WorldLink[];selectedEdge:string;groups:Group[];multi:string[];focusRequest:number;
}) {
  const host=useRef<HTMLDivElement>(null), mini=useRef<HTMLCanvasElement>(null), adapter=useRef<WorldAdapter>(null);
  const actions=useRef<Interaction>({select,move,place,cancel,enter});actions.current={select,move,place,cancel,enter};
  const [status,setStatus]=useState<"loading"|"ready"|"failed">("loading");
  const [snap,setSnap]=useState(()=>localGet("systemarch.world.snap",true,(v):v is boolean=>typeof v==="boolean"));
  const pins=new Map(document.semantic.definitions?.map(({definition})=>[`${definition.id}@${definition.version}`,definition]));
  const interiors=new Set(Object.values(document.semantic.scopes).flatMap(scope=>scope.ownerComponentId?[scope.ownerComponentId]:[]));
  const portCounts=new Map<string,{count:number;unmapped:number}>();
  for(const port of Object.values(document.semantic.interfaces??{})){
    const count=portCounts.get(port.ownerComponentId)??{count:0,unmapped:0};count.count++;if(!port.mapping)count.unmapped++;
    portCounts.set(port.ownerComponentId,count);
  }
  const scene:Scene={selectedId,multi,links,selectedEdge,build,
    groups:groups.map(g=>({id:g.id,name:g.name,collapsed:!!view.groupStateById?.[g.id]?.collapsed,positions:g.memberIds.flatMap(id=>view.layoutByEntityId[id]?[view.layoutByEntityId[id]!]:[])})),
    placement:build?placement:undefined,snap,objects:components.flatMap(c=>{
    const position=view.layoutByEntityId[c.id]; if(!position)return [];
    const interior=interiors.has(c.id);
    const counts=portCounts.get(c.id);
    return [{id:c.id,name:c.name,interior,publicPorts:counts?.count??0,unmapped:counts?.unmapped??0,category:pins.get(`${c.definitionRef.definitionId}@${c.definitionRef.version}`)?.category??"Structure",position}];
  })};
  const latest=useRef(scene);latest.current=scene;
  useEffect(()=>{
    let cancelled=false;let instance:WorldAdapter|undefined;
    void import("./adapter.js").then(async ({WorldAdapter})=>{
      if(cancelled||!host.current)return;
      instance=new WorldAdapter(host.current,mini.current,{select:(id,additive)=>actions.current.select(id,additive),move:(id,p)=>actions.current.move(id,p),
        place:p=>actions.current.place(p),enter:id=>actions.current.enter(id),cancel:()=>actions.current.cancel()},()=>{if(!cancelled)setStatus("failed");});
      adapter.current=instance;instance.update(latest.current);await instance.mount();
      if(!cancelled)setStatus(s=>s==="failed"?s:"ready");
    }).catch(()=>{if(!cancelled)setStatus("failed");});
    return ()=>{cancelled=true;instance?.destroy();adapter.current=null;};
  },[]);
  useEffect(()=>{adapter.current?.update(scene);});
  const fitted=useRef(0);
  useEffect(()=>{if(focusRequest&&focusRequest!==fitted.current&&status==="ready"&&selectedId){
    fitted.current=focusRequest;adapter.current?.fit([selectedId]);
  }},[focusRequest,status,selectedId]);
  useEffect(()=>{if(placement&&build)host.current?.scrollIntoView({block:"center",behavior:"smooth"});},[placement,build]);
  const fitIds=(multi.length?multi:[selectedId]).filter(id=>scene.objects.some(o=>o.id===id));
  const collisions=new Set<string>();
  let overlap=false;
  for(const object of scene.objects){const key=`${object.position.x},${object.position.y}`;if(collisions.has(key))overlap=true;collisions.add(key);}
  return <section aria-label="Isometric world">
    <div className={styles.editorActions} role="group" aria-label="World camera">
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.fit()}>Fit world</button>
      <button type="button" disabled={status!=="ready"||!fitIds.length} onClick={()=>adapter.current?.fit(fitIds)}>Fit selection</button>
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.zoom(1.25)}>Zoom in</button>
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.zoom(.8)}>Zoom out</button>
      <label className={styles.checkbox}><input type="checkbox" checked={snap} disabled={!build} onChange={e=>{setSnap(e.target.checked);localSet("systemarch.world.snap",e.target.checked);}}/>Snap to tiles</label>
    </div>
    {placement&&build&&<div className={styles.editorActions}><p role="status">Placing {placement.name}. Click a tile or use the next available position.</p>
      <button type="button" onClick={()=>place(nextWorldPosition(view.layoutByEntityId))}>Place at next tile</button>
      <button type="button" onClick={cancel}>Cancel placement</button></div>}
    <ul className={styles.edgeLegend} aria-label="World route legend">{routeLegend.map(entry=><li key={entry.label}>
      <span style={{color:`#${entry.color.toString(16)}`}} aria-hidden="true">{entry.pattern==="solid"?"━━▶":entry.pattern==="dot"?"···▶":"─ ─▶"}</span>{entry.label}</li>)}</ul>
    <p className={styles.worldHint}>Wheel to zoom · Middle mouse or Space + drag to pan · {build?"Drag a building to move it":"Select buildings to inspect"} · Shift-click to toggle multi-selection · Double-click a composite or press Enter to enter its interior · Escape cancels placement.</p>
    {status==="loading"&&<p role="status">Preparing world renderer…</p>}
    {status==="failed"&&<><p role="alert">WebGL world renderer unavailable. Technical fallback uses this view’s saved positions; use the inspector's tile placement controls in Build mode.</p>{fallback}</>}
    <div className={styles.worldFrame} hidden={status==="failed"}>
      <div ref={host} className={styles.worldCanvas} tabIndex={0} role="region" aria-label="World canvas; use arrow keys to pan, plus or minus to zoom, Enter to enter a composite" />
      <div className={styles.minimap}><canvas ref={mini} width={176} height={112} aria-label="World overview and current viewport. Click to center; use camera buttons or keyboard as alternative."/><span>Overview</span></div>
    </div>
    {scene.objects.length===0&&<p role="status">No visible placed components. Clear filters, expand groups, or place components in Build mode.</p>}
    {overlap&&<p role="status">Buildings share a tile. This is a visual overlap, not a model error.</p>}
    <p className={styles.worldHint}>{scene.objects.length} placed · {view.name} · tile coordinates</p>
  </section>;
}
