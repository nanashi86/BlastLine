export interface InlineImage {
  contentId: string;
  filename: string;
  mime: string;
  /** Base64 file content. */
  content: string;
}

export interface OutboundEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
  /** Images embedded in the message itself. Used for test sends from a local computer. */
  inlineImages?: InlineImage[];
}

export type DeliveryResult = { ok: true; providerId: string } | { ok: false; error: string };

/** What happened after the provider accepted an email. */
export type DeliveryEvent = "delivered" | "bounced" | "complained" | "rejected";

export interface BatchOptions {
  /** Stable across retries of the same batch so a retry can never double-send. */
  idempotencyKey: string;
}

/**
 * The only thing the app knows about sending email. To add Microsoft Graph or
 * Amazon SES, implement this interface and register it in ./index.ts. The UI,
 * templates, and queue don't change.
 */
export interface EmailTransportService {
  readonly id: string;
  /** The queue never puts more than this many emails in one sendBatch call. */
  readonly maxBatchSize: number;
  /** Returns one result per email, in input order. Throws SendFailure if the whole call failed. */
  sendBatch(emails: OutboundEmail[], options: BatchOptions): Promise<DeliveryResult[]>;
  /** Optional: looks up one email's outcome. Null means there's no final outcome yet. */
  getDeliveryStatus?(providerId: string): Promise<DeliveryEvent | null>;
}

export class SendFailure extends Error {
  constructor(
    message: string,
    /** retry: try this batch again. stop: pause the blast, because a retry cannot help. */
    readonly action: "retry" | "stop",
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "SendFailure";
  }
}
