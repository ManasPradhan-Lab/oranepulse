import { Tabs } from "./Bits";

/** Tabs of the Tickets area. Setup and Email Notifications are internal only. */
export function TicketTabs({ on, customer, config }: { on: string; customer: boolean; config: boolean }) {
  const items: [string, string][] = [
    ["/tickets", "All Tickets"], ["/tickets?tab=uat", "UAT Issues"],
    ...(customer ? [["/tickets?tab=mine", "Raised by Me"]] as [string, string][] : [["/tickets?tab=mine", "Assigned to Me"]] as [string, string][]),
    ...(!customer ? [["/tickets/setup", "Contracts, SLA and Escalation"]] as [string, string][] : []),
    ...(config ? [["/tickets/emails", "Email Notifications"]] as [string, string][] : []),
  ];
  return <Tabs items={items} on={on} />;
}
