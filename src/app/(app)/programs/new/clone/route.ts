// New Program › "Or Clone an Existing Program": sends the picked program to its Clone screen.
import { NextResponse } from "next/server";

export function GET(req: Request) {
  const url = new URL(req.url);
  const from = url.searchParams.get("from")?.trim();
  return NextResponse.redirect(new URL(from ? `/programs/${encodeURIComponent(from)}/clone` : "/programs/new", url));
}
