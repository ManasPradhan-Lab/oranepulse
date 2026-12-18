// SLA sweep for a scheduler (cron): POST with "Authorization: Bearer $CRON_SECRET". Sends at-risk, escalation and
// breach emails once each. Ticket lists also run it for their programs when they open.
import { runSlaSweep } from "@/server/ams/sweep";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("CRON_SECRET is not set", { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  return Response.json(await runSlaSweep());
}
