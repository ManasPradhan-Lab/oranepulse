// One-time, additive backfill for "every resource is a user" (Manas 19 Dec). Back up the database first.
//   npm run db:backfill-people
// Links resources to existing accounts by email, makes OTP-only accounts for resources that have an email, and makes a
// resource record for every account that has none. Nothing is deleted and no email is invented: resources with no email
// are listed here and in Admin › Users › Resources Without a Login.
import { PrismaClient } from "@prisma/client";
import { syncAllPeople } from "../src/lib/personSync";

const db = new PrismaClient();
(async () => {
  const before = { users: await db.user.count(), resources: await db.resource.count() };
  const rep = await syncAllPeople(db);
  const after = { users: await db.user.count(), resources: await db.resource.count() };
  await db.auditLog.create({ data: { action: "PEOPLE_MATCHED", entity: "User", detail: { via: "backfill script", before, after, usersCreated: rep.usersCreated, resourcesCreated: rep.resourcesCreated, linked: rep.linked, missingEmail: rep.missingEmail.length, problems: rep.problems } } });
  console.log(`Before: ${before.users} users, ${before.resources} resources. After: ${after.users} users, ${after.resources} resources.`);
  console.log(`Logins created ${rep.usersCreated}, resource records created ${rep.resourcesCreated}, linked by email ${rep.linked}.`);
  if (rep.problems.length) console.log("Check:\n  " + rep.problems.join("\n  "));
  if (rep.missingEmail.length) console.log(`${rep.missingEmail.length} resources have no email yet (no login until one is added):\n  ` + rep.missingEmail.map((r) => `${r.name} (${r.id})`).join("\n  "));
  await db.$disconnect();
})().catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
