import { CompositeCapture } from "./CompositeCapture.js";
import { UpgradeEditor } from "./UpgradeEditor.js";
import { Background, BackgroundVariant, BaseEdge, Handle, MarkerType, MiniMap, Position, ReactFlow } from "@xyflow/react";
import type { Edge, EdgeProps, Node, XYPosition, NodeProps, ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { completeViewLayout, componentBlockers, nextStructuralPosition, propertyMatches, propertyValueSchema, scopePath } from "@systemarch/domain";
import type { ArchitectureDocument, Component, Definition, Property, PropertyValue, PropertyValues, Relationship, StructuralView, View } from "@systemarch/domain";
import { useEffect, useMemo, useRef, useState } from "react";
import { PortEditor } from "./PortEditor.js";
import { RelationshipEditor, relationshipName } from "./RelationshipEditor.js";
import { CatalogBrowser } from "./CatalogBrowser.js";
import { InteriorAction, ScopeDeletion } from "./ScopeActions.js";
import { ScopeBreadcrumb, ScopeNavigator } from "./ScopeNavigator.js";
import { ViewManager } from "./ViewManager.js";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

type Commands = ReturnType<typeof useBranchCommands>;
import { SearchAndFilters, GroupManager, BulkSelection, TagsEditor, visibleComponents, definitionOf, emptyFilters, loadFilters, localSet } from "./VisualManagement.js";
import type { Filters } from "./VisualManagement.js";
import type { Group } from "@systemarch/domain";
import { InteriorBoundary } from "./BoundaryEditor.js";
import { WorldPositionEditor, RouteEditor } from "./world/WorldTools.js";
import type { WorldLink } from "./world/routes.js";
import type { DefinitionRef, WorldPosition } from "@systemarch/domain";
import { WorldCanvas } from "./world/WorldCanvas.js";

export function StructuralEditor({ commands, mode }: { commands: Commands; mode:"build"|"explore" }) {
  const { working, status, dispatch } = commands;
  const document = working.state;
  const { scopes, rootScopeId } = document.semantic;
  const [placement,setPlacement] = useState<{viewId:string;name:string;category:string;definitionRef:DefinitionRef;values?:PropertyValues}>();
  const [catalogRevision,setCatalogRevision]=useState(0);
  const [leftPanel,setLeftPanel]=useState<"catalog"|"navigator">("catalog");
  const [rightPanel,setRightPanel]=useState<"component"|"links"|"groups">("component");
  const [viewMenu,setViewMenu]=useState(false);
  useEffect(()=>{if(mode==="explore")setPlacement(undefined);},[mode]);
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
  const savedView = preferred === null ? undefined : scopedViews.find(({ id }) => id === preferred) ?? scopedViews.find(v=>v.kind==="world") ?? scopedViews[0];
  const view = useMemo(()=>savedView?completeViewLayout(document,savedView):undefined,[document,savedView]);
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
    const target=candidates.find(v=>v.id===view?.id)??candidates.find(v=>v.kind===view?.kind)??candidates[0];
    const key=target?.id??c.scopeId;enter(c.scopeId);setRightPanel("component");setSelection(prev=>({...prev,[c.scopeId]:c.id}));
    if(target)setViewChoices(prev=>({...prev,[c.scopeId]:target.id}));
    setFilterChoices(prev=>({...prev,[key]:emptyFilters}));localSet("systemarch.filters."+key,emptyFilters);
    setRevealed({viewId:key,id:c.id});setFocusRequest(n=>n+1);
  };
  const autoPlaced = savedView ? components.filter(({ id }) => !savedView.layoutByEntityId[id]).length : 0;

  const worldLinks: WorldLink[] = view?.kind==="world" ? Object.values(document.semantic.relationships??{})
    .filter(edge=>document.semantic.components[edge.source.componentId]?.scopeId===scopeId)
    .map(edge=>({id:edge.id,source:edge.source.componentId,target:edge.target.componentId,kind:edge.kind,
      label:edge.label||relationshipName(document,edge),route:view.routeByRelationshipId?.[edge.id]})) : [];
  const activePlacement=placement?.viewId===view?.id?placement:undefined;
  const placeWorld=async(position:{x:number;y:number})=>{
    if(blocked||view?.kind!=="world"||!activePlacement)return;
    const id=crypto.randomUUID();
    const result=await dispatch({kind:"component.create",payload:{id,scopeId,viewId:view.id,definitionRef:activePlacement.definitionRef,position,values:activePlacement.values}});
    if(result?.state.semantic.components[id]){select(id);setPlacement(undefined);}
  };
  const moveWorld=(id:string,position:WorldPosition)=>{
    if(!blocked&&view?.kind==="world")void dispatch({kind:"view.layout",payload:{id:view.id,placements:[{componentId:id,position}]}});
  };
  function enter(id: string) {
    setPlacement(undefined);setViewMenu(false);
    // Entering a just-created scope may precede the next render with its saved state.
    if (!scopes[id]) {
      setTrail([...scopePath(document, scopeId).map((entry) => entry.id), id]);
      return;
    }
    setTrail(scopePath(document, id).map((entry) => entry.id));
  }

  function enterComponent(id:string){ const child=Object.values(scopes).find(s=>s.ownerComponentId===id);if(child)enter(child.id); }

  function select(id: string) {
    setRightPanel("component");
    setSelection((previous) => ({ ...previous, [scopeId]: id }));
    if(revealedId&&revealedId!==id)setRevealed(undefined);
  }

  function selectEdge(id: string) {
    setRightPanel("links");
    setEdgeSelection((previous) => ({ ...previous, [scopeId]: id }));
  }

  if (!scope) return null;
  const chooseView=(id:string|null)=>{setPlacement(undefined);setViewChoices(previous=>({...previous,[scopeId]:id}));setViewMenu(false);};
  const openKind=async(kind:View["kind"])=>{
    const saved=view?.kind===kind?view:scopedViews.find(v=>v.kind===kind);
    if(saved){chooseView(saved.id);return;}
    if(blocked)return;
    const id=crypto.randomUUID();
    const result=await dispatch({kind:"view.create",payload:{id,scopeId,kind,name:kind==="world"?"World":"Structure"}});
    if(result?.state.presentation.views?.[id])chooseView(id);
  };
  const connections=Object.values(document.semantic.relationships??{}).filter(edge=>document.semantic.components[edge.source.componentId]?.scopeId===scopeId).length;
  const parentScope=scope.ownerComponentId?document.semantic.components[scope.ownerComponentId]?.scopeId:undefined;
  const selectedInterior=selected&&Object.values(scopes).find(s=>s.ownerComponentId===selected.id);
  return (
    <div className={styles.workbenchGrid} aria-label="Architecture workbench">
      <aside className={styles.leftRail} aria-label="Catalog and navigation">
        <div className={styles.railHeading}><h2>Workspace</h2><small>{components.length} components</small></div>
        <div className={styles.railTabs} role="group" aria-label="Left panel">
          <button type="button" aria-pressed={leftPanel==="catalog"} onClick={()=>setLeftPanel("catalog")}>Catalog</button>
          <button type="button" aria-pressed={leftPanel==="navigator"} onClick={()=>setLeftPanel("navigator")}>Navigator</button>
        </div>
        <div className={styles.railScroll}>
          <div hidden={leftPanel!=="catalog"}>
            <CatalogBrowser key={catalogRevision} placementMode={view?.kind==="world"} onAdd={view&&!blocked ? async ({definition:entry},values)=>{
              if(view.kind==="world"){setPlacement({viewId:view.id,name:entry.name,category:entry.category,definitionRef:{definitionId:entry.id,version:entry.version},values});return;}
              const id=crypto.randomUUID();
              const result=await dispatch({kind:"component.create",payload:{id,scopeId:view.scopeId,viewId:view.id,position:nextStructuralPosition(view.layoutByEntityId),definitionRef:{definitionId:entry.id,version:entry.version},values}});
              if(result?.state.semantic.components[id])select(id);
            }:undefined}/>
            {!view&&<p className={styles.railNote}>Create a World or Diagram view to add components.</p>}
            {mode==="explore"&&<p className={styles.railNote}>Switch to Build to place components.</p>}
          </div>
          <div hidden={leftPanel!=="navigator"}>
            <SearchAndFilters document={document} components={components} filters={filters} setFilters={changeFilters} reveal={revealSearch}/>
            <ScopeNavigator document={document} scopeId={scopeId} selectedId={selected?.id} enter={enter}
              select={component=>{enter(component.scopeId);setRightPanel("component");setSelection(previous=>({...previous,[component.scopeId]:component.id}));}}/>
            {scopeId!==rootScopeId&&<ScopeDeletion key={scopeId} scope={scope} commands={commands} blocked={blocked}/>}
          </div>
        </div>
        <div className={styles.railFooter}>{view?.kind==="world"?"Choose a component and place it on the grid.":"Select a catalog definition to inspect its details."}</div>
      </aside>
      <section className={styles.centerStage} aria-label="Architecture canvas">
        <div className={styles.sceneHeader}>
          <ScopeBreadcrumb document={document} scopeId={scopeId} enter={enter}/>
          <div className={styles.sceneTabs} role="group" aria-label="Representation">
            <button type="button" aria-pressed={view?.kind==="world"} disabled={blocked&&!scopedViews.some(v=>v.kind==="world")} onClick={()=>void openKind("world")}>◈ World</button>
            <button type="button" aria-pressed={view?.kind==="structural"} disabled={blocked&&!scopedViews.some(v=>v.kind==="structural")} onClick={()=>void openKind("structural")}>▤ Diagram</button>
            <button type="button" aria-expanded={viewMenu} onClick={()=>setViewMenu(!viewMenu)}>Views ▾</button>
          </div>
        </div>
        {viewMenu&&<div className={styles.viewsMenu}>
          <ViewManager key={scopeId} scope={scope} views={scopedViews} active={view} commands={commands} blocked={blocked} choose={chooseView}/>
          <button type="button" onClick={()=>setViewMenu(false)}>Done</button>
        </div>}
        {(visible.length!==components.length||autoPlaced>0)&&<div className={styles.sceneNotice} role="status">
          {visible.length!==components.length&&<span>{components.length-visible.length} hidden by filters or groups</span>}
          {selected&&!visible.some(c=>c.id===selected.id)&&<button type="button" onClick={()=>revealSearch(selected)}>Reveal selected</button>}
          {autoPlaced>0&&view&&<><span>{autoPlaced} automatically positioned</span>{mode==="build"&&<button type="button" disabled={blocked} onClick={()=>void dispatch({kind:"view.reveal",payload:{id:view.id}})}>Save layout</button>}</>}
          {visible.length!==components.length&&<button type="button" onClick={()=>setLeftPanel("navigator")}>Navigator</button>}
        </div>}
        <div className={styles.canvasArea}>
          {view?.kind==="world" ? <WorldCanvas key={view.id} view={view} components={visible} document={document} groups={groups} multi={multi} focusRequest={focusRequest}
            selectedId={selectedId} select={(id,additive)=>{select(id);if(additive)setMulti(multi.includes(id)?multi.filter(value=>value!==id):[...multi,id]);}}
            enter={enterComponent} build={!blocked} placement={activePlacement} place={placeWorld} move={moveWorld} cancel={()=>setPlacement(undefined)} links={worldLinks} selectedEdge={openedEdge}
            fallback={<StructuralCanvas view={{...view,kind:"structural",layoutByEntityId:Object.fromEntries(Object.entries(view.layoutByEntityId).map(([id,p])=>[id,{x:p.x*210,y:p.y*95}]))}}
              components={visible} groups={groups} multi={multi} focusRequest={focusRequest} selectedId={selectedId} select={select} document={document} openedEdge={openedEdge}
              selectEdge={selectEdge} enter={enterComponent} blocked={true} move={async()=>undefined}/>}
            /> : view?.kind==="structural" ? <StructuralCanvas key={view.id} view={view} components={visible} groups={groups} multi={multi} focusRequest={focusRequest} selectedId={selectedId}
              select={select} document={document} openedEdge={openedEdge} selectEdge={selectEdge} enter={enterComponent} blocked={blocked}
              move={(id,position)=>dispatch({kind:"component.move",payload:{id,viewId:view.id,position}})}/>
            : <div className={styles.emptyStage}>
                <div className={styles.emptyIsland} aria-hidden="true"/>
                <h2>{scopedViews.length?"Open an architecture view":"Start building your architecture"}</h2>
                <p>{scopedViews.length?"Choose a saved view or create an independent arrangement.":"Create a spatial view of this scope, then place components from the catalog."}</p>
                <div className={styles.editorActions}>
                  <button className={styles.primaryAction} type="button" disabled={blocked&&!scopedViews.some(v=>v.kind==="world")} onClick={()=>void openKind("world")}>{scopedViews.some(v=>v.kind==="world")?"Open World":"Create world"}</button>
                  <button type="button" disabled={blocked&&!scopedViews.some(v=>v.kind==="structural")} onClick={()=>void openKind("structural")}>{scopedViews.some(v=>v.kind==="structural")?"Open Diagram":"Create diagram"}</button>
                </div>
                {mode==="explore"&&!scopedViews.length&&<p>Switch to Build to create a view.</p>}
              </div>}
        </div>
        {(status.kind==="error"||status.kind==="conflict")&&<div className={styles.commandError} role="alert">
          <span>{status.message}</span>
          {status.kind==="error"&&status.retryable&&<button type="button" disabled={mode==="explore"} onClick={()=>void commands.retry()}>Retry</button>}
          {(status.kind==="conflict"||(status.kind==="error"&&status.retryable))&&<button type="button" onClick={()=>void commands.refresh()}>Load latest</button>}
        </div>}
        <div className={styles.sceneFooter}>
          <button type="button" onClick={()=>{setPlacement(undefined);setRightPanel("component");}}>↖ Select</button>
          <button type="button" disabled={blocked||components.length===0} onClick={()=>{setPlacement(undefined);selectEdge("new");}}>⇢ Connect</button>
          <button type="button" disabled={!selectedInterior} onClick={()=>selectedInterior&&enter(selectedInterior.id)}>↳ Enter component</button>
          <button type="button" disabled={!parentScope} onClick={()=>parentScope&&enter(parentScope)}>↑ Parent</button>
          <div className={styles.footerSpacer}/>
          <button type="button" disabled={blocked||!working.history.canUndo} onClick={()=>void dispatch({kind:"undo",payload:{}})}>Undo</button>
          <button type="button" disabled={blocked||!working.history.canRedo} onClick={()=>void dispatch({kind:"redo",payload:{}})}>Redo</button>
        </div>
        <div className={styles.statusBar}><span>{components.length} components · {connections} relationships</span><span>{view?.name??"No active view"} · {mode==="explore"?"Read-only":"Build"}</span><span>Working v{working.workingVersion}</span></div>
      </section>
      <aside className={styles.rightRail} aria-label="Architecture inspector">
        <div className={styles.railHeading}><h2>Inspector</h2><small>{selected?selected.name:"No selection"}</small></div>
        <div className={styles.railTabs} role="group" aria-label="Inspector tab">
          <button type="button" aria-pressed={rightPanel==="component"} onClick={()=>setRightPanel("component")}>Component</button>
          <button type="button" aria-pressed={rightPanel==="links"} onClick={()=>setRightPanel("links")}>Connections</button>
          <button type="button" aria-pressed={rightPanel==="groups"} onClick={()=>setRightPanel("groups")}>Groups</button>
        </div>
        <div className={styles.railScroll}>
          <div hidden={rightPanel!=="component"}>
            <InteriorBoundary document={document} scopeId={scopeId} select={select}/>
            {selected ? <ComponentInspector key={selected.id} component={selected} definition={definition} view={view} commands={commands} blocked={blocked} enter={enter} onCatalogSaved={()=>{setCatalogRevision(n=>n+1);setLeftPanel("catalog");}}/>
              :<div className={styles.inspectorEmpty}><span aria-hidden="true">◈</span><h3>No component selected</h3><p>Select a building on the canvas or a component in Navigator to inspect its properties, ports and layout.</p></div>}
          </div>
          <div hidden={rightPanel!=="links"}>
            <RelationshipEditor key={scopeId} scopeId={scopeId} commands={commands} components={components} selectedId={selectedId} openedEdge={openedEdge} setOpenedEdge={selectEdge} selectComponent={select} blocked={blocked}/>
            {view?.kind==="world"&&<RouteEditor view={view} links={worldLinks} selected={openedEdge} choose={selectEdge} commands={commands} blocked={blocked}/>}
          </div>
          <div hidden={rightPanel!=="groups"}>
            <GroupManager key={scopeId} groups={groups} components={components} view={view} scopeId={scopeId} commands={commands} blocked={blocked} selectedIds={multi} selectIds={setMulti}/>
            <BulkSelection key={scopeId} components={components} ids={multi} setIds={setMulti} view={view} commands={commands} blocked={blocked}/>
          </div>
        </div>
      </aside>
    </div>
  );
}

