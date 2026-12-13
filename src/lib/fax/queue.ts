import { systemClock, type Clock } from "@/lib/dispatch/rate-limiter";
import { SendFailure } from "@/lib/transports/types";
import type { CoverSheet } from "./document";
import type { FaxBlastRow, FaxStore } from "./store";
import type { FaxDocumentPayload, FaxOptions, FaxRecipient, FaxResult, FaxTransportService } from "./types";

export interface FaxQueueOptions {
  store: FaxStore;
  transport: FaxTransportService;
  waveDelayMs: number;
  maxAttempts: number;
  mode?: "worker" | "chunked";
  clock?: Clock;
}

const MAX_BACKOFF_MS = 60_000;

/**
 * Sends one wave at a time, pausing between them. Recipients and progress live
 * in SQLite and the PDF is passed by reference, so nothing large sits in memory
 * or in a request, whatever the size of the list.
 */
export class FaxQueue {
  private running: Promise<boolean> | null = null;
  private deadline: number | null = null;
  private readonly clock: Clock;

  constructor(private readonly options: FaxQueueOptions) {
    this.clock = options.clock ?? systemClock;
  }

  kick() {
    if (this.options.mode === "chunked") return Promise.resolve(false);
    return this.start();
  }

  /** Sends for at most budgetMs, then returns true if work remains. */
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

  private outOfTime() {
    return this.deadline !== null && this.clock.now() >= this.deadline;
  }

  private async drain() {
    const { store } = this.options;
    for (let blast = store.nextQueuedBlast(); blast; blast = store.nextQueuedBlast()) {
      await this.runBlast(blast);
      if (this.outOfTime()) return Boolean(store.nextQueuedBlast());
    }
    return false;
  }

  private documentFor(blast: FaxBlastRow): FaxDocumentPayload {
    const { store } = this.options;
    const info = store.getDocumentInfo(blast.document_id);
    return {
      documentId: blast.document_id,
      filename: info?.filename ?? "document.pdf",
      pdfPages: blast.pdf_pages,
      totalPages: blast.total_pages,
      coverSheet: blast.cover_json ? (JSON.parse(blast.cover_json) as CoverSheet) : null,
      loadPdf: async () => {
        const data = store.getDocumentData(blast.document_id);
        if (!data) throw new SendFailure("The PDF for this fax is missing.", "stop");
        return Buffer.from(data);
      },
    };
  }

  private async runBlast(blast: FaxBlastRow) {
    const { store, waveDelayMs } = this.options;
    store.setStatus(blast.id, "sending");
    const document = this.documentFor(blast);

    for (;;) {
      if (store.getBlast(blast.id)?.status !== "sending") break;
      if (this.outOfTime()) {
        store.setStatus(blast.id, "queued");
        return;
      }
      const wave = store.claimWave(blast.id);
      if (!wave) break;
      const options: FaxOptions = {
        callerId: blast.caller_id,
        fromName: blast.from_name,
        reference: blast.reference,
        campaign: blast.campaign_name,
        idempotencyKey: `${blast.id}/${blast.generation}/${wave.waveNo}`,
      };
      const recipients: FaxRecipient[] = wave.messages.map((message) => ({
        id: message.id,
        faxNumber: message.fax_number,
        attention: message.attention,
        firstName: message.first_name,
        facility: message.facility,
      }));
      try {
        const results = await this.sendWithRetry(recipients, document, options, blast.id);
        if (!results) {
          store.releaseWave(blast.id, wave.waveNo);
          break;
        }
        store.recordResults(results.map((result, index) => ({
          id: recipients[index].id,
          ok: result.ok,
          jobId: result.ok ? result.jobId : undefined,
          error: result.ok ? undefined : result.error,
        })));
      } catch (error) {
        // Nothing was accepted for this wave, so it stays queued for Resume.
        store.releaseWave(blast.id, wave.waveNo);
        if (store.getBlast(blast.id)?.status === "sending") {
          store.setStatus(blast.id, "paused", error instanceof Error ? error.message : "Sending stopped unexpectedly.");
        }
        return;
      }
      if (store.hasQueued(blast.id)) await this.clock.sleep(waveDelayMs);
    }

    const status = store.getBlast(blast.id)?.status;
    if (status === "canceled") store.cancelQueued(blast.id);
    else if (status === "sending") store.setStatus(blast.id, "completed");
  }

  private async sendWithRetry(recipients: FaxRecipient[], document: FaxDocumentPayload, options: FaxOptions, blastId: string): Promise<FaxResult[] | null> {
    const { transport, store, maxAttempts } = this.options;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const { results } = await transport.sendFaxBatch(recipients, document, options);
        return results;
      } catch (error) {
        const failure = error instanceof SendFailure ? error : new SendFailure(String(error), "retry");
        if (failure.action === "stop" || attempt >= maxAttempts) {
          throw new SendFailure(failure.action === "stop" ? failure.message : `Gave up after ${attempt} tries: ${failure.message}`, "stop");
        }
        await this.clock.sleep(failure.retryAfterMs ?? Math.min(1000 * 2 ** (attempt - 1), MAX_BACKOFF_MS));
        if (store.getBlast(blastId)?.status !== "sending") return null;
      }
    }
  }
}
