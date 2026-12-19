"use client";
// Program Setup › Team as a grid (Manas, 19 Dec): full screen, blank rows, Save at the top and the bottom.
// Name looks up the Resources master as you type; picking someone fills their email (and phone). A new name with a new
// email is added to the master and to the program on Save. Paste a block from Excel (Name, Email, Phone, Role, %).
// Saved on Save (or the wizard's Save / Next), not while typing: a new row can create a Pulse account.
import { HelpTip } from "@/components/HelpTip";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveTeam, removeMember, type TeamRow } from "@/server/programs/setup";
import { suggestAccessRole } from "@/lib/people";

export type TeamPerson = { key: string; name: string; email: string; phone: string; designation: string; free: number };
export type TeamMember = { userId: string; name: string; email: string; phone: string; role: string; roleLabel: string; pct: string; projectRole: string; hasResource: boolean; canRole: boolean; canRemove: boolean; you: boolean };
type Row = TeamRow & { _key?: string; _lockEmail?: boolean; _lockPhone?: boolean; _free?: number; _roleSet?: boolean };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MIN_BLANKS = 10;
const blank = (): Row => ({ role: "ENGINEER", pct: "" });
const filled = (r: Row) => !!(r.name?.trim() || r.email?.trim() || r.phone?.trim());
const withBlanks = (rows: Row[]) => {
  const used = rows.filter(filled);
  return [...used, ...Array.from({ length: Math.max(1, MIN_BLANKS - used.length) }, blank)];
};
const COLS = ["name", "email", "phone", "role", "pct", "projectRole"] as const;

