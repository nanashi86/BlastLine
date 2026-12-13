import { NextResponse } from "next/server";
import { brandingSchema } from "@/lib/branding";
import { getDb } from "@/lib/db";
import { getBranding, saveBranding } from "@/lib/settings";
import { handle, readJson } from "../../_respond";

export const GET = () => handle(() => NextResponse.json(getBranding(getDb())));

export const PUT = (request: Request) =>
  handle(async () => {
    const branding = await readJson(request, brandingSchema);
    saveBranding(getDb(), branding);
    return NextResponse.json(branding);
  });
