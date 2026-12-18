// Which dashboards a person sees, in order; the first is their default (pulse-v1 dash.js vDash, ceo.js).
import type { Role } from "@prisma/client";
import { canSeeMoney } from "../permissions";

export type DashTab = "ceo-execution" | "ceo-financial" | "executive" | "portfolio" | "program" | "financial" | "cfo" | "module";
export const DASH_LABEL: Record<DashTab, string> = {
  "ceo-execution": "Execution", "ceo-financial": "Financial", executive: "Executive", portfolio: "Portfolio", program: "Program",
  financial: "Financial", cfo: "CFO", module: "Module Lead",
};

/** Tabs for a person: org role decides the set; program roles add Program/Module/Financial where they hold them. */
export function dashTabs(orgRole: Role, programRoles: Role[]): DashTab[] {
  const has = (r: Role) => orgRole === r || programRoles.includes(r);
  let t: DashTab[];
  switch (orgRole) {
    case "CEO": t = ["ceo-execution", "ceo-financial", "portfolio", "program", "cfo", "module"]; break;
    case "CFO": t = ["cfo", "executive", "portfolio", "program"]; break;
    case "ADMIN": t = ["executive", "portfolio", "program", "cfo", "module"]; break;
    case "PORTFOLIO_MGR": t = ["portfolio", "executive", "program", "cfo", "module"]; break;
    default: t = [];
  }
  if (!t.length) {
    if (has("PROGRAM_MGR")) t.push("program", "financial", "executive", "module");
    else if (has("DELIVERY_MGR")) t.push("program", "executive", "module");
    else if (has("MODULE_LEAD")) t.push("module", "program");
  }
  return t.filter((x) => !["cfo", "financial", "ceo-financial"].includes(x) || [orgRole, ...programRoles].some(canSeeMoney));
}
