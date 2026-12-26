import { nextWorldPosition } from "@systemarch/domain";
import type { ArchitectureDocument, Component, Definition, Group, WorldPosition, WorldView } from "@systemarch/domain";
import { boundaryMarkers, routeLegend } from "@systemarch/interchange/render";
import { currentTheme } from "../../../lib/theme.js";
import { worldPalette } from "./palette.js";
import type { Point } from "@systemarch/interchange/render";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { componentSkin } from "../../../components/ComponentArt.js";
import { UiIcon } from "../../../components/UiIcon.js";
import { useVisuals, visualKey } from "../../exchange/visuals.js";
import type { CanvasOverlay } from "../canvas-overlay.js";
import type { ReplayLayer } from "../../simulation/playback/playback.js";
import type { ConnectionGesture, ConnectionPoint } from "../QuickConnect.js";
import { localGet, localSet } from "../VisualManagement.js";
import { historyKeys } from "../history-keys.js";
import styles from "../projects.module.css";
import type { Interaction, Scene, WorldAdapter } from "./adapter.js";
import type { WorldLink } from "./routes.js";

const views = [["corner", "3D"], ["top", "Top"], ["front", "Front"], ["side", "Side"]] as const;
const isFlag = (value: unknown): value is boolean => typeof value === "boolean";
function useFlag(key: string, initial: boolean) {
  const [value, setValue] = useState(() => localGet(key, initial, isFlag));
  return [value, (next: boolean) => { setValue(next); localSet(key, next); }] as const;
}

