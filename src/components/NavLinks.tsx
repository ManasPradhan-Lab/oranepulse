"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity, AlertTriangle, BarChart3, Briefcase, CalendarCheck, CalendarDays, CheckSquare, Clock, Database, FileCheck2, FileText,
  FolderKanban, GitPullRequestArrow, Hourglass, KeyRound, LayoutDashboard, Link2, ListChecks, type LucideIcon, Package,
  PieChart, Scale, Settings, ShieldCheck, Tag, Ticket, UserCog, Users,
} from "lucide-react";

export type NavLinkItem = { id: string; label: string; href: string; ready: boolean; owner?: string; count?: number };

// One icon per sidebar entry, shown alone when the sidebar is folded. Unknown ids fall back to a dot.
const ICON: Record<string, LucideIcon> = {
  mypulse: Activity, overview: LayoutDashboard, dashboards: LayoutDashboard, programs: FolderKanban, tasks: CheckSquare,
  requirements: FileCheck2, waiting: Hourglass, dependencies: Link2, risks: AlertTriangle, decisions: Scale,
  deliverables: Package, meetings: CalendarDays, documents: FileText, tags: Tag, tickets: Ticket, crs: GitPullRequestArrow,
  resources: Users, attendance: CalendarCheck, timesheets: Clock, hr: Briefcase, vault: KeyRound, pnl: PieChart,
  reports: BarChart3, access: ShieldCheck, admin: Settings, masters: Database, people: UserCog, log: ListChecks,
};

export function NavLinks({ items }: { items: NavLinkItem[] }) {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  return (
    <>
      {items.map((n) => {
        const Icon = ICON[n.id];
        const inner = (
          <>
            {Icon ? <Icon className="nav-ico" size={16} strokeWidth={1.75} aria-hidden /> : <span className="nav-ico dot" aria-hidden />}
            <span className="nav-label">{n.label}</span>
            {n.count != null && <span className="nav-count" aria-label={`${n.count} in this program`}>{n.count.toLocaleString()}</span>}
          </>
        );
        return n.ready ? (
          <Link key={n.id} href={n.href} className={on(n.href) ? "on" : ""} title={n.count != null ? `${n.label} (${n.count})` : n.label}>{inner}</Link>
        ) : (
          <span key={n.id} className="soon" title={`${n.label} (coming soon)`}>{inner}</span>
        );
      })}
    </>
  );
}
