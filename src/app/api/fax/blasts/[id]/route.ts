import { NextResponse } from "next/server";
import { z } from "zod";
import { getFaxConfig } from "@/lib/fax/config";
import { getServices } from "@/lib/services";
import { fail, handle, readJson } from "../../../_respond";

type Context = { params: Promise<{ id: string }> };

export const GET = (_request: Request, { params }: Context) =>
  handle(async () => {
    const { id } = await params;
    const { store } = getServices().fax;
    const progress = store.progress(id);
    if (!progress) return fail("That fax send was not found.", 404);
    return NextResponse.json({ ...progress, failures: store.failures(id) });
  });

const actionSchema = z.object({ action: z.enum(["cancel", "resume", "retry-failed"]) });

export const POST = (request: Request, { params }: Context) =>
  handle(async () => {
    const { id } = await params;
    const { action } = await readJson(request, actionSchema);
    const { store, queue, transport } = getServices().fax;
    const blast = store.getBlast(id);
    if (!blast) return fail("That fax send was not found.", 404);

    if (action === "cancel") {
      if (blast.status === "completed" || blast.status === "canceled") return fail("This send has already finished.");
      store.setStatus(id, "canceled");
      if (blast.status !== "sending") store.cancelQueued(id);
    }
    if (action === "resume") {
      if (blast.status !== "paused") return fail("Only a paused send can be resumed.");
      store.setStatus(id, "queued");
    }
    if (action === "retry-failed") {
      if (blast.status !== "completed" && blast.status !== "paused") return fail("Wait for this send to finish first.");
      const size = Math.min(getFaxConfig().batchSize, transport.maxBatchSize);
      if (store.requeueFailed(id, size) === 0) return fail("There are no failed faxes to retry.");
    }
    void queue.kick();
    return NextResponse.json(store.progress(id));
  });
