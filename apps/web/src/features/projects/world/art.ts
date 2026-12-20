import { Graphics } from "pixi.js";
import { project } from "./geometry.js";
type Palette = { top: number; left: number; right: number; accent: number; height: number };
export const categories: Record<string, Palette> = {
  Clients: { top: 0x45b3a5, left: 0x227e83, right: 0x175659, accent: 0xafffe5, height: 24 },
  Compute: { top: 0x4b8dd8, left: 0x2d67a1, right: 0x204877, accent: 0x9fe0ff, height: 54 },
  Routing: { top: 0xd49d50, left: 0x9a622e, right: 0x754625, accent: 0xffe6a1, height: 34 },
  Data: { top: 0x9a80d5, left: 0x6752a2, right: 0x473b79, accent: 0xe7d8ff, height: 46 },
  Messaging: { top: 0xd179a1, left: 0x9c456c, right: 0x6d344c, accent: 0xffcfec, height: 30 },
  Storage: { top: 0x8dbd70, left: 0x537947, right: 0x3c5a37, accent: 0xdafcbf, height: 32 },
  Structure: { top: 0x7995b9, left: 0x475f81, right: 0x354961, accent: 0xd0eaff, height: 56 },
  Platform: { top: 0x5ca7ac, left: 0x36767e, right: 0x245257, accent: 0xaaf2f8, height: 42 },
  Observability: { top: 0xc3bb5c, left: 0x8b8436, right: 0x625e2b, accent: 0xfff8a8, height: 48 },
};
const palette = (category: string) => categories[category] ?? categories.Structure!;
function polygon(g: Graphics, p: number[], fill: number, stroke = 0x0d233b) {
  g.poly(p).fill(fill).stroke({ width: 1, color: stroke, alpha: .8 });
}
function block(g: Graphics, cx: number, cy: number, w: number, d: number, h: number, p: Palette) {
  const a = project({ x: cx-w, y: cy-d }), b = project({ x: cx+w, y: cy-d });
  const c = project({ x: cx+w, y: cy+d }), e = project({ x: cx-w, y: cy+d });
  polygon(g, [e.x,e.y, c.x,c.y, c.x,c.y-h,e.x,e.y-h], p.left);
  polygon(g, [b.x,b.y,c.x,c.y,c.x,c.y-h,b.x,b.y-h], p.right);
  polygon(g, [a.x,a.y-h,b.x,b.y-h,c.x,c.y-h,e.x,e.y-h], p.top);
}
export function building(category: string, rotation = 0) {
  const g = new Graphics();
  const p = palette(category);
  const rad=rotation*Math.PI/180, swap=rotation===90||rotation===270;
  const drawBlock=(cx:number,cy:number,w:number,d:number,h:number)=>{
    block(g,cx*Math.cos(rad)-cy*Math.sin(rad),cx*Math.sin(rad)+cy*Math.cos(rad),swap?d:w,swap?w:d,h,p);
  };
  g.ellipse(0, 5, 43, 20).fill({ color: 0x020812, alpha: .6 });
  polygon(g, [0,-23,46,0,0,23,-46,0], 0x344c63, 0x7094b5);
  switch (category) {
    case "Data":
      g.rect(-23,-p.height,46,p.height-5).fill(p.left);
      for (let i=0;i<3;i++) g.ellipse(0,-7-i*17,23,11).fill(i===2 ? p.top : p.right).stroke({color:p.accent,width:1,alpha:.6});
      break;
    case "Messaging":
      for (const x of [-.25,.25]) drawBlock(x,0,.21,.34,30);
      break;
    case "Storage":
      drawBlock(0,0,.4,.32,20); drawBlock(0,-.08,.24,.18,35); break;
    case "Routing":
      drawBlock(0,0,.4,.4,20); drawBlock(0,0,.16,.16,39); break;
    case "Clients":
      drawBlock(0,0,.37,.31,12); drawBlock(-.10,.10,.12,.32,32); break;
    case "Platform":
      drawBlock(0,0,.4,.4,14); drawBlock(0,0,.30,.30,42); break;
    case "Observability":
      drawBlock(0,0,.29,.29,38);
      g.moveTo(0,-38).lineTo(0,-64).stroke({color:p.accent,width:3});
      g.circle(0,-64,4).fill(p.accent); break;
    default:
      drawBlock(0,0,.35,.35,p.height);
      drawBlock(-.05,-.05,.17,.17,p.height+9);
      for (let i=0;i<3;i++) g.moveTo(-25,-14-i*10).lineTo(-7,-5-i*10).stroke({ color:p.accent,width:2,alpha:.7 });
  }
  // Direction notch follows the logical quarter-turn, not a screen rotation of vertical walls.
  const radians = rotation * Math.PI / 180;
  const notch = project({ x: Math.cos(radians)*.86, y: Math.sin(radians)*.86 });
  g.circle(notch.x,notch.y,4).fill(p.accent).stroke({color:0x0b1626,width:1});
  g.moveTo(notch.x*.65,notch.y*.65).lineTo(notch.x,notch.y).stroke({color:p.accent,width:2});
  return g;
}
