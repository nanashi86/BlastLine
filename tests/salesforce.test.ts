import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { openDatabase } from "@/lib/db";
import { REPORT_CAP_WARNING, SalesforceProvider, sourceBadges } from "@/lib/providers/salesforce";
import { filterSources } from "@/lib/source-filter";
import { createSalesforceAudienceService } from "@/lib/salesforce";
import { campaignMemberSoql, LiveSalesforceAudienceService, parseReportRun, type ReportRun } from "@/lib/salesforce/live";
import {
  activeOAuthConfig, authorizeUrl, buildSession, defaultEnvironment, environmentChoices, readActiveSession, saveEnvironment, selectedEnvironment, createPkce, decryptSecret, encryptSecret, encryptionKeyBytes, EXPIRED_MESSAGE, getOAuthConfig,
  idsFromIdentityUrl, pkceChallenge, readSession, SessionSalesforceApi, writeSession, type OAuthConfig, type SalesforceSession,
} from "@/lib/salesforce/oauth";

const ENV = {
  SALESFORCE_CLIENT_ID: "client-id",
  SALESFORCE_CLIENT_SECRET: "client-secret",
  SALESFORCE_REDIRECT_URI: "http://localhost:3000/api/auth/salesforce/callback",
  SALESFORCE_LOGIN_URL: "https://test.salesforce.com/",
  TOKEN_ENCRYPTION_KEY: "a".repeat(64),
};
const config = getOAuthConfig(ENV) as OAuthConfig;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function signedIn(refresh = "refresh-1") {
  const db = openDatabase(":memory:");
  const session: SalesforceSession = {
    displayName: "Jordan Lee", username: "jordan@acme.uat", email: "", userId: "005000000000001AAA", orgId: "00D000000000001AAA",
    orgName: "Acme Labs", isSandbox: true, instanceUrl: "https://acme--uat.sandbox.my.salesforce.com", loginUrl: config.loginUrl,
    refreshToken: encryptSecret(refresh, config.encryptionKey), connectedAt: 1, expired: false,
  };
  writeSession(db, session);
  return db;
}

