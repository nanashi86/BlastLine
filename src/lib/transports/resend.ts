import { Resend } from "resend";
import { SANDBOX_RECIPIENT_MESSAGE } from "./messages";
import type { BatchOptions, DeliveryEvent, DeliveryResult, EmailTransportService, OutboundEmail } from "./types";
import { SendFailure } from "./types";

/** Resend's batch endpoint takes at most 100 emails per call. */
const RESEND_MAX_BATCH = 100;

/** Stays under the rate limit when emails with embedded images can't use the batch endpoint. */
const INDIVIDUAL_SEND_GAP_MS = 150;

const STOP_MESSAGES: Record<string, string> = {
  daily_quota_exceeded: "Your Resend daily sending quota is used up. Resume tomorrow or upgrade your plan.",
  monthly_quota_exceeded: "Your Resend monthly sending quota is used up. Upgrade your plan to continue.",
  invalid_api_key: "Resend rejected the API key. Check RESEND_API_KEY.",
  missing_api_key: "RESEND_API_KEY is missing.",
  restricted_api_key: "This Resend API key is not allowed to send email.",
  invalid_from_address: "Resend rejected the sender address. Use the sandbox address or one on a verified domain.",
};

const isSandboxRestriction = (message: string) => /testing emails|own email address/i.test(message);
const isUnverifiedDomain = (message: string) => /domain.*not verified|verify (a|your) domain/i.test(message);

const LAST_EVENTS: Record<string, DeliveryEvent> = {
  delivered: "delivered",
  opened: "delivered",
  clicked: "delivered",
  bounced: "bounced",
  complained: "complained",
  failed: "rejected",
  suppressed: "rejected",
  canceled: "rejected",
};

function retryAfterMs(headers: Record<string, string> | null) {
  const seconds = Number(headers?.["retry-after"]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

interface ResendError {
  name: string;
  message: string;
  statusCode: number | null;
}

function toFailure(error: ResendError, headers: Record<string, string> | null) {
  if (isSandboxRestriction(error.message)) return new SendFailure(SANDBOX_RECIPIENT_MESSAGE, "stop");
  if (isUnverifiedDomain(error.message)) {
    return new SendFailure("That sender's domain isn't verified in Resend. Use the Resend sandbox address or verify the domain.", "stop");
  }
  const stop = STOP_MESSAGES[error.name];
  if (stop) return new SendFailure(stop, "stop");
  const status = error.statusCode ?? 0;
  const retryable = status === 0 || status === 429 || status >= 500 || error.name === "concurrent_idempotent_requests";
  return new SendFailure(error.message, retryable ? "retry" : "stop", retryAfterMs(headers));
}

export class ResendTransport implements EmailTransportService {
  readonly id = "resend";
  readonly maxBatchSize = RESEND_MAX_BATCH;
  private readonly client: Resend;

  constructor(apiKey: string) {
    this.client = new Resend(apiKey);
  }

  async getDeliveryStatus(providerId: string) {
    const { data, error, headers } = await this.client.emails.get(providerId);
    if (error) throw toFailure(error, headers);
    return LAST_EVENTS[data.last_event] ?? null;
  }

  sendBatch(emails: OutboundEmail[], options: BatchOptions): Promise<DeliveryResult[]> {
    // Resend's batch endpoint doesn't accept attachments, so embedded images go one at a time.
    return emails.some((email) => email.inlineImages?.length)
      ? this.sendIndividually(emails, options)
      : this.sendAsBatch(emails, options);
  }

  private async sendAsBatch(emails: OutboundEmail[], { idempotencyKey }: BatchOptions): Promise<DeliveryResult[]> {
    const { data, error, headers } = await this.client.batch.send(
      emails.map(({ inlineImages: _unused, ...email }) => email),
      {
        // Permissive: one bad address is reported on its own and does not sink the other 99.
        batchValidation: "permissive",
        idempotencyKey,
      },
    );
    if (error) throw toFailure(error, headers);

    const failures = new Map((data.errors ?? []).map((e) => [e.index, e.message]));
    if (failures.size === emails.length && [...failures.values()].every(isSandboxRestriction)) {
      throw new SendFailure(SANDBOX_RECIPIENT_MESSAGE, "stop");
    }
    const ids = data.data.values();
    return emails.map((_email, index) => {
      const failure = failures.get(index);
      if (failure) return { ok: false, error: isSandboxRestriction(failure) ? SANDBOX_RECIPIENT_MESSAGE : failure };
      const created = ids.next().value;
      return created
        ? { ok: true, providerId: created.id }
        : { ok: false, error: "Resend did not return an id for this email" };
    });
  }

  private async sendIndividually(emails: OutboundEmail[], { idempotencyKey }: BatchOptions) {
    const results: DeliveryResult[] = [];
    for (const [index, { inlineImages, ...email }] of emails.entries()) {
      const { data, error, headers } = await this.client.emails.send(
        {
          ...email,
          attachments: inlineImages?.map((image) => ({
            content: image.content,
            filename: image.filename,
            contentType: image.mime,
            contentId: image.contentId,
          })),
        },
        { idempotencyKey: `${idempotencyKey}/${index}` },
      );
      if (error) {
        const failure = toFailure(error, headers);
        // A problem with the account stops everything. A problem with one address doesn't.
        if (failure.action === "retry" || STOP_MESSAGES[error.name]) throw failure;
        results.push({ ok: false, error: failure.message });
      } else {
        results.push({ ok: true, providerId: data.id });
      }
      if (index < emails.length - 1) await new Promise((resolve) => setTimeout(resolve, INDIVIDUAL_SEND_GAP_MS));
    }
    return results;
  }
}
