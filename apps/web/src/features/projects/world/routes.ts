import { Container, Graphics, Text } from "pixi.js";
import type { Route, Relationship } from "@systemarch/domain";
import { project } from "./geometry.js";
import type { Point } from "./geometry.js";
import { routeLegend } from "./route-legend.js";
export type WorldLink = {id:string;source:string;target:string;kind:Relationship["kind"];label:string;route?:Route};
function appearance(kind:Relationship["kind"]) {
  switch(kind) {
    case "calls":case "routes-to":return routeLegend[0];
    case "publishes":case "consumes":return routeLegend[1];
    case "reads":case "writes":return routeLegend[2];
    default:return routeLegend[3];
  }
}
function interpolate(a:Point,b:Point,t:number) {return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};}
export function routePoints(a:Point,b:Point,route?:Route) {
  const anchors=[a,...(route?.waypoints??[]),b];
  const points:Point[]=[project(a)];
  for(let i=1;i<anchors.length;i++){
    const start=anchors[i-1]!,end=anchors[i]!;
    if(route?.style==="orthogonal")points.push(project({x:end.x,y:start.y}));
    if(route?.style==="curved"){
      const p=project(start),q=project(end), bend=Math.min(80,Math.max(20,Math.abs(p.x-q.x)*.22));
      for(let j=1;j<17;j++){
        const t=j/16, m=interpolate(p,q,t);
        points.push({x:m.x,y:m.y-Math.sin(Math.PI*t)*bend});
      }
    }else points.push(project(end));
  }
  if(a.x===b.x&&a.y===b.y&&anchors.length===2){
    const p=project(a);return [p,{x:p.x+72,y:p.y-15},{x:p.x+72,y:p.y+35},{x:p.x+10,y:p.y+35},p];
  }
  return points;
}
export function drawLink(container:Container,link:WorldLink,a:Point,b:Point,selected:boolean){
  const vertices=routePoints(a,b,link.route);
  // Trim the endpoint toward the previous point so arrow is visible outside the footprint.
  const tip=vertices.at(-1)!, prior=[...vertices].slice(0,-1).reverse().find(p=>Math.hypot(p.x-tip.x,p.y-tip.y)>1);
  if(!prior)return;
  const len=Math.hypot(tip.x-prior.x,tip.y-prior.y), trim=Math.min(50,len*.45);
  const end=interpolate(tip,prior,trim/len);
  vertices[vertices.length-1]=end;
  const {color,pattern}=appearance(link.kind),g=new Graphics();
  const width=selected?4:2;
  const totalDistance=vertices.slice(1).reduce((sum,q,i)=>sum+Math.hypot(q.x-vertices[i]!.x,q.y-vertices[i]!.y),0);
  for(let i=1;i<vertices.length;i++){
    const p=vertices[i-1]!,q=vertices[i]!,distance=Math.hypot(q.x-p.x,q.y-p.y);
    if(pattern==="solid"){g.moveTo(p.x,p.y).lineTo(q.x,q.y);continue;}
    const step=Math.max(totalDistance/200,pattern==="dot"?7:pattern==="dash-dot"?17:12), on=pattern==="dot"?2:8;
    for(let d=0;d<distance;d+=step){
      const f=interpolate(p,q,d/distance),t=interpolate(p,q,Math.min(distance,d+on)/distance);
      g.moveTo(f.x,f.y).lineTo(t.x,t.y);
    }
  }
  g.stroke({color,width,alpha:.95});
  const angle=Math.atan2(end.y-prior.y,end.x-prior.x);
  g.poly([end.x,end.y,end.x-Math.cos(angle-.48)*13,end.y-Math.sin(angle-.48)*13,
    end.x-Math.cos(angle+.48)*13,end.y-Math.sin(angle+.48)*13]).fill(color);
  const center=vertices[Math.floor(vertices.length/2)]!, first=vertices[0]!;
  const labelPoint=vertices.length<=2?interpolate(first,end,.5):center;
  const label=new Text({text:link.label.length>30?link.label.slice(0,29)+"…":link.label,
    style:{fontFamily:"Inter, Arial, sans-serif",fontSize:11,fontWeight:"600",fill:0xe8ecf2}});
  label.anchor.set(.5,1);label.position.set(labelPoint.x,labelPoint.y-4);
  const tag=new Container();const bg=new Graphics().roundRect(labelPoint.x-label.width/2-5,labelPoint.y-label.height-9,label.width+10,label.height+7,4).fill({color:0x181a1f,alpha:.95}).stroke({color,width:.7,alpha:.8});
  tag.addChild(bg,label);container.addChild(g,tag);
}
