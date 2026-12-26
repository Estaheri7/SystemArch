import { ViewportPortal, useNodesInitialized, useReactFlow } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import styles from "../../projects/projects.module.css";
import { outsideSpots, toneColors } from "./model.js";
import type { Tone } from "./model.js";
import type { ReplayLayer } from "./playback.js";

/** Half of a diagram card, so that lines and dots meet its middle. */
const half = { x: 92, y: 35 };
const size = 7;
const short = (text: string) => text.length > 26 ? text.slice(0, 25) + "…" : text;

/** A moving request. The shape says what it is, so that color is never the only sign. */
function Dot({ x, y, tone }: { x: number; y: number; tone: Tone }) {
  const color = toneColors[tone];
  if (tone === "fail") return <path d={`M${x - size},${y - size}L${x + size},${y + size}M${x + size},${y - size}L${x - size},${y + size}`} stroke={color} strokeWidth={3.5} fill="none" />;
  if (tone === "reply") return <circle cx={x} cy={y} r={size - 1} fill="var(--sa-panel)" stroke={color} strokeWidth={3} />;
  if (tone === "retry") return <path d={`M${x},${y - size - 1}L${x + size + 1},${y}L${x},${y + size + 1}L${x - size - 1},${y}Z`} fill={color} stroke="var(--sa-panel)" />;
  if (tone === "wait") return <rect x={x - size + 1} y={y - size + 1} width={size * 2 - 2} height={size * 2 - 2} fill={color} stroke="var(--sa-panel)" />;
  return <circle cx={x} cy={y} r={size} fill={color} stroke="var(--sa-panel)" />;
}

/** The replay over a diagram. It shows the same pictures as the 3D world. */
export function DiagramReplay({ replay, replayKey, nodes, edges, ready }: { replay: ReplayLayer; replayKey: object | undefined; nodes: Node[]; edges: Edge[]; ready: boolean }) {
  useSyncExternalStore(replay.subscribe, replay.snapshot);
  const [root, setRoot] = useState<SVGSVGElement | null>(null);
  const { fitBounds } = useReactFlow(), measured = useNodesInitialized(), [, redraw] = useState(0);
  const frame = replay.frame();
  const cards = nodes.filter(({ type }) => type !== "groupAnnotation");
  const places = new Map(cards.map(({ id, position }) => [id, { x: position.x + half.x, y: position.y + half.y }]));
  // The markers stand clear of the public ports too, which are cards like the components.
  const spots = outsideSpots([...places.values()], frame.outside.length, 280, 90);
  frame.outside.forEach(({ id }, index) => places.set(id, spots[index]!));

  // A new replay, or a level opened during one, shows everything that takes part. The diagram frames its own cards
  // once they are measured, so this waits for the frame after that.
  useEffect(() => {
    const points = [...places.values()];
    if (!ready || !measured || !points.length) return;
    const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y), left = Math.min(...xs) - 110, top = Math.min(...ys) - 160;
    const frame = requestAnimationFrame(() => void fitBounds({ x: left, y: top, width: Math.max(...xs) + 110 - left, height: Math.max(...ys) + 60 - top }, { padding: .08 }));
    return () => cancelAnimationFrame(frame);
  }, [replayKey, ready, measured]);

  // Connections are drawn after the cards. A replay that stands still draws again to follow their lines.
  const layout = [...cards.map(({ position }) => `${position.x},${position.y}`), ...edges.map(({ id }) => id)].join(" ");
  useEffect(() => {
    const frame = requestAnimationFrame(() => redraw((count) => count + 1));
    return () => cancelAnimationFrame(frame);
  }, [layout, measured, root]);

  /** The drawn line between two components, or a straight way. `reversed` when the line runs the other way. */
  function way(from: string, to: string) {
    const edge = edges.find(({ source, target }) => source === from && target === to) ?? edges.find(({ source, target }) => source === to && target === from);
    const path = edge && root?.closest(".react-flow")?.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${CSS.escape(edge.id)}"] path.react-flow__edge-path`);
    if (path) return { d: path.getAttribute("d")!, at: (share: number) => path.getPointAtLength(path.getTotalLength() * (edge.source === from ? share : 1 - share)), reversed: edge.source !== from };
    const start = places.get(from), end = places.get(to);
    if (!start || !end) return undefined;
    // A straight way runs from the edge of one card to the edge of the other, so that no name is covered.
    const dx = end.x - start.x, dy = end.y - start.y, inset = Math.min(.45, half.x / Math.abs(dx), half.y / Math.abs(dy));
    const a = { x: start.x + dx * inset, y: start.y + dy * inset }, b = { x: end.x - dx * inset, y: end.y - dy * inset };
    return { d: `M${a.x},${a.y}L${b.x},${b.y}`, at: (share: number) => ({ x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share }), reversed: false };
  }
  const away = new Set(frame.outside.map(({ id }) => id));

  return (
    <ViewportPortal>
      <svg ref={setRoot} className={styles.diagramReplay} aria-hidden="true">
        <defs>{Object.entries(toneColors).map(([tone, color]) => <marker key={tone} id={`replay-head-${tone}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill={color} /></marker>)}</defs>
        {[...frame.dots, ...frame.lines].filter(({ from, to }) => away.has(from) || away.has(to)).map(({ from, to }, index) => {
          const found = way(from, to);
          return found && <path key={index} d={found.d} fill="none" stroke="var(--sa-info)" strokeOpacity={.4} strokeWidth={1.5} strokeDasharray="5 5" />;
        })}
        {frame.lines.map(({ from, to, tone }) => {
          const found = way(from, to), head = `url(#replay-head-${tone})`;
          return found && <path key={`${from} ${to}`} d={found.d} fill="none" stroke={toneColors[tone]} strokeWidth={5} {...(found.reversed ? { markerStart: head } : { markerEnd: head })} />;
        })}
        {frame.outside.map(({ id, name }, index) => <g key={id} transform={`translate(${spots[index]!.x},${spots[index]!.y})`}>
          <rect x={-92} y={-28} width={184} height={56} rx={8} fill="var(--sa-panel)" stroke="var(--sa-info)" strokeOpacity={.8} />
          <text textAnchor="middle" y={-3} fill="var(--sa-text)" fontSize={13} fontWeight={600}>{short(name)}</text>
          <text textAnchor="middle" y={15} fill="var(--sa-muted)" fontSize={10}>On another level</text>
        </g>)}
        {frame.dots.map(({ from, to, share, tone }, index) => {
          // A dot that has arrived is told by the badge on its card.
          const found = share < 1 && way(from, to);
          if (!found) return null;
          const { x, y } = found.at(share);
          return <Dot key={index} x={x} y={y} tone={tone} />;
        })}
        {frame.states.map(({ id, tone, text }) => {
          const at = places.get(id);
          if (!at) return null;
          const wide = text.length * 7.2 + 18;
          return <g key={id} transform={`translate(${at.x},${at.y - (away.has(id) ? 40 : half.y + 12)})`}>
            <rect x={-wide / 2} y={-11} width={wide} height={22} rx={11} fill="var(--sa-panel)" stroke={toneColors[tone]} />
            <text textAnchor="middle" y={4} fill={toneColors[tone]} fontSize={12} fontWeight={700}>{text}</text>
          </g>;
        })}
      </svg>
    </ViewportPortal>
  );
}
