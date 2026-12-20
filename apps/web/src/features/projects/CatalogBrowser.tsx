import type { Catalog, Property } from "@systemarch/catalog";
import { useEffect, useState } from "react";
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

export function CatalogBrowser({ onAdd, placementMode=false }: { onAdd?: (entry: Catalog[number]) => void;placementMode?:boolean }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const normalized = query.trim().toLowerCase();
  const groups = new Map<string, Catalog>();
  let details: Catalog[number] | undefined;
  for (const entry of catalog ?? []) {
    const { definition } = entry;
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
      <h2 id="component-catalog">Component catalog</h2>
      {failure ? (
        <><p role="alert">{failure}</p><button type="button" onClick={()=>{setFailure("");setAttempt(attempt+1);}}>Retry catalog</button></>
      ) : !catalog ? <p role="status">Loading catalog…</p> : (
        <>
          <label className={styles.catalogSearch}>Search components<input type="search" placeholder="Service, gateway, database…" value={query} onChange={event=>setQuery(event.target.value)}/></label>
          {!groups.size&&<p role="status">{catalog.length?"No definitions match your search.":"The catalog is empty."}</p>}
          <div className={styles.catalogCards}>
            {[...groups.keys()].sort().map(category=><section key={category} className={styles.catalogCategory}>
              <h3>{category}</h3>
              {groups.get(category)?.map(entry=>{
                const {definition}=entry,key=`${definition.id}@${definition.version}`,active=selected===key;
                return <div key={key} className={styles.catalogItem} data-selected={active}>
                  <button className={styles.catalogCard} type="button" aria-pressed={active} onClick={()=>setSelected(active?"":key)}>
                    <span className={styles.componentGlyph} data-category={definition.category} aria-hidden="true"><i/></span>
                    <span className={styles.catalogCopy}><strong>{definition.name}</strong><small>{definition.kind==="composite"?"Composite system":definition.description}</small></span>
                  </button>
                  {active&&<div className={styles.catalogExpanded}>
                    {onAdd&&<button type="button" className={styles.primaryAction} onClick={()=>onAdd(entry)}>{placementMode?"Place":"Add"} {definition.name}</button>}
                    <details><summary>Definition details</summary>{details&&<DefinitionDetails entry={details}/>}</details>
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
            <small>{property.description}{property.type === "enum" ? ` Options: ${property.options.join(", ")}.` : ""}</small>
          </label>
        ))}
      </fieldset>
    </section>
  );
}
