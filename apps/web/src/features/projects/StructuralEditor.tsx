import { cardImage, ComponentArt, componentSkin, skinImage } from "../../components/ComponentArt.js";
import { UiIcon } from "../../components/UiIcon.js";
import { EngineeringWorkspace, RelatedArtifacts } from "./EngineeringWorkspace.js";
import type { EngineeringFocus } from "./EngineeringWorkspace.js";
import { mayDiscardDraft } from "./unsaved-draft.js";
import { historyKeys, historyShortcut } from "./history-keys.js";
import { useTheme } from "../../lib/theme.js";
import { DiagramReplay } from "../simulation/playback/DiagramReplay.js";
import { ReplayBar } from "../simulation/playback/ReplayBar.js";
import { bestScope } from "../simulation/playback/model.js";
import type { Playback, ReplayLayer } from "../simulation/playback/playback.js";
import type { TraceRef } from "@systemarch/domain";
import { CompositeCapture } from "./CompositeCapture.js";
import { UpgradeEditor } from "./UpgradeEditor.js";
import { Background, BackgroundVariant, BaseEdge, Handle, MarkerType, MiniMap, NodeChangeset, Position, ReactFlow, useNodesState, ViewportPortal } from "@xyflow/react";
import type { Edge, EdgeProps, Node, XYPosition, NodeProps, ReactFlowInstance, OnNodesChange } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { completeViewLayout, nextStructuralPosition, parentArtifact, resolveTraceRef, scopePath } from "@systemarch/domain";
import type { RemovalTarget, ArchitectureDocument, Component, Definition, PropertyValues, Relationship, Route, StructuralView, View } from "@systemarch/domain";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { boundaryCard, boundaryMarkers, edgeOfBox, middle, routePoints, skinOf } from "@systemarch/interchange/render";
import { PropertyFields, readValues, valueText } from "./PropertyFields.js";
import type { VisualEntry } from "@systemarch/local-http";
import { iconUrl, useVisuals, visualKey } from "../exchange/visuals.js";
import type { CanvasOverlay } from "./canvas-overlay.js";
import { PortEditor } from "./PortEditor.js";
import { RelationshipEditor, relationshipName } from "./RelationshipEditor.js";
import { QuickConnect, connectionRelationship, defaultConnectionPort, oppositeDirection } from "./QuickConnect.js";
import type { ConnectionDraft, ConnectionGesture, ConnectionPoint } from "./QuickConnect.js";
import { CatalogBrowser } from "./CatalogBrowser.js";
import { InteriorAction } from "./ScopeActions.js";
import { RemovalDialog } from "./RemovalDialog.js";
import { ScopeBreadcrumb, ScopeNavigator } from "./ScopeNavigator.js";
import { ViewManager } from "./ViewManager.js";
import type { useBranchCommands } from "./useBranchCommands.js";
import styles from "./projects.module.css";

type Commands = ReturnType<typeof useBranchCommands>;
import { SearchAndFilters, GroupManager, BulkSelection, TagsEditor, visibleComponents, definitionOf, emptyFilters, loadFilters, localGet, localSet } from "./VisualManagement.js";
import type { Filters } from "./VisualManagement.js";
import type { Group } from "@systemarch/domain";
import { InteriorBoundary } from "./BoundaryEditor.js";
import { WorldPositionEditor, RouteEditor } from "./world/WorldTools.js";
import type { WorldLink } from "./world/routes.js";
import type { DefinitionRef, WorldPosition } from "@systemarch/domain";
import { CanvasHelp, WorldCanvas } from "./world/WorldCanvas.js";
import { levelView } from "./level-view.js";

