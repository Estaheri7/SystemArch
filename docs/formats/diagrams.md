# Diagrams and reports

Open **Import and export**, then **Diagrams and report**.

| Source | PNG, SVG, PDF | Mermaid |
| --- | --- | --- |
| World and structure views | Yes | Flowchart of the scope |
| Data model | Yes | Entity relationship diagram |
| Flow | Yes | Flowchart, and a sequence of one path |
| Deployment environment | Yes | No |

Relationships in world and structure views follow their saved route and waypoints. A view can be limited to a group, or to one component and its direct connections. The files are drawn from the saved model, not from the screen, so the selection, zoom and analysis marks do not appear. A data model, flow or deployment can have several named layouts, and each one can be exported. A view of an interior also shows the public ports of the component around it, with a dashed line to the component each port leads to. Collapsed groups are drawn open, and icon images from visual packs are left out.

- **SVG** has no scripts, links or web fonts. Text uses Helvetica or Arial, or a similar font on your computer.
- **PDF** uses the fonts built into every PDF reader. A page with other characters, such as Arabic, Persian or Chinese, is included as an image so that nothing is lost. Its text cannot be selected.
- **Mermaid** arranges the diagram itself. Node names contain the SystemArch ID without dashes. The sequence follows the first normal path; the report lists the branches it skips.

## Full report

The Markdown report is a ZIP with `report.md`, a `diagrams` folder and the attached images. It lists every scope, component, relationship, engineering item and trace with its ID. The PDF holds the same text and diagrams, but only names the attached images. Property values, scenarios, runs, history and other branches are left out.
