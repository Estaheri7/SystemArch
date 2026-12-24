import type { Catalog } from "@systemarch/catalog";
import { previewUpgrade } from "@systemarch/domain";
import type { Component } from "@systemarch/domain";
import { useEffect,useState } from "react";
import { readCatalog,errorMessage } from "./api.js";
import { PropertyFields,readValues,valueText } from "./PropertyFields.js";
import { ReplacementEditor } from "./ReplacementEditor.js";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";
export function UpgradeEditor({component,commands,blocked}:{component:Component;commands:ReturnType<typeof useBranchCommands>;blocked:boolean}){
  const [open,setOpen]=useState(false),[catalog,setCatalog]=useState<Catalog>([]),[target,setTarget]=useState(""),[error,setError]=useState("");
  const [preview,setPreview]=useState<{version:number;key:string}>();
  const [texts,setTexts]=useState<Record<string,string>>({}),[confirm,setConfirm]=useState(false);
  useEffect(()=>{if(!open)return;const controller=new AbortController();void readCatalog(controller.signal).then(setCatalog).catch(e=>{if(!controller.signal.aborted)setError(errorMessage(e));});return()=>controller.abort();},[open]);
  const candidate=catalog.find(p=>p.definition.id+"@"+p.definition.version===target);
  const plan=candidate&&preview?.key===target&&preview.version===commands.working.workingVersion?previewUpgrade(commands.working.state,component.id,candidate):undefined;
  const source=commands.working.state.semantic.definitions?.find(p=>p.definition.id===component.definitionRef.definitionId&&p.definition.version===component.definitionRef.version)?.definition;
  const composite=!!(source?.composite||candidate?.definition.composite||source?.kind==="composite"||Object.values(commands.working.state.semantic.scopes).some(s=>s.ownerComponentId===component.id)||candidate?.definition.kind==="composite");
  const current=component.definitionRef.definitionId+"@"+component.definitionRef.version;
  return <section className={styles.managementPanel}><h3>Definition version</h3><small>{current}</small>
    <button type="button" onClick={()=>setOpen(!open)}>{open?"Close":"Compare / upgrade"}</button>
    {open&&<><label>Target version<select value={target} onChange={e=>{setTarget(e.target.value);setPreview(undefined);setConfirm(false);}}><option value="">Select a definition</option>{catalog.filter(p=>p.definition.id+"@"+p.definition.version!==current).map(p=><option key={p.definition.id+"@"+p.definition.version} value={p.definition.id+"@"+p.definition.version}>{p.definition.name} · {p.definition.version}</option>)}</select></label>
    <button type="button" disabled={!candidate} onClick={()=>{if(!candidate)return;const p=previewUpgrade(commands.working.state,component.id,candidate);if(p){setPreview({version:commands.working.workingVersion,key:target});setTexts(Object.fromEntries(Object.entries(p.values).map(([key,value])=>[key,valueText(value)])));setConfirm(false);}}}>Preview upgrade</button>
    {preview&&candidate?.definition.composite?<ReplacementEditor key={target} component={component} pin={candidate} catalog={catalog} commands={commands} blocked={blocked} done={()=>{setOpen(false);setPreview(undefined);}}/>:plan&&candidate&&<form className={styles.scopeForm} onSubmit={async e=>{e.preventDefault();setError("");const read=readValues(candidate.definition.properties,key=>texts[key]??"");if(read.problem!==undefined){setError(read.problem);return;}
     
      if(await commands.dispatch({kind:"component.upgrade",payload:{id:component.id,target:{definitionId:candidate.definition.id,version:candidate.definition.version},previewVersion:preview!.version,values:read.values,removeRelationshipIds:plan.removedEdges.map(e=>e.id),confirm:true}})){setOpen(false);setPreview(undefined);}
    }}>
      {composite&&<p role="status">This component has an interior, so it can only change to a definition that brings its own interior.</p>}
      <p>Removed or incompatible values: {Object.entries(plan.removed).map(([key,value])=>`${key}: ${valueText(value)}`).join("; ")||"None"}</p><p>Required inputs: {plan.missing.join(", ")||"None"}</p>
      <p>Removed ports: {plan.removedPorts.map(p=>p.name).join(", ")||"None"}</p><p>New ports: {plan.added.map(p=>p.label).join(", ")||"None"}</p>
      <p>Relationships to remove: {plan.removedEdges.map(e=>(e.label||e.kind)+" ("+e.id+")").join(", ")||"None"}</p>
      {!!plan.engineeringReferences.length&&<><p>Repair engineering references before upgrading:</p><ul>{plan.engineeringReferences.map((ref,i)=><li key={i}>{ref}</li>)}</ul></>}
      {plan.mappings.length>0&&<p role="alert">Clear affected public mappings first.</p>}
      <h4>Target configuration</h4><PropertyFields properties={candidate.definition.properties} text={key=>texts[key]??""} change={(key,next)=>{setTexts(prev=>({...prev,[key]:next}));setConfirm(false);}} document={commands.working.state} disabled={blocked}/>
      <label className={styles.checkbox}><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>I approve the listed removals and target configuration.</label>
      <button disabled={blocked||!confirm||plan.mappings.length>0||!!plan.engineeringReferences.length||composite}>Apply to this instance</button>
      </form>}
      {preview&&!plan&&!candidate?.definition.composite&&<p>Preview expired. Compare again.</p>}{error&&<p role="alert">{error}</p>}</>}
  </section>;
}
