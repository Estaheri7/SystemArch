import { engineeringBlockers, traceRefLabel, sameTraceRef } from "@systemarch/domain";
import type { ArchitectureDocument,ArtifactInput,TraceRef } from "@systemarch/domain";
import {useState} from "react";
import {SchemaFieldsEditor} from "./ContractsEditor.js";
import {ReferencePicker} from "./EngineeringWorkspace.js";
import styles from "./projects.module.css";
type Event=Extract<ArtifactInput,{kind:"event-contract"}>;
type Channel=Event["body"]["channels"][number];
const participantKinds=["component","interface"] as const;
function Participants({document,value,change,label,disabled}:{document:ArchitectureDocument;value:Channel["publishers"];change:(next:Channel["publishers"])=>void;label:string;disabled:boolean}){
  const [ref,setRef]=useState<TraceRef>();
  return <div className={styles.engineeringSection}>
    <h4>{label}</h4>
    {!value.length&&<p>No {label.toLowerCase()} declared.</p>}
    {value.map(r=><div key={r.kind+r.id} className={styles.traceRow}><span>{traceRefLabel(document,r)}</span><button type="button" disabled={disabled} onClick={()=>change(value.filter(v=>!sameTraceRef(v,r)))}>Remove</button></div>)}
    <ReferencePicker document={document} value={ref} change={setRef} label="Add participant" allowedKinds={participantKinds} disabled={disabled}/>
    <button type="button" disabled={disabled||!ref||value.some(r=>sameTraceRef(r,ref))} onClick={()=>{if(ref?.kind==="component"||ref?.kind==="interface"){change([...value,ref]);setRef(undefined);}}}>Add {label.toLowerCase().replace(/s$/,"")}</button>
  </div>;
}
export function EventContractEditor({draft,change,disabled,document}:{draft:Event;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument}){
  const b=draft.body,update=(delta:Partial<Event["body"]>)=>change({...draft,body:{...b,...delta}});
  const message=(id:string,delta:Partial<Event["body"]["messages"][number]>)=>update({messages:b.messages.map(m=>m.id===id?{...m,...delta}:m)});
  const channel=(id:string,delta:Partial<Channel>)=>update({channels:b.channels.map(c=>c.id===id?{...c,...delta}:c)});
  return <div className={styles.engineeringSection}><h3>Event and channel contract</h3>
    <label>Version<input value={b.version} onChange={e=>update({version:e.target.value})}/></label>
    <h3>Messages</h3>
    {b.messages.map(m=>{const blockers=engineeringBlockers(document,[{kind:"message",id:m.id},...[...m.payload,...m.headers].map(f=>({kind:"schema-field" as const,id:f.id}))]);const used=b.channels.some(c=>c.messageIds.includes(m.id));return <details key={m.id} open className={styles.engineeringSection}><summary>{m.name}</summary>
      <label>Message name<input value={m.name} onChange={e=>message(m.id,{name:e.target.value})}/></label>
      <label>Description<textarea value={m.description} onChange={e=>message(m.id,{description:e.target.value})}/></label>
      <SchemaFieldsEditor label="Payload" fields={m.payload} change={payload=>message(m.id,{payload})} document={document} disabled={disabled}/>
      <SchemaFieldsEditor label="Headers" fields={m.headers} change={headers=>message(m.id,{headers})} document={document} disabled={disabled}/>
      {used&&<small>Remove this message from its channels first.</small>}{blockers.map((ref,i)=><small key={i}>{ref}</small>)}
      <button type="button" disabled={disabled||used||!!blockers.length} onClick={()=>update({messages:b.messages.filter(x=>x.id!==m.id)})}>Remove message</button>
    </details>;})}
    <button type="button" disabled={disabled||b.messages.length>=100} onClick={()=>update({messages:[...b.messages,{id:crypto.randomUUID(),name:"Message",description:"",payload:[],headers:[]}]})}>+ Message</button>
    <h3>Channels and topology</h3>
    {b.channels.map(c=>{const blockers=engineeringBlockers(document,[{kind:"channel",id:c.id}]);return <details key={c.id} open className={styles.engineeringSection}><summary>{c.name}</summary>
      <div className={styles.eventTopology}>
        <div><small>Publishers</small>{c.publishers.map(r=><strong key={r.id}>{traceRefLabel(document,r)}</strong>)}{!c.publishers.length&&<span>No publisher</span>}</div>
        <span aria-hidden="true">→</span><div><small>Channel</small><strong>{c.name}</strong>{c.messageIds.map(id=><span key={id}>{b.messages.find(m=>m.id===id)?.name}</span>)}</div>
        <span aria-hidden="true">→</span><div><small>Subscribers</small>{c.subscribers.map(r=><strong key={r.id}>{traceRefLabel(document,r)}</strong>)}{!c.subscribers.length&&<span>No subscriber</span>}</div>
      </div>
      <div className={styles.engineeringTwo}><label>Channel / topic<input value={c.name} onChange={e=>channel(c.id,{name:e.target.value})}/></label><label>Protocol<input value={c.protocol} onChange={e=>channel(c.id,{protocol:e.target.value})}/></label></div>
      <fieldset className={styles.engineeringPicker}><legend>Messages carried</legend>{b.messages.map(m=><label key={m.id} className={styles.checkbox}><input type="checkbox" checked={c.messageIds.includes(m.id)} onChange={e=>channel(c.id,{messageIds:e.target.checked?[...c.messageIds,m.id]:c.messageIds.filter(id=>id!==m.id)})}/>{m.name}</label>)}</fieldset>
      <Participants document={document} value={c.publishers} change={publishers=>channel(c.id,{publishers})} label="Publishers" disabled={disabled}/>
      <Participants document={document} value={c.subscribers} change={subscribers=>channel(c.id,{subscribers})} label="Subscribers" disabled={disabled}/>
      <label>Delivery declaration<select value={c.delivery??""} onChange={e=>channel(c.id,{delivery:(e.target.value||undefined) as Channel["delivery"]})}><option value="">Unknown / unspecified</option>{["at-most-once","at-least-once","exactly-once"].map(d=><option key={d}>{d}</option>)}</select></label>
      <small>Authored assumption, not measured or verified.</small>
      {(["ordering","retention","deduplication","correlation","deadLetter"] as const).map(k=><label key={k}>{k==="deadLetter"?"Dead-letter / failure":k}<textarea rows={2} value={c[k]} onChange={e=>channel(c.id,{[k]:e.target.value})}/></label>)}
      {blockers.map((ref,i)=><small key={i}>{ref}</small>)}
      <button type="button" disabled={disabled||!!blockers.length} onClick={()=>update({channels:b.channels.filter(x=>x.id!==c.id)})}>Remove channel</button>
    </details>;})}
    <button type="button" disabled={disabled||b.channels.length>=100} onClick={()=>update({channels:[...b.channels,{id:crypto.randomUUID(),name:"Channel",protocol:"",messageIds:[],publishers:[],subscribers:[],ordering:"",retention:"",deduplication:"",correlation:"",deadLetter:""}]})}>+ Channel</button>
  </div>;
}
