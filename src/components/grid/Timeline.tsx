"use client";
// Timeline (M1): planned vs actual bars from the same master task sheet as the Plan Grid.
// Program or stream scope shows one rolled-up bar per module; module scope shows its sections and tasks.
// Milestones are diamonds on their due date; the red line is the report date.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { GridRow } from "@/lib/grid";
import { expectedPct } from "@/lib/progress";

type Stream = { id: string; name: string; modules: { id: string; code: string; name: string }[] };
type Milestone = { id: string; code: string; name: string; due: string | null; streamId: string | null };
type Bar = {
  key: string; label: string; sub?: string; href?: string; module?: string; level: number; group?: boolean;
  ps: number | null; pe: number | null; as: number | null; ae: number | null; pct: number; expected: number; late: boolean;
};
const DAY = 864e5;
const ROW_H = 26;
const ZOOM = { Weeks: 14, Months: 4, Quarters: 1.6 } as const;
type Zoom = keyof typeof ZOOM;
const t = (s: string | null) => (s ? Date.parse(s + "T00:00:00Z") : null);
const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });

function rollup(key: string, label: string, rows: GridRow[], asOf: number, extra: Partial<Bar> = {}): Bar {
  const tasks = rows.filter((r) => r.kind === "TASK");
  const min = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? Math.min(...v) : null; };
  const max = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? Math.max(...v) : null; };
  let w = 0, act = 0, exp = 0;
  for (const r of tasks) {
    const ps = t(r.plannedStart), pe = t(r.plannedEnd);
    const d = ps != null && pe != null ? Math.max(1, (pe - ps) / DAY) : 1;
    w += d; act += d * r.pct;
    exp += d * expectedPct({ kind: "TASK", plannedStart: ps != null ? new Date(ps) : null, plannedEnd: pe != null ? new Date(pe) : null, pctComplete: r.pct }, new Date(asOf));
  }
  const pct = w ? act / w : 0, expected = w ? exp / w : 0;
  const allDone = tasks.length > 0 && tasks.every((r) => r.pct >= 1);
  return {
    key, label, level: 0, group: true, ...extra,
    ps: min(tasks.map((r) => t(r.plannedStart))), pe: max(tasks.map((r) => t(r.plannedEnd))),
    as: min(tasks.map((r) => t(r.actualStart))), ae: allDone ? max(tasks.map((r) => t(r.actualEnd))) : null,
    pct, expected, late: pct - expected < -0.15,
  };
}

