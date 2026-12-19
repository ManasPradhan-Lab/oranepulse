"use client";
// Top-bar program switcher (Manas 19 Dec): pick one program and every screen shows that program's data only;
// "All Programs" shows everything the user may see. Kept in a cookie on this device (src/lib/prefs.ts PROGRAM_COOKIE),
// read by requireUser() so programScope() narrows on the server.
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { PROGRAM_COOKIE } from "@/lib/prefs";
import { confirmLeave } from "@/lib/unsaved";

type P = { code: string; number: number; name: string; closed: boolean };
const YEAR = 60 * 60 * 24 * 365;
// Program screens that exist for every program; anything deeper (a risk, a module sheet) lands on the section or the program page.
const SECTIONS = ["grid", "timeline", "milestones", "requirements", "dependencies", "risks", "decisions", "deliverables", "scope", "documents", "log", "settings", "fields", "import", "setup"];

export function ProgramSwitcher({ programs, current }: { programs: P[]; current: string | null }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const change = (code: string) => {
    if (!confirmLeave()) return; // unsaved edits on this page: ask first (React puts the old program back)
    document.cookie = code
      ? `${PROGRAM_COOKIE}=${encodeURIComponent(code)}; path=/; max-age=${YEAR}; samesite=lax`
      : `${PROGRAM_COOKIE}=; path=/; max-age=0; samesite=lax`;
    // On a program's own page, move to the same screen of the chosen program.
    const m = path.match(/^\/programs\/([^/]+)(\/.*)?$/);
    const own = m && !["new"].includes(m[1]);
    // A program filter in the address would override the switcher, so drop it.
    const q = new URLSearchParams(params.toString());
    const hadFilter = ["p", "program", "s", "mod", "m"].some((k) => q.has(k)) && !own;
    ["p", "program", "s", "mod", "m"].forEach((k) => q.delete(k));
    start(() => {
      if (own && code) {
        const first = (m![2] ?? "").split("/")[1] ?? "";
        router.push(`/programs/${code}${SECTIONS.includes(first) ? `/${first}` : ""}`);
      }
      else if (hadFilter) router.replace(`${path}${q.size ? `?${q}` : ""}`);
      else router.refresh();
    });
  };
  return (
    <label className={`prog-switch${current ? " on" : ""}`} title="Show one program's data on every screen, or all programs">
      <span className="sr-only">Program</span>
      <select value={current ?? ""} onChange={(e) => change(e.target.value)} disabled={pending} aria-label="Program">
        <option value="">All Programs</option>
        {programs.map((p) => (
          <option key={p.code} value={p.code}>{p.code}{p.name && p.name !== p.code ? ` · ${p.name}` : ""}{p.closed ? " (Closed)" : ""}</option>
        ))}
      </select>
    </label>
  );
}
