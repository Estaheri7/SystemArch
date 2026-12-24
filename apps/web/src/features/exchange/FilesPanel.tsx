import type { Branch, Project } from "@systemarch/local-http";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { backupUrl, exportUrl } from "./api.js";
import { DiagramExport } from "./DiagramExport.js";
import { ImportForm } from "./ImportForm.js";
import { InteropExport, InteropImportForm } from "./Interop.js";

export function FilesPanel({ project, branch, commands, close }: {
  project: Project; branch: Branch; commands: ReturnType<typeof useBranchCommands>; close: () => void;
}) {
  return (
    <section className={styles.engineeringWorkspace} aria-label="Import and export">
      <header className={styles.engineeringHeader}>
        <h2>Import and export</h2>
        <button type="button" onClick={close}>Close</button>
      </header>
      <div className={styles.engineeringMain}>
        <div className={styles.engineeringDetail}>
          <section className={styles.engineeringSection}>
            <h3>Export this branch</h3>
            <p>Files hold the current state of {branch.name}: model, layouts, definitions and used images. History, other branches and results are not included.</p>
            <div className={styles.editorActions}>
              <a href={exportUrl(project.id, branch.id, "archive")} download>Project file (.systemarch)</a>
              <a href={exportUrl(project.id, branch.id, "directory")} download>Git-friendly folder (.zip)</a>
            </div>
            <small>The folder layout stores one readable file per item. Unpack it into a repository. Files edited by hand fail the checksum check on import.</small>
          </section>
          <section className={styles.engineeringSection}>
            <h3>Full backup</h3>
            <p>One file with every branch, revision, scenario, simulation run and image of this project, and the visual packs it uses. Undo history is not included.</p>
            <div className={styles.editorActions}><a href={backupUrl(project.id)} download>Download backup</a></div>
            <small>Restore it from the project list. Restoring never replaces an existing project. The file is not encrypted.</small>
          </section>
          <DiagramExport project={project} branch={branch} document={commands.working.state} />
          <InteropExport project={project} branch={branch} document={commands.working.state} />
          <InteropImportForm project={project} branch={branch} commands={commands} />
          <section className={styles.engineeringSection}>
            <h3>Import a project file</h3>
            <ImportForm destination={{ project, branch, workingVersion: commands.working.workingVersion, replaced: commands.refresh }} />
          </section>
        </div>
      </div>
    </section>
  );
}
