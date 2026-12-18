"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

type Tab = { href: string; label: string; icon: string };

export function TabBar({ tabs }: { tabs: Tab[] }) {
  const path = usePathname();
  const on = (h: string) => (h === "/m" ? path === "/m" : path.startsWith(h));
  return (
    <nav className="mb-tabs" aria-label="Mobile">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} className={`${on(t.href) ? "on" : ""} ${t.href === "/m/add" ? "add" : ""}`} aria-current={on(t.href) ? "page" : undefined}>
          <span className="mb-ic" aria-hidden>{t.icon}</span><span>{t.label}</span>
        </Link>
      ))}
    </nav>
  );
}
