import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { search } from "@/server/insight/search";

export async function GET(req: Request) {
  const user = await requireUser();
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return NextResponse.json(await search(user, q));
}
