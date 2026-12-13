import { NextResponse, type NextRequest } from "next/server";

/** Site-wide sign-in. Recipients still reach unsubscribe links and images. */
export function proxy(request: NextRequest) {
  // Recipients' inboxes load images, but only a signed-in user can upload one.
  if (request.method === "GET" && request.nextUrl.pathname.startsWith("/api/assets/")) return NextResponse.next();
  const expected = process.env.BASIC_AUTH;
  if (!expected) {
    // A forgotten password must not leave a hosted copy open to the internet.
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    return new NextResponse("Set BASIC_AUTH before running BlastLine in production.", { status: 503 });
  }
  const header = request.headers.get("authorization") ?? "";
  if (header === `Basic ${btoa(expected)}`) return NextResponse.next();
  return new NextResponse("Sign in required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="BlastLine"' },
  });
}

export const config = {
  matcher: ["/((?!api/unsubscribe|api/webhooks|api/health|unsubscribe|_next/static|favicon).*)"],
};
