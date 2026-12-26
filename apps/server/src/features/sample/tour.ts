/** Opens from the tips of the sample project. It is also a normal document in Engineering → Documentation. */
export const tour = `## Welcome

This project is **SystemArch, drawn with SystemArch**. It shows how the app that you are using is built, and it has something to look at in every tab.

Change whatever you like. To get everything back, open **History**, choose the newest revision that starts with **Complete sample** and press **Go back to this**.

| Tab | What you find here | Try this |
| --- | --- | --- |
| **Architecture** | Web app, server, database, files, shared code and coding agents | Turn the 3D world, then double-click **Local server** to look inside |
| **Engineering** | Requirements, contracts, tables, flows, deployment, decisions, checks | Open the flow **Save an edit** |
| **Analyze** | A few findings that were left in on purpose | Fix the finding about the keyboard requirement |
| **Simulate** | Eleven scenarios, finished runs and checks | Compare the runs with a different number of tries |
| **History** | Revisions, merges and four branches | Compare **main** with **idea/team-server** |
| **Library** | Reusable components, their looks and a blueprint | Look inside **Local-first server** |
| **Files** | Project files, backups, pictures and other formats | Export the API contract as OpenAPI |
| **External agents** (Settings → Manage agents) | Connections for Claude, Codex and other agents, and the changes they propose | Follow the document **Work with a coding agent** |

---

## Architecture

- **Turn:** drag in the 3D world. **Zoom:** use the wheel. **Move the view:** drag with the right button.
- The 3D view and the diagrams are views of the same design. A part that you rename in one view has the new name everywhere.
- **Local server**, **Web app** and **Shared packages** have an inside. **Simulation lane**, inside the server, has one more level.
- **Simulation engine**, inside Shared packages, uses an older version of its component. Select it to see the upgrade.
- The view **Diagram, tabs folded**, inside Web app, shows a closed group.

## Engineering

Everything here is linked. The requirement **Editing feels immediate** is fulfilled by the project service, checked by a simulation, and limited to 100 ms. **Traceability** shows these links in one table.

## Analyze

- **Review** lists what the rules found. Every finding names its reason, and nothing is hidden.
- **Change impact** shows what a change could touch before you make it. Start with **Storage layer**, inside Local server.
- **Connections** lists everything that is linked to one item.
- **Rules** contains two rules made for this project. One of them only finds something on the branch **idea/team-server**.

## Simulate

- Scenarios marked **One path** follow a flow step by step: the normal case, two open windows, and a locked file.
- **You approve what an agent proposes** and **The design changed during the review** show what happens to a proposal after you read it.
- Scenarios marked **Many requests** test capacity and timing. All numbers are assumptions. They are not measurements of SystemArch.
- The check **A short lock stays unnoticed** fails on purpose. In **Runs**, select the ones named “max retries = 0” to “max retries = 5” to see how many more tries it needs.

## History

- The branches **feature/background-simulations** and **feature/external-agents** were merged into **main**. All lines are still there.
- The branch **idea/team-server** is not merged. Start a merge to see how a conflict is shown. The preview changes nothing.

## External agents

A coding agent on this computer, such as Claude Code or Codex, can read this design and propose changes to it. This is off until you turn it on.

- In the 3D world, follow **Your coding agent** → **Agent connector** → **Local server**. The agent never reaches the database on its own.
- In Engineering, open the flow **An agent proposes a change**, the contract **Requests from agents** and the decision **Agents propose, people decide**.
- To try it, read **Work with a coding agent**. It also lists questions that you can ask about this project.

## Command line

Save the project in **Files**, then check it without the web app:

~~~
npm run cli -- validate SystemArch.systemarch
npm run cli -- review SystemArch.systemarch
~~~
`;
