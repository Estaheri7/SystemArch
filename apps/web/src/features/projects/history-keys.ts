const mac = /Mac|iP(hone|ad)/.test(globalThis.navigator?.platform ?? "");

/** What the buttons and the canvas help say about the keys below. */
export const historyKeys = {
  undo: { label: mac ? "⌘ Z" : "Ctrl + Z", aria: "Control+Z Meta+Z" },
  redo: { label: mac ? "⌘ Shift + Z" : "Ctrl + Y", aria: "Control+Y Control+Shift+Z Meta+Shift+Z" },
};

/** Which history step a key press asks for: Ctrl or ⌘ with Z, with Shift and Z, or Ctrl with Y. */
export function historyShortcut({ key, code, ctrlKey, metaKey, shiftKey, altKey }: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">) {
  // AltGr arrives as Ctrl with Alt and types a character.
  if (!(ctrlKey || metaKey) || altKey) return undefined;
  // A layout without Latin letters, such as Persian or Russian, reports its own letter, so the key position decides.
  const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : code.replace(/^Key/, "").toLowerCase();
  if (letter === "z") return shiftKey ? "redo" : "undo";
  return letter === "y" && ctrlKey && !shiftKey ? "redo" : undefined;
}
