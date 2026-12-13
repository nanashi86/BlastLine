import { NextResponse } from "next/server";
import { getProvider } from "@/lib/providers";
import { getServices } from "@/lib/services";
import { fail, handle } from "../../_respond";

export const GET = (request: Request) =>
  handle(async () => {
    const id = new URL(request.url).searchParams.get("provider") ?? "";
    const provider = getProvider(id, getServices().store);
    if (!provider) return fail("Unknown recipient source.");
    return NextResponse.json({ sources: await provider.listSources() });
  });
