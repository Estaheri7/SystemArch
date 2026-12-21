import { contractProtocols,schemaFieldTypes,contractBindingIssue,contractNotices,engineeringBlockers,schemaFieldsIssue } from "@systemarch/domain";
import type { ArchitectureDocument,ArtifactInput,SchemaField } from "@systemarch/domain";
import { ReferencePicker } from "./EngineeringWorkspace.js";
import {useState} from "react";
import type {useBranchCommands} from "./useBranchCommands.js";
import styles from "./projects.module.css";
export function SchemaFieldsEditor({fields,change,disabled,document,label}:{fields:SchemaField[];change:(fields:SchemaField[])=>void;disabled:boolean;document:ArchitectureDocument;label:string}){
  const edit=(id:string,delta:Partial<SchemaField>)=>change(fields.map(f=>f.id===id?{...f,...delta}:f));
  const issue=schemaFieldsIssue(fields);
  return <details className={styles.engineeringSection} open><summary>{label} · {fields.length} fields</summary>
    {issue&&<p role="alert">{issue}</p>}
    {fields.map(f=>{const blockers=engineeringBlockers(document,[{kind:"schema-field",id:f.id}]);return <fieldset key={f.id} className={styles.engineeringPicker}>
      <div className={styles.engineeringTwo}><label>Name<input value={f.name} onChange={e=>edit(f.id,{name:e.target.value})}/></label>
        <label>Type<select value={f.type} onChange={e=>edit(f.id,{type:e.target.value as SchemaField["type"]})}>{schemaFieldTypes.map(t=><option key={t}>{t}</option>)}</select></label></div>
      <label>Parent<select value={f.parentId??""} onChange={e=>edit(f.id,{parentId:e.target.value||undefined})}><option value="">Root</option>{fields.filter(p=>p.id!==f.id&&["object","array"].includes(p.type)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className={styles.checkbox}><input type="checkbox" checked={f.required} onChange={e=>edit(f.id,{required:e.target.checked})}/>Required</label>
      <label>Description<input value={f.description} onChange={e=>edit(f.id,{description:e.target.value})}/></label>
      <label>External schema reference (descriptive)<input value={f.externalRef??""} onChange={e=>edit(f.id,{externalRef:e.target.value||undefined})}/></label>
      <ReferencePicker document={document} label="Logical data reference" value={f.dataRef} change={dataRef=>edit(f.id,{dataRef})} allowedKinds={["data-entity","data-attribute"]} disabled={disabled}/>
      {blockers.map((b,i)=><small key={i}>{b}</small>)}
      <button type="button" disabled={disabled||!!blockers.length||fields.some(p=>p.parentId===f.id)} onClick={()=>change(fields.filter(x=>x.id!==f.id))}>Remove field</button>
    </fieldset>;})}
    <button type="button" disabled={disabled||fields.length>=256} onClick={()=>change([...fields,{id:crypto.randomUUID(),name:"field"+(fields.length+1),type:"string",required:false,description:""}])}>+ Field</button>
  </details>;
}
type Contract=Extract<ArtifactInput,{kind:"contract"}>;
export function ContractEditor({draft,change,disabled,document}:{draft:Contract;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument}){
  const b=draft.body,update=(delta:Partial<Contract["body"]>)=>change({...draft,body:{...b,...delta}});
  const operation=(id:string,delta:Partial<Contract["body"]["operations"][number]>)=>update({operations:b.operations.map(op=>op.id===id?{...op,...delta}:op)});
  return <div className={styles.engineeringSection}>
    <h3>Interface contract</h3><div className={styles.engineeringTwo}>
      <label>Protocol family<select value={b.protocol} onChange={e=>update({protocol:e.target.value as typeof b.protocol})}>{contractProtocols.map(k=><option key={k}>{k}</option>)}</select></label>
      <label>Contract version<input value={b.version} onChange={e=>update({version:e.target.value})}/></label>
    </div><label>Auth declaration<textarea value={b.auth} onChange={e=>update({auth:e.target.value})}/></label>
    <div className={styles.engineeringTwo}><label>Timeout (optional)<input type="number" min={0} step="any" value={b.timeout?.value??""} onChange={e=>update({timeout:e.target.value?{value:Number(e.target.value),unit:b.timeout?.unit??"ms"}:undefined})}/></label>
      <label>Timeout unit<select value={b.timeout?.unit??"ms"} disabled={!b.timeout} onChange={e=>update({timeout:{value:b.timeout!.value,unit:e.target.value as "ms"|"s"}})}><option>ms</option><option>s</option></select></label></div>
    <h3>Operations</h3>
    {b.operations.map(op=>{const refs=[{kind:"operation" as const,id:op.id},...[...op.request,...op.response,...op.errors].map(f=>({kind:"schema-field" as const,id:f.id}))],blockers=engineeringBlockers(document,refs);return <details key={op.id} className={styles.engineeringSection} open><summary>{op.name||"Operation"} · {op.method} {op.path}</summary>
      <label>Name<input value={op.name} onChange={e=>operation(op.id,{name:e.target.value})}/></label>
      <div className={styles.engineeringTwo}><label>Method / action<input value={op.method} onChange={e=>operation(op.id,{method:e.target.value})}/></label><label>Path / topic<input value={op.path} onChange={e=>operation(op.id,{path:e.target.value})}/></label></div>
      {(["request","response","errors"] as const).map(k=><SchemaFieldsEditor key={k} label={k} fields={op[k]} change={value=>operation(op.id,{[k]:value})} disabled={disabled} document={document}/>)}
      {blockers.map((ref,i)=><small key={i}>{ref}</small>)}
      <button type="button" disabled={disabled||!!blockers.length} onClick={()=>update({operations:b.operations.filter(o=>o.id!==op.id)})}>Remove operation</button>
    </details>;})}
    <button type="button" disabled={disabled||b.operations.length>=100} onClick={()=>update({operations:[...b.operations,{id:crypto.randomUUID(),name:"Operation",method:"",path:"",request:[],response:[],errors:[]}]})}>+ Operation</button>
  </div>;
}
export function ContractBinding({commands,target,id,blocked,openArtifact}:{commands:ReturnType<typeof useBranchCommands>;target:"interface"|"relationship";id:string;blocked:boolean;openArtifact:(id:string)=>void}){
  const document=commands.working.state,s=document.semantic,entity=target==="interface"?s.interfaces?.[id]:s.relationships?.[id],current=entity?.contractId;
  const [choice,setChoice]=useState<string|undefined>();
  if(!entity)return null;
  const valid=Object.values(s.artifacts??{}).filter(a=>!contractBindingIssue(document,{kind:target,id},a.id));
  const value=choice??current??"";
  const notices=current?contractNotices(document,{kind:target,id},current):[];
  return <section className={styles.managementPanel}><h3>Contract binding</h3>
    {current&&<button type="button" onClick={()=>openArtifact(current)}>Open shared contract · {s.artifacts?.[current]?.title}</button>}
    <label>Binding<select disabled={blocked} value={value} onChange={e=>setChoice(e.target.value)}><option value="">Unbound</option>{valid.map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
    <button type="button" disabled={blocked||value===(current??"")||!!value&&!valid.some(a=>a.id===value)} onClick={async()=>{if(await commands.dispatch({kind:"contract.bind",payload:{id,target,contractId:value||null}}))setChoice(undefined);}}>Apply binding</button>
    {!valid.length&&<small>Create a compatible interface or event contract owned by this scope or one of its architecture entities in Engineering.</small>}
    {notices.map((n,i)=><p key={i} role="status">{n}</p>)}
  </section>;
}
