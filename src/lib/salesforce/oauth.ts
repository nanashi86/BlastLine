import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { DB } from "@/lib/db";

/**
 * Salesforce sign-in through an External Client App, using the OAuth 2.0 web
 * server flow with PKCE. One person signs in, and the whole copy of BlastLine
 * uses that connection, including scheduled sends that run while nobody is
 * looking. The refresh token is the only long-lived secret, and it is stored
 * encrypted with TOKEN_ENCRYPTION_KEY. Access tokens live only in memory.
 */

export const DEFAULT_API_VERSION = "v60.0";
export const SESSION_KEY = "salesforce_session";
export const EXPIRED_MESSAGE = "Salesforce sign-in expired. Sign in again in Settings.";
export const SIGNED_OUT_MESSAGE = "Sign in with Salesforce in Settings to load campaigns and reports.";

export type SalesforceEnvironment = "production" | "sandbox";

export interface OAuthConfig {
  environment: SalesforceEnvironment;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  loginUrl: string;
  encryptionKey: string;
  apiVersion: string;
}

type Env = Record<string, string | undefined>;

const REQUIRED = ["SALESFORCE_CLIENT_ID", "SALESFORCE_CLIENT_SECRET", "SALESFORCE_REDIRECT_URI", "TOKEN_ENCRYPTION_KEY"] as const;
export const ENVIRONMENT_KEY = "salesforce_environment";
const PRODUCTION_LOGIN = "https://login.salesforce.com";
const SANDBOX_LOGIN = "https://test.salesforce.com";

/** True when any sign-in setting is present, so a half-finished setup gets explained instead of hidden. */
export const oauthStarted = (env: Env = process.env) => REQUIRED.some((name) => Boolean(env[name]?.trim()));

export function oauthSetupProblem(env: Env = process.env): string | null {
  const missing = REQUIRED.filter((name) => !env[name]?.trim());
  if (missing.length) return `Add ${missing.join(", ")} to .env.local, then restart BlastLine.`;
  try {
    new URL(env.SALESFORCE_REDIRECT_URI!);
    new URL(env.SALESFORCE_LOGIN_URL || PRODUCTION_LOGIN);
    if (env.SALESFORCE_SANDBOX_LOGIN_URL) new URL(env.SALESFORCE_SANDBOX_LOGIN_URL);
  } catch {
    return "SALESFORCE_REDIRECT_URI and SALESFORCE_LOGIN_URL need to be full addresses starting with https:// or http://.";
  }
  return null;
}

const clean = (url: string) => url.trim().replace(/\/+$/, "");

/** test.salesforce.com and My Domain addresses with ".sandbox." are sandboxes. Everything else is production. */
export const isSandboxUrl = (url: string) => /(^|\/\/)test\.salesforce\.com|\.sandbox\.my\.salesforce\.com|--[a-z0-9]+\.(cs\d+\.)?my\.salesforce\.com/i.test(url);

/** Which environment SALESFORCE_LOGIN_URL points at. Used until someone picks one in Settings. */
export const defaultEnvironment = (env: Env = process.env): SalesforceEnvironment =>
  isSandboxUrl(env.SALESFORCE_LOGIN_URL || PRODUCTION_LOGIN) ? "sandbox" : "production";

export interface EnvironmentChoice {
  id: SalesforceEnvironment;
  label: string;
  loginUrl: string;
  /** True when this environment has its own External Client App keys in .env.local. */
  ownApp: boolean;
}

/**
 * Both environments, built from .env.local. SALESFORCE_CLIENT_ID and _SECRET
 * belong to the environment SALESFORCE_LOGIN_URL points at. The other one uses
 * SALESFORCE_SANDBOX_* (or SALESFORCE_PRODUCTION_*) keys when they are set,
 * since each org's External Client App has its own consumer key and secret.
 */
