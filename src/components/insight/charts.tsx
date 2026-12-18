// Server-rendered SVG charts (no chart library, no client JS). Colours follow the design note: cyan actual, grey
// dashed baseline, amber forecast, red TODAY line. Every chart has an aria-label and per-point <title> tooltips.
import Link from "next/link";

// Theme tokens only (Paper White remaps them); SVG colours go through style so CSS variables resolve.
const GRID = "var(--row)", AXIS = "var(--muted)";
export const C = { actual: "var(--brand)", baseline: "var(--n)", forecast: "var(--a)", cost: "var(--r)", green: "var(--g)", amber: "var(--a)", red: "var(--r)", blue: "var(--link)", purple: "var(--c-purple)", grey: "var(--row)", light: "var(--c-light)", dark: "var(--c-dark)" };

export type Series = { label: string; color: string; values: (number | null)[]; dash?: boolean; width?: number };

export function LineChart({ cats, series, todayIndex, yFmt = (v) => `${Math.round(v * 100)}%`, yMax, height = 220, label }: {
  cats: string[]; series: Series[]; todayIndex?: number; yFmt?: (v: number) => string; yMax?: number; height?: number; label: string;
}) {
  const W = 640, H = height, L = 56, B = 24, T = 12;
  const mx = yMax ?? Math.max(1e-9, ...series.flatMap((s) => s.values.filter((v): v is number => v != null)));
  const px = (i: number) => L + (cats.length > 1 ? (i / (cats.length - 1)) * (W - L - 28) : 0);
  const py = (v: number) => H - B - (v / mx) * (H - B - T);
  const path = (vals: (number | null)[]) => {
    let d = "", pen = false;
    vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${px(i).toFixed(1)},${py(v).toFixed(1)}`; pen = true; });
    return d;
  };
  const step = Math.max(1, Math.ceil(cats.length / 9));
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W - 10} y1={py(mx * f)} y2={py(mx * f)} style={{ stroke: GRID }} />
            <text x={L - 6} y={py(mx * f) + 4} fontSize="10" textAnchor="end" style={{ fill: AXIS }}>{yFmt(mx * f)}</text>
          </g>
        ))}
        {cats.map((c, i) => (i % step === 0 || i === cats.length - 1 ? <text key={i} x={px(i)} y={H - 6} fontSize="10" textAnchor="middle" style={{ fill: AXIS }}>{c}</text> : null))}
        {series.map((s) => (
          <g key={s.label}>
            <path d={path(s.values)} fill="none" style={{ stroke: s.color }} strokeWidth={s.width ?? 2} strokeDasharray={s.dash ? "5 4" : undefined} />
            {s.values.map((v, i) => (v == null ? null : (
              <circle key={i} cx={px(i)} cy={py(v)} r="5" fill="transparent"><title>{`${s.label} · ${cats[i]}: ${yFmt(v)}`}</title></circle>
            )))}
          </g>
        ))}
        {todayIndex != null && todayIndex >= 0 && (
          <g>
            <line x1={px(todayIndex)} x2={px(todayIndex)} y1={T} y2={H - B} style={{ stroke: C.red }} strokeDasharray="3 3" />
            <text x={px(todayIndex) + 4} y={T + 8} fontSize="10" style={{ fill: C.red }}>TODAY</text>
          </g>
        )}
      </svg>
      <Legend items={series.map((s) => ({ label: s.label, color: s.color, dash: s.dash }))} />
    </figure>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dash?: boolean }[] }) {
  return (
    <figcaption className="legend">
      {items.map((i) => <span key={i.label}><i className="sw" style={{ background: i.dash ? `repeating-linear-gradient(90deg, ${i.color} 0 4px, transparent 4px 6px)` : i.color }} />{i.label}</span>)}
    </figcaption>
  );
}

export type Part = { label: string; value: number; color: string; href?: string };

/** Ring segments as SVG paths (128 x 128 box). */
export function donutPaths(parts: Part[]) {
  const live = parts.filter((p) => p.value > 0);
  const tot = live.reduce((a, p) => a + p.value, 0) || 1;
  const R = 54, r = 34, cx = 64, cy = 64;
  const P = (a: number, rad: number) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
  const starts = live.map((_, i) => -Math.PI / 2 + (live.slice(0, i).reduce((a, p) => a + p.value, 0) / tot) * Math.PI * 2);
  return live.map((p, i) => {
    const a0 = starts[i], a1 = a0 + (p.value / tot) * Math.PI * 2;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = P(a0, R), [x1, y1] = P(a1 - 1e-4, R), [x2, y2] = P(a1 - 1e-4, r), [x3, y3] = P(a0, r);
    return { d: `M${x0},${y0}A${R},${R} 0 ${big} 1 ${x1},${y1}L${x2},${y2}A${r},${r} 0 ${big} 0 ${x3},${y3}Z`, p };
  });
}

export function Donut({ parts, center, label }: { parts: Part[]; center: string; label: string }) {
  const segs = donutPaths(parts);
  return (
    <div className="donut">
      <svg viewBox="0 0 128 128" width="128" height="128" role="img" aria-label={label}>
        {segs.map(({ d, p }) => <path key={p.label} d={d} style={{ fill: p.color }}><title>{`${p.label}: ${p.value}`}</title></path>)}
        <text x="64" y="62" textAnchor="middle" fontSize="16" fontWeight="600" fill="currentColor">{center}</text>
        <text x="64" y="78" textAnchor="middle" fontSize="9" style={{ fill: AXIS }}>{label}</text>
      </svg>
      <div className="donut-legend">
        {parts.map((p) => {
          const row = <><i className="sw" style={{ background: p.color }} /><span>{p.label}</span><b>{p.value.toLocaleString("en-US")}</b></>;
          return p.href ? <Link key={p.label} href={p.href}>{row}</Link> : <div key={p.label}>{row}</div>;
        })}
      </div>
    </div>
  );
}

export function Columns({ cats, series, fmt, label }: { cats: string[]; series: { label: string; color: string; values: number[] }[]; fmt: (v: number) => string; label: string }) {
  const W = 640, H = 200;
  const mx = Math.max(1e-9, ...series.flatMap((s) => s.values));
  const bw = (W - 60) / Math.max(1, cats.length);
  const w = bw / (series.length + 1);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1="56" x2={W} y1={H - 22 - f * (H - 40)} y2={H - 22 - f * (H - 40)} style={{ stroke: GRID }} />
            <text x="52" y={H - 18 - f * (H - 40)} fontSize="10" textAnchor="end" style={{ fill: AXIS }}>{fmt(mx * f)}</text>
          </g>
        ))}
        {cats.map((c, i) => (
          <g key={i}>
            {series.map((s, j) => {
              const h = (s.values[i] / mx) * (H - 40);
              return <rect key={s.label} x={60 + i * bw + j * w + w / 2} y={H - 22 - h} width={Math.max(1, w - 2)} height={h} style={{ fill: s.color }}><title>{`${s.label} · ${c}: ${fmt(s.values[i])}`}</title></rect>;
            })}
            <text x={60 + i * bw + bw / 2} y={H - 6} fontSize="10" textAnchor="middle" style={{ fill: AXIS }}>{c}</text>
          </g>
        ))}
      </svg>
      <Legend items={series} />
    </figure>
  );
}

/** Horizontal stacked bars, one row per item; each row links to its record. */
export function HBars({ rows, max }: { rows: { label: string; href?: string; segs: { v: number; color: string; title: string }[]; right: string }[]; max?: number }) {
  const mx = max ?? Math.max(1e-9, ...rows.map((r) => r.segs.reduce((s, x) => s + x.v, 0)));
  return (
    <div className="hbars">
      {rows.map((r) => (
        <div className="hbar" key={r.label}>
          <span className="hbar-l">{r.href ? <Link href={r.href}>{r.label}</Link> : r.label}</span>
          <span className="hbar-t">{r.segs.map((s, i) => <i key={i} title={s.title} style={{ width: `${(s.v / mx) * 100}%`, background: s.color }} />)}</span>
          <span className="hbar-r">{r.right}</span>
        </div>
      ))}
    </div>
  );
}

/** One thin stacked bar (pipeline period, status mix). */
export function StackBar({ segs }: { segs: { v: number; color: string; title: string }[] }) {
  const tot = segs.reduce((s, x) => s + x.v, 0) || 1;
  return <span className="stackbar">{segs.filter((s) => s.v > 0).map((s, i) => <i key={i} title={s.title} style={{ width: `${(s.v / tot) * 100}%`, background: s.color }} />)}</span>;
}
