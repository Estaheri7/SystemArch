import "pixi.js/unsafe-eval";
import { Application, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { building } from "./art.js";
import { clampZoom, inverse, project, toScene, toTile } from "./geometry.js";
import { drawLink } from "./routes.js";
import type { WorldLink } from "./routes.js";
import type { WorldPosition } from "@systemarch/domain";
import { interpolate } from "@systemarch/interchange/render";
import type { BoundaryMarker } from "@systemarch/interchange/render";
import { markColors } from "../canvas-overlay.js";
import type { CanvasMark } from "../canvas-overlay.js";
import type { VisualEntry } from "@systemarch/local-http";
import { loadIcon, visualColors } from "../../exchange/visuals.js";
import type { Camera, Point } from "./geometry.js";
import type { ConnectionGesture, ConnectionPoint } from "../QuickConnect.js";
export type WorldObject = { id: string; name: string; category: string; position: WorldPosition; interior:boolean; publicPorts:number; unmapped:number; visual?:VisualEntry; mark?:CanvasMark };
export type WorldGroup={id:string;name:string;collapsed:boolean;positions:Point[]};
export type Scene = { objects: WorldObject[]; selectedId: string; multi:string[]; groups:WorldGroup[]; boundary:BoundaryMarker[]; links:WorldLink[]; selectedEdge:string;
  build:boolean; editable:boolean; workingVersion:number; connection?:ConnectionGesture; snap:boolean; placement?:{name:string;category:string}; };
export type Interaction = { select:(id:string,additive?:boolean)=>void; selectArea:(ids:string[],additive:boolean)=>void; move:(positions:ReadonlyMap<string,WorldPosition>)=>Promise<boolean>;
  place:(position:Point)=>void; cancel:()=>void; enter:(id:string)=>void;
  beginConnection:(id:string,point:ConnectionPoint)=>void; pickConnectionTarget:(id:string,point:ConnectionPoint)=>void; };

export class WorldAdapter {
  private app = new Application();
  private world = new Container();
  private grid = new Graphics();
  private gridSize="";
  private platform = new Graphics();
  private tileGrid = new Graphics();
  private objects = new Container();
  private routes = new Container();
  private groupLayer = new Container();
  private boundaryLayer = new Container();
  private boundaryKey="";
  private connectionWire = new Graphics();
  private connectionPointer?:Point;
  /** Drawn on their own layers, so neither one rebuilds a building. */
  private lasso = new Graphics();
  private hover = new Graphics();
  private hoverId?:string;
  private routeNodes=new Map<string,{key:string,node:Container}>();
  private groupKey="";
  private miniBounds?:{x:number;y:number;scale:number};
  private ghost = new Container();
  private preview?: ReadonlyMap<string,WorldPosition>;
  private pending?: {positions:ReadonlyMap<string,WorldPosition>;workingVersion:number};
  private ghostPoint?:Point;
  private nodes = new Map<string, { container: Container; outline: Graphics; label:Text; badge:Graphics; detail:Text; marker?:Text; key: string }>();
  private scene: Scene = { objects: [], selectedId: "",multi:[],groups:[],boundary:[], links:[], selectedEdge:"",build:false,editable:false,workingVersion:0,snap:true };
  private camera: Camera = { x: 0, y: 0, zoom: 1 };
  private width = 1;
  private height = 1;
  private ready = false;
  private disposed = false;
  private observer?: ResizeObserver;
  private drag?: { start: Point; camera: Camera; pan: boolean; id: number; object?:WorldObject; moved?:boolean };
  private space = false;
  private frame = 0;
  private reportedZoom=0;
  constructor(private host: HTMLElement,private mini:HTMLCanvasElement|null, private actions: Interaction, private fail: () => void,private reportZoom?:(percent:number)=>void) {}
  async mount() {
    try {
      await this.app.init({ preference: ["webgl"], width: 1, height: 1, background: 0x121419,
        antialias: true, resolution: Math.min(devicePixelRatio || 1, 2), autoDensity: true, autoStart: false });
      this.ready = true;
      if (this.disposed) { this.cleanup(); return; }
      this.host.appendChild(this.app.canvas);
      this.app.stage.addChild(this.grid,this.world,this.lasso);
      this.world.addChild(this.platform,this.tileGrid,this.groupLayer, this.routes, this.connectionWire, this.hover, this.objects, this.boundaryLayer, this.ghost);
      this.mini?.addEventListener("click", this.miniClick);
      const canvas = this.app.canvas;
      canvas.addEventListener("pointerdown", this.down);
      canvas.addEventListener("dblclick", this.double);
      canvas.addEventListener("contextmenu", this.contextMenu);
      canvas.addEventListener("pointerleave", this.pointerLeave);
      canvas.addEventListener("pointermove", this.move);
      canvas.addEventListener("pointerup", this.up);
      canvas.addEventListener("pointercancel", this.cancel);
      canvas.addEventListener("wheel", this.wheel, { passive: false });
      canvas.addEventListener("webglcontextlost", this.contextLost);
      this.host.addEventListener("keydown", this.keyDown);
      this.host.addEventListener("keyup", this.keyUp);
      this.host.addEventListener("blur", this.blur);
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(this.host);
      this.resize(); this.sync(); this.fit();
    } catch { if (!this.disposed) this.fail(); this.destroy(); }
  }
  update(scene: Scene) {
    if(!scene.editable&&this.scene.editable){this.preview=undefined;if(!this.drag?.pan)this.drag=undefined;}
    // A confirmed branch response is authoritative. Until it arrives keep the
    // dropped visual at its preview coordinate rather than flashing back.
    if(this.pending&&(scene.workingVersion!==this.pending.workingVersion||![...this.pending.positions.keys()].every(id=>scene.objects.some(o=>o.id===id))))this.pending=undefined;
    if(!scene.placement)this.ghostPoint=undefined;
    if(scene.connection?.phase!==this.scene.connection?.phase||scene.connection?.originId!==this.scene.connection?.originId)this.connectionPointer=undefined;
    if(scene.connection&&!this.scene.connection){this.preview=undefined;if(!this.drag?.pan)this.drag=undefined;}
    this.scene = scene; if (this.ready && !this.disposed) this.sync(); }
  private resize() {
    if (!this.ready || this.disposed) return;
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    if(w===this.width&&h===this.height)return;
    this.camera.x += (w-this.width)/2; this.camera.y += (h-this.height)/2;
    this.width = w; this.height = h; this.app.renderer.resize(w,h); this.invalidate();
  }
  private sorted() {
    const moving=this.preview??this.pending?.positions;
    return this.scene.objects.map(o=>{const position=moving?.get(o.id);return position?{...o,position}:o;}).sort((a,b) => a.position.x+a.position.y-b.position.x-b.position.y || a.id.localeCompare(b.id));
  }
  private sync() {
    const ids = new Set(this.scene.objects.map(o => o.id));
    for (const [id,node] of this.nodes) if (!ids.has(id)) { node.container.destroy({children:true}); this.nodes.delete(id); }
    for (const o of this.sorted()) {
      const key = JSON.stringify([o.name,o.category,o.position.rotation??0,o.interior,o.publicPorts,o.unmapped,o.visual?.id,o.visual?.version,o.mark]);
      let node = this.nodes.get(o.id);
      if (node?.key !== key) {
        node?.container.destroy({children:true});
        const container = new Container();
        const outline = new Graphics().poly([0,-29,52,0,0,29,-52,0]).stroke({width:7,color:0x5eead4,alpha:.16}).poly([0,-26,48,0,0,26,-48,0]).stroke({width:2.4,color:0x5eead4});
        const label = new Text({text:o.name.length > 23 ? o.name.slice(0,22)+"…" : o.name,
          style:{fontFamily:"Inter, Arial, sans-serif",fontSize:12,fontWeight:"600",fill:0xe8ecf2}});
        label.anchor.set(.5,0); label.position.set(0,27);
        const labelWidth=Math.max(50,label.width+15);
        const badge=new Graphics().roundRect(-labelWidth/2,24,labelWidth,21,5)
          .fill({color:0x181a1f,alpha:.96}).stroke({color:0x424a56,width:.75});
        const detail=new Text({text:o.category,style:{fontSize:10,fill:0xc2dcf7,stroke:{color:0x08121e,width:3}}});
        detail.anchor.set(.5,0); detail.position.set(0,43);
        container.addChild(outline, building(o.visual?.silhouette??o.category,o.position.rotation,o.name,o.visual&&visualColors(o.visual)), badge,label,detail);
        if(o.visual?.iconHash)void loadIcon(o.visual.iconHash).then(image=>{
          if(container.destroyed)return;
          const icon=new Sprite(Texture.from(image));
          icon.anchor.set(.5,1);icon.setSize(24,24);icon.position.set(0,-62);
          container.addChild(icon);this.invalidate();
        }).catch(()=>undefined);
        container.alpha=o.mark==="dimmed"?.28:1;
        if(o.mark&&o.mark!=="dimmed")container.addChildAt(new Graphics().poly([0,-32,57,0,0,32,-57,0]).stroke({width:4,color:markColors[o.mark]}),0);
        let marker:Text|undefined;
        if(o.interior){
          marker=new Text({text:`↳ ${o.publicPorts} public${o.unmapped?" · "+o.unmapped+" unmapped":""}`,style:{fontSize:10,fill:0xffe6a1,stroke:{color:0x08121e,width:3}}});
          marker.anchor.set(.5,0);marker.position.set(0,56);container.addChild(marker);
        }
        node = {container,outline,label,badge,detail,marker,key}; this.nodes.set(o.id,node);
      }
      node.outline.visible = o.id === this.scene.selectedId||this.scene.multi.includes(o.id)||o.id===this.scene.connection?.originId||o.id===this.scene.connection?.targetId;
      const p = project(o.position); node.container.position.set(p.x,p.y);
      this.objects.addChild(node.container);
    }
    this.syncGroups(); this.syncBoundary(); this.syncGhost(); this.invalidate();
  }
  /** Public ports of the open interior, with a line to the building each one leads to. */
  private syncBoundary(){
    const positions=new Map(this.sorted().map(o=>[o.id,o.position]));
    const key=JSON.stringify(this.scene.boundary.map(m=>[m,m.target&&positions.get(m.target)]));
    if(key===this.boundaryKey)return;this.boundaryKey=key;
    for(const child of this.boundaryLayer.removeChildren())child.destroy({children:true});
    for(const marker of this.scene.boundary){
      const at=project(marker.position),target=marker.target?positions.get(marker.target):undefined,color=target?0xffe6a1:0x9aa5b5,g=new Graphics();
      if(target){
        const inner=project(target),length=Math.hypot(inner.x-at.x,inner.y-at.y)||1,end=interpolate(inner,at,Math.min(.45,50/length));
        const step=Math.max(10,length/200),distance=Math.hypot(end.x-at.x,end.y-at.y)||1;
        for(let d=0;d<distance;d+=step){const f=interpolate(at,end,d/distance),t=interpolate(at,end,Math.min(1,(d+step*.55)/distance));g.moveTo(f.x,f.y).lineTo(t.x,t.y);}
        g.stroke({color,width:1.6,alpha:.85});
        // The arrow stands in the middle, because the marker and the building cover the ends.
        const tip=interpolate(at,end,.5),angle=Math.atan2(end.y-at.y,end.x-at.x)+(marker.inbound?0:Math.PI);
        g.poly([tip.x,tip.y,tip.x-Math.cos(angle-.48)*11,tip.y-Math.sin(angle-.48)*11,tip.x-Math.cos(angle+.48)*11,tip.y-Math.sin(angle+.48)*11]).fill(color);
      }
      const name=new Text({text:marker.name.length>23?marker.name.slice(0,22)+"…":marker.name,style:{fontFamily:"Inter, Arial, sans-serif",fontSize:12,fontWeight:"600",fill:color}});
      const detail=new Text({text:marker.detail,style:{fontFamily:"Inter, Arial, sans-serif",fontSize:9,fill:0xa9b4c2}});
      const width=Math.max(name.width,detail.width)+22;
      name.anchor.set(.5,1);name.position.set(at.x,at.y+2);detail.anchor.set(.5,0);detail.position.set(at.x,at.y+2);
      g.roundRect(at.x-width/2,at.y-17,width,34,17).fill({color:0x181a1f,alpha:.96}).stroke({color,width:1.2});
      this.boundaryLayer.addChild(g,name,detail);
    }
  }
  private syncGroups(){
    const key=JSON.stringify(this.scene.groups);if(key===this.groupKey)return;this.groupKey=key;
    for(const child of this.groupLayer.removeChildren())child.destroy({children:true});
    for(const group of this.scene.groups){
      const ps=group.positions.map(p=>project(p));if(!ps.length)continue;
      const x=Math.min(...ps.map(p=>p.x))-58,y=Math.min(...ps.map(p=>p.y))-83;
      const w=Math.max(...ps.map(p=>p.x))-x+58,h=Math.max(...ps.map(p=>p.y))-y+45;
      const g=new Graphics().rect(x,y,w,h).fill({color:0x365679,alpha:group.collapsed ? .26 : .09}).stroke({color:0x779bc2,width:1.5,alpha:.7});
      const label=new Text({text:group.name+(group.collapsed?" · collapsed":""),style:{fontSize:12,fill:0xc7e4ff,stroke:{color:0x08121e,width:3}}});
      label.position.set(x+4,y+2);this.groupLayer.addChild(g,label);
    }
  }
  private routesInViewport(){
    const positions=new Map(this.sorted().map(o=>[o.id,o.position]));
    const retained=new Set<string>(),{x,y,zoom}=this.camera;
    for(const edge of this.scene.links){
      const a=positions.get(edge.source),b=positions.get(edge.target);if(!a||!b)continue;
      const anchors=[a,...(edge.route?.waypoints??[]),b];
      const points=anchors.map(p=>project(p));
      if(edge.route?.style==="orthogonal")for(let i=1;i<anchors.length;i++)points.push(project({x:anchors[i]!.x,y:anchors[i-1]!.y}));
      const minX=Math.min(...points.map(p=>p.x))-120,maxX=Math.max(...points.map(p=>p.x))+120;
      const minY=Math.min(...points.map(p=>p.y))-120,maxY=Math.max(...points.map(p=>p.y))+120;
      if(maxX*zoom+x<0||minX*zoom+x>this.width||maxY*zoom+y<0||minY*zoom+y>this.height)continue;
      retained.add(edge.id);
      const key=JSON.stringify([edge,a,b,edge.id===this.scene.selectedEdge]);
      let cached=this.routeNodes.get(edge.id);
      if(cached?.key!==key){cached?.node.destroy({children:true});const node=new Container();
        drawLink(node,edge,a,b,edge.id===this.scene.selectedEdge);this.routes.addChild(node);cached={key,node};this.routeNodes.set(edge.id,cached);}
      const label=cached.node.children[1];if(label)label.visible=zoom>=.65||edge.id===this.scene.selectedEdge;
    }
    for(const [id,cached] of this.routeNodes)if(!retained.has(id)){cached.node.destroy({children:true});this.routeNodes.delete(id);}
  }
  private drawMinimap(){
    const canvas=this.mini,ctx=canvas?.getContext("2d");if(!canvas||!ctx)return;
    const ps=this.sorted().map(o=>({id:o.id,...project(o.position)}));
    const bounds=this.bounds();
    const left=bounds.minX-72,right=bounds.maxX+72,top=bounds.minY-100,bottom=bounds.maxY+50;
    const scale=Math.min((canvas.width-12)/(right-left),(canvas.height-12)/(bottom-top));
    const mx=(canvas.width-(right-left)*scale)/2-left*scale,my=(canvas.height-(bottom-top)*scale)/2-top*scale;
    this.miniBounds={x:mx,y:my,scale};
    ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle="#101114";ctx.fillRect(0,0,canvas.width,canvas.height);
    const map=new Map(ps.map(p=>[p.id,p]));
    for(const l of this.scene.links){const a=map.get(l.source),b=map.get(l.target);if(!a||!b)continue;ctx.strokeStyle="#52637a";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(mx+a.x*scale,my+a.y*scale);ctx.lineTo(mx+b.x*scale,my+b.y*scale);ctx.stroke();}
    for(const p of ps){ctx.fillStyle=p.id===this.scene.selectedId||this.scene.multi.includes(p.id)?"#a0ffdd":"#6495c3";
      ctx.fillRect(mx+p.x*scale-2,my+p.y*scale-2,4,4);}
    const {x,y,zoom}=this.camera;
    ctx.strokeStyle="#83909f";ctx.lineWidth=1.5;ctx.strokeRect(mx-x/zoom*scale,my-y/zoom*scale,this.width/zoom*scale,this.height/zoom*scale);
  }
  private miniClick=(event:MouseEvent)=>{
    const c=this.mini,b=this.miniBounds;if(!c||!b)return;const rect=c.getBoundingClientRect();
    const x=(event.clientX-rect.left)*c.width/rect.width,y=(event.clientY-rect.top)*c.height/rect.height;
    this.camera.x=this.width/2-(x-b.x)/b.scale*this.camera.zoom;
    this.camera.y=this.height/2-(y-b.y)/b.scale*this.camera.zoom;this.invalidate();
  };
  private syncGhost(){
    for(const child of this.ghost.removeChildren())child.destroy({children:true});
    if(!this.scene.placement||!this.ghostPoint)return;
    const g=building(this.scene.placement.category,0,this.scene.placement.name);g.alpha=.48;const p=project(this.ghostPoint);
    g.position.set(p.x,p.y);this.ghost.addChild(g);
  }
  private hit(p:Point){const s=toScene(p,this.camera);return this.sorted().reverse().find(o=>{const q=project(o.position);return Math.abs(s.x-q.x)<=48&&s.y>=q.y-95&&s.y<=q.y+25;});}
  private tile(p:Point):Point{const t=toTile(p,this.camera);return this.scene.snap?{x:Math.round(t.x),y:Math.round(t.y)}:t;}
  private bounds(ids?:string[]){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    const include=(p:Point)=>{const q=project(p);minX=Math.min(minX,q.x);maxX=Math.max(maxX,q.x);minY=Math.min(minY,q.y);maxY=Math.max(maxY,q.y);};
    const selected=ids&&new Set(ids);
    for(const o of this.scene.objects)if(!selected||selected.has(o.id))include(o.position);
    if(!selected)for(const g of this.scene.groups)for(const p of g.positions)include(p);
    if(!selected)for(const marker of this.scene.boundary)include(marker.position);
    if(minX===Infinity)return {minX:0,maxX:0,minY:0,maxY:0,empty:true};
    return {minX,maxX,minY,maxY,empty:false};
  }
  // The foundation follows real placed tiles; it is decorative, not a placement boundary.
  private foundation(){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    const include=(p:Point)=>{minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);};
    for(const o of this.sorted())include(o.position);
    for(const g of this.scene.groups)for(const p of g.positions)include(p);
    for(const l of this.scene.links)for(const p of l.route?.waypoints??[])include(p);
    for(const marker of this.scene.boundary)include(marker.position);
    if(minX===Infinity)return {a:-3.5,b:3.5,c:-3.5,d:3.5};
    const cx=(minX+maxX)/2,cy=(minY+maxY)/2;
    const rx=Math.max(2.5,(maxX-minX)/2+1.5),ry=Math.max(2.5,(maxY-minY)/2+1.5);
    return {a:Math.floor(cx-rx)+.5,b:Math.ceil(cx+rx)-.5,c:Math.floor(cy-ry)+.5,d:Math.ceil(cy+ry)-.5};
  }
  private drawFoundation(a:number,b:number,c:number,d:number,zoom:number){
    const bounds=this.foundation(), {a:x0,b:x1,c:y0,d:y1}=bounds;
    const p=project({x:x0,y:y0}), q=project({x:x1,y:y0}),r=project({x:x1,y:y1}),s=project({x:x0,y:y1});
    const thickness=14;
    this.platform.clear();
    this.platform.poly([p.x+8,p.y+18,q.x+8,q.y+18,r.x+8,r.y+28,s.x+8,s.y+28]).fill({color:0x07080b,alpha:.40});
    this.platform.poly([s.x,s.y,r.x,r.y,r.x,r.y+thickness,s.x,s.y+thickness]).fill(0x20242d).stroke({color:0x353c47,width:1});
    this.platform.poly([q.x,q.y,r.x,r.y,r.x,r.y+thickness,q.x,q.y+thickness]).fill(0x171b23).stroke({color:0x2b3038,width:1});
    this.platform.poly([p.x,p.y,q.x,q.y,r.x,r.y,s.x,s.y]).fill(0x252a32).stroke({color:0x4d5663,width:1.5/zoom});
    this.tileGrid.clear();
    // Limit grid generation to the visible area, including at extreme zoom or spread.
    for(let i=Math.max(x0,Math.floor(a)-.5);i<=Math.min(x1,b);i++){
      const u=project({x:i,y:Math.max(y0,c)}),v=project({x:i,y:Math.min(y1,d)});
      if(c<=y1&&d>=y0)this.tileGrid.moveTo(u.x,u.y).lineTo(v.x,v.y);
    }
    for(let i=Math.max(y0,Math.floor(c)-.5);i<=Math.min(y1,d);i++){
      const u=project({x:Math.max(x0,a),y:i}),v=project({x:Math.min(x1,b),y:i});
      if(a<=x1&&b>=x0)this.tileGrid.moveTo(u.x,u.y).lineTo(v.x,v.y);
    }
    this.tileGrid.stroke({width:.9/zoom,color:0x59616e,alpha:.42});
  }
  fit(ids?: string[]) {
    const bounds=this.bounds(ids);
    if(bounds.empty&&ids){this.invalidate();return;}
    let minX=bounds.minX-62,maxX=bounds.maxX+62,minY=bounds.minY-100,maxY=bounds.maxY+65;
    if(!ids){
      const f=this.foundation();
      const p=project({x:f.a,y:f.c}),q=project({x:f.b,y:f.c}),r=project({x:f.b,y:f.d}),s=project({x:f.a,y:f.d});
      minX=Math.min(minX,s.x-18);maxX=Math.max(maxX,q.x+18);
      minY=Math.min(minY,p.y-18);maxY=Math.max(maxY,r.y+28);
    }
    const zoom = clampZoom(Math.min(1.6, (this.width-44)/(maxX-minX), (this.height-72)/(maxY-minY)));
    this.camera = {zoom,x:this.width/2-(minX+maxX)/2*zoom,y:this.height/2-(minY+maxY)/2*zoom};
    this.invalidate();
  }
  zoom(factor: number, origin = {x:this.width/2,y:this.height/2}) {
    const p = toScene(origin,this.camera), zoom = clampZoom(this.camera.zoom*factor);
    this.camera = {zoom,x:origin.x-p.x*zoom,y:origin.y-p.y*zoom}; this.invalidate();
  }
  pan(x: number,y: number) { this.camera.x+=x; this.camera.y+=y; this.invalidate(); }
  private invalidate() {
    if (!this.ready || this.disposed || this.frame) return;
    this.frame=requestAnimationFrame(() => { this.frame=0; if (!this.disposed) { try { this.draw(); } catch { this.fail(); this.destroy(); } } });
  }
  private draw() {
    const {x,y,zoom} = this.camera;
    const percent=Math.round(zoom*100);if(percent!==this.reportedZoom){this.reportedZoom=percent;this.reportZoom?.(percent);}
    this.world.position.set(x,y); this.world.scale.set(zoom);
    const corners = [{x:0,y:0},{x:this.width,y:0},{x:0,y:this.height},{x:this.width,y:this.height}].map(p=>toTile(p,this.camera));
    const a = Math.floor(Math.min(...corners.map(p=>p.x)))-1, b = Math.ceil(Math.max(...corners.map(p=>p.x)))+1;
    const c = Math.floor(Math.min(...corners.map(p=>p.y)))-1, d = Math.ceil(Math.max(...corners.map(p=>p.y)))+1;
    // A screen-space dotted texture is independent of the model and camera.
    // Rebuild it only when the renderer size changes.
    const gridKey=this.width+"x"+this.height;
    if(gridKey!==this.gridSize){
      this.gridSize=gridKey;this.grid.clear();
      for(let gx=10;gx<this.width;gx+=19)for(let gy=10;gy<this.height;gy+=19)this.grid.circle(gx,gy,.7);
      this.grid.fill({color:0x515969,alpha:.32});
    }
    this.drawFoundation(a,b,c,d,zoom);
    for(const node of this.nodes.values()) {
      const p=node.container.position;
      node.container.visible=p.x*zoom+x > -140*zoom && p.x*zoom+x < this.width+140*zoom &&
        p.y*zoom+y > -60*zoom && p.y*zoom+y < this.height+110*zoom;
    }
    for(const node of this.nodes.values()){
      node.label.visible=zoom>=.48||node.outline.visible;node.badge.visible=node.label.visible;node.detail.visible=zoom>=1.35;
      if(node.marker)node.marker.visible=zoom>=.8||node.outline.visible;
    }
    this.routesInViewport();this.drawConnectionWire();this.drawHover();this.drawMinimap();this.app.render();
  }
  private double = (e:MouseEvent)=>{if(this.scene.placement||this.scene.connection)return; const o=this.hit(this.point(e));if(o?.interior)this.actions.enter(o.id);};
  private drawConnectionWire(){
    const g=this.connectionWire, connection=this.scene.connection;g.clear();
    if(!connection||connection.phase==="source")return;
    const origin=this.scene.objects.find(o=>o.id===connection.originId);
    const target=connection.targetId&&this.scene.objects.find(o=>o.id===connection.targetId);
    if(!origin)return;
    const a=project(origin.position,32);
    const b=connection.phase==="target"&&target?project(target.position,32):this.connectionPointer?toScene(this.connectionPointer,this.camera):undefined;
    if(!b)return;
    const from=connection.direction==="out"?a:b,to=connection.direction==="out"?b:a;
    const dx=to.x-from.x,dy=to.y-from.y,length=Math.hypot(dx,dy);
    if(length<1)return;
    const ux=dx/length,uy=dy/length,zoom=this.camera.zoom,dash=9/zoom,gap=5/zoom;
    // Bound the stroke work for large scenes, even at extreme zoom.
    const step=Math.max(dash+gap,length/400);
    for(let offset=0;offset<length;offset+=step){
      const end=Math.min(length,offset+step*dash/(dash+gap));
      g.moveTo(from.x+ux*offset,from.y+uy*offset).lineTo(from.x+ux*end,from.y+uy*end);
    }
    g.stroke({color:0x9fffe9,width:2.5/zoom,alpha:.95});
    const arrow=10/zoom;
    g.poly([to.x,to.y,to.x-ux*arrow-uy*arrow*.45,to.y-uy*arrow+ux*arrow*.45,
      to.x-ux*arrow+uy*arrow*.45,to.y-uy*arrow-ux*arrow*.45]).fill(0x9fffe9);
  }
  private drawHover(){
    const node=this.hoverId?this.nodes.get(this.hoverId):undefined;this.hover.clear();
    if(!node||node.outline.visible)return;
    const {x,y}=node.container.position;
    this.hover.poly([x,y-29,x+52,y,x,y+29,x-52,y]).fill({color:0x9fd8ff,alpha:.16}).stroke({width:1.8,color:0x9fd8ff,alpha:.85});
  }
  private setHover(id?:string){if(id===this.hoverId)return;this.hoverId=id;this.app.canvas.style.cursor=id?"pointer":"";this.invalidate();}
  private drawLasso(to?:Point){
    this.lasso.clear();const from=this.drag?.start;
    if(from&&to)this.lasso.rect(Math.min(from.x,to.x),Math.min(from.y,to.y),Math.abs(to.x-from.x),Math.abs(to.y-from.y))
      .fill({color:0x5eead4,alpha:.1}).stroke({width:1.2,color:0x5eead4,alpha:.9});
    this.invalidate();
  }
  private inside(a:Point,b:Point){
    const p=toScene({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y)},this.camera),q=toScene({x:Math.max(a.x,b.x),y:Math.max(a.y,b.y)},this.camera);
    return this.sorted().filter(o=>{const at=project(o.position);return at.x>=p.x&&at.x<=q.x&&at.y>=p.y&&at.y<=q.y;}).map(o=>o.id);
  }
  private contextMenu=(e:MouseEvent)=>{
    const object=this.hit(this.point(e));
    if(!object)return;
    e.preventDefault();
    if(!this.scene.editable||this.pending)return;
    this.cancel();this.actions.beginConnection(object.id,{x:e.clientX,y:e.clientY});
  };
  private pointerLeave=()=>{this.setHover();if(this.connectionPointer){this.connectionPointer=undefined;this.invalidate();}};
  private point = (e: MouseEvent | WheelEvent) => {const r=this.app.canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
  private down = (e: PointerEvent) => {
    if(e.button!==0 && e.button!==1) return;
    e.preventDefault(); this.host.focus({preventScroll:true});
    const start=this.point(e),pan=e.button===1||this.space;
    const object=!pan&&!this.scene.placement?this.hit(start):undefined;
    this.drag={start,camera:{...this.camera},pan,id:e.pointerId,object};
    if(object&&!this.scene.connection)this.actions.select(object.id,e.shiftKey||e.ctrlKey||e.metaKey);
    this.app.canvas.setPointerCapture(e.pointerId);
  };
  private move = (e: PointerEvent) => {
    const p=this.point(e), d=this.drag;
    if(this.scene.connection?.phase==="pick"){this.connectionPointer=p;this.invalidate();}
    if(this.scene.editable&&!this.pending&&this.scene.placement&&!d?.pan){this.ghostPoint=this.tile(p);this.syncGhost();this.invalidate();}
    if(!d)this.setHover(this.scene.placement?undefined:this.hit(p)?.id);
    if(!d||e.pointerId!==d.id)return;
    if(d.pan){this.camera.x=d.camera.x+p.x-d.start.x;this.camera.y=d.camera.y+p.y-d.start.y;this.invalidate();return;}
    if(this.scene.connection){if(Math.hypot(p.x-d.start.x,p.y-d.start.y)>=4)d.moved=true;return;}
    if(!d.object&&!this.scene.placement){
      if(!d.moved&&Math.hypot(p.x-d.start.x,p.y-d.start.y)<4)return;
      d.moved=true;this.drawLasso(p);return;
    }
    if(!this.scene.editable||this.pending||!d.object)return;
    if(Math.hypot(p.x-d.start.x,p.y-d.start.y)<4&&!d.moved)return;
    d.moved=true;
    const delta=inverse({x:(p.x-d.start.x)/this.camera.zoom,y:(p.y-d.start.y)/this.camera.zoom});
    const pos={x:d.object.position.x+delta.x,y:d.object.position.y+delta.y};
    const target={x:this.scene.snap?Math.round(pos.x):pos.x,y:this.scene.snap?Math.round(pos.y):pos.y},from=d.object.position,id=d.object.id;
    // Dragging one of several selected buildings moves all of them by the same offset.
    const moving=this.scene.multi.includes(id)?this.scene.objects.filter(o=>this.scene.multi.includes(o.id)):[d.object];
    this.preview=new Map(moving.map(o=>[o.id,o.id===id?{...from,...target}:{...o.position,x:o.position.x+target.x-from.x,y:o.position.y+target.y-from.y}]));
    this.sync();
  };
  private up = (e: PointerEvent) => {
    const d=this.drag;this.drag=undefined;this.drawLasso();
    if(!d||d.id!==e.pointerId||d.pan) return;
    if(this.scene.connection){
      if(this.scene.editable&&!this.pending&&this.scene.connection.phase==="pick"&&!d.moved&&d.object&&
          this.hit(this.point(e))?.id===d.object.id&&d.object.id!==this.scene.connection.originId)
        this.actions.pickConnectionTarget(d.object.id,{x:e.clientX,y:e.clientY});
      return;
    }
    if(this.scene.editable&&!this.pending&&this.scene.placement){this.actions.place(this.tile(this.point(e)));return;}
    if(d.moved&&!d.object&&!this.scene.placement){
      const ids=this.inside(d.start,this.point(e)),additive=e.shiftKey||e.ctrlKey||e.metaKey;
      if(ids.length||!additive)this.actions.selectArea(ids,additive);
      return;
    }
    const preview=this.preview;this.preview=undefined;
    if(preview&&d.moved){
      const original=d.object?.position,next=d.object&&preview.get(d.object.id);
      if(!this.scene.editable||this.pending||!original||!next||
          (original.x===next.x&&original.y===next.y)){
        this.sync();return;
      }
      const pending={positions:preview,workingVersion:this.scene.workingVersion};
      this.pending=pending;
      this.sync();
      void this.actions.move(preview).then(ok=>{
        if(!ok&&this.pending===pending){this.pending=undefined;if(!this.disposed)this.sync();}
      }).catch(()=>{
        if(this.pending===pending){this.pending=undefined;if(!this.disposed)this.sync();}
      });
      return;
    }
    const o=this.hit(this.point(e));if(o&&!d.object)this.actions.select(o.id);
  };
  private cancel = () => {this.drag=undefined;this.preview=undefined;this.drawLasso();this.sync();};
  private wheel = (e: WheelEvent) => {e.preventDefault();this.zoom(Math.exp(-e.deltaY*.0015),this.point(e));};
  private keyDown = (e: KeyboardEvent) => {
    if(e.key==="Enter"&&!this.scene.placement&&!this.scene.connection){const o=this.scene.objects.find(o=>o.id===this.scene.selectedId);if(o?.interior)this.actions.enter(o.id);e.preventDefault();}
    if(e.key==="Escape"){this.cancel();this.actions.cancel();e.preventDefault();}
    if(e.key===" "){this.space=true;e.preventDefault();}
    if(e.key==="ArrowLeft") {this.pan(48,0);e.preventDefault();}
    if(e.key==="ArrowRight") {this.pan(-48,0);e.preventDefault();}
    if(e.key==="ArrowUp") {this.pan(0,48);e.preventDefault();}
    if(e.key==="ArrowDown") {this.pan(0,-48);e.preventDefault();}
    if(e.key==="+"||e.key==="=")this.zoom(1.2);
    if(e.key==="-")this.zoom(1/1.2);
  };
  private keyUp = (e: KeyboardEvent) => {if(e.key===" ")this.space=false;};
  private blur = () => {this.space=false;};
  private contextLost = (e: Event) => {e.preventDefault();if(!this.disposed){this.fail();this.destroy();}};
  destroy() { if(this.disposed)return;this.disposed=true;if(this.ready)this.cleanup(); }
  private cleanup() {
    if(this.frame)cancelAnimationFrame(this.frame);this.observer?.disconnect();
    this.mini?.removeEventListener("click",this.miniClick);
    this.host.removeEventListener("keydown",this.keyDown);this.host.removeEventListener("keyup",this.keyUp);this.host.removeEventListener("blur",this.blur);
    const canvas=this.app.canvas;
    canvas.removeEventListener("pointerdown",this.down);canvas.removeEventListener("dblclick",this.double);canvas.removeEventListener("contextmenu",this.contextMenu);canvas.removeEventListener("pointerleave",this.pointerLeave);canvas.removeEventListener("pointermove",this.move);canvas.removeEventListener("pointerup",this.up);
    canvas.removeEventListener("pointercancel",this.cancel);canvas.removeEventListener("wheel",this.wheel);canvas.removeEventListener("webglcontextlost",this.contextLost);
    this.app.destroy({removeView:true},{children:true});this.nodes.clear();this.routeNodes.clear();this.ready=false;
  }
}
