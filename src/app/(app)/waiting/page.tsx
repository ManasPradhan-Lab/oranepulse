import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isCustomer } from "@/lib/permissions";
import { waitingOnCustomer } from "@/server/insight/waiting";
import { WaitingTable } from "@/components/insight/CustomerOverview";

export const metadata = { title: "Waiting On You · Orane Pulse" };

export default async function WaitingPage({ searchParams }: { searchParams: Promise<{ mine?: string }> }) {
  const user = await requireUser();
  if (!isCustomer(user.orgRole)) redirect("/");
  const { mine } = await searchParams;
  const w = await waitingOnCustomer(user, new Date(), mine === "1");
  return (
    <>
      <div className="crumbs">Waiting On You</div>
      <h1>Waiting On You</h1>
      <nav className="tabs"><a href="/waiting" className={mine ? "" : "on"}>Everything for My Organization</a><a href="/waiting?mine=1" className={mine ? "on" : ""}>Only Mine</a></nav>
      <WaitingTable w={w} limit={500} />
    </>
  );
}
