import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadPrograms } from "@/server/insight/data";
import { ProgramTable } from "@/components/insight/blocks";

export const metadata = { title: "P&L · Orane Pulse" };

export default async function PnlIndex() {
  const user = await requireUser();
  const S = (await loadPrograms(user)).filter((s) => s.money);
  if (!S.length) redirect("/");
  if (S.length === 1) redirect(`/pnl/${S[0].p.code}`);
  return (
    <>
      <div className="crumbs">P&amp;L</div>
      <h1>P&amp;L</h1>
      <p className="muted">Pick a program. The <Link href="/dashboards/cfo">CFO dashboard</Link> shows all programs together.</p>
      <section className="widget"><ProgramTable S={S} money /></section>
    </>
  );
}
