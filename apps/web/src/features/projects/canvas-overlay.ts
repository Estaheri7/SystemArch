export const markColors = { error: 0xfca5a5, warning: 0xfbbf77, info: 0x93c5fd, focus: 0x5eead4 };
export type CanvasMark = keyof typeof markColors | "dimmed";

/** Temporary marks from an analysis. They are never saved and never change a layout. */
export interface CanvasOverlay {
  label: string;
  workingVersion: number;
  marks: Record<string, CanvasMark>;
}
