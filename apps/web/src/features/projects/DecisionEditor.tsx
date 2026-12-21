import {decisionStatuses,engineeringBlockers,sameTraceRef,traceRefLabel} from "@systemarch/domain";
import type {ArtifactInput,ArchitectureDocument,TraceRef} from "@systemarch/domain";
import {useState} from "react";
import {ReferencePicker} from "./EngineeringWorkspace.js";
import styles from "./projects.module.css";
type Decision=Extract<ArtifactInput,{kind:"decision"}>;
export function DecisionEditor({draft,change,disabled,document}:{draft:Decision;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument}){
 const b=draft.body,update=(delta:Partial<Decision["body"]>)=>change({...draft,body:{...b,...delta}}),[target,setTarget]=useState<TraceRef>();
 return <fieldset className={styles.engineeringFields} disabled={disabled}><h3>Architecture decision record</h3>
 <label>Decision status<select value={b.decisionStatus} onChange={e=>update({decisionStatus:e.target.value as typeof b.decisionStatus})}>{decisionStatuses.map(k=><option key={k}>{k}</option>)}</select></label>
 <label>Supersedes<select value={b.supersedes?.id??""} onChange={e=>update({supersedes:e.target.value?{kind:"artifact",id:e.target.value}:undefined})}><option value="">None</option>{Object.values(document.semantic.artifacts??{}).flatMap(a=>a.kind==="decision"&&a.id!==draft.id?[<option key={a.id} value={a.id}>{a.title} · {a.body.decisionStatus}</option>]:[])}</select></label>
 <label>Context<textarea rows={4} value={b.context} onChange={e=>update({context:e.target.value})}/></label>
 <h3>Considered options</h3>{b.options.map(o=><fieldset key={o.id} className={styles.engineeringPicker}><label>Option<input value={o.name} onChange={e=>update({options:b.options.map(x=>x.id===o.id?{...x,name:e.target.value}:x)})}/></label><label>Trade-offs<textarea value={o.description} onChange={e=>update({options:b.options.map(x=>x.id===o.id?{...x,description:e.target.value}:x)})}/></label><button type="button" disabled={!!engineeringBlockers(document,[{kind:"decision-option",id:o.id}]).length} onClick={()=>update({options:b.options.filter(x=>x.id!==o.id)})}>Remove option</button></fieldset>)}
 <button type="button" onClick={()=>update({options:[...b.options,{id:crypto.randomUUID(),name:"Option",description:""}]})}>+ Option</button>
 {(["decision","reason","consequences"] as const).map(k=><label key={k}>{k}<textarea rows={4} value={b[k]} onChange={e=>update({[k]:e.target.value})}/></label>)}
 <h3>Affected entities and artifacts</h3>{b.affected.map(r=><div key={r.kind+r.id} className={styles.traceRow}><span>{traceRefLabel(document,r)}</span><button type="button" onClick={()=>update({affected:b.affected.filter(x=>!sameTraceRef(x,r))})}>Remove</button></div>)}
 <ReferencePicker document={document} value={target} change={setTarget} label="Affected object" exclude={{kind:"artifact",id:draft.id}}/><button type="button" disabled={!target||b.affected.some(r=>target&&sameTraceRef(r,target))} onClick={()=>{if(target){update({affected:[...b.affected,target]});setTarget(undefined);}}}>+ Affected reference</button>
 <small>To supersede a decision, create a new ADR referencing it and mark the original superseded. Earlier content remains in branch history.</small></fieldset>;
}
