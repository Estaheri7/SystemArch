# SystemArch

**Design a software system once. Walk through it in 3D, question it, and simulate what happens when it fails.**

SystemArch is a workspace for designing software systems that runs on your own computer. You model components, connections and engineering documents once, and see them as an isometric world, structural diagrams, data models, flows and deployments. There is no account, no telemetry and no SystemArch service.

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/images/world-light.webp">
  <img src=".github/images/world-dark.webp" alt="SystemArch showing its own architecture as a 3D world, with the component catalog on the left">
</picture>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-can-do">What you can do</a> ·
  <a href="#connect-a-coding-agent">Coding agents</a> ·
  <a href="#build-a-design-from-code">Build from code</a> ·
  <a href="#command-line">Command line</a> ·
  <a href="#contributing">Contributing</a> ·
  <a href="#license">License</a>
</p>

## Quick start

You need [Node.js 24](https://nodejs.org/), Git and a current desktop browser. Installing needs the internet once.

```sh
git clone https://github.com/Estaheri7/SystemArch.git
cd SystemArch
npm install
npm run build
npm start
```

Open <http://127.0.0.1:4173> and select **Open the sample**. It is SystemArch, designed in SystemArch, with something to explore in every tab.

After the installation, SystemArch works offline. The one request to the internet is a [GitHub import](#build-a-design-from-code) that you start.

## What you can do

| Area | What it does |
| --- | --- |
| **Draw** | Place components from a catalog of 96, or create your own. Connect them, group them and open a component to design what is inside it. |
| **Look** | Switch between the 3D world and a flat diagram of the same design, in a dark or light theme. |
| **Document** | Keep requirements, interfaces, events, data models, flows, deployments, decisions and verifications next to the parts they describe, linked in both directions. |
| **Analyze** | Find gaps, follow connections, and see what a change would touch before you make it. |
| **Simulate** | Send many requests through the design, add faults, and replay the run step by step. |
| **Keep history** | Save revisions, work on branches, compare two moments and merge, with a choice for every conflict. |
| **Reuse** | Collect components, looks and blueprints in your own library. |
| **Exchange** | Export pictures, a full report, SQL, OpenAPI, Mermaid and more, or a folder for Git. |

### One design, many views

The world, the diagram and the documents all show the same model. Rename a component in one place and it changes everywhere.

| Structural diagram | Data model |
| --- | --- |
| ![The same architecture as a flat diagram](.github/images/diagram.webp) | ![An entity relationship diagram of the project database](.github/images/data-model.webp) |
| **Requirements** | **Review** |
| ![A list of requirements with priority, status and coverage](.github/images/requirements.webp) | ![Review findings with the reason and what to do](.github/images/review.webp) |

### Find the gaps

**Analyze** checks the design with review rules: requirements that nothing verifies, sensitive data without declared encryption, connections between trust zones without authentication, and more. Every finding shows its evidence and what to do.

**Change impact** answers "What breaks if I delete this?" and shows the path to each affected item, so you can see why it is listed.

### See it fail before it does

![Replay of a run in which the project database is locked](.github/images/simulation.webp)

Describe the load, the timings and the faults, then run it. In the sample, the database locks for two seconds while 300 requests arrive. With 3 retries, 5 requests still fail. With 4, none do.

Equal input always gives equal results, so you can compare runs. A simulation is a simplified model of what you declared. It does not replace a load test of the real system.

## Connect a coding agent

An agent on the same computer, such as Claude Code or Codex, can read a design and propose changes. This is off by default. SystemArch itself never calls a model, but your agent may send what it reads to its own provider.

1. On the start page, under **Your coding agent**, select **Connect** for Codex or Claude Code.
2. Restart the agent. The start page shows **Connected** when it arrives.
3. Keep SystemArch running and ask your agent about a design, for example "What depends on the local server?".

**Connect** turns external agents on, creates a connection that can read and propose, saves its token in `.systemarch` in your user folder and adds one `systemarch` entry to the agent's settings (`.codex/config.toml` or `.claude.json`). A copy of the previous settings file is kept beside it. **Disconnect** removes the entry.

![A proposal from a coding agent, waiting for review](.github/images/proposal.webp)

Changes wait under **Proposals** until you approve exactly what is listed there. You can also let a connection add new items without a review. Revoke a connection at any time.

To choose the branches, the permission or the duration yourself, or to set up the Claude desktop chat, open **Settings → Manage agents** in a project and follow the commands there.

A connection limits what the agent does through SystemArch. It does not limit the files and programs that the agent can use on your computer.

## Build a design from code

A connected agent can turn a public GitHub repository, or a folder on your computer, into a new project with its components, documents, flows and simulation scenarios.

1. Connect an agent (see above).
2. On the start page, choose **From code**. Enter a repository address, or choose a folder. Pick the connection and select **Process**.
3. Type `Run my SystemArch import` to your agent.
4. When it is done, open the project, then **Keep** or **Discard** it.

SystemArch never runs the code, and it deletes its copy when you keep or discard the project.

![A design built from a public example repository, with a voter, two web apps, Redis, a worker and Postgres](.github/images/from-code.webp)

<details>
<summary><strong>What is read, what is left out, and what to watch for</strong></summary>

**A folder** stays on your computer and needs no network. SystemArch shows what will be read before anything is sent to it. It leaves out:

- files that `.gitignore` or `.git/info/exclude` lists,
- files that are there to hold secrets, such as `.env`, keys, certificates and Terraform state,
- files that contain a recognisable key or token,
- dependencies, build output and binary files.

This does not catch every secret. A password written inside code is read, and your agent may send what it reads to its provider. A folder is limited to 5,000 files and 40 MiB of text, with 256 KiB for each file. Rules in a `.gitignore` above the folder that you choose are not applied.

**A repository** must be public. SystemArch asks GitHub for the repository, its license and its newest commit, then downloads that commit. GitHub allows only a few requests an hour without sign-in. A missing license is shown, not blocked. The author may then keep all rights, so check before you share such a design.

Inside its own import, the agent changes the new project **without asking about each change**, for up to two hours after it starts. Every other branch keeps the normal review. The connection loses access to the new project when you keep or discard it.

Load scenarios built from code use assumed timings and capacities, so their results say nothing about real performance. Text in code can try to steer an agent: keep your agent's own approval prompts on for everything outside SystemArch.

</details>

## Import and export

| Format | Import | Export |
| --- | :-: | :-: |
| SystemArch project file, folder for Git, full backup | ✓ | ✓ |
| OpenAPI, AsyncAPI, DBML, CALM | ✓ | ✓ |
| SQL for PostgreSQL, SQLite and generic SQL | | ✓ |
| PNG, SVG, PDF, Mermaid | | ✓ |
| Full report as PDF, or as Markdown with images | | ✓ |

Imports from other formats keep what SystemArch can represent and list the rest. Read the report before you apply one. SQL is written for review: SystemArch never connects to a database and never deploys anything.

## Command line

The command line tool works with exported project files. It needs no server and never changes its input, so you can use it in scripts and automated checks.

```sh
npm run --silent cli -- review shop.systemarch --fail-on warning
npm run --silent cli -- list shop.systemarch
npm run --silent cli -- simulate shop.systemarch --scenario <id> --json
npm run --silent cli -- export shop.systemarch --format svg --id <view id> --output shop.svg
```

`list` shows the IDs that other commands need. `validate`, `query`, `diff` and `import-preview` are also available. Run `npm run --silent cli -- --help` for all options and exit codes.

## Your data

All projects are in one SQLite database in the data folder. Stop SystemArch before you copy that folder.

To keep one project safe, download a full backup in **Files** in the workspace, and restore it from the project list. Full backups and exports are not encrypted.

SystemArch never runs Git. For version control, export the project folder and commit it yourself.

The server listens on `127.0.0.1` only. Other programs that run on your computer can reach it, because it has no sign-in.

## Settings

<details>
<summary><strong>Ports, data folder and limits</strong></summary>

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

</details>

### Limits

- One person works on a project at a time. Two tabs can be open, and an outdated change is refused.
- One branch state can be up to 20 MiB. A project can have 100 branches, 5,000 revisions and 500 simulation runs.

## Contributing

Contributions are welcome: ideas, bug reports and pull requests. [CONTRIBUTING.md](CONTRIBUTING.md) explains the setup, where code goes and the rules.

To work on the code, use `npm run dev` and open <http://127.0.0.1:5173>.

| Folder | Contents |
| --- | --- |
| `apps/web` | Browser app |
| `apps/server` | Local API and storage |
| `packages` | Model, catalog, analysis, simulation, file formats, command line and agent connector |

## License

SystemArch is free to use under the [Sustainable Use License](LICENSE.md). In short (the license text is what counts):

- **You may** use and change it for yourself, for non-commercial work, and inside your own company.
- **You may** share it, with or without changes, free of charge and for non-commercial purposes.
- **You may not** sell it, or offer it to others as a paid product or hosted service.

The source is public, but this is not an open source license in the usual sense, because it limits commercial use. The designs you make are yours.
