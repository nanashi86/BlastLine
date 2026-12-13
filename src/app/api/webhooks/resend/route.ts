import { NextResponse } from "next/server";
import { getServices } from "@/lib/services";
import { applyResendEvent, verifyResendWebhook } from "@/lib/transports/resend-webhook";

/** Resend reports delivered, bounced, and complained events here. See the README to turn it on. */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhooks are not set up." }, { status: 503 });
  const payload = await request.text();
  try {
    const event = verifyResendWebhook(payload, request.headers, secret);
    applyResendEvent(event, getServices().store);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }
}
