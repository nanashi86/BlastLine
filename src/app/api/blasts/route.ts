import { NextResponse } from "next/server";
import { blastSchema, BlastRejected, createBlast } from "@/lib/send-blast";
import { getServices } from "@/lib/services";
import { fail, handle, readJson } from "../_respond";

export const GET = (request: Request) =>
  handle(() => {
    const campaign = new URL(request.url).searchParams.get("campaign") ?? undefined;
    const { store } = getServices();
    return NextResponse.json({ blasts: store.listBlasts({ campaign }), campaigns: store.campaignNames() });
  });

export const POST = (request: Request) =>
  handle(async () => {
    try {
      return NextResponse.json(createBlast(await readJson(request, blastSchema)), { status: 202 });
    } catch (error) {
      if (error instanceof BlastRejected) return fail(error.message, 422);
      throw error;
    }
  });
