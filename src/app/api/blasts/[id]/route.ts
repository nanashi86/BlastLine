import { NextResponse } from "next/server";
import { z } from "zod";
import { getConfig } from "@/lib/config";
import { getServices } from "@/lib/services";
import { fail, handle, readJson } from "../../_respond";

type Context = { params: Promise<{ id: string }> };

export const GET = (_request: Request, { params }: Context) =>
  handle(async () => {
    const { id } = await params;
    const { store } = getServices();
    const progress = store.progress(id);
    if (!progress) return fail("That send was not found.", 404);
    return NextResponse.json({ ...progress, failures: store.failures(id, 20) });
  });

const actionSchema = z.object({ action: z.enum(["cancel", "resume", "retry-failed", "check-delivery"]) });

/** A manual check is limited, because each email is its own lookup. Webhooks handle large sends. */
const DELIVERY_CHECK_LIMIT = 100;
const DELIVERY_CHECK_GAP_MS = 120;

async function checkDelivery(id: string) {
  const { store, transport } = getServices();
  if (!transport.getDeliveryStatus) return fail("This email service can't report delivery.");
  const waiting = store.awaitingDelivery(id, DELIVERY_CHECK_LIMIT);
  let updated = 0;
  for (const { providerId } of waiting) {
    const event = await transport.getDeliveryStatus(providerId);
    if (event && store.recordDelivery(providerId, event)) updated += 1;
    await new Promise((resolve) => setTimeout(resolve, DELIVERY_CHECK_GAP_MS));
  }
  return NextResponse.json({ checked: waiting.length, updated });
}

export const POST = (request: Request, { params }: Context) =>
  handle(async () => {
    const { id } = await params;
    const { action } = await readJson(request, actionSchema);
    const { store, engine } = getServices();
    const blast = store.getBlast(id);
    if (!blast) return fail("That send was not found.", 404);

    if (action === "check-delivery") return checkDelivery(id);
    if (action === "cancel") {
      if (blast.status === "completed" || blast.status === "canceled") return fail("This send has already finished.");
      store.setBlastStatus(id, "canceled");
      // A sending blast is canceled by its own workers once in-flight batches land.
      if (blast.status !== "sending") store.cancelPending(id);
    }
    if (action === "resume") {
      if (blast.status !== "paused") return fail("Only a paused send can be resumed.");
      store.setBlastStatus(id, "queued");
    }
    if (action === "retry-failed") {
      if (blast.status !== "completed" && blast.status !== "paused") return fail("Wait for this send to finish first.");
      if (store.requeueFailed(id, getConfig().batchSize) === 0) return fail("There are no failed emails to retry.");
    }
    void engine.kick();
    return NextResponse.json(store.progress(id));
  });
