import type { BatchOptions, DeliveryEvent, DeliveryResult, EmailTransportService, OutboundEmail } from "./types";

/** Local development transport. Accepts everything, delivers nothing. */
export class MockTransport implements EmailTransportService {
  readonly id = "mock";
  readonly maxBatchSize = 100;
  readonly sent: OutboundEmail[] = [];

  constructor(
    private readonly options: { latencyMs?: number; retain?: number } = {},
  ) {}

  async getDeliveryStatus(): Promise<DeliveryEvent> {
    return "delivered";
  }

  async sendBatch(emails: OutboundEmail[], { idempotencyKey }: BatchOptions): Promise<DeliveryResult[]> {
    await new Promise((resolve) => setTimeout(resolve, this.options.latencyMs ?? 60));
    const retain = this.options.retain ?? 0;
    if (retain > 0) this.sent.push(...emails.slice(0, Math.max(0, retain - this.sent.length)));
    return emails.map((email, index) => {
      // A reserved domain gives you a way to see per-recipient failures in the UI.
      if (email.to.endsWith("@bounce.test")) return { ok: false, error: "Mock rejection for @bounce.test" };
      return { ok: true, providerId: `mock-${idempotencyKey}-${index}` };
    });
  }
}
