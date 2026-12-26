export type CanvasMark = "error" | "warning" | "info" | "focus" | "dimmed";

/** Temporary marks from an analysis. They are never saved and never change a layout. */
export interface CanvasOverlay {
  label: string;
  workingVersion: number;
  marks: Record<string, CanvasMark>;
}
