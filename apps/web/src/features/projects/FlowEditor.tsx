import {flowStepKinds,flowEdgeKinds,flowReadiness,engineeringBlockers,traceRefLabel} from "@systemarch/domain";
import type {Artifact,ArtifactInput,ArchitectureDocument,TraceRef} from "@systemarch/domain";
import {ReferencePicker} from "./EngineeringWorkspace.js";
import {EngineeringGraph} from "./EngineeringGraph.js";
import type {useBranchCommands} from "./useBranchCommands.js";
import styles from "./projects.module.css";
type Flow=Extract<ArtifactInput,{kind:"flow"}>;
const uid=()=>crypto.randomUUID();
export function FlowEditor({draft,change,disabled,document}:{draft:Flow;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument}){
 const b=draft.body,update=(delta:Partial<Flow["body"]>)=>change({...draft,body:{...b,...delta}});
 const issues=flowReadiness(draft);
 return <fieldset className={styles.engineeringFields} disabled={disabled}>
 <h3>Flow steps · authored order</h3><p role="status">{issues.length?"Descriptive — missing simulation inputs":"Explicit control inputs present — ready for simulation review (not executed)"}</p>{!!issues.length&&<details><summary>{issues.length} readiness issues</summary><ul>{issues.map(i=><li key={i}>{i}</li>)}</ul></details>}
 {b.steps.map((s,i)=>{const edit=(d:Partial<typeof s>)=>update({steps:b.steps.map(x=>x.id===s.id?{...x,...d}:x)});const move=(n:number)=>{const a=[...b.steps];[a[i],a[n]]=[a[n]!,a[i]!];update({steps:a});};const blockers=engineeringBlockers(document,[{kind:"flow-step",id:s.id}]);return <details key={s.id} open className={styles.engineeringSection}><summary>{i+1}. {s.name} · {s.kind}</summary>
 <div className={styles.engineeringTwo}><label>Name<input value={s.name} onChange={x=>edit({name:x.target.value})}/></label><label>Kind<select value={s.kind} onChange={x=>edit({kind:x.target.value as typeof s.kind,joinId:undefined})}>{flowStepKinds.map(k=><option key={k}>{k}</option>)}</select></label></div>
 <label>Description<textarea value={s.description} onChange={x=>edit({description:x.target.value})}/></label>
 <ReferencePicker document={document} value={s.target} change={target=>edit({target})} label="Step target" allowedKinds={["component","interface","relationship","operation"]}/>
 {s.kind==="fork"&&<label>Matching join<select value={s.joinId??""} onChange={x=>edit({joinId:x.target.value||undefined})}><option value="">Not selected</option>{b.steps.filter(j=>j.kind==="join").map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>}
 {["wait","timeout","action","send","receive"].includes(s.kind)&&<div className={styles.engineeringTwo}><label>Duration<input type="number" min={0} step="any" value={s.duration?.value??""} onChange={x=>edit({duration:x.target.value?{value:Number(x.target.value),unit:s.duration?.unit??"ms"}:undefined})}/></label><label>Unit<select value={s.duration?.unit??"ms"} disabled={!s.duration} onChange={x=>edit({duration:{value:s.duration!.value,unit:x.target.value as "ms"|"s"}})}><option>ms</option><option>s</option></select></label></div>}
 <div className={styles.editorActions}><button type="button" disabled={i===0} onClick={()=>move(i-1)}>Earlier</button><button type="button" disabled={i===b.steps.length-1} onClick={()=>move(i+1)}>Later</button><button type="button" disabled={!!blockers.length||b.edges.some(e=>e.fromId===s.id||e.toId===s.id)||b.steps.some(e=>e.joinId===s.id)} onClick={()=>update({steps:b.steps.filter(x=>x.id!==s.id)})}>Remove step</button></div>{blockers.map(x=><small key={x}>{x}</small>)}</details>;})}
 <button type="button" onClick={()=>update({steps:[...b.steps,{id:uid(),name:"Step",kind:b.steps.length?"action":"start",description:""}]})}>+ Step</button>
 <h3>Control edges</h3>
 {b.edges.map(e=>{const edit=(d:Partial<typeof e>)=>update({edges:b.edges.map(x=>x.id===e.id?{...x,...d}:x)});return <fieldset key={e.id} className={styles.engineeringPicker}><div className={styles.engineeringTwo}>{(["fromId","toId"] as const).map(k=><label key={k}>{k==="fromId"?"From":"To"}<select value={e[k]} onChange={x=>edit({[k]:x.target.value})}>{b.steps.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>)}</div>
 <label>Control kind<select value={e.kind} onChange={x=>edit({kind:x.target.value as typeof e.kind})}>{flowEdgeKinds.map(k=><option key={k}>{k}</option>)}</select></label><label>Label<input value={e.label} onChange={x=>edit({label:x.target.value})}/></label><label>Branch choice / condition<input value={e.choice} onChange={x=>edit({choice:x.target.value})}/></label>
 <div className={styles.engineeringTwo}><label>Probability (0–1)<input type="number" min={0} max={1} step="any" value={e.probability??""} onChange={x=>edit({probability:x.target.value?Number(x.target.value):undefined})}/></label><label>Loop maximum<input type="number" min={1} max={10000} step={1} value={e.loopMax??""} onChange={x=>edit({loopMax:x.target.value?Number(x.target.value):undefined})}/></label></div>
 <button type="button" disabled={!!engineeringBlockers(document,[{kind:"flow-edge",id:e.id}]).length} onClick={()=>update({edges:b.edges.filter(x=>x.id!==e.id)})}>Remove edge</button></fieldset>;})}
 <button type="button" disabled={!b.steps.length} onClick={()=>update({edges:[...b.edges,{id:uid(),fromId:b.steps[0]!.id,toId:(b.steps[1]??b.steps[0])!.id,kind:"next",label:"",choice:""}]})}>+ Control edge</button></fieldset>;
}
export function FlowProjection({artifact,commands,blocked,navigate}:{artifact:Extract<Artifact,{kind:"flow"}>;commands:ReturnType<typeof useBranchCommands>;blocked:boolean;navigate:(ref:TraceRef)=>void}){
 const {steps,edges}=artifact.body,doc=commands.working.state;
 return <><EngineeringGraph id={artifact.id} commands={commands} blocked={blocked} title="Flow graph" items={steps.map(s=>({id:s.id,label:s.kind.toUpperCase()+"\n"+s.name+(s.target?"\n"+traceRefLabel(doc,s.target):"")}))} links={edges.map(e=>({id:e.id,source:e.fromId,target:e.toId,label:[e.kind,e.choice,e.label,e.loopMax?"max "+e.loopMax:""].filter(Boolean).join(" · ")}))}/>
 <section className={styles.engineeringSection}><h3>Technical sequence</h3><p>Authored step order with explicit outgoing branches; layout never alters control order.</p><ol>{steps.map(s=><li key={s.id}><strong>{s.name} · {s.kind}</strong>{s.target&&<button type="button" onClick={()=>navigate(s.target!)}>{traceRefLabel(doc,s.target)}</button>}<ul>{edges.filter(e=>e.fromId===s.id).map(e=><li key={e.id}>→ {steps.find(t=>t.id===e.toId)?.name} · {e.kind} {e.choice} {e.probability!==undefined?"p="+e.probability:""} {e.loopMax?"max "+e.loopMax:""}</li>)}</ul></li>)}</ol></section></>;
}
