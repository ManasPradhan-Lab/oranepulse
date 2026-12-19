"use client";
// Short Code box: 4 characters max, upper case, and says while you type whether the code is already used.
import { useEffect, useState } from "react";

export function ShortCodeInput({ name, defaultValue = "", current, placeholder = "EEP" }: { name: string; defaultValue?: string; current?: string; placeholder?: string }) {
  const [value, setValue] = useState(defaultValue.toUpperCase());
  const [check, setCheck] = useState<{ code: string; ok: boolean; msg: string } | null>(null);
  // a code made before the 4-character rule (FMCG-S4) stays editable until changed
  const shown = check && check.code === value && !(current && value === current) ? check : null;
  const max = current && current.length > 4 && value === current ? current.length : 4;

  useEffect(() => {
    if (!value || (current && value === current)) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/programs/code-check?code=${encodeURIComponent(value)}&current=${encodeURIComponent(current ?? "")}`, { signal: ctl.signal })
        .then((r) => r.json()).then((j) => setCheck({ code: value, ...j })).catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [value, current]);

  return (
    <>
      <input name={name} required value={value} maxLength={max} placeholder={placeholder} className="code-input"
        autoComplete="off" spellCheck={false} aria-invalid={shown ? !shown.ok : undefined}
        onChange={(e) => { const v = e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""); setValue(v === current ? v : v.slice(0, 4)); }} />
      {shown?.msg && <small className={shown.ok ? "code-ok" : "code-bad"} role="status">{shown.msg}</small>}
    </>
  );
}