export function StructuralEditor({ commands, mode, setMode, engineering, setEngineering, tool, overlay, clearOverlay, jump, replay, stopReplay, playSimulation }: { replay?:Playback|undefined; stopReplay:()=>void; playSimulation?:(()=>void)|undefined; jump?:{ref:TraceRef;request:number}; tool?:(navigate:(ref:TraceRef)=>void)=>ReactNode; overlay?:CanvasOverlay; clearOverlay:()=>void; commands: Commands; mode:"build"|"explore"; setMode:(mode:"build"|"explore")=>void; engineering?:EngineeringFocus; setEngineering:(focus:EngineeringFocus|undefined)=>void }) {
  const { working, status, dispatch } = commands;
  const document = working.state;
  const { scopes, rootScopeId } = document.semantic;
  const [placement,setPlacement] = useState<{viewId:string;name:string;definition:Definition;definitionRef:DefinitionRef;values?:PropertyValues}>();
  const [catalogRevision,setCatalogRevision]=useState(0);
  useEffect(()=>{if(engineering||tool){setConnection(undefined);setPlacement(undefined);setViewMenu(false);}},[engineering,!!tool]);
  const [portFocus,setPortFocus]=useState<{id:string;request:number}>();
  const [connection,setConnection]=useState<ConnectionDraft>();
  const creatingConnection=useRef(false);
  const [leftPanel,setLeftPanel]=useState<"catalog"|"navigator">("catalog");
  const [rightPanel,setRightPanel]=useState<"component"|"links"|"groups">("component");
  const [viewMenu,setViewMenu]=useState(false);
  const [leftCollapsed,setLeftCollapsed]=useState(false),[rightCollapsed,setRightCollapsed]=useState(false);
  const validWidth=(value:unknown):value is number=>typeof value==="number"&&Number.isFinite(value)&&value>=200&&value<=440;
  const [leftWidth,setLeftWidth]=useState(()=>localGet("systemarch.ui.leftWidth",264,validWidth)),[rightWidth,setRightWidth]=useState(()=>localGet("systemarch.ui.rightWidth",320,validWidth));
  useEffect(()=>{localSet("systemarch.ui.leftWidth",leftWidth);},[leftWidth]);
  useEffect(()=>{localSet("systemarch.ui.rightWidth",rightWidth);},[rightWidth]);
  useEffect(()=>{if(mode==="explore")setPlacement(undefined);},[mode]);
  const [filterChoices,setFilterChoices]=useState<Record<string,Filters>>({});
  const [revealed,setRevealed]=useState<{viewId:string;id:string}>();
  const [focusRequest,setFocusRequest]=useState(0);
  const [multiSelection,setMultiSelection]=useState<Record<string,string[]>>({});
  const [trail, setTrail] = useState<string[]>([]);
  const [viewChoices, setViewChoices] = useState<Record<string, string | null>>({});
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [deleteChoice, setDeleteChoice] = useState<RemovalTarget>();
  const [edgeSelection, setEdgeSelection] = useState<Record<string, string>>({});
  // Undo or deletion can remove the open scope. Fall back to its nearest surviving ancestor.
  const scopeId = trail.findLast((id) => Object.hasOwn(scopes, id)) ?? rootScopeId;
  const scope = scopes[scopeId];
  const scopedViews = Object.values(document.presentation.views ?? {})
    .filter((view) => view.scopeId === scopeId).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const preferred = viewChoices[scopeId];
  // A level without the kind of view in use shows one before, or without, it being saved.
  const [draft,setDraft]=useState<View>();
  const unsaved = draft && draft.id===preferred && draft.scopeId===scopeId && !scopedViews.some(({ id }) => id === draft.id) ? draft : undefined;
  const savedView = unsaved || preferred === null ? undefined : scopedViews.find(({ id }) => id === preferred) ?? scopedViews.find(v=>v.kind==="world") ?? scopedViews[0];
  const shownView = unsaved ?? savedView;
  const view = useMemo(()=>shownView?completeViewLayout(document,shownView):undefined,[document,shownView]);
  /** What commands about a view may name. */
  const storedView = unsaved ? undefined : view;
  const selectedId = selection[scopeId] ?? "";
  const openedEdge = edgeSelection[scopeId] ?? "";
  const build=mode==="build";
  const blocked = !build || status.kind === "saving" || status.kind === "loading" || status.kind === "conflict" ||
    (status.kind === "error" && status.retryable);
  // Nothing can be placed or moved in a view that is not stored.
  const layoutBlocked = blocked || !!unsaved;
  const components = useMemo(()=>Object.values(document.semantic.components).filter(entry=>entry.scopeId===scopeId),[document.semantic.components,scopeId]);
  const selected = components.find(({ id }) => id === selectedId);
  const deleteTarget = deleteChoice && resolveTraceRef(document, deleteChoice) ? deleteChoice : undefined;
  const stage = useRef<HTMLElement>(null);
  const deletable: RemovalTarget | undefined = blocked || engineering || tool || deleteTarget ? undefined
    : rightPanel === "links" && document.semantic.relationships?.[openedEdge] ? { kind: "relationship", id: openedEdge } : rightPanel === "component" && selected ? { kind: "component", id: selected.id } : undefined;
  useEffect(() => {
    if (!deletable) return;
    // Delete asks first, and only while the canvas has the focus, so typing and other panels are never affected.
    const key = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.key !== "Delete" || event.defaultPrevented || event.repeat || !(target instanceof HTMLElement)) return;
      if (target !== window.document.body && !stage.current?.contains(target) || target.closest("input, textarea, select, [contenteditable], dialog")) return;
      event.preventDefault();
      setDeleteChoice(deletable);
    };
    window.document.addEventListener("keydown", key);
    return () => window.document.removeEventListener("keydown", key);
  }, [deletable?.kind, deletable?.id]);
  useEffect(() => {
    if (engineering || tool) return;
    const key = (event: KeyboardEvent) => {
      const step = historyShortcut(event), target = event.target;
      if (!step || event.defaultPrevented || !(target instanceof HTMLElement)) return;
      // A text field keeps its own undo, and an open dialog is waiting for an answer.
      if (target.closest("textarea, select, [contenteditable], input:not([type=checkbox], [type=radio], [type=range])") || window.document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (!event.repeat && !blocked && (step === "undo" ? working.history.canUndo : working.history.canRedo)) void dispatch({ kind: step, payload: {} });
    };
    window.document.addEventListener("keydown", key);
    return () => window.document.removeEventListener("keydown", key);
  });
  const definition = document.semantic.definitions?.find(({ definition: entry }) =>
    entry.id === selected?.definitionRef.definitionId && entry.version === selected?.definitionRef.version)?.definition;
  const groups=useMemo(()=>Object.values(document.semantic.groups??{}).filter(g=>g.scopeId===scopeId),[document.semantic.groups,scopeId]);
  const filterKey=view?.id??scopeId;
  const filters=useMemo(()=>filterChoices[filterKey]??loadFilters(filterKey),[filterChoices,filterKey]);
  const revealedId=revealed?.viewId===filterKey?revealed.id:undefined;
  const visible=useMemo(()=>visibleComponents(document,components,view,filters,revealedId),[document,components,view,filters,revealedId]);
  const multi=useMemo(()=>(multiSelection[scopeId]??[]).filter(id=>components.some(c=>c.id===id)),[multiSelection,scopeId,components]);
  const activeConnection=build&&connection&&view&&connection.viewId===view.id&&visible.some(c=>c.id===connection.originId)&&
    (!connection.targetId||visible.some(c=>c.id===connection.targetId))?connection:undefined;
  useEffect(()=>{if(connection&&!activeConnection)setConnection(undefined);},[connection,activeConnection]);
  useEffect(()=>{
    if(!activeConnection)return;
    const key=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();setConnection(undefined);}};
    window.document.addEventListener("keydown",key,true);
    return ()=>window.document.removeEventListener("keydown",key,true);
  },[activeConnection]);
  function beginConnection(id:string,anchor?:ConnectionPoint) {
    if(blocked||!view||!visible.some(c=>c.id===id)||creatingConnection.current)return;
    setPlacement(undefined);setViewMenu(false);select(id);
    setConnection({viewId:view.id,originId:id,phase:visible.length>1?"pick":"source",direction:"out",kind:"calls",
      originPort:defaultConnectionPort(document,id,"out"),targetPort:"",anchor});
  }
  function pickConnectionTarget(id:string,anchor:ConnectionPoint) {
    if(blocked||activeConnection?.phase!=="pick"||!visible.some(c=>c.id===id)||id===activeConnection.originId)return;
    setConnection({...activeConnection,phase:"target",targetId:id,anchor,
      targetPort:defaultConnectionPort(document,id,oppositeDirection(activeConnection.direction))});
  }
  async function createConnection() {
    if(blocked||creatingConnection.current||activeConnection?.phase!=="target")return;
    const fields=connectionRelationship(document,activeConnection);if(!fields)return;
    const id=crypto.randomUUID();
    creatingConnection.current=true;setConnection(undefined);
    try {
      const result=await dispatch({kind:"relationship.create",payload:{id,...fields}});
      if(result?.state.semantic.relationships?.[id])selectEdge(id);
    } finally {creatingConnection.current=false;}
  }
  const setMulti=(ids:string[])=>setMultiSelection(prev=>({...prev,[scopeId]:ids}));
  const selectArea=(ids:string[],additive:boolean)=>{
    const next=additive?[...new Set([...multi,...ids])]:ids;setMulti(next);
    if(next.length>1){setRightCollapsed(false);setRightPanel("groups");}else if(next[0])select(next[0]);
  };
  const toggleSelected=(id:string,additive?:boolean)=>{select(id);if(additive)setMulti(multi.includes(id)?multi.filter(value=>value!==id):[...multi,id]);};
  const changeFilters=(f:Filters)=>{setRevealed(undefined);setFilterChoices(prev=>({...prev,[filterKey]:f}));localSet("systemarch.filters."+filterKey,f);};
  const revealSearch=(c:Component)=>{
    const candidates=Object.values(document.presentation.views??{}).filter(v=>v.scopeId===c.scopeId);
    const target=candidates.find(v=>v.id===view?.id)??candidates.find(v=>v.kind===view?.kind)??(view?undefined:candidates[0]);
    const opened=enter(c.scopeId),key=target?.id??opened??c.scopeId;setRightCollapsed(false);setRightPanel("component");setSelection(prev=>({...prev,[c.scopeId]:c.id}));
    if(target)setViewChoices(prev=>({...prev,[c.scopeId]:target.id}));
    setFilterChoices(prev=>({...prev,[key]:emptyFilters}));localSet("systemarch.filters."+key,emptyFilters);
    setRevealed({viewId:key,id:c.id});setFocusRequest(n=>n+1);
  };
  // Marks describe one exact model state, so they disappear once the branch changes.
  const marks=overlay?.workingVersion===working.workingVersion?overlay.marks:undefined;
  const autoPlaced = savedView ? components.filter(({ id }) => !savedView.layoutByEntityId[id]).length : 0;

  const worldLinks: WorldLink[] = view?.kind==="world" ? Object.values(document.semantic.relationships??{})
    .filter(edge=>document.semantic.components[edge.source.componentId]?.scopeId===scopeId)
    .map(edge=>({id:edge.id,source:edge.source.componentId,target:edge.target.componentId,kind:edge.kind,
      label:edge.label||relationshipName(document,edge),route:view.routeByRelationshipId?.[edge.id]})) : [];
  const routeLinks=Object.values(document.semantic.relationships??{}).filter(edge=>document.semantic.components[edge.source.componentId]?.scopeId===scopeId)
    .map(edge=>({id:edge.id,label:edge.label||relationshipName(document,edge)}));
  const activePlacement=placement?.viewId===view?.id?placement:undefined;
  const placeWorld=async(position:{x:number;y:number})=>{
    if(layoutBlocked||view?.kind!=="world"||!activePlacement)return;
    const id=crypto.randomUUID();
    const result=await dispatch({kind:"component.create",payload:{id,scopeId,viewId:view.id,definitionRef:activePlacement.definitionRef,position,values:activePlacement.values}});
    if(result?.state.semantic.components[id]){select(id);setPlacement(undefined);}
  };
  /** One command for the whole selection, so that one undo restores it. */
  const moveWorld=async(positions:ReadonlyMap<string,WorldPosition>)=>{
    if(layoutBlocked||view?.kind!=="world"||!positions.size)return false;
    return !!(await dispatch({kind:"view.layout",payload:{id:view.id,placements:[...positions].map(([componentId,position])=>({componentId,position}))}}));
  };
  const saveView=({id,scopeId,kind,name}:View)=>dispatch({kind:"view.create",payload:{id,scopeId,kind,name}});
  /** Chooses the view of another level. `save` is false when the app opens a level by itself: that changes nothing. */
  function keepKind(target: string, save: boolean) {
    if(!view||target===scopeId)return view?.id;
    const next=levelView(document.presentation.views,target,view.kind,viewChoices[target]);
    setViewChoices(previous=>({...previous,[target]:next.view.id}));
    if(!next.saved){setDraft(next.view);if(save&&!blocked)void saveView(next.view);}
    return next.view.id;
  }
  function enter(id: string, save = true) {
    setPlacement(undefined);setConnection(undefined);setViewMenu(false);
    const opened=keepKind(id,save);
    // Entering a just-created scope may precede the next render with its saved state.
    if (!scopes[id]) setTrail([...scopePath(document, scopeId).map((entry) => entry.id), id]);
    else setTrail(scopePath(document, id).map((entry) => entry.id));
    return opened;
  }

  function enterComponent(id:string){ const child=Object.values(scopes).find(s=>s.ownerComponentId===id);if(child)enter(child.id); }

  function select(id: string) {
    setRightCollapsed(false);setRightPanel("component");
    setSelection((previous) => ({ ...previous, [scopeId]: id }));
    if(revealedId&&revealedId!==id)setRevealed(undefined);
  }

  function selectEdge(id: string) {
    setRightCollapsed(false);setRightPanel("links");
    setEdgeSelection((previous) => ({ ...previous, [scopeId]: id }));
  }

  function openEngineering(focus:EngineeringFocus){if(!mayDiscardDraft())return;setConnection(undefined);setPlacement(undefined);setViewMenu(false);setEngineering(focus);}
  function navigateEngineering(ref:TraceRef){
    if(!mayDiscardDraft())return;
    const s=document.semantic;
    setEngineering(undefined);setConnection(undefined);
    switch(ref.kind){
      case "scope": enter(ref.id);break;
      case "component": {const c=s.components[ref.id];if(c)revealSearch(c);break;}
      case "interface": {const p=s.interfaces?.[ref.id],c=p&&s.components[p.ownerComponentId];if(c&&p){revealSearch(c);setPortFocus(prev=>({id:p.id,request:(prev?.request??0)+1}));}break;}
      case "relationship": {const e=s.relationships?.[ref.id],c=e&&s.components[e.source.componentId];if(c){revealSearch(c);setEdgeSelection(prev=>({...prev,[c.scopeId]:ref.id}));setRightPanel("links");}break;}
      case "group": {const g=s.groups?.[ref.id];if(g){enter(g.scopeId);setRightCollapsed(false);setRightPanel("groups");}break;}
      default: {const parent=parentArtifact(document,ref);if(parent)setEngineering({id:parent.id});}
    }
  }
  // "Search or act" asks from outside to show one item.
  useEffect(()=>{if(jump)navigateEngineering(jump.ref);},[jump?.request]);
  const contextRef:TraceRef=rightPanel==="links"&&document.semantic.relationships?.[openedEdge]?{kind:"relationship",id:openedEdge}:selected?{kind:"component",id:selected.id}:{kind:"scope",id:scopeId};
  // A new replay opens the level where most of it happens, among the levels that have a canvas.
  useEffect(()=>{
    if(!replay)return;
    const moves=[...replay.spec.requests.flatMap(request=>request.beats),...(replay.spec.run?.activity.hops.map(({from,to})=>({from,at:to}))??[])];
    const drawn=new Set(Object.values(document.presentation.views??{}).map(entry=>entry.scopeId));
    const best=bestScope(document,moves,Object.keys(scopes).filter(id=>drawn.has(id)));
    setConnection(undefined);setPlacement(undefined);setViewMenu(false);
    if(best&&best!==scopeId)enter(best,false);
  },[replay]);
  // Nothing keeps moving behind a full page.
  const covered=!!engineering||!!tool;
  useEffect(()=>{if(covered)replay?.pause();},[covered]);
  const theme=useTheme();
  const replayLayer=useMemo<ReplayLayer|undefined>(()=>replay?.layer(document,scopeId),[replay,document,scopeId]);
  if (!scope) return null;
  const chooseView=(id:string|null)=>{setPlacement(undefined);setConnection(undefined);setViewChoices(previous=>({...previous,[scopeId]:id}));setViewMenu(false);};
  const openKind=async(kind:View["kind"])=>{
    const saved=savedView?.kind===kind?savedView:scopedViews.find(v=>v.kind===kind);
    if(saved){chooseView(saved.id);return;}
    if(blocked)return;
    if(unsaved?.kind===kind){await saveView(unsaved);return;}
    const id=crypto.randomUUID();
    const result=await dispatch({kind:"view.create",payload:{id,scopeId,kind,name:kind==="world"?"World":"Structure"}});
    if(result?.state.presentation.views?.[id])chooseView(id);
  };
  const connections=Object.values(document.semantic.relationships??{}).filter(edge=>document.semantic.components[edge.source.componentId]?.scopeId===scopeId).length;
  const parentScope=scope.ownerComponentId?document.semantic.components[scope.ownerComponentId]?.scopeId:undefined;
  const selectedInterior=selected&&Object.values(scopes).find(s=>s.ownerComponentId===selected.id);
  const canvasActions=<>
    <button type="button" title="Select" aria-label="Select" aria-pressed={!activeConnection} onClick={()=>{setPlacement(undefined);setConnection(undefined);setRightPanel("component");}}><UiIcon name="cursor" size={17}/></button>
    <button type="button" title="Connect" aria-label="Connect" aria-pressed={!!activeConnection} disabled={blocked||!view||visible.length===0} onClick={()=>{if(activeConnection){setConnection(undefined);return;}if(selected&&visible.some(c=>c.id===selected.id))beginConnection(selected.id);else {setPlacement(undefined);selectEdge("new");}}}><UiIcon name="link" size={17}/><span>Connect</span></button>
    <button type="button" title="Delete selected component" aria-label="Delete selected component"
      disabled={blocked || rightPanel !== "component" || !visible.some(({ id }) => id === selectedId)}
      onClick={() => setDeleteChoice({ kind: "component", id: selectedId })}><UiIcon name="trash" size={16}/></button>
    <span className={styles.toolDivider} aria-hidden="true"/>
    <button type="button" title="Open the interior of the selected component" aria-label="Open interior" disabled={!selectedInterior} onClick={()=>selectedInterior&&enter(selectedInterior.id)}><UiIcon name="box" size={16}/></button>
    <button type="button" title="Go back up one level" aria-label="Up one level" disabled={!parentScope} onClick={()=>parentScope&&enter(parentScope)}><UiIcon name="arrowUp" size={16}/></button>
    <button type="button" title={`Undo (${historyKeys.undo.label})`} aria-label="Undo" aria-keyshortcuts={historyKeys.undo.aria} disabled={blocked||!working.history.canUndo} onClick={()=>void dispatch({kind:"undo",payload:{}})}><UiIcon name="undo" size={16}/></button>
    <button type="button" title={`Redo (${historyKeys.redo.label})`} aria-label="Redo" aria-keyshortcuts={historyKeys.redo.aria} disabled={blocked||!working.history.canRedo} onClick={()=>void dispatch({kind:"redo",payload:{}})}><UiIcon name="redo" size={16}/></button>
    {playSimulation&&<>
      <span className={styles.toolDivider} aria-hidden="true"/>
      <button type="button" title="Play a simulation" aria-label="Play a simulation" aria-haspopup="dialog" onClick={playSimulation}><UiIcon name="play" size={16}/></button>
    </>}
  </>;
  return (
    <div className={styles.workbenchGrid} style={{"--left-rail":leftWidth+"px","--right-rail":rightWidth+"px"} as CSSProperties} data-left-collapsed={leftCollapsed} data-right-collapsed={rightCollapsed} aria-label="Architecture workbench">
      <aside className={styles.leftRail} inert={!!engineering||!!tool} aria-label="Catalog and navigation">
        {!leftCollapsed&&<RailResize side="left" value={leftWidth} change={setLeftWidth}/>}
        <div className={styles.railHeading}><h2 hidden={leftCollapsed}>{leftPanel==="catalog"?"Add components":"Find and filter"}</h2><button className={styles.iconButton} type="button" title={leftCollapsed?"Expand catalog":"Collapse catalog"} aria-label={leftCollapsed?"Expand catalog":"Collapse catalog"} aria-expanded={!leftCollapsed} onClick={()=>setLeftCollapsed(v=>!v)}><UiIcon name="panel"/></button></div>
        <div className={styles.railTabs} hidden={leftCollapsed} role="group" aria-label="Left panel">
          <button type="button" aria-pressed={leftPanel==="catalog"} onClick={()=>setLeftPanel("catalog")}><UiIcon name="grid" size={15}/> Components</button>
          <button type="button" aria-pressed={leftPanel==="navigator"} onClick={()=>setLeftPanel("navigator")}><UiIcon name="search" size={15}/> Find</button>
        </div>
        <div className={styles.railScroll} hidden={leftCollapsed}>
          <div hidden={leftPanel!=="catalog"}>
            <CatalogBrowser key={catalogRevision} document={document} placementMode={view?.kind==="world"} editable={build} disabled={layoutBlocked||!view} onAdd={view ? async ({definition:entry},values)=>{
              if(layoutBlocked)return;
              setConnection(undefined);
              if(view.kind==="world"){setPlacement({viewId:view.id,name:entry.name,definition:entry,definitionRef:{definitionId:entry.id,version:entry.version},values});return;}
              const id=crypto.randomUUID();
              const result=await dispatch({kind:"component.create",payload:{id,scopeId:view.scopeId,viewId:view.id,position:nextStructuralPosition(view.layoutByEntityId),definitionRef:{definitionId:entry.id,version:entry.version},values}});
              if(result?.state.semantic.components[id])select(id);
            }:undefined}/>
            {!view&&<p className={styles.railNote}>Open the 3D world or a diagram first, then add components.</p>}
          </div>
          <div hidden={leftPanel!=="navigator"}>
            <SearchAndFilters document={document} components={components} filters={filters} setFilters={changeFilters} reveal={revealSearch}/>
            <ScopeNavigator document={document} scopeId={scopeId} selectedId={selected?.id} enter={enter}
              select={component=>{enter(component.scopeId);setRightCollapsed(false);setRightPanel("component");setSelection(previous=>({...previous,[component.scopeId]:component.id}));}}/>
            {scopeId!==rootScopeId&&<button type="button" className={styles.dangerAction} disabled={blocked} onClick={()=>setDeleteChoice({kind:"scope",id:scopeId})}>Delete this interior…</button>}
          </div>
        </div>
      </aside>
      <section ref={stage} className={styles.centerStage} inert={!!engineering||!!tool} aria-label="Architecture canvas">
        <div className={styles.sceneHeader}>
          <ScopeBreadcrumb document={document} scopeId={scopeId} enter={enter}/>
          <span className={styles.sceneCounts}>{components.length} components · {connections} connections</span>
          <div className={styles.sceneTabs} role="group" aria-label="Representation">
            <button type="button" aria-pressed={view?.kind==="world"} disabled={blocked&&view?.kind!=="world"&&!scopedViews.some(v=>v.kind==="world")} onClick={()=>void openKind("world")}><UiIcon name="box" size={15}/> 3D world</button>
            <button type="button" aria-pressed={view?.kind==="structural"} disabled={blocked&&view?.kind!=="structural"&&!scopedViews.some(v=>v.kind==="structural")} onClick={()=>void openKind("structural")}><UiIcon name="architecture" size={15}/> Diagram</button>
            <button type="button" aria-expanded={viewMenu} onClick={()=>setViewMenu(!viewMenu)}>Views <UiIcon name="chevron" size={13}/></button>
          </div>
          <div className={styles.modeSwitch} role="group" aria-label="Architecture mode">
            <button type="button" aria-pressed={mode==="build"} title="Add, move and change components" onClick={()=>setMode("build")}><UiIcon name="edit" size={14}/> Edit</button>
            <button type="button" aria-pressed={mode==="explore"} title="Look around without changing anything" onClick={()=>setMode("explore")}><UiIcon name="eye" size={14}/> View</button>
          </div>
        </div>
        {viewMenu&&<div className={styles.viewsMenu}>
          <ViewManager key={scopeId} scope={scope} views={scopedViews} active={storedView} commands={commands} blocked={blocked} choose={chooseView}/>
          <button type="button" onClick={()=>setViewMenu(false)}>Done</button>
        </div>}
        {(visible.length!==components.length||autoPlaced>0)&&<div className={styles.sceneNotice} role="status">
          {visible.length!==components.length&&<span>{components.length-visible.length} hidden by filters or groups</span>}
          {selected&&!visible.some(c=>c.id===selected.id)&&<button type="button" onClick={()=>revealSearch(selected)}>Reveal selected</button>}
          {autoPlaced>0&&view&&<><span>{autoPlaced} automatically positioned</span>{mode==="build"&&<button type="button" disabled={blocked} onClick={()=>void dispatch({kind:"view.reveal",payload:{id:view.id}})}>Save layout</button>}</>}
          {visible.length!==components.length&&<button type="button" onClick={()=>{setLeftCollapsed(false);setLeftPanel("navigator");}}>Change filters</button>}
        </div>}
        {unsaved&&!blocked&&<div className={styles.sceneNotice} role="status"><span>This level has no saved {unsaved.kind==="world"?"3D layout":"diagram"} yet.</span><button type="button" onClick={()=>void saveView(unsaved)}>Save it</button></div>}
        {marks&&<div className={styles.sceneNotice} role="status"><span>{overlay?.label} · version {overlay?.workingVersion}</span><button type="button" onClick={clearOverlay}>Clear marks</button></div>}
        <div className={styles.canvasArea}>
          {view?.kind==="world" ? <WorldCanvas key={view.id+theme} replay={replayLayer} replayKey={replay} marks={marks} toolbar={canvasActions} view={view} components={visible} document={document} groups={groups} multi={multi} focusRequest={focusRequest}
            selectedId={selectedId} select={toggleSelected} selectArea={selectArea} selectEdge={selectEdge}
            enter={enterComponent} connection={activeConnection} beginConnection={beginConnection} pickConnectionTarget={pickConnectionTarget} build={build} editable={!layoutBlocked} workingVersion={working.workingVersion} placement={activePlacement} place={placeWorld} move={moveWorld} cancel={()=>{setPlacement(undefined);setConnection(undefined);}} links={worldLinks} selectedEdge={openedEdge}
            fallback={<StructuralCanvas replay={replayLayer} replayKey={replay} marks={marks} toolbar={canvasActions} view={{...view,kind:"structural",layoutByEntityId:Object.fromEntries(Object.entries(view.layoutByEntityId).map(([id,p])=>[id,{x:p.x*210,y:p.y*95}])),
              routeByRelationshipId:Object.fromEntries(Object.entries(view.routeByRelationshipId??{}).map(([id,route])=>[id,{...route,waypoints:route.waypoints.map(p=>({x:p.x*210+92,y:p.y*95+35}))}]))}}
              components={visible} groups={groups} multi={multi} focusRequest={focusRequest} selectedId={selectedId} select={toggleSelected} selectArea={selectArea} document={document} openedEdge={openedEdge}
              selectEdge={selectEdge} enter={enterComponent} build={build} blocked={true} layoutReadOnly connectionBlocked={blocked} connection={activeConnection} beginConnection={beginConnection} pickConnectionTarget={pickConnectionTarget} workingVersion={working.workingVersion} move={async()=>undefined}/>}
            /> : view?.kind==="structural" ? <StructuralCanvas replay={replayLayer} replayKey={replay} marks={marks} toolbar={canvasActions} key={view.id} view={view} components={visible} groups={groups} multi={multi} focusRequest={focusRequest} selectedId={selectedId}
              select={toggleSelected} selectArea={selectArea} document={document} openedEdge={openedEdge} selectEdge={selectEdge} enter={enterComponent} build={build} blocked={layoutBlocked} connectionBlocked={blocked} connection={activeConnection} beginConnection={beginConnection} pickConnectionTarget={pickConnectionTarget} workingVersion={working.workingVersion}
              move={positions=>dispatch({kind:"view.layout",payload:{id:view.id,placements:[...positions].map(([componentId,position])=>({componentId,position}))}})}/>
            : <div className={styles.emptyStage}>
                <div className={styles.emptyArt} aria-hidden="true">{["mobile-client","service","relational-db"].map(slug=><img key={slug} src={skinImage(skinOf({category:"",definitionId:`systemarch.core/${slug}`}))} alt="" width={104} height={104}/>)}</div>
                <h2>{scopedViews.length?"Choose how to look at this":"Start your architecture"}</h2>
                <p>{scopedViews.length?"The 3D world and the diagram show the same components, each with its own layout.":"Build it in a 3D world you can turn and walk around, or draw it as a flat diagram. You can switch at any time."}</p>
                <div className={styles.editorActions}>
                  <button className={styles.primaryAction} type="button" disabled={blocked&&!scopedViews.some(v=>v.kind==="world")} onClick={()=>void openKind("world")}>{scopedViews.some(v=>v.kind==="world")?"Open the 3D world":"Start in 3D"}</button>
                  <button type="button" disabled={blocked&&!scopedViews.some(v=>v.kind==="structural")} onClick={()=>void openKind("structural")}>{scopedViews.some(v=>v.kind==="structural")?"Open the diagram":"Start with a diagram"}</button>
                </div>
                {mode==="explore"&&!scopedViews.length&&<p>Switch to Edit to begin.</p>}
              </div>}
          {activeConnection&&<QuickConnect document={document} draft={activeConnection} change={setConnection}
            cancel={()=>setConnection(undefined)} confirm={()=>void createConnection()} blocked={blocked} canPickTarget={visible.length>1}/>}
        </div>
        {replay&&<ReplayBar key={replay.spec.label} playback={replay} document={document} close={stopReplay}/>}
        {(status.kind==="error"||status.kind==="conflict")&&<div className={styles.commandError} role="alert">
          <span>{status.message}</span>
          {status.kind==="error"&&status.retryable&&<button type="button" disabled={mode==="explore"} onClick={()=>void commands.retry()}>Retry</button>}
          {(status.kind==="conflict"||(status.kind==="error"&&status.retryable))&&<button type="button" onClick={()=>void commands.refresh()}>Load latest</button>}
        </div>}
        {!view&&<div className={styles.sceneFooter}>{canvasActions}</div>}
      </section>
      <aside className={styles.rightRail} inert={!!engineering||!!tool} aria-label="Architecture inspector">
        {!rightCollapsed&&<RailResize side="right" value={rightWidth} change={setRightWidth}/>}
        <div className={styles.railHeading}><h2 hidden={rightCollapsed}>Details</h2><button className={styles.iconButton} type="button" title={rightCollapsed?"Expand inspector":"Collapse inspector"} aria-label={rightCollapsed?"Expand inspector":"Collapse inspector"} aria-expanded={!rightCollapsed} onClick={()=>setRightCollapsed(v=>!v)}><UiIcon name="panel"/></button></div>
        <div className={styles.railTabs} hidden={rightCollapsed} role="group" aria-label="Inspector tab">
          <button type="button" aria-pressed={rightPanel==="component"} onClick={()=>setRightPanel("component")}>Properties</button>
          <button type="button" aria-pressed={rightPanel==="links"} onClick={()=>setRightPanel("links")}>Connections</button>
          <button type="button" aria-pressed={rightPanel==="groups"} onClick={()=>setRightPanel("groups")}>Groups</button>
        </div>
        <div className={styles.railScroll} hidden={rightCollapsed}>
          <div hidden={rightPanel!=="component"}>
            <InteriorBoundary document={document} scopeId={scopeId} select={select}/>
            {selected ? <ComponentInspector key={selected.id} component={selected} definition={definition} view={storedView} commands={commands} blocked={blocked} enter={enter} portFocus={portFocus} openArtifact={id=>openEngineering({id})} showConnections={()=>setRightPanel("links")} onDelete={()=>setDeleteChoice({kind:"component",id:selected.id})} onCatalogSaved={()=>{setCatalogRevision(n=>n+1);setLeftPanel("catalog");}}/>
              :<div className={styles.inspectorEmpty}><span aria-hidden="true"><UiIcon name="cursor" size={22}/></span><h3>Nothing selected</h3><p>Click a component or a line to see and change its details here.</p></div>}
          </div>
          <div hidden={rightPanel!=="links"}>
            <RelationshipEditor key={scopeId} scopeId={scopeId} commands={commands} components={components} selectedId={selectedId} openedEdge={openedEdge} setOpenedEdge={selectEdge} selectComponent={select} blocked={blocked} openArtifact={id=>openEngineering({id})}/>
            {storedView&&<RouteEditor key={storedView.id} view={storedView} links={routeLinks} selected={openedEdge} commands={commands} blocked={blocked}/>}
          </div>
          <div hidden={rightPanel!=="groups"}>
            <GroupManager key={scopeId} groups={groups} components={components} view={storedView} scopeId={scopeId} commands={commands} blocked={blocked} selectedIds={multi} selectIds={setMulti}/>
            <BulkSelection key={scopeId} components={components} ids={multi} setIds={setMulti} view={storedView} commands={commands} blocked={blocked}/>
          </div>
          <RelatedArtifacts document={document} ref={contextRef} open={id=>openEngineering({id})} create={()=>openEngineering({owner:contextRef})} blocked={blocked}/>
        </div>
      </aside>
      {deleteTarget && <RemovalDialog key={`${deleteTarget.kind}:${deleteTarget.id}`} target={deleteTarget} commands={commands} blocked={blocked} close={() => setDeleteChoice(undefined)} />}
      {tool?.(navigateEngineering)}
      {engineering&&<EngineeringWorkspace key={engineering.id??engineering.owner?.id??"all"} focus={engineering} commands={commands} blocked={blocked} mode={mode} setMode={setMode} scopeId={scopeId} close={()=>{if(mayDiscardDraft())setEngineering(undefined);}} navigate={navigateEngineering}/>}
    </div>
  );
}