export function environmentChoices(env: Env = process.env): Record<SalesforceEnvironment, EnvironmentChoice & { clientId: string; clientSecret: string }> {
  const primary = defaultEnvironment(env);
  const primaryLogin = clean(env.SALESFORCE_LOGIN_URL || PRODUCTION_LOGIN);
  const build = (id: SalesforceEnvironment) => {
    const prefix = id === "sandbox" ? "SALESFORCE_SANDBOX_" : "SALESFORCE_PRODUCTION_";
    const ownId = env[`${prefix}CLIENT_ID`]?.trim();
    const ownSecret = env[`${prefix}CLIENT_SECRET`]?.trim();
    const own = id !== primary && Boolean(ownId && ownSecret);
    const loginUrl = clean(env[`${prefix}LOGIN_URL`] || (id === primary ? primaryLogin : id === "sandbox" ? SANDBOX_LOGIN : PRODUCTION_LOGIN));
    return {
      id,
      label: id === "sandbox" ? "Sandbox" : "Production",
      loginUrl,
      ownApp: id === primary || own,
      clientId: own ? ownId! : (env.SALESFORCE_CLIENT_ID ?? "").trim(),
      clientSecret: own ? ownSecret! : (env.SALESFORCE_CLIENT_SECRET ?? "").trim(),
    };
  };
  return { production: build("production"), sandbox: build("sandbox") };
}

export function getOAuthConfig(env: Env = process.env, environment: SalesforceEnvironment = defaultEnvironment(env)): OAuthConfig | null {
  if (oauthSetupProblem(env)) return null;
  const version = (env.SALESFORCE_API_VERSION ?? "").trim();
  const choice = environmentChoices(env)[environment];
  return {
    environment,
    clientId: choice.clientId,
    clientSecret: choice.clientSecret,
    redirectUri: env.SALESFORCE_REDIRECT_URI!.trim(),
    loginUrl: choice.loginUrl,
    encryptionKey: env.TOKEN_ENCRYPTION_KEY!.trim(),
    apiVersion: /^v\d+\.\d$/.test(version) ? version : DEFAULT_API_VERSION,
  };
}

/** The environment picked in Settings, or the one SALESFORCE_LOGIN_URL points at. */
export function selectedEnvironment(db: DB, env: Env = process.env): SalesforceEnvironment {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(ENVIRONMENT_KEY) as { value: string } | undefined;
    const value = row ? JSON.parse(row.value) : null;
    if (value === "production" || value === "sandbox") return value;
  } catch { /* Fall back to .env.local. */ }
  return defaultEnvironment(env);
}

export const saveEnvironment = (db: DB, environment: SalesforceEnvironment) =>
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(ENVIRONMENT_KEY, JSON.stringify(environment));

/** The sign-in settings for whichever environment is selected right now. */
export const activeOAuthConfig = (db: DB, env: Env = process.env) => getOAuthConfig(env, selectedEnvironment(db, env));

// ---------- PKCE ----------

const base64url = (buffer: Buffer) => buffer.toString("base64url");

export function createPkce() {
  const verifier = base64url(randomBytes(48));
  return { verifier, challenge: pkceChallenge(verifier) };
}

export const pkceChallenge = (verifier: string) => base64url(createHash("sha256").update(verifier).digest());

