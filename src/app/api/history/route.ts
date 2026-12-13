import { NextResponse } from "next/server";
import { listHistory } from "@/lib/history";
import { getServices } from "@/lib/services";
import { handle } from "../_respond";

export const GET = (request: Request) =>
  handle(() => {
    const params = new URL(request.url).searchParams;
    const { store, fax } = getServices();
    return NextResponse.json(listHistory(store, fax.store, {
      mode: params.get("mode") ?? undefined,
      campaign: params.get("campaign") ?? undefined,
    }));
  });
