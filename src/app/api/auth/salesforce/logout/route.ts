import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { activeOAuthConfig, deleteSession, readSession, revokeToken } from "@/lib/salesforce/oauth";
import { handle } from "../../../_respond";

export const dynamic = "force-dynamic";

/** Unlinks Salesforce: revokes the refresh token when Salesforce can be reached, and always forgets it here. */
export const POST = () =>
  handle(async () => {
    const db = getDb();
    const session = readSession(db);
    const config = activeOAuthConfig(db);
    if (session && config) await revokeToken(config, session);
    deleteSession(db);
    return NextResponse.json({ ok: true });
  });
