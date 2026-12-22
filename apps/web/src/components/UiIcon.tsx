import type { SVGProps } from "react";

/** Small, locally rendered original icon set; no fonts or external requests. */
const paths = {
  logo: "M12 2 22 8 12 14 2 8Z M2 13l10 6 10-6 M2 17l10 6 10-6",
  layers: "m12 3 9 5-9 5-9-5Z M3 12l9 5 9-5 M3 16l9 5 9-5",
  box: "m12 3 9 5v8l-9 5-9-5V8Z M3 8l9 5 9-5 M12 13v8",
  architecture: "M12 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM5 16a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm14 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM12 7v5M5 16v-4h14v4",
  code: "m8 6-6 6 6 6m8-12 6 6-6 6M14 4l-4 16",
  branch: "M6 4v13a2 2 0 1 0 4 0M6 4a2 2 0 1 0 0 .1M18 5v2a5 5 0 0 1-5 5H6m12-7a2 2 0 1 0 0 .1",
  settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
  chevron: "m6 9 6 6 6-6",
  right: "m9 6 6 6-6 6",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  home: "m3 10 9-7 9 7v11h-7v-7h-4v7H3Z",
  search: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6",
  filter: "M3 4h18l-7 9v6l-4 2v-8Z",
  monitor: "M3 4h18v13H3z M12 17v4 M7 21h10",
  phone: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm4 17h2",
  terminal: "M3 4h18v16H3z m4 4 4 4-4 4m7 0h4",
  user: "M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
  server: "M3 3h18v5H3z M3 10h18v5H3z M3 17h18v4H3z M6 5.5h1m-1 7h1m-1 7h1",
  database: "M3 6c0-5 18-5 18 0s-18 5-18 0Zm0 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0",
  message: "M3 4h18v12H9l-5 4v-4H3z M7 9h10m-10 3h6",
  storage: "M3 5h18v5H3z M3 14h18v5H3z M6 7.5h.1m-.1 9h.1M15 7.5h3m-3 9h3",
  shield: "m12 2 9 4v6c0 5-5 8-9 10-4-2-9-5-9-10V6Z M8 12l3 3 5-6",
  chart: "M3 3v18h18M7 16v-5m5 5V6m5 10v-8",
  file: "M5 3h10l4 4v14H5Z M15 3v5h4M8 12h8m-8 4h8",
  check: "M5 3h14v18H5z M8 8l2 2 4-4m-6 9 2 2 4-4",
  link: "m10 14 4-4m-5 7-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m3-1 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0",
  flow: "M9 2h6v5H9z M3 15h6v6H3z M15 15h6v6h-6z M12 7v5H6v3m6-3h6v3",
  bolt: "m13 2-9 12h7l-1 8 10-13h-7Z",
  decision: "M12 3v18M4 21h16M3 6h18M6 6l-4 8h8Zm12 0-4 8h8Z",
  plug: "M8 2v6m8-6v6M5 8h14v3a7 7 0 0 1-7 7v4M5 8v3a7 7 0 0 0 7 7",
  panel: "M3 3h18v18H3z M9 3v18",
  cursor: "M4 3l15 10-7 1-3 7Z",
  fit: "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  arrowUp: "m5 11 7-7 7 7M12 4v16",
  undo: "M9 4 3 10l6 6M3 10h12a6 6 0 0 1 6 6v4",
  redo: "m15 4 6 6-6 6m6-6H9a6 6 0 0 0-6 6v4",
  help: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM9 8a3 3 0 1 1 5 2c-2 1-2 2-2 4m0 3h.01",
  info: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM12 11v6m0-10h.01",
} as const;
export type UiIconName=keyof typeof paths;
export function UiIcon({name,size=18,...props}:SVGProps<SVGSVGElement>&{name:UiIconName;size?:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}><path d={paths[name]}/></svg>;
}
export function componentIcon(category:string,name=""):UiIconName {
  const title=name.toLowerCase();
  if (category==="Clients") return /mobile|phone/.test(title)?"phone":/cli|terminal/.test(title)?"terminal":/actor|user/.test(title)?"user":"monitor";
  if (category==="Compute") return /worker|job|task/.test(title)?"settings":"server";
  if (category==="Routing") return "architecture";
  if (category==="Messaging") return "message";
  if (category==="Data"||category==="Data & AI") return "database";
  if (category==="Storage") return "storage";
  if (category==="Security") return "shield";
  if (category==="Observability") return "chart";
  if (category==="Delivery") return "flow";
  return "box";
}
