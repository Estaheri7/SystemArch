import type { LeftOut } from "@systemarch/interchange/source";
import { useState } from "react";
import styles from "../../styles/landing.module.css";
import { errorMessage } from "../projects/api.js";
import { chooseFolder } from "./folder.js";
import type { ChosenFolder } from "./folder.js";

const reasons: Record<LeftOut, string> = {
  secret: "may hold secrets", ignored: "ignored by Git", limit: "over the limit", large: "too large", unreadable: "could not be read",
  binary: "not text", generated: "dependencies and build output",
};
/** These are worth a look. The rest is expected and only counted. */
const listed: LeftOut[] = ["secret", "ignored", "limit", "large", "unreadable"];
const shown = 100;

const count = (value: number) => value.toLocaleString("en");
const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function Paths({ title, paths }: { title: string; paths: string[] }) {
  return (
    <details>
      <summary>{title}</summary>
      <ul className={styles.paths}>{paths.slice(0, shown).map((path) => <li key={path}>{path}</li>)}</ul>
      {paths.length > shown && <p>And {count(paths.length - shown)} more.</p>}
    </details>
  );
}

/** Choose a folder, then see what an agent would read from it before anything is sent. */
export function FolderChoice({ folder, chosen, busy }: { folder: ChosenFolder | undefined; chosen: (folder: ChosenFolder | undefined) => void; busy: boolean }) {
  const [reading, setReading] = useState("");
  const [error, setError] = useState("");

  async function read(files: File[]) {
    setError("");
    chosen(undefined);
    setReading("Reading the folder…");
    try {
      chosen(await chooseFolder(files, (done, total) => setReading(`Reading file ${count(done + 1)} of ${count(total)}…`)));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setReading("");
    }
  }

  return (
    <>
      <label>Folder
        <input type="file" disabled={busy || !!reading} ref={(input) => { input?.setAttribute("webkitdirectory", ""); }} onChange={({ target }) => {
          const files = [...target.files ?? []];
          if (files.length) void read(files);
        }} />
      </label>
      <p>Your browser may call this an upload. The files only go to SystemArch on this computer.</p>
      {reading && <p role="status">{reading}</p>}
      {error && <p role="alert">{error}</p>}
      {folder && (
        <section className={styles.review} aria-label="What will be read">
          <p role="status"><strong>{folder.name}</strong>: {count(folder.files.size)} files will be read ({size(folder.bytes)}).</p>
          {!!folder.leftOut.length && <p>Left out: {(Object.keys(reasons) as LeftOut[]).flatMap((reason) => {
            const total = folder.leftOut.filter((entry) => entry.reason === reason).length;
            return total ? [`${count(total)} ${reasons[reason]}`] : [];
          }).join(", ")}.</p>}
          {!!folder.files.size && <Paths title="Files that will be read" paths={[...folder.files.keys()]} />}
          {listed.map((reason) => {
            const paths = folder.leftOut.filter((entry) => entry.reason === reason).map((entry) => entry.path);
            return paths.length ? <Paths key={reason} title={`Left out: ${reasons[reason]}`} paths={paths} /> : null;
          })}
          {!folder.hasIgnoreFile && <p className={styles.warning}>This folder has no .gitignore. If it is part of a bigger repository, the rules above it are not applied.</p>}
          {!folder.files.size && <p role="alert">Nothing here can be read. Choose another folder.</p>}
        </section>
      )}
    </>
  );
}
