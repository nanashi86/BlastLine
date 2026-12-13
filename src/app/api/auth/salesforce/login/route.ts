import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { activeOAuthConfig, authorizeUrl, createPkce, oauthSetupProblem } from "@/lib/salesforce/oauth";
import { fail } from "../../../_respond";
import { cookieOptions, FLOW_COOKIE, sealFlow } from "../_flow";

export const dynamic = "force-dynamic";

/** Starts sign-in: makes a PKCE pair, remembers it in a cookie, and sends the browser to Salesforce. */
export function GET(request: Request) {
  const config = activeOAuthConfig(getDb());
  if (!config) return fail(oauthSetupProblem() ?? "Salesforce sign-in isn't set up.", 500);
  // The cookie has to be set on the same address Salesforce will return to, like localhost rather than 127.0.0.1.
  const redirectOrigin = new URL(config.redirectUri).origin;
  const here = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const origin = forwardedHost ? `${request.headers.get("x-forwarded-proto") ?? here.protocol.replace(":", "")}://${forwardedHost}` : here.origin;
  if (origin !== redirectOrigin) return NextResponse.redirect(new URL("/api/auth/salesforce/login", redirectOrigin));

  const { verifier, challenge } = createPkce();
  const state = randomBytes(24).toString("base64url");
  const response = NextResponse.redirect(authorizeUrl(config, challenge, state));
  response.cookies.set(FLOW_COOKIE, sealFlow(config, { state, verifier, createdAt: Date.now(), environment: config.environment }), cookieOptions(config));
  return response;
}
