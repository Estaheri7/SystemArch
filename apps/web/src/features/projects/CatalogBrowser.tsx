import { ComponentArt } from "../../components/ComponentArt.js";
import { UiIcon } from "../../components/UiIcon.js";
import type { Catalog, Property, Definition } from "@systemarch/catalog";
import { useEffect, useState } from "react";
import { PropertyFields, readValues } from "./PropertyFields.js";
import type { ArchitectureDocument, PropertyValues } from "@systemarch/domain";
import { DefinitionStudio } from "./DefinitionStudio.js";
import { errorMessage, readCatalog } from "./api.js";
import styles from "./projects.module.css";

function defaultValue(property: Property) {
  const value = property.default;
  if (value === undefined) return "Unknown";
  if (property.type === "quantity" && property.default) {
    return `${property.default.value} ${property.default.unit}`;
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function CatalogBrowser({ document, onAdd, placementMode=false, editable=true, disabled=false }: { document?: ArchitectureDocument; onAdd?: (entry: Catalog[number],values?:PropertyValues) => void;placementMode?:boolean;editable?:boolean;disabled?:boolean }) {
  const locked=!editable||disabled;
  const [catalog, setCatalog] = useState<Catalog>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [filterOpen,setFilterOpen]=useState(false),[folded,setFolded]=useState<Record<string,boolean>>({});
  const [kindFilter,setKindFilter]=useState(""),[capabilityFilter,setCapabilityFilter]=useState("");
  const capabilities=[...new Set((catalog??[]).flatMap(e=>e.definition.capabilities))].sort();
  const [selected, setSelected] = useState("");
  const [studio,setStudio]=useState<{initial?:Definition;versioning?:boolean}>();
  const normalized = query.trim().toLowerCase();
  const groups = new Map<string, Catalog>();
  let details: Catalog[number] | undefined;
  for (const entry of catalog ?? []) {
    const { definition } = entry;
    if(kindFilter&&definition.kind!==kindFilter||capabilityFilter&&!definition.capabilities.includes(capabilityFilter))continue;
    const searchText = [definition.name, definition.category, definition.kind, definition.id,
      definition.description, ...definition.capabilities].join(" ").toLowerCase();
    if (!normalized.split(/\s+/).every((word) => searchText.includes(word))) continue;
    const group = groups.get(definition.category) ?? [];
    group.push(entry);
    groups.set(definition.category, group);
    if (`${definition.id}@${definition.version}` === selected) details = entry;
  }

  useEffect(() => {
    const controller = new AbortController();
    void readCatalog(controller.signal).then((entries) => {
      if (!controller.signal.aborted) setCatalog(entries);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure(errorMessage(error));
    });
    return () => controller.abort();
  }, [attempt]);

  return (
    <section className={styles.catalogShelf} aria-labelledby="component-catalog">
      <h2 id="component-catalog" className={styles.visuallyHidden}>Components</h2>
      {studio&&<DefinitionStudio disabled={locked} initial={studio.initial} versioning={studio.versioning} close={()=>setStudio(undefined)} saved={entry=>{setCatalog(prev=>[...(prev??[]).filter(e=>e.definition.id!==entry.definition.id||e.definition.version!==entry.definition.version),entry]);setSelected(entry.definition.id+"@"+entry.definition.version);setQuery("");setKindFilter("");setCapabilityFilter("");setStudio(undefined);}}/>}
      {failure ? (
        <><p role="alert">{failure}</p><button type="button" onClick={()=>{setFailure("");setAttempt(attempt+1);}}>Retry catalog</button></>
      ) : !catalog ? <p role="status">Loading catalog…</p> : (
        <>
          <div className={styles.catalogSearchRow}><label className={styles.catalogSearch}><UiIcon name="search" size={16}/><input aria-label="Search components" type="search" placeholder="Search components…" value={query} onChange={event=>setQuery(event.target.value)}/></label><button type="button" className={styles.filterToggle} aria-label="Filter catalog" title="Filter catalog" aria-expanded={filterOpen} onClick={()=>setFilterOpen(v=>!v)}><UiIcon name="filter" size={16}/>{(kindFilter||capabilityFilter)&&<span className={styles.filterDot}/>}</button></div>
          <div className={styles.catalogFilters} hidden={!filterOpen}><label>Type<select value={kindFilter} onChange={e=>setKindFilter(e.target.value)}><option value="">All types</option><option value="generic">Generic</option><option value="technology">Technology</option><option value="composite">Composite</option></select></label>
          <label>Capability<select value={capabilityFilter} onChange={e=>setCapabilityFilter(e.target.value)}><option value="">All capabilities</option>{capabilities.map(c=><option key={c} value={c}>{c.replaceAll("-"," ")}</option>)}</select></label></div>
          {!groups.size&&<p role="status">{catalog.length?"No definitions match your search.":"The catalog is empty."}</p>}
          <button type="button" className={styles.newComponent} disabled={locked} onClick={()=>setStudio({})}><UiIcon name="plus" size={15}/> Create your own component</button>
          <div className={styles.catalogCards}>
            {[...groups.keys()].sort((a,b)=>{const order=["Clients","Routing","Compute","Data","Messaging","Storage","Platform","Security","Delivery","Data & AI","Observability","Structure"];const rank=(x:string)=>order.includes(x)?order.indexOf(x):99;return rank(a)-rank(b)||a.localeCompare(b);}).map(category=><section key={category} className={styles.catalogCategory}>
              <h3><button type="button" aria-expanded={!folded[category]||!!normalized} onClick={()=>setFolded(v=>({...v,[category]:!v[category]}))}><UiIcon name={folded[category]&&!normalized?"right":"chevron"} size={14}/>{category}<span>{groups.get(category)?.length}</span></button></h3>
              {(!folded[category]||!!normalized)&&groups.get(category)?.map(entry=>{
                const {definition}=entry,key=`${definition.id}@${definition.version}`,active=selected===key;
                // One click adds a component, unless it needs values first.
                const quick=!locked&&!!onAdd&&!definition.properties.some(property=>property.required&&property.default===undefined);
                return <div key={key} className={styles.catalogItem} data-selected={active}>
                  <div className={styles.catalogTile}><button className={styles.catalogCard} type="button" title={quick?`${placementMode?"Place":"Add"} ${definition.name}`:`About ${definition.name}`} aria-expanded={quick?undefined:active}
                    onClick={()=>{if(quick)onAdd?.(entry,{});else setSelected(active?"":key);}}>
                    <ComponentArt definition={definition} size={62}/><strong>{definition.name}</strong>
                  </button>
                  {quick&&<button className={styles.catalogInfo} type="button" title={`About ${definition.name}`} aria-label={`About ${definition.name}`} aria-expanded={active} onClick={()=>setSelected(active?"":key)}><UiIcon name="info" size={14}/></button>}</div>
                  {active&&<div className={styles.catalogExpanded}>
                    <p className={styles.catalogDescription}>{definition.kind==="composite"?"Composite system":definition.description}</p>
                    <AddDefinition key={key} entry={entry} document={document} onAdd={onAdd} disabled={locked||!onAdd} placementMode={placementMode}/>
                    {definition.kind!=="composite"&&<div className={styles.editorActions}><button type="button" disabled={locked} title="Make your own version of this component" onClick={()=>setStudio({initial:definition})}>Customize</button>{definition.provenance.source==="custom"&&<button type="button" disabled={locked} onClick={()=>setStudio({initial:definition,versioning:true})}>New version</button>}</div>}
                    <details><summary>All details</summary>{details&&<DefinitionDetails entry={details}/>}</details>
                  </div>}
                </div>;
              })}
            </section>)}
          </div>
        </>
      )}
    </section>
  );
}

function DefinitionDetails({ entry: { definition } }: { entry: Catalog[number] }) {
  return (
    <section aria-label="Definition details">
      <h3>{definition.name}</h3>
      <p>{definition.description}</p>
      <p>{definition.provenance.source === "builtin" ? "Built-in definition" : "Custom definition"} · Read-only</p>
      <code>{definition.id}@{definition.version}</code>
      <h4>Model profiles</h4>
      <dl className={styles.identity}><dt>Structural</dt><dd>{definition.structuralProfile?.kind??"Unknown"}</dd><dt>Behavior</dt><dd>{definition.behaviorProfile?.kind??"Unknown"}</dd></dl>
      {definition.quantitativeProfile?.inputs.length?<><p>Optional quantitative inputs (user-authored assumptions, not measured performance):</p><ul>{definition.quantitativeProfile.inputs.map(i=><li key={i.propertyKey}>{i.propertyKey.replaceAll("-"," ")} · {i.unit}</li>)}</ul></>:<p>No quantitative profile inputs declared.</p>}
      <h4>Capabilities</h4>
      <ul>{definition.capabilities.map((capability) => <li key={capability}>{capability.replaceAll("-", " ")}</li>)}</ul>
      {definition.defaultInterfaces.length > 0 && <>
        <h4>Default interfaces</h4>
        <ul>{definition.defaultInterfaces.map((item) =>
          <li key={item.key}>{item.label} ({item.direction}, {item.protocol})</li>)}</ul>
      </>}
      <fieldset className={styles.form}>
        <legend>Property defaults</legend>
        {definition.properties.length ? <p>Defaults are modeling assumptions. Unknown values have no default.</p> :
          <p>This definition declares no properties.</p>}
        {definition.properties.map((property) => (
          <label key={property.key}>
            {property.label} ({property.type}{property.type === "quantity" ? `, ${property.unit}` : ""})
            <input readOnly value={defaultValue(property)} />
            <small>{property.description}{property.constraints? " Constraints: "+JSON.stringify(property.constraints):""}{property.type === "enum" ? ` Options: ${property.options.join(", ")}.` : ""}</small>
          </label>
        ))}
      </fieldset>
    </section>
  );
}

function AddDefinition({entry,document,onAdd,placementMode,disabled}:{entry:Catalog[number];document?:ArchitectureDocument;onAdd?:(entry:Catalog[number],values?:PropertyValues)=>void;placementMode:boolean;disabled:boolean}){
  const [texts,setTexts]=useState<Record<string,string>>({}),[error,setError]=useState("");
  const needs=entry.definition.properties.filter(p=>p.required&&p.default===undefined);
  return <form className={styles.scopeForm} onSubmit={e=>{e.preventDefault();if(disabled||!onAdd)return;
    const read=readValues(needs,key=>texts[key]??"");
    if(read.problem!==undefined){setError(read.problem);return;}
    setError("");onAdd(entry,read.values);
  }}>
    {needs.length>0&&<><p>Required initial values</p><PropertyFields properties={needs} text={key=>texts[key]??""} change={(key,next)=>setTexts(prev=>({...prev,[key]:next}))} document={document} disabled={disabled}/></>}
    <button className={styles.primaryAction} disabled={disabled} type="submit">{placementMode?"Place":"Add"} {entry.definition.name}</button>{error&&<p role="alert">{error}</p>}
  </form>;
}
