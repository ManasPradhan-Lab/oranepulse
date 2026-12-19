import Image from "next/image";
import Link from "next/link";
import type { CurrentUser } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/permissions";
import { photoUrl } from "@/lib/photo";
import { navFor } from "@/modules/registry";
import { NavLinks } from "./NavLinks";
import { TeamButton } from "./people/TeamButton";
import { db } from "@/lib/db";
import { AskPulse } from "./m6/AskPulse";
import "@/styles/m6.css";
import { InsightTools } from "./insight/Insight";
import { cookies } from "next/headers";
import { SideToggle } from "./ShellPrefs";
import { SIDE_COOKIE, THEME_COOKIE } from "@/lib/prefs";
import { StatusBar } from "./StatusBar";
import { SortableTables } from "./SortableTables";
import { UnsavedGuard } from "./UnsavedGuard";
import { canExportLists } from "@/lib/listExport";
import { APP_VERSION } from "@/lib/version";
import { ProgramSwitcher } from "./ProgramSwitcher";
import { navCounts } from "@/server/programs/navCounts";
import { accessScope } from "@/lib/permissions";
import { Suspense } from "react";

const initials = (n: string) => n.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export async function Shell({ user, children }: { user: CurrentUser; children: React.ReactNode }) {
  const unread = await db.notification.count({ where: { userId: user.id, readAt: null } }); // M6 bell
  const nav = navFor(user.orgRole, user.memberships.map((m) => m.role)).map(({ id, label, href, ready }) => ({ id, label, href, ready }));
  const jar = await cookies();
  const folded = jar.get(SIDE_COOKIE)?.value === "folded"; // open by default
  const theme = jar.get(THEME_COOKIE)?.value ?? "default";
  const counts = user.focusProgramId ? await navCounts(user.focusProgramId) : null; // sidebar counts for the picked program
  const access = accessScope(user);
  // Closed programs leave the switcher (Manas 19 Dec), except the one picked now (opened from Programs › Closed).
  const switchable = await db.program.findMany({
    where: { ...(access === "ALL" ? {} : { id: { in: access } }), OR: [{ closedAt: null }, ...(user.focusProgramId ? [{ id: user.focusProgramId }] : [])] }, orderBy: { number: "asc" },
    select: { code: true, number: true, name: true, closedAt: true },
  });
  return (
    <div className={folded ? "app folded" : "app"}>
      <header className="top">
        <Link href="/" className="brand">
          <Image src="/orane-logo.png" alt="Orane" width={108} height={26} priority />
          <span className="brand-sep" />
          <b>Pulse</b>
        </Link>
        {switchable.length > 1 && (
          <Suspense fallback={null}>
            <ProgramSwitcher current={user.focusProgramCode} programs={switchable.map((p) => ({ code: p.code, number: p.number, name: p.name, closed: !!p.closedAt }))} />
          </Suspense>
        )}
        <InsightTools user={user} readyHrefs={nav.filter((n) => n.ready).map((n) => n.href)} />
        <div className="top-right">
          <Link href="/notifications" className="bell" title="Notifications" aria-label={`Notifications, ${unread} unread`}>🔔{unread > 0 && <b>{unread > 99 ? "99+" : unread}</b>}</Link>
          {!user.orgRole.startsWith("CUST_") && <TeamButton />}
          <Link href="/profile" className="who" title="My Profile: photo, phone, location and today's status">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {user.photoKey ? <img src={photoUrl(user)!} alt="" className="avatar" /> : <span className="avatar">{initials(user.name)}</span>}
            <span>
              {user.name}
              <small>{ROLE_LABEL[user.orgRole]}</small>
            </span>
          </Link>
          <form action="/api/logout" method="post">
            <button className="btn">Sign Out</button>
          </form>
        </div>
      </header>
      <nav className="side">
        <SideToggle initialFolded={folded} />
        <NavLinks items={nav.map((n) => ({ ...n, count: counts?.[n.id] }))} />
      </nav>
      <main className="page">{children}</main>
      <StatusBar version={APP_VERSION} theme={theme} />
      <AskPulse />
      <SortableTables canExport={canExportLists(user)} />
      <UnsavedGuard />
    </div>
  );
}

export function Rag({ r }: { r: "G" | "A" | "R" | "N" }) {
  const label = { G: "On Track", A: "At Risk", R: "Off Track", N: "Not Started" }[r];
  return <span className={`ball ${r}`} title={label} aria-label={label} />;
}

export function Lozenge({ s }: { s: string }) {
  const cls = s === "COMPLETE" ? "done" : s === "IN_PROGRESS" ? "prog" : s === "LATE" ? "late" : s === "ON_HOLD" ? "risk" : "todo";
  return <span className={`loz ${cls}`}>{s.replace("_", " ")}</span>;
}

export function Bar({ actual, expected }: { actual: number; expected: number }) {
  return (
    <span className="bar" title={`Actual ${Math.round(actual * 100)}% · Expected ${Math.round(expected * 100)}%`}>
      <i style={{ width: `${Math.min(100, actual * 100)}%` }} />
      <em style={{ left: `${Math.min(100, expected * 100)}%` }} />
    </span>
  );
}
