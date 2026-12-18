import Link from "next/link";
import { AuthCard } from "@/components/AuthCard";
import { ROLE_LABEL, ALL_ROLES } from "@/lib/permissions";
import { requestAccess } from "../login/actions";

export const metadata = { title: "Request Access · Orane Pulse" };

// Org roles (CEO, CFO, Admin, HR) are set by Admin directly and cannot be requested.
const REQUESTABLE = ALL_ROLES.filter((r) => !["CEO", "CFO", "ADMIN", "HR_HEAD", "HR_EXEC", "PORTFOLIO_MGR"].includes(r));

export default async function RequestAccessPage({ searchParams }: { searchParams: Promise<{ sent?: string; e?: string; name?: string; email?: string }> }) {
  const { sent, e, name = "", email = "" } = await searchParams;
  if (sent)
    return (
      <AuthCard title="Request Sent">
        <p>Thanks. The program&apos;s Program Manager or an Admin will review it, and you will get an email when it is decided.</p>
        <p className="small links"><Link href="/login">Back to Sign In</Link></p>
      </AuthCard>
    );
  return (
    <AuthCard title="Request Access">
      {e && <p className="err">{e.slice(0, 160)}</p>}
      <form action={requestAccess}>
        <label>Full Name<input name="name" required defaultValue={name} autoComplete="name" /></label>
        <label>Work Email<input name="email" type="email" required defaultValue={email} autoComplete="email" /></label>
        <label>I Work For
          <select name="side" defaultValue="ORANE">
            <option value="ORANE">Orane</option>
            <option value="CUSTOMER">The Customer</option>
            <option value="CONTRACTOR">A Contractor</option>
          </select>
        </label>
        <label>Program Code<input name="program" required placeholder="e.g. EEP or 2001" /></label>
        <label>Role Wanted
          <select name="role" required defaultValue="ENGINEER">
            {REQUESTABLE.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
        <label>Reason<textarea name="reason" rows={3} maxLength={1000} /></label>
        <button className="btn primary" type="submit">Send Request</button>
      </form>
      <p className="small links"><Link href="/login">Back to Sign In</Link></p>
    </AuthCard>
  );
}
