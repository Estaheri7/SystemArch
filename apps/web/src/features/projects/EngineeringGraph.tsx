import {Background,BackgroundVariant,Controls,Handle,ReactFlow,useNodesState,MarkerType,Position,MiniMap} from "@xyflow/react";
import type {Node,Edge,NodeProps} from "@xyflow/react";
import {useMemo,useEffect,useRef} from "react";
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
 </div><small>Drag nodes to arrange this projection. The logical model and architecture layouts are unchanged.</small></section>;
}
