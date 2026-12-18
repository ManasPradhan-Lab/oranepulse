// Downloadable import templates (CSV, opens in Excel): header row + one sample row. Signed-in users only (proxy).
import { TEMPLATES, toCsv } from "@/server/ams/csv";

export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const t = TEMPLATES[(await params).kind];
  if (!t) return new Response("Unknown template", { status: 404 });
  return new Response(toCsv([t.head, t.sample]), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${t.file}"` },
  });
}
