import { NextResponse, type NextRequest } from "next/server";

// The outer family gateway needs browser-managed HTTP authentication. The
// shared offline document must render without an app session or preferences.
export function proxy(request: NextRequest) {
  if (request.method !== "GET" || request.headers.get("x-forte-warm") !== "1") {
    return NextResponse.next();
  }

  const headers = new Headers(request.headers);
  headers.delete("cookie");
  headers.delete("authorization");
  headers.delete("proxy-authorization");
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("X-Forte-Offline-Shell", "1");
  return response;
}

export const config = { matcher: "/offline-app" };