describe("Salesforce sign-in", () => {
  it("reads settings from the environment and trims the login address", () => {
    expect(config).toMatchObject({ loginUrl: "https://test.salesforce.com", apiVersion: "v60.0" });
    expect(getOAuthConfig({ ...ENV, TOKEN_ENCRYPTION_KEY: "" })).toBeNull();
  });

  it("makes an S256 PKCE pair and an authorize link with no secret in it", () => {
    const { verifier, challenge } = createPkce();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).toBe(pkceChallenge(verifier));
    // RFC 7636's example pair.
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    const url = new URL(authorizeUrl(config, challenge, "state-1"));
    expect(url.origin + url.pathname).toBe("https://test.salesforce.com/services/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: "code", client_id: "client-id", code_challenge_method: "S256", state: "state-1", redirect_uri: ENV.SALESFORCE_REDIRECT_URI });
    expect(url.toString()).not.toContain("client-secret");
  });

  it("encrypts tokens with AES-256-GCM and refuses tampering or the wrong key", () => {
    const sealed = encryptSecret("5Aep861refresh", config.encryptionKey);
    expect(sealed).not.toContain("5Aep861refresh");
    expect(decryptSecret(sealed, config.encryptionKey)).toBe("5Aep861refresh");
    expect(encryptSecret("x", config.encryptionKey)).not.toBe(encryptSecret("x", config.encryptionKey));
    expect(() => decryptSecret(sealed, "b".repeat(64))).toThrow();
    const parts = sealed.split(".");
    parts[3] = Buffer.from("other").toString("base64url");
    expect(() => decryptSecret(parts.join("."), config.encryptionKey)).toThrow();
  });

  it("accepts hex, base64, or passphrase keys", () => {
    expect(encryptionKeyBytes("ab".repeat(32))).toHaveLength(32);
    expect(encryptionKeyBytes(Buffer.alloc(32, 7).toString("base64"))).toEqual(Buffer.alloc(32, 7));
    expect(encryptionKeyBytes("a long passphrase")).toHaveLength(32);
  });

  it("stores who signed in with an encrypted refresh token", async () => {
    const fetcher = (async (url: string) => {
      if (url.includes("/id/")) return json({ display_name: "Jordan Lee", username: "jordan@acme.uat", email: "e@x.co" });
      return json({ records: [{ Name: "Acme Labs", IsSandbox: true }], done: true });
    }) as typeof fetch;
    const token = { access_token: "a", refresh_token: "r-secret", instance_url: "https://acme--uat.sandbox.my.salesforce.com/", id: "https://test.salesforce.com/id/00D000000000001AAA/005000000000001AAA" };
    const session = await buildSession(config, token, fetcher, 5);
    expect(session).toMatchObject({ displayName: "Jordan Lee", orgId: "00D000000000001AAA", userId: "005000000000001AAA", orgName: "Acme Labs", isSandbox: true, instanceUrl: "https://acme--uat.sandbox.my.salesforce.com", connectedAt: 5 });
    expect(JSON.stringify(session)).not.toContain("r-secret");
    expect(decryptSecret(session.refreshToken, config.encryptionKey)).toBe("r-secret");
    await expect(buildSession(config, { ...token, refresh_token: undefined }, fetcher)).rejects.toThrow("refresh token");
    expect(idsFromIdentityUrl(token.id)).toEqual({ orgId: "00D000000000001AAA", userId: "005000000000001AAA" });
  });

  it("gets an access token from the refresh token, and again after a 401", async () => {
    const db = signedIn("refresh-401");
    const calls: string[] = [];
    let tokens = 0;
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (url.endsWith("/oauth2/token")) {
        expect(String(init?.body)).toContain("grant_type=refresh_token");
        expect(String(init?.body)).toContain("refresh_token=refresh-401");
        tokens += 1;
        return json({ access_token: `t${tokens}`, instance_url: "https://acme--uat.sandbox.my.salesforce.com" });
      }
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer t1" ? json([{ message: "Session expired", errorCode: "INVALID_SESSION_ID" }], 401) : json({ ok: true });
    }) as typeof fetch;
    const api = new SessionSalesforceApi(db, config, fetcher);
    expect(await api.get("/services/data/v60.0/limits")).toEqual({ ok: true });
    expect(tokens).toBe(2);
    expect(calls[0]).toBe("https://test.salesforce.com/services/oauth2/token");
  });

  it("marks the sign-in expired when Salesforce rejects the refresh token", async () => {
    const db = signedIn("refresh-revoked");
    const fetcher = (async () => json({ error: "invalid_grant", error_description: "expired access/refresh token" }, 400)) as typeof fetch;
    await expect(new SessionSalesforceApi(db, config, fetcher).get("/x")).rejects.toThrow(EXPIRED_MESSAGE);
    expect(readSession(db)?.expired).toBe(true);
    await expect(new SalesforceProvider("salesforce-campaign", "campaign", createSalesforceAudienceService(ENV, db)).listSources()).rejects.toThrow(EXPIRED_MESSAGE);
  });

  it("says Salesforce couldn't be reached instead of \"fetch failed\"", async () => {
    const db = signedIn("refresh-offline-net");
    const fetcher = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
    await expect(new SessionSalesforceApi(db, config, fetcher).get("/x")).rejects.toThrow("Salesforce couldn't be reached");
  });

  it("asks for a sign-in when the app is set up but nobody is signed in", async () => {
    const service = createSalesforceAudienceService(ENV, openDatabase(":memory:"));
    expect(service.id).toBe("live");
    expect(service.setupProblem()).toContain("Sign in with Salesforce");
  });
});

