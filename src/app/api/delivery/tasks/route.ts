// Task search for the search-to-link pickers (dependencies, Gaps). Only programs the user may open; Plan view needed.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canOpenProgram, canView, roleIn } from "@/lib/permissions";

export async function GET(req: Request) {
  const user = await requireUser();
  const u = new URL(req.url);
  const programId = u.searchParams.get("program") ?? "";
  const q = (u.searchParams.get("q") ?? "").trim().slice(0, 80);
  const role = canOpenProgram(user, programId) ? roleIn(user, programId) : null;
  if (!role || !canView(role, "PLAN") || q.length < 2) return NextResponse.json([]);
  const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
  const tasks = await db.task.findMany({
    where: {
      kind: "TASK", module: { stream: { programId } },
      AND: words.map((w) => ({ OR: [{ ref: { contains: w, mode: "insensitive" as const } }, { title: { contains: w, mode: "insensitive" as const } }] })),
    },
    select: { id: true, ref: true, title: true, module: { select: { code: true } } },
    orderBy: { sortOrder: "asc" }, take: 20,
  });
  return NextResponse.json(tasks.map((t) => ({ id: t.id, ref: t.ref, title: t.title.slice(0, 120), module: t.module.code })));
}
