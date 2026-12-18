import { requireUser } from "@/lib/auth";
import { teamOf } from "@/server/people/team";

export async function GET() {
  const user = await requireUser();
  return Response.json(await teamOf(user), { headers: { "cache-control": "no-store" } });
}