function RailResize({side,value,change}:{side:"left"|"right";value:number;change:(n:number)=>void}){
  const gesture=useRef<{x:number;width:number}|undefined>(undefined);
  const clamp=(n:number)=>Math.min(440,Math.max(200,n));
  const direction=side==="left"?1:-1;
  return <div className={styles.railResize} data-side={side} role="separator" aria-label={"Resize "+side+" panel"} aria-orientation="vertical" aria-valuemin={200} aria-valuemax={440} aria-valuenow={value} tabIndex={0}
    onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();gesture.current={x:e.clientX,width:value};e.currentTarget.setPointerCapture(e.pointerId);}}
    onPointerMove={e=>{if(gesture.current&&e.currentTarget.hasPointerCapture(e.pointerId))change(clamp(Math.round(gesture.current.width+(e.clientX-gesture.current.x)*direction)));}}
    onPointerUp={()=>{gesture.current=undefined;}} onPointerCancel={()=>{gesture.current=undefined;}} onLostPointerCapture={()=>{gesture.current=undefined;}}
    onKeyDown={e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();change(clamp(value+(e.key==="ArrowLeft"?-10:10)*direction));}else if(e.key==="Home"||e.key==="End"){e.preventDefault();change(e.key==="Home"?200:440);}}}/>;
}

