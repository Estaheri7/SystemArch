import {assetMetaSchema,canonicalJson,artifactReferences,traceRefLabel} from "@systemarch/domain";
import type {ArtifactInput,ArchitectureDocument} from "@systemarch/domain";
import {useState,useEffect,useRef} from "react";
import {MarkdownPreview} from "./EngineeringWorkspace.js";
import {assetUrl,uploadAsset,listAssets,releaseAsset,errorMessage} from "./api.js";
import styles from "./projects.module.css";
type Doc=Extract<ArtifactInput,{kind:"documentation"}>;type Meta=ReturnType<typeof assetMetaSchema.parse>;
export function DocumentationEditor({draft,change,disabled,projectId}:{draft:Doc;change:(next:ArtifactInput)=>void;disabled:boolean;projectId:string}){
 const [assets,setAssets]=useState<Meta[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[alt,setAlt]=useState(""),[selected,setSelected]=useState("");
 const current=useRef(draft);current.current=draft;const fileInput=useRef<HTMLInputElement>(null);
 const refresh=async()=>{try{setAssets(await listAssets(projectId));}catch(e){setError(errorMessage(e));}};
 useEffect(()=>{void refresh();},[projectId]);
 const attachments=draft.body.attachments??[];
 const attach=(asset:Meta)=>{const latest=current.current,existing=latest.body.attachments??[];if(existing.some(a=>a.hash===asset.hash))return;change({...latest,body:{...latest.body,attachments:[...existing,{...asset,alt:alt.trim()}]}});setAlt("");};
 return <div className={styles.engineeringBody}>
 <label>Markdown note<textarea rows={10} value={draft.body.markdown} onChange={e=>change({...draft,body:{...draft.body,markdown:e.target.value}})} disabled={disabled}/></label>
 <div><h3>Safe preview</h3><MarkdownPreview text={draft.body.markdown}/></div>
 <fieldset className={styles.engineeringFields} disabled={disabled||busy}><legend>Local images</legend>
 {attachments.map(a=><section className={styles.engineeringSection} key={a.hash}><img className={styles.localAttachment} src={assetUrl(projectId,a.hash)} alt={a.alt}/><label>Alt text<input required value={a.alt} onChange={e=>change({...draft,body:{...draft.body,attachments:attachments.map(x=>x.hash===a.hash?{...x,alt:e.target.value}:x)}})}/></label><small>{a.mime} · {Math.ceil(a.size/1024)} KiB</small><button type="button" onClick={()=>change({...draft,body:{...draft.body,attachments:attachments.filter(x=>x.hash!==a.hash)}})}>Detach from note</button></section>)}
 <label>Image description (alt text)<input value={alt} onChange={e=>setAlt(e.target.value)}/></label>
 <label>Upload local PNG, JPEG or WebP<input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp"/></label>
 <button type="button" disabled={!alt.trim()||attachments.length>=50} onClick={async()=>{const f=fileInput.current?.files?.[0];if(!f){setError("Choose a local image.");return;}if(f.size>10*1024*1024){setError("Maximum image size is 10 MiB.");return;}setBusy(true);setError("");try{const meta=await uploadAsset(projectId,f);attach(meta);if(fileInput.current)fileInput.current.value="";await refresh();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}}>Upload and attach</button>
 <label>Project images<select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Select</option>{assets.map(a=><option key={a.hash} value={a.hash}>{a.hash.slice(0,14)} · {a.mime} · {Math.ceil(a.size/1024)} KiB</option>)}</select></label>
 <div className={styles.editorActions}><button type="button" disabled={!selected||!alt.trim()||attachments.some(a=>a.hash===selected)||attachments.length>=50} onClick={()=>{const a=assets.find(a=>a.hash===selected);if(a)attach(a);}}>Attach existing</button><button type="button" disabled={!selected||attachments.some(a=>a.hash===selected)} onClick={async()=>{if(!window.confirm("Release this project image if no saved references remain?"))return;setBusy(true);setError("");try{await releaseAsset(projectId,selected);setSelected("");await refresh();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}}>Release unused image</button></div>
 <small>10 MiB per image; 100 MiB per project. Detach and save first. Undo/history and reusable definitions retain images. Global bytes are not garbage collected.</small>{busy&&<p role="status">Saving image…</p>}{error&&<p role="alert">{error}</p>}</fieldset></div>;
}
export function GeneratedDocumentation({document,workingVersion}:{document:ArchitectureDocument;workingVersion:number}){
 const [snapshot,setSnapshot]=useState<{version:number;hash:string;markdown:string}>(),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const generate=async()=>{setBusy(true);setError("");try{const semantic=canonicalJson(document.semantic),digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(semantic)),hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");const s=document.semantic;
 const lines=["# Architecture documentation","## Components",...Object.values(s.components).map(c=>"- "+c.name+" · "+c.definitionRef.definitionId+" · "+c.id),"## Relationships",...Object.values(s.relationships??{}).map(r=>"- "+s.components[r.source.componentId]?.name+" → "+s.components[r.target.componentId]?.name+" · "+r.kind),"## Engineering artifacts",...Object.values(s.artifacts??{}).flatMap(a=>["### "+a.title+" · "+a.kind,"Status: "+a.status,a.description,...artifactReferences(a).map(r=>"- Reference: "+traceRefLabel(document,r)),"Canonical content: "+canonicalJson(a.body)])];setSnapshot({version:workingVersion,hash,markdown:lines.join("\n")});}catch(e){setError(errorMessage(e));}finally{setBusy(false);}};
 return <section className={styles.engineeringSection}><h2>Generated documentation</h2><p>Read-only projection of the current model. Authored notes remain unchanged.</p><button type="button" disabled={busy} onClick={()=>void generate()}>{busy?"Generating…":"Generate current working model"}</button>{error&&<p role="alert">{error}</p>}{snapshot&&<><p>Source working version {snapshot.version} {snapshot.version!==workingVersion?"· Stale: regenerate":""}</p><small>Semantic SHA-256</small><code>{snapshot.hash}</code><MarkdownPreview text={snapshot.markdown}/></>}</section>;
}
