import {Background,BackgroundVariant,Controls,Handle,ReactFlow,useNodesState,MarkerType,Position,MiniMap} from "@xyflow/react";
import type {Node,Edge,NodeProps} from "@xyflow/react";
import {useMemo,useEffect,useRef,useState} from "react";
import {UiIcon} from "../../components/UiIcon.js";
import type {useBranchCommands} from "./useBranchCommands.js";
import styles from "./projects.module.css";
type Commands=ReturnType<typeof useBranchCommands>;
export type GraphItem={id:string;label:string};
export type GraphLink={id:string;source:string;target:string;label:string};
function ProjectionNode({data}:NodeProps) {
  const lines=String(data.label).split("\n"),variant=String(data.variant);
  return <div className={styles.projectionNode} data-variant={variant}>
    <Handle type="target" position={Position.Top} isConnectable={false}/>
    <div className={styles.projectionNodeHeading}><UiIcon name={variant==="erd"?"database":variant==="flow"?"flow":"server"} size={17}/><strong>{lines[0]}</strong></div>
    {!!lines.slice(1).length&&<div className={styles.projectionNodeBody}>{lines.slice(1).map((line,i)=><div key={i}>{line}</div>)}</div>}
    <Handle type="source" position={Position.Bottom} isConnectable={false}/>
  </div>;
}
const projectionTypes={projection:ProjectionNode};
/** The same move as dragging, for keyboard and screen reader use. */
function PositionForm({nodes,disabled,move}:{nodes:Node[];disabled:boolean;move:(id:string,position:{x:number;y:number})=>void}){
 const [chosen,setChosen]=useState(""),node=nodes.find(n=>n.id===chosen)??nodes[0]!;
 return <details className={styles.editorDisclosure}><summary>Set a position</summary>
  <label>Object<select value={node.id} onChange={e=>setChosen(e.target.value)}>{nodes.map(n=><option key={n.id} value={n.id}>{String(n.data.label).split("\n").slice(0,2).join(" · ")}</option>)}</select></label>
  <form key={node.id+node.position.x+","+node.position.y} className={styles.engineeringTwo} onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget),x=Number(data.get("x")),y=Number(data.get("y"));if(Number.isFinite(x)&&Number.isFinite(y))move(node.id,{x,y});}}>
   <label>X<input name="x" type="number" step="any" required defaultValue={node.position.x} disabled={disabled}/></label><label>Y<input name="y" type="number" step="any" required defaultValue={node.position.y} disabled={disabled}/></label>
   <button type="submit" disabled={disabled}>Move object</button></form></details>;
}
export function EngineeringGraph({id,items,links,commands,blocked,title}:{id:string;items:GraphItem[];links:GraphLink[];commands:Commands;blocked:boolean;title:string}){
 const positions=commands.working.state.presentation.engineeringLayouts?.[id];
 const variant=title==="Entity relationship diagram"?"erd":title==="Flow graph"?"flow":"deployment";
 const signature=JSON.stringify({items,positions,variant});
 const model=useMemo<Node[]>(()=>items.map((item,i)=>({id:item.id,type:"projection",position:positions?.[item.id]??{x:(i%3)*270,y:Math.floor(i/3)*180},data:{label:item.label,variant},style:{width:230}})),[signature]);
 const [nodes,setNodes,onNodesChange]=useNodesState(model);
 const dragging=useRef(false);
 useEffect(()=>{if(!dragging.current)setNodes(model);},[model,setNodes]);
 const edges:Edge[]=links.map(l=>({...l,type:"smoothstep",markerEnd:{type:MarkerType.ArrowClosed,color:"#5eead4"},style:{stroke:"#5eead4",strokeWidth:1.6},labelStyle:{fill:"#e8ecf2",fontSize:11},labelBgStyle:{fill:"#181a1f",fillOpacity:.95},labelBgPadding:[4,3],labelBgBorderRadius:4}));
 return <section className={styles.engineeringGraphSection}><h3>{title}</h3><div className={styles.engineeringGraph}>
 {!items.length?<div className={styles.engineeringEmpty}><UiIcon name="flow" size={28}/><h2>No objects to display</h2><p>Add objects in Details and save the artifact.</p></div>:
 <ReactFlow nodes={nodes} edges={edges} nodeTypes={projectionTypes} onNodesChange={onNodesChange} fitView fitViewOptions={{padding:.17,maxZoom:1.25}} nodesDraggable={!blocked} nodesConnectable={false} elementsSelectable={false} deleteKeyCode={null} onNodeDragStart={()=>{dragging.current=true;}} onNodeDragStop={async(_,node)=>{dragging.current=false;const ok=await commands.dispatch({kind:"engineering.layout",payload:{id,nodeId:node.id,position:node.position}});if(!ok)setNodes(model);}}><Background variant={BackgroundVariant.Dots} color="#333b47" bgColor="#121419" gap={22} size={1}/><Controls showInteractive={false}/><MiniMap pannable zoomable nodeColor="#6e87a9" maskColor="#101114b0" bgColor="#101114" width={95} height={70} ariaLabel="Projection overview"/></ReactFlow>}
 </div><small>Drag nodes to arrange this projection, or enter a position. The logical model and architecture layouts are unchanged.</small>
 {!!items.length&&<PositionForm nodes={model} disabled={blocked} move={(nodeId,position)=>void commands.dispatch({kind:"engineering.layout",payload:{id,nodeId,position}})}/>}</section>;
}
