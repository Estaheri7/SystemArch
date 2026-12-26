# SystemArch

SystemArch is a local workspace for designing software systems. You model components, connections and engineering documents once, and see them as an isometric world, structural diagrams, data models, flows and deployments.

It also reviews the model, answers dependency and impact questions, and simulates load and failures.

Everything stays on your computer. There is no account, no telemetry and no network service.

## Start

You need [Node.js 24](https://nodejs.org/) and a current desktop browser. Installing needs the internet once.

```sh
npm install
npm run build
npm start
```

Open <http://127.0.0.1:4173>. After the installation, SystemArch works offline.

To work on the code, use `npm run dev` and open <http://127.0.0.1:5173>.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SYSTEMARCH_PORT` | `4173` | Port for `npm start` |
| `SYSTEMARCH_WEB_PORT`, `SYSTEMARCH_API_PORT` | `5173`, `4174` | Ports for `npm run dev` |
| `SYSTEMARCH_DATA_DIR` | `.systemarch/data` | Data folder, relative to the repository |

To set stricter limits, create `limits.json` in the data folder and restart. Leave out any value you do not want to change. The values below are the defaults and also the highest ones allowed. A branch that is already over a new limit can still be opened and made smaller.

```json
{
  "components": 2000,
  "relationships": 10000,
  "nestedScopes": 12,
  "artifacts": 5000,
  "views": 100,
  "stateMiB": 20,
  "undoSteps": 100,
  "undoMiB": 100,
  "commandReceipts": 1000,
  "commandReceiptDays": 7
}
```

The server listens on `127.0.0.1` only. Other programs that run on your computer can reach it, because it has no sign-in.

## Connect a coding agent

An agent on the same computer, such as Claude Code or Codex, can read a design and propose changes. This is off by default. SystemArch itself never calls a model, but your agent may send what it reads to its own provider.

1. In a project, open **Settings → Manage agents** and turn external agents on.
2. Create a connection. It can only read, unless you choose more. SystemArch shows its token once.
3. Follow the commands on that page. They save the token in a private file and add SystemArch to your agent: Claude Code, the Claude desktop app, or Codex in the terminal, your editor and the ChatGPT desktop app.
4. Keep SystemArch running and ask your agent about the design, for example "What depends on the local server?".

Changes wait under **Proposals** until you approve exactly what is listed there. You can also let a connection add new items without a review. Revoke a connection at any time.

A connection limits what the agent does through SystemArch. It does not limit the files and programs that the agent can use on your computer.

## Your data

All projects are in one SQLite database in the data folder. Stop SystemArch before you copy that folder.

To keep one project safe, download a full backup in **Files** in the workspace, and restore it from the project list. Full backups and exports are not encrypted.

SystemArch never runs Git. For version control, export the project folder and commit it yourself.

## Limits

- One person works on a project at a time. Two tabs can be open, and an outdated change is refused.
- One branch state can be up to 20 MiB. A project can have 100 branches, 5,000 revisions and 500 simulation runs.
- A simulation is a simplified model of declared behavior. It does not replace a load test of the real system.
- Imports from other formats keep what SystemArch can represent and list the rest. Read the report before you apply one.
- SQL is written for review. SystemArch never connects to a database and never deploys anything.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
