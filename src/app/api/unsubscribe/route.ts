import { NextResponse } from "next/server";
import { readUnsubscribeToken } from "@/lib/email/unsubscribe";
import { getServices } from "@/lib/services";

/**
 * Handles both the confirmation form and the one-click POST mail clients send
 * for List-Unsubscribe-Post. GET does nothing, because link scanners follow links.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("t") ?? "";
  const email = readUnsubscribeToken(token);
  if (!email) return new NextResponse("This link is not valid.", { status: 400 });
  getServices().store.suppress(email, "unsubscribed");
  return NextResponse.redirect(new URL("/unsubscribe?done=1", url), 303);
}
