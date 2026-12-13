import { Resend } from "resend";
import type { WebhookEventPayload } from "resend";
import type { Store } from "@/lib/store";
import type { DeliveryEvent } from "./types";

const EVENTS: Record<string, DeliveryEvent> = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.failed": "rejected",
  "email.suppressed": "rejected",
};

/** Throws if the signature doesn't prove this came from Resend. */
export function verifyResendWebhook(payload: string, headers: Headers, webhookSecret: string) {
  return new Resend("unused-for-verification").webhooks.verify({
    payload,
    webhookSecret,
    headers: {
      id: headers.get("svix-id") ?? "",
      timestamp: headers.get("svix-timestamp") ?? "",
      signature: headers.get("svix-signature") ?? "",
    },
  });
}

function bounceDetail(event: WebhookEventPayload) {
  if (event.type !== "email.bounced") return undefined;
  const { message, type, subType } = event.data.bounce;
  return [type, subType].filter(Boolean).join(" / ") + (message ? `: ${message}` : "");
}

export function applyResendEvent(event: WebhookEventPayload, store: Store) {
  const delivery = EVENTS[event.type];
  if (!delivery || !("email_id" in event.data)) return false;
  return store.recordDelivery(event.data.email_id, delivery, bounceDetail(event));
}
