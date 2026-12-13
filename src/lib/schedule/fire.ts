import { z } from "zod";
import { createFaxBlast, faxBlastSchema } from "@/lib/fax/create-blast";
import { getProvider } from "@/lib/providers";
import { blastSchema, createBlast } from "@/lib/send-blast";
import { getServices } from "@/lib/services";
import type { RecipientTable } from "@/lib/recipients";
import type { JobRow, LinkedAudience } from "./store";

export const linkedAudienceSchema = z.object({
  kind: z.enum(["static", "list", "salesforce-campaign", "salesforce-report"]),
  sourceId: z.string().optional(),
  label: z.string(),
});

/** Linked audiences are read at send time, so unsubscribes and new members always count. */
export async function loadAudience(audience: LinkedAudience, mode: JobRow["mode"], stored: RecipientTable): Promise<RecipientTable> {
  if (audience.kind === "static") return stored;
  const provider = getProvider(audience.kind, getServices().store);
  if (!provider || !audience.sourceId) throw new Error(`${audience.label} is no longer available.`);
  const { columns, rows } = await provider.load({ sourceId: audience.sourceId }, { channel: mode });
  return { columns, rows };
}

/** Starts one scheduled send through the same path as Send now. */
export async function fireJob(job: JobRow, now: Date) {
  const timeZone = job.timeZone;
  if (job.mode === "email") {
    const input = blastSchema.parse(job.payload);
    const table = await loadAudience(job.audience, "email", input.table);
    return { blastId: createBlast({ ...input, table, sourceLabel: job.audience.label }, { now, timeZone }).id };
  }
  const input = faxBlastSchema.parse(job.payload);
  const table = await loadAudience(job.audience, "fax", input.table);
  return { blastId: createFaxBlast({ ...input, table, sourceLabel: job.audience.label }, { now, timeZone }).id };
}
