import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { preferencesSchema } from "@/lib/preferences";
import { isValidTimeZone } from "@/lib/schedule/time";
import { getPreferences, savePreferences } from "@/lib/settings";
import { fail, handle, readJson } from "../../_respond";

export const GET = () => handle(() => NextResponse.json(getPreferences(getDb())));

export const PUT = (request: Request) =>
  handle(async () => {
    const preferences = await readJson(request, preferencesSchema);
    if (!isValidTimeZone(preferences.timeZone)) return fail("Choose a time zone.");
    savePreferences(getDb(), preferences);
    return NextResponse.json(preferences);
  });
