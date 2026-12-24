import {comparisonKinds,quantityUnits,verificationMetrics,verificationMetricFields,verificationReadiness,engineeringTraceMatrix,traceRefLabel,parentArtifact,sameTraceRef} from "@systemarch/domain";
import type {ArtifactInput,ArchitectureDocument,TraceRef} from "@systemarch/domain";
import {useMemo,useState} from "react";
import {ReferencePicker} from "./EngineeringWorkspace.js";
import styles from "./projects.module.css";
type Verification=Extract<ArtifactInput,{kind:"verification"}>;
export function VerificationEditor({draft,change,disabled,document}:{draft:Verification;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument}){
 const b=draft.body,update=(delta:Partial<Verification["body"]>)=>change({...draft,body:{...b,...delta}});
 const [requirement,setRequirement]=useState<TraceRef>();
 const meta=b.metric?verificationMetricFields[b.metric]:undefined,issues=verificationReadiness(draft,document);
 return <fieldset className={styles.engineeringFields} disabled={disabled}><h3>How to check</h3><div className={styles.engineeringTwo}><label>Evaluation kind<select value={b.mode} onChange={e=>update({mode:e.target.value as typeof b.mode,metric:undefined,target:undefined,threshold:undefined,scenarioId:undefined,readiness:"draft"})}><option>static</option><option>dynamic</option></select></label><label>Definition status<select value={b.readiness} onChange={e=>update({readiness:e.target.value as typeof b.readiness})}><option>draft</option><option disabled={!!issues.length}>ready</option></select></label></div>
 <label>Metric<select value={b.metric??""} onChange={e=>update({metric:(e.target.value||undefined) as typeof b.metric,target:undefined,threshold:undefined,readiness:"draft"})}><option value="">Select metric</option>{verificationMetrics.filter(m=>verificationMetricFields[m].mode===b.mode).map(m=><option key={m}>{m}</option>)}</select></label>
 <ReferencePicker key={b.metric??"metric-none"} document={document} label="Metric target" allowedKinds={meta?.targets} value={b.target} change={target=>update({target,readiness:"draft"})} disabled={!meta} exclude={{kind:"artifact",id:draft.id}}/>
 <div className={styles.engineeringTwo}><label>Comparison<select value={b.comparison??""} onChange={e=>update({comparison:(e.target.value||undefined) as typeof b.comparison,readiness:"draft"})}><option value="">Select</option>{comparisonKinds.map(k=><option key={k}>{k}</option>)}</select></label><label>Threshold<input type="number" step="any" min={0} value={b.threshold?.value??""} disabled={!meta} onChange={e=>update({threshold:e.target.value===""?undefined:{value:Number(e.target.value),unit:b.threshold?.unit??meta!.units[0] as typeof quantityUnits[number]},readiness:"draft"})}/></label></div>
 {b.threshold&&<label>Unit<select value={b.threshold.unit} onChange={e=>update({threshold:{...b.threshold!,unit:e.target.value as typeof quantityUnits[number]},readiness:"draft"})}>{quantityUnits.filter(u=>meta?.units.includes(u)).map(u=><option key={u}>{u}</option>)}</select></label>}
 {b.mode==="dynamic"&&<label>Measured by<select value={b.scenarioId??""} onChange={e=>update({scenarioId:e.target.value||undefined})}><option value="">Any load scenario</option>{Object.values(document.semantic.scenarios??{}).filter(s=>s.kind==="load").map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
 <h3>What it checks</h3>{b.requirements.map(r=><div className={styles.traceRow} key={r.kind+r.id}><span>{traceRefLabel(document,r)}</span><button type="button" onClick={()=>update({requirements:b.requirements.filter(x=>!sameTraceRef(r,x)),readiness:"draft"})}>Remove</button></div>)}
 <ReferencePicker document={document} label="Requirement or criterion" allowedKinds={["artifact","criterion"]} value={requirement} change={setRequirement}/>
 <button type="button" disabled={!requirement||parentArtifact(document,requirement)?.kind!=="requirement"||b.requirements.some(r=>requirement&&sameTraceRef(r,requirement))} onClick={()=>{if(requirement){update({requirements:[...b.requirements,requirement],readiness:"draft"});setRequirement(undefined);}}}>+ Link requirement</button>
 <label>Expected evidence<textarea rows={4} value={b.expectedEvidence} onChange={e=>update({expectedEvidence:e.target.value,readiness:"draft"})}/></label>
 {!!issues.length&&<ul>{issues.map(i=><li key={i}>{i}</li>)}</ul>}
 <section className={styles.engineeringSection}><strong>Results</strong><p>Ready means the definition is complete, not that it passes. A static check reads the model. A dynamic check is evaluated when its load scenario runs. See Simulate › Checks.</p></section></fieldset>;
}
export function TraceMatrix({document,navigate}:{document:ArchitectureDocument;navigate:(ref:TraceRef)=>void}){
 const [query,setQuery]=useState(""),[source,setSource]=useState(""),[page,setPage]=useState(0);
 const rows=useMemo(()=>engineeringTraceMatrix(document).map(row=>({...row,fromLabel:traceRefLabel(document,row.from),toLabel:traceRefLabel(document,row.to)})),[document]);
 const matched=rows.filter(r=>(!source||r.source===source)&&[r.fromLabel,r.toLabel,r.kind,r.note,r.from.id,r.to.id,r.from.kind,r.to.kind].join(" ").toLowerCase().includes(query.toLowerCase()));
 const max=Math.max(0,Math.ceil(matched.length/100)-1),index=Math.min(page,max);
 return <section className={styles.engineeringDetail}><h2>Everything that is linked</h2><p>{matched.length} of {rows.length} links</p>
 <div className={styles.engineeringTwo}><label>Search<input value={query} onChange={e=>{setPage(0);setQuery(e.target.value);}} placeholder="Object, kind or ID"/></label><label>Source<select value={source} onChange={e=>{setPage(0);setSource(e.target.value);}}><option value="">All</option><option value="trace">Authored trace links</option><option value="reference">Model references</option></select></label></div>
 <table className={styles.engineeringTable}><thead><tr><th>From</th><th>Relation</th><th>To</th><th>Source</th></tr></thead><tbody>{matched.slice(index*100,(index+1)*100).map(r=><tr key={r.id}><td><button type="button" onClick={()=>navigate(r.from)}>{r.fromLabel}</button><small>{r.from.kind} · {r.from.id.slice(0,8)}</small></td><td>{r.kind}{r.note&&<small>{r.note}</small>}</td><td><button type="button" onClick={()=>navigate(r.to)}>{r.toLabel}</button><small>{r.to.kind} · {r.to.id.slice(0,8)}</small></td><td>{r.source}</td></tr>)}</tbody></table>
 {!matched.length&&<p>No links match. Open an item and choose Links to add one.</p>}
 <div className={styles.editorActions}><button type="button" disabled={index===0} onClick={()=>setPage(index-1)}>Previous</button><span>Page {index+1} / {max+1}</span><button type="button" disabled={index>=max} onClick={()=>setPage(index+1)}>Next</button></div></section>;
}
