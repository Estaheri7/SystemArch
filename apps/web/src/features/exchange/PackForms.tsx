import type { Catalog } from "@systemarch/catalog";
import type { BuildPack, PackSummary } from "@systemarch/local-http";
import { useEffect, useState } from "react";
import { errorMessage, readCatalog } from "../projects/api.js";
import { visualCategories } from "../projects/DefinitionStudio.js";
import { skinOf } from "@systemarch/interchange/render";
import { skinImage } from "../../components/ComponentArt.js";
import styles from "../projects/projects.module.css";
import { createPack } from "./api.js";
import { visualColors } from "./visuals.js";

type Info = Pick<BuildPack, "packId" | "version" | "name" | "description" | "license" | "author" | "provenance">;
const emptyInfo = (group: string): Info => ({
  packId: `local.${group}/${crypto.randomUUID().slice(0, 8)}`, version: "1.0.0", name: "", description: "", license: "Private use", author: "", provenance: "",
});

/** Shared identity, license and error handling for each kind of pack. */
export function PackInfoForm({ group, action, disabled, build, added, children }: {
  group: string; action: string; disabled?: boolean; build: (info: Info) => Promise<BuildPack> | BuildPack;
  added: (pack: PackSummary) => Promise<void>; children: React.ReactNode;
}) {
  const [info, setInfo] = useState(() => emptyInfo(group));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const field = (key: keyof Info, label: string, required = true) => (
    <label>{label}<input value={info[key]} required={required} maxLength={key === "description" || key === "provenance" ? 4_096 : 256}
      onChange={(event) => setInfo({ ...info, [key]: event.target.value })} /></label>
  );
  return (
    <form className={`${styles.form} ${styles.toolCard}`} onSubmit={(event) => {
      event.preventDefault();
      if (busy || disabled) return;
      setBusy(true);
      setError("");
      void (async () => added(await createPack(await build(info))))()
        .catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
    }}>
      {children}
      <div className={styles.engineeringTwo}>
        {field("name", "Name")}{field("author", "Your name or team")}
      </div>
      {field("description", "Description (optional)", false)}
      <details><summary>Version, license and ID</summary>
        <div className={styles.engineeringTwo}>{field("version", "Version", false)}{field("license", "License", false)}{field("packId", "ID (namespace/name)", false)}{field("provenance", "Source (optional)", false)}</div>
        <small>A saved version never changes. Use a new version number for later edits.</small>
      </details>
      <button type="submit" className={styles.primaryAction} disabled={busy || disabled}>{busy ? "Saving…" : action}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function DefinitionPackForm({ added }: { added: (pack: PackSummary) => Promise<void> }) {
  const [custom, setCustom] = useState<Catalog>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void readCatalog(controller.signal).then((entries) => {
      if (!controller.signal.aborted) setCustom(entries.filter(({ definition }) => definition.provenance.source === "custom"));
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, []);
  const keyOf = ({ definition }: Catalog[number]) => `${definition.id}@${definition.version}`;
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {custom && !custom.length && <p>Create a component of your own first: open Architecture and choose Create your own component.</p>}
      <PackInfoForm group="definitions" action="Create pack" disabled={!chosen.length} added={added} build={(info) => ({
        ...info, kind: "definition", definitions: (custom ?? []).filter((entry) => chosen.includes(keyOf(entry)))
          .map(({ definition }) => ({ definitionId: definition.id, version: definition.version })),
      })}>
        <fieldset>
          <legend>Components</legend>
          {custom?.map((entry) => (
            <label key={keyOf(entry)} className={styles.checkbox}>
              <input type="checkbox" checked={chosen.includes(keyOf(entry))}
                onChange={(event) => setChosen(event.target.checked ? [...chosen, keyOf(entry)] : chosen.filter((key) => key !== keyOf(entry)))} />
              {entry.definition.name} · {entry.definition.version}
            </label>
          ))}
        </fieldset>
      </PackInfoForm>
    </>
  );
}

const colorNames = { top: "Top", left: "Left side", right: "Right side", accent: "Accent" };
export function VisualPackForm({ added }: { added: (pack: PackSummary) => Promise<void> }) {
  const [silhouette, setSilhouette] = useState("Compute");
  const [colors, setColors] = useState({ top: "#505c70", left: "#3c4656", right: "#252c39", accent: "#5eead4" });
  const [icon, setIcon] = useState<File>();
  return (
    <>
      <PackInfoForm group="visuals" action="Create look" added={added} build={async (info) => {
        if (icon && icon.size > 256 * 1024) throw new Error("Choose an icon of at most 256 KiB.");
        const bytes = icon && new Uint8Array(await icon.arrayBuffer());
        const iconBase64 = bytes && btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
        return { ...info, kind: "visual", silhouette, colors, ...(iconBase64 && { iconBase64 }) };
      }}>
        <div className={styles.lookPreview}><img src={skinImage(skinOf({ category: silhouette, visual: { silhouette, colors: visualColors({ colors }) } }))} alt="Preview of the look" width={150} height={150} /></div>
        <label>Shape<select value={silhouette} onChange={(event) => setSilhouette(event.target.value)}>
          {visualCategories.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <div className={styles.engineeringTwo}>
          {(Object.keys(colorNames) as (keyof typeof colorNames)[]).map((key) => (
            <label key={key}>{colorNames[key]}<input type="color" value={colors[key]} onChange={(event) => setColors({ ...colors, [key]: event.target.value })} /></label>
          ))}
        </div>
        <label>Icon (PNG, JPEG or WebP)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setIcon(event.target.files?.[0])} /></label>
      </PackInfoForm>
    </>
  );
}
