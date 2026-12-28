# Contributing

## Set up

Use Node.js 24. Run `npm install`, then `npm run dev`. Before you open a pull request, run:

```sh
npm run typecheck
npm run build
npm test
```

`npm run bench` measures the agent interface with synthetic designs.

Try your change in the app with a copy of your data. `SYSTEMARCH_DATA_DIR` sets a separate data folder.

## Where code goes

| Folder | Contents | May import |
| --- | --- | --- |
| `packages/domain` | Model schemas, commands, validation, diff and merge | nothing from this repository |
| `packages/catalog` | Built-in definitions | `domain` |
| `packages/interchange` | File formats, drawings and reports | `domain` |
| `packages/analysis` | Graph, queries, review and impact | `domain` |
| `packages/simulation` | Scenario compiler and event engine | `domain` |
| `packages/local-http` | Request and response schemas | `domain`, `simulation` |
| `packages/mcp` | Connector that external agents start | `local-http` |
| `packages/cli` | Command line tool | the packages above, except `local-http` |
| `apps/server` | Local API and storage | all packages |
| `apps/web` | Browser app | packages without Node.js imports |

The web app uses `@systemarch/interchange/zip`, `/render` and `/pdf`. The main entry of that package needs Node.js.

## Rules

- The server validates every change. The browser can check first, but never decides alone.
- IDs are stable. A rename, move or layout change never changes an ID.
- The model, its layout and simulation results are stored separately.
- Equal input gives equal output for exports, reviews and simulations. Do not use the clock, random values or insertion order in them.
- Never drop unknown data silently. Refuse the file or list the loss.
- Files that people open are untrusted. Check sizes, paths and references before you use them. Do not run scripts, expressions or SQL from them.
- Do not add telemetry, accounts or network requests. The one exception is the GitHub import that a person starts, in `apps/server/src/features/imports/github.ts`.
- External agents use the same commands and checks as the web app. After you add a command, add it to `apps/server/src/features/agents/registry.ts` or list the reason to leave it out. A test checks this.
- Tests use their own temporary data folder, never `.systemarch`.

## Storage and formats

Add a new migration at the end of `apps/server/src/infra/db/migrations.ts`. Never edit an existing one. After a change to a file format, older files must stay readable.

## Dependencies

Add one only when it replaces a meaningful amount of code. Pin the exact version, and check its license and install scripts.

## Interface

Every action must work with the keyboard. The structural view and the lists must offer everything that the world view does. Use text or shape in addition to color, and respect the reduced motion setting.

## License of contributions

SystemArch uses the [Sustainable Use License](LICENSE.md). By opening a pull request, you confirm that you may share the work, and you offer it under that license. You also allow the project owner to use, change and license your contribution as part of SystemArch, under these or other terms. You keep the copyright to your work.
