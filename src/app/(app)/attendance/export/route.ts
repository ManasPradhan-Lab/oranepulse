// Attendance Register download (CSV, opens in Excel), same scope and filters as the screen.
import { requireUser } from "@/lib/auth";
import { isCustomer } from "@/lib/permissions";
import { toCsv } from "@/lib/people";
import { buildRegister, registerTable } from "@/server/people/register";

export async function GET(req: Request) {
  const user = await requireUser();
  if (isCustomer(user.orgRole)) return new Response("Not allowed", { status: 403 });
  const u = new URL(req.url).searchParams;
  const g = (k: string) => u.get(k) || undefined;
  const r = await buildRegister(user, g("m"), { programId: g("p"), streamId: g("s"), moduleId: g("mod"), q: g("q") });
  return new Response("\uFEFF" + toCsv(registerTable(r)), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="attendance-${r.month}.csv"` },
  });
}
