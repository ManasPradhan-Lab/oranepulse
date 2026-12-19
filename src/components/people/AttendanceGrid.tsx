"use client";
// Monthly Attendance Register (Manas's reference): staff rows x day columns, colour codes, totals on the right.
// Click a cell to change it (only where the server said the viewer may); every change is logged on the server.
import { useState, useTransition } from "react";
import { ATT, noEmailCls, NO_EMAIL_TITLE, type AttCode, type CellCode } from "@/lib/people";
import { clearAttendance, setAttendance } from "@/server/people/actions";

export type GridRow = {
  id: string; name: string; email?: string; sub: string; href: string;
  cells: { code: CellCode; changed: boolean; note?: string }[];
  /** Which codes the viewer may set per day ("" = not editable). "ALL" for managers, "SELF" for own today. */
  edit: ("ALL" | "SELF" | "")[];
  t: { WFO: number; WFH: number; CS: number; L: number; HL: number; A: number };
};
export type GridDay = { iso: string; d: number; wd: string; weekend: boolean; today: boolean; holiday?: string };

const STYLE: Record<string, { bg: string; fg: string; label: string; short: string }> = {
  ...ATT,
  PH: { short: "PH", label: "Public Holiday", bg: "#dcfff1", fg: "#216e4e" },
  NM: { short: "A", label: "Past Day Not Marked (Counted Absent)", bg: "#f8b7b0", fg: "#5d1f1a" },
  NO: { short: "WFO", label: "Past Day Not Marked (Counted Office by Program Setting)", bg: "#dcfff1", fg: "#216e4e" },
};
const SELF: AttCode[] = ["WFO", "WFH", "CS"];

export function AttendanceGrid({ days, rows }: { days: GridDay[]; rows: GridRow[] }) {
  const [open, setOpen] = useState<{ r: string; i: number } | null>(null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const pick = (rid: string, iso: string, code: AttCode | null) => {
    setOpen(null); setErr("");
    start(async () => {
      try { await (code ? setAttendance(rid, iso, code) : clearAttendance(rid, iso)); }
      catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); }
    });
  };
  return (
    <>
      {err && <p className="err small">{err}</p>}
      <div className={`areg-wrap${pending ? " busy" : ""}`}>
        <table className="areg">
          <thead>
            <tr>
              <th className="arn">Staff <span className="muted small">{rows.length}</span></th>
              {days.map((d) => (
                <th key={d.iso} className={`${d.weekend ? "we" : ""}${d.today ? " td" : ""}`} title={d.holiday ?? ""}>{d.d}<small>{d.wd}</small></th>
              ))}
              {(["WFO", "WFH", "CS", "L", "HL", "A"] as const).map((k) => <th key={k} className="art">{k}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className={`arn ${noEmailCls(r.email)}`} title={r.email ? undefined : NO_EMAIL_TITLE}><a href={r.href}>{r.name}</a>{r.email && <small className="arn-mail">{r.email}</small>}<small>{r.sub}</small></td>
                {days.map((d, i) => {
                  const c = r.cells[i];
                  const s = c.code ? STYLE[c.code] : null;
                  const ed = r.edit[i];
                  const isOpen = open?.r === r.id && open.i === i;
                  return (
                    <td key={d.iso} className={`${d.weekend ? "we" : ""}${d.today ? " td" : ""}`}>
                      {s || ed ? (
                        <button
                          type="button"
                          className={`arc${s ? "" : " are"}${c.changed ? " arch" : ""}`}
                          style={s ? { background: s.bg, color: s.fg } : undefined}
                          title={`${r.name} · ${d.iso} · ${s?.label ?? "Not marked"}${c.note ? " · " + c.note : ""}`}
                          aria-label={`${r.name} ${d.iso} ${s?.label ?? "not marked"}`}
                          disabled={!ed}
                          onClick={() => setOpen(isOpen ? null : { r: r.id, i })}
                        >{s?.short ?? ""}</button>
                      ) : null}
                      {isOpen && (
                        <div className="armenu" role="menu">
                          {(ed === "SELF" ? SELF : (["WFO", "WFH", "CS", "L", "HL", "A"] as AttCode[])).map((k) => (
                            <button key={k} type="button" role="menuitem" onClick={() => pick(r.id, d.iso, k)}>
                              <i style={{ background: ATT[k].bg, color: ATT[k].fg }}>{ATT[k].short}</i>{ATT[k].label}
                            </button>
                          ))}
                          {ed === "ALL" && c.code && !["NM", "NO", "PH"].includes(c.code) && (
                            <button type="button" role="menuitem" onClick={() => pick(r.id, d.iso, null)}><i />Clear</button>
                          )}
                        </div>
                      )}
                    </td>
                  );
                })}
                {(["WFO", "WFH", "CS", "L", "HL", "A"] as const).map((k) => <td key={k} className={`art${r.t[k] ? "" : " z"}`}>{r.t[k]}</td>)}
              </tr>
            ))}
            {!rows.length && <tr><td className="arn" colSpan={days.length + 7}>Nobody matches these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Legend({ office = false }: { office?: boolean }) {
  return (
    <div className="arleg">
      {(["WFO", "WFH", "CS", "L", "HL", "A", "NM", ...(office ? (["NO"] as const) : []), "PH"] as const).map((k) => (
        <span key={k}><i style={{ background: STYLE[k].bg, color: STYLE[k].fg }}>{STYLE[k].short}</i>{STYLE[k].label}</span>
      ))}
      <span><i className="arch" style={{ background: ATT.WFO.bg, color: "#fff" }}>WFO</i>Changed by a Manager (Logged)</span>
      <span><i style={{ background: "#f1f2f4" }} />Weekend · Blank = Today or Later, Not Marked Yet</span>
    </div>
  );
}

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn" onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? "Copied" : "Copy"}
    </button>
  );
}