export function WorldCanvas({ replay, replayKey, marks, toolbar, view, components, document, fallback, build, editable, workingVersion, placement, links, selectedId, selectedEdge, groups, multi, focusRequest, connection, ...handlers }: Interaction & {
  replay?: ReplayLayer | undefined; replayKey?: object | undefined; marks?: CanvasOverlay["marks"]; toolbar: ReactNode; view: WorldView; components: Component[]; document: ArchitectureDocument; fallback: ReactNode;
  build: boolean; editable: boolean; workingVersion: number; placement?: { name: string; definition: Definition };
  links: WorldLink[]; selectedId: string; selectedEdge: string; groups: Group[]; multi: string[]; focusRequest: number; connection?: ConnectionGesture;
}) {
  const host = useRef<HTMLDivElement>(null), mini = useRef<HTMLCanvasElement>(null), gizmo = useRef<HTMLCanvasElement>(null), adapter = useRef<WorldAdapter>(null);
  const actions = useRef<Interaction>(handlers);
  actions.current = handlers;
  const [zoomPercent, setZoomPercent] = useState(100);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [snap, setSnap] = useFlag("systemarch.world.snap", true), [overview, setOverview] = useFlag("systemarch.world.overview", true), [flat, setFlat] = useFlag("systemarch.world.flat", false);
  const visuals = useVisuals();
  const boundary = useMemo(() => boundaryMarkers(document, view, new Set(components.map(({ id }) => id))), [document, view, components]);
  const scene = useMemo((): Scene => {
    const pins = new Map(document.semantic.definitions?.map(({ definition }) => [`${definition.id}@${definition.version}`, definition]));
    const interiors = new Set(Object.values(document.semantic.scopes).flatMap((scope) => scope.ownerComponentId ? [scope.ownerComponentId] : []));
    const ports = new Map<string, { count: number; unmapped: number }>();
    for (const port of Object.values(document.semantic.interfaces ?? {})) {
      const count = ports.get(port.ownerComponentId) ?? { count: 0, unmapped: 0 };
      count.count++;
      if (!port.mapping) count.unmapped++;
      ports.set(port.ownerComponentId, count);
    }
    return {
      selectedId, multi, boundary, links, selectedEdge, build, editable, workingVersion, snap, ...(connection && { connection }),
      ...(build && placement && { placement: { name: placement.name, skin: componentSkin(placement.definition, visuals.get(visualKey(placement.definition.visualRef))) } }),
      groups: groups.map((group) => ({ id: group.id, name: group.name, collapsed: !!view.groupStateById?.[group.id]?.collapsed, positions: group.memberIds.flatMap((id) => view.layoutByEntityId[id] ?? []) })),
      objects: components.flatMap((component) => {
        const position = view.layoutByEntityId[component.id];
        if (!position) return [];
        const definition = pins.get(`${component.definitionRef.definitionId}@${component.definitionRef.version}`), visual = definition && visuals.get(visualKey(definition.visualRef)), count = ports.get(component.id), mark = marks && (marks[component.id] ?? "dimmed");
        return [{
          id: component.id, name: component.name, kind: definition?.name ?? "Component", skin: componentSkin(definition, visual), position, interior: interiors.has(component.id),
          publicPorts: count?.count ?? 0, unmapped: count?.unmapped ?? 0, ...(visual?.iconHash && { iconHash: visual.iconHash }), ...(mark && { mark }),
        }];
      }),
    };
  }, [document, view, components, visuals, marks, groups, multi, selectedId, selectedEdge, build, editable, workingVersion, snap, connection, placement, boundary, links]);
  const latest = useRef(scene);
  latest.current = scene;

  useEffect(() => {
    let cancelled = false, instance: WorldAdapter | undefined;
    void import("./adapter.js").then(({ WorldAdapter }) => {
      if (cancelled || !host.current) return;
      const run = (): Interaction => actions.current;
      instance = new WorldAdapter(host.current, { mini: mini.current, gizmo: gizmo.current, viewId: view.id }, {
        select: (id, additive) => run().select(id, additive), selectArea: (ids, additive) => run().selectArea(ids, additive), selectEdge: (id) => run().selectEdge(id), move: (positions) => run().move(positions),
        place: (point) => run().place(point), enter: (id) => run().enter(id), cancel: () => run().cancel(), beginConnection: (id, point) => run().beginConnection(id, point), pickConnectionTarget: (id, point) => run().pickConnectionTarget(id, point),
      }, () => { if (!cancelled) setStatus("failed"); }, setZoomPercent);
      adapter.current = instance;
      instance.update(latest.current);
      instance.setFlat(flat);
      instance.mount();
      if (!cancelled) setStatus((now) => now === "failed" ? now : "ready");
    }).catch(() => { if (!cancelled) setStatus("failed"); });
    return () => { cancelled = true; instance?.destroy(); adapter.current = null; };
  }, []);
  useEffect(() => { adapter.current?.update(scene); }, [scene]);
  useEffect(() => { adapter.current?.setFlat(flat); }, [flat]);
  useEffect(() => { if (status === "ready") adapter.current?.setReplay(replay); }, [replay, status]);
  // A new replay, or a level opened during one, shows everything that takes part.
  useEffect(() => { if (status === "ready" && replayKey) adapter.current?.fit(); }, [replayKey, status]);
  const fitted = useRef(0);
  useEffect(() => {
    if (!focusRequest || focusRequest === fitted.current || status !== "ready" || !selectedId) return;
    fitted.current = focusRequest;
    adapter.current?.fit([selectedId]);
  }, [focusRequest, status, selectedId]);
  useEffect(() => { if (placement && editable) host.current?.focus({ preventScroll: true }); }, [placement]);

  const ready = status === "ready", chosen = (multi.length ? multi : [selectedId]).filter((id) => scene.objects.some((object) => object.id === id));
  const tiles = new Set(scene.objects.map(({ position }) => `${position.x},${position.y}`)), overlap = tiles.size < scene.objects.length;
  const hint = connection?.phase === "pick" ? "Click the component to connect to · Esc cancels"
    : placement && build ? "Move the pointer over the grid and click to place · Esc cancels"
      : `Drag the background to turn · Right-drag to move · Scroll to zoom${build ? " · Drag a component to place it elsewhere" : ""}`;
  const viewButton = (title: string, icon: Parameters<typeof UiIcon>[0]["name"], run: (world: WorldAdapter) => void, enabled = true) =>
    <button type="button" title={title} aria-label={title} disabled={!ready || !enabled} onClick={() => { if (adapter.current) run(adapter.current); }}><UiIcon name={icon} size={17} /></button>;

  return <section className={styles.worldPanel} aria-label="3D world">
    <div className={styles.worldFrame} hidden={status === "failed"}>
      <div ref={host} className={styles.worldCanvas} data-connecting={connection?.phase === "pick"} tabIndex={0} role="region"
        aria-label="3D world. Arrow keys move the view, Shift and arrow keys turn it, plus and minus zoom, Enter opens a component with an interior." />
      {status === "loading" && <div className={styles.worldSceneTitle} role="status">Preparing the 3D world…</div>}
      {ready && !scene.objects.length && !placement && <div className={styles.worldBlank} role="status">
        <h3>Nothing here yet</h3><p>{build ? "Pick a component from the catalog on the left, then click a tile to place it." : "Switch to Edit to add components."}</p>
      </div>}
      <div className={styles.worldCamera} role="group" aria-label="Edit tools">{toolbar}</div>
      <div className={styles.viewDock} role="group" aria-label="Camera">
        <canvas ref={gizmo} className={styles.viewGizmo} title="Drag to turn the view, or click an axis" aria-label="Orientation. Drag to turn the view, or use the view buttons below." />
        <div className={styles.viewTools}>
          {viewButton("Zoom in (+)", "plus", (world) => world.zoom(1.3))}
          <span className={styles.zoomValue}>{zoomPercent}%</span>
          {viewButton("Zoom out (−)", "minus", (world) => world.zoom(1 / 1.3))}
          {viewButton("Turn left (Q)", "turnLeft", (world) => world.turn(-Math.PI / 4))}
          {viewButton("Turn right (E)", "turnRight", (world) => world.turn(Math.PI / 4))}
          {viewButton("Show everything (0)", "fit", (world) => world.fit())}
          {viewButton("Go to the selection (F)", "target", (world) => world.fit(chosen), chosen.length > 0)}
          <button type="button" title={overview ? "Hide the overview map" : "Show the overview map"} aria-label="Overview map" aria-pressed={overview} onClick={() => setOverview(!overview)}><UiIcon name="map" size={17} /></button>
        </div>
      </div>
      {overlap && <p className={styles.worldOverlap} role="status">Some components share a tile. Drag one of them to a free tile.</p>}
      <div className={styles.minimap} hidden={!overview}><canvas ref={mini} width={352} height={224} aria-label="Overview map. Click to move the view there." /></div>
    </div>
    {status === "failed" && <div className={styles.worldFallback}><p role="alert">This browser cannot draw the 3D world, because WebGL is not available. The same layout is shown as a diagram instead.</p>{fallback}</div>}
    {placement && build && <div className={styles.worldPlacement} role="group" aria-label="Place component"><span role="status">Placing <strong>{placement.name}</strong></span>
      <button type="button" disabled={!editable} onClick={() => handlers.place(nextWorldPosition(view.layoutByEntityId) as Point)}>Use the next free tile</button>
      <button type="button" disabled={!editable} onClick={handlers.cancel}>Cancel</button></div>}
    <div className={styles.worldBottom} hidden={status === "failed"}>
      <div className={styles.viewPresets} role="group" aria-label="View direction">
        {views.map(([key, label]) => <button key={key} type="button" disabled={!ready} title={{ corner: "Look from the corner", top: "Look straight down (7)", front: "Look from the front (1)", side: "Look from the side (3)" }[key]}
          onClick={() => adapter.current?.look(key)}>{label}</button>)}
      </div>
      <span className={styles.canvasHint}>{hint}</span>
      <label className={styles.checkbox} title="Show equal sizes near and far"><input type="checkbox" checked={flat} onChange={(event) => setFlat(event.target.checked)} />No perspective</label>
      <label className={styles.checkbox}><input type="checkbox" checked={snap} disabled={!editable} onChange={(event) => setSnap(event.target.checked)} />Snap to tiles</label>
      <CanvasHelp legend={routeLegend.map(({ label, color, pattern }) => ({ label, color: `#${(worldPalette(currentTheme()).links[color] ?? color).toString(16).padStart(6, "0")}`, dash: { solid: undefined, dash: "7 4", dot: "2 4", "dash-dot": "10 3" }[pattern] }))} keys={worldKeys} />
    </div>
  </section>;
}