const diagramKeys=[["Drag the background","Move the view"],["Scroll","Zoom"],["Shift + drag","Select an area"],["Shift + click","Add to the selection"],["Right-click a component","Connect it"],["Double-click","Open the interior"],["Delete","Delete the selection"],[historyKeys.undo.label,"Undo"],[historyKeys.redo.label,"Redo"],["Esc","Cancel"]] as const;
const edgeStyles = {
  request: { label: "Calls / routes to", color: "var(--sa-link-request)", dash: undefined },
  message: { label: "Publishes / consumes", color: "var(--sa-link-message)", dash: "8 4" },
  data: { label: "Reads / writes", color: "var(--sa-link-data)", dash: "2 4" },
  dependency: { label: "Dependencies / other links", color: "var(--sa-link-dependency)", dash: "11 4 2 4" },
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
    labelStyle={{fill:"var(--sa-text)",fontSize:11}} labelBgStyle={{fill:"var(--sa-panel)",fillOpacity:.96}} />;
}

/** An edge with an authored route. The points come from the same code as the exports. */
function RoutedEdge({ id, data, label, style, markerEnd }: EdgeProps) {
  const points = data?.points as XYPosition[], at = middle(points);
  return <BaseEdge id={id} path={points.map(({ x, y }, index) => `${index ? "L" : "M"} ${x},${y}`).join(" ")} label={label} labelX={at.x} labelY={at.y} style={style} markerEnd={markerEnd}
    labelStyle={{fill:"var(--sa-text)",fontSize:11}} labelBgStyle={{fill:"var(--sa-panel)",fillOpacity:.96}} />;
}
function routedPoints(from: XYPosition, to: XYPosition, route: Route) {
  const points = routePoints(from, to, route, (point) => point), last = points.length - 1;
  if (last < 1) return undefined;
  points[0] = edgeOfBox(points[0]!, points[1]!, 184, 70);
  points[last] = edgeOfBox(points[last]!, points[last - 1]!, 188, 74);
  return points;
}

