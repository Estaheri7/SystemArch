import { relationshipKinds, relationshipNotices } from "@systemarch/domain";
import type { ArchitectureDocument, Endpoint, Relationship } from "@systemarch/domain";
import { useLayoutEffect, useRef } from "react";
import styles from "./projects.module.css";

export type ConnectionDirection = "out" | "in";
export type ConnectionPoint = { x: number; y: number };
export type ConnectionDraft = {
  viewId: string; originId: string; phase: "source" | "pick" | "target";
  direction: ConnectionDirection; kind: string; originPort: string;
  targetId?: string; targetPort: string; anchor?: ConnectionPoint;
};
export type ConnectionGesture = Pick<ConnectionDraft, "originId" | "phase" | "direction" | "targetId">;

export const oppositeDirection = (direction: ConnectionDirection): ConnectionDirection => direction === "out" ? "in" : "out";
function portsFor(document: ArchitectureDocument, id: string, direction: ConnectionDirection) {
  return Object.values(document.semantic.interfaces ?? {}).filter(port =>
    port.ownerComponentId === id && (port.direction === direction || port.direction === "bidirectional"))
    .sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
export function defaultConnectionPort(document: ArchitectureDocument, id: string, direction: ConnectionDirection) {
  const ports = portsFor(document, id, direction);
  return ports.length === 1 ? ports[0]!.id : "";
}
export function connectionRelationship(document: ArchitectureDocument, draft: ConnectionDraft): Omit<Relationship,"id"> | undefined {
  const origin = document.semantic.components[draft.originId];
  const target = draft.targetId && document.semantic.components[draft.targetId];
  if (!origin || !target || origin.id === target.id || origin.scopeId !== target.scopeId) return;
  const validPort = (id: string, port: string, direction: ConnectionDirection) =>
    !port || portsFor(document,id,direction).some(entry => entry.id === port);
  if (!validPort(origin.id,draft.originPort,draft.direction) ||
      !validPort(target.id,draft.targetPort,oppositeDirection(draft.direction))) return;
  const builtIn = relationshipKinds.find(kind => kind !== "custom" && kind === draft.kind);
  if (!builtIn && !document.semantic.relationshipKinds?.[draft.kind]) return;
  const first: Endpoint = {componentId:origin.id,...(draft.originPort && {interfaceId:draft.originPort})};
  const second: Endpoint = {componentId:target.id,...(draft.targetPort && {interfaceId:draft.targetPort})};
  return {source:draft.direction === "out" ? first : second, target:draft.direction === "out" ? second : first,
    kind:builtIn ?? "custom",label:"",...(!builtIn && {vocabularyId:draft.kind})};
}

function PortChoice({document,id,direction,value,change,disabled}:{
  document: ArchitectureDocument; id: string; direction: ConnectionDirection; value: string;
  change: (id:string)=>void; disabled:boolean;
}) {
  const ports=portsFor(document,id,direction);
  if(!ports.length)return null;
  return <label>{document.semantic.components[id]?.name}: {direction==="out"?"output":"input"}
    <select value={value} onChange={event=>change(event.target.value)} disabled={disabled}>
      <option value="">The component itself</option>
      {ports.map(port=><option key={port.id} value={port.id}>{port.name} · {port.direction}{port.protocol?" · "+port.protocol:""}</option>)}
    </select>
  </label>;
}

export function QuickConnect({document,draft,change,cancel,confirm,blocked,canPickTarget}:{
  document: ArchitectureDocument; draft:ConnectionDraft; change:(value:ConnectionDraft)=>void;
  cancel:()=>void; confirm:()=>void; blocked:boolean; canPickTarget:boolean;
}) {
  const box=useRef<HTMLDivElement>(null);
  const origin=document.semantic.components[draft.originId];
  const target=draft.targetId?document.semantic.components[draft.targetId]:undefined;
  const vocabulary=document.semantic.relationshipKinds??{};
  const kindName=vocabulary[draft.kind]?.name??draft.kind;
  const sourceValid=(!draft.originPort||portsFor(document,draft.originId,draft.direction).some(port=>port.id===draft.originPort))&&
    (relationshipKinds.some(kind=>kind!=="custom"&&kind===draft.kind)||!!vocabulary[draft.kind]);
  const relationship=connectionRelationship(document,draft);
  const notices=relationship?relationshipNotices(document,{id:"",...relationship}):[];
  // Keep the popup beside the clicked node, but inside the visible canvas.
  useLayoutEffect(()=>{
    const panel=box.current, parent=panel?.parentElement;
    if(!panel||!parent)return;
    const position=()=>{
      if(draft.phase==="pick"){panel.style.removeProperty("left");panel.style.removeProperty("top");return;}
      const rect=parent.getBoundingClientRect();
      const p=draft.anchor;
      const left=p?p.x-rect.left+12:(rect.width-panel.offsetWidth)/2;
      const top=p?p.y-rect.top+12:16;
      panel.style.left=Math.max(8,Math.min(left,rect.width-panel.offsetWidth-8))+"px";
      panel.style.top=Math.max(8,Math.min(top,rect.height-panel.offsetHeight-8))+"px";
    };
    position();
    const observer=new ResizeObserver(position);observer.observe(parent);observer.observe(panel);
    panel.focus({preventScroll:true});
    return ()=>observer.disconnect();
  },[draft.phase,draft.anchor]);
  if(!origin)return null;
  const turn=(direction:ConnectionDirection)=>{if(draft.direction!==direction)change({...draft,direction,originPort:defaultConnectionPort(document,origin.id,direction),
    targetPort:target?defaultConnectionPort(document,target.id,oppositeDirection(direction)):""});};
  const settings=<>
        <label>Connection type
          <select value={draft.kind} disabled={blocked} onChange={e=>change({...draft,kind:e.target.value})}>
            <optgroup label="Built-in">{relationshipKinds.filter(kind=>kind!=="custom").map(kind=><option key={kind}>{kind}</option>)}</optgroup>
            {Object.keys(vocabulary).length>0&&<optgroup label="Custom">{Object.values(vocabulary).map(kind=><option key={kind.id} value={kind.id}>{kind.name}</option>)}</optgroup>}
          </select>
        </label>
        <div className={styles.quickDirection} role="group" aria-label="Direction from selected component">
          <button type="button" aria-pressed={draft.direction==="out"} disabled={blocked} onClick={()=>turn("out")}>From {origin.name}</button>
          <button type="button" aria-pressed={draft.direction==="in"} disabled={blocked} onClick={()=>turn("in")}>To {origin.name}</button>
        </div>
        <PortChoice document={document} id={origin.id} direction={draft.direction} value={draft.originPort}
          change={originPort=>change({...draft,originPort})} disabled={blocked}/>
  </>;
  return <div ref={box} className={styles.quickConnect} data-phase={draft.phase} tabIndex={-1}
    role="dialog" aria-modal={false} aria-label="Connect components" onContextMenu={event=>event.preventDefault()}>
    {draft.phase==="pick"?<>
      <div role="status"><strong>{draft.direction==="out"?origin.name+" → …":"… → "+origin.name}</strong>
        <small>Click the component to connect to</small></div>
      <button type="button" onClick={cancel}>Cancel</button>
    </>:<form className={styles.quickConnectForm} onSubmit={event=>{
      event.preventDefault();if(blocked)return;
      if(draft.phase==="source"&&sourceValid&&canPickTarget)change({...draft,phase:"pick"});
      else if(relationship)confirm();
    }}>
      <div className={styles.quickConnectHeading}><strong>{draft.phase==="source"?"Connect "+origin.name:"New connection"}</strong>
        <button type="button" aria-label="Cancel connection" onClick={cancel}>×</button></div>
      {draft.phase==="source"?<>
        {settings}
        <button className={styles.primaryAction} type="submit" disabled={blocked||!sourceValid||!canPickTarget}>Choose other component</button>
        {!canPickTarget&&<small>Add or reveal another component in this scope first.</small>}
      </>:target&&<>
        <div className={styles.quickConnectSummary}><strong>{draft.direction==="out"?origin.name:target.name} → {draft.direction==="out"?target.name:origin.name}</strong><small>{kindName}</small></div>
        {settings}
        <PortChoice document={document} id={target.id} direction={oppositeDirection(draft.direction)} value={draft.targetPort}
          change={targetPort=>change({...draft,targetPort})} disabled={blocked}/>
        {!!notices.length&&<details className={styles.quickConnectNotices}><summary>{notices.length} {notices.length===1?"thing":"things"} to check</summary>
          <ul>{notices.map((notice,index)=><li key={index}>{notice}</li>)}</ul></details>}
        <div className={styles.quickDirection}>
          <button type="button" onClick={()=>change({...draft,phase:"pick",targetId:undefined,targetPort:""})}>Choose again</button>
          <button className={styles.primaryAction} type="submit" disabled={blocked||!relationship}>Connect</button>
        </div>
      </>}
    </form>}
  </div>;
}
