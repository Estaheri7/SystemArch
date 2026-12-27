import { UiIcon } from "../../components/UiIcon.js";
import { AppRail, useReviewBadge } from "./AppRail.js";
import type { RailItem } from "./AppRail.js";
import { CommandMenu } from "./CommandMenu.js";
import type { Command } from "./CommandMenu.js";
import type { EngineeringFocus } from "./EngineeringWorkspace.js";
import { mayDiscardDraft } from "./unsaved-draft.js";
import { sampleProjectId } from "@systemarch/local-http";
import type { Project } from "@systemarch/local-http";
import type { TraceRef } from "@systemarch/domain";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { archiveProject, duplicateProject, errorMessage, openProject, projectPage, readProject, updateProject } from "./api.js";
import { SampleGuide } from "./SampleGuide.js";
import { SampleTour } from "./SampleTour.js";
import { StructuralEditor } from "./StructuralEditor.js";
import { localGet, localSet } from "./VisualManagement.js";
import { ScopeEditor } from "./ScopeEditor.js";
import { useBranchCommands } from "./useBranchCommands.js";
import { AnalysisPanel } from "../analysis/AnalysisPanel.js";
import { ThemeSwitch } from "../../components/ThemeSwitch.js";
import { currentTheme, setTheme } from "../../lib/theme.js";
import { contentHash } from "@systemarch/domain";
import { Playback } from "../simulation/playback/playback.js";
import { PlayPicker } from "../simulation/playback/PlayPicker.js";
import type { ReplaySpec } from "../simulation/playback/playback.js";
import type { CanvasOverlay } from "./canvas-overlay.js";
import { FilesPanel } from "../exchange/FilesPanel.js";
import { LibraryPanel } from "../exchange/LibraryPanel.js";
import { SimulationPanel } from "../simulation/SimulationPanel.js";
import { HistoryPanel } from "../history/HistoryPanel.js";
import { AgentsPanel, useAgents } from "../agents/AgentsPanel.js";
import { useExternalChanges } from "../agents/external-changes.js";
import styles from "./projects.module.css";

type WorkspaceTool = "analysis" | "simulation" | "history" | "library" | "files" | "agents";
const tools: (RailItem & { id: WorkspaceTool })[] = [
  { id: "analysis", label: "Analyze", icon: "search" },
  { id: "simulation", label: "Simulate", icon: "play" },
  { id: "history", label: "History", icon: "clock" },
  { id: "library", label: "Library", icon: "grid" },
  { id: "files", label: "Files", icon: "folder" },
];
const sections: RailItem[] = [{ id: "architecture", label: "Architecture", icon: "box" }, { id: "engineering", label: "Engineering", icon: "file" }];
const toolPanels = { analysis: AnalysisPanel, simulation: SimulationPanel, history: HistoryPanel, library: LibraryPanel, files: FilesPanel, agents: AgentsPanel };
type OpenProject = Awaited<ReturnType<typeof openProject>>;

export function ProjectWorkspace({ id }: { id: string }) {
  const [opened, setOpened] = useState<OpenProject>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);

  function reload() {
    setOpened(undefined);
    setFailure("");
    setAttempt((current) => current + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(window.location.search);
    void openProject(id, controller.signal, {
      branchId: query.get("branch") ?? undefined, revisionId: query.get("revision") ?? undefined,
    }).then((project) => {
      if (!controller.signal.aborted) setOpened(project);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure(errorMessage(error));
    });
    return () => controller.abort();
  }, [id, attempt]);

  return (
    <main className={styles.workbenchPage}>
      {opened ? <ProjectDetails opened={opened} /> : (
        <section className={styles.openingPanel}>
          <nav aria-label="Project navigation"><a href="/">All projects</a></nav>
          <h1>Project workspace</h1>
          {failure ? (
            <>
              <p role="alert">{failure}</p>
              <button type="button" onClick={reload}>Retry project</button>
            </>
          ) : <p role="status">Opening project…</p>}
        </section>
      )}
    </main>
  );
}

