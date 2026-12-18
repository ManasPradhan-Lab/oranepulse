import "server-only";
// Morning brief push (mobile): one alert per person with open work, sent by a scheduler at the morning hour.
// Customers get theirs as "waiting on you" counts. Quiet if there is nothing to say.
import { db } from "@/lib/db";
import { notifyUser, pushConfigured } from "@/lib/push";
import { briefTextPure as briefText } from "@/lib/mobileBrief";
import { meetingsToday, myWork } from "./data";

export async function sendMorningBriefs(now = new Date()) {
  if (!pushConfigured()) return { sent: 0, skipped: "push not configured" };
  const people = await db.user.findMany({ where: { active: true, pushTokens: { some: {} } }, include: { memberships: true } });
  let sent = 0;
  for (const p of people) {
    const u = p;
    const work = await myWork(u, now);
    const meetings = await meetingsToday(u, now);
    const text = briefText({
      overdue: work.filter((t) => t.bucket === "OVERDUE").length,
      today: work.filter((t) => t.bucket === "TODAY").length,
      meetings: meetings.length,
      waiting: work.filter((t) => t.waiting).length,
    });
    if (!text) continue;
    await notifyUser(u.id, { title: `Good morning, ${u.name.split(" ")[0]}`, body: text, url: "/m" });
    sent++;
  }
  return { sent, people: people.length };
}
