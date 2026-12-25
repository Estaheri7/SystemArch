import { useLayoutEffect, useRef } from "react";
import { UiIcon } from "../../components/UiIcon.js";
import { MarkdownPreview } from "./Markdown.js";
import styles from "./projects.module.css";

/** The tour is a normal document of the sample. Here it is shown as a page to read, on top of the current tab. */
export function SampleTour({ title, text, close }: { title: string; text: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} className={styles.sampleTour} aria-label={title} onCancel={(event) => { event.preventDefault(); close(); }}>
      <header>
        <h2>{title}</h2>
        <button type="button" className={styles.iconButton} title="Close" aria-label="Close" onClick={close}><UiIcon name="close" size={16} /></button>
      </header>
      <MarkdownPreview text={text} />
    </dialog>
  );
}
