"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavLinkItem = { id: string; label: string; href: string; ready: boolean; owner?: string };

export function NavLinks({ items }: { items: NavLinkItem[] }) {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  return (
    <>
      {items.map((n) =>
        n.ready ? (
          <Link key={n.id} href={n.href} className={on(n.href) ? "on" : ""}>{n.label}</Link>
        ) : (
          <span key={n.id} className="soon" title="Being ported from the prototype">{n.label}</span>
        ),
      )}
    </>
  );
}
