import { ArchitectureGraph } from "@systemarch/analysis";
import type { TraceRef } from "@systemarch/domain";
import { useMemo, useState } from "react";
import type { CanvasOverlay } from "../projects/canvas-overlay.js";
import { ToolShell } from "../../components/ToolShell.js";
import type { useBranchCommands } from "../projects/useBranchCommands.js";
import { ImpactPage } from "./ImpactPage.js";
import { QueryPage } from "./QueryPage.js";
import { ReviewPage } from "./ReviewPage.js";
import { RulesPage } from "./RulesPage.js";
import { useSemanticHash } from "./shared.js";

const pages = {
  review: { label: "Review", icon: "check", intro: "Finds gaps and contradictions in your design, and suggests what to do about them.", full: true },
  query: { label: "Connections", icon: "link", intro: "Pick one item and see everything that is linked to it." },
  impact: { label: "Change impact", icon: "bolt", intro: "See what a change could touch before you make it. Nothing is changed here." },
  rules: { label: "Rules", icon: "gear", intro: "Choose what the review looks for. These settings are saved with the project." },
} as const;
const views = { review: ReviewPage, query: QueryPage, impact: ImpactPage, rules: RulesPage };
type PageName = keyof typeof pages;

export function AnalysisPanel({ commands, close, navigate, showOverlay }: {
  commands: ReturnType<typeof useBranchCommands>; close: () => void; navigate: (ref: TraceRef) => void; showOverlay: (overlay: CanvasOverlay) => void;
}) {
  const document = commands.working.state;
  const [page, setPage] = useState<PageName>("review");
  const graph = useMemo(() => new ArchitectureGraph(document), [document]);
  const semanticHash = useSemanticHash(document);
  const Page = views[page];
  return (
    <ToolShell title="Analyze" pages={pages} page={page} choose={setPage} close={close} note="Results describe the design you drew, not a running system.">
      <Page commands={commands} graph={graph} semanticHash={semanticHash} navigate={navigate} showOverlay={showOverlay} />
    </ToolShell>
  );
}
