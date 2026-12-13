import { decryptSecret, encryptSecret, type OAuthConfig } from "@/lib/salesforce/oauth";

/** The PKCE verifier and state ride in a short-lived, encrypted, httpOnly cookie between login and callback. */
export const FLOW_COOKIE = "blastline_sf_flow";
export const FLOW_MAX_AGE = 10 * 60;

interface Flow { state: string; verifier: string; createdAt: number; environment?: string }

export const sealFlow = (config: OAuthConfig, flow: Flow) => encryptSecret(JSON.stringify(flow), config.encryptionKey);

export function openFlow(config: OAuthConfig, sealed: string | undefined, now = Date.now()): Flow | null {
  if (!sealed) return null;
  try {
    const flow = JSON.parse(decryptSecret(sealed, config.encryptionKey)) as Flow;
    return now - flow.createdAt <= FLOW_MAX_AGE * 1000 ? flow : null;
  } catch {
    return null;
  }
}

export const cookieOptions = (config: OAuthConfig) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: config.redirectUri.startsWith("https:"),
  path: "/api/auth/salesforce",
  maxAge: FLOW_MAX_AGE,
});

/** Back to the app on the same address Salesforce redirected to, with a note for the Settings screen. */
export const backToApp = (config: OAuthConfig, result: string, message?: string) => {
  const url = new URL("/", config.redirectUri);
  url.searchParams.set("salesforce", result);
  if (message) url.searchParams.set("message", message.slice(0, 300));
  return url;
};
