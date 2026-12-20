import "pixi.js/unsafe-eval";
import { Application, Container, Graphics, Text } from "pixi.js";
import { building } from "./art.js";
import { clampZoom, inverse, project, toScene, toTile } from "./geometry.js";
import type { Camera, Point } from "./geometry.js";
export type WorldObject = { id: string; name: string; category: string; position: Point };
export type Scene = { objects: WorldObject[]; selectedId: string };
export class WorldAdapter {
  private app = new Application();
  private world = new Container();
  private grid = new Graphics();
  private objects = new Container();
  private nodes = new Map<string, { container: Container; outline: Graphics; key: string }>();
  private scene: Scene = { objects: [], selectedId: "" };
  private camera: Camera = { x: 0, y: 0, zoom: 1 };
  private width = 1;
  private height = 1;
  private ready = false;
  private disposed = false;
  private observer?: ResizeObserver;
  private drag?: { start: Point; camera: Camera; pan: boolean; id: number };
  private space = false;
  private frame = 0;
  constructor(private host: HTMLElement, private select: (id: string) => void, private fail: () => void) {}
  async mount() {
    try {
      await this.app.init({ preference: ["webgl"], width: 1, height: 1, background: 0x0b1626,
        antialias: true, resolution: Math.min(devicePixelRatio || 1, 2), autoDensity: true, autoStart: false });
      this.ready = true;
      if (this.disposed) { this.cleanup(); return; }
      this.host.appendChild(this.app.canvas);
      this.app.stage.addChild(this.world);
      this.world.addChild(this.grid, this.objects);
      const canvas = this.app.canvas;
      canvas.addEventListener("pointerdown", this.down);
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
  update(scene: Scene) { this.scene = scene; if (this.ready && !this.disposed) this.sync(); }
  private resize() {
    if (!this.ready || this.disposed) return;
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.camera.x += (w-this.width)/2; this.camera.y += (h-this.height)/2;
    this.width = w; this.height = h; this.app.renderer.resize(w,h); this.invalidate();
  }
  private sorted() {
    return [...this.scene.objects].sort((a,b) => a.position.x+a.position.y-b.position.x-b.position.y || a.id.localeCompare(b.id));
  }
  private sync() {
    const ids = new Set(this.scene.objects.map(o => o.id));
    for (const [id,node] of this.nodes) if (!ids.has(id)) { node.container.destroy({children:true}); this.nodes.delete(id); }
    for (const o of this.sorted()) {
      const key = JSON.stringify([o.name,o.category]);
      let node = this.nodes.get(o.id);
      if (node?.key !== key) {
        node?.container.destroy({children:true});
        const container = new Container();
        const outline = new Graphics().poly([0,-26,51,0,0,26,-51,0]).stroke({width:3,color:0x9fffe9});
        const label = new Text({text:o.name.length > 23 ? o.name.slice(0,22)+"…" : o.name,
          style:{fontFamily:"Arial, sans-serif",fontSize:12,fill:0xffffff,stroke:{color:0x08121e,width:3}}});
        label.anchor.set(.5,0); label.position.set(0,27);
        container.addChild(outline, building(o.category), label);
        node = {container,outline,key}; this.nodes.set(o.id,node);
      }
      node.outline.visible = o.id === this.scene.selectedId;
      const p = project(o.position); node.container.position.set(p.x,p.y);
      this.objects.addChild(node.container);
    }
    this.invalidate();
  }
  fit(ids?: string[]) {
    const points = this.scene.objects.filter(o => !ids || ids.includes(o.id)).map(o => project(o.position));
    if (!points.length) { this.camera = {x:this.width/2,y:this.height/2,zoom:1}; this.invalidate(); return; }
    const minX = Math.min(...points.map(p=>p.x))-62, maxX = Math.max(...points.map(p=>p.x))+62;
    const minY = Math.min(...points.map(p=>p.y))-100, maxY = Math.max(...points.map(p=>p.y))+50;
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
    this.app.render();
  }
  private point = (e: PointerEvent | WheelEvent) => {const r=this.app.canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
  private down = (e: PointerEvent) => {
    if(e.button!==0 && e.button!==1) return;
    e.preventDefault(); this.host.focus({preventScroll:true});
    this.drag={start:this.point(e),camera:{...this.camera},pan:e.button===1||this.space,id:e.pointerId};
    this.app.canvas.setPointerCapture(e.pointerId);
  };
  private move = (e: PointerEvent) => {
    if(!this.drag||e.pointerId!==this.drag.id||!this.drag.pan) return;
    const p=this.point(e); this.camera.x=this.drag.camera.x+p.x-this.drag.start.x;this.camera.y=this.drag.camera.y+p.y-this.drag.start.y;this.invalidate();
  };
  private up = (e: PointerEvent) => {
    const d=this.drag;this.drag=undefined;
    if(!d||d.id!==e.pointerId||d.pan) return;
    const p=toScene(this.point(e),this.camera);
    const o=this.sorted().reverse().find(o=>{const q=project(o.position);return Math.abs(p.x-q.x)<=48&&p.y>=q.y-75&&p.y<=q.y+25;});
    if(o)this.select(o.id);
  };
  private cancel = () => {this.drag=undefined;};
  private wheel = (e: WheelEvent) => {e.preventDefault();this.zoom(Math.exp(-e.deltaY*.0015),this.point(e));};
  private keyDown = (e: KeyboardEvent) => {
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
    this.host.removeEventListener("keydown",this.keyDown);this.host.removeEventListener("keyup",this.keyUp);this.host.removeEventListener("blur",this.blur);
    const canvas=this.app.canvas;
    canvas.removeEventListener("pointerdown",this.down);canvas.removeEventListener("pointermove",this.move);canvas.removeEventListener("pointerup",this.up);
    canvas.removeEventListener("pointercancel",this.cancel);canvas.removeEventListener("wheel",this.wheel);canvas.removeEventListener("webglcontextlost",this.contextLost);
    this.app.destroy({removeView:true},{children:true});this.nodes.clear();this.ready=false;
  }
}