function ProjectDetails({ opened }: { opened: OpenProject }) {
  const [project, setProject] = useState(opened.project);
  const [name, setName] = useState(project.name), [description, setDescription] = useState(project.description);
  const [copyName, setCopyName] = useState(project.name.length <= 249 ? `${project.name} (copy)` : "");
  const [busy, setBusy] = useState(false);
  const [drawer,setDrawer]=useState(false), drawerRef=useRef<HTMLElement>(null);
  // Drafts in the drawer stay when it closes.
  useEffect(()=>{
    if(!drawer)return;
    const outside=(event:PointerEvent)=>{if(event.target instanceof Element&&!drawerRef.current?.contains(event.target)&&!event.target.closest("[aria-controls=project-settings-drawer]"))setDrawer(false);};
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.stopPropagation();setDrawer(false);}};
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("keydown",escape,true);
    return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape,true);};
  },[drawer]);
  const [feedback, setFeedback] = useState<{ kind: "updated" | "error"; message: string }>();

  async function change(action: () => Promise<Project>, message: string) {
    if (busy) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      setProject(await action());
      setFeedback({ kind: "updated", message });
    } catch (error) {
      setFeedback({ kind: "error", message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function copy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !copyName.trim()) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const duplicate = await duplicateProject(project.id, project.metaVersion, copyName);
      window.location.assign(projectPage(duplicate.id));
    } catch (error) {
      setFeedback({ kind: "error", message: errorMessage(error) });
      setBusy(false);
    }
  }

  const edited = !!name.trim() && (name.trim() !== project.name || description !== project.description);
  const { branch, revision } = opened;
  const [chosenMode,setMode]=useState<"build"|"explore">("build");
  // A saved revision is immutable, so its workspace always stays read-only.
  const mode=revision?"explore":chosenMode;
  const [engineering,setEngineering]=useState<EngineeringFocus>();
  const [tool,setTool]=useState<WorkspaceTool>();
  const [overlay,setOverlay]=useState<CanvasOverlay>();
  const openTool=(next:WorkspaceTool|undefined)=>{if(next===tool&&!engineering||!mayDiscardDraft())return;setEngineering(undefined);setTool(next);};
  const [replay,setReplay]=useState<Playback>(),[replayEnded,setReplayEnded]=useState(false),[picking,setPicking]=useState(false);
  const branchCommands = useBranchCommands(project.id, branch.id, opened.working);
  const commands = { ...branchCommands,
    dispatch: (intent:Parameters<typeof branchCommands.dispatch>[0]) => mode==="build"?branchCommands.dispatch(intent):undefined,
    retry: () => mode==="build"?branchCommands.retry():undefined,
    refresh: () => revision?Promise.resolve(undefined):branchCommands.refresh(),
  };
  const { working } = commands;
  // A replay shows one exact model, so a change to the model ends it. Layout changes keep it.
  useEffect(()=>{
    if(!replay)return;
    let active=true;
    void contentHash(working.state.semantic).then(hash=>{if(active&&hash!==replay.spec.semanticHash){replay.pause();setReplay(undefined);setReplayEnded(true);}});
    return()=>{active=false;};
  },[replay,working.state.semantic]);
  const showReplay=(spec:ReplaySpec)=>{
    if(!mayDiscardDraft())return;
    setOverlay(undefined);setReplayEnded(false);setEngineering(undefined);setTool(undefined);
    setReplay(new Playback(spec,window.matchMedia("(prefers-reduced-motion: reduce)").matches));
  };
  const [watchAgents,setWatchAgents]=useState(!revision),agents=useAgents(watchAgents);
  const agentsOn=agents.overview?.enabled??false;
  // One request finds out whether the feature is on. Nothing repeats while it is off and its page is closed.
  useEffect(()=>{if(agents.overview||agents.problem)setWatchAgents(!revision&&(agentsOn||tool==="agents"));},[agents.overview,agents.problem,agentsOn,tool,revision]);
  const external=useExternalChanges(agentsOn&&!revision,branch.id,branchCommands);
  const sample=project.id===sampleProjectId;
  const [tips,setTips]=useState(()=>localGet("systemarch.sample-tips",true,(value):value is boolean=>typeof value==="boolean"));
  const showTips=(shown:boolean)=>{setTips(shown);localSet("systemarch.sample-tips",shown);};
  const tour=sample?Object.values(working.state.semantic.artifacts??{}).find((artifact)=>artifact.kind==="documentation"&&artifact.tags.includes("start here")):undefined;
  const [touring,setTouring]=useState(false);
  const ToolPanel = tool && toolPanels[tool];
  const openEngineering=()=>{if(engineering||!mayDiscardDraft())return;setTool(undefined);setEngineering({});};
  const openSection=(id:string)=>{if(id==="engineering")openEngineering();else openTool(id==="architecture"?undefined:id as WorkspaceTool);};
  const reviewBadge=useReviewBadge(working.state);
  const railItems=[...sections,...(revision?[]:tools.map(item=>item.id==="analysis"?{...item,badge:reviewBadge}:item))];
  const [jump,setJump]=useState<{ref:TraceRef;request:number}>();
  const go=(ref:TraceRef)=>setJump(previous=>({ref,request:(previous?.request??0)+1}));
  const searchable=():Command[]=>{
    const {components,artifacts}=working.state.semantic;
    return [
      ...railItems.map(({id,label,icon}):Command=>({id,label,icon,kind:"Section",run:()=>openSection(id)})),
      ...(revision?[]:[
        {id:"mode",label:mode==="build"?"Switch to View":"Switch to Edit",kind:"Action",icon:mode==="build"?"eye" as const:"edit" as const,run:()=>setMode(mode==="build"?"explore":"build")},
        {id:"agents",label:"Manage external agents",kind:"Action",icon:"plug" as const,run:()=>openTool("agents")},
      ]),
      {id:"settings",label:"Project settings",kind:"Action",icon:"gear",run:()=>setDrawer(true)},
      {id:"theme",label:"Switch between the dark and light theme",kind:"Action",icon:"eye",run:()=>setTheme(currentTheme()==="light"?"dark":"light")},
      ...Object.values(components).map((component):Command=>({id:component.id,label:component.name,kind:"Component",icon:"box",run:()=>go({kind:"component",id:component.id})})),
      ...Object.values(artifacts??{}).map((artifact):Command=>({id:artifact.id,label:artifact.title,kind:"Document",icon:"file",run:()=>go({kind:"artifact",id:artifact.id})})),
    ];
  };
  return (
    <>
      <AppRail items={railItems} current={engineering?"engineering":tool??"architecture"} open={openSection}
        settings={{open:drawer,toggle:()=>setDrawer(!drawer),attention:agentsOn&&agents.overview?.pending?`${agents.overview.pending} open agent proposals`:""}}/>
      <div className={styles.frameMain}>
      <header className={styles.workbenchHeader}>
        <a className={styles.projectPill} href="/" title="Open project list"><strong>{project.name}</strong><UiIcon name="chevron" size={14}/></a>
        <span className={styles.branchPill} title="Current branch"><UiIcon name="branch" size={15}/> <span>{revision?`${revision.label} · read-only`:branch.name}{project.archived?" · archived":""}</span></span>
        {revision&&<a href={projectPage(project.id,branch.id)}>Return to {branch.name}</a>}
        <div className={styles.headerActions}>
          <span className={styles.saveIndicator} data-status={commands.status.kind} role="status">{commands.status.kind==="saving"?"Saving…":commands.status.kind==="loading"?"Loading…":commands.status.kind==="error"||commands.status.kind==="conflict"?"Review required":"Saved"} <span>v{working.workingVersion}</span></span>
          {sample&&!tips&&<button className={styles.iconButton} type="button" title="Show sample tips" aria-label="Show sample tips" onClick={()=>showTips(true)}><UiIcon name="info"/></button>}
          <CommandMenu commands={searchable}/>
        </div>
      </header>
      {external.newer!==undefined&&<div className={styles.externalNotice} role="status"><span>This design was changed elsewhere (version {external.newer}). Your unsaved work is kept.</span><button type="button" onClick={()=>void external.load()}>Load latest</button></div>}
      {sample&&tips&&<SampleGuide page={engineering?"engineering":tool??"architecture"} hide={()=>showTips(false)}
        openTour={tour?()=>setTouring(true):undefined}/>}
      {touring&&tour?.kind==="documentation"&&<SampleTour title={tour.title} text={tour.body.markdown} close={()=>setTouring(false)}/>}
      {replayEnded&&<div className={styles.externalNotice} role="status"><span>The replay ended because the design changed.</span><button type="button" onClick={()=>setReplayEnded(false)}>Dismiss</button></div>}
      {picking&&<PlayPicker projectId={project.id} branchId={branch.id} working={working} showReplay={showReplay} openScenarios={()=>openTool("simulation")} close={()=>setPicking(false)}/>}
      <StructuralEditor replay={replay} stopReplay={()=>setReplay(undefined)} playSimulation={revision?undefined:()=>setPicking(true)} jump={jump} commands={commands} mode={mode} setMode={setMode} engineering={engineering} setEngineering={(focus)=>{setTool(undefined);setEngineering(focus);}}
        overlay={overlay} clearOverlay={()=>setOverlay(undefined)}
        tool={ToolPanel&&((navigate)=><ToolPanel project={project} branch={branch} commands={branchCommands} agents={agents} close={()=>openTool(undefined)} navigate={navigate}
          createFlow={()=>{setTool(undefined);setEngineering({page:"flow"});}}
          showOverlay={next=>{setOverlay(next);openTool(undefined);}} showReplay={showReplay}/>)} />
      </div>
      <aside className={styles.workbenchDrawer} id="project-settings-drawer" ref={drawerRef} hidden={!drawer} aria-label="Settings">
        <div className={styles.drawerHeading}><h2>Settings</h2><button type="button" onClick={()=>setDrawer(false)}><UiIcon name="close" size={14}/> Close</button></div>
        <section className={styles.drawerSection} aria-labelledby="appearance">
          <h2 id="appearance">Appearance</h2>
          <ThemeSwitch className={styles.themeSwitch}/>
        </section>
        <section className={styles.drawerSection} aria-labelledby="project-actions">
        <h2 id="project-actions">Project</h2>
        <form className={styles.form} onSubmit={(event) => {
          event.preventDefault();
          if (!edited) return;
          void change(() => updateProject(project.id, project.metaVersion, name, description), "Project details saved.");
        }}>
          <label>
            Project name
            <input value={name} maxLength={256} required onChange={(event) => setName(event.target.value)} />
          </label>
          <label>
            Description
            <textarea rows={3} value={description} maxLength={65536} onChange={(event) => setDescription(event.target.value)} />
          </label>
          <button type="submit" disabled={busy || !edited}>Save</button>
        </form>
        <form className={styles.form} onSubmit={copy}>
          <label>
            Make a copy named
            <input value={copyName} maxLength={256} required onChange={(event) => setCopyName(event.target.value)} />
          </label>
          <button type="submit" disabled={busy || !copyName.trim()}>Duplicate project</button>
        </form>
        <button type="button" disabled={busy} onClick={() => {
          void change(() => archiveProject(project.id, project.metaVersion, !project.archived),
            project.archived ? "Project restored." : "Project archived.");
        }}>{project.archived ? "Restore project" : "Archive project"}</button>
        {busy && <p role="status">Saving…</p>}
        {feedback && (
          <p role={feedback.kind === "error" ? "alert" : "status"}>{feedback.message}</p>
        )}
        {feedback?.kind === "error" && <button type="button" onClick={() => {
          void change(async () => {
            const refreshed = await readProject(project.id);
            setName(refreshed.name);
            setDescription(refreshed.description);
            return refreshed;
          }, "Project settings reloaded.");
        }}>Reload project settings</button>}
        </section>
        <ScopeEditor commands={commands} readOnly={mode==="explore"} />
        {!revision&&<section className={styles.drawerSection} aria-labelledby="external-agents">
          <h2 id="external-agents">External agents</h2>
          <p>{agentsOn?agents.overview?.pending?`Turned on · ${agents.overview.pending} open ${agents.overview.pending===1?"proposal":"proposals"}`:"Turned on":"Connect a coding agent on this computer. Turned off."}</p>
          <button type="button" onClick={()=>{setDrawer(false);openTool("agents");}}><UiIcon name="plug" size={15}/> Manage agents</button>
        </section>}
        <details className={styles.drawerSection}><summary>Advanced</summary><dl className={styles.identity}>
          <dt>Project ID</dt><dd><code>{project.id}</code></dd>
          <dt>Top level ID</dt><dd><code>{working.state.semantic.rootScopeId}</code></dd>
          <dt>Design version</dt><dd>{working.workingVersion}</dd>
          <dt>Settings version</dt><dd>{project.metaVersion}</dd>
        </dl>
        {drawer&&<><details><summary>Design data (JSON)</summary><pre>{JSON.stringify(working.state.semantic, null, 2)}</pre></details>
        <details><summary>Layout data (JSON)</summary><pre>{JSON.stringify(working.state.presentation, null, 2)}</pre></details></>}
        </details>
      </aside>
    </>
  );
}
