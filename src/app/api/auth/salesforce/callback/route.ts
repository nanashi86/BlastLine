import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { activeOAuthConfig, buildSession, exchangeCode, oauthSetupProblem, writeSession } from "@/lib/salesforce/oauth";
import { fail } from "../../../_respond";
import { backToApp, cookieOptions, FLOW_COOKIE, openFlow } from "../_flow";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Salesforce sends the browser back here with a one-time code, which becomes the stored session. */
export async function GET(request: NextRequest) {
  const config = activeOAuthConfig(getDb());
  if (!config) return fail(oauthSetupProblem() ?? "Salesforce sign-in isn't set up.", 500);
  const params = request.nextUrl.searchParams;
  const finish = (url: URL) => {
    const response = NextResponse.redirect(url);
    response.cookies.set(FLOW_COOKIE, "", { ...cookieOptions(config), maxAge: 0 });
    return response;
  };

  if (params.get("error")) {
    const denied = params.get("error") === "access_denied";
    return finish(backToApp(config, "error", denied ? "Salesforce sign-in was cancelled." : params.get("error_description") ?? "Salesforce didn't finish the sign-in."));
  }
  const flow = openFlow(config, request.cookies.get(FLOW_COOKIE)?.value);
  const code = params.get("code");
  const state = params.get("state") ?? "";
  if (flow && flow.environment && flow.environment !== config.environment) {
    return finish(backToApp(config, "error", "The Salesforce environment changed during sign-in. Try Sign in with Salesforce again."));
  }
  if (!flow || !code || !same(state, flow.state)) {
    return finish(backToApp(config, "error", "That sign-in link expired or came from another window. Try Sign in with Salesforce again."));
  }
  try {
    const token = await exchangeCode(config, code, flow.verifier);
    writeSession(getDb(), await buildSession(config, token));
    return finish(backToApp(config, "connected"));
  } catch (error) {
    return finish(backToApp(config, "error", error instanceof Error ? error.message : "Salesforce sign-in failed."));
  }
}
