import { nextWorldPosition } from "@systemarch/domain";
import type { ArchitectureDocument, Component, WorldView, WorldPosition } from "@systemarch/domain";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Scene, WorldAdapter, Interaction } from "./adapter.js";
import type { Point } from "./geometry.js";
import type { WorldLink } from "./routes.js";
import { routeLegend } from "./routes.js";
import styles from "../projects.module.css";

export function WorldCanvas({view,components,document,selectedId,select,enter,fallback,build,placement,place,move,cancel,links,selectedEdge}:{
  view:WorldView;components:Component[];document:ArchitectureDocument;selectedId:string;select:(id:string)=>void;enter:(id:string)=>void;fallback:ReactNode;
  build:boolean;placement?:{name:string;category:string};place:(position:Point)=>void;move:(id:string,position:WorldPosition)=>void;
  cancel:()=>void;links:WorldLink[];selectedEdge:string;
}) {
  const host=useRef<HTMLDivElement>(null), adapter=useRef<WorldAdapter>(null);
  const actions=useRef<Interaction>({select,move,place,cancel,enter});actions.current={select,move,place,cancel,enter};
  const [status,setStatus]=useState<"loading"|"ready"|"failed">("loading");
  const [snap,setSnap]=useState(true);
  const pins=new Map(document.semantic.definitions?.map(({definition})=>[`${definition.id}@${definition.version}`,definition]));
  const scene:Scene={selectedId,links,selectedEdge,build,placement:build?placement:undefined,snap,objects:components.flatMap(c=>{
    const position=view.layoutByEntityId[c.id]; if(!position)return [];
    const interior=Object.values(document.semantic.scopes).some(scope=>scope.ownerComponentId===c.id);
    const publicPorts=interior?Object.values(document.semantic.interfaces??{}).filter(port=>port.ownerComponentId===c.id):[];
    return [{id:c.id,name:c.name,interior,publicPorts:publicPorts.length,unmapped:publicPorts.filter(p=>!p.mapping).length,category:pins.get(`${c.definitionRef.definitionId}@${c.definitionRef.version}`)?.category??"Structure",position}];
  })};
  const latest=useRef(scene);latest.current=scene;
  useEffect(()=>{
    let cancelled=false;let instance:WorldAdapter|undefined;
    void import("./adapter.js").then(async ({WorldAdapter})=>{
      if(cancelled||!host.current)return;
      instance=new WorldAdapter(host.current,{select:id=>actions.current.select(id),move:(id,p)=>actions.current.move(id,p),
        place:p=>actions.current.place(p),enter:id=>actions.current.enter(id),cancel:()=>actions.current.cancel()},()=>{if(!cancelled)setStatus("failed");});
      adapter.current=instance;instance.update(latest.current);await instance.mount();
      if(!cancelled)setStatus(s=>s==="failed"?s:"ready");
    }).catch(()=>{if(!cancelled)setStatus("failed");});
    return ()=>{cancelled=true;instance?.destroy();adapter.current=null;};
  },[]);
  useEffect(()=>{adapter.current?.update(scene);});
  useEffect(()=>{if(placement&&build)host.current?.scrollIntoView({block:"center",behavior:"smooth"});},[placement,build]);
  const collisions=new Set<string>();
  let overlap=false;
  for(const object of scene.objects){const key=`${object.position.x},${object.position.y}`;if(collisions.has(key))overlap=true;collisions.add(key);}
  return <section aria-label="Isometric world">
    <div className={styles.editorActions} role="group" aria-label="World camera">
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.fit()}>Fit world</button>
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.zoom(1.25)}>Zoom in</button>
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.zoom(.8)}>Zoom out</button>
      <label className={styles.checkbox}><input type="checkbox" checked={snap} disabled={!build} onChange={e=>setSnap(e.target.checked)}/>Snap to tiles</label>
    </div>
    {placement&&build&&<div className={styles.editorActions}><p role="status">Placing {placement.name}. Click a tile or use the next available position.</p>
      <button type="button" onClick={()=>place(nextWorldPosition(view.layoutByEntityId))}>Place at next tile</button>
      <button type="button" onClick={cancel}>Cancel placement</button></div>}
    <ul className={styles.edgeLegend} aria-label="World route legend">{routeLegend.map(entry=><li key={entry.label}>
      <span style={{color:`#${entry.color.toString(16)}`}} aria-hidden="true">{entry.pattern==="solid"?"━━▶":entry.pattern==="dot"?"···▶":"─ ─▶"}</span>{entry.label}</li>)}</ul>
    <p className={styles.worldHint}>Wheel to zoom · Middle mouse or Space + drag to pan · {build?"Drag a building to move it":"Select buildings to inspect"} · Double-click a composite or press Enter to enter its interior · Escape cancels placement.</p>
    {status==="loading"&&<p role="status">Preparing world renderer…</p>}
    {status==="failed"&&<><p role="alert">WebGL world renderer unavailable. Technical fallback uses this view’s saved positions; use the inspector's tile placement controls in Build mode.</p>{fallback}</>}
    <div ref={host} hidden={status==="failed"} className={styles.worldCanvas} tabIndex={0} role="region" aria-label="World canvas; use arrow keys to pan and plus or minus to zoom" />
    {scene.objects.length===0&&<p role="status">No placed components. Choose a catalog definition in Build mode or reveal existing components.</p>}
    {overlap&&<p role="status">Buildings share a tile. This is a visual overlap, not a model error.</p>}
    <p className={styles.worldHint}>{scene.objects.length} placed · {view.name} · tile coordinates</p>
  </section>;
}
