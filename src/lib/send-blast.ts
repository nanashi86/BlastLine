import { z } from "zod";
import { getConfig, isSandbox, sendBlockers } from "@/lib/config";
import { resolveCountdownTags } from "@/lib/countdown";
import { getDb } from "@/lib/db";
import { sendTimeZone } from "@/lib/settings";
import { compileEmail } from "@/lib/email/compile";
import { documentProblems, documentText, emailDocumentSchema } from "@/lib/email/document";
import { findUnknownMergeTags } from "@/lib/email/merge";
import { buildRecipients, isValidEmail } from "@/lib/recipients";
import { AttributionStore } from "@/lib/salesforce/attribution-runner";
import { compileOptions, getServices } from "@/lib/services";

export const blastSchema = z.object({
  subject: z.string().trim().min(1, "Add a subject line."),
  senderName: z.string().trim().min(1, "Add a sender name."),
  senderEmail: z.string().trim().refine(isValidEmail, "Enter a valid sender email address."),
  campaignName: z.string().trim().optional(),
  /** Optional link to a Salesforce Campaign. Members get "Sent" written back once the send finishes. */
  salesforceCampaignId: z.string().trim().regex(/^701[a-zA-Z0-9]{8,15}$/, "That isn't a Salesforce Campaign id.").optional().or(z.literal("").transform(() => undefined)),
  sourceLabel: z.string().trim().optional(),
  document: emailDocumentSchema,
  table: z.object({ columns: z.array(z.string()), rows: z.array(z.record(z.string(), z.string())) }),
  mapping: z.object({
    email: z.string().nullable(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    company: z.string().nullable(),
  }),
});

export type BlastInput = z.infer<typeof blastSchema>;

export class BlastRejected extends Error {}

/** Everything that can be checked before the audience is known. Scheduling runs this too. */
export function validateBlast(input: Pick<BlastInput, "subject" | "document">) {
  const blockers = sendBlockers();
  if (blockers.length) throw new BlastRejected(blockers.join(" "));

  const config = getConfig();
  if (config.emailProvider !== "mock" && !isSandbox(config) && !input.document.footer.address.trim() && !config.postalAddress) {
    throw new BlastRejected("Add a mailing address to the footer. Commercial email must include one.");
  }
  const problem = documentProblems(input.document)[0];
  if (problem) throw new BlastRejected(problem);

  const unknown = findUnknownMergeTags(`${input.subject} ${documentText(input.document)}`);
  if (unknown.length) {
    throw new BlastRejected(`Unknown merge tag: ${unknown.map((t) => `{{${t}}}`).join(", ")}. Fix it before sending.`);
  }

}

/** Validates, removes unsubscribes, compiles once, and queues. Returns as soon as the queue has it. */
export function createBlast(input: BlastInput, { now = new Date(), timeZone = sendTimeZone(getDb()) }: { now?: Date; timeZone?: string } = {}) {
  validateBlast(input);
  const config = getConfig();
  const report = buildRecipients(input.table, input.mapping);
  const { store, engine, transport } = getServices();
  const suppressed = store.suppressedAmong(report.recipients.map((r) => r.email));
  const recipients = report.recipients.filter((r) => !suppressed.has(r.email));
  if (recipients.length === 0) throw new BlastRejected("There is nobody left to send to on this list.");

  const compiled = compileEmail(input.document, input.subject, compileOptions(store));
  // Countdowns freeze here, so a send that runs past midnight says the same thing to everyone.
  const atSend = (source: string) => resolveCountdownTags(source, now, timeZone);
  const id = store.createBlast({
    subject: atSend(input.subject),
    senderName: input.senderName,
    senderEmail: input.senderEmail.toLowerCase(),
    // No campaign is a normal, first-class state. Blank never becomes "Untitled".
    campaignName: input.campaignName || null,
    sourceLabel: input.sourceLabel || null,
    compiledHtml: atSend(compiled.html),
    compiledText: atSend(compiled.text),
    recipients,
    batchSize: Math.min(config.batchSize, transport.maxBatchSize),
  });
  if (input.salesforceCampaignId) {
    new AttributionStore(getDb()).create("email", id, input.salesforceCampaignId, input.campaignName || "Salesforce campaign");
  }
  void engine.kick();
  return { id, queued: recipients.length, suppressed: suppressed.size };
}
