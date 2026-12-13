import { SendEmailCommand, type SESv2Client } from "@aws-sdk/client-sesv2";
import { RateLimiter, systemClock, type Clock } from "@/lib/dispatch/rate-limiter";
import type { BatchOptions, DeliveryResult, EmailTransportService, OutboundEmail } from "./types";
import { SendFailure } from "./types";

/**
 * SES has no batch call for fully personalized emails, so each one is its own
 * request. A small batch limits how much a crash can repeat, because SES, unlike
 * Resend, has no idempotency key: a batch cut off by a crash can resend its
 * already-sent emails when the queue recovers.
 */
const SES_MAX_BATCH = 50;
const THROTTLE_RETRIES = 4;

const STOP_MESSAGES: Record<string, string> = {
  AccountSuspendedException: "Amazon SES has suspended sending on this account.",
  SendingPausedException: "Sending is paused on this Amazon SES account.",
  MailFromDomainNotVerifiedException: "Amazon SES hasn't verified this sender's MAIL FROM domain.",
  LimitExceededException: "The Amazon SES daily sending limit is used up. Resume tomorrow or ask AWS for a higher limit.",
  CredentialsProviderError: "BlastLine can't find AWS credentials. Check AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.",
  UnrecognizedClientException: "AWS rejected these credentials. Check AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.",
  InvalidClientTokenId: "AWS rejected these credentials. Check AWS_ACCESS_KEY_ID.",
  SignatureDoesNotMatch: "AWS rejected these credentials. Check AWS_SECRET_ACCESS_KEY.",
  AccessDeniedException: "These AWS credentials aren't allowed to send through SES.",
  AccessDenied: "These AWS credentials aren't allowed to send through SES.",
  NotFoundException: "Amazon SES hasn't verified this sender. Use an address on a verified domain.",
};

/** Problems with one email. Everything else is about the account or the connection. */
const RECIPIENT_ERRORS = new Set(["MessageRejected", "BadRequestException"]);
const isThrottle = (name: string) => name === "TooManyRequestsException" || name === "ThrottlingException";

const errorName = (error: unknown) => (error instanceof Error ? error.name : "Error");
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : "Amazon SES couldn't send this email.");

export interface SesOptions {
  client: Pick<SESv2Client, "send">;
  /** The maximum send rate on your SES account, in emails per second. */
  maxPerSecond: number;
  configurationSet?: string;
  clock?: Clock;
}

export class SesTransport implements EmailTransportService {
  readonly id = "ses";
  readonly maxBatchSize = SES_MAX_BATCH;
  /** Shared across queue workers, so the account-wide rate holds whatever the concurrency. */
  private readonly limiter: RateLimiter;
  private readonly clock: Clock;

  constructor(private readonly options: SesOptions) {
    this.clock = options.clock ?? systemClock;
    this.limiter = new RateLimiter(1000 / options.maxPerSecond, this.clock);
  }

  private command(email: OutboundEmail) {
    return new SendEmailCommand({
      FromEmailAddress: email.from,
      Destination: { ToAddresses: [email.to] },
      ReplyToAddresses: email.replyTo ? [email.replyTo] : undefined,
      ConfigurationSetName: this.options.configurationSet,
      Content: {
        Simple: {
          Subject: { Data: email.subject, Charset: "UTF-8" },
          Body: { Html: { Data: email.html, Charset: "UTF-8" }, Text: { Data: email.text, Charset: "UTF-8" } },
          Headers: Object.entries(email.headers ?? {}).map(([Name, Value]) => ({ Name, Value })),
          Attachments: email.inlineImages?.map((image) => ({
            RawContent: Buffer.from(image.content, "base64"),
            FileName: image.filename,
            ContentType: image.mime,
            ContentDisposition: "INLINE" as const,
            ContentId: image.contentId,
          })),
        },
      },
    });
  }

  private async sendOne(email: OutboundEmail) {
    for (let attempt = 0; ; attempt += 1) {
      await this.limiter.acquire();
      try {
        const { MessageId } = await this.options.client.send(this.command(email));
        return MessageId ?? "";
      } catch (error) {
        if (!isThrottle(errorName(error)) || attempt >= THROTTLE_RETRIES) throw error;
        const wait = 1000 * 2 ** attempt;
        this.limiter.holdFor(wait);
        await this.clock.sleep(wait);
      }
    }
  }

  async sendBatch(emails: OutboundEmail[], _options: BatchOptions): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];
    let accepted = false;
    for (const email of emails) {
      try {
        const providerId = await this.sendOne(email);
        accepted = true;
        results.push({ ok: true, providerId });
      } catch (error) {
        const name = errorName(error);
        if (RECIPIENT_ERRORS.has(name)) {
          results.push({ ok: false, error: errorMessage(error) });
          continue;
        }
        const stop = STOP_MESSAGES[name];
        const message = stop ?? errorMessage(error);
        // Throwing would resend the whole batch, so anything already accepted must be kept.
        if (accepted) {
          while (results.length < emails.length) results.push({ ok: false, error: `Not sent: ${message}` });
          return results;
        }
        throw new SendFailure(message, stop ? "stop" : "retry");
      }
    }
    return results;
  }
}
