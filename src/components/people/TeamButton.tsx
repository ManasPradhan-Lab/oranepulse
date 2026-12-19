"use client";
// Team button in the top bar (Manas, 18 Dec): opens the Team pane with each teammate's attendance today
// (office, home icon for WFH, leave icon, client site, absent) and a green dot when they are on Pulse now.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { noEmailCls, NO_EMAIL_TITLE } from "@/lib/people";

type Mate = { id: string; name: string; role: string; boss: boolean; status: string; online: boolean; phone?: string; email?: string };
const STATUS: Record<string, { icon: string; label: string; color: string }> = {
  WFO: { icon: "🏢", label: "In Office", color: "#22a06b" },
  WFH: { icon: "🏠", label: "Working From Home", color: "#0c66e4" },
  CS: { icon: "📍", label: "At Client Site", color: "#1d7f8c" },
  L: { icon: "🌴", label: "On Leave", color: "#6e5dc6" },
  HL: { icon: "🌗", label: "Half-Day Leave", color: "#a54800" },
  A: { icon: "⛔", label: "Absent", color: "#c9372c" },
  "": { icon: "·", label: "Not Marked Yet", color: "#8590a2" },
};

export function TeamButton() {
  const [open, setOpen] = useState(false);
  const [team, setTeam] = useState<Mate[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(() => { fetch("/api/team").then((r) => (r.ok ? r.json() : [])).then(setTeam).catch(() => setTeam([])); }, []);

  useEffect(() => {
    const ping = () => { if (document.visibilityState === "visible") fetch("/api/presence", { method: "POST" }).catch(() => {}); };
    ping();
    const t = setInterval(ping, 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!open) return;
    load();
    const t = setInterval(load, 60_000);
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { clearInterval(t); document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open, load]);

  const on = team?.filter((m) => m.online).length ?? 0;
  const count = (k: string) => team?.filter((m) => m.status === k).length ?? 0;
  return (
    <div className="teamw" ref={box}>
      <button type="button" className="btn teambtn" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)} title="Your team today">
        👥 Team{team && on > 0 && <span className="teamon">{on}</span>}
      </button>
      {open && (
        <div className="teampane" role="dialog" aria-label="Team">
          <header>
            <b>Team Today</b>
            <span className="muted small">{team ? `${on} on Pulse · ${count("WFO") + count("CS")} office · ${count("WFH")} WFH · ${count("L") + count("HL")} leave` : "Loading…"}</span>
          </header>
          <ul>
            {team?.map((m) => {
              const s = STATUS[m.status] ?? STATUS[""];
              return (
                <li key={m.id}>
                  <span className={`pdot${m.online ? " on" : ""}`} title={m.online ? "On Pulse now" : "Not on Pulse"} aria-label={m.online ? "On Pulse now" : "Offline"} />
                  <span className="tname">
                    <a href={`/resources/${encodeURIComponent(m.id)}`} className={noEmailCls(m.email)} title={m.email ? undefined : NO_EMAIL_TITLE}>{m.name}</a>{m.boss && <em> · People Manager</em>}
                    <small>
                      {[m.role && <span key="r">{m.role}</span>,
                        m.phone && <a key="p" href={`tel:${m.phone.replace(/[^+\d]/g, "")}`} title={`Call ${m.name}`}>📞 {m.phone}</a>,
                        m.email && <a key="e" href={`mailto:${m.email}`} title={`Email ${m.name}`}>✉️ {m.email}</a>,
                      ].filter(Boolean).reduce<ReactNode[]>((acc, x, i) => (i ? [...acc, " · ", x] : [x]), [])}
                    </small>
                  </span>
                  <span className="tstat" title={s.label} style={{ color: s.color }}><span aria-hidden>{s.icon}</span> {s.label}</span>
                </li>
              );
            })}
            {team && !team.length && <li className="muted small" style={{ padding: 10, display: "block" }}>No team found. Your People Manager or Program Manager links you to a module in Resources.</li>}
          </ul>
          <footer><a href="/attendance">Attendance Register</a> · <a href="/attendance?tab=out">Who&apos;s Out Today</a></footer>
        </div>
      )}
    </div>
  );
}
