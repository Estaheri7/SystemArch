import { project } from "./geometry.js";
/** The drawing calls that buildings need. A Pixi Graphics object and the export recorder both provide them. */
export interface Pen {
  poly(points: number[]): Pen;
  rect(x: number, y: number, width: number, height: number): Pen;
  circle(x: number, y: number, radius: number): Pen;
  ellipse(x: number, y: number, radiusX: number, radiusY: number): Pen;
  moveTo(x: number, y: number): Pen;
  lineTo(x: number, y: number): Pen;
  fill(style: number | { color: number; alpha?: number }): Pen;
  stroke(style: { color: number; width?: number; alpha?: number }): Pen;
}
export type Palette = { top: number; left: number; right: number; accent: number; height: number };
export const categories: Record<string, Palette> = {
  Clients: { top:0x48576a,left:0x354858,right:0x253444,accent:0x70e2e4,height:30 },
  Compute: { top:0x505c70,left:0x3c4656,right:0x252c39,accent:0x5eead4,height:62 },
  Routing: { top:0x535766,left:0x3b414d,right:0x292d37,accent:0xffba70,height:38 },
  Data: { top:0x586783,left:0x354761,right:0x26374d,accent:0x60b5ff,height:52 },
  Messaging: { top:0x555966,left:0x363b46,right:0x242933,accent:0xfbbf77,height:36 },
  Storage: { top:0x65627c,left:0x45425e,right:0x2d2b42,accent:0xc4b5fd,height:32 },
  Structure: { top:0x555d70,left:0x3c4657,right:0x252d3b,accent:0x93c5fd,height:52 },
  Platform: { top:0x505d6b,left:0x344452,right:0x26313b,accent:0x93c5fd,height:42 },
  Security: {top:0x56545f,left:0x453e4b,right:0x292631,accent:0xfca5a5,height:44},
  Delivery: {top:0x575e72,left:0x3e4659,right:0x292f3e,accent:0x93c5fd,height:38},
  "Data & AI": {top:0x665d82,left:0x4a4163,right:0x332c49,accent:0xc4b5fd,height:48},
  Observability: {top:0x625e50,left:0x454235,right:0x2f2c26,accent:0xfbbf77,height:48},
};
const palette = (category: string) => categories[category] ?? categories.Structure!;
type P={x:number;y:number};
function polygon(g: Pen, p: number[], fill: number, stroke = 0x647083) {
  g.poly(p).fill(fill).stroke({ width: .75, color: stroke, alpha: .9 });
}
const point=(a:P,b:P,t:number,h:number)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t-h});
function face(g:Pen,a:P,b:P,h:number,color:number,accent:number,windows:boolean){
  polygon(g,[a.x,a.y,b.x,b.y,b.x,b.y-h,a.x,a.y-h],color);
  if(!windows||h<13)return;
  const cols=Math.max(1,Math.floor(Math.hypot(b.x-a.x,b.y-a.y)/11));
  const rows=Math.max(1,Math.floor((h-6)/12));
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const t0=(col+.15)/cols,t1=(col+.82)/cols,lo=4+row*11,hi=Math.min(h-2,lo+7);
    const p=point(a,b,t0,lo),q=point(a,b,t1,lo),r=point(a,b,t1,hi),s=point(a,b,t0,hi);
    g.poly([p.x,p.y,q.x,q.y,r.x,r.y,s.x,s.y]).fill(0x182b3a).stroke({color:0x566879,width:.55});
    g.moveTo(s.x,s.y).lineTo(r.x,r.y).stroke({color:accent,width:1.1,alpha:.9});
  }
}
function block(g: Pen, cx: number, cy: number, w: number, d: number, h: number, p: Palette,windows=true,base=0) {
  const a = project({ x: cx-w, y: cy-d },base), b = project({ x: cx+w, y: cy-d },base);
  const c = project({ x: cx+w, y: cy+d },base), e = project({ x: cx-w, y: cy+d },base);
  face(g,e,c,h,p.left,p.accent,windows);
  face(g,b,c,h,p.right,p.accent,windows);
  polygon(g, [a.x,a.y-h,b.x,b.y-h,c.x,c.y-h,e.x,e.y-h], p.top);
  g.moveTo(e.x,e.y-h).lineTo(c.x,c.y-h).lineTo(b.x,b.y-h).stroke({color:0xb4bdcf,width:.9,alpha:.65});
}
function tank(g:Pen,x:number,y:number,r:number,h:number,p:Palette) {
  g.ellipse(x,y,r,r*.44).fill(p.right);
  g.rect(x-r,y-h,r*2,h).fill(p.left);
  g.rect(x+r*.26,y-h,r*.74,h).fill(p.right);
  for(const z of [y-4,y-h*.5])g.ellipse(x,z,r,r*.32).stroke({color:p.accent,width:1.1,alpha:.7});
  g.ellipse(x,y-h,r,r*.44).fill(p.top).stroke({color:0x71819b,width:1});
  g.ellipse(x,y-h,r*.72,r*.28).stroke({color:0x919db5,width:1,alpha:.8});
  g.rect(x-4,y-h+8,8,7).fill(0x152535).stroke({color:p.accent,width:.75});
}
/** Decorative geometry stays on the same tile footprint; no semantic or coordinate changes. */
export function drawBuilding(g: Pen, category: string, rotation = 0, name = "", colors?: Omit<Palette, "height">) {
  const p = { ...palette(category), ...colors };
  const rad=rotation*Math.PI/180, swap=rotation===90||rotation===270;
  const drawBlock=(cx:number,cy:number,w:number,d:number,h:number,windows=true,base=0,pal=p)=>{
    block(g,cx*Math.cos(rad)-cy*Math.sin(rad),cx*Math.sin(rad)+cy*Math.cos(rad),swap?d:w,swap?w:d,h,pal,windows,base);
  };
  const roof={...p,top:0x687388,left:0x424b59,right:0x313947};
  polygon(g,[2,-17,46,5,2,27,-42,5],0x101318,0x101318);
  polygon(g,[0,-21,44,1,0,24,-44,1],0x272d38,0x3c4656);
  polygon(g,[0,-24,44,-2,0,20,-44,-2],0x596370,0x87909b);
  polygon(g,[0,-19,35,-2,0,16,-35,-2],0x343b47,0x636e7b);
  // Tiny ground lights distinguish model footprint from the platform.
  for(const [x,y] of [[-33,-2],[33,-2],[0,16]]) {
    g.circle(x!,y!,3.0).fill({color:0xffc888,alpha:.13});
    g.circle(x!,y!,1.3).fill(0xffdfac);
  }
  switch (category) {
    case "Data":
      tank(g,0,0,22,55,p);
      for(const z of [-14,-30,-44])g.ellipse(0,z,22,7).stroke({color:p.accent,width:1.6,alpha:.92});
      break;
    case "Messaging":
      drawBlock(0,0,.39,.33,30,false);
      for(let k=0;k<5;k++){
        const a=project({x:.39,y:-.28+k*.135}),b=project({x:.39,y:-.23+k*.135});
        g.poly([a.x,a.y-3,b.x,b.y-3,b.x,b.y-25,a.x,a.y-25]).fill(p.accent).stroke({width:.6,color:0x513627});
      }
      drawBlock(0,0,.28,.22,4,false,30,roof);break;
    case "Storage":
      drawBlock(0,0,.4,.32,27);drawBlock(0,0,.24,.18,9,false,27,roof);break;
    case "Routing":
      drawBlock(-.02,.04,.32,.32,35,false);drawBlock(-.02,.04,.37,.35,5,false,35,roof);
      g.moveTo(-9,-25).lineTo(-1,-30).lineTo(9,-23).stroke({color:p.accent,width:2});
      g.circle(-9,-25,2.4).fill(p.accent);g.circle(-1,-30,2.4).fill(p.accent);g.circle(9,-23,2.4).fill(p.accent);break;
    case "Clients":
      drawBlock(0,0,.37,.34,18,true);drawBlock(0,0,.38,.35,3,false,18,roof);
      drawBlock(0,0,.34,.31,19,true,21);
      drawBlock(0,0,.39,.36,4,false,40,roof);break;
    case "Compute":
      if(/worker|job|task|celery/i.test(name)){drawBlock(0,0,.34,.33,34,true);drawBlock(0,0,.22,.21,5,false,34,roof);}
      else {
        drawBlock(0,0,.32,.32,61,false);
        for(let i=0;i<5;i++){
          const a=project({x:-.27,y:.32}),b=project({x:.27,y:.32}),h=8+i*10;
          g.poly([a.x,a.y-h,b.x,b.y-h,b.x,b.y-h-6,a.x,a.y-h-6]).fill(0x151d27).stroke({color:0x718093,width:.7});
          g.circle(b.x-5,b.y-h-3,1.4).fill(p.accent);
        }
        drawBlock(0,0,.33,.33,4,false,61,roof);
      }
      break;
    case "Platform":
      drawBlock(0,0,.4,.4,15);drawBlock(0,0,.29,.29,28,true,15);break;
    case "Security":
      drawBlock(0,0,.37,.37,16);drawBlock(0,0,.24,.24,27,true,16);g.circle(0,-43,3).fill(p.accent);break;
    case "Delivery":
      drawBlock(0,-.2,.35,.17,24);drawBlock(0,.2,.35,.17,34);break;
    case "Data & AI":
      drawBlock(0,0,.35,.35,22);drawBlock(0,0,.22,.22,26,true,22);break;
    case "Observability":
      drawBlock(0,0,.29,.29,38);
      g.moveTo(0,-38).lineTo(0,-66).stroke({color:0x9ca8b5,width:3});
      g.circle(0,-66,4).fill(p.accent);break;
    default:
      drawBlock(0,0,.35,.35,p.height);
      drawBlock(-.05,-.05,.14,.14,8,false,p.height,roof);
  }
  const notch=project({x:Math.cos(rad)*.8,y:Math.sin(rad)*.8});
  g.circle(notch.x,notch.y,2.6).fill(p.accent).stroke({color:0x202530,width:1});
}
