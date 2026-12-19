import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { dashTabs, DASH_LABEL, type DashTab } from "@/lib/insight/tabs";
import { loadPrograms } from "@/server/insight/data";
import { Tabs } from "@/components/insight/blocks";
import { Executive } from "@/components/insight/dash/Executive";
import { Portfolio } from "@/components/insight/dash/Portfolio";
import { ProgramDash } from "@/components/insight/dash/Program";
import { ModuleDash } from "@/components/insight/dash/Module";
import { Cfo } from "@/components/insight/dash/Cfo";
import { CeoExecution, CeoFinancial } from "@/components/insight/dash/Ceo";

export const metadata = { title: "Dashboards · Orane Pulse" };
type SP = { p?: string; m?: string; period?: string };

export default async function DashboardTab({ params, searchParams }: { params: Promise<{ tab: string }>; searchParams: Promise<SP> }) {
  const { tab } = await params;
  const sp = await searchParams;
  const user = await requireUser();
  if (!sp.p && user.focusProgramCode) sp.p = user.focusProgramCode; // top-bar program switcher
  const tabs = dashTabs(user.orgRole, user.memberships.map((m) => m.role));
  if (!tabs.length) redirect("/");
  if (!(tab in DASH_LABEL)) notFound();
  if (!tabs.includes(tab as DashTab)) redirect(`/dashboards/${tabs[0]}`);
  if (tab === "financial") {
    const pm = user.memberships.find((m) => m.role === "PROGRAM_MGR");
    const stats = await loadPrograms(user);
    const code = sp.p ?? stats.find((s) => s.p.id === pm?.programId && s.money)?.p.code ?? stats.find((s) => s.money)?.p.code;
    redirect(code ? `/pnl/${code}` : "/pnl");
  }
  const S = await loadPrograms(user);
  const items = tabs.map((t) => ({ id: t, label: DASH_LABEL[t], href: `/dashboards/${t}` }));
  const body = {
    executive: () => <Executive S={S} />,
    portfolio: () => <Portfolio S={S} />,
    program: () => <ProgramDash S={S} code={sp.p} user={user} />,
    module: () => <ModuleDash S={S} code={sp.p} mod={sp.m} user={user} />,
    cfo: () => <Cfo S={S} period={sp.period} />,
    "ceo-execution": () => <CeoExecution S={S} />,
    "ceo-financial": () => <CeoFinancial S={S} period={sp.period} />,
  }[tab as Exclude<DashTab, "financial">];
  return (
    <>
      <div className="crumbs">Dashboards › {DASH_LABEL[tab as DashTab]}</div>
      <h1>Dashboards</h1>
      <Tabs items={items} on={tab} />
      {body()}
    </>
  );
}
