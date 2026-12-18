// Download Template for the delivery registers' imports (.xlsx with a Notes sheet).
import { requireUser } from "@/lib/auth";
import { buildTemplate } from "@/lib/tabular";
import { TEMPLATES } from "@/server/delivery/columns";

export async function GET(_req: Request, ctx: { params: Promise<{ kind: string }> }) {
  await requireUser();
  const t = TEMPLATES[(await ctx.params).kind];
  if (!t) return new Response("Not found", { status: 404 });
  const buf = await buildTemplate(t.title, t.columns);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="Pulse ${t.title} Template.xlsx"`,
    },
  });
}
