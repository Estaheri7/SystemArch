import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import styles from "../features/projects/projects.module.css";
import { UiIcon } from "./UiIcon.js";
import type { UiIconName } from "./UiIcon.js";

/** A `full` page brings its own panels and uses the whole width, without the title and introduction. */
export interface ToolPage { label: string; icon: UiIconName; intro: string; full?: boolean }

/** The same frame for every tool page: what it is, its parts, and one way back to the architecture. */
export function ToolShell<Name extends string>({ title, pages, page, choose, close, aside, note, children }: {
  title: string; pages: Record<Name, ToolPage>; page: Name; choose: (page: Name) => void; close: () => void; aside?: ReactNode; note?: ReactNode; children: ReactNode;
}) {
  const names = Object.keys(pages) as Name[], { label, intro, full } = pages[page], scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { scroll.current?.scrollTo(0, 0); }, [page]);
  return (
    <section className={styles.toolShell} aria-label={title}>
      <header className={styles.toolHeader}>
        <h2>{title}</h2>
        {names.length > 1 && <div className={styles.toolTabs} role="group" aria-label={`${title} pages`}>
          {names.map((name) => <button key={name} type="button" aria-pressed={page === name} onClick={() => choose(name)}><UiIcon name={pages[name].icon} size={15} /> {pages[name].label}</button>)}
        </div>}
        <button type="button" className={styles.toolClose} onClick={close}><UiIcon name="close" size={14} /> Close</button>
      </header>
      <div ref={scroll} className={styles.toolScroll}>
        <div className={styles.toolBody} data-aside={!!aside} data-full={!!full}>
          {!full && <div className={styles.toolIntro}><h1>{label}</h1><p>{intro}</p></div>}
          {aside && <aside className={styles.toolAside}>{aside}</aside>}
          <div className={styles.toolContent}>{children}{note && <small className={styles.toolNote}>{note}</small>}</div>
        </div>
      </div>
    </section>
  );
}

/** Says why a page is empty and what to do next. */
export function EmptyState({ icon, title, children, action }: { icon: UiIconName; title: string; children: ReactNode; action?: ReactNode }) {
  return <div className={styles.emptyState}><span aria-hidden="true"><UiIcon name={icon} size={26} /></span><h3>{title}</h3><p>{children}</p>{action}</div>;
}