describe("live campaigns", () => {
  const member = (id: string, extra = {}) => ({ Id: id, Name: "Ann Lee", Email: `${id}@x.co`, FirstName: "Ann", LastName: "Lee", CompanyOrAccount: "Clinic", Fax: "214-555-2000", HasOptedOutOfEmail: false, HasOptedOutOfFax: true, ...extra });
  const page = (path: string) => decodeURIComponent(path);

  it("lists active campaigns with contacts plus leads", async () => {
    const paths: string[] = [];
    const api = { apiVersion: "v60.0", get: async <T,>(path: string) => { paths.push(page(path)); return { records: [{ Id: "701000000000001AAA", Name: "Flu season", NumberOfContacts: 1200, NumberOfLeads: null }], done: true } as T; } };
    expect(await new LiveSalesforceAudienceService(api).listCampaigns()).toEqual([{ id: "701000000000001AAA", name: "Flu season", memberCount: 1200, contactCount: 1200, leadCount: 0 }]);
    expect(paths[0]).toContain("/services/data/v60.0/query/?q=SELECT Id, Name, NumberOfContacts, NumberOfLeads FROM Campaign WHERE IsActive = true");
  });

  it("follows nextRecordsUrl past 2,000 members and fills in names", async () => {
    const first = Array.from({ length: 2000 }, (_, i) => member(`a${i}`));
    const api = {
      apiVersion: "v60.0",
      get: async <T,>(path: string) => (path.includes("01gD-2000")
        ? { records: [member("last", { FirstName: null, LastName: null, Name: "Mary Ann Smith" })], done: true }
        : { records: first, done: false, nextRecordsUrl: "/services/data/v60.0/query/01gD-2000" }) as T,
    };
    const members = await new LiveSalesforceAudienceService(api).getCampaignMembers("701000000000001AAA");
    expect(members).toHaveLength(2001);
    expect(members[0]).toMatchObject({ email: "a0@x.co", company: "Clinic", faxNumber: "214-555-2000", optedOutOfFax: true, optedOutOfEmail: false });
    expect(members.at(-1)).toMatchObject({ firstName: "Mary Ann", lastName: "Smith" });
  });

  it("refuses anything that isn't a Salesforce id before it reaches SOQL", async () => {
    expect(() => campaignMemberSoql("x' OR Name != '")).toThrow("valid Salesforce");
    expect(campaignMemberSoql("701000000000001")).toContain("CampaignId = '701000000000001'");
    const api = { apiVersion: "v60.0", get: async <T,>() => ({}) as T };
    await expect(new LiveSalesforceAudienceService(api).runReport("00O' OR 1=1")).rejects.toThrow("valid Salesforce Report");
  });
});

