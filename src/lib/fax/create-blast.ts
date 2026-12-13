import { z } from "zod";
import { resolveCountdownTags } from "@/lib/countdown";
import { getDb } from "@/lib/db";
import { sendTimeZone } from "@/lib/settings";
import { AttributionStore } from "@/lib/salesforce/attribution-runner";
import { getServices } from "@/lib/services";
import { getFaxConfig } from "./config";
import { coverSheetSchema, totalFaxPages, unknownFaxTags } from "./document";
import { buildFaxRecipients, normalizeFaxNumber } from "./numbers";

export const faxBlastSchema = z.object({
  callerId: z.string(),
  fromName: z.string().trim().min(1, "Add a From Name."),
  reference: z.string().trim().min(1, "Add a fax reference."),
  campaignName: z.string().trim().optional(),
  /** Optional link to a Salesforce Campaign. Members get "Sent" written back once the send finishes. */
  salesforceCampaignId: z.string().trim().regex(/^701[a-zA-Z0-9]{8,15}$/, "That isn't a Salesforce Campaign id.").optional().or(z.literal("").transform(() => undefined)),
  sourceLabel: z.string().trim().optional(),
  documentId: z.string().min(1, "Add a PDF."),
  includeCover: z.boolean(),
  cover: coverSheetSchema,
  table: z.object({ columns: z.array(z.string()), rows: z.array(z.record(z.string(), z.string())) }),
  mapping: z.object({
    fax: z.string().nullable(),
    attention: z.string().nullable(),
    firstName: z.string().nullable(),
    facility: z.string().nullable(),
  }),
});

export type FaxBlastInput = z.infer<typeof faxBlastSchema>;

export class FaxRejected extends Error {}

/** Everything that can be checked before the audience is known. Scheduling runs this too. */
export function validateFaxBlast(input: FaxBlastInput) {
  const { fax } = getServices();
  const setup = fax.transport.setupProblem();
  if (setup) throw new FaxRejected(setup);

  const callerId = normalizeFaxNumber(input.callerId);
  if (!callerId.ok) throw new FaxRejected("Enter a valid Caller ID / Sender Fax number.");
  const document = fax.store.getDocumentInfo(input.documentId);
  if (!document) throw new FaxRejected("That PDF is no longer available. Upload it again.");
  if (input.includeCover) {
    const unknown = unknownFaxTags(`${input.cover.attention} ${input.cover.memo}`);
    if (unknown.length) throw new FaxRejected(`Unknown tag on the cover sheet: {{${unknown[0]}}}.`);
  }
  return { callerId, document };
}

/** Validates and queues. Returns right away, because the queue does the sending. */
export function createFaxBlast(input: FaxBlastInput, { now = new Date(), timeZone = sendTimeZone(getDb()) }: { now?: Date; timeZone?: string } = {}) {
  const { callerId, document } = validateFaxBlast(input);
  const { fax } = getServices();
  const report = buildFaxRecipients(input.table, input.mapping, fax.store.suppressedNumbers());
  if (report.recipients.length === 0) throw new FaxRejected("There are no valid fax numbers on this list.");

  const config = getFaxConfig();
  // Countdowns freeze here, so every fax in the send says the same thing.
  const atSend = (source: string) => resolveCountdownTags(source, now, timeZone);
  const id = fax.store.createBlast({
    reference: atSend(input.reference),
    fromName: input.fromName,
    callerId: callerId.e164,
    campaignName: input.campaignName || null,
    audience: input.sourceLabel || null,
    documentId: document.id,
    cover: input.includeCover ? { ...input.cover, attention: atSend(input.cover.attention), memo: atSend(input.cover.memo) } : null,
    pdfPages: document.pages,
    totalPages: totalFaxPages(document.pages, input.includeCover),
    recipients: report.recipients,
    skipped: report.skipped,
    batchSize: Math.min(config.batchSize, fax.transport.maxBatchSize),
  });
  if (input.salesforceCampaignId) {
    new AttributionStore(getDb()).create("fax", id, input.salesforceCampaignId, input.campaignName || "Salesforce campaign");
  }
  void fax.queue.kick();
  return { id, queued: report.recipients.length, skipped: report.skipped.length };
}
