// Live check for the Short Code box: is this code free, and is its format allowed?
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { codeFormatError, normCode } from "@/lib/programCode";

export async function GET(req: Request) {
  await requireUser();
  const url = new URL(req.url);
  const code = normCode(url.searchParams.get("code"));
  const current = normCode(url.searchParams.get("current"));
  if (current && code === current) return NextResponse.json({ ok: true, msg: "" });
  const bad = codeFormatError(code);
  if (bad) return NextResponse.json({ ok: false, msg: bad });
  const other = await db.program.findUnique({ where: { code }, select: { name: true, number: true } });
  if (other) return NextResponse.json({ ok: false, msg: `${code} is already used by ${other.number} ${other.name}.` });
  return NextResponse.json({ ok: true, msg: `${code} is free.` });
}
