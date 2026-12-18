import { requireUser } from "@/lib/auth";
import { toCsv } from "@/lib/people";
import { CANDIDATE_COLUMNS } from "@/server/people/import-columns";

export async function GET() {
  await requireUser();
  const sample = ["Ravi Sahu", "ravi.sahu@example.com", "+91 90000 00000", "SAP EWM Consultant", "EWM, RF, S/4", "Bhubaneswar", "6", "LinkedIn", "2001-REQ-003", ""];
  return new Response("\uFEFF" + toCsv([CANDIDATE_COLUMNS, sample]), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="candidates-template.csv"' },
  });
}
