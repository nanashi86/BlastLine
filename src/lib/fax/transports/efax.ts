import { SendFailure } from "@/lib/transports/types";
import type { FaxBatchResult, FaxDocumentPayload, FaxOptions, FaxRecipient, FaxTransportService } from "../types";
import { applyFaxTags } from "../document";

export interface EfaxConfig {
  apiUrl: string;
  apiToken: string;
}

/**
 * Skeleton for eFax Corporate. buildPayload shapes the request, and send() is
 * where the real call goes. Field names must be matched to your eFax Corporate
 * API contract before use, because that contract comes with your account.
 */
export class EfaxCorporateTransport implements FaxTransportService {
  readonly id = "efax";
  readonly maxBatchSize = 100;

  constructor(private readonly config: EfaxConfig) {}

  setupProblem() {
    return "The eFax Corporate connection isn't finished yet. Set FAX_PROVIDER=mock, or complete EfaxCorporateTransport.";
  }

  buildPayload(recipients: FaxRecipient[], document: FaxDocumentPayload, options: FaxOptions) {
    return {
      caller_id: options.callerId,
      sender_name: options.fromName,
      subject: options.reference,
      client_reference: options.idempotencyKey,
      document_id: document.documentId,
      page_count: document.totalPages,
      destinations: recipients.map((recipient) => ({
        fax_number: recipient.faxNumber,
        attention: document.coverSheet ? applyFaxTags(document.coverSheet.attention, recipient) : recipient.attention,
        company: recipient.facility,
      })),
    };
  }

  async sendFaxBatch(recipients: FaxRecipient[], document: FaxDocumentPayload, options: FaxOptions): Promise<FaxBatchResult> {
    this.buildPayload(recipients, document, options);
    // TODO: POST to this.config.apiUrl with this.config.apiToken and map the response to FaxResult[].
    throw new SendFailure(this.setupProblem(), "stop");
  }
}
