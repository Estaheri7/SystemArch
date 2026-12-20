import { Background, BaseEdge, Controls, MarkerType, ReactFlow } from "@xyflow/react";
import type { Edge, EdgeProps, Node, XYPosition, NodeProps, ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { componentBlockers, nextStructuralPosition, propertyMatches, propertyValueSchema, scopePath } from "@systemarch/domain";
import type { ArchitectureDocument, Component, Definition, Property, PropertyValue, PropertyValues, Relationship, StructuralView, View } from "@systemarch/domain";
import { useEffect, useRef, useState } from "react";
import { PortEditor } from "./PortEditor.js";
import { RelationshipEditor, relationshipName } from "./RelationshipEditor.js";
import { CatalogBrowser } from "./CatalogBrowser.js";
import { InteriorAction, ScopeDeletion } from "./ScopeActions.js";
import { ScopeBreadcrumb, ScopeNavigator } from "./ScopeNavigator.js";
import { ViewManager } from "./ViewManager.js";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

type Commands = ReturnType<typeof useBranchCommands>;
import { SearchAndFilters, GroupManager, BulkSelection, TagsEditor, visibleComponents, emptyFilters, loadFilters, localSet } from "./VisualManagement.js";
import type { Filters } from "./VisualManagement.js";
import type { Group } from "@systemarch/domain";
import { InteriorBoundary } from "./BoundaryEditor.js";
import { WorldPositionEditor, RouteEditor } from "./world/WorldTools.js";
import type { WorldLink } from "./world/routes.js";
import type { DefinitionRef, WorldPosition } from "@systemarch/domain";
import { WorldCanvas } from "./world/WorldCanvas.js";

export function StructuralEditor({ commands, mode, setMode }: { commands: Commands; mode:"build"|"explore";setMode:(mode:"build"|"explore")=>void }) {
  const { working, status, dispatch } = commands;
  const document = working.state;
  const { scopes, rootScopeId } = document.semantic;
  const [placement,setPlacement] = useState<{viewId:string;name:string;category:string;definitionRef:DefinitionRef}>();
  const [filterChoices,setFilterChoices]=useState<Record<string,Filters>>({});
  const [revealed,setRevealed]=useState<{viewId:string;id:string}>();
  const [focusRequest,setFocusRequest]=useState(0);
  const [multiSelection,setMultiSelection]=useState<Record<string,string[]>>({});
  const [trail, setTrail] = useState<string[]>([]);
  const [viewChoices, setViewChoices] = useState<Record<string, string | null>>({});
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [edgeSelection, setEdgeSelection] = useState<Record<string, string>>({});
  // Undo or deletion can remove the open scope. Fall back to its nearest surviving ancestor.
  const scopeId = trail.findLast((id) => Object.hasOwn(scopes, id)) ?? rootScopeId;
  const scope = scopes[scopeId];
  const scopedViews = Object.values(document.presentation.views ?? {})
    .filter((view) => view.scopeId === scopeId).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const preferred = viewChoices[scopeId];
  const view = preferred === null ? undefined : scopedViews.find(({ id }) => id === preferred) ?? scopedViews[0];
  const selectedId = selection[scopeId] ?? "";
  const openedEdge = edgeSelection[scopeId] ?? "";
  const blocked = mode === "explore" || status.kind === "saving" || status.kind === "loading" || status.kind === "conflict" ||
    (status.kind === "error" && status.retryable);
  const components = Object.values(document.semantic.components).filter((entry) => entry.scopeId === scopeId);
  const selected = components.find(({ id }) => id === selectedId);
  const definition = document.semantic.definitions?.find(({ definition: entry }) =>
    entry.id === selected?.definitionRef.definitionId && entry.version === selected?.definitionRef.version)?.definition;
  const groups=Object.values(document.semantic.groups??{}).filter(g=>g.scopeId===scopeId);
  const filterKey=view?.id??scopeId;
  const filters=filterChoices[filterKey]??loadFilters(filterKey);
  const revealedId=revealed?.viewId===filterKey?revealed.id:undefined;
  const visible=visibleComponents(document,components,view,filters,revealedId);
  const multi=(multiSelection[scopeId]??[]).filter(id=>components.some(c=>c.id===id));
  const setMulti=(ids:string[])=>setMultiSelection(prev=>({...prev,[scopeId]:ids}));
  const changeFilters=(f:Filters)=>{setRevealed(undefined);setFilterChoices(prev=>({...prev,[filterKey]:f}));localSet("systemarch.filters."+filterKey,f);};
  const revealSearch=(c:Component)=>{
    const candidates=Object.values(document.presentation.views??{}).filter(v=>v.scopeId===c.scopeId);
    const target=candidates.find(v=>v.kind===view?.kind&&v.layoutByEntityId[c.id])??candidates.find(v=>v.layoutByEntityId[c.id])??
      candidates.find(v=>v.kind===view?.kind)??candidates[0];
    const key=target?.id??c.scopeId;enter(c.scopeId);setSelection(prev=>({...prev,[c.scopeId]:c.id}));
    if(target)setViewChoices(prev=>({...prev,[c.scopeId]:target.id}));
    setFilterChoices(prev=>({...prev,[key]:emptyFilters}));localSet("systemarch.filters."+key,emptyFilters);
    setRevealed({viewId:key,id:c.id});setFocusRequest(n=>n+1);
  };
  const unplaced = view ? components.filter(({ id }) => !view.layoutByEntityId[id]).length : 0;

  const worldLinks: WorldLink[] = view?.kind==="world" ? Object.values(document.semantic.relationships??{})
    .filter(edge=>document.semantic.components[edge.source.componentId]?.scopeId===scopeId)
    .map(edge=>({id:edge.id,source:edge.source.componentId,target:edge.target.componentId,kind:edge.kind,
      label:edge.label||relationshipName(document,edge),route:view.routeByRelationshipId?.[edge.id]})) : [];
  const activePlacement=placement?.viewId===view?.id?placement:undefined;
  const placeWorld=async(position:{x:number;y:number})=>{
    if(blocked||view?.kind!=="world"||!activePlacement)return;
    const id=crypto.randomUUID();
    const result=await dispatch({kind:"component.create",payload:{id,scopeId,viewId:view.id,definitionRef:activePlacement.definitionRef,position}});
    if(result?.state.semantic.components[id]){select(id);setPlacement(undefined);}
  };
  const moveWorld=(id:string,position:WorldPosition)=>{
    if(!blocked&&view?.kind==="world")void dispatch({kind:"view.layout",payload:{id:view.id,placements:[{componentId:id,position}]}});
  };
  function enter(id: string) {
    // Entering a just-created scope may precede the next render with its saved state.
    if (!scopes[id]) {
      setTrail([...scopePath(document, scopeId).map((entry) => entry.id), id]);
      return;
    }
    setTrail(scopePath(document, id).map((entry) => entry.id));
  }

  function enterComponent(id:string){ const child=Object.values(scopes).find(s=>s.ownerComponentId===id);if(child)enter(child.id); }

  function select(id: string) {
    setSelection((previous) => ({ ...previous, [scopeId]: id }));
    if(revealedId&&revealedId!==id)setRevealed(undefined);
  }

  function selectEdge(id: string) {
    setEdgeSelection((previous) => ({ ...previous, [scopeId]: id }));
  }

  if (!scope) return null;
  return (
    <>
      <section className={styles.surface} aria-labelledby="structural-heading">
        <h2 id="structural-heading">Structure &amp; world</h2>
        <div className={styles.editorActions} role="group" aria-label="Architecture mode">
          <button type="button" aria-pressed={mode==="build"} onClick={()=>setMode("build")}>Build</button>
          <button type="button" aria-pressed={mode==="explore"} onClick={()=>{setMode("explore");setPlacement(undefined);}}>Explore</button>
        </div>
        {mode==="explore"&&<p role="status">Explore mode: architecture editing is disabled.</p>}
        <ScopeBreadcrumb document={document} scopeId={scopeId} enter={enter} />
        <InteriorBoundary document={document} scopeId={scopeId} select={select}/>
        <ViewManager key={scopeId} scope={scope} views={scopedViews} active={view} commands={commands} blocked={blocked}
          choose={(id) => {setPlacement(undefined);setViewChoices((previous) => ({ ...previous, [scopeId]: id }));}} />
        <SearchAndFilters document={document} components={components} filters={filters} setFilters={changeFilters} reveal={revealSearch}/>
        {visible.length!==components.length&&<p role="status">{components.length-visible.length} components hidden by filters or collapsed groups. Navigator still lists all.</p>}
        {selected&&(!visible.some(c=>c.id===selected.id)||view&&!view.layoutByEntityId[selected.id])&&
          <div className={styles.editorActions}><p role="status">Selected component is hidden or unplaced in this view.</p>
            <button type="button" onClick={()=>revealSearch(selected)}>Reveal selected</button></div>}
        {view && <>
          {unplaced > 0 && <div className={styles.editorActions}>
            <p role="status">{unplaced} {unplaced === 1 ? "component has" : "components have"} no placement in this view.</p>
            <button type="button" disabled={blocked}
              onClick={() => { void dispatch({ kind: "view.reveal", payload: { id: view.id } }); }}>Place unplaced components</button>
          </div>}
          {view.kind === "world" ? <WorldCanvas key={view.id} view={view} components={visible} document={document} groups={groups} multi={multi} focusRequest={focusRequest}
            selectedId={selectedId} select={(id,additive)=>{select(id);if(additive)setMulti(multi.includes(id)?multi.filter(value=>value!==id):[...multi,id]);}} enter={enterComponent} build={!blocked} placement={activePlacement}
            place={placeWorld} move={moveWorld} cancel={()=>setPlacement(undefined)} links={worldLinks} selectedEdge={openedEdge} fallback={<StructuralCanvas view={{ ...view, kind: "structural",
              layoutByEntityId: Object.fromEntries(Object.entries(view.layoutByEntityId).map(([id, p]) => [id, { x: p.x * 115, y: p.y * 65 }])) }}
              components={visible} groups={groups} multi={multi} focusRequest={focusRequest} selectedId={selectedId} select={select} document={document} openedEdge={openedEdge}
              selectEdge={selectEdge} enter={enterComponent} blocked move={async () => undefined} />} /> :
          <StructuralCanvas key={view.id} view={view} components={visible} groups={groups} multi={multi} focusRequest={focusRequest} selectedId={selectedId} select={select}
            document={document} openedEdge={openedEdge} selectEdge={selectEdge}
            enter={enterComponent} blocked={blocked} move={(id, position) => dispatch({
              kind: "component.move", payload: { id, viewId: view.id, position },
            })} />}
        </>}
        <GroupManager key={scopeId} groups={groups} components={components} view={view} scopeId={scopeId} commands={commands} blocked={blocked} selectedIds={multi} selectIds={setMulti}/>
        <BulkSelection key={scopeId} components={components} ids={multi} setIds={setMulti} view={view} commands={commands} blocked={blocked}/>
        <div className={styles.modelGrid}>
          <div>
            <ScopeNavigator document={document} scopeId={scopeId} selectedId={selected?.id} enter={enter}
              select={(component) => {
                enter(component.scopeId);
                setSelection((previous) => ({ ...previous, [component.scopeId]: component.id }));
              }} />
            {scopeId !== rootScopeId && <ScopeDeletion key={scopeId} scope={scope} commands={commands} blocked={blocked} />}
          </div>
          {selected && <ComponentInspector key={selected.id} component={selected} definition={definition}
            view={view} commands={commands} blocked={blocked} enter={enter} />}
        </div>
        {view?.kind==="world"&&<RouteEditor view={view} links={worldLinks} selected={openedEdge} choose={selectEdge} commands={commands} blocked={blocked}/> }
        <RelationshipEditor key={scopeId} scopeId={scopeId} commands={commands} components={components}
          selectedId={selectedId} openedEdge={openedEdge} setOpenedEdge={selectEdge} selectComponent={select} blocked={blocked} />
        {status.kind === "saving" && <p role="status">Saving…</p>}
        {status.kind === "saved" && <p role="status">{status.message}</p>}
        {(status.kind === "error" || status.kind === "conflict") && <p role="alert">{status.message}</p>}
        {status.kind === "error" && status.retryable && <button type="button" disabled={mode==="explore"} onClick={() => { void commands.retry(); }}>
          Retry same command
        </button>}
        {(status.kind === "conflict" || (status.kind === "error" && status.retryable)) &&
          <button type="button" onClick={() => { void commands.refresh(); }}>Load latest version</button>}
        <div className={styles.editorActions}>
          <button type="button" disabled={blocked || !working.history.canUndo}
            onClick={() => { void dispatch({ kind: "undo", payload: {} }); }}>Undo</button>
          <button type="button" disabled={blocked || !working.history.canRedo}
            onClick={() => { void dispatch({ kind: "redo", payload: {} }); }}>Redo</button>
        </div>
      </section>
      <CatalogBrowser onAdd={view && !blocked ? async ({ definition: entry }) => {
        if(view.kind==="world"){setPlacement({viewId:view.id,name:entry.name,category:entry.category,
          definitionRef:{definitionId:entry.id,version:entry.version}});return;}
        const id = crypto.randomUUID();
        const result = await dispatch({ kind: "component.create", payload: {
          id, scopeId: view.scopeId, viewId: view.id, position: nextStructuralPosition(view.layoutByEntityId),
          definitionRef: { definitionId: entry.id, version: entry.version },
        } });
        if (result?.state.semantic.components[id]) select(id);
      } : undefined} />
    </>
  );
}

const edgeStyles = {
  request: { label: "Calls / routes to", color: "#15599c", dash: undefined },
  message: { label: "Publishes / consumes", color: "#783c99", dash: "8 4" },
  data: { label: "Reads / writes", color: "#116a55", dash: "2 4" },
  dependency: { label: "Dependencies / other links", color: "#394c5f", dash: "11 4 2 4" },
};

function edgeStyle(kind: Relationship["kind"]) {
  switch (kind) {
    case "calls":
    case "routes-to": return edgeStyles.request;
    case "publishes":
    case "consumes": return edgeStyles.message;
    case "reads":
    case "writes": return edgeStyles.data;
    default: return edgeStyles.dependency;
  }
}

function OffsetEdge({ id, sourceX, sourceY, targetX, targetY, data, label, style, markerEnd }: EdgeProps) {
  const offset = Number(data?.offset ?? 0);
  const x = (sourceX + targetX) / 2 + offset;
  const y = (sourceY + targetY) / 2;
  const control = Math.max(34, Math.abs(targetY - sourceY) / 3);
  const path = `M ${sourceX},${sourceY} C ${x},${sourceY + control} ${x},${y} ${x},${y} S ${x},${targetY - control} ${targetX},${targetY}`;
  return <BaseEdge id={id} path={path} label={label} labelX={x} labelY={y} style={style} markerEnd={markerEnd} />;
}

const edgeTypes = { offset: OffsetEdge };
function GroupAnnotation({data}:NodeProps){return <div className={styles.groupAnnotation}>{String(data.label)}</div>;}
const nodeTypes={groupAnnotation:GroupAnnotation};

function StructuralCanvas({ view, components, selectedId, select, blocked, move, document, openedEdge, selectEdge, enter, groups, multi, focusRequest }: {
  view: StructuralView; components: Component[]; selectedId: string; select: (id: string) => void; blocked: boolean;
  document: ArchitectureDocument; openedEdge: string; selectEdge: (id: string) => void;
  enter: (id:string)=>void; groups:Group[];multi:string[];focusRequest:number;
  move: (id: string, position: XYPosition) => ReturnType<Commands["dispatch"]>;
}) {
  const instance=useRef<ReactFlowInstance<Node,Edge>|null>(null);
  const [initialized,setInitialized]=useState(false);
  const fitted=useRef(0);
  useEffect(()=>{if(focusRequest&&focusRequest!==fitted.current&&initialized&&selectedId){
    fitted.current=focusRequest;void instance.current?.fitView({nodes:[{id:selectedId}],maxZoom:1.5,padding:.4});
  }},[focusRequest,initialized,selectedId]);
  const [drag, setDrag] = useState<{ id: string; position: XYPosition }>();
  const nodes: Node[] = components.flatMap((component) => {
    const saved = view.layoutByEntityId[component.id];
    if (!saved) return [];
    return [{ id: component.id, position: drag?.id === component.id ? drag.position : saved,
      data: { label: component.name }, selected: component.id === selectedId, className: multi.includes(component.id) ? styles.multiSelected : undefined }];
  });
  const visible = new Set(nodes.map(({ id }) => id));
  const annotations:Node[]=groups.flatMap(g=>{
    const points=g.memberIds.flatMap(id=>view.layoutByEntityId[id]?[view.layoutByEntityId[id]!]:[]);
    if(!points.length)return [];
    const minX=Math.min(...points.map(p=>p.x))-20,maxX=Math.max(...points.map(p=>p.x))+180;
    const minY=Math.min(...points.map(p=>p.y))-38,maxY=Math.max(...points.map(p=>p.y))+65;
    return [{id:"group:"+g.id,type:"groupAnnotation",position:{x:minX,y:minY},data:{label:g.name+(view.groupStateById?.[g.id]?.collapsed?" (collapsed)":"")},
      style:{width:maxX-minX,height:maxY-minY,pointerEvents:"none"},draggable:false,selectable:false,connectable:false,zIndex:-1}];
  });
  const allEdges = Object.values(document.semantic.relationships ?? {})
    .filter(({ source, target }) => visible.has(source.componentId) && visible.has(target.componentId));
  const pairKey = ({ source, target }: Relationship) => [source.componentId, target.componentId].sort().join("/");
  const edgeGroups = new Map<string, Relationship[]>();
  for (const edge of allEdges) {
    const key = pairKey(edge);
    const group = edgeGroups.get(key);
    if (group) group.push(edge);
    else edgeGroups.set(key, [edge]);
  }
  const edges: Edge[] = [...edgeGroups.values()].flatMap((group) => group.map((edge, index) => {
    const loop = edge.source.componentId === edge.target.componentId;
    const offset = loop ? 100 + index * 36 : (index - (group.length - 1) / 2) * 55;
    const appearance = edgeStyle(edge.kind);
    return {
      id: edge.id, source: edge.source.componentId, target: edge.target.componentId,
      type: loop || group.length > 1 ? "offset" : "smoothstep", data: { offset }, selected: openedEdge === edge.id, label: edge.label || relationshipName(document, edge),
      style: { stroke: appearance.color, strokeDasharray: appearance.dash,
        strokeWidth: openedEdge === edge.id ? 4 : 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: appearance.color },
    };
  }));
  return (
    <>
      <ul className={styles.edgeLegend} aria-label="Relationship legend">
        {Object.values(edgeStyles).map((entry) => <li key={entry.label}>
          <svg width="26" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="26" y2="5" stroke={entry.color} strokeWidth="2"
              strokeDasharray={entry.dash} />
          </svg>
          {entry.label}
        </li>)}
      </ul>
      <div className={styles.structuralCanvas} aria-label="Structural canvas">
        <ReactFlow nodes={[...annotations,...nodes]} edges={edges} edgeTypes={edgeTypes} nodeTypes={nodeTypes} onInit={i=>{instance.current=i;setInitialized(true);}} fitView nodesDraggable={!blocked} nodesConnectable={false}
          deleteKeyCode={null} multiSelectionKeyCode={null} disableKeyboardA11y
          onEdgeClick={(_event, edge) => selectEdge(edge.id)}
          onNodeClick={(_event, node) => {if(node.type!=="groupAnnotation")select(node.id);}}
          onNodeDoubleClick={(_event,node)=>enter(node.id)}
          onNodeDragStart={(_event, node) => select(node.id)}
          onNodeDrag={(_event, node) => setDrag({ id: node.id, position: node.position })}
          onNodeDragStop={async (_event, node) => {
            try {
              const saved = view.layoutByEntityId[node.id];
              if (saved && (saved.x !== node.position.x || saved.y !== node.position.y)) {
                await move(node.id, node.position);
              }
            } finally {
              setDrag(undefined);
            }
          }}>
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </>
  );
}

function formatValue(value: PropertyValue | undefined) {
  return value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
}

function parseValue(property: Property, text: string): PropertyValue | undefined {
  if (text === "") return undefined;
  switch (property.type) {
    case "number":
    case "integer": return text.trim() ? Number(text) : NaN;
    case "quantity": return { value: text.trim() ? Number(text) : NaN, unit: property.unit };
    case "boolean": return text === "true";
    case "list":
    case "reference": return propertyValueSchema.parse(JSON.parse(text));
    default: return text;
  }
}

function ComponentInspector({ component, definition, view, commands, blocked, enter }: {
  component: Component; definition?: Definition; view?: View; commands: Commands; blocked: boolean;
  enter: (id: string) => void;
}) {
  const [draftName, setDraftName] = useState<string>();
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState("");
  const properties = definition?.properties ?? [];
  const name = draftName ?? component.name;
  const blockers = componentBlockers(commands.working.state, component.id);
  const ports = Object.values(commands.working.state.semantic.interfaces ?? {})
    .filter((entry) => entry.ownerComponentId === component.id);

  function inputValue(property: Property) {
    const value = component.values?.[property.key];
    const saved = property.type === "quantity" && value && typeof value === "object" && "unit" in value
      ? String(value.value) : formatValue(value);
    return draftValues[property.key] ?? saved;
  }

  return (
    <section aria-label="Component inspector">
      <h3>{component.name}</h3>
      <dl className={styles.identity}>
        <dt>Component ID</dt><dd><code>{component.id}</code></dd>
        <dt>Definition</dt><dd><code>{component.definitionRef.definitionId}@{component.definitionRef.version}</code></dd>
      </dl>
      <TagsEditor key={JSON.stringify(component.tags??[])} component={component} commands={commands} blocked={blocked}/>
      <InteriorAction component={component} commands={commands} blocked={blocked} enter={enter} />
      <PortEditor componentId={component.id} commands={commands} blocked={blocked} />
      <form className={styles.scopeForm} onSubmit={async (event) => {
        event.preventDefault();
        setError("");
        const values: PropertyValues = {};
        for (const property of properties) {
          try {
            const value = parseValue(property, inputValue(property));
            if (value === undefined && !property.required) continue;
            if (value === undefined || !propertyMatches(property, value)) throw new Error();
            values[property.key] = value;
          } catch {
            setError(`Enter a valid ${property.type} for ${property.label}.`);
            return;
          }
        }
        const result = await commands.dispatch({ kind: "component.update", payload: { id: component.id, name: name.trim(), values } });
        if (result) { setDraftName(undefined); setDraftValues({}); }
      }}>
        <label>Name <input value={name} required maxLength={256} disabled={blocked}
          onChange={(event) => setDraftName(event.target.value)} /></label>
        {properties.map((property) => {
          const value = inputValue(property);
          const change = (text: string) => setDraftValues((current) => ({ ...current, [property.key]: text }));
          return <label key={property.key}>
            {property.label} ({property.type === "quantity" ? property.unit : property.type})
            {property.type === "enum" || property.type === "boolean" ?
              <select value={value} required={property.required} disabled={blocked} onChange={(event) => change(event.target.value)}>
                <option value="">Unknown</option>
                {(property.type === "enum" ? property.options : ["true", "false"]).map((option) =>
                  <option value={option} key={option}>{option}</option>)}
              </select> :
              <input value={value} placeholder="Unknown" required={property.required} disabled={blocked}
                onChange={(event) => change(event.target.value)} />}
            <small>{property.description}</small>
          </label>;
        })}
        {error && <p role="alert">{error}</p>}
        <div className={styles.editorActions}>
          <button type="submit" disabled={blocked || !name.trim() ||
            (draftName === undefined && Object.keys(draftValues).length === 0)}>Apply component edit</button>
          <button type="button" disabled={blocked} onClick={() => {
            setDraftName(undefined); setDraftValues({}); setError("");
          }}>Reset fields</button>
        </div>
      </form>
      {view?.kind==="world"&&<WorldPositionEditor key={view.id} view={view} id={component.id} commands={commands} blocked={blocked}/>}
      {view?.kind === "structural" && <PositionEditor key={view.id} componentId={component.id} view={view} commands={commands} blocked={blocked} />}
      <button type="button" disabled={blocked} onClick={() => setPreview(!preview)}>
        {preview ? "Cancel delete" : "Preview delete"}
      </button>
      {preview && <section aria-label="Delete preview">
        {blockers.length > 0 ? <ul>{blockers.map((blocker, index) => <li key={index}>{blocker}</li>)}</ul> :
          <p>Delete {component.name}, its {ports.length} interfaces, placements, and group memberships? Group annotations remain. Undo can restore them.</p>}
        <button type="button" disabled={blocked || blockers.length > 0} onClick={() => {
          void commands.dispatch({ kind: "component.delete", payload: { id: component.id } });
        }}>Confirm delete</button>
      </section>}
    </section>
  );
}


function PositionEditor({ componentId, view, commands, blocked }: {
  componentId: string; view: StructuralView; commands: Commands; blocked: boolean;
}) {
  const [draftPoint, setDraftPoint] = useState<{ x: string; y: string }>();
  const point = view.layoutByEntityId[componentId];
  const suggested = point ?? nextStructuralPosition(view.layoutByEntityId);
  const coordinates = draftPoint ?? { x: String(suggested.x), y: String(suggested.y) };
  return <form className={styles.form} onSubmit={async (event) => {
    event.preventDefault();
    const result = await commands.dispatch({ kind: "component.move", payload: {
      id: componentId, viewId: view.id, position: { x: Number(coordinates.x), y: Number(coordinates.y) },
    } });
    if (result) setDraftPoint(undefined);
  }}>
    {(["x", "y"] as const).map((axis) => <label key={axis}>{axis.toUpperCase()} position
      <input type="number" step="any" min={-1000000} max={1000000} required disabled={blocked}
        value={coordinates[axis]} onChange={(event) => setDraftPoint({ ...coordinates, [axis]: event.target.value })} />
    </label>)}
    <button type="submit" disabled={blocked || !!point && !draftPoint}>{point ? "Move component" : "Place component"}</button>
  </form>;
}
