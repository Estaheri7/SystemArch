# Command line

The command line tool reads exported project files. It needs no server and no database, makes no network requests, and never changes its input.

Build once, then run it with Node.js 24:

```sh
npm run build
node packages/cli/dist/main.js --help
```

`npm run --silent cli -- <command>` does the same from the repository root.

A project can be a `.systemarch` file, an unpacked project folder, or a full backup. For a backup, `--branch` chooses the branch. The default is `main`.

## Commands

| Command | Purpose |
| --- | --- |
| `validate <project>` | Check the manifest, checksums, schema and references. For a full backup, check every saved state. |
| `list <project>` | List scopes, views, components, documents and scenarios with their IDs. |
| `review <project>` | Run the review rules. `--fail-on` sets the lowest severity that fails: `error` (default), `warning`, `info` or `never`. |
| `query <project> --from <id>` | Follow connections. See `query --help` for direction, depth and filters. |
| `diff <before> <after>` | List every added, removed and changed value. `--fail-on-change` fails when there are any. |
| `simulate <project> --scenario <id>` | Run a load or behavior scenario and evaluate the checks. |
| `export <project> --format <name> --output <file>` | Write another format. |
| `import-preview <project> <file> --format <name> --owner <id>` | Show what an import would add and what it would lose. |

```sh
node packages/cli/dist/main.js review shop.systemarch --fail-on warning
node packages/cli/dist/main.js simulate shop.systemarch --scenario <id> --json
node packages/cli/dist/main.js export shop.systemarch --format svg --id <view id> --output shop.svg
```

`simulate` prints the same result hash as the app when the model and scenario are equal.

## Export formats

| Format | `--id` |
| --- | --- |
| `openapi` | an interface contract |
| `asyncapi` | an event contract |
| `dbml`, `sql-postgres`, `sql-sqlite`, `sql-generic` | a data model |
| `calm` | a scope |
| `svg` | a view, data model, flow, deployment or named diagram layout |
| `pdf` | the same as `svg`; without `--id`, the full report |
| `mermaid` | a scope, data model or flow |
| `mermaid-sequence` | a flow |
| `report`, `folder` | not used; both write a ZIP file |
| `project` | not used; writes a `.systemarch` file |

PNG needs a browser and is available in the app only. Visual packs are not part of a project file, so their components are drawn with a built-in shape.

An existing file is never replaced without `--force`. The output is written to a temporary file in the same folder first.

## Output

Results go to standard output. Notes and errors go to standard error.

With `--json`, standard output holds one object:

```json
{ "outputVersion": 1, "command": "review", "exitCode": 1, "data": {} }
```

| Command | Fields in `data` |
| --- | --- |
| `validate` | `valid`, `source`, `project`, `counts`, and `backup` for a full backup |
| `list` | `items` with `kind`, `id`, `name` |
| `review` | `findings`, `rulesRun`, `truncated`, `failing` |
| `query` | `start`, `label`, `hits`, `truncated`, `deeper` |
| `diff` | `changes` with `area`, `pointer`, `path`, `label`, `change`, `before`, `after` |
| `simulate` | load: `scenario`, `resultHash`, `result`, `checks`, `diagnostics`, and `trace` with `--trace`; behavior: `scenario`, `status`, `outcome`, `events`, `gaps` |
| `export` | `output`, `bytes`, `sha256`, `diagnostics` |
| `import-preview` | `title`, `format`, `mapping`, `diagnostics` |

An error with `--json` is written to standard error as `{ "error": { "code", "message" } }`. `outputVersion` changes when a field is removed or changes its meaning.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | Findings at the chosen level, a failed check, a simulation that did not complete, or changes with `--fail-on-change` |
| 2 | Invalid arguments, an unusable input file, or an output file that cannot be written |
| 3 | The command could not finish, including the time limit |

A check that cannot be evaluated is listed as `unknown` and does not fail the command.

Each command stops after 60 seconds. `--timeout` accepts 1 to 600 seconds.