const edgeTypes = { offset: OffsetEdge, routed: RoutedEdge };
function GroupAnnotation({data}:NodeProps){return <div className={styles.groupAnnotation}>{String(data.label)}</div>;}
const sides=[Position.Top,Position.Right,Position.Bottom,Position.Left] as const;
function DiagramComponent({data,selected}:NodeProps){
  const theme=useTheme();
  const visual=data.visual as VisualEntry|undefined;
  const skin=componentSkin(data.definition as Definition|undefined,visual);
  return <div className={styles.diagramNode} style={{backgroundImage:`url("${cardImage(visual?.silhouette??String(data.category),skin,theme)}")`}} data-mark={data.mark} data-selected={selected} data-connection={data.connection}>
    {sides.map(side=><span key={side}>
      <Handle type="source" id={`out-${side}`} position={side} isConnectable={false} className={styles.diagramHandle}/>
      <Handle type="target" id={`in-${side}`} position={side} isConnectable={false} className={styles.diagramTarget}/>
    </span>)}
    <img className={styles.diagramArt} src={skinImage(skin)} alt="" width={58} height={58} draggable={false}/>
    {visual?.iconHash&&<img className={styles.diagramBadge} src={iconUrl(visual.iconHash)} alt="" width={18} height={18} draggable={false}/>}
    <span className={styles.diagramNodeText}><strong title={String(data.label)}>{String(data.label)}</strong><small title={String(data.subtitle)}>{String(data.subtitle)}{data.interior?" · Opens":""}</small></span>
  </div>;
}
/** A public port of the component that owns this interior. It cannot be moved or edited here. */
function BoundaryPort({data}:NodeProps){
  return <div className={styles.boundaryNode} data-mapped={!!data.target} title={`${String(data.label)} · ${String(data.detail)}`}>
    <Handle type="source" id="out" position={Position.Right} isConnectable={false} className={styles.diagramTarget}/>
    <Handle type="target" id="in" position={Position.Left} isConnectable={false} className={styles.diagramTarget}/>
    <strong>{String(data.label)}</strong><small>{String(data.detail)}</small>
  </div>;
}
const nodeTypes={groupAnnotation:GroupAnnotation,architectureComponent:DiagramComponent,boundaryPort:BoundaryPort};
const isComponent=(node:Node)=>node.type==="architectureComponent";

