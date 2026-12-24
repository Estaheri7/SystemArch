import { UiIcon } from "../../../components/UiIcon.js";
import { nextWorldPosition } from "@systemarch/domain";
import type { ArchitectureDocument, Component, WorldView, WorldPosition, Group } from "@systemarch/domain";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Scene, WorldAdapter, Interaction } from "./adapter.js";
import type { Point } from "./geometry.js";
import type { CanvasOverlay } from "../canvas-overlay.js";
import type { WorldLink } from "./routes.js";
import { boundaryMarkers } from "@systemarch/interchange/render";
import { routeLegend } from "./route-legend.js";
import { useVisuals, visualKey } from "../../exchange/visuals.js";
import { localGet,localSet } from "../VisualManagement.js";
import styles from "../projects.module.css";
import type { ConnectionGesture, ConnectionPoint } from "../QuickConnect.js";

export function WorldCanvas({marks,toolbar,view,components,document,selectedId,select,selectArea,enter,fallback,build,editable,workingVersion,placement,place,move,cancel,links,selectedEdge,groups,multi,focusRequest,connection,beginConnection,pickConnectionTarget}:{
  marks?:CanvasOverlay["marks"];toolbar:ReactNode;view:WorldView;components:Component[];document:ArchitectureDocument;selectedId:string;select:(id:string,additive?:boolean)=>void;selectArea:(ids:string[],additive:boolean)=>void;enter:(id:string)=>void;fallback:ReactNode;
  build:boolean;editable:boolean;workingVersion:number;placement?:{name:string;category:string};place:(position:Point)=>void;move:(positions:ReadonlyMap<string,WorldPosition>)=>Promise<boolean>;
  connection?:ConnectionGesture;beginConnection:(id:string,point:ConnectionPoint)=>void;pickConnectionTarget:(id:string,point:ConnectionPoint)=>void;
  cancel:()=>void;links:WorldLink[];selectedEdge:string;groups:Group[];multi:string[];focusRequest:number;
}) {
  const host=useRef<HTMLDivElement>(null), mini=useRef<HTMLCanvasElement>(null), adapter=useRef<WorldAdapter>(null);
  const actions=useRef<Interaction>({select,selectArea,move,place,cancel,enter,beginConnection,pickConnectionTarget});actions.current={select,selectArea,move,place,cancel,enter,beginConnection,pickConnectionTarget};
  const [zoomPercent,setZoomPercent]=useState(100);
  const [status,setStatus]=useState<"loading"|"ready"|"failed">("loading");
  const [snap,setSnap]=useState(()=>localGet("systemarch.world.snap",true,(v):v is boolean=>typeof v==="boolean"));
  const visuals=useVisuals();
  const pins=new Map(document.semantic.definitions?.map(({definition})=>[`${definition.id}@${definition.version}`,definition]));
  const interiors=new Set(Object.values(document.semantic.scopes).flatMap(scope=>scope.ownerComponentId?[scope.ownerComponentId]:[]));
  const portCounts=new Map<string,{count:number;unmapped:number}>();
  for(const port of Object.values(document.semantic.interfaces??{})){
    const count=portCounts.get(port.ownerComponentId)??{count:0,unmapped:0};count.count++;if(!port.mapping)count.unmapped++;
    portCounts.set(port.ownerComponentId,count);
  }
  const boundary=useMemo(()=>boundaryMarkers(document,view,new Set(components.map(({id})=>id))),[document,view,components]);
  const scene:Scene={selectedId,multi,boundary,links,selectedEdge,build,editable,workingVersion,connection,
    groups:groups.map(g=>({id:g.id,name:g.name,collapsed:!!view.groupStateById?.[g.id]?.collapsed,positions:g.memberIds.flatMap(id=>view.layoutByEntityId[id]?[view.layoutByEntityId[id]!]:[])})),
    placement:build?placement:undefined,snap,objects:components.flatMap(c=>{
    const position=view.layoutByEntityId[c.id]; if(!position)return [];
    const interior=interiors.has(c.id);
    const definition=pins.get(`${c.definitionRef.definitionId}@${c.definitionRef.version}`);
    const counts=portCounts.get(c.id);
    return [{id:c.id,mark:marks&&(marks[c.id]??"dimmed"),name:c.name,interior,publicPorts:counts?.count??0,unmapped:counts?.unmapped??0,category:definition?.category??"Structure",visual:definition&&visuals.get(visualKey(definition.visualRef)),position}];
  })};
  const latest=useRef(scene);latest.current=scene;
  useEffect(()=>{
    let cancelled=false;let instance:WorldAdapter|undefined;
    void import("./adapter.js").then(async ({WorldAdapter})=>{
      if(cancelled||!host.current)return;
      instance=new WorldAdapter(host.current,mini.current,{select:(id,additive)=>actions.current.select(id,additive),selectArea:(ids,additive)=>actions.current.selectArea(ids,additive),move:positions=>actions.current.move(positions),
        place:p=>actions.current.place(p),enter:id=>actions.current.enter(id),cancel:()=>actions.current.cancel(),
        beginConnection:(id,p)=>actions.current.beginConnection(id,p),pickConnectionTarget:(id,p)=>actions.current.pickConnectionTarget(id,p)},()=>{if(!cancelled)setStatus("failed");},setZoomPercent);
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
  useEffect(()=>{if(placement&&editable)host.current?.focus({preventScroll:true});},[placement]);
  const fitIds=(multi.length?multi:[selectedId]).filter(id=>scene.objects.some(o=>o.id===id));
  const collisions=new Set<string>();
  let overlap=false;
  for(const object of scene.objects){const key=`${object.position.x},${object.position.y}`;if(collisions.has(key))overlap=true;collisions.add(key);}
  return <section className={styles.worldPanel} aria-label="Isometric world">
    <div className={styles.worldFrame} hidden={status==="failed"}>
      <div ref={host} className={styles.worldCanvas} data-connecting={connection?.phase==="pick"} tabIndex={0} role="region" aria-label="World canvas; use arrow keys to pan, plus or minus to zoom, Enter to enter a composite" />
      {status==="ready"&&<div className={styles.worldSceneTitle}><strong>{view.name}</strong><small>{scene.objects.length} visible · {build?"Build":"Explore"}</small></div>}
      {status==="loading"&&<div className={styles.worldSceneTitle} role="status">Preparing world renderer…</div>}
      {status==="ready"&&scene.objects.length===0&&!placement&&<div className={styles.worldBlank} role="status">
        <h3>No placed components</h3><p>{build?"Choose a component in the catalog and place it on the grid, or clear filters.":"Switch to Build to place components, or clear filters."}</p>
      </div>}
      <div className={styles.worldCamera} role="group" aria-label="World tools">{toolbar}
        <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.fit()} title="Fit world" aria-label="Fit world"><UiIcon name="fit" size={17}/></button>
        <button type="button" disabled={status!=="ready"||!fitIds.length} onClick={()=>adapter.current?.fit(fitIds)} title="Fit selection" aria-label="Fit selection"><UiIcon name="cursor" size={17}/></button>
        <button type="button" aria-label="Zoom out" disabled={status!=="ready"} onClick={()=>adapter.current?.zoom(.8)} title="Zoom out"><UiIcon name="minus" size={17}/></button>
        <span className={styles.zoomValue}>{zoomPercent}%</span><button type="button" aria-label="Zoom in" disabled={status!=="ready"} onClick={()=>adapter.current?.zoom(1.25)} title="Zoom in"><UiIcon name="plus" size={17}/></button>
      </div>
      {overlap&&<p className={styles.worldOverlap} role="status">Buildings share a tile. Visual overlap only.</p>}
      <div className={styles.minimap}><canvas ref={mini} width={176} height={112} aria-label="World overview and current viewport. Click to center; use camera buttons or keyboard as alternative."/><span>Overview</span></div>
    </div>
    {status==="failed"&&<div className={styles.worldFallback}><p role="alert">WebGL world renderer unavailable. Technical fallback uses this view’s saved positions; use tile placement controls in Build mode.</p>{fallback}</div>}
    {placement&&build&&<div className={styles.worldPlacement} role="group" aria-label="Place component"><span role="status">Placing {placement.name} · Click a tile</span>
      <button type="button" disabled={!editable} onClick={()=>place(nextWorldPosition(view.layoutByEntityId))}>Place at next tile</button>
      <button type="button" disabled={!editable} onClick={cancel}>Cancel</button></div>}
    <div className={styles.worldBottom}>
      <ul className={styles.edgeLegend} aria-label="World route legend">{routeLegend.map(entry=><li key={entry.label}>
        <span style={{color:`#${entry.color.toString(16).padStart(6,"0")}`}} aria-hidden="true">{entry.pattern==="solid"?"━━▶":entry.pattern==="dot"?"···▶":"─ ─▶"}</span>{entry.label}</li>)}</ul>
      <label className={styles.checkbox}><input type="checkbox" checked={snap} disabled={!editable} onChange={e=>{setSnap(e.target.checked);localSet("systemarch.world.snap",e.target.checked);}}/>Snap to tiles</label>
    </div>
    <details className={styles.canvasHelp}><summary title="World keyboard shortcuts"><UiIcon name="help" size={16}/> Controls</summary><div>Wheel: zoom · Space + drag: pan · Drag the background: select an area · {connection?"Click another component to connect":build?"Drag: move, with the rest of the selection · Right-click: connect":"Click: inspect"} · Shift-click: select multiple · Double-click: enter interior · Delete: delete the selection · Esc: cancel</div></details>
    {overlap&&status==="failed"&&<p className={styles.sceneNotice} role="status">Buildings share a tile. This is a visual overlap, not a model error.</p>}
  </section>;
}
