import { UiIcon } from "../../components/UiIcon.js";
import { TraceMatrix,VerificationEditor } from "./VerificationEditor.js";
import { DecisionEditor } from "./DecisionEditor.js";
import { DeploymentProjection,DeploymentEditor } from "./DeploymentEditor.js";
import { FlowProjection,FlowEditor } from "./FlowEditor.js";
import { DataModelProjection,DataModelEditor } from "./DataModelEditor.js";
import { EventContractEditor } from "./EventContractEditor.js";
import { ContractEditor } from "./ContractsEditor.js";
import { RequirementEditor } from "./RequirementsEditor.js";
import { RequirementCoverage } from "./RequirementsEditor.js";
import { artifactInputSchema, artifactStatuses, artifactChildren,artifactReferenceEdges, artifactDeleteRefs, isArchitectureRef, parentArtifact, requirementCoverage, engineeringBlockers, relatedTraces, sameTraceRef, traceKinds, traceRefs, traceRefLabel } from "@systemarch/domain";
import type { ArchitectureDocument, Artifact, ArtifactInput, TraceRef, TraceLink } from "@systemarch/domain";
import { DocumentationEditor,GeneratedDocumentation } from "./DocumentationEditor.js";
import { useEffect, useMemo, useRef, useState } from "react";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";
import { mayDiscardDraft, useUnsavedDraft } from "./unsaved-draft.js";

