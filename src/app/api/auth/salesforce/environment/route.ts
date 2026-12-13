import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { activeOAuthConfig, deleteSession, oauthSetupProblem, readSession, revokeToken, saveEnvironment, selectedEnvironment } from "@/lib/salesforce/oauth";
import { fail, handle, readJson } from "../../../_respond";

export const dynamic = "force-dynamic";

const schema = z.object({ environment: z.enum(["production", "sandbox"]) });

/** Switches between Production and Sandbox. The old sign-in belongs to the other org, so it's signed out. */
export const PUT = (request: Request) =>
  handle(async () => {
    const problem = oauthSetupProblem();
    if (problem) return fail(problem);
    const { environment } = await readJson(request, schema);
    const db = getDb();
    if (selectedEnvironment(db) !== environment) {
      const session = readSession(db);
      const config = activeOAuthConfig(db);
      if (session && config) await revokeToken(config, session);
      deleteSession(db);
      saveEnvironment(db, environment);
    }
    return NextResponse.json({ ok: true, environment });
  });
