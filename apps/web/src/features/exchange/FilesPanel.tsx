import type { Branch, Project } from "@systemarch/local-http";
import { useState } from "react";
import { ToolShell } from "../../components/ToolShell.js";
import { UiIcon } from "../../components/UiIcon.js";
import styles from "../projects/projects.module.css";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { backupUrl, exportUrl } from "./api.js";
import { DiagramExport } from "./DiagramExport.js";
import { ImportForm } from "./ImportForm.js";
import { InteropExport, InteropImportForm } from "./Interop.js";

const pages = {
  export: { label: "Export", icon: "download", intro: "Save this project, its diagrams or a report as a file." },
  import: { label: "Import", icon: "upload", intro: "Bring in a project or a description from another tool." },
  backup: { label: "Backup", icon: "storage", intro: "Keep a complete copy of this project, including its history." },
} as const;
type Page = keyof typeof pages;

export function FilesPanel({ project, branch, commands, close }: {
  project: Project; branch: Branch; commands: ReturnType<typeof useBranchCommands>; close: () => void;
}) {
  const [page, setPage] = useState<Page>("export");
  const document = commands.working.state;
  return (
    <ToolShell title="Files" pages={pages} page={page} choose={setPage} close={close}>
      {page === "export" && <>
        <section className={styles.toolCard}>
          <h3><UiIcon name="file" size={18} /> Project file</h3>
          <p>The current state of {branch.name}, to share or to open on another computer. History and simulation results are not included.</p>
          <div className={styles.editorActions}>
            <a className={styles.buttonLink} href={exportUrl(project.id, branch.id, "archive")} download><UiIcon name="download" size={15} /> Project file</a>
            <a className={styles.buttonLink} href={exportUrl(project.id, branch.id, "directory")} download title="One readable file per item, for a Git repository. Files edited by hand are refused on import."><UiIcon name="download" size={15} /> Folder for Git (.zip)</a>
          </div>
        </section>
        <DiagramExport project={project} branch={branch} document={document} />
        <InteropExport project={project} branch={branch} document={document} />
      </>}
      {page === "import" && <>
        <section className={styles.toolCard}>
          <h3><UiIcon name="file" size={18} /> Project file</h3>
          <p>Choose a file to see what is inside. Nothing changes until you confirm.</p>
          <ImportForm destination={{ project, branch, workingVersion: commands.working.workingVersion, replaced: commands.refresh }} />
        </section>
        <InteropImportForm project={project} branch={branch} commands={commands} />
      </>}
      {page === "backup" && <section className={styles.toolCard}>
        <h3><UiIcon name="storage" size={18} /> Full backup</h3>
        <p>One file with every branch, revision, scenario, simulation run and image of this project, and the visual packs it uses. Undo history is not included.</p>
        <div className={styles.editorActions}><a className={styles.buttonLink} href={backupUrl(project.id)} download><UiIcon name="download" size={15} /> Download backup</a></div>
        <p><strong>To restore it,</strong> go to your projects and choose Open a file. Restoring never replaces an existing project. The file is not encrypted, so keep it somewhere safe.</p>
      </section>}
    </ToolShell>
  );
}
