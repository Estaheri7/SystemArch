import { comparisonKinds, quantityUnits, requirementCoverage, engineeringBlockers, traceRefLabel, sameTraceRef } from "@systemarch/domain";
import type { ArchitectureDocument,ArtifactInput,TraceRef } from "@systemarch/domain";
import { coverageLabels } from "../simulation/coverage.js";
import type { useCoverage } from "../simulation/coverage.js";
import styles from "./projects.module.css";
type Requirement=Extract<ArtifactInput,{kind:"requirement"}>;
export function RequirementEditor({draft,change,disabled,document}:{draft:Requirement;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument}){
  const b=draft.body,update=(delta:Partial<Requirement["body"]>)=>change({...draft,body:{...b,...delta}});
  const edit=(id:string,delta:Partial<Requirement["body"]["criteria"][number]>)=>update({criteria:b.criteria.map(c=>c.id===id?{...c,...delta}:c)});
  return <div className={styles.engineeringSection}>
    <h3>Requirement</h3><details className={styles.editorDisclosure}><summary>Classification and rationale</summary>
      <label>Category<select value={b.category} onChange={e=>update({category:e.target.value as typeof b.category,customCategory:e.target.value==="custom"?b.customCategory??"":undefined})}><option>functional</option><option>nonfunctional</option><option>custom</option></select></label>

    {b.category==="custom"&&<label>Custom category<input value={b.customCategory??""} onChange={e=>update({customCategory:e.target.value})}/></label>}
    <label>Rationale<textarea value={b.rationale} onChange={e=>update({rationale:e.target.value})}/></label>
    <label>Source<textarea value={b.source} onChange={e=>update({source:e.target.value})}/></label></details>
    <h3>Acceptance criteria</h3>
    {b.criteria.map((c,index)=>{
      const blockers=engineeringBlockers(document,[{kind:"criterion",id:c.id}]);
      return <fieldset key={c.id} className={styles.engineeringPicker}><legend>Criterion {index+1}</legend>
        <label>Criterion statement<textarea value={c.statement} onChange={e=>edit(c.id,{statement:e.target.value})}/></label>
        <label>Metric (optional)<input value={c.metric} placeholder="e.g. p95 response latency" onChange={e=>edit(c.id,{metric:e.target.value})}/></label>
        <div className={styles.engineeringTwo}><label>Comparison<select value={c.comparison??""} onChange={e=>edit(c.id,{comparison:(e.target.value||undefined) as typeof c.comparison,...(!e.target.value&&{threshold:undefined})})}><option value="">Not quantitative</option>{comparisonKinds.map(k=><option key={k}>{k}</option>)}</select></label>
          <label>Threshold<input type="number" step="any" min={0} value={c.threshold?.value??""} disabled={!c.comparison} onChange={e=>edit(c.id,{threshold:e.target.value===""?undefined:{value:Number(e.target.value),unit:c.threshold?.unit??"ms"}})}/></label></div>
        {c.threshold&&<label>Unit<select value={c.threshold.unit} onChange={e=>edit(c.id,{threshold:{...c.threshold!,unit:e.target.value as typeof c.threshold.unit}})}>{quantityUnits.map(u=><option key={u}>{u}</option>)}</select></label>}
        {(!c.statement.trim()||!!c.metric.trim()&&(!c.threshold||!c.comparison)||!!c.threshold&&!c.metric.trim())&&<small>Incomplete criterion: supply a statement and any declared metric threshold.</small>}
        {blockers.map((ref,i)=><small key={i}>{ref}</small>)}
        <button type="button" disabled={disabled||!!blockers.length} onClick={()=>update({criteria:b.criteria.filter(x=>x.id!==c.id)})}>Remove criterion</button>
      </fieldset>;
    })}
    <button type="button" disabled={disabled||b.criteria.length>=100} onClick={()=>update({criteria:[...b.criteria,{id:crypto.randomUUID(),statement:"",metric:""}]})}>+ Acceptance criterion</button>
    <p>Use implements, satisfies or verifies trace links to mark design coverage. Coverage does not establish verification.</p>
  </div>;
}
export function RequirementCoverage({document,coverage:{states,problem},navigate}:{document:ArchitectureDocument;coverage:ReturnType<typeof useCoverage>;navigate:(ref:TraceRef)=>void}){
  const requirements=Object.values(document.semantic.artifacts??{}).filter(a=>a.kind==="requirement");
  return <div className={styles.engineeringDetail}><h2>Requirement coverage</h2><p>Covered means that the design links to the requirement. Verified means that passing checks for the current model reach the requirement or every criterion. A result from an older model is out of date.</p>{problem&&<p role="alert">Saved runs could not be read, so results from runs are missing. {problem}</p>}
    {!requirements.length?<p>Create a requirement to see coverage.</p>:<table className={styles.engineeringTable}><thead><tr><th>Requirement</th><th>Priority</th><th>Coverage</th><th>Criteria</th><th>Linked design / evidence</th></tr></thead><tbody>
      {requirements.map(a=>{const coverage=requirementCoverage(document,a);return <tr key={a.id}><td><button type="button" onClick={()=>navigate({kind:"artifact",id:a.id})}>{a.title}</button></td><td>{a.body.priority}</td><td data-status={states?.get(a.id)}>{states?coverageLabels[states.get(a.id)??"missing"]:"Loading…"}</td><td>{coverage.total-coverage.incomplete}/{coverage.total} complete</td><td>{Object.values(document.semantic.artifacts??{}).flatMap(v=>v.kind==="verification"&&v.body.requirements.some(r=>r.kind==="artifact"&&r.id===a.id||r.kind==="criterion"&&a.body.criteria.some(c=>c.id===r.id))?[<button key={v.id} type="button" onClick={()=>navigate({kind:"artifact",id:v.id})}>{v.title}</button>]:[])}{coverage.links.map(l=>{const refs=[{kind:"artifact" as const,id:a.id},...a.body.criteria.map(c=>({kind:"criterion" as const,id:c.id}))];const other=refs.some(r=>sameTraceRef(r,l.from))?l.to:l.from;return <button key={l.id} type="button" onClick={()=>navigate(other)}>{traceRefLabel(document,other)}</button>;})}</td></tr>;})}
    </tbody></table>}
  </div>;
}
