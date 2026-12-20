import type { ArchitectureDocument, Component, WorldView } from "@systemarch/domain";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Scene, WorldAdapter } from "./adapter.js";
import styles from "../projects.module.css";

export function WorldCanvas({view,components,document,selectedId,select,fallback}:{
  view:WorldView;components:Component[];document:ArchitectureDocument;selectedId:string;select:(id:string)=>void;fallback:ReactNode;
}) {
  const host=useRef<HTMLDivElement>(null), adapter=useRef<WorldAdapter>(null);
  const selectRef=useRef(select);selectRef.current=select;
  const [status,setStatus]=useState<"loading"|"ready"|"failed">("loading");
  const pins=new Map(document.semantic.definitions?.map(({definition})=>[`${definition.id}@${definition.version}`,definition]));
  const scene:Scene={selectedId,objects:components.flatMap(c=>{
    const position=view.layoutByEntityId[c.id]; if(!position)return [];
    return [{id:c.id,name:c.name,category:pins.get(`${c.definitionRef.definitionId}@${c.definitionRef.version}`)?.category??"Structure",position}];
  })};
  const latest=useRef(scene);latest.current=scene;
  useEffect(()=>{
    let cancelled=false;let instance:WorldAdapter|undefined;
    void import("./adapter.js").then(async ({WorldAdapter})=>{
      if(cancelled||!host.current)return;
      instance=new WorldAdapter(host.current,id=>selectRef.current(id),()=>{if(!cancelled)setStatus("failed");});
      adapter.current=instance;instance.update(latest.current);await instance.mount();
      if(!cancelled)setStatus(s=>s==="failed"?s:"ready");
    }).catch(()=>{if(!cancelled)setStatus("failed");});
    return ()=>{cancelled=true;instance?.destroy();adapter.current=null;};
  },[]);
  useEffect(()=>{adapter.current?.update(scene);});
  return <section aria-label="Isometric world">
    <div className={styles.editorActions} role="group" aria-label="World camera">
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.fit()}>Fit world</button>
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.zoom(1.25)}>Zoom in</button>
      <button type="button" disabled={status!=="ready"} onClick={()=>adapter.current?.zoom(.8)}>Zoom out</button>
    </div>
    <p className={styles.worldHint}>Wheel to zoom · Middle mouse or Space + drag to pan · Select buildings or use Navigator.</p>
    {status==="loading"&&<p role="status">Preparing world renderer…</p>}
    {status==="failed"&&<><p role="alert">WebGL world renderer unavailable. Technical fallback uses this view’s saved positions; use a structural view for independent editing.</p>{fallback}</>}
    <div ref={host} hidden={status==="failed"} className={styles.worldCanvas} tabIndex={0} role="region" aria-label="World canvas; use arrow keys to pan and plus or minus to zoom" />
    {scene.objects.length===0&&<p role="status">No placed components. Add components in Structure, then place them here.</p>}
    <p className={styles.worldHint}>{scene.objects.length} placed · {view.name} · tile coordinates</p>
  </section>;
}
