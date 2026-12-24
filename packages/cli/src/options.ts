import { parseArgs } from "node:util";
import type { ParseArgsConfig } from "node:util";

/** Wrong arguments or an unusable input file. Exit code 2. */
export class UsageError extends Error {}

type Flags = NonNullable<ParseArgsConfig["options"]>;
const text = { type: "string" } as const, flag = { type: "boolean" } as const;
interface Command { inputs: string[]; summary: string; flags: Flags; required?: string[]; help: string[] }

export const drawingFormats = ["svg", "pdf", "mermaid", "mermaid-sequence", "report", "project", "folder"] as const;

export const commands = {
  validate: { inputs: ["project"], summary: "Check a project file, folder or full backup", flags: {}, help: [] },
  list: { inputs: ["project"], summary: "List items with their IDs", flags: {}, help: [] },
  review: {
    inputs: ["project"], summary: "Run the review rules", flags: { "fail-on": text },
    help: ["--fail-on <level>       error (default), warning, info or never"],
  },
  query: {
    inputs: ["project"], summary: "Follow connections from one item", required: ["from"],
    flags: { from: text, direction: text, family: text, kind: text, depth: text, "max-items": text, scope: text },
    help: [
      "--from <id>             where to start", "--direction <way>       outbound (default), inbound or both",
      "--family <a,b>          connections (default), containment, ports, contracts, trace, engineering, deployment",
      "--kind <a,b>            only these relationship kinds", "--depth <1-20>          default 5", "--max-items <1-10000>   default 1000", "--scope <id>            stay inside one scope",
    ],
  },
  diff: {
    inputs: ["before", "after"], summary: "Compare two project files", flags: { "fail-on-change": flag },
    help: ["--fail-on-change        exit with 1 when the files differ"],
  },
  simulate: {
    inputs: ["project"], summary: "Run a scenario and its checks", required: ["scenario"], flags: { scenario: text, trace: flag },
    help: ["--scenario <id>         a load or behavior scenario", "--trace                 add every event to the JSON output"],
  },
  export: {
    inputs: ["project"], summary: "Write another format", required: ["format", "output"],
    flags: { format: text, id: text, output: text, force: flag, theme: text, environment: text },
    help: [
      "--format <name>         openapi, asyncapi, dbml, sql-postgres, sql-sqlite, sql-generic, calm,", `                        ${drawingFormats.join(", ")}`,
      "--id <id>               the item to export; see docs/cli.md", "--output <file>         the file to create", "--force                 replace an existing file",
      "--theme <name>          light (default) or dark", "--environment <id>      for a deployment drawing",
    ],
  },
  "import-preview": {
    inputs: ["project", "file"], summary: "Show what an import would add, without changing anything", required: ["format", "owner"], flags: { format: text, owner: text, bind: text, nodes: text },
    help: [
      "--format <name>         openapi, asyncapi, dbml or calm", "--owner <id>            the scope or component that would own it",
      "--bind <id>             a port or relationship that would use the contract", "--nodes <file>          CALM only: JSON choices by node ID",
    ],
  },
} satisfies Record<string, Command>;
export type CommandName = keyof typeof commands;

export interface Invocation { command: CommandName; inputs: string[]; values: Record<string, string>; flags: string[]; json: boolean; timeout: number; branch: string }

const common: Flags = { json: flag, help: { type: "boolean", short: "h" }, timeout: text, branch: text };
const isCommand = (name: string): name is CommandName => Object.hasOwn(commands, name);

export function helpText(name?: string) {
  if (name !== undefined && isCommand(name)) {
    const { inputs, summary, help }: Command = commands[name];
    return [`systemarch ${name} ${inputs.map((input) => `<${input}>`).join(" ")} [options]`, "", summary, "", "Options", ...help.map((line) => `  ${line}`), ...commonHelp].join("\n");
  }
  return [
    "systemarch <command> [options]", "", "Commands", ...Object.entries(commands).map(([command, { summary }]) => `  ${command.padEnd(16)} ${summary}`), "",
    "Options", ...commonHelp, "", "Exit codes: 0 success, 1 findings or failed checks, 2 invalid arguments or input, 3 the command could not finish.",
  ].join("\n");
}
const commonHelp = [
  "  --json                  machine-readable output", "  --branch <name>         the branch to read from a full backup (default main)",
  "  --timeout <1-600>       seconds before the command stops (default 60)", "  -h, --help              show help",
];

export function wholeNumber(name: string, value: string | undefined, fallback: number, max: number) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || number < 1 || number > max) throw new UsageError(`--${name} must be a whole number from 1 to ${max}.`);
  return number;
}

/** Returns help text when it was asked for. */
export function parseInvocation(args: string[]): Invocation | string {
  const name = args[0];
  if (name === undefined || name === "-h" || name === "--help" || name === "help") return helpText(args[1]);
  if (!isCommand(name)) throw new UsageError(`Unknown command “${name}”. Run “systemarch --help”.`);
  const { inputs, flags: own, required = [] }: Command = commands[name];
  let parsed;
  try {
    parsed = parseArgs({ args: args.slice(1), options: { ...own, ...common }, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : "The arguments are not valid.");
  }
  if (parsed.values.help) return helpText(name);
  if (parsed.positionals.length !== inputs.length) throw new UsageError(`“${name}” needs ${inputs.map((input) => `<${input}>`).join(" ")}.`);
  const entries = Object.entries(parsed.values), values = Object.fromEntries(entries.filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  for (const option of required) if (!values[option]) throw new UsageError(`“${name}” needs --${option}.`);
  return {
    command: name, inputs: parsed.positionals, values, flags: entries.filter(([, value]) => value === true).map(([key]) => key),
    json: parsed.values.json === true, timeout: wholeNumber("timeout", values.timeout, 60, 600), branch: values.branch ?? "main",
  };
}
