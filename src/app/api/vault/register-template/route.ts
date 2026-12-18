import { requireUser } from "@/lib/auth";
import { REGISTER_TEMPLATE } from "@/server/vault/rules";

export async function GET() {
  await requireUser();
  return new Response(REGISTER_TEMPLATE, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="team-access-register-template.csv"' } });
}