function edgeSides(source:XYPosition,target:XYPosition,loop:boolean) {
  if(loop)return {source:Position.Right,target:Position.Bottom};
  const dx=target.x-source.x,dy=target.y-source.y;
  if(Math.abs(dx)>=Math.abs(dy))return dx>=0?{source:Position.Right,target:Position.Left}:{source:Position.Left,target:Position.Right};
  return dy>=0?{source:Position.Bottom,target:Position.Top}:{source:Position.Top,target:Position.Bottom};
}

// Preserve measured dimensions and stable node objects across semantic updates.
function reconcileDiagramNodes(previous:Node[],model:Node[],retained?:ReadonlySet<string>):Node[]{
  const byId=new Map(previous.map(node=>[node.id,node]));
  const equal=(a:object|undefined,b:object|undefined)=>{
    if(a===b)return true;if(!a||!b)return false;
    const aa=Object.entries(a),bb=Object.entries(b);
    return aa.length===bb.length&&aa.every(([key,value])=>Object.hasOwn(b,key)&&Object.is(value,(b as Record<string,unknown>)[key]));
  };
  const next=model.map(spec=>{
    const old=byId.get(spec.id);if(!old)return spec;
    const position=retained?.has(spec.id)?old.position:spec.position;
    if(old.type===spec.type&&old.selected===spec.selected&&old.className===spec.className&&
        old.width===spec.width&&old.height===spec.height&&(!old.dragging||retained?.has(spec.id))&&old.position.x===position.x&&old.position.y===position.y&&
        equal(old.data,spec.data)&&equal(old.style,spec.style))return old;
    return {...old,...spec,position,measured:old.measured,dragging:retained?.has(spec.id)?old.dragging:false};
  });
  return next.length===previous.length&&next.every((node,index)=>node===previous[index])?previous:next;
}

