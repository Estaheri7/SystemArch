import { useEffect, useId, useRef, useState } from "react";
import { UiIcon } from "../../components/UiIcon.js";
import type { UiIconName } from "../../components/UiIcon.js";
import styles from "./projects.module.css";

export interface Command { id: string; label: string; kind: string; icon: UiIconName; run: () => void }

const shortcut = /Mac|iP(hone|ad)/.test(globalThis.navigator?.platform ?? "") ? "⌘ K" : "Ctrl K";
const limit = 40;

/** "Search or act": jump to a section, a component or a document from anywhere in the project. */
export function CommandMenu({ commands }: { commands: () => Command[] }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [active, setActive] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null), list = useRef<HTMLUListElement>(null), id = useId();

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      // Another dialog is waiting for an answer.
      if (!document.querySelector("dialog[open]")) setOpen(true);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!open) return;
    setQuery(""); setActive(0);
    dialog.current?.showModal();
  }, [open]);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = open ? commands().filter(({ label, kind }) => words.every((word) => `${label} ${kind}`.toLowerCase().includes(word))) : [];
  const shown = matches.slice(0, limit), current = Math.min(active, shown.length - 1);
  useEffect(() => { list.current?.children[current]?.scrollIntoView({ block: "nearest" }); }, [current]);

  const run = (command: Command) => { dialog.current?.close(); command.run(); };
  return (
    <>
      <button type="button" className={styles.commandButton} aria-keyshortcuts="Control+K Meta+K" onClick={() => setOpen(true)}>
        <UiIcon name="search" size={17} /><span>Search or act</span><kbd>{shortcut}</kbd>
      </button>
      {open && <dialog ref={dialog} className={styles.commandMenu} aria-label="Search or act" onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <input autoFocus role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={current < 0 ? undefined : `${id}-${current}`}
          aria-label="Search sections, components and documents" placeholder="Search sections, components and documents" value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (shown.length) setActive((current + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
            } else if (event.key === "Enter") { event.preventDefault(); if (shown[current]) run(shown[current]); }
          }} />
        <ul ref={list} id={id} role="listbox" aria-label="Results">
          {shown.map((command, index) => (
            <li key={command.id} id={`${id}-${index}`} role="option" aria-selected={index === current} onPointerMove={() => setActive(index)} onClick={() => run(command)}>
              <UiIcon name={command.icon} size={17} /><span>{command.label}</span><small>{command.kind}</small>
            </li>
          ))}
        </ul>
        {!shown.length && <p role="status">Nothing matches.</p>}
        {matches.length > shown.length && <p>Showing {shown.length} of {matches.length}. Type more to narrow them.</p>}
      </dialog>}
    </>
  );
}
