import { Graphics } from "pixi.js";
import { project } from "./geometry.js";
type Palette = { top: number; left: number; right: number; accent: number; height: number };
export const categories: Record<string, Palette> = {
  Clients: { top: 0xb5cfc7, left: 0x6a9690, right: 0x426e6b, accent: 0x9ff5e0, height: 24 },
  Compute: { top: 0xc0d4df, left: 0x7596b1, right: 0x4a6682, accent: 0xa2e7ff, height: 54 },
  Routing: { top: 0xd7c6a9, left: 0xa38c71, right: 0x786651, accent: 0xffe6a1, height: 34 },
  Data: { top: 0xc8c7df, left: 0x9392b7, right: 0x626785, accent: 0xe7d8ff, height: 46 },
  Messaging: { top: 0xdbc0cc, left: 0xa58293, right: 0x795b70, accent: 0xffcfec, height: 30 },
  Storage: { top: 0xc1cfb8, left: 0x7d9a7b, right: 0x59745d, accent: 0xe0f3bc, height: 32 },
  Structure: { top: 0xd1dde0, left: 0x849eaa, right: 0x566e80, accent: 0xcaf4ff, height: 56 },
  Platform: { top: 0xb5d0d1, left: 0x729ba2, right: 0x496f76, accent: 0xaaf2f8, height: 42 },
  Security: {top:0xd9beb0,left:0xa18271,right:0x755b51,accent:0xffc7a6,height:44},
  Delivery: {top:0xb8c9dd,left:0x8195b0,right:0x586f87,accent:0xb0d9ff,height:36},
  "Data & AI": {top:0xc2b0d7,left:0x9984b3,right:0x6a587e,accent:0xe9ccff,height:48},
  Observability: { top: 0xd6d2aa, left: 0x9b9873, right: 0x767452, accent: 0xfff8a8, height: 48 },
};
const palette = (category: string) => categories[category] ?? categories.Structure!;
type P={x:number;y:number};
function polygon(g: Graphics, p: number[], fill: number, stroke = 0x3c5965) {
  g.poly(p).fill(fill).stroke({ width: .75, color: stroke, alpha: .9 });
}
const point=(a:P,b:P,t:number,h:number)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t-h});
function face(g:Graphics,a:P,b:P,h:number,color:number,accent:number,windows:boolean){
  polygon(g,[a.x,a.y,b.x,b.y,b.x,b.y-h,a.x,a.y-h],color);
  if(!windows||h<13)return;
  const cols=Math.max(1,Math.floor(Math.hypot(b.x-a.x,b.y-a.y)/11));
  const rows=Math.max(1,Math.floor((h-6)/12));
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const t0=(col+.15)/cols,t1=(col+.82)/cols,lo=4+row*11,hi=Math.min(h-2,lo+7);
    const p=point(a,b,t0,lo),q=point(a,b,t1,lo),r=point(a,b,t1,hi),s=point(a,b,t0,hi);
    g.poly([p.x,p.y,q.x,q.y,r.x,r.y,s.x,s.y]).fill(0x314d60).stroke({color:0x597986,width:.55});
    g.moveTo(s.x,s.y).lineTo(r.x,r.y).stroke({color:accent,width:.9,alpha:.85});
  }
}
function block(g: Graphics, cx: number, cy: number, w: number, d: number, h: number, p: Palette,windows=true,base=0) {
  const a = project({ x: cx-w, y: cy-d },base), b = project({ x: cx+w, y: cy-d },base);
  const c = project({ x: cx+w, y: cy+d },base), e = project({ x: cx-w, y: cy+d },base);
  face(g,e,c,h,p.left,p.accent,windows);
  face(g,b,c,h,p.right,p.accent,windows);
  polygon(g, [a.x,a.y-h,b.x,b.y-h,c.x,c.y-h,e.x,e.y-h], p.top);
  g.moveTo(e.x,e.y-h).lineTo(c.x,c.y-h).lineTo(b.x,b.y-h).stroke({color:0xe6f4f3,width:1.2,alpha:.65});
}
function tank(g:Graphics,x:number,y:number,r:number,h:number,p:Palette) {
  g.ellipse(x,y,r,r*.44).fill(p.right);
  g.rect(x-r,y-h,r*2,h).fill(p.left);
  g.rect(x+r*.26,y-h,r*.74,h).fill(p.right);
  for(const z of [y-4,y-h*.5])g.ellipse(x,z,r,r*.32).stroke({color:p.accent,width:1.1,alpha:.7});
  g.ellipse(x,y-h,r,r*.44).fill(p.top).stroke({color:0x5c6e80,width:1});
  g.ellipse(x,y-h,r*.72,r*.28).stroke({color:0xe1e9e9,width:1,alpha:.8});
  g.rect(x-4,y-h+8,8,7).fill(0x324d61).stroke({color:p.accent,width:.75});
}
export function building(category: string, rotation = 0) {
  const g = new Graphics(), p = palette(category);
  const rad=rotation*Math.PI/180, swap=rotation===90||rotation===270;
  const drawBlock=(cx:number,cy:number,w:number,d:number,h:number,windows=true,base=0)=>{
    block(g,cx*Math.cos(rad)-cy*Math.sin(rad),cx*Math.sin(rad)+cy*Math.cos(rad),swap?d:w,swap?w:d,h,p,windows,base);
  };
  polygon(g,[0,-21,44,1,0,24,-44,1],0x384f5c,0x354e5b);
  polygon(g,[0,-24,44,-2,0,20,-44,-2],0xa7babd,0xc3d1d1);
  polygon(g, [0,-19,35,-2,0,16,-35,-2],0x657e87,0x4f6975);
  switch (category) {
    case "Data":
      tank(g,10,-7,15,37,p);tank(g,-12,4,15,44,p);break;
    case "Messaging":
      drawBlock(0,-.24,.32,.19,32);drawBlock(0,.24,.32,.19,23);break;
    case "Storage":
      drawBlock(0,0,.4,.32,23);drawBlock(0,0,.24,.18,12,false,23);break;
    case "Routing":
      drawBlock(0,0,.4,.4,16);drawBlock(0,0,.21,.21,20,true,16);
      g.circle(0,-36,3.5).fill(p.accent);break;
    case "Clients":
      drawBlock(0,0,.36,.33,13);drawBlock(-.04,.04,.24,.23,15,true,13);break;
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
      g.moveTo(0,-38).lineTo(0,-66).stroke({color:0xd9e4e6,width:3});
      g.circle(0,-66,4).fill(p.accent);break;
    default:
      drawBlock(0,0,.35,.35,p.height);
      drawBlock(-.05,-.05,.14,.14,8,false,p.height);
  }
  const notch=project({x:Math.cos(rad)*.8,y:Math.sin(rad)*.8});
  g.circle(notch.x,notch.y,3).fill(p.accent).stroke({color:0x314c5b,width:1});
  return g;
}