type Commands=ReturnType<typeof useBranchCommands>;
export type EngineeringFocus={id?:string;owner?:TraceRef};
type Navigate=(ref:TraceRef)=>void;
const keyOf=(ref:TraceRef)=>ref.kind+":"+ref.id;
const artifactRef=(id:string):TraceRef=>({kind:"artifact",id});
function scopeOf(document:ArchitectureDocument,ref:TraceRef|undefined):string|undefined{
  if(!ref)return;
  if(!isArchitectureRef(ref)&&ref.kind!=="artifact")return scopeOf(document,parentArtifact(document,ref)?.ownerRef);
  const s=document.semantic;
  switch(ref.kind){
    case "scope":return ref.id;
    case "component":return s.components[ref.id]?.scopeId;
    case "interface":return s.components[s.interfaces?.[ref.id]?.ownerComponentId??""]?.scopeId;
    case "relationship":return s.components[s.relationships?.[ref.id]?.source.componentId??""]?.scopeId;
    case "group":return s.groups?.[ref.id]?.scopeId;
    case "artifact":return scopeOf(document,s.artifacts?.[ref.id]?.ownerRef?.kind==="artifact"?undefined:s.artifacts?.[ref.id]?.ownerRef);
  }
}
function refDescription(document:ArchitectureDocument,ref:TraceRef){
  return traceRefLabel(document,ref)+" · "+ref.kind+" · "+ref.id.slice(0,8);
}
export function ReferencePicker({document,value,change,label,allowArtifact=true,exclude,disabled=false,allowedKinds}:{
  document:ArchitectureDocument;value?:TraceRef;change:(ref:TraceRef|undefined)=>void;label:string;
  allowArtifact?:boolean;exclude?:TraceRef;disabled?:boolean;allowedKinds?:readonly TraceRef["kind"][];
}){
  const [kind,setKind]=useState<TraceRef["kind"]>(value?.kind??allowedKinds?.[0]??"component"),[query,setQuery]=useState("");
  const all=useMemo(()=>traceRefs(document).filter(ref=>(allowArtifact||isArchitectureRef(ref))&&(!allowedKinds||allowedKinds.includes(ref.kind))&&(!exclude||!sameTraceRef(ref,exclude))),[document,allowArtifact,exclude?.id,exclude?.kind,allowedKinds]);
  const options=all.filter(ref=>ref.kind===kind&&refDescription(document,ref).toLowerCase().includes(query.toLowerCase()));
  const retained=value&&all.find(ref=>sameTraceRef(ref,value));
  const shown=options.slice(0,100);
  if(retained&&!shown.some(ref=>sameTraceRef(ref,retained)))shown.unshift(retained);
  return <fieldset className={styles.engineeringPicker} disabled={disabled}>
    <legend>{label}</legend>
    <div className={styles.engineeringTwo}>
      <label>Kind<select value={kind} onChange={e=>{setKind(e.target.value as TraceRef["kind"]);setQuery("");change(undefined);}}>
        {(["scope","component","interface","relationship","group","artifact","decision-option","deployment-capacity","deployment-route","deployment-instance","deployment-resource","deployment-zone","environment","flow-edge","flow-step","data-fk","data-index","data-column","data-mapping","data-relation","data-attribute","data-entity","channel","message","schema-field","operation","criterion"] as const).filter(k=>(allowArtifact||isArchitectureRef({kind:k,id:""} as TraceRef))&&(!allowedKinds||allowedKinds.includes(k))).map(k=><option key={k}>{k}</option>)}
      </select></label>
      <label>Find<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Name or ID"/></label>
    </div>
    <label>Reference<select value={retained?keyOf(retained):""} onChange={e=>change(all.find(ref=>keyOf(ref)===e.target.value))}>
      <option value="">None selected</option>
      {shown.map(ref=><option key={keyOf(ref)} value={keyOf(ref)}>{refDescription(document,ref)}</option>)}
    </select></label>
    {options.length>100&&<small>Showing the first 100 of {options.length} matching references. Narrow your search.</small>}
  </fieldset>;
}
export function RelatedArtifacts({document,ref,open,create,blocked}:{
  document:ArchitectureDocument;ref:TraceRef;open:(id:string)=>void;create:()=>void;blocked:boolean;
}){
  const linked=new Map<string,Artifact>();
  for(const a of Object.values(document.semantic.artifacts??{}))if(artifactReferenceEdges(a).some(edge=>sameTraceRef(edge.to,ref)))linked.set(a.id,a);
  for(const l of relatedTraces(document,ref)){
    const other=sameTraceRef(l.from,ref)?l.to:l.from;
    const parent=parentArtifact(document,other);if(parent)linked.set(parent.id,parent);
  }
  return <section className={styles.relatedPanel}><h3><UiIcon name="file" size={16}/> Engineering artifacts ({linked.size})</h3>
    {!linked.size&&<p>No related artifacts.</p>}
    {[...linked.values()].map(a=><button type="button" className={styles.engineeringRelated} key={a.id} onClick={()=>open(a.id)}><UiIcon name={a.kind==="contract"?"code":a.kind==="requirement"?"check":"file"} size={17}/><span><strong>{a.title}</strong><small>{a.kind} · {a.status}</small></span><UiIcon name="right" size={13}/></button>)}
    <button type="button" disabled={blocked} onClick={create}>New documentation note</button>
  </section>;
}
export const artifactKinds=["verification","decision","deployment","flow","data-model","event-contract","contract","requirement","documentation"] as const satisfies readonly ArtifactInput["kind"][];
export function newArtifact(kind:ArtifactInput["kind"],ownerRef?:TraceRef):ArtifactInput{
  const base={id:crypto.randomUUID(),title:"",description:"",status:"draft" as const,tags:[],provenance:{source:"authored" as const},...(ownerRef&&{ownerRef})};
  if(kind==="requirement")return {...base,kind,body:{category:"functional",priority:"medium",rationale:"",source:"",criteria:[]}};
  if(kind==="contract")return {...base,kind,body:{protocol:"http",version:"1.0",auth:"",operations:[]}};
  if(kind==="event-contract")return {...base,kind,body:{version:"1.0",messages:[],channels:[]}};
  if(kind==="data-model")return {...base,kind,body:{entities:[],relations:[],mappings:[]}};
  if(kind==="flow")return {...base,kind,body:{steps:[],edges:[]}};
  if(kind==="deployment")return {...base,kind,body:{environments:[]}};
  if(kind==="decision")return {...base,kind,body:{decisionStatus:"proposed",context:"",options:[],decision:"",reason:"",consequences:"",affected:[]}};
  if(kind==="verification")return {...base,kind,body:{mode:"static",readiness:"draft",requirements:[],expectedEvidence:""}};
  return {...base,kind:"documentation",body:{markdown:""}};
}
function inputOf(artifact:Artifact):ArtifactInput{
  const {createdAt:_created,updatedAt:_updated,...input}=artifact;return input;
}
/** Safe text-only Markdown preview: no HTML injection, remote images or network fetch. */
export function MarkdownPreview({text}:{text:string}){
  let code=false;
  return <div className={styles.markdownPreview}>{text.split("\n").map((line,i)=>{
    if(/^```/.test(line)){code=!code;return null;}
    if(code)return <pre key={i}>{line||" "}</pre>;
    const heading=/^(#{1,6})\s+(.+)$/.exec(line);
    if(heading)return <strong key={i} className={styles.markdownHeading}>{heading[2]}</strong>;
    const bullet=/^\s*[-*+]\s+(.+)$/.exec(line);
    if(bullet)return <div key={i}>• {bullet[1]}</div>;
    return <div key={i}>{line||"\u00a0"}</div>;
  })}</div>;
}
export function ArtifactBodyEditor({draft,change,disabled,document,projectId}:{draft:ArtifactInput;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument;projectId:string}){
  if(draft.kind==="requirement")return <RequirementEditor draft={draft} change={change} disabled={disabled} document={document}/>;
  if(draft.kind==="contract")return <ContractEditor draft={draft} change={change} disabled={disabled} document={document}/>;
  if(draft.kind==="event-contract")return <EventContractEditor draft={draft} change={change} disabled={disabled} document={document}/>;
  if(draft.kind==="data-model")return <DataModelEditor draft={draft} change={change} disabled={disabled} document={document}/>;
  if(draft.kind==="flow")return <FlowEditor draft={draft} change={change} disabled={disabled} document={document}/>;
  if(draft.kind==="deployment")return <DeploymentEditor draft={draft} change={change} disabled={disabled} document={document}/>;
  if(draft.kind==="decision")return <DecisionEditor draft={draft} change={change} disabled={disabled} document={document}/>;
  if(draft.kind==="verification")return <VerificationEditor draft={draft} change={change} disabled={disabled} document={document}/>;
  return <DocumentationEditor draft={draft} change={change} disabled={disabled} projectId={projectId}/>;
}
function TraceEditor({document,id,commands,blocked,navigate}:{document:ArchitectureDocument;id:string;commands:Commands;blocked:boolean;navigate:Navigate}){
  const root=artifactRef(id),artifact=document.semantic.artifacts?.[id],sources=artifact?[root,...artifactChildren(artifact).map(c=>c.ref)]:[root];
  const [source,setSource]=useState(root);
  const ref=sources.find(r=>sameTraceRef(source,r))??root;
  const links=Object.values(document.semantic.traceLinks??{}).filter(l=>sources.some(r=>sameTraceRef(r,l.from)||sameTraceRef(r,l.to)));
  const [target,setTarget]=useState<TraceRef>(),[kind,setKind]=useState<TraceLink["kind"]>("documents"),[customKind,setCustomKind]=useState("");
  const [direction,setDirection]=useState<"out"|"in">("out"),[note,setNote]=useState(""),[remove,setRemove]=useState(""),[editing,setEditing]=useState("");
  return <section className={styles.engineeringSection}>
    <h3>Trace links</h3>
    {!links.length&&<p>No trace links. Link this artifact to design or another artifact.</p>}
    {links.map(link=>{
      const outgoing=sources.some(r=>sameTraceRef(r,link.from)),other=outgoing?link.to:link.from;
      return <div key={link.id} className={styles.traceRow}>
        <div><strong>{traceRefLabel(document,outgoing?link.from:link.to)} {outgoing?"→":"←"} {link.customKind??link.kind}</strong><button type="button" onClick={()=>navigate(other)}>{refDescription(document,other)}</button>{link.note&&<small>{link.note}</small>}</div>
        {remove===link.id?<div className={styles.editorActions}><button type="button" disabled={blocked} onClick={async()=>{if(await commands.dispatch({kind:"trace.delete",payload:{id:link.id}}))setRemove("");}}>Confirm unlink</button><button type="button" onClick={()=>setRemove("")}>Cancel</button></div>:<div className={styles.editorActions}><button type="button" disabled={blocked} onClick={()=>{setEditing(link.id);setSource(outgoing?link.from:link.to);setTarget(other);setDirection(outgoing?"out":"in");setKind(link.kind);setCustomKind(link.customKind??"");setNote(link.note);}}>Edit link</button><button type="button" disabled={blocked} onClick={()=>setRemove(link.id)}>Unlink</button></div>}
      </div>;
    })}
    <form className={styles.scopeForm} onSubmit={async e=>{
      e.preventDefault();if(blocked||!target)return;
      const link:TraceLink={id:editing||crypto.randomUUID(),from:direction==="out"?ref:target,to:direction==="out"?target:ref,kind,note,...(kind==="custom"&&{customKind:customKind.trim()})};
      if(await commands.dispatch({kind:editing?"trace.update":"trace.create",payload:link})){setEditing("");setTarget(undefined);setNote("");}
    }}>
      <label>Trace source<select value={keyOf(ref)} onChange={e=>{setSource(sources.find(r=>keyOf(r)===e.target.value)??root);setTarget(undefined);}} disabled={blocked}>{sources.map(r=><option key={keyOf(r)} value={keyOf(r)}>{refDescription(document,r)}</option>)}</select></label>
      <ReferencePicker document={document} value={target} change={setTarget} label="Related object" exclude={ref} disabled={blocked}/>
      <div className={styles.engineeringTwo}>
        <label>Link direction<select value={direction} onChange={e=>setDirection(e.target.value as typeof direction)} disabled={blocked}><option value="out">Source → object</option><option value="in">Object → source</option></select></label>
        <label>Trace kind<select value={kind} onChange={e=>setKind(e.target.value as TraceLink["kind"])} disabled={blocked}>{traceKinds.map(k=><option key={k}>{k}</option>)}</select></label>
      </div>
      {kind==="custom"&&<label>Custom kind<input value={customKind} maxLength={256} onChange={e=>setCustomKind(e.target.value)} disabled={blocked}/></label>}
      <label>Note<textarea rows={2} value={note} onChange={e=>setNote(e.target.value)} disabled={blocked}/></label>
      <button type="submit" disabled={blocked||!target||(kind==="custom"&&!customKind.trim())}>{editing?"Save trace edit":"Add trace link"}</button>{editing&&<button type="button" onClick={()=>{setEditing("");setTarget(undefined);setNote("");}}>Cancel edit</button>}
    </form>
  </section>;
}

function ArtifactEditor({initial,saved,commands,blocked,navigate,onSave,onDelete}:{initial:ArtifactInput;saved?:Artifact;commands:Commands;blocked:boolean;navigate:Navigate;onSave:(id:string)=>void;onDelete:()=>void}){
  const document=commands.working.state,[draft,setDraft]=useState(initial),[tags,setTags]=useState(initial.tags.join(", ")),[error,setError]=useState(""),[deleting,setDeleting]=useState(false);
  const [tab,setTab]=useState<"details"|"traces"|"projection"|"verification">("details");
  useUnsavedDraft(tags!==initial.tags.join(", ")||JSON.stringify(draft)!==JSON.stringify(initial));
  const blockers=saved?engineeringBlockers(document,artifactDeleteRefs(saved)):[];
  const refs=saved?[artifactRef(saved.id),...artifactChildren(saved).map(c=>c.ref)]:[];
  const linked=new Map<string,TraceRef>();
  const add=(ref:TraceRef)=>{if(!refs.some(r=>sameTraceRef(ref,r)))linked.set(keyOf(ref),ref);};
  if(saved?.ownerRef)add(saved.ownerRef);
  if(saved)for(const edge of artifactReferenceEdges(saved))add(edge.to);
  for(const r of refs)for(const l of relatedTraces(document,r))add(sameTraceRef(l.from,r)?l.to:l.from);
  const verifications=saved?.kind==="requirement"?Object.values(document.semantic.artifacts??{}).filter((a):a is Extract<Artifact,{kind:"verification"}>=>a.kind==="verification"&&a.body.requirements.some(r=>refs.some(ref=>sameTraceRef(ref,r)))):[];
  const hasProjection=!!saved&&["deployment","flow","data-model"].includes(saved.kind);
  return <div className={styles.engineeringDetail}>
    <form className={styles.scopeForm} onSubmit={async e=>{
      e.preventDefault();if(blocked)return;setError("");
      const parsed=artifactInputSchema.safeParse({...draft,tags:[...new Set(tags.split(",").map(t=>t.trim()).filter(Boolean))]});
      if(!parsed.success){setError(parsed.error.issues.map(i=>i.path.join(".")+": "+i.message).join("; "));return;}
      if(await commands.dispatch({kind:saved?"artifact.update":"artifact.create",payload:parsed.data}))onSave(draft.id);
    }}>
      <div className={styles.engineeringDetailHeading}>
        <div><small>{saved?<span title={saved.id}>{saved.id.slice(0,8)} · {singular[draft.kind]}</span>:"New "+singular[draft.kind]}</small><h2>{draft.title||"New "+singular[draft.kind]}</h2></div>
        {tab==="details"&&<button className={styles.primaryAction} type="submit" disabled={blocked||!draft.title.trim()}>Save artifact</button>}
      </div>
      <div className={styles.detailTabs} role="group" aria-label="Artifact sections">
        <button type="button" aria-pressed={tab==="details"} onClick={()=>setTab("details")}>Details</button>
        <button type="button" disabled={!saved} aria-pressed={tab==="traces"} onClick={()=>setTab("traces")}>Trace links</button>
        {hasProjection&&<button type="button" aria-pressed={tab==="projection"} onClick={()=>setTab("projection")}>Projection</button>}
        {draft.kind==="requirement"&&<button type="button" disabled={!saved} aria-pressed={tab==="verification"} onClick={()=>setTab("verification")}>Verification</button>}
      </div>
      <fieldset className={styles.engineeringFields} hidden={tab!=="details"} disabled={blocked||tab!=="details"}>
        <label>Title<input required maxLength={256} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
        <div className={styles.engineeringTwo}><label>Status<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value as Artifact["status"]})}>{artifactStatuses.map(s=><option key={s}>{s}</option>)}</select></label>
          {draft.kind==="requirement"&&<label>Priority<select value={draft.body.priority} onChange={e=>setDraft({...draft,body:{...draft.body,priority:e.target.value as typeof draft.body.priority}})}>{["low","medium","high","critical"].map(p=><option key={p}>{p}</option>)}</select></label>}</div>
        <label>Description<textarea rows={2} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
        <ArtifactBodyEditor draft={draft} change={setDraft} disabled={blocked||tab!=="details"} document={document} projectId={commands.projectId}/>
        <details className={styles.editorDisclosure} open={!saved||undefined}><summary>Ownership and scope {draft.ownerRef?" · "+traceRefLabel(document,draft.ownerRef):""}</summary>
          <ReferencePicker document={document} label="Owner (optional)" allowArtifact={false} value={draft.ownerRef} change={ownerRef=>setDraft({...draft,ownerRef})}/>
        </details>
        <details className={styles.editorDisclosure}><summary>Tags and provenance</summary>
          <label>Tags (comma-separated)<input value={tags} onChange={e=>setTags(e.target.value)}/></label>
          <label>Provenance note<textarea rows={2} value={draft.provenance.note??""} onChange={e=>setDraft({...draft,provenance:{source:"authored",note:e.target.value}})}/></label>
        </details>
      </fieldset>
      {error&&<p role="alert">{error}</p>}
    </form>
    {saved&&<>
      <div hidden={tab!=="details"}>
        <section className={styles.linkedObjects}><h3>Linked objects</h3>
          {!linked.size&&<p>No objects linked.</p>}
          {[...linked.values()].map(ref=><button type="button" key={keyOf(ref)} onClick={()=>navigate(ref)}><UiIcon name={ref.kind==="component"?"server":ref.kind==="artifact"?"file":"link"} size={17}/><span>{traceRefLabel(document,ref)}<small>{ref.kind}</small></span><UiIcon name="right" size={14}/></button>)}
          <button type="button" className={styles.addTraceAction} onClick={()=>setTab("traces")}><UiIcon name="plus" size={16}/> Add or edit trace links</button>
        </section>
        {saved.kind==="requirement"&&<section className={styles.linkedObjects}><h3>Verification</h3><button type="button" onClick={()=>setTab("verification")}><UiIcon name="shield" size={17}/><span>{verifications.length} verification definitions</span><UiIcon name="right" size={14}/></button></section>}
        <details className={styles.editorDisclosure}><summary>Identity and history</summary><code>{saved.id}</code>
          <p>Created {new Date(saved.createdAt).toLocaleString()} · Updated {new Date(saved.updatedAt).toLocaleString()}</p>
          {saved.ownerRef&&<button type="button" onClick={()=>navigate(saved.ownerRef!)}>Open owner: {refDescription(document,saved.ownerRef)}</button>}
        </details>
        <details className={styles.editorDisclosure}><summary>Delete artifact</summary>
          <button type="button" className={styles.dangerAction} disabled={blocked} onClick={()=>setDeleting(!deleting)}>Preview artifact deletion</button>
          {deleting&&<><p>{blockers.length?"Remove or repair these references before deleting:":"Delete “"+saved.title+"”? This can be undone."}</p>
            {!!blockers.length&&<ul>{blockers.map((b,i)=><li key={i}>{b}</li>)}</ul>}
            <button type="button" disabled={blocked||!!blockers.length} onClick={async()=>{if(await commands.dispatch({kind:"artifact.delete",payload:{id:saved.id}}))onDelete();}}>Delete artifact</button>
            <button type="button" onClick={()=>setDeleting(false)}>Cancel</button></>}
        </details>
      </div>
      <div hidden={tab!=="traces"}><TraceEditor document={document} id={saved.id} commands={commands} blocked={blocked} navigate={navigate}/></div>
      {tab==="projection"&&<>
        {saved.kind==="deployment"&&<DeploymentProjection artifact={saved} commands={commands} blocked={blocked}/>}
        {saved.kind==="flow"&&<FlowProjection artifact={saved} commands={commands} blocked={blocked} navigate={navigate}/>}
        {saved.kind==="data-model"&&<DataModelProjection artifact={saved} commands={commands} blocked={blocked}/>}
      </>}
      {tab==="verification"&&<section className={styles.linkedObjects}><h3>Verification definitions</h3><p>Definitions describe the expected evidence. They are evaluated when a load scenario runs, and each run keeps its results.</p>
        {!verifications.length&&<p>No verification definitions reference this requirement.</p>}
        {verifications.map(v=><button type="button" key={v.id} onClick={()=>navigate(artifactRef(v.id))}><UiIcon name="shield" size={17}/><span>{v.title}<small>{v.body.mode} · {v.body.readiness}</small></span><UiIcon name="right" size={14}/></button>)}
      </section>}
    </>}
  </div>;
}

type EngineeringPage=ArtifactInput["kind"]|"overview"|"coverage"|"matrix"|"generated";
const engineeringPages=[
  {id:"overview",label:"Overview",icon:"home"},
  {id:"requirement",label:"Requirements",icon:"check"},
  {id:"contract",label:"Interfaces",icon:"code"},
  {id:"event-contract",label:"Events",icon:"bolt"},
  {id:"data-model",label:"Data models",icon:"database"},
  {id:"flow",label:"Flows",icon:"flow"},
  {id:"deployment",label:"Deployments",icon:"server"},
  {id:"decision",label:"Decisions",icon:"decision"},
  {id:"documentation",label:"Documentation",icon:"file"},
  {id:"verification",label:"Verification",icon:"shield"},
  {id:"matrix",label:"Traceability",icon:"architecture"},
  {id:"coverage",label:"Coverage",icon:"chart"},
  {id:"generated",label:"Generated documents",icon:"file"},
] as const;
const pageName=(page:EngineeringPage)=>engineeringPages.find(p=>p.id===page)?.label??page;
const isKind=(page:EngineeringPage):page is ArtifactInput["kind"]=>artifactKinds.some(k=>k===page);
const singular:Record<ArtifactInput["kind"],string>={requirement:"requirement",contract:"interface contract","event-contract":"event contract","data-model":"data model",flow:"flow",deployment:"deployment",decision:"decision",documentation:"documentation note",verification:"verification definition"};

export function EngineeringWorkspace({commands,blocked,mode,setMode,focus,scopeId,close,navigate}:{commands:Commands;blocked:boolean;mode:"build"|"explore";setMode:(mode:"build"|"explore")=>void;focus:EngineeringFocus;scopeId:string;close:()=>void;navigate:Navigate}){
  const document=commands.working.state;
  const panel=useRef<HTMLElement>(null);useEffect(()=>panel.current?.focus({preventScroll:true}),[]);
  const [selected,setSelected]=useState(focus.id??""),[draft,setDraft]=useState<ArtifactInput|undefined>(()=>focus.owner?newArtifact("documentation",focus.owner):undefined);
  const [page,setPage]=useState<EngineeringPage>(()=>focus.owner?"documentation":focus.id?document.semantic.artifacts?.[focus.id]?.kind??"overview":"overview");
  const [query,setQuery]=useState(""),[status,setStatus]=useState(""),[scope,setScope]=useState(""),[owner,setOwner]=useState(""),[newKind,setNewKind]=useState<ArtifactInput["kind"]>("documentation");
  const [filtersOpen,setFiltersOpen]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const artifact=document.semantic.artifacts?.[selected];
  const all=Object.values(document.semantic.artifacts??{});
  const relevant=all.filter(a=>!isKind(page)||a.kind===page);
  const filtered=relevant.filter(a=>(!status||a.status===status)&&(!scope||scopeOf(document,a.ownerRef)===scope)&&
    (!owner||(owner==="unowned"?!a.ownerRef:a.ownerRef&&keyOf(a.ownerRef)===owner))&&[a.id,a.title,a.description,...a.tags].join(" ").toLowerCase().includes(query.toLowerCase())).sort((a,b)=>a.title.localeCompare(b.title)||a.id.localeCompare(b.id));
  const owners=[...new Map(all.flatMap(a=>a.ownerRef?[[keyOf(a.ownerRef),a.ownerRef] as const]:[])).values()];
  const report=page==="matrix"||page==="generated"||page==="coverage";
  const open=(id:string)=>{
    if(!mayDiscardDraft())return;
    const a=document.semantic.artifacts?.[id];
    if(a&&(report||isKind(page)&&a.kind!==page)){
      setPage(a.kind);setQuery("");setStatus("");setScope("");setOwner("");setFiltersOpen(false);
    }else if(report)setPage("overview");
    setDraft(undefined);setSelected(id);
  };
  const go:Navigate=ref=>{const parent=parentArtifact(document,ref);if(parent)open(parent.id);else navigate(ref);};
  function choosePage(next:EngineeringPage){
    if(next===page||!mayDiscardDraft())return;
    setPage(next);setDraft(undefined);setSelected("");setQuery("");setStatus("");setScope("");setOwner("");setFiltersOpen(false);setExpanded(false);
  }
  function create(){
    if(blocked||!mayDiscardDraft())return;
    const k=isKind(page)?page:newKind;
    setPage(k);setSelected("");setDraft(newArtifact(k,{kind:"scope",id:scopeId}));
  }
  const editing=!!draft||!!artifact;
  return <section ref={panel} tabIndex={-1} className={styles.engineeringWorkspace} aria-label="Engineering workspace" onKeyDown={e=>{if(e.key==="Escape"&&!e.defaultPrevented)close();}}>
    {(commands.status.kind==="error"||commands.status.kind==="conflict")&&<div className={styles.commandError} role="alert">{commands.status.message}
      {commands.status.kind==="error"&&commands.status.retryable&&<button type="button" disabled={mode==="explore"} onClick={()=>void commands.retry()}>Retry</button>}
      <button type="button" onClick={()=>void commands.refresh()}>Load latest</button></div>}
    <div className={styles.engineeringGrid}>
      <aside className={styles.engineeringNav} aria-label="Engineering sections">
        <h2>Engineering</h2>
        <nav aria-label="Artifacts">
          {engineeringPages.slice(0,10).map(p=><button type="button" key={p.id} aria-current={page===p.id?"page":undefined} onClick={()=>choosePage(p.id)}><UiIcon name={p.icon} size={19}/><span>{p.label}</span></button>)}
        </nav>
        <h3>Reports</h3>
        <nav aria-label="Reports">{engineeringPages.slice(10).map(p=><button type="button" key={p.id} aria-current={page===p.id?"page":undefined} onClick={()=>choosePage(p.id)}><UiIcon name={p.icon} size={19}/><span>{p.label}</span></button>)}</nav>
        <div className={styles.engineeringNavBottom}><small>{all.length} artifacts · {Object.keys(document.semantic.traceLinks??{}).length} trace links</small><button type="button" onClick={close}><UiIcon name="architecture" size={16}/> Architecture</button></div>
      </aside>
      <div className={styles.engineeringContent}>
        <header className={styles.engineeringContentHeader}>
          <div className={styles.engineeringBreadcrumb}>Engineering <UiIcon name="right" size={13}/> {pageName(page)}</div>
          <div className={styles.engineeringTitleRow}><h1>{pageName(page)}{!report&&<span className={styles.countPill}>{relevant.length}</span>}</h1>
            <div className={styles.modeSwitch} role="group" aria-label="Engineering mode"><button type="button" aria-pressed={mode==="build"} onClick={()=>setMode("build")}>Build</button><button type="button" aria-pressed={mode==="explore"} onClick={()=>setMode("explore")}>Explore</button></div>
          </div>
          {mode==="explore"&&<p className={styles.railNote}>Read-only workspace. Switch to Build to edit artifacts.</p>}
        </header>
        {report?<div className={styles.engineeringReport}>{page==="matrix"?<TraceMatrix document={document} navigate={go}/>:page==="generated"?<GeneratedDocumentation document={document} workingVersion={commands.working.workingVersion}/>:<RequirementCoverage document={document} navigate={go}/>}</div>:
        <div className={styles.engineeringMasterDetail} data-editing={editing} data-expanded={expanded&&editing}>
          <section className={styles.engineeringMaster} aria-label="Artifacts list">
            <div className={styles.artifactToolbar}>
              {!isKind(page)&&<select aria-label="New artifact kind" value={newKind} onChange={e=>setNewKind(e.target.value as ArtifactInput["kind"])}>{artifactKinds.map(k=><option key={k} value={k}>{singular[k]}</option>)}</select>}
              <button className={styles.primaryAction} type="button" disabled={blocked} onClick={create}><UiIcon name="plus" size={17}/> {isKind(page)?"New "+singular[page]:"New artifact"}</button>
              <label className={styles.artifactSearch}><UiIcon name="search" size={16}/><input aria-label="Search artifacts" value={query} onChange={e=>setQuery(e.target.value)} placeholder={page==="overview"?"Search artifacts…":"Search "+pageName(page).toLowerCase()+"…"}/></label>
              <button type="button" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(v=>!v)}><UiIcon name="filter" size={16}/> Filter{status||scope||owner?" •":""}</button>
            </div>
            <div className={styles.artifactFilters} hidden={!filtersOpen}>
              <label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{artifactStatuses.map(s=><option key={s}>{s}</option>)}</select></label>
              <label>Scope<select value={scope} onChange={e=>setScope(e.target.value)}><option value="">All scopes</option>{Object.values(document.semantic.scopes).map(s=><option key={s.id} value={s.id}>{s.name} · {s.id.slice(0,8)}</option>)}</select></label>
              <label>Owner<select value={owner} onChange={e=>setOwner(e.target.value)}><option value="">All owners</option><option value="unowned">Unowned</option>{owners.map(ref=><option key={keyOf(ref)} value={keyOf(ref)}>{refDescription(document,ref)}</option>)}</select></label>
              <button type="button" onClick={()=>{setStatus("");setScope("");setOwner("");}}>Clear filters</button>
            </div>
            <div className={styles.artifactTableFrame}>
              <table className={styles.artifactTable}><thead><tr><th>ID</th><th>{page==="requirement"?"Requirement":"Artifact"}</th>{page==="requirement"?<th>Priority</th>:<th>Kind</th>}<th>Status</th>{page==="requirement"&&<th>Coverage</th>}</tr></thead>
                <tbody>{filtered.map(a=>{
                  const c=a.kind==="requirement"?requirementCoverage(document,a):undefined;
                  return <tr key={a.id} data-selected={selected===a.id&&!draft} onClick={()=>open(a.id)}>
                    <td><code title={a.id}>{a.id.slice(0,8)}</code></td><td><button className={styles.artifactTitleButton} type="button" aria-pressed={selected===a.id&&!draft} onClick={e=>{e.stopPropagation();open(a.id);}}>{a.title}</button></td>
                    <td>{page==="requirement"&&a.kind==="requirement"?<span className={styles.artifactPriority} data-priority={a.body.priority}>{a.body.priority}</span>:singular[a.kind]}</td>
                    <td><span className={styles.artifactStatus} data-status={a.status}>{a.status}</span></td>
                    {page==="requirement"&&<td><span className={styles.coverageState} data-covered={c?.status==="covered"}><UiIcon name="link" size={14}/>{c?.status==="covered"?"Covered":"Missing"}</span></td>}
                  </tr>;
                })}</tbody>
              </table>
              {!filtered.length&&<div className={styles.engineeringEmpty}><UiIcon name="file" size={30}/><h2>{relevant.length?"No matching artifacts":"No "+(isKind(page)?pageName(page).toLowerCase():"artifacts")+" yet"}</h2><p>{relevant.length?"Adjust the search or filters.":"Create an artifact to begin modeling this part of your system."}</p>{!relevant.length&&<button type="button" className={styles.primaryAction} disabled={blocked} onClick={create}>Create {isKind(page)?singular[page]:"artifact"}</button>}</div>}
            </div>
          </section>
          <div className={styles.engineeringMain} role="region" aria-label="Artifact editor">{editing&&<div className={styles.expandEditor}><button type="button" aria-pressed={expanded} onClick={()=>setExpanded(v=>!v)}><UiIcon name="fit" size={15}/> {expanded?"Show list":"Expand editor"}</button></div>}{draft||artifact?<ArtifactEditor key={draft?.id??artifact!.id+":"+artifact!.updatedAt} initial={draft??inputOf(artifact!)} saved={draft?undefined:artifact}
            commands={commands} blocked={blocked} navigate={go} onSave={id=>{setDraft(undefined);setSelected(id);}} onDelete={()=>{setDraft(undefined);setSelected("");}}/>:
            <div className={styles.engineeringEmpty}><UiIcon name="file" size={32}/><h2>Select an artifact</h2><p>Open an item to edit its details, trace links and model.</p></div>}</div>
        </div>}
      </div>
    </div>
    <div className={styles.statusBar}><span>{commands.status.kind==="saving"?"Saving…":commands.status.kind==="error"||commands.status.kind==="conflict"?"Review required":commands.status.kind==="loading"?"Loading…":"Saved"} · {all.length} artifacts</span><span>{Object.keys(document.semantic.traceLinks??{}).length} trace links</span><span>Working v{commands.working.workingVersion}</span></div>
  </section>;
}
