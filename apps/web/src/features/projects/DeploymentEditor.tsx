import { uniqueNames } from "./names.js";
import {engineeringBlockers,quantityUnits} from "@systemarch/domain";
import type {Artifact,ArtifactInput,ArchitectureDocument,TraceRef} from "@systemarch/domain";
import {useState} from "react";
import {EngineeringGraph} from "./EngineeringGraph.js";
import {engineeringGraph} from "@systemarch/interchange/render";
import type {useBranchCommands} from "./useBranchCommands.js";
import styles from "./projects.module.css";
type Deployment=Extract<ArtifactInput,{kind:"deployment"}>;type Env=Deployment["body"]["environments"][number];
const uid=()=>crypto.randomUUID();
export function DeploymentEditor({draft,change,disabled,document}:{draft:Deployment;change:(next:ArtifactInput)=>void;disabled:boolean;document:ArchitectureDocument}){
 const b=draft.body,[selected,setSelected]=useState(b.environments[0]?.id??"");
 const e=b.environments.find(x=>x.id===selected)??b.environments[0];
 const update=(environments:Env[])=>change({...draft,body:{environments}});
 const edit=(delta:Partial<Env>)=>update(b.environments.map(x=>x.id===e?.id?{...x,...delta}:x));
 const blocked=(refs:TraceRef[])=>engineeringBlockers(document,refs).length>0;
 const choose=(label:string,value:string|undefined,items:{id:string;name:string}[],set:(id:string)=>void,optional=true)=><label>{label}<select value={value??""} onChange={x=>set(x.target.value)}>{optional&&<option value="">Unassigned</option>}{items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>;
 const allRefs=(e:Env):TraceRef[]=>[{kind:"environment",id:e.id},...e.zones.map(z=>({kind:"deployment-zone" as const,id:z.id})),...e.resources.flatMap(r=>[{kind:"deployment-resource" as const,id:r.id},...r.capacity.map(c=>({kind:"deployment-capacity" as const,id:c.id}))]),...e.instances.map(i=>({kind:"deployment-instance" as const,id:i.id})),...e.routes.map(r=>({kind:"deployment-route" as const,id:r.id}))];
 return <fieldset className={styles.engineeringFields} disabled={disabled}>
 <h3>Environments</h3><div className={styles.engineeringTwo}>{choose("Environment",e?.id,b.environments,setSelected,false)}
 <button type="button" onClick={()=>{const id=uid();update([...b.environments,{id,name:"Environment",description:"",zones:[],resources:[],instances:[],routes:[]}]);setSelected(id);}}>+ Environment</button></div>
 {e&&<><label>Environment name<input value={e.name} onChange={x=>edit({name:x.target.value})}/></label><label>Description<textarea value={e.description} onChange={x=>edit({description:x.target.value})}/></label>
 <h3>Regions, zones and boundaries</h3>
 {e.zones.map(z=>{const set=(d:Partial<typeof z>)=>edit({zones:e.zones.map(x=>x.id===z.id?{...x,...d}:x)});return <fieldset key={z.id} className={styles.engineeringPicker}>{(["name","region","boundary"] as const).map(k=><label key={k}>{k}<input value={z[k]} onChange={x=>set({[k]:x.target.value})}/></label>)}<button type="button" disabled={blocked([{kind:"deployment-zone",id:z.id}])||e.resources.some(r=>r.zoneId===z.id)} onClick={()=>edit({zones:e.zones.filter(x=>x.id!==z.id)})}>Remove zone</button></fieldset>;})}
 <button type="button" onClick={()=>edit({zones:[...e.zones,{id:uid(),name:"Zone",region:"",boundary:""}]})}>+ Zone</button>
 <h3>Resources</h3>
 {e.resources.map(r=>{const set=(d:Partial<typeof r>)=>edit({resources:e.resources.map(x=>x.id===r.id?{...x,...d}:x)});return <details key={r.id} open className={styles.engineeringSection}><summary>{r.name} · {r.kind}</summary>
 <div className={styles.engineeringTwo}><label>Name<input value={r.name} onChange={x=>set({name:x.target.value})}/></label><label>Resource kind<input value={r.kind} onChange={x=>set({kind:x.target.value})}/></label></div>{choose("Zone",r.zoneId,e.zones,id=>set({zoneId:id||undefined}))}<label>Configuration reference (no secrets)<input value={r.configuration} onChange={x=>set({configuration:x.target.value})}/></label>
 {r.capacity.map(c=>{const cap=(d:Partial<typeof c>)=>set({capacity:r.capacity.map(x=>x.id===c.id?{...x,...d}:x)});return <fieldset key={c.id} className={styles.engineeringPicker}><label>Capacity name<input value={c.name} onChange={x=>cap({name:x.target.value})}/></label><div className={styles.engineeringTwo}><label>Quantity<input type="number" min={0} step="any" value={c.quantity.value} onChange={x=>cap({quantity:{...c.quantity,value:Number(x.target.value)}})}/></label><label>Unit<select value={c.quantity.unit} onChange={x=>cap({quantity:{...c.quantity,unit:x.target.value as typeof c.quantity.unit}})}>{quantityUnits.map(u=><option key={u}>{u}</option>)}</select></label></div><button type="button" disabled={blocked([{kind:"deployment-capacity",id:c.id}])} onClick={()=>set({capacity:r.capacity.filter(x=>x.id!==c.id)})}>Remove capacity</button></fieldset>;})}
 <button type="button" onClick={()=>set({capacity:[...r.capacity,{id:uid(),name:"CPU",quantity:{value:1,unit:"cores"}}]})}>+ Capacity</button><button type="button" disabled={blocked([{kind:"deployment-resource",id:r.id},...r.capacity.map(c=>({kind:"deployment-capacity" as const,id:c.id}))])||e.instances.some(i=>i.resourceId===r.id)||e.routes.some(l=>l.fromId===r.id||l.toId===r.id)} onClick={()=>edit({resources:e.resources.filter(x=>x.id!==r.id)})}>Remove resource</button></details>;})}
 <button type="button" onClick={()=>edit({resources:[...e.resources,{id:uid(),name:"Resource",kind:"compute",capacity:[],configuration:""}]})}>+ Resource</button>
 <h3>What runs where</h3>
 {e.instances.map(i=>{const set=(d:Partial<typeof i>)=>edit({instances:e.instances.map(x=>x.id===i.id?{...x,...d}:x)});return <fieldset key={i.id} className={styles.engineeringPicker}><label>Instance name<input value={i.name} onChange={x=>set({name:x.target.value})}/></label>{choose("Logical component",i.componentId,Object.values(document.semantic.components).map((c,_i,all)=>({...c,name:uniqueNames(all).get(c.id)!})),componentId=>set({componentId}),false)}{choose("Resource",i.resourceId,e.resources,id=>set({resourceId:id||undefined}))}
 <label>Replicas<input type="number" min={1} max={100000} step={1} value={i.replicas} onChange={x=>set({replicas:Number(x.target.value)})}/></label><label>Configuration reference<input value={i.configuration} onChange={x=>set({configuration:x.target.value})}/></label><button type="button" disabled={blocked([{kind:"deployment-instance",id:i.id}])||e.routes.some(r=>r.fromId===i.id||r.toId===i.id)} onClick={()=>edit({instances:e.instances.filter(x=>x.id!==i.id)})}>Remove instance group</button></fieldset>;})}
 <button type="button" disabled={!Object.keys(document.semantic.components).length} onClick={()=>edit({instances:[...e.instances,{id:uid(),name:"Instance",componentId:Object.keys(document.semantic.components)[0]!,replicas:1,configuration:""}]})}>+ Deployment instance</button>
 <h3>Routes</h3>
 {e.routes.map(r=>{const set=(d:Partial<typeof r>)=>edit({routes:e.routes.map(x=>x.id===r.id?{...x,...d}:x)});return <fieldset key={r.id} className={styles.engineeringPicker}>{(["name","protocol","boundary"] as const).map(k=><label key={k}>{k}<input value={r[k]} onChange={x=>set({[k]:x.target.value})}/></label>)}{choose("From",r.fromId,[...e.resources,...e.instances],fromId=>set({fromId}),false)}{choose("To",r.toId,[...e.resources,...e.instances],toId=>set({toId}),false)}<button type="button" disabled={blocked([{kind:"deployment-route",id:r.id}])} onClick={()=>edit({routes:e.routes.filter(x=>x.id!==r.id)})}>Remove route</button></fieldset>;})}
 <button type="button" disabled={e.resources.length+e.instances.length<2} onClick={()=>{const nodes=[...e.resources,...e.instances];edit({routes:[...e.routes,{id:uid(),name:"Route",fromId:nodes[0]!.id,toId:nodes[1]!.id,protocol:"",boundary:""}]});}}>+ Route</button>
 <button type="button" disabled={blocked(allRefs(e))} onClick={()=>{if(window.confirm("Remove this environment and its resources, instances and routes?"))update(b.environments.filter(x=>x.id!==e.id));}}>Remove environment</button></>}
 </fieldset>;
}
export function DeploymentProjection({artifact,commands,blocked}:{artifact:Extract<Artifact,{kind:"deployment"}>;commands:ReturnType<typeof useBranchCommands>;blocked:boolean}){
 const [id,setId]=useState(artifact.body.environments[0]?.id??""),e=artifact.body.environments.find(e=>e.id===id)??artifact.body.environments[0];if(!e)return null;
 return <section className={styles.engineeringSection}><label>Deployment projection environment<select value={e.id} onChange={x=>setId(x.target.value)}>{artifact.body.environments.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
 <EngineeringGraph key={e.id} id={artifact.id} commands={commands} blocked={blocked} title={e.name+" deployment"} {...engineeringGraph(commands.working.state,artifact,e.id)}/></section>;
}
