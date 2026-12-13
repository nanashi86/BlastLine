import type { CoverSheet } from "./document";

export interface FaxRecipient {
  id: number;
  /** Always E.164, such as +12145550100. */
  faxNumber: string;
  attention: string;
  firstName: string;
  facility: string;
}

/**
 * Describes the document without carrying it. A batch passes this small object
 * around, and a provider calls loadPdf only if it needs the bytes.
 */
export interface FaxDocumentPayload {
  documentId: string;
  filename: string;
  pdfPages: number;
  /** Pages each recipient receives, including the cover. */
  totalPages: number;
  coverSheet: CoverSheet | null;
  loadPdf(): Promise<Buffer>;
}

export interface FaxOptions {
  callerId: string;
  fromName: string;
  reference: string;
  campaign: string | null;
  /** Stable across retries of the same wave so a retry can never double-send. */
  idempotencyKey: string;
}

export type FaxResult = { ok: true; jobId: string } | { ok: false; error: string };

export interface FaxBatchResult {
  /** One result per recipient, in input order. */
  results: FaxResult[];
  acceptedFaxes: number;
  acceptedPages: number;
}

/**
 * The only thing the app knows about sending faxes. To add a provider,
 * implement this and register it in transports/index.ts. No UI or queue changes.
 * Throw SendFailure if the whole call failed.
 */
export interface FaxTransportService {
  readonly id: string;
  /** The queue never puts more recipients than this in one wave. */
  readonly maxBatchSize: number;
  /** A reason this provider can't send yet, or null when it's ready. */
  setupProblem(): string | null;
  sendFaxBatch(recipients: FaxRecipient[], document: FaxDocumentPayload, options: FaxOptions): Promise<FaxBatchResult>;
}
