import { requireUser } from "@/lib/auth";
import { toCsv } from "@/lib/people";
import { RESOURCE_COLUMNS } from "@/server/people/import-columns";

export async function GET() {
  await requireUser();
  const sample = ["RES-900", "Asha Verma", "asha.verma@orane.example", "Regular", "SAP MM Consultant", "Office", "2001", "MM", "100", "umar@pulse.local", "2026-12-01", "ORN-1042", "40", "+91 98450 12345", "Senior Consultant", "No"]; // General Management: Organization (or Yes), Project, No, or blank
  return new Response("\uFEFF" + toCsv([RESOURCE_COLUMNS, sample]), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="resources-template.csv"' },
  });
}
