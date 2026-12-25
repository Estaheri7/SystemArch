import { constants } from "node:fs";
import { chmod, lstat, open, rename, rm, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, join } from "node:path";
import { agentTokenPattern } from "@systemarch/local-http/agent";

/** Explains a setup problem to the person at the terminal. The text never contains the token. */
export class SetupError extends Error {}
export interface Grant { port: number; token: string }

const maxBytes = 4_096, posix = process.platform !== "win32";
const missing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

/** Only the literal loopback address. A name could be made to point somewhere else. */
export function readPort(url: unknown): number {
  const match = typeof url === "string" ? /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(url) : null, port = Number(match?.[1]);
  if (!match || port > 65_535) throw new SetupError("The address has to look like http://127.0.0.1:4173, without a path.");
  return port;
}

function parseGrant(text: string): Grant {
  let value: unknown;
  try { value = JSON.parse(text); } catch { value = undefined; }
  if (value === null || typeof value !== "object" || !("url" in value) || !("token" in value) || Object.keys(value).length !== 2) throw new SetupError("The connection file has to be JSON with url and token. Create it with --save-grant.");
  if (typeof value.token !== "string" || !agentTokenPattern.test(value.token)) throw new SetupError("The connection file has no valid token. Create a connection in SystemArch and save it with --save-grant.");
  return { port: readPort(value.url), token: value.token };
}

/** Reads one private file. On Linux and macOS other users must not be able to read or replace it. */
export async function readGrant(path: string): Promise<Grant> {
  if (!isAbsolute(path)) throw new SetupError("Use an absolute path for the connection file.");
  try {
    if ((await lstat(path)).isSymbolicLink()) throw new SetupError("The connection file must not be a symbolic link.");
    if (posix && ((await stat(dirname(path))).mode & 0o022) !== 0) throw new SetupError("Other users can change the folder of the connection file. Run chmod 700 on the folder.");
    const file = await open(path, constants.O_RDONLY | (posix ? constants.O_NOFOLLOW : 0));
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > maxBytes) throw new SetupError("The connection file is not a small regular file.");
      if (posix && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.())) throw new SetupError("Other users can read the connection file. Run chmod 600 on it.");
      return parseGrant(await file.readFile("utf8"));
    } finally { await file.close(); }
  } catch (error) {
    if (error instanceof SetupError) throw error;
    throw new SetupError(missing(error) ? "The connection file does not exist. Create it with --save-grant." : "The connection file cannot be read.");
  }
}

/** Writes the file for its owner only. It never replaces a file of another kind and never writes into a Git repository. */
export async function saveGrant(path: string, url: string, token: string): Promise<void> {
  if (!isAbsolute(path)) throw new SetupError("Use an absolute path for the connection file.");
  if (!agentTokenPattern.test(token)) throw new SetupError("This is not a SystemArch token. It starts with sag_.");
  const port = readPort(url), folder = dirname(path);
  for (let current = folder; ; current = dirname(current)) {
    if (await stat(join(current, ".git")).then(() => true, () => false)) throw new SetupError("This folder belongs to a Git repository. Choose a private folder outside of it, so that the token is never committed.");
    if (current === dirname(current)) break;
  }
  const existing = await lstat(path).catch((error: unknown) => { if (missing(error)) return undefined; throw new SetupError("The connection file cannot be replaced."); });
  if (existing) {
    const file = existing.isFile() && existing.size <= maxBytes ? await open(path, "r") : undefined;
    try { if (!file) throw new SetupError(""); parseGrant(await file.readFile("utf8")); }
    catch { throw new SetupError("This file exists and is not a SystemArch connection file. Choose another name."); }
    finally { await file?.close(); }
  }
  const temporary = join(folder, `.systemarch-${randomUUID()}.tmp`);
  try {
    const file = await open(temporary, "wx", 0o600);
    try { await file.writeFile(`${JSON.stringify({ url: `http://127.0.0.1:${port}`, token }, null, 2)}\n`); } finally { await file.close(); }
    if (posix) await chmod(temporary, 0o600);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw new SetupError(missing(error) ? "The folder does not exist. Create it first." : "The connection file could not be written.");
  }
}
