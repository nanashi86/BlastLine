import { NextResponse } from "next/server";
import { getServices } from "@/lib/services";
import { handle } from "../../_respond";

/** Stays under the 10-second limit common on serverless hosts. */
const SLICE_MS = 8_000;

/** One slice of sending, for DISPATCH_MODE=chunked. The page or a cron job calls this until more is false. */
export const POST = () =>
  handle(async () => {
    const { engine, fax, schedule } = getServices();
    // A cron job calling this route is what starts scheduled sends on serverless hosts.
    await schedule.runner.check();
    const [emailMore, faxMore] = await Promise.all([engine.runSlice(SLICE_MS), fax.queue.runSlice(SLICE_MS)]);
    return NextResponse.json({ more: emailMore || faxMore });
  });
