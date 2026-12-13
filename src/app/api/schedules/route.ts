import { NextResponse } from "next/server";
import { z } from "zod";
import { BlastRejected, blastSchema, validateBlast } from "@/lib/send-blast";
import { FaxRejected, faxBlastSchema, validateFaxBlast } from "@/lib/fax/create-blast";
import { linkedAudienceSchema } from "@/lib/schedule/fire";
import { getServices } from "@/lib/services";
import { fail, handle, readJson } from "../_respond";
import { futureInstants, timingSchema, TimingRejected } from "./shared";

const schema = timingSchema.extend({
  audience: linkedAudienceSchema,
  job: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("email"), payload: blastSchema }),
    z.object({ mode: z.literal("fax"), payload: faxBlastSchema }),
  ]),
});

export const GET = () => handle(() => NextResponse.json({ jobs: getServices().schedule.store.listJobs() }));

export const POST = (request: Request) =>
  handle(async () => {
    const { rule, time, timeZone, audience, job } = await readJson(request, schema);
    try {
      const instants = futureInstants(rule, time, timeZone);
      const isStatic = audience.kind === "static";
      if (!isStatic && !audience.sourceId) return fail("Choose a list to link.");
      // A linked audience is read at send time, so only its column mapping is stored.
      const stored = isStatic ? job.payload : { ...job.payload, table: { columns: [], rows: [] } };
      if (job.mode === "email") validateBlast(job.payload);
      else validateFaxBlast(job.payload);
      const name = job.payload.campaignName || (job.mode === "email" ? job.payload.subject : job.payload.reference);
      const subject = job.mode === "email" ? job.payload.subject : job.payload.reference;
      const id = getServices().schedule.store.createJob(
        { mode: job.mode, name, subject, payload: stored, audience, rule, sendTime: time, timeZone },
        instants,
      );
      return NextResponse.json({ id, sends: instants.length }, { status: 201 });
    } catch (error) {
      if (error instanceof BlastRejected || error instanceof FaxRejected || error instanceof TimingRejected) return fail(error.message, 422);
      throw error;
    }
  });