export function authorizeUrl(config: OAuthConfig, challenge: string, state: string) {
  const url = new URL(`${config.loginUrl}/services/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    // Scopes come from the External Client App itself. "login" lets you pick which user to connect.
    prompt: "login",
  }).toString();
  return url.toString();
}

// ---------- AES-256-GCM ----------

/**
 * Accepts the key as 64 hex characters or 32 base64 bytes. Any other text is
 * stretched with SHA-256, so a long passphrase works too.
 */
export function encryptionKeyBytes(raw: string): Buffer {
  const text = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(text)) return Buffer.from(text, "hex");
  const decoded = Buffer.from(text, "base64");
  if (decoded.length === 32 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) return decoded;
  return createHash("sha256").update(text).digest();
}

export function encryptSecret(plain: string, rawKey: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKeyBytes(rawKey), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", base64url(iv), base64url(cipher.getAuthTag()), base64url(data)].join(".");
}

export function decryptSecret(sealed: string, rawKey: string) {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("That encrypted value isn't readable.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKeyBytes(rawKey), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

// ---------- Stored session ----------

export const sessionSchema = z.object({
  displayName: z.string(),
  username: z.string().default(""),
  email: z.string().default(""),
  userId: z.string().default(""),
  orgId: z.string(),
  orgName: z.string().default(""),
  isSandbox: z.boolean().default(false),
  instanceUrl: z.string().url(),
  loginUrl: z.string().default(""),
  refreshToken: z.string(),
  connectedAt: z.number(),
  expired: z.boolean().default(false),
});

export type SalesforceSession = z.infer<typeof sessionSchema>;

/** What the browser may see. The token never leaves the server. */
export type PublicSession = Omit<SalesforceSession, "refreshToken">;

export function readSession(db: DB): SalesforceSession | null {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(SESSION_KEY) as { value: string } | undefined;
    if (!row) return null;
    const parsed = sessionSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The stored session, but only if it belongs to the environment in use now.
 * A UAT sign-in left over after switching to Production (in Settings or in
 * .env.local) is forgotten, so the app asks for a fresh sign-in.
 */
export function readActiveSession(db: DB, config: OAuthConfig): SalesforceSession | null {
  const session = readSession(db);
  if (!session) return null;
  if (session.loginUrl && clean(session.loginUrl) !== config.loginUrl) {
    deleteSession(db);
    return null;
  }
  return session;
}

export function writeSession(db: DB, session: SalesforceSession) {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(SESSION_KEY, JSON.stringify(session));
}

export function deleteSession(db: DB) {
  db.prepare("DELETE FROM settings WHERE key = ?").run(SESSION_KEY);
  tokenCache().clear();
}

export function publicSession(session: SalesforceSession): PublicSession {
  const { refreshToken: _hidden, ...rest } = session;
  void _hidden;
  return rest;
}

// ---------- Token endpoint ----------

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  instance_url: string;
  id: string;
}

export class SalesforceAuthError extends Error {
  constructor(message: string, readonly expired = false) {
    super(message);
  }
}

async function tokenRequest(config: OAuthConfig, loginUrl: string, body: Record<string, string>, fetcher: typeof fetch): Promise<TokenResponse> {
  const response = await reach(fetcher, `${loginUrl}/services/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...body }),
  });
  const data = (await response.json().catch(() => ({}))) as Partial<TokenResponse> & { error?: string; error_description?: string };
  if (!response.ok || !data.access_token) {
    if (data.error === "invalid_grant" && body.grant_type === "refresh_token") throw new SalesforceAuthError(EXPIRED_MESSAGE, true);
    const detail = data.error_description || data.error || `status ${response.status}`;
    throw new SalesforceAuthError(`Salesforce refused the sign-in (${detail}).`);
  }
  return data as TokenResponse;
}

export const exchangeCode = (config: OAuthConfig, code: string, verifier: string, fetcher: typeof fetch = fetch) =>
  tokenRequest(config, config.loginUrl, { grant_type: "authorization_code", code, redirect_uri: config.redirectUri, code_verifier: verifier }, fetcher);

/** The identity URL ends in /{orgId}/{userId}, which is enough even when the profile lookup isn't allowed. */
export function idsFromIdentityUrl(identityUrl: string) {
  const parts = new URL(identityUrl).pathname.split("/").filter(Boolean);
  return { orgId: parts.at(-2) ?? "", userId: parts.at(-1) ?? "" };
}

