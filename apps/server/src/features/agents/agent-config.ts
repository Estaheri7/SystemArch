import { chmod, copyFile, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { SetupAgent } from "@systemarch/local-http/agent";
import { ProjectProblem } from "../../infra/db/project-problem.js";

/** The agents' own settings files. SystemArch changes only its own "systemarch" entry, when the person asks for it. */

interface Format {
  /** The connection file that the current entry names, if there is an entry. */
  grantFile(text: string): string | undefined;
  add(text: string, args: string[]): string;
  remove(text: string): string;
}

const byHand = () => new ProjectProblem(409, "config_needs_hand", "SystemArch cannot change this settings file safely. Use Settings, External agents, in a project to add it by hand.");

// Codex keeps TOML. Only the lines of SystemArch's own tables are touched, so comments and other settings stay as they are.
const ownHeader = /^\s*\[\s*mcp_servers\s*\.\s*(?:systemarch|"systemarch"|'systemarch')\s*(\.[^\]]*)?\]\s*(?:#.*)?$/;
const anyHeader = /^\s*\[\[?[^[\]]+\]\]?\s*(?:#.*)?$/;
const filler = (line: string) => /^\s*(?:#.*)?$/.test(line);

/** The first and last line of SystemArch's table, or of one of its sub-tables. */
function section(lines: string[], subTables: boolean) {
  const start = lines.findIndex((line) => { const found = ownHeader.exec(line); return !!found && (subTables || !found[1]); });
  if (start < 0) return undefined;
  let end = start + 1;
  while (end < lines.length && !anyHeader.test(lines[end]!)) end += 1;
  // Blank lines and comments in front of the next table belong to it.
  while (end - 1 > start && filler(lines[end - 1]!)) end -= 1;
  return { start, end };
}

const codex: Format = {
  grantFile(text) {
    const lines = text.split(/\r?\n/), found = section(lines, false);
    if (!found) return undefined;
    const value = /"--grant-file"\s*,\s*("(?:[^"\\]|\\.)*"|'[^']*')/.exec(lines.slice(found.start, found.end).join("\n"))?.[1];
    if (!value) return undefined;
    try { return value.startsWith("'") ? value.slice(1, -1) : JSON.parse(value) as string; } catch { return undefined; }
  },
  add(text, args) {
    const eol = text.includes("\r\n") ? "\r\n" : "\n", lines = text.split(/\r?\n/);
    // A JSON string is also a valid basic string in TOML.
    const block = ["[mcp_servers.systemarch]", 'command = "node"', "args = [", ...args.map((arg) => `  ${JSON.stringify(arg)},`), "]"];
    const found = section(lines, false);
    if (found) return [...lines.slice(0, found.start), ...block, ...lines.slice(found.end)].join(eol);
    // Another way of writing the same entry would make a second definition, which Codex refuses to load.
    if (/^\s*(?:mcp_servers\s*=|(?:mcp_servers\s*\.\s*)?["']?systemarch["']?\s*[.=])/m.test(text)) throw byHand();
    const kept = text.replace(/\s+$/, "");
    return `${kept}${kept ? eol + eol : ""}${block.join(eol)}${eol}`;
  },
  remove(text) {
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    let lines = text.split(/\r?\n/);
    for (let found = section(lines, true); found; found = section(lines, true)) {
      const after = lines.slice(found.end);
      while (after.length > 1 && after[0]!.trim() === "") after.shift();
      lines = [...lines.slice(0, found.start), ...after];
    }
    return lines.join(eol);
  },
};

// Claude Code keeps one JSON object, and its servers for every folder under "mcpServers".
type Json = Record<string, unknown>;
const object = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
function parse(text: string): Json {
  let value: unknown;
  try { value = text.trim() ? JSON.parse(text) : {}; } catch { throw byHand(); }
  if (!object(value) || (value.mcpServers !== undefined && !object(value.mcpServers))) throw byHand();
  return value;
}
const write = (value: Json) => `${JSON.stringify(value, null, 2)}\n`;

const claude: Format = {
  grantFile(text) {
    let entry: unknown;
    try { entry = (parse(text).mcpServers as Json | undefined)?.systemarch; } catch { return undefined; }
    const args: unknown[] = object(entry) && Array.isArray(entry.args) ? entry.args : [], at = args.indexOf("--grant-file");
    const file = at < 0 ? undefined : args[at + 1];
    return typeof file === "string" ? file : undefined;
  },
  add(text, args) {
    const value = parse(text);
    return write({ ...value, mcpServers: { ...value.mcpServers as Json | undefined, systemarch: { type: "stdio", command: "node", args } } });
  },
  remove(text) {
    const value = parse(text), servers = { ...value.mcpServers as Json | undefined };
    delete servers.systemarch;
    return write({ ...value, mcpServers: servers });
  },
};

const exists = (path: string) => stat(path).then(() => true, () => false);
async function readText(path: string): Promise<string> {
  try { return await readFile(path, "utf8"); } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    throw byHand();
  }
}

/** Writes a whole file or nothing. */
async function replaceFile(path: string, text: string, mode: number) {
  const temporary = join(dirname(path), `.systemarch-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, text, { flag: "wx", mode });
    if (process.platform !== "win32") await chmod(temporary, mode);
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

export function agentConfigs(home?: string) {
  const root = home ?? homedir(), own = join(root, ".systemarch");
  // The agents allow moving their settings. A given home, as the tests use, wins over that.
  const codexHome = (home === undefined ? process.env.CODEX_HOME : undefined) ?? join(root, ".codex");
  const claudeHome = home === undefined ? process.env.CLAUDE_CONFIG_DIR : undefined;
  const agents: Record<SetupAgent, { file: string; folders: string[]; format: Format }> = {
    codex: { file: join(codexHome, "config.toml"), folders: [codexHome], format: codex },
    claude: { file: join(claudeHome ?? root, ".claude.json"), folders: [claudeHome ?? join(root, ".claude")], format: claude },
  };

  /** Keeps the file as it was beside the new one. */
  async function change(agent: SetupAgent, edit: (text: string) => string) {
    const { file } = agents[agent], target = await realpath(file).catch(() => file), before = await readText(target), after = edit(before);
    return async () => {
      if (await readText(target) !== before) throw new ProjectProblem(409, "config_changed", "The settings file changed while SystemArch was editing it. Try again.");
      await mkdir(dirname(target), { recursive: true });
      const mode = await stat(target).then((info) => info.mode & 0o777, () => 0o600);
      if (before) await copyFile(target, `${target}.before-systemarch`);
      await replaceFile(target, after, mode);
    };
  }

  return {
    file: (agent: SetupAgent) => agents[agent].file,
    tokenFile: (agent: SetupAgent) => join(own, `${agent}.json`),
    async found(agent: SetupAgent) {
      const { file, folders } = agents[agent];
      return (await Promise.all([file, ...folders].map(exists))).some(Boolean);
    },
    /** The token that the agent is set up with now, if any. */
    async token(agent: SetupAgent): Promise<string | undefined> {
      const { file, format } = agents[agent];
      try {
        const named = format.grantFile(await readText(file));
        if (!named || (await stat(named)).size > 4_096) return undefined;
        const value: unknown = JSON.parse(await readFile(named, "utf8"));
        return object(value) && typeof value.token === "string" ? value.token : undefined;
      } catch { return undefined; }
    },
    /** Works out the new settings first, so that a file that cannot be changed stops everything before a token exists. */
    async prepare(agent: SetupAgent, adapterPath: string) {
      const tokenFile = this.tokenFile(agent), apply = await change(agent, (text) => agents[agent].format.add(text, [adapterPath, "--grant-file", tokenFile]));
      return async (url: string, token: string) => {
        await mkdir(own, { recursive: true, mode: 0o700 });
        await replaceFile(tokenFile, write({ url, token }), 0o600);
        await apply();
      };
    },
    async remove(agent: SetupAgent) {
      const { file, format } = agents[agent];
      if (format.grantFile(await readText(file)) !== undefined) await (await change(agent, (text) => format.remove(text)))();
      await rm(this.tokenFile(agent), { force: true });
    },
  };
}
