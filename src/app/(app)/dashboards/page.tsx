import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { dashTabs } from "@/lib/insight/tabs";

export default async function Dashboards() {
  const user = await requireUser();
  const t = dashTabs(user.orgRole, user.memberships.map((m) => m.role));
  redirect(t.length ? `/dashboards/${t[0]}` : "/");
}
