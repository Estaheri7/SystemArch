import type { Relationship } from "@systemarch/domain";

export const routeLegend = [
  {label:"Calls / routes to", color:0x60a5fa, pattern:"solid"},
  {label:"Publishes / consumes",color:0xb6a3ff, pattern:"dash"},
  {label:"Reads / writes",color:0x5eead4,pattern:"dot"},
  {label:"Dependencies / other",color:0xfbbf77,pattern:"dash-dot"},
] as const;

export function relationshipStyle(kind: Relationship["kind"]) {
  switch (kind) {
    case "calls": case "routes-to": return routeLegend[0];
    case "publishes": case "consumes": return routeLegend[1];
    case "reads": case "writes": return routeLegend[2];
    default: return routeLegend[3];
  }
}