function StructuralCanvas({ replay, replayKey, marks, toolbar, view, components, selectedId, select, selectArea, build, blocked, connectionBlocked=blocked, layoutReadOnly=false, connection, beginConnection, pickConnectionTarget, workingVersion, move, document, openedEdge, selectEdge, enter, groups, multi, focusRequest }: {
  replay?:ReplayLayer|undefined; replayKey?:object|undefined; marks?:CanvasOverlay["marks"]; toolbar:ReactNode; view: StructuralView; components: Component[]; selectedId: string; select: (id: string, additive?: boolean) => void; selectArea: (ids: string[], additive: boolean) => void; build:boolean; blocked: boolean; workingVersion:number;
  connectionBlocked?:boolean; layoutReadOnly?:boolean; connection?:ConnectionGesture;
  beginConnection:(id:string,anchor?:ConnectionPoint)=>void; pickConnectionTarget:(id:string,anchor:ConnectionPoint)=>void;
  document: ArchitectureDocument; openedEdge: string; selectEdge: (id: string) => void;
  enter: (id:string)=>void; groups:Group[];multi:string[];focusRequest:number;
  move: (positions: ReadonlyMap<string, XYPosition>) => ReturnType<Commands["dispatch"]>;
}) {
  const instance=useRef<ReactFlowInstance<Node,Edge>|null>(null);
  const [initialized,setInitialized]=useState(false);
  const [zoomPercent,setZoomPercent]=useState(100);
  const lasso=useRef<{x:number;y:number;pointerId:number}|null>(null);
  const [area,setArea]=useState<{left:number;top:number;width:number;height:number}>();
  /** Shift and drag on the background. The diagram library must not see the gesture, or it would pan. */
  const startsLasso=(event:ReactPointerEvent|ReactMouseEvent)=>event.shiftKey&&event.button===0&&!connection&&event.target instanceof Element&&
    !!event.target.closest(".react-flow__pane")&&!event.target.closest(".react-flow__node");
  const endLasso=()=>{lasso.current=null;setArea(undefined);};
  const [wirePointer,setWirePointer]=useState<XYPosition>();
  useEffect(()=>{if(connection?.phase!=="pick")setWirePointer(undefined);},[connection?.phase]);
  const fitted=useRef(0);
  useEffect(()=>{if(focusRequest&&focusRequest!==fitted.current&&initialized&&selectedId){
    fitted.current=focusRequest;void instance.current?.fitView({nodes:[{id:selectedId}],maxZoom:1.5,padding:.4});
  }},[focusRequest,initialized,selectedId]);
  // React Flow owns the transient node measurements and pointer positions.
  // Never rebuild the entire controlled array on each pointer-move callback.
  const activeDrag=useRef<ReadonlySet<string>|null>(null);
  const pendingDrag=useRef<{ids:ReadonlySet<string>;workingVersion:number}|null>(null);
  const savingDrag=useRef(false);
  const visuals=useVisuals();
  const markers=useMemo(()=>boundaryMarkers(document,view,new Set(components.map(({id})=>id))),[document,view,components]);
  const modelNodes=useMemo<Node[]>(()=>{
    const interiors=new Set(Object.values(document.semantic.scopes).map(scope=>scope.ownerComponentId));
    const nodes:Node[]=components.flatMap(component=>{
      const saved=view.layoutByEntityId[component.id];if(!saved)return [];
      const definition=definitionOf(document,component);
      return [{id:component.id,type:"architectureComponent",position:{x:saved.x,y:saved.y},
        width:184,height:70,initialWidth:184,initialHeight:70,
        data:{mark:marks&&(marks[component.id]??"dimmed"),label:component.name,category:definition?.category??"Structure",definition,visual:definition&&visuals.get(visualKey(definition.visualRef)),
          subtitle:definition?.name!==component.name?definition?.name??"Component":definition?.category??"Component",
          interior:interiors.has(component.id),connection:connection?.originId===component.id?"origin":connection?.targetId===component.id?"target":undefined},selected:component.id===selectedId||multi.includes(component.id),
        className:multi.includes(component.id)?styles.multiSelected:undefined}];
    });
    const annotations:Node[]=groups.flatMap(g=>{
      const points=g.memberIds.flatMap(id=>view.layoutByEntityId[id]?[view.layoutByEntityId[id]!]:[]);
      if(!points.length)return [];
      const minX=Math.min(...points.map(p=>p.x))-20,maxX=Math.max(...points.map(p=>p.x))+204;
      const minY=Math.min(...points.map(p=>p.y))-38,maxY=Math.max(...points.map(p=>p.y))+89;
      return [{id:"group:"+g.id,type:"groupAnnotation",position:{x:minX,y:minY},data:{label:g.name+(view.groupStateById?.[g.id]?.collapsed?" (collapsed)":"")},
        width:maxX-minX,height:maxY-minY,style:{pointerEvents:"none"},draggable:false,selectable:false,connectable:false,zIndex:-1}];
    });
    const boundary:Node[]=markers.map(({id,name,detail,position,target})=>({id:"boundary:"+id,type:"boundaryPort",position:{x:position.x-boundaryCard.width/2,y:position.y-boundaryCard.height/2},
      width:boundaryCard.width,height:boundaryCard.height,initialWidth:boundaryCard.width,initialHeight:boundaryCard.height,data:{label:name,detail,target},draggable:false,selectable:false,connectable:false}));
    return [...annotations,...boundary,...nodes];
  },[components,view,document,groups,multi,selectedId,connection?.originId,connection?.targetId,visuals,marks,markers]);
  const latestModel=useRef(modelNodes);latestModel.current=modelNodes;
  const [flowNodes,setFlowNodes,onNodesChange]=useNodesState(modelNodes);
  const handleNodesChange=useCallback<OnNodesChange<Node>>((changes)=>{
    // Persisted create/delete is exclusively a domain command. Dimensions and
    // selection are local, and only the active gesture may change positions.
    onNodesChange(new NodeChangeset(changes.toArray().filter(change=>{
      if(change.type==="dimensions"||change.type==="select")return true;
      if(change.type!=="position"||!change.position)return false;
      return (!!activeDrag.current?.has(change.id)&&!blocked||!!pendingDrag.current?.ids.has(change.id))&&
        Number.isFinite(change.position.x)&&Number.isFinite(change.position.y);
    })));
  },[blocked,onNodesChange]);
  useLayoutEffect(()=>{
    // Authoritative edits (including undo/redo) replace positions only once
    // the branch version advances. Preserve pointer drafts until then.
    if(pendingDrag.current&&pendingDrag.current.workingVersion!==workingVersion)pendingDrag.current=null;
    const retained=activeDrag.current??pendingDrag.current?.ids;
    setFlowNodes(previous=>reconcileDiagramNodes(previous,modelNodes,retained));
  },[modelNodes,workingVersion,setFlowNodes]);
  useLayoutEffect(()=>{
    if(!build&&activeDrag.current){
      activeDrag.current=null;
      setFlowNodes(previous=>reconcileDiagramNodes(previous,latestModel.current,pendingDrag.current?.ids));
    }
  },[build,setFlowNodes]);
  const nodes=flowNodes.filter(isComponent);
  const fitNodes=nodes.filter(n=>multi.length?multi.includes(n.id):n.id===selectedId);
  const visible = new Set(nodes.map(({ id }) => id));
  const positions=new Map(nodes.map(node=>[node.id,node.position]));
  const center=(id:string|undefined)=>{const node=id&&nodes.find(n=>n.id===id);return node?{x:node.position.x+92,y:node.position.y+35}:undefined;};
  const wireStart=center(connection?.originId);
  const wireEnd=connection?.phase==="target"?center(connection.targetId):connection?.phase==="pick"?wirePointer:undefined;
  const wire=wireStart&&wireEnd&&connection?(connection.direction==="out"?{from:wireStart,to:wireEnd}:{from:wireEnd,to:wireStart}):undefined;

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
    const route=view.routeByRelationshipId?.[edge.id];
    // A link to the same component needs waypoints to have a visible route.
    const points=route&&(!loop||route.waypoints.length)?routedPoints(center(edge.source.componentId)!,center(edge.target.componentId)!,route):undefined;
    const sides=edgeSides(positions.get(edge.source.componentId)!,positions.get(edge.target.componentId)!,loop);
    return {
      id: edge.id, source: edge.source.componentId, target: edge.target.componentId,
      type: points ? "routed" : loop || group.length > 1 ? "offset" : "smoothstep", data: points ? { points } : { offset }, selected: openedEdge === edge.id,
      sourceHandle:`out-${sides.source}`,targetHandle:`in-${sides.target}`, label: edge.label || relationshipName(document, edge),
      labelStyle:{fill:"var(--sa-text)",fontSize:11},labelBgStyle:{fill:"var(--sa-panel)",fillOpacity:.96},labelBgPadding:[5,3],labelBgBorderRadius:4,
      style: { stroke: appearance.color, strokeDasharray: appearance.dash,
        strokeWidth: openedEdge === edge.id ? 3.5 : 2.2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: appearance.color },
    };
  }));
  const boundaryEdges:Edge[]=markers.flatMap(({id,inbound,target})=>target&&visible.has(target)?[{id:"boundary:"+id,selectable:false,
    source:inbound?"boundary:"+id:target,target:inbound?target:"boundary:"+id,sourceHandle:inbound?"out":`out-${Position.Right}`,targetHandle:inbound?`in-${Position.Left}`:"in",
    type:"smoothstep",style:{stroke:"var(--sa-boundary)",strokeDasharray:"5 4",strokeWidth:1.6},markerEnd:{type:MarkerType.ArrowClosed,color:"var(--sa-boundary)"}}]:[]);
  return (
    <section className={styles.diagramPanel} aria-label="Diagram">
      <div className={styles.diagramFrame}>
      <div className={styles.structuralCanvas} aria-label="Structural canvas" data-connecting={connection?.phase==="pick"}
        onPointerDownCapture={event=>{if(!startsLasso(event))return;event.preventDefault();event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);lasso.current={x:event.clientX,y:event.clientY,pointerId:event.pointerId};}}
        onMouseDownCapture={event=>{if(startsLasso(event)){event.preventDefault();event.stopPropagation();}}}
        onPointerUp={event=>{
          const start=lasso.current,flow=instance.current;if(!start||start.pointerId!==event.pointerId)return;
          endLasso();if(!flow||Math.hypot(event.clientX-start.x,event.clientY-start.y)<4)return;
          const a=flow.screenToFlowPosition(start,{snapToGrid:false}),b=flow.screenToFlowPosition({x:event.clientX,y:event.clientY},{snapToGrid:false});
          const inside=(from:number,to:number,value:number)=>value>=Math.min(from,to)&&value<=Math.max(from,to);
          selectArea(nodes.filter(({position})=>inside(a.x,b.x,position.x+92)&&inside(a.y,b.y,position.y+35)).map(({id})=>id),true);
        }}
        onPointerCancel={endLasso} onLostPointerCapture={endLasso}
        onPointerMove={event=>{const start=lasso.current;
          if(start){const box=event.currentTarget.getBoundingClientRect();setArea({left:Math.min(start.x,event.clientX)-box.left,top:Math.min(start.y,event.clientY)-box.top,width:Math.abs(event.clientX-start.x),height:Math.abs(event.clientY-start.y)});return;}
          if(connection?.phase==="pick"&&instance.current)setWirePointer(instance.current.screenToFlowPosition({x:event.clientX,y:event.clientY},{snapToGrid:false}));}}
        onPointerLeave={()=>{if(connection?.phase==="pick")setWirePointer(undefined);}}>
        <ReactFlow nodes={flowNodes} onNodesChange={handleNodesChange} edges={[...edges,...boundaryEdges]} edgeTypes={edgeTypes} nodeTypes={nodeTypes} onInit={i=>{instance.current=i;setInitialized(true);setZoomPercent(Math.round(i.getZoom()*100));}} onMove={(_event,viewport)=>setZoomPercent(Math.round(viewport.zoom*100))} fitView fitViewOptions={{maxZoom:1.15,padding:.20}} minZoom={.12} maxZoom={2.5} nodesDraggable={!blocked&&!connection} nodesConnectable={false}
          deleteKeyCode={null} multiSelectionKeyCode={null} selectionKeyCode={null} disableKeyboardA11y
          onEdgeClick={(_event, edge) => {if(!connection&&!edge.id.startsWith("boundary:"))selectEdge(edge.id);}}
          onNodeContextMenu={(event,node)=>{if(!isComponent(node))return;event.preventDefault();
            if(!connectionBlocked)beginConnection(node.id,{x:event.clientX,y:event.clientY});}}
          onNodeClick={(event,node) => {
            if(node.type==="boundaryPort"&&!connection&&typeof node.data.target==="string")select(node.data.target);
            if(!isComponent(node))return;
            if(connection){if(connection.phase==="pick")pickConnectionTarget(node.id,{x:event.clientX,y:event.clientY});}
            else select(node.id,event.shiftKey||event.ctrlKey||event.metaKey);}}
          onNodeDoubleClick={(_event,node)=>{if(!connection&&isComponent(node))enter(node.id);}}
          onNodeDragStart={(_event,node)=>{
            if(blocked||connection||savingDrag.current)return;
            // Dragging one of several selected components moves all of them.
            activeDrag.current=new Set(multi.includes(node.id)?nodes.filter(({id})=>multi.includes(id)).map(({id})=>id):[node.id]);select(node.id);
          }}
          onNodeDragStop={async (_event,node,dragged)=>{
            const ids=activeDrag.current;
            if(!ids?.has(node.id))return;
            activeDrag.current=null;
            const positions=new Map((dragged.some(({id})=>id===node.id)?dragged:[node]).flatMap(({id,position:{x,y}})=>{
              const saved=view.layoutByEntityId[id];
              return ids.has(id)&&saved&&Number.isFinite(x)&&Number.isFinite(y)&&(saved.x!==x||saved.y!==y)?[[id,{x,y}] as const]:[];
            }));
            if(blocked||savingDrag.current||!positions.size){
              setFlowNodes(previous=>reconcileDiagramNodes(previous,latestModel.current));return;
            }
            savingDrag.current=true;pendingDrag.current={ids,workingVersion};
            // Keep the drop visible; onNodesChange has already moved the nodes.
            setFlowNodes(previous=>previous.map(n=>{const position=positions.get(n.id);return position?{...n,position,dragging:false}:n;}));
            try{
              const result=await move(positions);
              if(!result){pendingDrag.current=null;setFlowNodes(previous=>reconcileDiagramNodes(previous,latestModel.current));}
            }catch{
              pendingDrag.current=null;setFlowNodes(previous=>reconcileDiagramNodes(previous,latestModel.current));
            }finally{savingDrag.current=false;}
          }}>
          {wire&&<ViewportPortal><div aria-hidden="true" className={styles.diagramWirePreview}
            style={{left:wire.from.x,top:wire.from.y,width:Math.hypot(wire.to.x-wire.from.x,wire.to.y-wire.from.y),
              transform:"rotate("+Math.atan2(wire.to.y-wire.from.y,wire.to.x-wire.from.x)+"rad)"}}/></ViewportPortal>}
          {replay&&<DiagramReplay replay={replay} replayKey={replayKey} nodes={flowNodes} edges={[...edges,...boundaryEdges]} ready={initialized}/>}
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="var(--sa-dots)" bgColor="var(--sa-canvas)" />
          <MiniMap pannable zoomable nodeColor={node=>node.selected?"var(--sa-accent)":node.type==="groupAnnotation"?"var(--sa-line-strong)":"#6e87a9"} nodeStrokeColor="#7d8798" maskColor="var(--sa-map-mask)" bgColor="var(--sa-bg)" ariaLabel="Diagram overview" width={128} height={88} />
        </ReactFlow>
        {area&&<div className={styles.lasso} style={area} aria-hidden="true"/>}
      </div>
      {!nodes.length&&<div className={styles.diagramBlank} role="status"><h3>Nothing here yet</h3><p>{build?"Pick a component from the catalog on the left to add it.":"Switch to Edit to add components."}</p></div>}
      <div className={styles.worldCamera} role="group" aria-label="Diagram camera">
        {toolbar}
        <span className={styles.toolDivider} aria-hidden="true"/>
        <button type="button" title="Zoom out" aria-label="Zoom out" disabled={!initialized} onClick={()=>void instance.current?.zoomOut()}><UiIcon name="minus" size={16}/></button>
        <span className={styles.zoomValue}>{zoomPercent}%</span>
        <button type="button" title="Zoom in" aria-label="Zoom in" disabled={!initialized} onClick={()=>void instance.current?.zoomIn()}><UiIcon name="plus" size={16}/></button>
        <button type="button" title="Fit diagram" aria-label="Fit diagram" disabled={!initialized||!nodes.length} onClick={()=>void instance.current?.fitView({maxZoom:1.15,padding:.20})}><UiIcon name="fit" size={16}/></button>
        <button type="button" title="Go to the selection" aria-label="Go to the selection" disabled={!initialized||!fitNodes.length} onClick={()=>void instance.current?.fitView({nodes:fitNodes,maxZoom:1.5,padding:.4})}><UiIcon name="target" size={16}/></button>
      </div>
      </div>
      <div className={styles.worldBottom}>
        <span className={styles.canvasHint}>{connection?.phase==="pick"?"Click the component to connect to · Esc cancels":"Drag the background to move · Scroll to zoom"+(build&&!layoutReadOnly?" · Drag a component to place it elsewhere":"")}</span>
        <CanvasHelp legend={Object.values(edgeStyles)} keys={diagramKeys}/>
      </div>
    </section>
  );
}

