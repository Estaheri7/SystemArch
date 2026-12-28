import assert from "node:assert/strict";
import { test } from "node:test";
import { readZip } from "@systemarch/interchange";
import { chooseFolder, folderZip } from "../src/features/imports/folder.js";

/** A file as a folder window of a browser gives it. */
const file = (path: string, text: string) => Object.assign(new File([text], path.split("/").at(-1)!), { webkitRelativePath: path }) as File;

test("a chosen folder keeps its name, finds its commit and sends only what passes", async () => {
  const commit = "b".repeat(40);
  const folder = await chooseFolder([
    file("shop/.git/HEAD", "ref: refs/heads/main\n"),
    file("shop/.git/packed-refs", `# pack-refs\n${commit} refs/heads/main\n`),
    file("shop/.gitignore", "local.json\n"),
    file("shop/local.json", "{}"),
    file("shop/.env", "A=1"),
    file("shop/src/app.ts", "export {};"),
  ]);
  assert.deepEqual([folder.name, folder.commit, folder.hasIgnoreFile], ["shop", commit, true]);
  assert.deepEqual([...readZip(folderZip(folder)).keys()], ["shop/.gitignore", "shop/src/app.ts"]);
  assert.deepEqual(folder.leftOut.map(({ path }) => path), [".env", "local.json"]);

  const plain = await chooseFolder([file("part/a.ts", "x")]);
  assert.deepEqual([plain.commit, plain.hasIgnoreFile], [null, false]);
});