/** Turns a fresh token response into the session we store, looking up who signed in and which org. */
export async function buildSession(config: OAuthConfig, token: TokenResponse, fetcher: typeof fetch = fetch, now = Date.now()): Promise<SalesforceSession> {
  if (!token.refresh_token) {
    throw new SalesforceAuthError("Salesforce didn't return a refresh token. In the External Client App's OAuth settings, add the scope \"Perform requests at any time (refresh_token, offline_access)\", then sign in again.");
  }
  const instanceUrl = token.instance_url.replace(/\/+$/, "");
  const auth = { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" };
  const ids = idsFromIdentityUrl(token.id);
  let person = { displayName: "", username: "", email: "" };
  try {
    const response = await fetcher(token.id, { headers: auth });
    if (response.ok) {
      const identity = (await response.json()) as { display_name?: string; username?: string; email?: string };
      person = { displayName: identity.display_name ?? "", username: identity.username ?? "", email: identity.email ?? "" };
    }
  } catch { /* The User query below covers it. */ }
  if (!person.displayName && /^005[a-zA-Z0-9]{12,15}$/.test(ids.userId)) {
    try {
      const soql = encodeURIComponent(`SELECT Name, Username, Email FROM User WHERE Id = '${ids.userId}'`);
      const response = await fetcher(`${instanceUrl}/services/data/${config.apiVersion}/query?q=${soql}`, { headers: auth });
      const user = response.ok ? ((await response.json()) as { records: Array<{ Name: string; Username: string; Email: string }> }).records[0] : undefined;
      if (user) person = { displayName: user.Name, username: user.Username, email: user.Email };
    } catch { /* A name is nice to have, not required. */ }
  }
  let org = { orgName: "", isSandbox: /test\.salesforce\.com|sandbox/i.test(config.loginUrl + instanceUrl) };
  try {
    const soql = encodeURIComponent("SELECT Name, IsSandbox FROM Organization LIMIT 1");
    const response = await fetcher(`${instanceUrl}/services/data/${config.apiVersion}/query?q=${soql}`, { headers: auth });
    const record = response.ok ? ((await response.json()) as { records: Array<{ Name: string; IsSandbox: boolean }> }).records[0] : undefined;
    if (record) org = { orgName: record.Name, isSandbox: record.IsSandbox };
  } catch { /* Keep the guess from the address. */ }
  return {
    ...person,
    displayName: person.displayName || person.username || "Salesforce user",
    ...ids,
    ...org,
    instanceUrl,
    loginUrl: config.loginUrl,
    refreshToken: encryptSecret(token.refresh_token, config.encryptionKey),
    connectedAt: now,
    expired: false,
  };
}

export async function revokeToken(config: OAuthConfig, session: SalesforceSession, fetcher: typeof fetch = fetch) {
  try {
    const token = decryptSecret(session.refreshToken, config.encryptionKey);
    await fetcher(`${session.loginUrl || config.loginUrl}/services/oauth2/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
  } catch { /* Signing out here still works if Salesforce can't be reached. */ }
}

// ---------- Access tokens for API calls ----------

interface CachedToken { accessToken: string; instanceUrl: string }

const globalStore = globalThis as typeof globalThis & { __blastlineSalesforceTokens?: Map<string, CachedToken> };
const tokenCache = () => (globalStore.__blastlineSalesforceTokens ??= new Map());

/** Something that can GET a Salesforce REST path with a valid token. */
export interface SalesforceApi {
  readonly apiVersion: string;
  get<T>(path: string): Promise<T>;
}

/** Writing back to Salesforce, for campaign attribution. */
export interface SalesforceWriteApi extends SalesforceApi {
  request<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T>;
}

/** A refused API call. The status says whether trying again later could work. */
export class SalesforceRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }

  /** Busy, rate limited, or briefly down. Worth another try in a minute. */
  get transient() {
    return this.status === 429 || this.status >= 500 || /REQUEST_LIMIT_EXCEEDED|UNABLE_TO_LOCK_ROW|SERVER_UNAVAILABLE/.test(this.message);
  }
}

/**
 * Calls the REST API as the stored session. A missing or stale access token
 * is replaced using the refresh token, once per call, so a send scheduled for
 * 3 AM still reads the latest campaign roster.
 */
export class SessionSalesforceApi implements SalesforceApi {
  readonly apiVersion: string;

  constructor(private readonly db: DB, private readonly config: OAuthConfig, private readonly fetcher: typeof fetch = fetch) {
    this.apiVersion = config.apiVersion;
  }

  private session() {
    const session = readSession(this.db);
    if (!session) throw new SalesforceAuthError(SIGNED_OUT_MESSAGE);
    if (session.expired) throw new SalesforceAuthError(EXPIRED_MESSAGE, true);
    return session;
  }

  private async refresh(session: SalesforceSession): Promise<CachedToken> {
    let refreshToken: string;
    try {
      refreshToken = decryptSecret(session.refreshToken, this.config.encryptionKey);
    } catch {
      this.markExpired(session);
      throw new SalesforceAuthError("TOKEN_ENCRYPTION_KEY changed since you signed in, so the saved Salesforce sign-in can't be read. Sign in again in Settings.", true);
    }
    try {
      const token = await tokenRequest(this.config, session.loginUrl || this.config.loginUrl, { grant_type: "refresh_token", refresh_token: refreshToken }, this.fetcher);
      const cached = { accessToken: token.access_token, instanceUrl: (token.instance_url || session.instanceUrl).replace(/\/+$/, "") };
      tokenCache().set(session.refreshToken, cached);
      return cached;
    } catch (error) {
      if (error instanceof SalesforceAuthError && error.expired) this.markExpired(session);
      throw error;
    }
  }

  private markExpired(session: SalesforceSession) {
    tokenCache().delete(session.refreshToken);
    try { writeSession(this.db, { ...session, expired: true }); } catch { /* The error still reaches the person. */ }
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  async request<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
    const session = this.session();
    let token = tokenCache().get(session.refreshToken) ?? (await this.refresh(session));
    for (let attempt = 0; ; attempt += 1) {
      const url = /^https?:\/\//.test(path) ? path : `${token.instanceUrl}${path}`;
      const headers: Record<string, string> = { Authorization: `Bearer ${token.accessToken}`, Accept: "application/json" };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const response = await reach(this.fetcher, url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      if (response.status === 401 && attempt === 0) {
        tokenCache().delete(session.refreshToken);
        token = await this.refresh(session);
        continue;
      }
      if (!response.ok) throw new SalesforceRequestError(await salesforceError(response), response.status);
      if (response.status === 204) return undefined as T;
      return (await response.json()) as T;
    }
  }
}

/** A network failure says "fetch failed", which means nothing to anyone. This says what happened. */
async function reach(fetcher: typeof fetch, url: string, init: RequestInit) {
  try {
    return await fetcher(url, init);
  } catch {
    // 503 marks it as temporary, so campaign write-back tries again later.
    throw new SalesforceRequestError("Salesforce couldn't be reached. Check the internet connection and try again.", 503);
  }
}

/** Salesforce errors come back as [{ message, errorCode }]. The first message is the useful part. */
async function salesforceError(response: Response) {
  const body = (await response.json().catch(() => null)) as Array<{ message?: string; errorCode?: string }> | { message?: string } | null;
  const first = Array.isArray(body) ? body[0] : body;
  const code = first && "errorCode" in first && first.errorCode ? ` [${first.errorCode}]` : "";
  if (response.status === 403 && code.includes("REQUEST_LIMIT_EXCEEDED")) return `Salesforce's daily API limit was reached${code}.`;
  if (response.status === 403) return `Salesforce says your user can't do that${first?.message ? `: ${first.message}` : "."}`;
  if (response.status === 404) return "Salesforce couldn't find that. It may have been deleted, or your user can't see it.";
  return first?.message ? `Salesforce: ${first.message}` : `Salesforce returned ${response.status} for that request.`;
}