const edgeStyles = {
  request: { label: "Calls / routes to", color: "#71c8ff", dash: undefined },
  message: { label: "Publishes / consumes", color: "#f5b2ff", dash: "8 4" },
  data: { label: "Reads / writes", color: "#9af5bb", dash: "2 4" },
  dependency: { label: "Dependencies / other links", color: "#ffd18a", dash: "11 4 2 4" },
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

const sideVector = (position:Position):XYPosition => ({
  x: position===Position.Right?1:position===Position.Left?-1:0,
  y: position===Position.Bottom?1:position===Position.Top?-1:0,
});

function OffsetEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, label, style, markerEnd }: EdgeProps) {
  const offset = Number(data?.offset ?? 0);
  const a=sideVector(sourcePosition), b=sideVector(targetPosition);
  const reach=Math.max(40,Math.hypot(targetX-sourceX,targetY-sourceY)*.32);
  const shiftX=Math.abs(a.x) ? 0 : offset, shiftY=Math.abs(a.x) ? offset : 0;
  const c1={x:sourceX+a.x*reach+shiftX,y:sourceY+a.y*reach+shiftY};
  const c2={x:targetX+b.x*reach+shiftX,y:targetY+b.y*reach+shiftY};
  const x=(sourceX+3*c1.x+3*c2.x+targetX)/8,y=(sourceY+3*c1.y+3*c2.y+targetY)/8;
  return <BaseEdge id={id} path={`M ${sourceX},${sourceY} C ${c1.x},${c1.y} ${c2.x},${c2.y} ${targetX},${targetY}`}
    label={label} labelX={x} labelY={y} style={style} markerEnd={markerEnd}
    labelStyle={{fill:"#e5f1f3",fontSize:10}} labelBgStyle={{fill:"#213540",fillOpacity:.96}} />;
}

