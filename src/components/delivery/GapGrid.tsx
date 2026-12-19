"use client";
// Gap entry grid (Manas 19 Dec): one row per Gap, typed across like Excel. Tab/Enter/arrows move, a block copied from
// Excel pastes into the cells from the one clicked (a header row is skipped). Nothing is saved until Save.
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parseTsv } from "@/lib/setupColumns";
import { saveGapGrid, type GapGridRow } from "@/server/delivery/gapGrid";

type Col = { k: keyof GapGridRow; label: string; w: number; list?: string };
const COLS: Col[] = [
  { k: "frd", label: "FRD", w: 130, list: "gg-frd" },
  { k: "gapCode", label: "Gap ID *", w: 120 },
  { k: "title", label: "Requirement *", w: 300 },
  { k: "owner", label: "Owner", w: 140, list: "gg-owner" },
  { k: "gapType", label: "Gap Type", w: 130, list: "gg-type" },
  { k: "priority", label: "Priority", w: 90, list: "gg-prio" },
  { k: "milestone", label: "Milestone", w: 100, list: "gg-ms" },
  { k: "due", label: "Due", w: 100 },
  { k: "detail", label: "Detail", w: 220 },
];
const HEAD = /^(frd|gap ?id|requirement)/i;
const blanks = (n: number): GapGridRow[] => Array.from({ length: n }, () => ({}));

export function GapGrid({ programId, frdId, frdRef, rows: initial, frds, milestones, owners, types }: {
  programId: string; frdId?: string; frdRef?: string; rows: GapGridRow[];
  frds: string[]; milestones: string[]; owners: string[]; types: string[];
}) {
  const cols = useMemo(() => (frdId ? COLS.filter((c) => c.k !== "frd") : COLS), [frdId]);
  const [rows, setRows] = useState<GapGridRow[]>(() => [...initial, ...blanks(Math.max(5, 15 - initial.length))]);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; errors: string[] } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);

  const focus = (r: number, c: number) => {
    const el = box.current?.querySelector<HTMLInputElement>(`input[data-r="${r}"][data-c="${c}"]`);
    if (el) { el.focus(); el.select(); }
  };
  const set = (i: number, k: keyof GapGridRow, v: string) => {
    setRows((rs) => {
      const out = rs.map((r, j) => (j === i ? { ...r, [k]: v } : r));
      return i >= out.length - 2 ? [...out, ...blanks(5)] : out; // always room below
    });
    setDirty(true);
  };
  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, r: number, c: number) {
    const text = e.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    let m = parseTsv(text).filter((row) => row.some((x) => x.trim()));
    if (m.length && HEAD.test(m[0][0]?.trim() ?? "")) m = m.slice(1);
    setRows((rs) => {
      const out = [...rs];
      m.forEach((cells, di) => {
        const at = r + di;
        while (out.length <= at + 1) out.push({});
        const row = { ...out[at] };
        cells.forEach((v, dc) => { const col = cols[c + dc]; if (col) row[col.k] = v.trim(); });
        out[at] = row;
      });
      return [...out, ...blanks(3)];
    });
    setDirty(true);
  }
  function onKey(e: React.KeyboardEvent<HTMLInputElement>, r: number, c: number) {
    if (e.key === "Enter" || (e.key === "ArrowDown" && !e.altKey)) { e.preventDefault(); focus(r + 1, c); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focus(r - 1, c); }
  }
  function save() {
    setMsg(null);
    start(async () => {
      const res = await saveGapGrid({ programId, frdId, rows: rows.map((r) => (frdId ? { ...r, frd: undefined } : r)) });
      if (!res.ok) { setMsg({ ok: false, text: "Nothing was saved. Fix these rows:", errors: res.errors }); return; }
      setDirty(false);
      setMsg({ ok: true, text: `Saved: ${res.added} new, ${res.updated} updated.`, errors: [] });
      router.refresh();
    });
  }
  const filled = rows.filter((r) => r.gapCode?.trim() || r.title?.trim()).length;

  return (
    <div className="gg" ref={box}>
      <div className="gg-bar">
        <span className="muted small">
          {frdRef ? `Gaps of ${frdRef}. ` : "Pick the FRD on each row. "}Type across like Excel, Enter goes down, or paste a block copied from Excel
          ({cols.map((c) => c.label.replace(" *", "")).join(", ")}).
        </span>
        <span className="gg-actions">
          {dirty && <span className="small" style={{ color: "#ae2a19" }}>Unsaved changes</span>}
          <button type="button" className="btn sm" onClick={() => setRows((rs) => [...rs, ...blanks(10)])}>+ 10 Rows</button>
          <button type="button" className="btn primary" onClick={save} disabled={pending || !dirty}>{pending ? "Saving…" : `Save ${filled} Gap${filled === 1 ? "" : "s"}`}</button>
        </span>
      </div>
      {msg && (
        <div className={`flash ${msg.ok ? "good" : "bad"}`} role={msg.ok ? "status" : "alert"}>
          {msg.text}{msg.errors.length > 0 && <ul>{msg.errors.slice(0, 12).map((e) => <li key={e}>{e}</li>)}</ul>}
        </div>
      )}
      <div className="gg-scroll">
        <table className="gg-table" data-nosort data-noexport>
          <thead><tr><th className="gg-n">#</th>{cols.map((c) => <th key={c.k} style={{ minWidth: c.w }}>{c.label}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={r.id ? "old" : ""}>
                <td className="gg-n">{i + 1}</td>
                {cols.map((c, j) => (
                  <td key={c.k}>
                    <input
                      data-r={i} data-c={j} value={r[c.k] ?? ""} list={c.list} aria-label={`${c.label} row ${i + 1}`}
                      placeholder={i === 0 && !r.gapCode ? ({ due: "DDMM", gapCode: "FG-PS-001", priority: "High" } as Record<string, string>)[c.k] : undefined}
                      onChange={(e) => set(i, c.k, e.target.value)} onPaste={(e) => onPaste(e, i, j)} onKeyDown={(e) => onKey(e, i, j)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <datalist id="gg-frd">{frds.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="gg-owner">{owners.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="gg-type">{types.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="gg-prio"><option value="High" /><option value="Medium" /><option value="Low" /></datalist>
      <datalist id="gg-ms">{milestones.map((x) => <option key={x} value={x} />)}</datalist>
    </div>
  );
}
