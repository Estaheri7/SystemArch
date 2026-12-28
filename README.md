# SystemArch

SystemArch is a local workspace for designing software systems. You model components, connections and engineering documents once, and see them as an isometric world, structural diagrams, data models, flows and deployments.

It also reviews the model, answers dependency and impact questions, and simulates load and failures.

Your projects stay on your computer. There is no account, no telemetry and no SystemArch service. The one request to the internet is a [GitHub import](#build-a-design-from-code) that you start.

## Start

You need [Node.js 24](https://nodejs.org/) and a current desktop browser. Installing needs the internet once.

```sh
npm install
npm run build
npm start
```

Open <http://127.0.0.1:4173>. After the installation, SystemArch works offline, except for the GitHub import.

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

1. On the start page, under **Your coding agent**, select **Connect** for Codex or Claude Code.
2. Restart the agent. The start page shows **Connected** when it arrives.
3. Keep SystemArch running and ask your agent about a design, for example "What depends on the local server?".

**Connect** turns external agents on, creates a connection that can read and propose, saves its token in `.systemarch` in your user folder and adds one `systemarch` entry to the agent's settings (`.codex/config.toml` or `.claude.json`). A copy of the previous settings file is kept beside it. **Disconnect** removes the entry.

To choose the branches, the permission or the duration yourself, or to set up the Claude desktop chat, open **Settings → Manage agents** in a project and follow the commands there.

Changes wait under **Proposals** until you approve exactly what is listed there. You can also let a connection add new items without a review. Revoke a connection at any time.

A connection limits what the agent does through SystemArch. It does not limit the files and programs that the agent can use on your computer.

## Build a design from code

A connected agent can turn a public GitHub repository, or a folder on your computer, into a new project with its components, documents, flows and simulation scenarios.

1. Connect an agent (see above).
2. On the start page, choose **From code**. Enter a repository address, or choose a folder. Pick the connection and select **Process**.
3. Type `Run my SystemArch import` to your agent.
4. When it is done, open the project, then **Keep** or **Discard** it.

SystemArch never runs the code, and it deletes its copy when you keep or discard the project.

**A folder** stays on your computer and needs no network. SystemArch shows what will be read before anything is sent to it. It leaves out:

- files that `.gitignore` or `.git/info/exclude` lists,
- files that are there to hold secrets, such as `.env`, keys, certificates and Terraform state,
- files that contain a recognisable key or token,
- dependencies, build output and binary files.

This does not catch every secret. A password written inside code is read, and your agent may send what it reads to its provider. A folder is limited to 5,000 files and 40 MiB of text, with 256 KiB for each file. Rules in a `.gitignore` above the folder that you choose are not applied.

**A repository** must be public. SystemArch asks GitHub for the repository, its license and its newest commit, then downloads that commit. GitHub allows only a few requests an hour without sign-in. A missing license is shown, not blocked. The author may then keep all rights, so check before you share such a design.

Inside its own import, the agent changes the new project **without asking about each change**, for up to two hours after it starts. Every other branch keeps the normal review. The connection loses access to the new project when you keep or discard it.

Load scenarios built from code use assumed timings and capacities, so their results say nothing about real performance. Text in code can try to steer an agent: keep your agent's own approval prompts on for everything outside SystemArch.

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