const edgeTypes = { offset: OffsetEdge };
function GroupAnnotation({data}:NodeProps){return <div className={styles.groupAnnotation}>{String(data.label)}</div>;}
const sides=[Position.Top,Position.Right,Position.Bottom,Position.Left] as const;
function DiagramComponent({data,selected}:NodeProps){
  return <div className={styles.diagramNode} data-category={String(data.category)} data-selected={selected}>
    {sides.map(side=><span key={side}>
      <Handle type="source" id={`out-${side}`} position={side} isConnectable={false} className={styles.diagramHandle}/>
      <Handle type="target" id={`in-${side}`} position={side} isConnectable={false} className={styles.diagramTarget}/>
    </span>)}
    <span className={styles.diagramCategoryMark} aria-hidden="true"/>
    <strong title={String(data.label)}>{String(data.label)}</strong>
    <small title={String(data.subtitle)}>{String(data.subtitle)}{data.interior?" · Interior":""}</small>
  </div>;
}
const nodeTypes={groupAnnotation:GroupAnnotation,architectureComponent:DiagramComponent};

function edgeSides(source:XYPosition,target:XYPosition,loop:boolean) {
  if(loop)return {source:Position.Right,target:Position.Bottom};
  const dx=target.x-source.x,dy=target.y-source.y;
  if(Math.abs(dx)>=Math.abs(dy))return dx>=0?{source:Position.Right,target:Position.Left}:{source:Position.Left,target:Position.Right};
  return dy>=0?{source:Position.Bottom,target:Position.Top}:{source:Position.Top,target:Position.Bottom};
}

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
  const interiors=new Set(Object.values(document.semantic.scopes).map(scope=>scope.ownerComponentId));
  const nodes: Node[] = components.flatMap((component) => {
    const saved = view.layoutByEntityId[component.id];
    if (!saved) return [];
    const definition=definitionOf(document,component);
    return [{ id: component.id, type:"architectureComponent", position: drag?.id === component.id ? drag.position : saved,
      data: { label:component.name,category:definition?.category??"Structure",
        subtitle:definition?.name!==component.name?definition?.name??"Component":definition?.category??"Component",
        interior:interiors.has(component.id) }, selected: component.id === selectedId,
      className: multi.includes(component.id) ? styles.multiSelected : undefined }];
  });
  const fitNodes=nodes.filter(n=>multi.length?multi.includes(n.id):n.id===selectedId);
  const visible = new Set(nodes.map(({ id }) => id));
  const positions=new Map(nodes.map(node=>[node.id,node.position]));
  const annotations:Node[]=groups.flatMap(g=>{
    const points=g.memberIds.flatMap(id=>view.layoutByEntityId[id]?[view.layoutByEntityId[id]!]:[]);
    if(!points.length)return [];
    const minX=Math.min(...points.map(p=>p.x))-20,maxX=Math.max(...points.map(p=>p.x))+204;
    const minY=Math.min(...points.map(p=>p.y))-38,maxY=Math.max(...points.map(p=>p.y))+89;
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
    const sides=edgeSides(positions.get(edge.source.componentId)!,positions.get(edge.target.componentId)!,loop);
    return {
      id: edge.id, source: edge.source.componentId, target: edge.target.componentId,
      type: loop || group.length > 1 ? "offset" : "smoothstep", data: { offset }, selected: openedEdge === edge.id,
      sourceHandle:`out-${sides.source}`,targetHandle:`in-${sides.target}`, label: edge.label || relationshipName(document, edge),
      labelStyle:{fill:"#e7f2f4",fontSize:10},labelBgStyle:{fill:"#20343f",fillOpacity:.96},labelBgPadding:[5,3],labelBgBorderRadius:4,
      style: { stroke: appearance.color, strokeDasharray: appearance.dash,
        strokeWidth: openedEdge === edge.id ? 3.5 : 2.2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: appearance.color },
    };
  }));
  return (
    <section className={styles.diagramPanel} aria-label="Diagram">
      <div className={styles.diagramFrame}>
      <div className={styles.structuralCanvas} aria-label="Structural canvas">
        <ReactFlow nodes={[...annotations,...nodes]} edges={edges} edgeTypes={edgeTypes} nodeTypes={nodeTypes} onInit={i=>{instance.current=i;setInitialized(true);}} fitView fitViewOptions={{maxZoom:1.15,padding:.20}} minZoom={.12} maxZoom={2.5} nodesDraggable={!blocked} nodesConnectable={false}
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
          <Background variant={BackgroundVariant.Lines} gap={24} lineWidth={1} color="#3a5260" bgColor="#263a46" />
          <MiniMap pannable zoomable nodeColor={node=>node.selected?"#8ae6d3":node.type==="groupAnnotation"?"#47616d":"#779ba8"} nodeStrokeColor="#aac2c8" maskColor="#14232d99" bgColor="#1c303a" ariaLabel="Diagram overview" width={128} height={88} />
        </ReactFlow>
      </div>
      <div className={styles.worldSceneTitle}><strong>{view.name}</strong><small>{nodes.length} visible · {edges.length} relationships</small></div>
      {!nodes.length&&<div className={styles.diagramBlank} role="status"><h3>No visible components</h3><p>Add a component in Build mode or clear the current filters.</p></div>}
      <div className={styles.worldCamera} role="group" aria-label="Diagram camera">
        <button type="button" disabled={!initialized||!nodes.length} onClick={()=>void instance.current?.fitView({maxZoom:1.15,padding:.20})}>Fit diagram</button>
        <button type="button" disabled={!initialized||!fitNodes.length} onClick={()=>void instance.current?.fitView({nodes:fitNodes,maxZoom:1.5,padding:.4})}>Fit selection</button>
        <button type="button" aria-label="Zoom out" disabled={!initialized} onClick={()=>void instance.current?.zoomOut()}>−</button>
        <button type="button" aria-label="Zoom in" disabled={!initialized} onClick={()=>void instance.current?.zoomIn()}>+</button>
      </div>
      </div>
      <ul className={styles.edgeLegend} aria-label="Relationship legend">
        {Object.values(edgeStyles).map((entry) => <li key={entry.label}>
          <svg width="26" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="26" y2="5" stroke={entry.color} strokeWidth="2" strokeDasharray={entry.dash} />
          </svg>{entry.label}
        </li>)}
      </ul>
      <div className={styles.worldInstructions}>Wheel: zoom · Drag background: pan · {blocked?"Click: inspect":"Drag node: move"} · Double-click: enter interior</div>
    </section>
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

function ComponentInspector({ component, definition, view, commands, blocked, enter,onCatalogSaved }: {
  component: Component; definition?: Definition; view?: View; commands: Commands; blocked: boolean;
  enter: (id: string) => void; onCatalogSaved:()=>void;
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
      <CompositeCapture component={component} commands={commands} blocked={blocked} onSaved={onCatalogSaved}/>
      <UpgradeEditor component={component} commands={commands} blocked={blocked}/>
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