export function Timeline(p: { code: string; rows: GridRow[]; streams: Stream[]; milestones: Milestone[]; asOf: string; initialModule?: string; initialStream?: string }) {
  const router = useRouter();
  const [streamId, setStreamId] = useState(p.initialStream ?? "");
  const [moduleId, setModuleId] = useState(p.initialModule ?? "");
  const [zoom, setZoom] = useState<Zoom>("Months");
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);
  const box = useRef<HTMLDivElement>(null);
  const asOf = t(p.asOf)!;

  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight)); ro.observe(el); setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const bars = useMemo<Bar[]>(() => {
    if (moduleId) {
      const rows = p.rows.filter((r) => r.moduleId === moduleId);
      return rows.map((r) => {
        if (r.kind === "SECTION") {
          const kids: GridRow[] = []; const i = rows.indexOf(r);
          for (let j = i + 1; j < rows.length && !(rows[j].kind === "SECTION" && rows[j].depth <= r.depth); j++) kids.push(rows[j]);
          return rollup(r.id, r.title, kids, asOf, { level: r.depth });
        }
        const ps = t(r.plannedStart), pe = t(r.plannedEnd);
        const expected = expectedPct({ kind: "TASK", plannedStart: ps != null ? new Date(ps) : null, plannedEnd: pe != null ? new Date(pe) : null, pctComplete: r.pct }, new Date(asOf));
        return {
          key: r.id, label: r.title, sub: [r.ref, r.owner].filter(Boolean).join(" · "), href: `/tasks/${encodeURIComponent(r.id)}`, level: r.depth + 1,
          ps, pe, as: t(r.actualStart), ae: t(r.actualEnd), pct: r.pct, expected, late: r.pct < 1 && pe != null && pe < asOf,
        };
      });
    }
    const out: Bar[] = [];
    for (const s of p.streams) {
      if (streamId && s.id !== streamId) continue;
      out.push(rollup(`s:${s.id}`, s.name, p.rows.filter((r) => r.streamId === s.id), asOf));
      for (const m of s.modules) {
        const rows = p.rows.filter((r) => r.moduleId === m.id);
        if (rows.length) out.push(rollup(`m:${m.id}`, `${m.code} · ${m.name}`, rows, asOf, { level: 1, module: m.id, group: false, sub: `${rows.filter((r) => r.kind === "TASK").length} tasks` }));
      }
    }
    return out;
  }, [p.rows, p.streams, streamId, moduleId, asOf]);

  // time axis
  const ms = p.milestones.filter((m) => m.due && (!streamId || m.streamId === streamId || !m.streamId) && (!moduleId || m.streamId === p.streams.find((s) => s.modules.some((x) => x.id === moduleId))?.id));
  const dates = [...bars.flatMap((b) => [b.ps, b.pe, b.as, b.ae]), ...ms.map((m) => t(m.due)), asOf].filter((x): x is number => x != null);
  const start = dates.length ? Math.min(...dates) - 7 * DAY : asOf - 30 * DAY;
  const end = dates.length ? Math.max(...dates) + 14 * DAY : asOf + 90 * DAY;
  const px = ZOOM[zoom];
  const x = (ms_: number) => ((ms_ - start) / DAY) * px;
  const width = Math.ceil(x(end));
  const months: { at: number; label: string }[] = [];
  for (let d = new Date(start); +d <= end; ) {
    const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    if (m >= start) months.push({ at: m, label: new Date(m).toLocaleDateString("en-GB", { month: zoom === "Quarters" ? "narrow" : "short", year: zoom === "Weeks" || new Date(m).getUTCMonth() === 0 ? "2-digit" : undefined, timeZone: "UTC" }) });
    d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  }
  // on every scope or zoom change, show the report date about two thirds across
  const todayX = x(asOf);
  useEffect(() => { const el = box.current; if (el) el.scrollLeft = Math.max(0, todayX - (el.clientWidth - 340) * 0.66); }, [todayX, moduleId, streamId, zoom]);

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - 10), last = Math.min(bars.length, Math.ceil((scrollTop + height) / ROW_H) + 10);
  const modules = streamId ? p.streams.find((s) => s.id === streamId)?.modules ?? [] : p.streams.flatMap((s) => s.modules);
  const setScope = (s: string, m: string) => { setStreamId(s); setModuleId(m); router.replace(`/programs/${p.code}/timeline${m ? `?module=${encodeURIComponent(p.streams.flatMap((x) => x.modules).find((x) => x.id === m)?.code ?? m)}` : s ? `?stream=${s}` : ""}`, { scroll: false }); };

  return (
    <div className="tl">
      <div className="tg-bar">
        <select value={streamId} onChange={(e) => setScope(e.target.value, "")} aria-label="Stream"><option value="">All Streams</option>{p.streams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select value={moduleId} onChange={(e) => setScope(streamId, e.target.value)} aria-label="Module"><option value="">All Modules (rolled up)</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}</select>
        <span className="seg" role="group" aria-label="Zoom">{(Object.keys(ZOOM) as Zoom[]).map((z) => <button key={z} className={`btn sm ${zoom === z ? "on" : ""}`} onClick={() => setZoom(z)}>{z}</button>)}</span>
        <button className="btn sm" onClick={() => { const el = box.current; if (el) el.scrollLeft = Math.max(0, todayX - (el.clientWidth - 340) * 0.66); }}>Today</button>
        <span className="grow" />
        <span className="tl-key small muted"><i className="k-plan" /> Planned <i className="k-done" /> % done <i className="k-act" /> Actual <i className="k-late" /> Late <b className="k-ms">◆</b> Milestone</span>
        <Link className="btn sm" href={`/programs/${p.code}/grid${moduleId ? `?module=${encodeURIComponent(modules.find((m) => m.id === moduleId)?.code ?? "")}` : ""}`}>Open in Grid</Link>
      </div>
      <div className="tl-box" ref={box} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <div className="tl-inner" style={{ width: 340 + width }}>
          <div className="tl-head">
            <div className="tl-label tl-corner">{moduleId ? "Section / Task" : "Stream / Module"}</div>
            <div className="tl-axis" style={{ width }}>
              {months.map((m) => <span key={m.at} style={{ left: x(m.at) }}>{m.label}</span>)}
              {ms.map((m) => <b key={m.id} className="tl-ms" style={{ left: x(t(m.due)!) }} title={`${m.code} · ${m.name} · due ${fmt(t(m.due)!)}`}>◆<em>{m.code}</em></b>)}
            </div>
          </div>
          <div style={{ height: bars.length * ROW_H, position: "relative" }}>
            <div className="tl-today" style={{ left: 340 + x(asOf), height: bars.length * ROW_H }} title={`Report date ${fmt(asOf)}`} />
            {months.map((m) => <div key={m.at} className="tl-grid" style={{ left: 340 + x(m.at), height: bars.length * ROW_H }} />)}
            {bars.slice(first, last).map((b, i) => {
              const top = (first + i) * ROW_H;
              const label = (
                <span style={{ paddingLeft: b.level * 14 }} className={b.group ? "tl-grp" : ""}>
                  {b.label}{b.sub && <small> {b.sub}</small>}
                </span>
              );
              const tip = `${b.label}\nPlanned ${b.ps ? fmt(b.ps) : "–"} → ${b.pe ? fmt(b.pe) : "–"}\nActual ${b.as ? fmt(b.as) : "–"} → ${b.ae ? fmt(b.ae) : b.as ? "ongoing" : "–"}\n${Math.round(b.pct * 100)}% done, expected ${Math.round(b.expected * 100)}%`;
              return (
                <div key={b.key} className={`tl-row ${b.group ? "tl-g" : ""}`} style={{ top }}>
                  <div className="tl-label" title={b.label}>
                    {b.href ? <Link href={b.href}>{label}</Link> : b.module ? <button className="linkish" onClick={() => setScope(streamId, b.module!)}>{label}</button> : label}
                  </div>
                  <div className="tl-track" style={{ width }} title={tip}>
                    {b.ps != null && b.pe != null && (
                      <span className={`tl-plan ${b.late ? "late" : ""} ${b.group ? "tl-g" : ""}`} style={{ left: x(b.ps), width: Math.max(3, x(b.pe + DAY) - x(b.ps)) }}>
                        <i style={{ width: `${Math.min(100, b.pct * 100)}%` }} />
                      </span>
                    )}
                    {b.as != null && <span className="tl-act" style={{ left: x(b.as), width: Math.max(3, x((b.ae ?? Math.max(b.as, asOf)) + DAY) - x(b.as)) }} />}
                    {b.ps == null && <span className="tl-nodate">no planned dates</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