export function TeamGrid({ program, mode, members, people, roles, projectRoles }: {
  program: string; mode: string; members: TeamMember[]; people: TeamPerson[]; roles: { value: string; label: string }[]; projectRoles: string[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [edits, setEdits] = useState<Record<string, { role?: string; pct?: string; phone?: string; projectRole?: string }>>({});
  const [rows, setRows] = useState<Row[]>(() => withBlanks([]));
  const [errs, setErrs] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string; errors: string[] } | null>(null);
  const [combo, setCombo] = useState<{ row: number; hi: number } | null>(null);

  const memberIds = useMemo(() => new Set(members.map((m) => m.userId)), [members]);
  const pool = useMemo(() => people.filter((p) => !(p.key.startsWith("u:") && memberIds.has(p.key.slice(2)))), [people, memberIds]);
  const roleOf = (t: string) => roles.find((r) => r.value === t.trim() || r.label.toLowerCase() === t.trim().toLowerCase())?.value;

  const memberEdits = Object.entries(edits).filter(([id, e]) => {
    const m = members.find((x) => x.userId === id);
    return m && ((e.role != null && e.role !== m.role) || (e.pct != null && e.pct !== m.pct) || (e.phone != null && e.phone.trim() !== m.phone) || (e.projectRole != null && e.projectRole !== m.projectRole));
  });
  const newRows = rows.map((r, i) => [r, i] as const).filter(([r]) => filled(r));
  const dirty = memberEdits.length > 0 || newRows.length > 0;

  const setRow = (i: number, patch: Partial<Row>) => {
    setRows((rs) => { const out = rs.map((r, j) => (j === i ? { ...r, ...patch } : r)); return out[out.length - 1] && filled(out[out.length - 1]) ? [...out, blank()] : out; });
    setErrs((e) => { if (!(i in e)) return e; const n = { ...e }; delete n[i]; return n; });
  };
  function pick(i: number, p: TeamPerson) {
    setRow(i, { _key: p.key, name: p.name, email: p.email, phone: p.phone, pct: String(Math.min(100, p.free)), _lockEmail: !!p.email, _lockPhone: !!p.phone, _free: p.free });
    setCombo(null);
    setTimeout(() => document.querySelector<HTMLElement>(`[data-tg="${i}:${p.email ? 3 : 1}"]`)?.focus(), 0);
  }
  const matches = (i: number) => {
    const r = rows[i];
    const q = r?.name?.trim().toLowerCase();
    if (!q || r._key) return [];
    const taken = new Set(rows.map((x, j) => (j !== i ? x._key : undefined)).filter(Boolean));
    return pool.filter((p) => !taken.has(p.key) && (p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q))).slice(0, 8);
  };
  // An email typed by hand that belongs to someone already in the master counts as that person.
  const known = (r: Row) => (r._key ? pool.find((p) => p.key === r._key) : r.email?.trim() ? pool.find((p) => p.email && p.email.toLowerCase() === r.email!.trim().toLowerCase()) : undefined);

  function onPaste(e: React.ClipboardEvent<HTMLInputElement>, i: number, c: number) {
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    let lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim()).map((l) => l.split("\t"));
    if (lines[0] && /^name$/i.test(lines[0][0]?.trim() ?? "") && c === 0) lines = lines.slice(1); // header row copied too
    setRows((rs) => {
      const out = [...rs];
      lines.forEach((cells, di) => {
        const r: Row = { ...(out[i + di] ?? blank()) };
        cells.forEach((v, dc) => {
          const k = COLS[c + dc];
          if (!k) return;
          if (k === "role") { const rv = roleOf(v); if (rv) { r.role = rv; r._roleSet = true; } }
          else if (k === "projectRole") { const pr = projectRoles.find((x) => x.toLowerCase() === v.trim().toLowerCase()); if (pr) r.projectRole = pr; }
          else if (k === "pct") r.pct = v.replace("%", "").trim();
          else r[k] = v.trim();
        });
        const hit = r.email ? pool.find((p) => p.email && p.email.toLowerCase() === r.email!.toLowerCase()) : undefined;
        if (hit) { r._key = hit.key; r._lockEmail = true; r._free = hit.free; if (!r.phone && hit.phone) { r.phone = hit.phone; r._lockPhone = true; } }
        out[i + di] = r;
      });
      return withBlanks(out);
    });
    setMsg({ ok: true, text: `${lines.length} pasted rows. Check them, then Save.`, errors: [] });
  }

  const save = useCallback((done?: (ok: boolean) => void) => {
    const send: TeamRow[] = [];
    const where: ({ member: string } | { row: number })[] = [];
    for (const [id, e] of memberEdits) { send.push({ userId: id, role: e.role, pct: e.pct, phone: e.phone, projectRole: e.projectRole }); where.push({ member: id }); }
    for (const [r, i] of newRows) { send.push({ key: r._key, name: r.name, email: r.email, phone: r.phone, role: r.role, projectRole: r.projectRole, pct: r.pct || String(Math.min(100, known(r)?.free ?? 100)) }); where.push({ row: i }); }
    if (!send.length) { done?.(true); return; }
    // check emails here first, so a typo never reaches the server
    const bad: Record<number, string> = {};
    for (const [r, i] of newRows) {
      if (!r.email?.trim()) bad[i] = "Email is needed.";
      else if (!EMAIL.test(r.email.trim())) bad[i] = "Enter a valid email address, like name@company.com.";
      else if (!r.name?.trim() && !known(r)) bad[i] = "Type the person's name.";
    }
    if (Object.keys(bad).length) {
      setErrs(bad);
      setMsg({ ok: false, text: `${Object.keys(bad).length} row${Object.keys(bad).length === 1 ? "" : "s"} to fix before saving.`, errors: [] });
      done?.(false);
      return;
    }
    start(async () => {
      const r = await saveTeam(program, send);
      const ok = new Set(r.done);
      const rowErr: Record<number, string> = {};
      r.errors.forEach((e) => { const n = Number(/^Row (\d+)/.exec(e)?.[1]) - 1; const w = where[n]; if (w && "row" in w) rowErr[w.row] = e.replace(/^Row \d+( \([^)]*\))?: /, ""); });
      const savedRows = new Set(where.flatMap((w, n) => ("row" in w && ok.has(n) ? [w.row] : [])));
      setRows((rs) => withBlanks(rs.filter((_, i) => !savedRows.has(i))));
      // keep the error against the row it belongs to after saved rows drop out
      const left = [...newRows.map(([, i]) => i)].filter((i) => !savedRows.has(i));
      setErrs(Object.fromEntries(left.map((i, k) => [k, rowErr[i]]).filter(([, v]) => v)));
      setEdits((es) => Object.fromEntries(Object.entries(es).filter(([id]) => { const n = where.findIndex((w) => "member" in w && w.member === id); return n >= 0 && !ok.has(n); })));
      const memberErrs = r.errors.filter((e) => { const n = Number(/^Row (\d+)/.exec(e)?.[1]) - 1; return where[n] && "member" in where[n]; })
        .map((e) => { const n = Number(/^Row (\d+)/.exec(e)?.[1]) - 1; const w = where[n] as { member: string }; return `${members.find((m) => m.userId === w.member)?.name}: ${e.replace(/^Row \d+( \([^)]*\))?: /, "")}`; });
      setMsg({ ok: r.ok && !r.errors.length, text: r.message, errors: memberErrs });
      router.refresh();
      done?.(r.ok && !r.errors.length);
    });
  }, [memberEdits, newRows, program, router, members]); // eslint-disable-line react-hooks/exhaustive-deps

  // The wizard's Save and Next (top and bottom of the step) save this grid through this event.
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });
  useEffect(() => {
    const on = (e: Event) => saveRef.current((e as CustomEvent<(ok: boolean) => void>).detail);
    window.addEventListener("pulse:grid-save", on);
    return () => window.removeEventListener("pulse:grid-save", on);
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function remove(m: TeamMember) {
    const fd = new FormData();
    fd.set("program", program); fd.set("mode", mode); fd.set("userId", m.userId);
    start(async () => { await removeMember(fd); });
  }
  function onKey(e: React.KeyboardEvent<HTMLElement>, i: number, c: number) {
    const go = (di: number) => { const el = document.querySelector<HTMLElement>(`[data-tg="${i + di}:${c}"]`); if (el) { e.preventDefault(); el.focus(); } };
    if (e.key === "Enter" || e.key === "ArrowDown") go(1); else if (e.key === "ArrowUp") go(-1);
  }

  const bar = (where: "top" | "bottom") => (
    <div className={`sg-bar team-bar ${where}`}>
      <button type="button" className="btn primary sg-save" onClick={() => save()} disabled={pending || !dirty} aria-busy={pending}>{pending ? "Saving…" : dirty ? "Save" : "Saved"}</button>
      <button type="button" className="btn" onClick={() => setRows((rs) => [...rs, ...Array.from({ length: 5 }, blank)])}>Add 5 Rows</button>
      {where === "top" && <HelpTip title="Team grid tips" align="left" items={[
        "Type a name to pick someone from the Resources master (their email fills in).",
        "For someone new, type the name and email: Save adds them to the master and to the program.",
        "Access Role is what they can do in Pulse; Project Role is what they do on this program (picking one suggests an Access Role).",
        "You can paste rows from Excel: Name, Email, Phone, Access Role, Allocation %, Project Role.",
      ]} />}
      <span className="small sg-state" role="status">{pending ? "Saving…" : dirty ? `${newRows.length + memberEdits.length} unsaved row${newRows.length + memberEdits.length === 1 ? "" : "s"}` : ""}</span>
    </div>
  );

  return (
    <div className="sg team-grid" data-dirty={dirty ? "true" : "false"}>
      {bar("top")}
      {msg && (
        <div className={`notice ${msg.ok ? "ok" : "err"}`}>{msg.text}
          {(msg.errors.length > 0 || Object.keys(errs).length > 0) && (
            <ul className="sg-errs">{msg.errors.map((e) => <li key={e}>{e}</li>)}
              {Object.entries(errs).map(([i, e]) => <li key={`r${i}`}>Row {members.length + Number(i) + 1}{rows[Number(i)]?.name ? ` (${rows[Number(i)].name})` : ""}: {e}</li>)}</ul>)}
        </div>)}
      <div className="table-scroll sg-scroll">
        <table className="sg-table">
          <thead><tr>
            <th className="sg-n">#</th>
            <th style={{ minWidth: 180 }}>Name<span className="req"> *</span></th>
            <th style={{ minWidth: 200 }}>Email<span className="req"> *</span></th>
            <th style={{ minWidth: 130 }}>Phone<small className="muted"> (optional)</small></th>
            <th style={{ minWidth: 160 }} title="What they can do in Pulse">Access Role<span className="req"> *</span></th>
            <th style={{ minWidth: 90 }} className="num">Alloc. %</th>
            <th style={{ minWidth: 170 }} title="What they do on this program (Admin › Masters › Project Roles)">Project Role</th>
            <th />
          </tr></thead>
          <tbody>
            {members.map((m, k) => {
              const e = edits[m.userId] ?? {};
              const set = (patch: typeof e) => setEdits((es) => ({ ...es, [m.userId]: { ...es[m.userId], ...patch } }));
              return (
                <tr key={m.userId} className="tg-member">
                  <td className="sg-n small muted">{k + 1}</td>
                  <td><input value={m.name} readOnly aria-label={`Name row ${k + 1}`} title="In the team. Remove the row to take them off." /></td>
                  <td><input value={m.email} readOnly aria-label={`Email of ${m.name}`} /></td>
                  <td><input value={e.phone ?? m.phone} readOnly={!!m.phone || !m.hasResource} placeholder={m.hasResource ? "" : "–"} aria-label={`Phone of ${m.name}`}
                    title={m.phone ? "Admin changes phone numbers in Admin › Contacts" : undefined} onChange={(ev) => set({ phone: ev.target.value })} /></td>
                  <td>{m.canRole
                    ? <select value={e.role ?? m.role} aria-label={`Role of ${m.name}`} onChange={(ev) => set({ role: ev.target.value })}>{roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}{!roles.some((r) => r.value === m.role) && <option value={m.role}>{m.roleLabel}</option>}</select>
                    : <input value={m.roleLabel} readOnly aria-label={`Role of ${m.name}`} title={m.you ? "You can't change your own role" : "You can't change this role"} />}</td>
                  <td><input className="num" inputMode="decimal" value={e.pct ?? m.pct} readOnly={!m.hasResource} placeholder={m.hasResource ? "" : "–"} aria-label={`Allocation of ${m.name}`}
                    title={m.hasResource ? undefined : "No Resources record, so no allocation"} onChange={(ev) => set({ pct: ev.target.value.replace(/[^0-9.]/g, "") })} /></td>
                  <td>{m.hasResource
                    ? <select value={e.projectRole ?? m.projectRole} aria-label={`Project Role of ${m.name}`} onChange={(ev) => set({ projectRole: ev.target.value })}>
                        <option value="">–</option>{projectRoles.map((x) => <option key={x} value={x}>{x}</option>)}{m.projectRole && !projectRoles.includes(m.projectRole) && <option value={m.projectRole}>{m.projectRole}</option>}</select>
                    : <input value="" readOnly placeholder="–" aria-label={`Project Role of ${m.name}`} title="No Resources record, so no allocation" />}</td>
                  <td className="sg-x">{m.canRemove && <button type="button" className="btn sm" onClick={() => remove(m)} disabled={pending} title={`Remove ${m.name} from the program`} aria-label={`Remove ${m.name}`}>✕</button>}{m.you && <span className="small muted">you</span>}</td>
                </tr>);
            })}
            {rows.map((r, i) => {
              const n = members.length + i + 1;
              const list = combo?.row === i ? matches(i) : [];
              const who = known(r);
              const err = errs[i];
              const isNew = filled(r) && !who && !!r.email?.trim();
              return (
                <tr key={`n${i}`} className={err ? "tg-bad" : ""}>
                  <td className="sg-n small muted" title={err ?? (isNew ? "New: added to the Resources master on Save" : undefined)}>{n}{filled(r) ? <span className="sg-new">{isNew ? "new" : "add"}</span> : null}</td>
                  <td className="combo">
                    <input data-tg={`${i}:0`} value={r.name ?? ""} autoComplete="off" placeholder={i === 0 && !members.length ? "Type a name" : ""} aria-label={`Name row ${n}`}
                      role="combobox" aria-controls={`tg-list-${i}`} aria-expanded={list.length > 0} aria-autocomplete="list"
                      onFocus={() => setCombo({ row: i, hi: 0 })} onBlur={() => setTimeout(() => setCombo((c) => (c?.row === i ? null : c)), 120)}
                      onChange={(ev) => { setCombo({ row: i, hi: 0 }); setRow(i, r._key ? { name: ev.target.value, _key: undefined, email: "", phone: "", pct: "", _lockEmail: false, _lockPhone: false, _free: undefined } : { name: ev.target.value }); }}
                      onPaste={(ev) => onPaste(ev, i, 0)}
                      onKeyDown={(ev) => {
                        if (list.length) {
                          if (ev.key === "ArrowDown") { ev.preventDefault(); setCombo({ row: i, hi: Math.min(list.length - 1, (combo?.hi ?? 0) + 1) }); return; }
                          if (ev.key === "ArrowUp") { ev.preventDefault(); setCombo({ row: i, hi: Math.max(0, (combo?.hi ?? 0) - 1) }); return; }
                          if (ev.key === "Enter" || ev.key === "Tab") { if (ev.key === "Enter") ev.preventDefault(); pick(i, list[combo?.hi ?? 0]); return; }
                          if (ev.key === "Escape") { setCombo(null); return; }
                        }
                        onKey(ev, i, 0);
                      }} />
                    {list.length > 0 && (
                      <ul className="combo-list" id={`tg-list-${i}`} role="listbox">
                        {list.map((p, k) => (
                          <li key={p.key} role="option" aria-selected={k === combo?.hi} className={k === combo?.hi ? "on" : ""}
                            onMouseDown={(ev) => { ev.preventDefault(); pick(i, p); }} onMouseEnter={() => setCombo({ row: i, hi: k })}>
                            <b>{p.name}</b>
                            <span className="small muted">{[p.email || "no email yet", p.designation, `${p.free}% free`].filter(Boolean).join(" · ")}</span>
                          </li>))}
                      </ul>)}
                  </td>
                  <td><input data-tg={`${i}:1`} type="email" value={r.email ?? ""} readOnly={r._lockEmail} aria-label={`Email row ${n}`} aria-invalid={!!err && /email/i.test(err)} placeholder={r._key && !r._lockEmail ? "No email in the master yet: type it" : ""}
                    onChange={(ev) => setRow(i, { email: ev.target.value })} onPaste={(ev) => onPaste(ev, i, 1)} onKeyDown={(ev) => onKey(ev, i, 1)} /></td>
                  <td><input data-tg={`${i}:2`} type="tel" value={r.phone ?? ""} readOnly={r._lockPhone} maxLength={30} aria-label={`Phone row ${n}`}
                    onChange={(ev) => setRow(i, { phone: ev.target.value })} onPaste={(ev) => onPaste(ev, i, 2)} onKeyDown={(ev) => onKey(ev, i, 2)} /></td>
                  <td><select data-tg={`${i}:3`} value={r.role ?? "ENGINEER"} aria-label={`Access Role row ${n}`} onChange={(ev) => setRow(i, { role: ev.target.value, _roleSet: true })}>
                    {roles.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></td>
                  <td><input data-tg={`${i}:4`} className="num" inputMode="decimal" value={r.pct ?? ""} placeholder={filled(r) ? String(Math.min(100, who?.free ?? 100)) : ""} aria-label={`Allocation row ${n}`}
                    onChange={(ev) => setRow(i, { pct: ev.target.value.replace(/[^0-9.]/g, "") })} onPaste={(ev) => onPaste(ev, i, 4)} onKeyDown={(ev) => onKey(ev, i, 4)} /></td>
                  <td><select data-tg={`${i}:5`} value={r.projectRole ?? ""} aria-label={`Project Role row ${n}`} onKeyDown={(ev) => onKey(ev, i, 5)}
                    onChange={(ev) => {
                      const pr = ev.target.value;
                      const s = suggestAccessRole(pr);
                      setRow(i, { projectRole: pr, ...(!r._roleSet && s && roles.some((o) => o.value === s) ? { role: s } : {}) });
                    }}>
                    <option value="">–</option>{projectRoles.map((x) => <option key={x} value={x}>{x}</option>)}</select></td>
                  <td className="sg-x">
                    {filled(r) && <button type="button" className="btn sm" title="Clear this row" onClick={() => setRows((rs) => withBlanks(rs.filter((_, j) => j !== i)))}>✕</button>}
                  </td>
                </tr>);
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
