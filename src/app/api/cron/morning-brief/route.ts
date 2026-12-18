// Morning brief for a scheduler (cron, e.g. 08:00 local on weekdays): POST with "Authorization: Bearer $CRON_SECRET".
import { sendMorningBriefs } from "@/server/mobile/brief";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("CRON_SECRET is not set", { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  return Response.json(await sendMorningBriefs());
}
