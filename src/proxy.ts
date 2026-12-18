// Sends anyone without a valid session to /login. Fine-grained permission checks happen on the server in each page.
import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/session";

export async function proxy(req: NextRequest) {
  const s = await readSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!s) {
    const url = new URL("/login", req.url);
    if (req.nextUrl.pathname !== "/") url.searchParams.set("next", req.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!login|request-access|api/health|api/ams/inbound|api/ams/sweep|api/cron|_next/static|_next/image|favicon.ico|icon.png|icon-192.png|icon-512.png|icon-maskable.png|apple-touch-icon.png|offline.html|orane-logo.png|manifest.webmanifest|sw.js).*)"],
};
