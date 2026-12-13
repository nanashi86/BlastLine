import type { FaxBatchResult, FaxDocumentPayload, FaxOptions, FaxRecipient, FaxResult, FaxTransportService } from "../types";

/** Simulates a fax provider. Nothing is transmitted. */
export class MockFaxTransport implements FaxTransportService {
  readonly id = "mock";
  readonly maxBatchSize = 500;

  constructor(private readonly options: { latencyMs?: number; log?: (line: string) => void } = {}) {}

  setupProblem() {
    return null;
  }

  async sendFaxBatch(recipients: FaxRecipient[], document: FaxDocumentPayload, options: FaxOptions): Promise<FaxBatchResult> {
    await new Promise((resolve) => setTimeout(resolve, this.options.latencyMs ?? 40));
    const results: FaxResult[] = recipients.map((recipient, index) =>
      // Numbers ending in 0000 are refused on purpose, so failures can be seen in the UI.
      recipient.faxNumber.endsWith("0000")
        ? { ok: false, error: "Mock provider refused this number" }
        : { ok: true, jobId: `mockfax-${options.idempotencyKey}-${index}` },
    );
    const acceptedFaxes = results.filter((result) => result.ok).length;
    const acceptedPages = acceptedFaxes * document.totalPages;
    const log = this.options.log ?? ((line: string) => console.log(line));
    log(`[mock fax] ${options.idempotencyKey}: ${acceptedFaxes} of ${recipients.length} faxes accepted, ${acceptedPages} pages, from ${options.callerId}`);
    return { results, acceptedFaxes, acceptedPages };
  }
}
