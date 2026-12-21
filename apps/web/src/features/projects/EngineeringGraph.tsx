import {Background,Controls,ReactFlow,useNodesState,MarkerType} from "@xyflow/react";
import type {Node,Edge} from "@xyflow/react";
import {useMemo,useEffect,useRef} from "react";
import type {useBranchCommands} from "./useBranchCommands.js";
import styles from "./projects.module.css";
type Commands=ReturnType<typeof useBranchCommands>;
export type GraphItem={id:string;label:string};
export type GraphLink={id:string;source:string;target:string;label:string};
export function EngineeringGraph({id,items,links,commands,blocked,title}:{id:string;items:GraphItem[];links:GraphLink[];commands:Commands;blocked:boolean;title:string}){
 const positions=commands.working.state.presentation.engineeringLayouts?.[id];
 const signature=JSON.stringify({items,positions});
 const model=useMemo<Node[]>(()=>items.map((item,i)=>({id:item.id,position:positions?.[item.id]??{x:(i%3)*270,y:Math.floor(i/3)*180},data:{label:item.label},style:{width:230,whiteSpace:"pre-wrap",background:"#19313c",border:"1px solid #6e9aa4",color:"#e5f4f4",textAlign:"left"}})),[signature]);
 const [nodes,setNodes,onNodesChange]=useNodesState(model);
 const dragging=useRef(false);
 useEffect(()=>{if(!dragging.current)setNodes(model);},[model,setNodes]);
 const edges:Edge[]=links.map(l=>({...l,markerEnd:{type:MarkerType.ArrowClosed},style:{stroke:"#83cbd2"},labelStyle:{fill:"#e5f4f4"},labelBgStyle:{fill:"#21343d"}}));
 return <section className={styles.engineeringSection}><h3>{title}</h3><div className={styles.engineeringGraph}>
 <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNodesChange} fitView nodesDraggable={!blocked} nodesConnectable={false} elementsSelectable={false} deleteKeyCode={null} onNodeDragStart={()=>{dragging.current=true;}} onNodeDragStop={async(_,node)=>{dragging.current=false;const ok=await commands.dispatch({kind:"engineering.layout",payload:{id,nodeId:node.id,position:node.position}});if(!ok)setNodes(model);}}><Background color="#56727d" gap={22}/><Controls showInteractive={false}/></ReactFlow>
 </div><small>Drag nodes to arrange this projection. The logical model and architecture layouts are unchanged.</small></section>;
}