describe("live reports", () => {
  const columns = {
    reportMetadata: { reportFormat: "SUMMARY", detailColumns: ["FIRST_NAME", "LAST_NAME", "EMAIL", "PHONE3", "ACCOUNT.NAME", "EMAIL_OPT_OUT", "Contact.Fax_Opt_Out__c"] },
    reportExtendedMetadata: { detailColumnInfo: {
      FIRST_NAME: { label: "First Name" }, LAST_NAME: { label: "Last Name" }, EMAIL: { label: "Email" }, PHONE3: { label: "Fax" },
      "ACCOUNT.NAME": { label: "Account Name" }, EMAIL_OPT_OUT: { label: "Email Opt Out" }, "Contact.Fax_Opt_Out__c": { label: "Fax Opt Out" },
    } },
  };
  const row = (first: string, emailOut: boolean, faxOut: boolean) => ({ dataCells: [
    { label: first, value: first }, { label: "Lee", value: "Lee" }, { label: `${first}@x.co`, value: `${first}@x.co` }, { label: "(214) 555-2000", value: "2145552000" },
    { label: "Clinic", value: "001000000000001AAA" }, { label: String(emailOut), value: emailOut }, { label: String(faxOut), value: faxOut },
  ] });

  it("reads rows from the deepest groupings of a Summary report, with labels as columns", () => {
    const run: ReportRun = { ...columns, allData: true, factMap: {
      "T!T": { rows: [] }, "0!T": { rows: [] }, "0_0!T": { rows: [row("ann", false, false)] }, "0_1!T": { rows: [row("bo", true, false), row("cy", false, true)] },
    } };
    const result = parseReportRun(run);
    expect(result.columns).toEqual(["First Name", "Last Name", "Email", "Fax", "Account Name"]);
    expect(result.rows.map((r) => r.cells["First Name"])).toEqual(["ann", "bo", "cy"]);
    expect(result.rows[0].cells).toMatchObject({ Fax: "(214) 555-2000", "Account Name": "Clinic" });
    expect(result.rows.map((r) => [r.optedOutOfEmail, r.optedOutOfFax])).toEqual([[false, false], [true, false], [false, true]]);
    expect(result.capped).toBe(false);
  });

  it("reads Tabular reports from T!T and flags Salesforce's 2,000 row cap", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => row(`p${i}`, false, false));
    const run = { ...columns, reportMetadata: { ...columns.reportMetadata, reportFormat: "TABULAR" }, allData: false, factMap: { "T!T": { rows } } };
    const api = { apiVersion: "v60.0", get: async <T,>(path: string) => { expect(path).toBe("/services/data/v60.0/analytics/reports/00O000000000001AAA?includeDetails=true"); return run as T; } };
    const provider = new SalesforceProvider("salesforce-report", "report", new LiveSalesforceAudienceService(api));
    const loaded = await provider.load({ sourceId: "00O000000000001AAA" }, { channel: "email" });
    expect(loaded.rows).toHaveLength(2000);
    expect(loaded.warning).toBe(REPORT_CAP_WARNING);
  });

  it("explains Matrix reports instead of guessing", async () => {
    const api = { apiVersion: "v60.0", get: async <T,>() => ({ ...columns, reportMetadata: { ...columns.reportMetadata, reportFormat: "MATRIX" } }) as T };
    await expect(new LiveSalesforceAudienceService(api).runReport("00O000000000001AAA")).rejects.toThrow("Tabular and Summary");
  });

  it("lists Tabular and Summary reports, falling back to the recent list", async () => {
    const soql = { apiVersion: "v60.0", get: async <T,>() => ({ records: [{ Id: "00O000000000001AAA", Name: "Clinic contacts", FolderName: "Marketing", Format: "Tabular" }], done: true }) as T };
    expect(await new LiveSalesforceAudienceService(soql).listReports()).toEqual([{ id: "00O000000000001AAA", name: "Clinic contacts", folder: "Marketing", format: "Tabular" }]);
    const recent = { apiVersion: "v60.0", get: async <T,>(path: string) => { if (path.includes("/query/")) throw new Error("No access"); return [{ id: "00O2", name: "Recent" }] as T; } };
    expect(await new LiveSalesforceAudienceService(recent).listReports()).toEqual([{ id: "00O2", name: "Recent" }]);
  });
});

