/**
 * Which files of a source tree an import reads. A GitHub download and a folder that a person chooses share these rules.
 * The browser applies them before it sends a folder, and the server applies them again.
 */
import ignore from "ignore";

export const sourceLimits = { entryBytes: 256 * 1024, files: 5_000, folderBytes: 40 * 1024 * 1024 } as const;

export const leftOutReasons = ["secret", "ignored", "limit", "large", "unreadable", "binary", "generated"] as const;
export type LeftOut = typeof leftOutReasons[number];

/** Third-party and generated code says little about the design. */
const generatedFolders = new Set([".git", "node_modules", "vendor", "dist", "build", "out", "coverage", "target", "__pycache__", ".next", ".venv", "venv"]);
const lockFiles = new Set(["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "cargo.lock", "poetry.lock", "composer.lock", "gemfile.lock", "go.sum"]);
const binary = /\.(png|jpe?g|gif|webp|ico|bmp|tiff?|psd|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|exe|dll|so|dylib|a|o|lib|bin|wasm|pyc|woff2?|ttf|eot|otf|mp[34]|mov|avi|webm|wav|flac|ogg|sqlite|db|parquet|onnx|pt|h5|npy|min\.js|min\.css|map)$/i;

/** What the path alone says about any source tree. The path is relative to its root. */
export function excludedByPath(path: string): "generated" | "binary" | undefined {
  const parts = path.split("/"), name = parts.pop()!.toLowerCase();
  if (parts.some((part) => generatedFolders.has(part.toLowerCase())) || lockFiles.has(name)) return "generated";
  return binary.test(name) ? "binary" : undefined;
}

// Private code only. These files are there to hold secrets, so they are left out whatever Git says about them.
const secretFolders = new Set([".ssh", ".aws", ".gnupg", ".azure", ".kube", ".terraform"]);
const exampleEnv = /\.(example|sample|template|dist)$/;
const secretNames = [
  /^\.env($|\.)|\.env$/,
  /\.(pem|key|p12|pfx|jks|keystore|ppk|gpg|kdbx)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)/,
  /\.tfstate($|\.)|\.tfvars(\.json)?$/,
  /^(\.npmrc|\.pypirc|\.netrc|_netrc|\.git-credentials|\.htpasswd|\.pgpass)$/,
  /^(credentials|secrets?)(\.(json|ya?ml|toml|properties|ini|txt|xml))?$/,
  /^(client_secret|service[-_]?account|.*firebase-adminsdk).*\.json$/,
];
const secretText = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:\\[rn]|\s)+[A-Za-z0-9+/=]{40}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{36}/,
  /\bgithub_pat_[A-Za-z0-9_]{60}/,
  /\bglpat-[A-Za-z0-9_-]{20}/,
  /\bsk-(?:ant-|proj-|svcacct-)?(?=[A-Za-z_-]*[0-9])[A-Za-z0-9_-]{32}/,
  /\b[sr]k_live_[A-Za-z0-9]{20}/,
  /\bxox[abprs]-[0-9A-Za-z-]{20}/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\bnpm_[A-Za-z0-9]{36}/,
];

function secretPath(path: string) {
  const parts = path.toLowerCase().split("/"), name = parts.pop()!;
  if (parts.some((part) => secretFolders.has(part))) return true;
  if (exampleEnv.test(name) && name.includes(".env")) return false;
  return secretNames.some((pattern) => pattern.test(name));
}

interface Ignoring { folder: string; text: string }

/** Git's rules: a deeper file has the last word, and nothing comes back out of an ignored folder. */
function gitignored(files: Ignoring[]) {
  const sets = [...files].sort((a, b) => a.folder.length - b.folder.length).map(({ folder, text }) => ({ folder, rules: ignore({ allowRelativePaths: true }).add(text) }));
  const judge = (path: string) => {
    let ignored = false;
    for (const { folder, rules } of sets) {
      if (path.length <= folder.length || !path.startsWith(folder)) continue;
      const result = rules.test(path.slice(folder.length));
      if (result.ignored) ignored = true;
      else if (result.unignored) ignored = false;
    }
    return ignored;
  };
  return (path: string) => {
    const parts = path.split("/");
    return parts.some((_, index) => judge(parts.slice(0, index + 1).join("/") + (index < parts.length - 1 ? "/" : "")));
  };
}

/** A file of a chosen folder, with its path relative to that folder. */
export interface SourceFile { path: string; size: number; read: () => Promise<Uint8Array> }
export interface Selection { files: Map<string, Uint8Array>; leftOut: { path: string; reason: LeftOut }[] }

function textOf(bytes: Uint8Array) {
  if (bytes.includes(0)) return undefined;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return undefined; }
}

/** The files of a private folder that an agent may read. Git's own folder is not part of the project. */
export async function selectSource(candidates: Iterable<SourceFile>, progress?: (done: number, total: number) => void): Promise<Selection> {
  const all = [...candidates].sort((a, b) => a.path < b.path ? -1 : 1);
  const rules: Ignoring[] = [];
  // Git's own rules come first: a .gitignore file overrides them.
  for (const file of [...all.filter(({ path }) => path === ".git/info/exclude"), ...all.filter(({ path }) => /(^|\/)\.gitignore$/.test(path) && !excludedByPath(path))]) {
    if (file.size > sourceLimits.entryBytes) continue;
    const text = textOf(await file.read().catch(() => new Uint8Array()));
    if (text !== undefined) rules.push({ folder: file.path === ".git/info/exclude" ? "" : file.path.slice(0, -".gitignore".length), text });
  }
  const ignored = gitignored(rules), selection: Selection = { files: new Map(), leftOut: [] };
  let bytes = 0;
  for (const [index, file] of all.entries()) {
    const { path, size } = file;
    if (index % 50 === 0) progress?.(index, all.length);
    if (/(^|\/)\.git(\/|$)/i.test(path)) continue;
    const leave = (reason: LeftOut) => selection.leftOut.push({ path, reason });
    const byPath = excludedByPath(path);
    if (byPath === "generated") leave(byPath);
    else if (secretPath(path)) leave("secret");
    else if (ignored(path)) leave("ignored");
    else if (byPath) leave(byPath);
    else if (size > sourceLimits.entryBytes) leave("large");
    else if (selection.files.size >= sourceLimits.files || bytes + size > sourceLimits.folderBytes) leave("limit");
    else {
      let content: Uint8Array;
      try { content = await file.read(); }
      catch { leave("unreadable"); continue; }
      const text = textOf(content);
      if (text === undefined) leave("binary");
      else if (secretText.some((pattern) => pattern.test(text))) leave("secret");
      else { selection.files.set(path, content); bytes += content.length; }
    }
  }
  return selection;
}
