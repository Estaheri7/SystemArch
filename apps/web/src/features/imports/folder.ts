import { selectSource } from "@systemarch/interchange/source";
import type { LeftOut } from "@systemarch/interchange/source";
import { writeZip } from "@systemarch/interchange/zip";

export interface ChosenFolder {
  name: string;
  commit: string | null;
  files: Map<string, Uint8Array>;
  bytes: number;
  leftOut: { path: string; reason: LeftOut }[];
  /** False for a folder without .gitignore, such as a part of a repository: rules above it are not seen. */
  hasIgnoreFile: boolean;
}

/** The commit that the folder's Git data points to. It is only read from the files; Git is never run. */
async function commitOf(files: ReadonlyMap<string, File>) {
  const text = async (path: string) => (await files.get(path)?.text().catch(() => ""))?.trim() ?? "";
  const hash = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
  const head = await text(".git/HEAD");
  if (hash.test(head)) return head;
  const ref = /^ref: (refs\/\S+)$/.exec(head)?.[1];
  if (!ref) return null;
  const loose = await text(`.git/${ref}`);
  if (hash.test(loose)) return loose;
  const packed = (await text(".git/packed-refs")).split("\n").map((line) => line.trim().split(" ")).find(([, name]) => name === ref)?.[0];
  return packed && hash.test(packed) ? packed : null;
}

/** Reads a folder that the person chose, and keeps only what an agent may read. Nothing is sent yet. */
export async function chooseFolder(chosen: Iterable<File>, progress?: (done: number, total: number) => void): Promise<ChosenFolder> {
  let name = "";
  const files = new Map<string, File>();
  for (const file of chosen) {
    const [root, ...rest] = file.webkitRelativePath.split("/");
    name ||= root ?? "";
    if (rest.length) files.set(rest.join("/"), file);
  }
  const selection = await selectSource([...files].map(([path, file]) => ({ path, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) })), progress);
  let bytes = 0;
  for (const content of selection.files.values()) bytes += content.length;
  return { name, commit: await commitOf(files), ...selection, bytes, hasIgnoreFile: files.has(".gitignore") };
}

/** The chosen files inside the folder's name, which is how the server learns it. */
export const folderZip = ({ name, files }: ChosenFolder) => writeZip(new Map([...files].map(([path, content]) => [`${name}/${path}`, content])));