describe("scheduled sends", () => {
  it("refreshes the token offline and reads the latest roster right before sending", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "blastline-sf-"));
    for (const [key, value] of Object.entries({ ...ENV, DATABASE_PATH: path.join(dir, "b.db") })) vi.stubEnv(key, value);
    const calls: string[] = [];
    vi.stubGlobal("fetch", (async (url: string) => {
      calls.push(url);
      if (url.endsWith("/oauth2/token")) return json({ access_token: "fresh", instance_url: "https://acme--uat.sandbox.my.salesforce.com" });
      return json({ records: [
        { Id: "00v1", Name: "New Person", Email: "new@x.co", FirstName: "New", LastName: "Person", CompanyOrAccount: "Clinic", Fax: null, HasOptedOutOfEmail: false, HasOptedOutOfFax: false },
        { Id: "00v2", Name: "Gone Person", Email: "out@x.co", FirstName: "Gone", LastName: "Person", CompanyOrAccount: "Clinic", Fax: null, HasOptedOutOfEmail: true, HasOptedOutOfFax: false },
      ], done: true });
    }) as typeof fetch);
    try {
      const { getDb } = await import("@/lib/db");
      const { loadAudience } = await import("@/lib/schedule/fire");
      writeSession(getDb(), readSession(signedIn("refresh-offline"))!);
      const stale = { columns: ["Email"], rows: [{ Email: "old@x.co" }] };
      const table = await loadAudience({ kind: "salesforce-campaign", sourceId: "701000000000001AAA", label: "Flu season" }, "email", stale);
      expect(table.rows.map((r) => r.Email)).toEqual(["new@x.co"]);
      expect(calls[0]).toBe("https://test.salesforce.com/services/oauth2/token");
      expect(calls[1]).toContain("https://acme--uat.sandbox.my.salesforce.com/services/data/v60.0/query/");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

describe("Production and Sandbox", () => {
  const PROD = { ...ENV, SALESFORCE_LOGIN_URL: "https://login.salesforce.com", SALESFORCE_SANDBOX_CLIENT_ID: "uat-id", SALESFORCE_SANDBOX_CLIENT_SECRET: "uat-secret" };

  it("follows SALESFORCE_LOGIN_URL until someone picks in Settings", () => {
    expect(defaultEnvironment(PROD)).toBe("production");
    expect(defaultEnvironment(ENV)).toBe("sandbox");
    expect(defaultEnvironment({ SALESFORCE_LOGIN_URL: "https://acme--uat.sandbox.my.salesforce.com" })).toBe("sandbox");
    expect(defaultEnvironment({ SALESFORCE_LOGIN_URL: "https://acme.my.salesforce.com" })).toBe("production");
    const db = openDatabase(":memory:");
    expect(selectedEnvironment(db, PROD)).toBe("production");
    saveEnvironment(db, "sandbox");
    expect(activeOAuthConfig(db, PROD)).toMatchObject({ environment: "sandbox", loginUrl: "https://test.salesforce.com", clientId: "uat-id", clientSecret: "uat-secret" });
  });

  it("uses each org's own app keys, or the main keys when there are no separate ones", () => {
    expect(getOAuthConfig(PROD, "production")).toMatchObject({ loginUrl: "https://login.salesforce.com", clientId: "client-id", clientSecret: "client-secret" });
    const choices = environmentChoices({ ...ENV, SALESFORCE_LOGIN_URL: "https://login.salesforce.com" });
    expect(choices.sandbox).toMatchObject({ loginUrl: "https://test.salesforce.com", ownApp: false, clientId: "client-id" });
    expect(choices.production.ownApp).toBe(true);
  });

  it("forgets a UAT sign-in once Production is in use, so it asks to sign in again", () => {
    const db = signedIn("uat-refresh");
    const production = getOAuthConfig(PROD, "production")!;
    expect(readActiveSession(db, config)).not.toBeNull();
    expect(readActiveSession(db, production)).toBeNull();
    expect(readSession(db)).toBeNull();
    expect(createSalesforceAudienceService(PROD, db).setupProblem()).toContain("Sign in with Salesforce");
  });
});

describe("audience search", () => {
  const sources = [
    { id: "1", name: "Spring Season Bulletin" },
    { id: "2", name: "East Region Contacts", description: "Commercial Ops" },
    { id: "3", name: "Contacts by Account Owner", description: "Commercial Ops" },
    { id: "4", name: "Clínica Pediátrica" },
  ];

  it("matches substrings in any case, every word, and folders too", () => {
    expect(filterSources(sources, "").map((s) => s.id)).toEqual(["1", "2", "3", "4"]);
    expect(filterSources(sources, "SEASON").map((s) => s.id)).toEqual(["1"]);
    expect(filterSources(sources, "east contacts").map((s) => s.id)).toEqual(["2"]);
    expect(filterSources(sources, "commercial").map((s) => s.id)).toEqual(["2", "3"]);
    expect(filterSources(sources, "clinica pediatrica").map((s) => s.id)).toEqual(["4"]);
    expect(filterSources(sources, "zzz")).toEqual([]);
  });

  it("puts names that start with the search first", () => {
    expect(filterSources(sources, "contacts").map((s) => s.id)).toEqual(["3", "2"]);
  });

  it("labels campaigns with contacts and leads, and reports with their format", () => {
    expect(sourceBadges({ id: "1", name: "c", contactCount: 1200, leadCount: 1, memberCount: 1201 })).toEqual(["1,200 contacts", "1 lead"]);
    expect(sourceBadges({ id: "1", name: "c", contactCount: 0, leadCount: 0 })).toEqual(["No members"]);
    expect(sourceBadges({ id: "2", name: "r", folder: "Sales", format: "Tabular", memberCount: 40 })).toEqual(["40 members", "Tabular"]);
  });
});
