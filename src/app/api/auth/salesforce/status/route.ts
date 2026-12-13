import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { usesSampleSalesforce } from "@/lib/salesforce";
import { activeOAuthConfig, environmentChoices, oauthSetupProblem, publicSession, readActiveSession, selectedEnvironment } from "@/lib/salesforce/oauth";
import { handle } from "../../../_respond";

export const dynamic = "force-dynamic";

/** Who is signed in to Salesforce and which environment is in use. Never includes a token or app key. */
export const GET = () =>
  handle(() => {
    if (usesSampleSalesforce()) return NextResponse.json({ mode: "sample", connected: false, problem: null, session: null, environment: null, environments: [] });
    const problem = oauthSetupProblem();
    if (problem) return NextResponse.json({ mode: "live", connected: false, problem, session: null, environment: null, environments: [] });
    const db = getDb();
    const session = readActiveSession(db, activeOAuthConfig(db)!);
    const environments = Object.values(environmentChoices()).map(({ id, label, loginUrl, ownApp }) => ({ id, label, loginUrl, ownApp }));
    return NextResponse.json({
      mode: "live",
      connected: Boolean(session && !session.expired),
      problem: null,
      session: session ? publicSession(session) : null,
      environment: selectedEnvironment(db),
      environments,
    });
  });