const worldKeys = [
  ["Drag the background", "Turn the view"], ["Right-drag or Space + drag", "Move the view"], ["Scroll", "Zoom to the pointer"], ["Shift + drag", "Select an area"], ["Shift + click", "Add to the selection"],
  ["Right-click a component", "Connect it"], ["Double-click", "Open the interior, or go closer"], ["R", "Turn the selected component"], ["Delete", "Delete the selection"],
  ["1 · 3 · 7 · 0", "Front, side, top, everything"], ["Q · E", "Turn the view left or right"], ["F", "Go to the selection"], [historyKeys.undo.label, "Undo"], [historyKeys.redo.label, "Redo"], ["Esc", "Cancel"],
] as const;

/** Colors of the lines and the controls, one click away in both canvases. */
export function CanvasHelp({ legend, keys }: { legend: readonly { label: string; color: string; dash?: string | undefined }[]; keys: readonly (readonly [string, string])[] }) {
  return <details className={styles.canvasHelp}><summary><UiIcon name="help" size={16} /> Help</summary><div>
    <h4>Lines</h4>
    <ul className={styles.edgeLegend}>{legend.map(({ label, color, dash }) => <li key={label}><svg width="26" height="10" aria-hidden="true"><line x1="0" y1="5" x2="26" y2="5" stroke={color} strokeWidth="2.5" strokeDasharray={dash} /></svg>{label}</li>)}</ul>
    <h4>Controls</h4>
    <dl className={styles.keyList}>{keys.map(([key, does]) => <div key={key}><dt>{key}</dt><dd>{does}</dd></div>)}</dl>
  </div></details>;
}
