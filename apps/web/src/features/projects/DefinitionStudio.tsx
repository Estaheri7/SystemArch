import { definitionSchema } from "@systemarch/catalog";
import type { Catalog, Definition } from "@systemarch/catalog";
import { useState } from "react";
import { useVisuals, visualKey } from "../exchange/visuals.js";
import { errorMessage, saveDefinition } from "./api.js";
import styles from "./projects.module.css";

export const visualCategories=["Clients","Compute","Routing","Data","Messaging","Storage","Structure","Platform","Observability","Security","Delivery","Data & AI"];
// The JSON fields directly edit the bounded declarative schema; no scripts are evaluated.
export function DefinitionStudio({close,saved,initial,versioning=false,disabled=false}:{close:()=>void;saved:(entry:Catalog[number])=>void;initial?:Definition;versioning?:boolean;disabled?:boolean}){
  const [id]=useState(()=>versioning&&initial?initial.id:"systemarch.custom/"+crypto.randomUUID());
  const [version,setVersion]=useState(versioning?"2.0.0":"1.0.0");
  const [name,setName]=useState(initial?.name??"");
  const [description,setDescription]=useState(initial?.description??"");
  const [category,setCategory]=useState(initial?.category??"Compute");
  const [kind,setKind]=useState<"generic"|"technology">(initial?.kind==="technology"?"technology":"generic");
  const [properties,setProperties]=useState(JSON.stringify(initial?.properties??[],null,2));
  const [ports,setPorts]=useState(JSON.stringify(initial?.defaultInterfaces??[],null,2));
  const [profiles,setProfiles]=useState(JSON.stringify({
    ...(initial?.structuralProfile&&{structuralProfile:initial.structuralProfile}),
    ...(initial?.behaviorProfile&&{behaviorProfile:initial.behaviorProfile}),
    ...(initial?.quantitativeProfile&&{quantitativeProfile:initial.quantitativeProfile}),
  },null,2));
  const [capabilities,setCapabilities]=useState(initial?.capabilities.join(", ")??"");
  const visuals=useVisuals();
  const [visual,setVisual]=useState(initial&&!initial.visualRef.id.startsWith("systemarch.visual/")?visualKey(initial.visualRef):"");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  return <section className={styles.studioPanel} aria-label="Custom component studio">
    <div className={styles.drawerHeading}><h2>Component studio</h2><button type="button" onClick={close}>Close</button></div>
    <div className={styles.studioPreview}><span className={styles.componentGlyph} data-category={category} aria-hidden="true"><i/></span><strong>{name||"New component"}</strong></div>
    <form className={styles.scopeForm} onSubmit={async e=>{
      e.preventDefault();if(busy||disabled)return;setError("");setBusy(true);
      try{
        const declarations=JSON.parse(profiles) as Record<string,unknown>;
        if(!declarations||Array.isArray(declarations)||typeof declarations!=="object"||Object.keys(declarations).some(k=>!["structuralProfile","behaviorProfile","quantitativeProfile"].includes(k)))throw Error("Supply only the three optional profile declarations.");
        const candidate=definitionSchema.safeParse({...declarations,id,version,name,description,category,kind,
          properties:JSON.parse(properties),defaultInterfaces:JSON.parse(ports),capabilities:capabilities.split(",").map(s=>s.trim()).filter(Boolean),
          visualRef:visual?{id:visual.slice(0,visual.indexOf("@")),version:visual.slice(visual.indexOf("@")+1)}:{id:"systemarch.visual/"+category.toLowerCase().replace(/[^a-z0-9]+/g,"-"),version:"1.0.0"},provenance:{source:"custom",...(initial&&{derivedFrom:{definitionId:initial.id,version:initial.version}})}});
        if(!candidate.success)throw Error(candidate.error.issues.map(i=>i.path.join(".")+": "+i.message).join("; "));
        saved(await saveDefinition(candidate.data));
      }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
    }}>
      <fieldset className={styles.studioFields} disabled={disabled||busy}>
      <label>Version<input required disabled={!versioning} value={version} onChange={e=>setVersion(e.target.value)}/></label>
      <label>Name<input required maxLength={256} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Description<textarea required maxLength={4096} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      <label>Category<select value={category} onChange={e=>setCategory(e.target.value)}>{visualCategories.map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Visual<select value={visual} onChange={e=>setVisual(e.target.value)}><option value="">Category style</option>{visual&&!visuals.has(visual)&&<option value={visual}>{visual} (not installed)</option>}{[...visuals].map(([key,entry])=><option key={key} value={key}>{entry.name} · {entry.version}</option>)}</select></label>
      <label>Kind<select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="generic">Generic</option><option value="technology">Technology</option></select></label>
      <label>Capabilities (comma-separated stable keys)<input value={capabilities} onChange={e=>setCapabilities(e.target.value)} placeholder="schedule-jobs, consume-jobs"/></label>
      <label>Typed properties (JSON array)<textarea rows={9} value={properties} onChange={e=>setProperties(e.target.value)}/></label>
      <div className={styles.editorActions}><button type="button" onClick={()=>setProperties(JSON.stringify([{key:"concurrency",label:"Concurrency",description:"Configured workers",type:"integer",required:true,default:1,constraints:{min:1}},{key:"policy",label:"Policy",description:"Scheduling policy",type:"enum",required:false,options:["fifo","priority"],default:"fifo"}],null,2))}>Use sample properties</button></div>
      <label>Template interfaces (JSON array)<textarea rows={6} value={ports} onChange={e=>setPorts(e.target.value)}/></label>
      <button type="button" onClick={()=>setPorts(JSON.stringify([{key:"input",label:"Input",direction:"in",protocol:"http",interaction:"sync-request"}],null,2))}>Use sample input port</button>
      <details><summary>Optional profile declarations</summary><label>Profiles (JSON)<textarea rows={7} value={profiles} onChange={e=>setProfiles(e.target.value)}/></label><small>Quantitative inputs reference declared quantity property keys and units; unknown values are never filled with benchmarks.</small></details>
      <small>Properties support string, boolean, integer, number, enum, quantity, reference and list. Defaults and constraints are validated before saving.</small>
      <button className={styles.primaryAction} disabled={busy}> {busy?"Saving…":"Save immutable definition"}</button>
      {error&&<p role="alert">{error}</p>}
      </fieldset>
    </form>
  </section>;
}
