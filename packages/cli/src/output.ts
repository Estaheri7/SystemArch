import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { UsageError } from "./options.js";

const codeOf = (error: unknown) => error instanceof Error && "code" in error ? String(error.code) : "unknown error";

/** Writes beside the target first, so the target is either complete or untouched. */
export async function writeOutput(path: string, bytes: Uint8Array, force: boolean) {
  const target = resolve(path), temporary = join(dirname(target), `.${basename(target)}.${randomUUID()}.partial`);
  const exists = () => new UsageError(`${path} already exists. Choose another file, or use --force to replace it.`);
  const existing = await lstat(target).catch(() => undefined);
  if (existing && !force) throw exists();
  if (existing && !existing.isFile()) throw new UsageError(`${path} is not a regular file, so it cannot be replaced.`);
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    if (force) await rename(temporary, target);
    // Unlike a rename, a link fails when another program created the file in the meantime.
    else await link(temporary, target).catch((error: unknown) => {
      if (codeOf(error) === "EEXIST") throw error;
      return copyFile(temporary, target, constants.COPYFILE_EXCL);
    });
  } catch (error) {
    if (codeOf(error) === "EEXIST") throw exists();
    throw new UsageError(`${path} cannot be written (${codeOf(error)}).`);
  } finally {
    await rm(temporary, { force: true });
  }
}