function ComponentInspector({ component, definition, view, commands, blocked, enter,onCatalogSaved,portFocus,openArtifact,showConnections,onDelete }: {
  component: Component; definition?: Definition; view?: View; commands: Commands; blocked: boolean;
  enter: (id: string) => void; onCatalogSaved:()=>void; portFocus?:{id:string;request:number}; openArtifact:(id:string)=>void;showConnections:()=>void; onDelete: () => void;
}) {
  const [draftName, setDraftName] = useState<string>(), [draftDescription, setDraftDescription] = useState<string>();
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const properties = definition?.properties ?? [];
  const name = draftName ?? component.name;
  const portDetails=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{if(portFocus&&portDetails.current)portDetails.current.open=true;},[portFocus]);
  const related=Object.values(commands.working.state.semantic.relationships??{}).filter(e=>e.source.componentId===component.id||e.target.componentId===component.id);
  const ports = Object.values(commands.working.state.semantic.interfaces ?? {})
    .filter((entry) => entry.ownerComponentId === component.id);

  const text = (key: string) => draftValues[key] ?? valueText(component.values?.[key]);
  const changed = draftName !== undefined || draftDescription !== undefined || Object.keys(draftValues).length > 0;

  return (
    <section aria-label="Component inspector">
      <div className={styles.inspectorTitle}><span className={styles.inspectorArt}><ComponentArt definition={definition} size={64}/></span><div><h3>{component.name}</h3><small>{definition?.name??"Unknown definition"} · {definition?.category??"Component"}</small></div></div>
      {definition?.description&&<p className={styles.definitionDescription}>{definition.description}</p>}
      <form className={styles.scopeForm} onSubmit={async (event) => {
        event.preventDefault();
        setError("");
        const read = readValues(properties, text);
        if (read.problem !== undefined) { setError(read.problem); return; }
        const result = await commands.dispatch({ kind: "component.update", payload: { id: component.id, name: name.trim(), values: read.values, ...(draftDescription !== undefined && { description: draftDescription }) } });
        if (result) { setDraftName(undefined); setDraftDescription(undefined); setDraftValues({}); }
      }}>
        <label>Name <input value={name} required maxLength={256} disabled={blocked}
          onChange={(event) => setDraftName(event.target.value)} /></label>
        <label>Description <textarea rows={3} maxLength={4096} disabled={blocked} value={draftDescription ?? component.description ?? ""} placeholder="What this component does here"
          onChange={(event) => setDraftDescription(event.target.value)} /></label>
        <PropertyFields properties={properties} text={text} change={(key, next) => setDraftValues((current) => ({ ...current, [key]: next }))} document={commands.working.state} disabled={blocked} />
        {error && <p role="alert">{error}</p>}
        <div className={styles.editorActions}>
          <button type="submit" className={changed ? styles.primaryAction : undefined} disabled={blocked || !name.trim() || !changed}>Save changes</button>
          {changed && <button type="button" disabled={blocked} onClick={() => {
            setDraftName(undefined); setDraftDescription(undefined); setDraftValues({}); setError("");
          }}>Discard</button>}
        </div>
      </form>
      <details className={styles.inspectorSection} ref={portDetails}><summary><UiIcon name="plug" size={16}/>Ports ({ports.length})</summary><PortEditor componentId={component.id} commands={commands} blocked={blocked} focus={portFocus} openArtifact={openArtifact}/></details>
      <button type="button" className={styles.inspectorLink} onClick={showConnections}><UiIcon name="link" size={16}/> Connections ({related.length}) <UiIcon name="right" size={14}/></button>
      <details className={styles.inspectorSection}><summary><UiIcon name="box" size={16}/> Position and interior</summary>
        <InteriorAction component={component} commands={commands} blocked={blocked} enter={enter} />
        {view?.kind==="world"&&<WorldPositionEditor key={view.id} view={view} id={component.id} commands={commands} blocked={blocked}/>}
        {view?.kind === "structural" && <PositionEditor key={view.id} componentId={component.id} view={view} commands={commands} blocked={blocked} />}
      </details>
      <details className={styles.inspectorSection}><summary><UiIcon name="gear" size={16}/> Advanced</summary>
        <dl className={styles.identity}><dt>Component ID</dt><dd><code>{component.id}</code></dd><dt>Definition</dt><dd><code>{component.definitionRef.definitionId}@{component.definitionRef.version}</code></dd></dl>
        <CompositeCapture component={component} commands={commands} blocked={blocked} onSaved={onCatalogSaved}/>
        <UpgradeEditor component={component} commands={commands} blocked={blocked}/>
        <TagsEditor key={JSON.stringify(component.tags??[])} component={component} commands={commands} blocked={blocked}/>
      </details>
      <button className={styles.dangerAction} type="button" disabled={blocked} onClick={onDelete}><UiIcon name="trash" size={15}/> Delete component…</button>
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
