import { requireUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";

export async function GET() {
  await requireUser();
  const csv = toCsv([
    ["Name", "Email", "Org Role", "Title", "Program Code", "Program Role"],
    ["Tarun Bedi", "tarun.bedi@orane.example", "Engineer", "ABAP Developer", "EEP", "Engineer"],
    ["Meron Alemu", "meron.alemu@eep.example", "Customer Resource", "Finance Key User", "EEP", "Customer Resource"],
  ]);
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="users-template.csv"' } });
}
