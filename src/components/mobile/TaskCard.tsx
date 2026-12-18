import Link from "next/link";
import { formatDate } from "@/lib/dates";
import type { MobileTask } from "@/server/mobile/data";

export function TaskCard({ t }: { t: MobileTask }) {
  const late = t.bucket === "OVERDUE";
  return (
    <Link href={`/m/t/${encodeURIComponent(t.id)}`} className={`mb-card ${late ? "late" : ""}`}>
      <div className="t">{t.title}</div>
      <div className="s">
        <span>{t.ref}</span><span>{t.program} · {t.module}</span>
        {t.plannedEnd && <span style={late ? { color: "var(--r)" } : undefined}>Due {formatDate(t.plannedEnd)}</span>}
        <span>{Math.round(t.pct * 100)}%</span>
        {t.waiting && <span className="loz risk">Waiting</span>}
      </div>
    </Link>
  );
}
