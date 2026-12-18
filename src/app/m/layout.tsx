import Link from "next/link";
import Image from "next/image";
import { requireUser } from "@/lib/auth";
import { isCustomer } from "@/lib/permissions";
import { TabBar } from "@/components/mobile/TabBar";
import { isManager } from "@/server/mobile/data";
import "@/styles/mobile.css";

export const metadata = { title: "Pulse" };

// Mobile app (PWA, Manas 18 Dec: web app only, no APK). Installed from the browser; the manifest starts here.
export default async function MobileLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const cust = isCustomer(user.orgRole);
  const tabs = cust
    ? [{ href: "/m", label: "Today", icon: "☀" }, { href: "/m/pulse", label: "Progress", icon: "◔" }, { href: "/m/inbox", label: "Inbox", icon: "✉" }]
    : [
        { href: "/m", label: "Today", icon: "☀" },
        { href: "/m/tasks", label: "Tasks", icon: "☑" },
        { href: "/m/add", label: "Add", icon: "+" },
        { href: "/m/inbox", label: "Inbox", icon: "✉" },
        isManager(user) ? { href: "/m/pulse", label: "Pulse", icon: "◔" } : { href: "/timesheets", label: "Time", icon: "◷" },
      ];
  return (
    <div className="mb">
      <header className="mb-top">
        <Link href="/m" className="mb-brand"><Image src="/orane-logo.png" alt="Orane" width={84} height={20} priority /><b>Pulse</b></Link>
        <Link href="/" className="mb-desk">Desktop View</Link>
      </header>
      <main className="mb-main">{children}</main>
      <TabBar tabs={tabs} />
    </div>
  );
}
