"use client";
// Device preferences for the shell (Manas 18 Dec): sidebar open by default, « or the [ key folds it to icons;
// theme Default or Paper White (Nivi's paper look). Both are kept in cookies on this device so the server renders them without a flash.
import { useEffect, useState } from "react";

import { SIDE_COOKIE, THEME_COOKIE } from "@/lib/prefs";
const YEAR = 60 * 60 * 24 * 365;
const setCookie = (k: string, v: string) => { document.cookie = `${k}=${v}; path=/; max-age=${YEAR}; samesite=lax`; };
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function SideToggle({ initialFolded }: { initialFolded: boolean }) {
  const [folded, setFolded] = useState(initialFolded);
  useEffect(() => {
    document.querySelector(".app")?.classList.toggle("folded", folded);
    setCookie(SIDE_COOKIE, folded ? "folded" : "open");
  }, [folded]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "[" && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target)) { e.preventDefault(); setFolded((f) => !f); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <button type="button" className="side-toggle" onClick={() => setFolded((f) => !f)}
      title={folded ? "Open sidebar ( [ )" : "Fold sidebar ( [ )"} aria-label={folded ? "Open sidebar" : "Fold sidebar"} aria-expanded={!folded}>
      {folded ? "»" : "«"}
    </button>
  );
}

export function ThemeSwitch({ initial }: { initial: string }) {
  const [theme, setTheme] = useState(initial === "paper" ? "paper" : "default");
  useEffect(() => {
    if (theme === "paper") document.documentElement.dataset.theme = "paper";
    else delete document.documentElement.dataset.theme;
    setCookie(THEME_COOKIE, theme);
  }, [theme]);
  return (
    <label className="theme-switch" title="Theme">
      <span className="sr-only">Theme</span>
      <select value={theme} onChange={(e) => setTheme(e.target.value)} aria-label="Theme">
        <option value="default">Default Theme</option>
        <option value="paper">Paper White</option>
      </select>
    </label>
  );
}
