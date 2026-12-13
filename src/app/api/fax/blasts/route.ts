import { NextResponse } from "next/server";
import { createFaxBlast, FaxRejected, faxBlastSchema } from "@/lib/fax/create-blast";
import { getServices } from "@/lib/services";
import { fail, handle, readJson } from "../../_respond";

export const GET = (request: Request) =>
  handle(() => {
    const campaign = new URL(request.url).searchParams.get("campaign") ?? undefined;
    const { store } = getServices().fax;
    return NextResponse.json({ blasts: store.listBlasts({ campaign }), campaigns: store.campaignNames() });
  });

export const POST = (request: Request) =>
  handle(async () => {
    try {
      return NextResponse.json(createFaxBlast(await readJson(request, faxBlastSchema)), { status: 202 });
    } catch (error) {
      if (error instanceof FaxRejected) return fail(error.message, 422);
      throw error;
    }
  });
