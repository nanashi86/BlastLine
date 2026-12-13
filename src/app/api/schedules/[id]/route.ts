import { NextResponse } from "next/server";
import { z } from "zod";
import { getServices } from "@/lib/services";
import { fail, handle, readJson } from "../../_respond";
import { futureInstants, timingSchema, TimingRejected } from "../shared";

const schema = z.union([z.object({ action: z.enum(["pause", "resume", "cancel"]) }), timingSchema]);

export const PATCH = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  handle(async () => {
    const { id } = await params;
    const { store } = getServices().schedule;
    const job = store.getJob(id);
    if (!job) return fail("That schedule no longer exists.", 404);
    if (job.status === "canceled" || job.status === "completed") return fail("That schedule has already ended.", 409);
    const input = await readJson(request, schema);
    if ("action" in input) {
      if (input.action === "cancel") store.cancelJob(id);
      else store.setStatus(id, input.action === "pause" ? "paused" : "active");
      return NextResponse.json({ ok: true });
    }
    try {
      const instants = futureInstants(input.rule, input.time, input.timeZone);
      store.reschedule(id, { rule: input.rule, sendTime: input.time, timeZone: input.timeZone }, instants);
      return NextResponse.json({ ok: true, sends: instants.length });
    } catch (error) {
      if (error instanceof TimingRejected) return fail(error.message, 422);
      throw error;
    }
  });
