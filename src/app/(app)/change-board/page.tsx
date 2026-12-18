import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canSeeMoney } from "@/lib/permissions";
import { programsFor } from "@/server/ams/data";
import { totalsOf } from "@/server/ams/cr-data";
import { BOARD_COLUMNS, BILLING_LABEL, canRaiseCr, LIVE, PIPELINE, SOURCE_LABEL, STAGE_LABEL, STAGE_TONE, type Stage } from "@/server/ams/change-board";
import { fmtMoney } from "@/server/ams/money";
import { Flash, ImportBox, Ref, Tabs } from "@/components/ams/Bits";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Change Board · Orane Pulse" };

export default async function ChangeBoardPage({ searchParams }: { searchParams: Promise<{ view?: string; program?: string; e?: string; msg?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  const progs = await programsFor(user, "CHANGE_REQUESTS");
  if (!progs.length) return <><h1>Change Board</h1><p className="muted">You have no program where change requests are visible to your role.</p></>;
  const ids = sp.program && progs.some((p) => p.id === sp.program) ? [sp.program] : progs.map((p) => p.id);
  const crs = await db.changeRequest.findMany({ where: { programId: { in: ids } }, include: { program: true, efforts: true }, orderBy: { ref: "desc" } });
  const roleOf = new Map(progs.map((p) => [p.id, p.role]));
  const rows = crs.map((c) => ({ c, x: totalsOf(c) }));
  const money = progs.some((p) => canSeeMoney(p.role));
  const raise = progs.some((p) => canRaiseCr(p.role));
  const list = sp.view === "list";
  // Money tiles sum one currency at a time; mixed-currency portfolios show the first program's currency only.
  const cur = progs.find((p) => ids.includes(p.id))?.currency ?? "USD";
  const same = rows.filter(({ c }) => c.program.currency === cur);
  const sum = (st: Stage[]) => same.filter(({ c }) => st.includes(c.stage as Stage)).reduce((a, { x }) => a + x.price, 0);
  const base = `/change-board?${sp.program ? `program=${sp.program}&` : ""}`;

  return (
    <>
      <div className="crumbs">Change Board</div>
      <h1>Change Board</h1>
      <Tabs items={[[`${base}view=board`, "Board"], [`${base}view=list`, "Register"], ...(money ? [["/change-board/rates", "Rate Card"]] as [string, string][] : [])]} on={list ? `${base}view=list` : `${base}view=board`} />
      <Flash e={sp.e} msg={sp.msg} />
      <div className="tiles">
        <div className="tile"><label>In Approval</label><b>{rows.filter(({ c }) => PIPELINE.includes(c.stage as Stage)).length}</b><span>Pipeline {fmtMoney(sum(PIPELINE), cur)}</span></div>
        <div className="tile"><label>Approved and Live</label><b>{rows.filter(({ c }) => LIVE.includes(c.stage as Stage)).length}</b><span>{fmtMoney(sum(LIVE), cur)} added to contracts</span></div>
        <div className="tile"><label>Awaiting Customer</label><b>{rows.filter(({ c }) => ["CUSTOMER_APPROVAL", "CUSTOMER_ACCEPTANCE"].includes(c.stage)).length}</b><span>Approval or acceptance</span></div>
        <div className="tile"><label>Invoiced</label><b>{fmtMoney(same.filter(({ c }) => c.invoiceNo).reduce((a, { c }) => a + Number(c.invoiceAmount ?? 0), 0), cur)}</b><span>From CRs</span></div>
      </div>
      <div className="toolbar">
        <form method="get" className="toolbar" style={{ margin: 0 }}>
        <input type="hidden" name="view" value={list ? "list" : "board"} />
        {progs.length > 1 && (
          <select name="program" defaultValue={sp.program ?? ""} aria-label="Program"><option value="">Program: All</option>{progs.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.code}</option>)}</select>
        )}
        {progs.length > 1 && <button className="btn">Filter</button>}
        </form>
        <span className="sp" />
        {money && <ImportBox kind="crs" />}
        {raise && <Link className="btn primary" href="/change-board/new">+ {progs.every((p) => p.role.startsWith("CUST_")) ? "Request a Change" : "Raise CR"}</Link>}
      </div>

      {!list ? (
        <div className="board">
          {BOARD_COLUMNS.map(([label, stages]) => {
            const col = rows.filter(({ c }) => stages.includes(c.stage as Stage));
            return (
              <div key={label} className="col">
                <header><span>{label}</span><span>{col.length}</span></header>
                {col.map(({ c, x }) => (
                  <Link key={c.id} href={`/change-board/${c.ref}`} className="card">
                    <Ref r={c.ref} /> <span className={`loz ${STAGE_TONE[c.stage as Stage]}`}>{STAGE_LABEL[c.stage as Stage]}</span>
                    <div className="t">{c.title}</div>
                    <div className="muted small">{c.program.code} · {SOURCE_LABEL[c.source] ?? c.source}{c.sourceRef ? ` ${c.sourceRef}` : ""}</div>
                    <div className="small">{x.price ? fmtMoney(x.price, c.program.currency) : BILLING_LABEL[c.billing]}{x.hours ? ` · ${x.hours} h` : ""}{c.scheduleImpactDays ? ` · +${c.scheduleImpactDays} d` : ""}</div>
                  </Link>
                ))}
                {!col.length && <p className="muted small">None</p>}
              </div>
            );
          })}
        </div>
      ) : (
        <section className="widget">
          <table>
            <thead><tr><th>ID</th><th>Change</th><th>Program</th><th>Source</th><th>Stage</th><th>Billing</th><th>Hours</th><th>Price</th>{money && <th>Margin</th>}<th>Raised</th></tr></thead>
            <tbody>
              {rows.map(({ c, x }) => (
                <tr key={c.id} className="click">
                  <td><Link href={`/change-board/${c.ref}`}><Ref r={c.ref} /></Link></td>
                  <td><Link href={`/change-board/${c.ref}`}>{c.title}</Link></td>
                  <td>{c.program.code}</td>
                  <td className="small">{SOURCE_LABEL[c.source] ?? c.source}{c.sourceRef ? ` ${c.sourceRef}` : ""}</td>
                  <td><span className={`loz ${STAGE_TONE[c.stage as Stage]}`}>{STAGE_LABEL[c.stage as Stage]}</span></td>
                  <td className="small">{BILLING_LABEL[c.billing]}</td>
                  <td>{x.hours || "–"}</td>
                  <td>{fmtMoney(x.price, c.program.currency)}</td>
                  {money && <td>{canSeeMoney(roleOf.get(c.programId)!) && x.margin != null ? `${x.margin}%` : "–"}</td>}
                  <td className="small">{formatDate(c.createdAt)}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={10} className="muted">No change requests yet.</td></tr>}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
