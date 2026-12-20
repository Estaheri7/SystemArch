import "pixi.js/unsafe-eval";
import { Application, Container, Graphics, Text } from "pixi.js";
import { building } from "./art.js";
import { clampZoom, inverse, project, toScene, toTile } from "./geometry.js";
import { drawLink } from "./routes.js";
import type { WorldLink } from "./routes.js";
import type { WorldPosition } from "@systemarch/domain";
import type { Camera, Point } from "./geometry.js";
export type WorldObject = { id: string; name: string; category: string; position: WorldPosition; interior:boolean; publicPorts:number; unmapped:number };
export type WorldGroup={id:string;name:string;collapsed:boolean;positions:Point[]};
export type Scene = { objects: WorldObject[]; selectedId: string; multi:string[]; groups:WorldGroup[]; links:WorldLink[]; selectedEdge:string;
  build:boolean; snap:boolean; placement?:{name:string;category:string}; };
export type Interaction = { select:(id:string,additive?:boolean)=>void; move:(id:string,position:WorldPosition)=>void;
  place:(position:Point)=>void; cancel:()=>void; enter:(id:string)=>void; };

export class WorldAdapter {
  private app = new Application();
  private world = new Container();
  private grid = new Graphics();
  private objects = new Container();
  private routes = new Container();
  private groupLayer = new Container();
  private routeNodes=new Map<string,{key:string,node:Container}>();
  private groupKey="";
  private miniBounds?:{x:number;y:number;scale:number};
  private ghost = new Container();
  private preview?: {id:string;position:WorldPosition};
  private ghostPoint?:Point;
  private nodes = new Map<string, { container: Container; outline: Graphics; label:Text; detail:Text; marker?:Text; key: string }>();
  private scene: Scene = { objects: [], selectedId: "",multi:[],groups:[], links:[], selectedEdge:"",build:false,snap:true };
  private camera: Camera = { x: 0, y: 0, zoom: 1 };
  private width = 1;
  private height = 1;
  private ready = false;
  private disposed = false;
  private observer?: ResizeObserver;
  private drag?: { start: Point; camera: Camera; pan: boolean; id: number; object?:WorldObject; moved?:boolean };
  private space = false;
  private frame = 0;
  constructor(private host: HTMLElement,private mini:HTMLCanvasElement|null, private actions: Interaction, private fail: () => void) {}
  async mount() {
    try {
      await this.app.init({ preference: ["webgl"], width: 1, height: 1, background: 0x0b1626,
        antialias: true, resolution: Math.min(devicePixelRatio || 1, 2), autoDensity: true, autoStart: false });
      this.ready = true;
      if (this.disposed) { this.cleanup(); return; }
      this.host.appendChild(this.app.canvas);
      this.app.stage.addChild(this.world);
      this.world.addChild(this.grid,this.groupLayer, this.routes, this.objects, this.ghost);
      this.mini?.addEventListener("click", this.miniClick);
      const canvas = this.app.canvas;
      canvas.addEventListener("pointerdown", this.down);
      canvas.addEventListener("dblclick", this.double);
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
    if(!scene.build&&this.scene.build){this.preview=undefined;if(!this.drag?.pan)this.drag=undefined;}
    if(!scene.placement)this.ghostPoint=undefined;
    this.scene = scene; if (this.ready && !this.disposed) this.sync(); }
  private resize() {
    if (!this.ready || this.disposed) return;
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.camera.x += (w-this.width)/2; this.camera.y += (h-this.height)/2;
    this.width = w; this.height = h; this.app.renderer.resize(w,h); this.invalidate();
  }
  private sorted() {
    return this.scene.objects.map(o=>this.preview?.id===o.id?{...o,position:this.preview.position}:o).sort((a,b) => a.position.x+a.position.y-b.position.x-b.position.y || a.id.localeCompare(b.id));
  }
  private sync() {
    const ids = new Set(this.scene.objects.map(o => o.id));
    for (const [id,node] of this.nodes) if (!ids.has(id)) { node.container.destroy({children:true}); this.nodes.delete(id); }
    for (const o of this.sorted()) {
      const key = JSON.stringify([o.name,o.category,o.position.rotation??0,o.interior,o.publicPorts,o.unmapped]);
      let node = this.nodes.get(o.id);
      if (node?.key !== key) {
        node?.container.destroy({children:true});
        const container = new Container();
        const outline = new Graphics().poly([0,-26,51,0,0,26,-51,0]).stroke({width:3,color:0x9fffe9});
        const label = new Text({text:o.name.length > 23 ? o.name.slice(0,22)+"…" : o.name,
          style:{fontFamily:"Arial, sans-serif",fontSize:12,fill:0xffffff,stroke:{color:0x08121e,width:3}}});
        label.anchor.set(.5,0); label.position.set(0,27);
        const detail=new Text({text:o.category,style:{fontSize:10,fill:0xc2dcf7,stroke:{color:0x08121e,width:3}}});
        detail.anchor.set(.5,0); detail.position.set(0,43);
        container.addChild(outline, building(o.category,o.position.rotation), label,detail);
        let marker:Text|undefined;
        if(o.interior){
          marker=new Text({text:`↳ ${o.publicPorts} public${o.unmapped?" · "+o.unmapped+" unmapped":""}`,style:{fontSize:10,fill:0xffe6a1,stroke:{color:0x08121e,width:3}}});
          marker.anchor.set(.5,0);marker.position.set(0,56);container.addChild(marker);
        }
        node = {container,outline,label,detail,marker,key}; this.nodes.set(o.id,node);
      }
      node.outline.visible = o.id === this.scene.selectedId||this.scene.multi.includes(o.id);
      const p = project(o.position); node.container.position.set(p.x,p.y);
      this.objects.addChild(node.container);
    }
    this.syncGroups(); this.syncGhost(); this.invalidate();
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
    const ps=this.scene.objects.map(o=>({id:o.id,...project(o.position)}));
    const bounds=this.bounds();
    const left=bounds.minX-72,right=bounds.maxX+72,top=bounds.minY-100,bottom=bounds.maxY+50;
    const scale=Math.min((canvas.width-12)/(right-left),(canvas.height-12)/(bottom-top));
    const mx=(canvas.width-(right-left)*scale)/2-left*scale,my=(canvas.height-(bottom-top)*scale)/2-top*scale;
    this.miniBounds={x:mx,y:my,scale};
    ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle="#101e30";ctx.fillRect(0,0,canvas.width,canvas.height);
    for(const p of ps){ctx.fillStyle=p.id===this.scene.selectedId||this.scene.multi.includes(p.id)?"#a0ffdd":"#6495c3";
      ctx.fillRect(mx+p.x*scale-2,my+p.y*scale-2,4,4);}
    const {x,y,zoom}=this.camera;
    ctx.strokeStyle="#fce2a4";ctx.lineWidth=1.5;ctx.strokeRect(mx-x/zoom*scale,my-y/zoom*scale,this.width/zoom*scale,this.height/zoom*scale);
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
    const g=building(this.scene.placement.category);g.alpha=.48;const p=project(this.ghostPoint);
    g.position.set(p.x,p.y);this.ghost.addChild(g);
  }
  private hit(p:Point){const s=toScene(p,this.camera);return this.sorted().reverse().find(o=>{const q=project(o.position);return Math.abs(s.x-q.x)<=48&&s.y>=q.y-75&&s.y<=q.y+25;});}
  private tile(p:Point):Point{const t=toTile(p,this.camera);return this.scene.snap?{x:Math.round(t.x),y:Math.round(t.y)}:t;}
  private bounds(ids?:string[]){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    const include=(p:Point)=>{const q=project(p);minX=Math.min(minX,q.x);maxX=Math.max(maxX,q.x);minY=Math.min(minY,q.y);maxY=Math.max(maxY,q.y);};
    const selected=ids&&new Set(ids);
    for(const o of this.scene.objects)if(!selected||selected.has(o.id))include(o.position);
    if(!selected)for(const g of this.scene.groups)for(const p of g.positions)include(p);
    if(minX===Infinity)return {minX:0,maxX:0,minY:0,maxY:0,empty:true};
    return {minX,maxX,minY,maxY,empty:false};
  }
  fit(ids?: string[]) {
    const bounds=this.bounds(ids);
    if (bounds.empty) { if(!ids)this.camera = {x:this.width/2,y:this.height/2,zoom:1}; this.invalidate(); return; }
    const minX=bounds.minX-62,maxX=bounds.maxX+62,minY=bounds.minY-100,maxY=bounds.maxY+65;
    const zoom = clampZoom(Math.min(1.25, (this.width-24)/(maxX-minX), (this.height-24)/(maxY-minY)));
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
    this.world.position.set(x,y); this.world.scale.set(zoom);
    const corners = [{x:0,y:0},{x:this.width,y:0},{x:0,y:this.height},{x:this.width,y:this.height}].map(p=>toTile(p,this.camera));
    const a = Math.floor(Math.min(...corners.map(p=>p.x)))-1, b = Math.ceil(Math.max(...corners.map(p=>p.x)))+1;
    const c = Math.floor(Math.min(...corners.map(p=>p.y)))-1, d = Math.ceil(Math.max(...corners.map(p=>p.y)))+1;
    this.grid.clear();
    for(let i=a;i<=b;i++){ const p=project({x:i,y:c}), q=project({x:i,y:d}); this.grid.moveTo(p.x,p.y).lineTo(q.x,q.y); }
    for(let i=c;i<=d;i++){ const p=project({x:a,y:i}), q=project({x:b,y:i}); this.grid.moveTo(p.x,p.y).lineTo(q.x,q.y); }
    this.grid.stroke({width:1/zoom,color:0x294059,alpha:.72});
    for(const node of this.nodes.values()) {
      const p=node.container.position;
      node.container.visible=p.x*zoom+x > -140*zoom && p.x*zoom+x < this.width+140*zoom &&
        p.y*zoom+y > -60*zoom && p.y*zoom+y < this.height+110*zoom;
    }
    for(const node of this.nodes.values()){
      node.label.visible=zoom>=.48||node.outline.visible;node.detail.visible=zoom>=1.35;
      if(node.marker)node.marker.visible=zoom>=.8||node.outline.visible;
    }
    this.routesInViewport();this.drawMinimap();this.app.render();
  }
  private double = (e:MouseEvent)=>{if(this.scene.placement)return; const o=this.hit(this.point(e));if(o?.interior)this.actions.enter(o.id);};
  private point = (e: MouseEvent | WheelEvent) => {const r=this.app.canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
  private down = (e: PointerEvent) => {
    if(e.button!==0 && e.button!==1) return;
    e.preventDefault(); this.host.focus({preventScroll:true});
    const start=this.point(e),pan=e.button===1||this.space;
    const object=!pan&&!this.scene.placement?this.hit(start):undefined;
    this.drag={start,camera:{...this.camera},pan,id:e.pointerId,object};
    if(object)this.actions.select(object.id,e.shiftKey||e.ctrlKey||e.metaKey);
    this.app.canvas.setPointerCapture(e.pointerId);
  };
  private move = (e: PointerEvent) => {
    const p=this.point(e), d=this.drag;
    if(this.scene.placement&&!d?.pan){this.ghostPoint=this.tile(p);this.syncGhost();this.invalidate();}
    if(!d||e.pointerId!==d.id)return;
    if(d.pan){this.camera.x=d.camera.x+p.x-d.start.x;this.camera.y=d.camera.y+p.y-d.start.y;this.invalidate();return;}
    if(!this.scene.build||!d.object)return;
    if(Math.hypot(p.x-d.start.x,p.y-d.start.y)<4&&!d.moved)return;
    d.moved=true;
    const delta=inverse({x:(p.x-d.start.x)/this.camera.zoom,y:(p.y-d.start.y)/this.camera.zoom});
    const pos={x:d.object.position.x+delta.x,y:d.object.position.y+delta.y};
    this.preview={id:d.object.id,position:{...d.object.position,x:this.scene.snap?Math.round(pos.x):pos.x,y:this.scene.snap?Math.round(pos.y):pos.y}};
    this.sync();
  };
  private up = (e: PointerEvent) => {
    const d=this.drag;this.drag=undefined;
    if(!d||d.id!==e.pointerId||d.pan) return;
    if(this.scene.build&&this.scene.placement){this.actions.place(this.tile(this.point(e)));return;}
    const preview=this.preview;this.preview=undefined;
    if(preview&&d.moved){this.sync();this.actions.move(preview.id,preview.position);return;}
    const o=this.hit(this.point(e));if(o&&!d.object)this.actions.select(o.id);
  };
  private cancel = () => {this.drag=undefined;this.preview=undefined;this.sync();};
  private wheel = (e: WheelEvent) => {e.preventDefault();this.zoom(Math.exp(-e.deltaY*.0015),this.point(e));};
  private keyDown = (e: KeyboardEvent) => {
    if(e.key==="Enter"&&!this.scene.placement){const o=this.scene.objects.find(o=>o.id===this.scene.selectedId);if(o?.interior)this.actions.enter(o.id);e.preventDefault();}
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
    canvas.removeEventListener("pointerdown",this.down);canvas.removeEventListener("dblclick",this.double);canvas.removeEventListener("pointermove",this.move);canvas.removeEventListener("pointerup",this.up);
    canvas.removeEventListener("pointercancel",this.cancel);canvas.removeEventListener("wheel",this.wheel);canvas.removeEventListener("webglcontextlost",this.contextLost);
    this.app.destroy({removeView:true},{children:true});this.nodes.clear();this.routeNodes.clear();this.ready=false;
  }
}
