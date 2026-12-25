import {flowStepKinds,flowEdgeKinds,flowReadiness,engineeringBlockers,traceRefLabel} from "@systemarch/domain";
import type {Artifact,ArtifactInput,ArchitectureDocument,TraceRef} from "@systemarch/domain";
import {ReferencePicker} from "./EngineeringWorkspace.js";
import {EngineeringGraph} from "./EngineeringGraph.js";
import {engineeringGraph} from "@systemarch/interchange/render";
import type {useBranchCommands} from "./useBranchCommands.js";
import {UiIcon} from "../../components/UiIcon.js";
import styles from "./projects.module.css";
type Flow=Extract<ArtifactInput,{kind:"flow"}>;
const uid=()=>crypto.randomUUID();
export function FlowEditor({draft,change,disabled,document}:{draft:Flow;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument}){
 const b=draft.body,update=(delta:Partial<Flow["body"]>)=>change({...draft,body:{...b,...delta}});
 const issues=flowReadiness(draft);
 const add=(kind:"start"|"action"|"end")=>{
  const id=uid(),last=b.steps.at(-1),follows=last&&last.kind!=="end"&&!b.edges.some(e=>e.fromId===last.id);
  update({steps:[...b.steps,{id,name:kind==="action"?"Step "+(b.steps.length+1):kind==="start"?"Start":"End",kind,description:""}],
   edges:follows?[...b.edges,{id:uid(),fromId:last.id,toId:id,kind:"next",label:"",choice:""}]:b.edges});
 };
 return <fieldset className={styles.engineeringFields} disabled={disabled}>
 <h3>Steps</h3><p role="status">{!b.steps.length?"Add the steps of one request, from start to end.":issues.length?"This flow is not ready for a simulation yet.":"Ready. Use this flow in a scenario to simulate it."}</p>{!!b.steps.length&&!!issues.length&&<details><summary>What is missing ({issues.length})</summary><ul>{issues.map(i=><li key={i}>{i}</li>)}</ul></details>}
 {b.steps.map((s,i)=>{const edit=(d:Partial<typeof s>)=>update({steps:b.steps.map(x=>x.id===s.id?{...x,...d}:x)});const move=(n:number)=>{const a=[...b.steps];[a[i],a[n]]=[a[n]!,a[i]!];update({steps:a});};const blockers=engineeringBlockers(document,[{kind:"flow-step",id:s.id}]);return <details key={s.id} open={i===b.steps.length-1} className={styles.engineeringSection}><summary>{i+1}. <strong>{s.name}</strong> · {s.kind}{s.target&&" · "+traceRefLabel(document,s.target)}</summary>
 <div className={styles.engineeringTwo}><label>Name<input value={s.name} onChange={x=>edit({name:x.target.value})}/></label><label>Kind<select value={s.kind} onChange={x=>edit({kind:x.target.value as typeof s.kind,joinId:undefined})}>{flowStepKinds.map(k=><option key={k}>{k}</option>)}</select></label></div>
 <ReferencePicker document={document} value={s.target} change={target=>edit({target})} label="Happens in" allowedKinds={["component","interface","relationship","operation"]}/>
 {s.kind==="fork"&&<label>Matching join<select value={s.joinId??""} onChange={x=>edit({joinId:x.target.value||undefined})}><option value="">Not selected</option>{b.steps.filter(j=>j.kind==="join").map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>}
 {["wait","timeout","action","send","receive"].includes(s.kind)&&<div className={styles.engineeringTwo}><label>Duration<input type="number" min={0} step="any" value={s.duration?.value??""} onChange={x=>edit({duration:x.target.value?{value:Number(x.target.value),unit:s.duration?.unit??"ms"}:undefined})}/></label><label>Unit<select value={s.duration?.unit??"ms"} disabled={!s.duration} onChange={x=>edit({duration:{value:s.duration!.value,unit:x.target.value as "ms"|"s"}})}><option>ms</option><option>s</option></select></label></div>}
 <label>Description (optional)<textarea value={s.description} onChange={x=>edit({description:x.target.value})}/></label>
 <div className={styles.editorActions}><button type="button" disabled={i===0} onClick={()=>move(i-1)}>Earlier</button><button type="button" disabled={i===b.steps.length-1} onClick={()=>move(i+1)}>Later</button><button type="button" disabled={!!blockers.length||b.edges.some(e=>e.fromId===s.id||e.toId===s.id)||b.steps.some(e=>e.joinId===s.id)} onClick={()=>update({steps:b.steps.filter(x=>x.id!==s.id)})}>Remove step</button></div>{blockers.map(x=><small key={x}>{x}</small>)}</details>;})}
 <div className={styles.editorActions}>{b.steps.length?<><button type="button" onClick={()=>add("action")}><UiIcon name="plus" size={14}/> Add step</button><button type="button" onClick={()=>add("end")}><UiIcon name="plus" size={14}/> Add end</button></>:<button type="button" onClick={()=>add("start")}><UiIcon name="plus" size={14}/> Add the start</button>}</div>
 <details className={styles.engineeringSection}><summary>Paths between steps ({b.edges.length})</summary><p>A new step follows the one before it. Change the paths here to add branches, loops and failures.</p>
 {b.edges.map(e=>{const edit=(d:Partial<typeof e>)=>update({edges:b.edges.map(x=>x.id===e.id?{...x,...d}:x)});return <fieldset key={e.id} className={styles.engineeringPicker}><div className={styles.engineeringTwo}>{(["fromId","toId"] as const).map(k=><label key={k}>{k==="fromId"?"From":"To"}<select value={e[k]} onChange={x=>edit({[k]:x.target.value})}>{b.steps.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>)}</div>
 <label>Kind<select value={e.kind} onChange={x=>edit({kind:x.target.value as typeof e.kind})}>{flowEdgeKinds.map(k=><option key={k}>{k}</option>)}</select></label><label>Label<input value={e.label} onChange={x=>edit({label:x.target.value})}/></label><label>When (choice or condition)<input value={e.choice} onChange={x=>edit({choice:x.target.value})}/></label>
 <div className={styles.engineeringTwo}><label>Probability (0–1)<input type="number" min={0} max={1} step="any" value={e.probability??""} onChange={x=>edit({probability:x.target.value?Number(x.target.value):undefined})}/></label><label>Most repeats<input type="number" min={1} max={10000} step={1} value={e.loopMax??""} onChange={x=>edit({loopMax:x.target.value?Number(x.target.value):undefined})}/></label></div>
 <button type="button" disabled={!!engineeringBlockers(document,[{kind:"flow-edge",id:e.id}]).length} onClick={()=>update({edges:b.edges.filter(x=>x.id!==e.id)})}>Remove path</button></fieldset>;})}
 <button type="button" disabled={!b.steps.length} onClick={()=>update({edges:[...b.edges,{id:uid(),fromId:b.steps[0]!.id,toId:(b.steps[1]??b.steps[0])!.id,kind:"next",label:"",choice:""}]})}><UiIcon name="plus" size={14}/> Add path</button></details></fieldset>;
}
export function FlowProjection({artifact,commands,blocked,navigate}:{artifact:Extract<Artifact,{kind:"flow"}>;commands:ReturnType<typeof useBranchCommands>;blocked:boolean;navigate:(ref:TraceRef)=>void}){
 const {steps,edges}=artifact.body,doc=commands.working.state;
 return <><EngineeringGraph id={artifact.id} commands={commands} blocked={blocked} title="Flow diagram" {...engineeringGraph(doc,artifact)}/>
 <section className={styles.engineeringSection}><h3>Steps in order</h3><ol>{steps.map(s=><li key={s.id}><strong>{s.name} · {s.kind}</strong>{s.target&&<button type="button" onClick={()=>navigate(s.target!)}>{traceRefLabel(doc,s.target)}</button>}<ul>{edges.filter(e=>e.fromId===s.id).map(e=><li key={e.id}>→ {steps.find(t=>t.id===e.toId)?.name} · {e.kind} {e.choice} {e.probability!==undefined?"p="+e.probability:""} {e.loopMax?"max "+e.loopMax:""}</li>)}</ul></li>)}</ol></section></>;
}
