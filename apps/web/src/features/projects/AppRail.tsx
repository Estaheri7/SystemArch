import { runReview } from "@systemarch/analysis";
import type { ArchitectureDocument } from "@systemarch/domain";
import { useEffect, useState } from "react";
import { UiIcon } from "../../components/UiIcon.js";
import type { UiIconName } from "../../components/UiIcon.js";
import styles from "./projects.module.css";

export interface RailItem { id: string; label: string; icon: UiIconName; badge?: { count: number; tone: "error" | "warning"; name: string } }

/** Errors, or else warnings, that the review finds. Waits for a pause in editing before it looks. */
export function useReviewBadge(document: ArchitectureDocument): RailItem["badge"] {
  const [badge, setBadge] = useState<RailItem["badge"]>();
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void runReview(document).then(({ findings }) => {
        if (!active) return;
        const errors = findings.filter(({ severity }) => severity === "error").length;
        const warnings = findings.filter(({ severity }) => severity === "warning").length;
        const count = errors || warnings, word = errors ? "error" : "warning";
        setBadge(count ? { count, tone: word, name: `${count} ${word}${count === 1 ? "" : "s"}` } : undefined);
        // The Analyze page reports its own failures.
      }).catch(() => { if (active) setBadge(undefined); });
    }, 600);
    return () => { active = false; window.clearTimeout(timer); };
    // Layout changes keep the same semantic model, so they do not review again.
  }, [document.semantic]);
  return badge;
}

/** The one way around a project: its sections down the left side, and settings at the bottom. */
export function AppRail({ items, current, open, settings }: {
  items: readonly RailItem[]; current: string; open: (id: string) => void;
  settings: { open: boolean; attention: string; toggle: () => void };
}) {
  return (
    <div className={styles.appRail}>
      <a className={styles.railBrand} href="/" aria-label="SystemArch — all projects" title="All projects"><UiIcon name="logo" size={30} /></a>
      <nav aria-label="Workspace">
        {items.map(({ id, label, icon, badge }) => (
          <button key={id} type="button" aria-pressed={current === id} aria-label={badge ? `${label}, ${badge.name}` : undefined} onClick={() => open(id)}>
            <span><UiIcon name={icon} size={20} />{badge && <b data-tone={badge.tone}>{badge.count > 99 ? "99+" : badge.count}</b>}</span>{label}
          </button>
        ))}
      </nav>
      <button type="button" className={styles.railSettings} aria-label={settings.attention ? `Settings, ${settings.attention}` : undefined}
        data-attention={!!settings.attention} aria-expanded={settings.open} aria-controls="project-settings-drawer" onClick={settings.toggle}>
        <span><UiIcon name="gear" size={20} /></span>Settings
      </button>
    </div>
  );
}
