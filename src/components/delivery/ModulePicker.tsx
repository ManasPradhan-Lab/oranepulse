"use client";
// Requirements scope picker at the top (Manas 19 Dec): All Gaps, Global / General, then every module of the program,
// each with its FRD and Gap count. Replaces the left panel so the list and grid get the full width.
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { confirmLeave } from "@/lib/unsaved";

export type PickOpt = { value: string; label: string; disabled?: boolean };

export function ModulePicker({ value, opts, label = "Module", className = "" }: { value: string; opts: PickOpt[]; label?: string; className?: string }) {
  const router = useRouter();
  const ref = useRef<HTMLSelectElement>(null);
  // When the page moves to the new scope, tell the type-to-search box over the select to show it (a non-bubbling change
  // reaches the box's own listener, not React's onChange). Without this the box kept showing the old choice.
  useEffect(() => { ref.current?.dispatchEvent(new Event("change")); }, [value]);
  return (
    <label className={`req-pick ${className}`}>
      <span className="small muted">{label}</span>
      <select ref={ref} value={value} aria-label={label} data-nodirty
        onChange={(e) => { const v = e.target.value; if (v && v !== value && confirmLeave()) router.push(v, { scroll: false }); }}>
        {opts.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
    </label>
  );
}
