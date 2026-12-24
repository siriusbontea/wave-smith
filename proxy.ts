/**
 * proxy.ts — runs before every request (Next.js 16's name for middleware).
 *
 * One job: refuse requests that do not come from this computer's own
 * Wavesmith page. The rules and the reasons live in lib/security/local-only.ts.
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { checkLocalRequest } from "@/lib/security/local-only";

export function proxy(request: NextRequest) {
  const verdict = checkLocalRequest({
    method: request.method,
    pathname: request.nextUrl.pathname,
    host: request.headers.get("host"),
    origin: request.headers.get("origin"),
    secFetchSite: request.headers.get("sec-fetch-site"),
  });
  if (verdict.ok) return NextResponse.next();
  return NextResponse.json({ error: verdict.reason }, { status: 403 });
}

export const config = {
  // Static assets carry no data and no actions; skip them to keep page loads lean.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
