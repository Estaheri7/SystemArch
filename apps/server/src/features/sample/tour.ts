/** Opens from the tips of the sample project. It is also a normal document in Engineering → Documentation. */
export const tour = `## Welcome

This project is **SystemArch, drawn with SystemArch**. It shows how the app that you are using is built, and it has something to look at in every tab.

Change whatever you like. To get everything back, open **History**, choose the revision **Complete sample** and press **Go back to this**.

| Tab | What you find here | Try this |
| --- | --- | --- |
| **Architecture** | Web app, server, database, files and shared code | Turn the 3D world, then double-click **Local server** to look inside |
| **Engineering** | Requirements, contracts, tables, flows, deployment, decisions, checks | Open the flow **Save an edit** |
| **Analyze** | A few findings that were left in on purpose | Fix the finding about the keyboard requirement |
| **Simulate** | Nine scenarios, finished runs and checks | Compare the runs with a different number of tries |
| **History** | Revisions, a merge and three branches | Compare **main** with **idea/team-server** |
| **Library** | Reusable components, their looks and a blueprint | Look inside **Local-first server** |
| **Files** | Project files, backups, pictures and other formats | Export the API contract as OpenAPI |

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
- Scenarios marked **Many requests** test capacity and timing. All numbers are assumptions. They are not measurements of SystemArch.
- The check **A short lock stays unnoticed** fails on purpose. In **Runs**, select the ones named “max retries = 0” to “max retries = 5” to see how many more tries it needs.

## History

- The branch **feature/background-simulations** was merged into **main**. Both lines are still there.
- The branch **idea/team-server** is not merged. Start a merge to see how a conflict is shown. The preview changes nothing.

## Command line

Save the project in **Files**, then check it without the web app:

~~~
npm run cli -- validate SystemArch.systemarch
npm run cli -- review SystemArch.systemarch
~~~
`;
