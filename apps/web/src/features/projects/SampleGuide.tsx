import { UiIcon } from "../../components/UiIcon.js";
import styles from "./projects.module.css";

/** One idea for each tab of the built-in sample. The full tour is a document in the sample itself. */
const tips = {
  architecture: "This is SystemArch, drawn with itself. Drag to turn the 3D world, and double-click Local server to look inside.",
  engineering: "Every document here is linked to a part. Open Flows, then “Save an edit”, to follow one change from the mouse to the database.",
  analysis: "Some findings were left in on purpose. Try to fix the one about the keyboard: link the requirement to a part that fulfills it.",
  simulation: "Open Runs and select the ones named “max retries”. They show how many tries keep a short lock unnoticed.",
  history: "Compare this branch with “idea/team-server”, or start a merge to see how a conflict is shown. The preview changes nothing.",
  library: "“Local-first server” is a template made from this project. Look inside, or add it to a project of your own.",
  files: "Export the project, a picture or the API contract. A full backup keeps the branches and runs too.",
  agents: "Connect Claude or Codex to this branch, then ask “What depends on the storage layer?”. The document “Work with a coding agent” in Engineering has more ideas.",
};
export type GuidePage = keyof typeof tips;

export function SampleGuide({ page, openTour, hide }: { page: GuidePage; openTour?: () => void; hide: () => void }) {
  return (
    <aside className={styles.sampleGuide} aria-label="Sample project tips">
      <UiIcon name="info" size={17} />
      <p><strong>Sample project.</strong> {tips[page]}</p>
      {openTour && <button type="button" onClick={openTour}><UiIcon name="book" size={14} /> Full tour</button>}
      <button type="button" className={styles.iconButton} title="Hide tips" aria-label="Hide tips" onClick={hide}><UiIcon name="close" size={14} /></button>
    </aside>
  );
}
