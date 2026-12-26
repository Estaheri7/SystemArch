import { setTheme, useTheme } from "../lib/theme.js";

/** Chooses between the dark and the light look. The choice stays in this browser. */
export function ThemeSwitch({ className }: { className?: string | undefined }) {
  const theme = useTheme();
  return (
    <div className={className} role="group" aria-label="Theme">
      {(["dark", "light"] as const).map((entry) => <button key={entry} type="button" aria-pressed={theme === entry} onClick={() => setTheme(entry)}>{entry === "dark" ? "Dark" : "Light"}</button>)}
    </div>
  );
}
