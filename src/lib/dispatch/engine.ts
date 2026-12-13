import { getConfig, isLocalUrl } from "@/lib/config";
import { embedHostedImages } from "@/lib/email/compile";
import { applyMergeTags } from "@/lib/email/merge";
import { oneClickUnsubscribeUrl, unsubscribePageUrl } from "@/lib/email/unsubscribe";
import { SendFailure, type DeliveryResult, type EmailTransportService, type OutboundEmail } from "@/lib/transports";
import type { BlastRow, MessageRow, Store } from "@/lib/store";
import { RateLimiter, systemClock, type Clock } from "./rate-limiter";

export interface EngineOptions {
  store: Store;
  transport: EmailTransportService;
  /** chunked: nothing runs until runSlice is called. */
  mode?: "worker" | "chunked";
  limiter: RateLimiter;
  baseUrl: string;
  concurrency: number;
  maxAttempts: number;
  clock?: Clock;
  random?: () => number;
}

const MAX_BACKOFF_MS = 60_000;

const formatFrom = (name: string, email: string) => `"${name.replace(/["\\]/g, "")}" <${email}>`;

/** One recipient's finished email. Deterministic, so a retry produces the same payload. */
export function renderMessage(blast: BlastRow, message: MessageRow, baseUrl: string): OutboundEmail {
  const values = {
    FirstName: message.first_name,
    LastName: message.last_name,
    Company: message.company,
    UnsubscribeUrl: unsubscribePageUrl(baseUrl, message.email),
  };
  const oneClick = oneClickUnsubscribeUrl(baseUrl, message.email);
  return {
    from: formatFrom(blast.sender_name, blast.sender_email),
    to: message.email,
    subject: applyMergeTags(blast.subject, values, { html: false }),
    html: applyMergeTags(blast.compiled_html, values, { html: true }),
    text: applyMergeTags(blast.compiled_text, values, { html: false }),
    headers: {
      "List-Unsubscribe": `<${oneClick}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

/**
 * Sends queued blasts one at a time. All queue state lives in SQLite, so a
 * restart picks up where it left off without resending finished batches.
 */
export class DispatchEngine {
  private running: Promise<boolean> | null = null;
  private deadline: number | null = null;
  private readonly clock: Clock;
  private readonly random: () => number;

  constructor(private readonly options: EngineOptions) {
    this.clock = options.clock ?? systemClock;
    this.random = options.random ?? Math.random;
  }

  /** Starts the loop if it is idle. Safe to call as often as you like. */
  kick() {
    if (this.options.mode === "chunked") return Promise.resolve(false);
    return this.start();
  }

  /**
   * Sends for at most budgetMs, then returns true if work remains. Each call
   * fits inside one short request, which is how sending works on serverless hosts.
   */
  async runSlice(budgetMs: number) {
    if (this.running) return this.running;
    this.deadline = this.clock.now() + budgetMs;
    return this.start().finally(() => {
      this.deadline = null;
    });
  }

  private start() {
    this.running ??= this.drain().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async drain() {
    const { store } = this.options;
    for (let blast = store.nextQueuedBlast(); blast; blast = store.nextQueuedBlast()) {
      await this.runBlast(blast);
      if (this.outOfTime()) return Boolean(store.nextQueuedBlast());
    }
    return false;
  }

  private outOfTime() {
    return this.deadline !== null && this.clock.now() >= this.deadline;
  }

  private async runBlast(blast: BlastRow) {
    const { store, concurrency } = this.options;
    store.setBlastStatus(blast.id, "sending");
    const halt = { stopped: false };
    const workers = Array.from({ length: concurrency }, () => this.worker(blast, halt));
    await Promise.all(workers);

    const current = store.getBlast(blast.id);
    if (!current || current.status === "paused") return;
    if (current.status === "canceled") {
      store.cancelPending(blast.id);
      return;
    }
    if (this.outOfTime() && store.hasPending(blast.id)) {
      store.setBlastStatus(blast.id, "queued");
      return;
    }
    store.setBlastStatus(blast.id, "completed");
  }

  private shouldStop(blastId: string, halt: { stopped: boolean }) {
    if (halt.stopped || this.outOfTime()) return true;
    const status = this.options.store.getBlast(blastId)?.status;
    if (status !== "sending") {
      halt.stopped = true;
      return true;
    }
    return false;
  }

  private async worker(blast: BlastRow, halt: { stopped: boolean }) {
    const { store, baseUrl } = this.options;
    // Inboxes can't reach localhost, so a local send carries its images inside the message.
    const embedded = isLocalUrl(baseUrl) ? embedHostedImages(blast.compiled_html, baseUrl, store) : null;
    const prepared = embedded ? { ...blast, compiled_html: embedded.html } : blast;
    while (!this.shouldStop(blast.id, halt)) {
      const batch = store.claimBatch(blast.id);
      if (!batch) return;
      const emails = batch.messages.map((message) => {
        const email = renderMessage(prepared, message, baseUrl);
        return embedded?.images.length ? { ...email, inlineImages: embedded.images } : email;
      });
      const key = `${blast.id}/${blast.generation}/${batch.batchNo}`;
      try {
        const results = await this.sendWithRetry(emails, key, blast.id, halt);
        if (!results) {
          store.releaseBatch(blast.id, batch.batchNo);
          return;
        }
        store.recordResults(
          results.map((result, index) => ({
            id: batch.messages[index].id,
            ok: result.ok,
            providerId: result.ok ? result.providerId : undefined,
            error: result.ok ? undefined : result.error,
          })),
        );
      } catch (error) {
        // Nothing was sent for this batch, so its recipients stay queued for Resume.
        store.releaseBatch(blast.id, batch.batchNo);
        halt.stopped = true;
        const message = error instanceof Error ? error.message : "Sending stopped unexpectedly.";
        if (store.getBlast(blast.id)?.status === "sending") store.setBlastStatus(blast.id, "paused", message);
        return;
      }
    }
  }

  /** Returns null if the blast was stopped while this batch was waiting to retry. */
  private async sendWithRetry(emails: OutboundEmail[], key: string, blastId: string, halt: { stopped: boolean }) {
    const { transport, limiter, maxAttempts } = this.options;
    for (let attempt = 1; ; attempt += 1) {
      await limiter.acquire();
      try {
        return await transport.sendBatch(emails, { idempotencyKey: key });
      } catch (error) {
        const failure = error instanceof SendFailure ? error : new SendFailure(String(error), "retry");
        if (failure.action === "stop" || attempt >= maxAttempts) {
          throw new SendFailure(
            failure.action === "stop" ? failure.message : `Gave up after ${attempt} tries: ${failure.message}`,
            "stop",
          );
        }
        const backoff = Math.min(1000 * 2 ** (attempt - 1), MAX_BACKOFF_MS);
        const delay = failure.retryAfterMs ?? backoff + this.random() * 250;
        limiter.holdFor(delay);
        await this.clock.sleep(delay);
        if (this.shouldStop(blastId, halt)) return null;
      }
    }
  }
}

export type { DeliveryResult };

export function createEngine(store: Store, transport: EmailTransportService) {
  const config = getConfig();
  return new DispatchEngine({
    store,
    transport,
    mode: config.dispatchMode,
    limiter: new RateLimiter(config.batchDelayMs),
    baseUrl: config.publicBaseUrl,
    concurrency: config.concurrency,
    maxAttempts: config.maxAttempts,
  });
}
