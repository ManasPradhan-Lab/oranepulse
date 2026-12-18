import Image from "next/image";
import Link from "next/link";
import type { CurrentUser } from "@/lib/auth";
import { ROLE_LABEL, isCustomer } from "@/lib/permissions";

const NAV = [
  ["MyPulse", "/"], ["Dashboards", "/dashboards"], ["Programs", "/programs"], ["Tasks", "/tasks"],
  ["Requirements", "/requirements"], ["Meetings", "/meetings"], ["Documents", "/documents"], ["Tickets", "/tickets"],
  ["Resources", "/resources"], ["Reports", "/reports"], ["Admin", "/admin"],
];
const CUST_NAV = [["Overview", "/"], ["Programs", "/programs"], ["Waiting On You", "/waiting"], ["UAT Issues", "/tickets"], ["Meetings", "/meetings"], ["Documents", "/documents"]];
const READY = new Set(["/", "/programs"]);

const initials = (n: string) => n.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export function Shell({ user, children }: { user: CurrentUser; children: React.ReactNode }) {
  const nav = isCustomer(user.orgRole) ? CUST_NAV : NAV;
  return (
    <div className="app">
      <header className="top">
        <Link href="/" className="brand">
          <Image src="/orane-logo.png" alt="Orane" width={108} height={26} priority />
          <span className="brand-sep" />
          <b>Pulse</b>
        </Link>
        <input className="search" placeholder="Search Everything (⌘K)" aria-label="Search" />
        <div className="top-right">
          <span className="who">
            <span className="avatar">{initials(user.name)}</span>
            <span>
              {user.name}
              <small>{ROLE_LABEL[user.orgRole]}</small>
            </span>
          </span>
          <form action="/api/logout" method="post">
            <button className="btn">Sign Out</button>
          </form>
        </div>
      </header>
      <nav className="side">
        {nav.map(([label, href]) =>
          READY.has(href) ? (
            <Link key={href + label} href={href}>{label}</Link>
          ) : (
            <span key={href + label} className="soon" title="Being ported from the prototype">{label}</span>
          ),
        )}
      </nav>
      <main className="page">{children}</main>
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
