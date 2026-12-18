"use client";
// The one date field for the whole app. Type 1812 for 18 Dec this year; see src/lib/dates.ts for every accepted form.
// Submits an ISO date (YYYY-MM-DD) under `name` through a hidden input, so server actions never parse typed text.
import { useId, useState } from "react";
import { flushSync } from "react-dom";
import { formatDate, isoDate, parseDateInput } from "@/lib/dates";

type Props = {
  name: string;
  label?: string;
  defaultValue?: Date | string | null;
  required?: boolean;
  onChange?: (iso: string | null) => void;
};

export function DateInput({ name, label, defaultValue, required, onChange }: Props) {
  const id = useId();
  const initial = defaultValue ? new Date(defaultValue) : null;
  const [text, setText] = useState(initial ? formatDate(initial) : "");
  const [value, setValue] = useState<string>(initial ? isoDate(initial) : "");
  const [bad, setBad] = useState(false);

  /** Parses the typed text; false when it is not a date. */
  function commit(): boolean {
    if (!text.trim()) {
      setValue(""); setBad(false); onChange?.(null);
      return true;
    }
    const d = parseDateInput(text);
    if (!d) { setBad(true); return false; }
    setBad(false); setText(formatDate(d)); setValue(isoDate(d)); onChange?.(isoDate(d));
    return true;
  }

  const input = (
    <input
      id={id}
      className={`date-input${bad ? " bad" : ""}`}
      value={text}
      placeholder="DDMM"
      inputMode="numeric"
      autoComplete="off"
      required={required}
      aria-invalid={bad}
      title="Type DDMM for this year (1812 = 18 Dec), DDMMYY, DD/MM, T for today or +3 for 3 days from today"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => commit()}
      onKeyDown={(e) => {
        // Enter: fix up the date first, then submit with the parsed value (not the stale one).
        if (e.key !== "Enter") return;
        e.preventDefault();
        const form = e.currentTarget.form;
        let ok = false;
        flushSync(() => { ok = commit(); });
        if (ok) form?.requestSubmit();
      }}
    />
  );
  return (
    <>
      {label ? <label htmlFor={id}>{label}{input}</label> : input}
      {bad && <span className="err small">Not a date. Try 1812 for 18 Dec.</span>}
      <input type="hidden" name={name} value={value} />
    </>
  );
}
